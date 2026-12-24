/** Owns everything that runs during one rehearsal: database server, frontends, browser, backends. */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type Browser, type Page } from 'playwright';
import { findCause, worstExchange } from './cause.ts';
import type { Config, Scenario, Step } from './config.ts';
import { ToolError, messageOf } from './errors.ts';
import type { ColumnInfo, ColumnRename } from './fix.ts';
import { Gateway } from './gateway.ts';
import { checkMigrations } from './migration-check.ts';
import { checkKey, comboKey, describeCombo } from './model.ts';
import { Database } from './postgres.ts';
import { ProcessManager, StartError, Watchdog, type RunningApp } from './processes.ts';
import { SAVED_CHECK_SQL, StepFailure, describeStep, runSavedCheck, runStep } from './steps.ts';
import type { AppQuery, Check, CheckResult, Combination, Evidence, Exchange, Failure, MigrationReport, TrialSpec, Verdict, Version } from './types.ts';

export interface TrialResult {
  passed: boolean;
  exchanges: Exchange[];
  /** Everything needed to explain a failure; null when the trial passed. */
  problem: { evidence: Evidence; screenshot: Buffer | null; cause: ReturnType<typeof findCause> } | null;
}

export interface SessionOptions {
  workDir: string;
  evidenceDir: string;
  headed?: boolean;
  slowMoMs?: number;
  onTrial?: () => void;
}

const open = new Set<Session>();
let handlersInstalled = false;

/** Closes every open session on Ctrl+C, on a kill signal and after an unexpected error. */
function installHandlers() {
  if (handlersInstalled) return;
  handlersInstalled = true;
  const leave = async (code: number) => {
    await Promise.allSettled([...open].map((s) => s.close()));
    process.exit(code);
  };
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const) {
    process.on(signal, () => {
      if (open.size > 0) process.stderr.write('\nStopping: closing the browser, apps and databases...\n');
      void leave(code);
    });
  }
  const crashed = (e: unknown) => {
    if (open.size === 0) return; // not caused by a rehearsal
    process.stderr.write(`Unexpected error: ${e instanceof Error ? e.stack : e}\n`);
    void leave(2);
  };
  process.on('uncaughtException', crashed);
  process.on('unhandledRejection', crashed);
}

class Semaphore {
  #free: number;
  #waiting: (() => void)[] = [];
  constructor(size: number) {
    this.#free = size;
  }
  async use<T>(work: () => Promise<T>): Promise<T> {
    if (this.#free > 0) this.#free--;
    else await new Promise<void>((resolve) => this.#waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#free++;
    }
  }
}

export function failureId(slug: string, spec: TrialSpec): string {
  const text = [spec.mode, spec.scenarioId, comboKey(spec.writer), comboKey(spec.reader)].join('|');
  return `${slug}-${createHash('sha256').update(text).digest('hex').slice(0, 8)}`;
}

/** The scenario runs that make up one check. */
export function trialsFor(check: Check, scenarios: Scenario[]): TrialSpec[] {
  if (check.type === 'crossData') {
    return scenarios.filter((s) => s.submit.length > 0)
      .map((s) => ({ mode: 'cross-data', scenarioId: s.id, writer: check.writer, reader: check.reader }));
  }
  const { combo } = check;
  const fresh = scenarios.map((s): TrialSpec => ({ mode: 'fresh', scenarioId: s.id, writer: combo, reader: combo }));
  const moved = combo.frontend === 'old' && (combo.backend === 'new' || combo.stage > 0);
  if (!moved) return fresh;
  const stale = scenarios.filter((s) => s.submit.length > 0)
    .map((s): TrialSpec => ({ mode: 'stale-tab', scenarioId: s.id, writer: combo, reader: combo }));
  return [...fresh, ...stale];
}

export function describeTrial(spec: TrialSpec, title: string): string {
  if (spec.mode === 'fresh') return `${title}: ${describeCombo(spec.writer)}`;
  if (spec.mode === 'stale-tab') return `${title}: old page left open while the release moved to ${spec.writer.backend} backend, database stage ${spec.writer.stage}`;
  return `${title}: written through the ${spec.writer.backend} backend (${spec.writer.frontend} page), read through the ${spec.reader.backend} backend (${spec.reader.frontend} page), database stage ${spec.writer.stage}`;
}

export class Session {
  readonly config: Config;
  readonly failures = new Map<string, Failure>();
  trialsRun = 0;
  #options: SessionOptions;
  #watchdog: Watchdog;
  #processes: ProcessManager;
  #database!: Database;
  #browser!: Browser;
  #frontends!: Record<Version, RunningApp>;
  #templates: string[] = [];
  #slots: Semaphore;
  #dropping = new Set<Promise<void>>();
  #closing: Promise<void> | null = null;
  /** API traffic of passed runs on fully old and fully new, by version and scenario. */
  readonly normal: Record<Version, Map<string, Exchange[]>> = { old: new Map(), new: new Map() };
  /** Queries that the backends sent in those runs, by their text. */
  readonly #queries = new Map<string, AppQuery>();

  private constructor(config: Config, options: SessionOptions) {
    this.config = config;
    this.#options = options;
    this.#watchdog = new Watchdog();
    this.#processes = new ProcessManager(this.#watchdog);
    this.#slots = new Semaphore(config.workers ?? Math.max(2, Math.min(5, Math.floor(os.availableParallelism() / 2))));
  }

  static async open(config: Config, options: SessionOptions): Promise<Session> {
    installHandlers();
    const session = new Session(config, options);
    open.add(session);
    try {
      await session.#prepare();
      return session;
    } catch (e) {
      await session.close();
      throw e;
    }
  }

  async #prepare() {
    const { config } = this;
    // Wait for all of them even if one fails, so that nothing is still starting when we clean up.
    const results = await Promise.allSettled([
      Database.start(this.#options.workDir, this.#watchdog).then((db) => { this.#database = db; }),
      chromium.launch({ headless: !this.#options.headed, slowMo: this.#options.slowMoMs ?? 0, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false })
        .then((b) => { this.#browser = b; }, (e) => { throw new ToolError('The browser did not start. Run "npm run setup" to install it.', [messageOf(e).split('\n')[0]!]); }),
      Promise.all((['old', 'new'] as const).map((v) => this.#startFrontend(v)))
        .then(([o, n]) => { this.#frontends = { old: o!, new: n! }; }),
    ]);
    for (const r of results) if (r.status === 'rejected') throw r.reason;

    // Template 0 is the old schema with its seed data; template n adds migration n.
    let name = await this.#database.create('stage');
    await this.#sql(name, config.schemaFile, 'database schema');
    if (config.seedFile) await this.#sql(name, config.seedFile, 'seed data');
    this.#templates.push(name);
    for (const m of config.migrations) {
      name = await this.#database.create('stage', name);
      await this.#sql(name, m.file, `migration ${m.name}`);
      this.#templates.push(name);
    }
  }

  async #sql(database: string, file: string, what: string) {
    try {
      await this.#database.runFile(database, file);
    } catch (e) {
      throw new ToolError(`The ${what} could not be applied to the database: ${messageOf(e)}`, [file]);
    }
  }

  async #startFrontend(version: Version): Promise<RunningApp> {
    const spec = this.config.apps[version].frontend;
    try {
      return await this.#processes.start({ command: spec.start, cwd: spec.dir, health: spec.health, env: {}, timeoutMs: this.config.startTimeoutMs });
    } catch (e) {
      throw new ToolError(`The ${version} frontend did not start: ${messageOf(e)}`, e instanceof StartError && e.log ? [e.log.trim().slice(-1000)] : []);
    }
  }

  /** Runs one check; a failed scenario is run twice more to tell broken from flaky. */
  async check(check: Check): Promise<CheckResult> {
    const started = Date.now();
    const specs = trialsFor(check, this.config.scenarios);
    const outcomes = await Promise.all(specs.map((spec) => this.trialWithReruns(spec)));
    const failures = outcomes.filter((f) => f !== null);
    const verdict: Verdict = failures.some((f) => f.verdict === 'broken') ? 'broken' : failures.length ? 'flaky' : 'pass';
    return { key: checkKey(check), check, verdict, failureIds: failures.map((f) => f.id), trials: specs.length, ms: Date.now() - started };
  }

  async trialWithReruns(spec: TrialSpec): Promise<Failure | null> {
    const first = await this.trial(spec);
    if (first.passed) return null;
    const reruns = await Promise.all([this.trial(spec), this.trial(spec)]);
    const { evidence, screenshot, cause } = first.problem!;
    const id = failureId(this.config.slug, spec);
    const scenarioTitle = this.#scenario(spec.scenarioId).title;
    const dir = path.join(this.#options.evidenceDir, id);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    if (screenshot) {
      writeFileSync(path.join(dir, 'screenshot.png'), screenshot);
      evidence.screenshot = path.join(dir, 'screenshot.png');
    }
    writeFileSync(path.join(dir, 'server.log'), evidence.serverLog);
    const failure: Failure = {
      id, spec, scenarioTitle,
      title: describeTrial(spec, scenarioTitle),
      cause: cause.text, causeKnown: cause.known, category: cause.category,
      verdict: reruns.some((r) => r.passed) ? 'flaky' : 'broken',
      attempts: [false, ...reruns.map((r) => r.passed)],
      evidence,
    };
    writeFileSync(path.join(dir, 'failure.json'), JSON.stringify(failure, null, 2));
    this.failures.set(id, failure);
    return failure;
  }

  #scenario(id: string): Scenario {
    const found = this.config.scenarios.find((s) => s.id === id);
    if (!found) throw new ToolError(`The scenario "${id}" is no longer in the config.`);
    return found;
  }

  trial(spec: TrialSpec): Promise<TrialResult> {
    return this.#slots.use(async () => {
      try {
        return await this.#trial(spec);
      } finally {
        this.trialsRun++;
        this.#options.onTrial?.();
      }
    });
  }

  #drop(database: string) {
    const dropping: Promise<void> = this.#database.drop(database)
      .catch(() => {}) // the whole server is deleted at the end anyway
      .finally(() => this.#dropping.delete(dropping));
    this.#dropping.add(dropping);
  }

  #startBackend(version: Version, database: string): Promise<RunningApp> {
    const spec = this.config.apps[version].backend;
    return this.#processes.start({
      command: spec.start, cwd: spec.dir, health: spec.health,
      env: { DATABASE_URL: this.#database.url(database) }, timeoutMs: this.config.startTimeoutMs,
    });
  }

  async #trial(spec: TrialSpec): Promise<TrialResult> {
    const { config } = this;
    const scenario = this.#scenario(spec.scenarioId);
    const { writer, reader } = spec;
    const stale = spec.mode === 'stale-tab';
    const loadedWith: Combination = stale ? { frontend: 'old', backend: 'old', stage: 0 } : writer;
    const database = await this.#database.create('trial', this.#templates[loadedWith.stage]);
    const native = spec.mode === 'fresh' && writer.frontend === writer.backend && writer.stage === (writer.backend === 'old' ? 0 : config.migrations.length);
    if (native) await this.#database.recordQueries(database);
    const backends = new Map<Version, RunningApp>();
    const logs = new Map<Version, string>();
    const stepLog: string[] = [];
    const pageErrors: string[] = [];
    let gateway: Gateway | null = null;
    let page: Page | null = null;
    let current = loadedWith; // the combination that is being used right now
    let startupLog: string | null = null;
    let phaseStart = 0;
    const context = await this.#browser.newContext({ viewport: { width: 1100, height: 700 }, reducedMotion: 'reduce' });

    const start = async (version: Version) => {
      try {
        backends.set(version, await this.#startBackend(version, database));
      } catch (e) {
        if (!(e instanceof StartError)) throw e;
        startupLog = e.log;
        logs.set(version, e.log);
        throw new StepFailure(`start the ${version} backend`, e.message);
      }
    };
    let openRequests = { count: 0 }; // as seen by the current page, which knows about a request before it arrives anywhere
    const newPage = async () => {
      const p = await context.newPage();
      const requests = { count: 0 };
      openRequests = requests;
      p.on('request', () => { requests.count++; });
      p.on('requestfinished', () => { requests.count--; });
      p.on('requestfailed', () => { requests.count--; });
      p.on('pageerror', (e) => pageErrors.push(`${e.name}: ${e.message}`));
      p.on('dialog', (d) => void d.dismiss().catch(() => {}));
      return p;
    };
    const steps = async (list: Step[]) => {
      for (const step of list) {
        const outcome = await runStep({ page: page!, origin: gateway!.origin, timeoutMs: config.stepTimeoutMs, settleMs: config.settleMs, quietFor: () => (openRequests.count > 0 ? 0 : gateway!.quietFor()) }, step);
        stepLog.push(`${outcome === 'done' ? 'ok' : 'skipped (not in this version)'}: ${describeStep(step)}`);
      }
    };
    const routeTo = (c: Combination) => {
      gateway!.route = { frontendUrl: this.#frontends[c.frontend].url, backendUrl: backends.get(c.backend)!.url, backend: c.backend };
      current = c;
      phaseStart = gateway!.exchanges.length;
    };

    try {
      try {
        await start(loadedWith.backend);
        if (reader.backend !== writer.backend) {
          current = reader;
          await start(reader.backend);
        }
        gateway = new Gateway(config.apiPrefix, { frontendUrl: '', backendUrl: '', backend: loadedWith.backend });
        await gateway.listen();
        routeTo(loadedWith);
        page = await newPage();
        await steps(scenario.prepare);
        await gateway.idle();

        if (stale) {
          for (const m of config.migrations.slice(0, writer.stage)) await this.#sql(database, m.file, `migration ${m.name}`);
          current = writer;
          if (writer.backend === 'new') await start('new');
          routeTo(writer);
          if (writer.backend === 'new') {
            logs.set('old', backends.get('old')!.log());
            await backends.get('old')!.stop();
          }
          stepLog.push(`release moved on: ${writer.backend} backend, database stage ${writer.stage}; the page stayed open`);
        }

        await steps(scenario.submit);
        if (scenario.saved.length) await gateway.idle(150, config.stepTimeoutMs); // the last click may still be sending
        for (const check of scenario.saved) {
          await runSavedCheck((sql, values) => this.#database.query(database, sql, values), check);
          stepLog.push(`ok: saved row in "${check.table}"`);
        }
        await gateway.idle();
        if (scenario.verify.length) {
          routeTo(reader);
          await page.close();
          page = await newPage();
          await steps(scenario.verify);
        }
        if (native) {
          this.normal[writer.backend].set(scenario.id, gateway.exchanges);
          for (const query of this.#database.queries(database)) {
            if (!query.sql.startsWith(SAVED_CHECK_SQL)) this.#queries.set(`${writer.backend} ${query.sql}`, { backend: writer.backend, ...query });
          }
        }
        return { passed: true, exchanges: gateway.exchanges, problem: null };
      } catch (e) {
        if (!(e instanceof StepFailure)) throw e;
        stepLog.push(`FAILED: ${e.step}`);
        await gateway?.idle(60, 500);
        await sleep(40); // lets the last log lines arrive
        const screenshot = page && !page.isClosed() ? await page.screenshot({ timeout: 5000 }).catch(() => null) : null;
        for (const [version, app] of backends) if (!logs.has(version) || app.log().length > logs.get(version)!.length) logs.set(version, app.log());
        const exchanges = gateway?.exchanges ?? [];
        const recent = exchanges.slice(phaseStart);
        const exchange = worstExchange(recent) ?? recent.findLast((x) => x.method !== 'GET') ?? recent.at(-1) ?? null;
        const serverLog = logs.get(current.backend) ?? '';
        const databaseError = startupLog !== null || (exchange && exchange.status >= 500) ? this.#database.errors(database).toSorted((a, b) => a.message.localeCompare(b.message))[0] ?? null : null;
        const cause = findCause({
          page: current.frontend, backend: current.backend, stage: current.stage, migrations: config.migrations.map((m) => m.name),
          startupLog, databaseError, exchange, exchanges, normal: this.normal[current.frontend].get(scenario.id) ?? [],
          pageErrors, wrongValue: e.wrongValue, serverLog,
        });
        const log = [...logs].map(([v, text]) => `--- ${v} backend ---\n${text.trim()}`).join('\n');
        return {
          passed: false, exchanges,
          problem: { screenshot, cause, evidence: { failedStep: e.step, error: e.message, screenshot: null, exchange, exchanges, serverLog: log, databaseError, wrongValue: e.wrongValue, pageErrors, stepLog } },
        };
      }
    } catch (e) {
      if (this.#closing) throw new ToolError('The run was stopped.');
      throw e;
    } finally {
      await context.close().catch(() => {});
      await gateway?.close();
      await Promise.all([...backends.values()].map((app) => app.stop()));
      // Dropping makes the server write a checkpoint, which is slow. The next trial does not have to wait for it.
      if (!this.#closing) this.#drop(database);
    }
  }

  /** Runs every migration on larger tables and looks at its locks. `live` names the backends that run at each step. */
  async checkMigrations(live: Version[][]): Promise<MigrationReport> {
    const database = await this.#database.create('migration', this.#templates[0]);
    const queries = [...this.#queries.values()];
    const migrations = this.config.migrations.map((m, i) => ({ name: m.name, sql: readFileSync(m.file, 'utf8'), live: live[i]! }));
    try {
      return { rows: this.config.migrationRows, queries: queries.length, ...await checkMigrations(() => this.#database.connect(database), migrations, queries, this.config.migrationRows) };
    } finally {
      this.#drop(database);
    }
  }

  /** Describes a column as it is just before a migration. Only call this while no trial is running. */
  async inspectColumn(r: ColumnRename): Promise<ColumnInfo | null> {
    const database = this.#templates[r.migration]!;
    const [column] = await this.#database.query<{ type: string; notNull: boolean; defaultValue: string | null }>(database, `
      SELECT format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS "notNull", pg_get_expr(d.adbin, d.adrelid) AS "defaultValue"
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = to_regclass(quote_ident($1)) AND a.attname = $2 AND NOT a.attisdropped`, [r.table, r.old]);
    if (!column) return null;
    const dependents = await this.#database.query<{ text: string }>(database, `
      SELECT pg_get_indexdef(i.indexrelid) AS text FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
       WHERE i.indrelid = to_regclass(quote_ident($1)) AND a.attname = $2
      UNION ALL
      SELECT c.conname || ': ' || pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
       WHERE c.conrelid = to_regclass(quote_ident($1)) AND a.attname = $2 AND c.contype IN ('c', 'f')`, [r.table, r.old]);
    return { ...column, dependents: dependents.map((d) => d.text) };
  }

  /** For tests: what is running at this moment. */
  async inventory() {
    await Promise.all(this.#dropping);
    return { processes: this.#processes.count(), databases: await this.#database.list(), templates: this.#templates.length };
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      await this.#processes.stopAll();
      await this.#browser?.close().catch(() => {});
      await this.#database?.stop();
      await this.#watchdog.close();
      open.delete(this);
    })();
    return this.#closing;
  }
}

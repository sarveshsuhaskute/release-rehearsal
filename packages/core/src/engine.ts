/** Runs a complete rehearsal and builds the report. */
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, type Config } from './config.ts';
import { buildAdvice, buildCodeFix, buildReorderFix, findFieldRenames, replaceOrder, type FixPlan } from './fix.ts';
import { START, allChecks, allCombinations, allStates, checkKey, checksFor, comboKey, combosInCheck, describeCheck, describeStep, goal, provenDeadlocks, stateKey, versions, walk } from './model.ts';
import { findSafeOrder, safeOrderExists, type Oracle, type SearchResult } from './search.ts';
import { Session } from './session.ts';
import { saveReport } from './store.ts';
import { REPORT_FORMAT, type Agreement, type Check, type CheckResult, type Combination, type OrderReport, type ProgressEvent, type ReleaseState, type RollbackPoint, type RollbackReport, type RunReport, type StateReport, type StepKind } from './types.ts';

export type Mode = RunReport['mode'];

export interface RehearseOptions {
  mode: Mode;
  /** Where the private database server and the results are kept. */
  workDir: string;
  onProgress?: (event: ProgressEvent) => void;
  /** Suggest and rehearse fixes when the configured order is unsafe. Default: true. */
  suggestFixes?: boolean;
  /** Check the migrations. Default: in every mode except baseline. */
  checkMigrations?: boolean;
}

export const ASSUMPTIONS = [
  'Old browser tabs stay open after the new frontend is served. The old frontend counts as live until it is explicitly retired.',
  'Rolling back means starting the old backend and serving the old frontend again. Migrations that were applied stay applied.',
  'Only the allowed steps are considered: apply the next migration, start the new backend beside the old one, retire the old backend, start serving the new frontend, retire the old frontend.',
  'The migration check assumes that each migration runs in one transaction. It looks at single queries of the app, not at longer transactions.',
  'The result covers the scenarios in the config. A problem that no scenario touches is not found.',
];

/** Remembers every check that was run, so that nothing is tested twice. */
class Ledger implements Oracle {
  readonly results = new Map<string, CheckResult>();
  readonly tested = new Set<string>();
  #started = new Map<string, Promise<CheckResult>>();
  #run: (check: Check) => Promise<CheckResult>;

  constructor(run: (check: Check) => Promise<CheckResult>) {
    this.#run = run;
  }

  /** Runs a check, or returns the earlier answer. A check that is running already is not started again. */
  result(check: Check): Promise<CheckResult> {
    const key = checkKey(check);
    let result = this.#started.get(key);
    if (!result) {
      result = this.#run(check).then((r) => {
        this.results.set(key, r);
        if (check.type === 'combination') this.tested.add(comboKey(check.combo));
        return r;
      });
      this.#started.set(key, result);
    }
    return result;
  }

  async ok(check: Check): Promise<boolean> {
    return (await this.result(check)).verdict !== 'broken';
  }

  known(check: Check): boolean | null {
    const result = this.results.get(checkKey(check));
    // A data check with a broken side is not run; the state is unsafe because of that side.
    return result ? result.verdict !== 'broken' : null;
  }

  /** true or false when known; null when some check of the state was never run and none failed. */
  state(state: ReleaseState): { safe: boolean | null; failed: string[] } {
    const checks = checksFor(state).map((c) => this.results.get(checkKey(c)));
    const failed = checks.filter((r) => r?.verdict === 'broken').map((r) => r!.key);
    return { safe: failed.length ? false : checks.every(Boolean) ? true : null, failed };
  }

  /** Runs all given checks. Data checks are left out when one of their combinations is broken. */
  async testAll(checks: Check[]): Promise<void> {
    await Promise.all(checks.filter((c) => c.type === 'combination').map((c) => this.result(c)));
    await Promise.all(checks.filter((c) => c.type === 'crossData' && !this.memberBroken(c)).map((c) => this.result(c)));
  }

  memberBroken(check: Check): boolean {
    return combosInCheck(check).some((combo) => this.results.get(checkKey({ type: 'combination', combo }))?.verdict === 'broken');
  }
}

function stateReport(ledger: Ledger, state: ReleaseState): StateReport {
  const { safe, failed } = ledger.state(state);
  return { state, safe, failedChecks: failed };
}

function orderReport(order: StepKind[], names: string[], ledger: Ledger): OrderReport {
  const states = walk(order, names.length);
  const reports = states.map((s) => stateReport(ledger, s));
  return { steps: order.map((kind, i) => describeStep(kind, states[i]!, names)), states: reports, safe: reports.every((r) => r.safe === true) };
}

/**
 * After each step: write data through the new backend, then put the old backend and the old
 * frontend back, and test again. Before the new backend starts there is no new data, so only
 * the old version itself is tested on the migrated database.
 */
async function checkRollback(order: StepKind[], which: RollbackReport['order'], migrationCount: number, ledger: Ledger): Promise<RollbackReport> {
  const points: RollbackPoint[] = [];
  const states = walk(order, migrationCount).slice(1);
  await ledger.testAll(states.map((s) => ({ type: 'combination', combo: { frontend: 'old', backend: 'old', stage: s.stage } })));
  for (const [i, state] of states.entries()) {
    const stage = state.stage;
    const old: Combination = { frontend: 'old', backend: 'old', stage };
    const back = await ledger.result({ type: 'combination', combo: old });
    if (back.verdict === 'broken') {
      points.push({ afterStep: i, result: 'unsafe', failureIds: back.failureIds, reason: `The old version does not work any more at database stage ${stage}.` });
      continue;
    }
    if (state.backends === 'old') {
      points.push({ afterStep: i, result: 'safe', failureIds: [], reason: 'The old version still works, and the new backend has not written any data yet.' });
      continue;
    }
    const point: RollbackPoint = { afterStep: i, result: 'safe', failureIds: [], reason: 'Data written by the new version is read correctly by the old version.' };
    let testable = 0;
    for (const frontend of versions(state.frontends)) {
      const writer: Combination = { frontend, backend: 'new', stage };
      const wrote = await ledger.result({ type: 'combination', combo: writer });
      if (wrote.verdict === 'broken') continue; // it cannot write correct data in the first place
      testable++;
      const read = await ledger.result({ type: 'crossData', writer, reader: old });
      if (read.verdict === 'broken') {
        point.result = 'unsafe';
        point.reason = 'The old version cannot correctly read data that the new version has written.';
        point.failureIds.push(...read.failureIds);
      }
    }
    if (testable === 0) Object.assign(point, { result: 'not-testable', reason: 'The new version itself is broken at this point, so it cannot write data to test with.' });
    points.push(point);
  }
  const first = points.findIndex((p) => p.result === 'unsafe');
  return { order: which, points, firstUnsafeStep: first === -1 ? null : first };
}

/** Confirms that the smart search and the full table of results lead to the same answer. */
async function compareModes(names: string[], ledger: Ledger): Promise<{ agreement: Agreement; replay: SearchResult }> {
  const n = names.length;
  // The replayed search starts with no knowledge and takes its answers from the full table.
  const answers = new Map<string, boolean>();
  const oracle: Oracle = {
    ok: async (c) => {
      const fine = !ledger.memberBroken(c) && (await ledger.ok(c));
      answers.set(checkKey(c), fine);
      return fine;
    },
    known: (c) => answers.get(checkKey(c)) ?? null,
  };
  const replay = await findSafeOrder(names, oracle);
  const table = new Map(allStates(n).map((s) => [stateKey(s), ledger.state(s).safe === true]));
  const exists = safeOrderExists(n, (s) => table.get(stateKey(s))!);
  const orderHolds = replay.order === null || walk(replay.order, n).every((s) => table.get(stateKey(s)));
  const agree = exists === (replay.order !== null) && orderHolds;
  const detail = agree
    ? `Both methods agree: ${exists ? 'a safe order exists, and every state along the one that was found is safe in the full table' : 'no safe order exists'}.`
    : `The methods disagree: the search ${replay.order ? 'found' : 'did not find'} an order, but the full table says that ${exists ? 'one exists' : 'none exists'}.`;
  return { agreement: { agree, detail }, replay };
}

function headline(configured: OrderReport, search: SearchResult, native: { old: boolean; new: boolean }, mode: Mode): string {
  if (!native.old) return 'The old version fails its own scenarios before the release even starts. Fix the scenarios or the old version first.';
  if (!native.new) return 'The new version fails its own scenarios after the release is complete. This is an ordinary bug, not a release-order problem.';
  if (mode === 'baseline') return 'Fully old and fully new both pass. Mixed states were not tested.';
  if (configured.safe) return 'The release order in the config is safe.';
  if (search.order) return 'The release order in the config is unsafe, but a safe order exists.';
  return 'The release order in the config is unsafe, and no safe order exists with the allowed steps.';
}

/** Rehearses a release and, when its order is unsafe, builds and rehearses a fix. */
export async function rehearse(config: Config, options: RehearseOptions): Promise<RunReport> {
  const started = Date.now();
  const { report, plan } = await rehearseOnce(config, options);
  if (plan) {
    const say = (event: ProgressEvent) => options.onProgress?.({ phase: 'Rehearsing the suggested fix', message: event.message, trialsRun: event.trialsRun });
    const again = () => rehearseOnce(loadConfig(plan.configPath), { ...options, mode: 'smart', onProgress: say, suggestFixes: false });
    let { report: after } = await again();
    if (!after.configured.safe && after.search.order) {
      // Another order is safe for the fixed copy: write it into its config and rehearse exactly that.
      replaceOrder(plan.configPath, after.search.order.steps.map((s) => s.kind));
      ({ report: after } = await again());
    }
    plan.suggestion.after = after;
    plan.suggestion.status = after.configured.safe ? 'verified' : 'failed';
    report.fixes.push(plan.suggestion);
    saveReport(options.workDir, after);
  }
  if (report.verdict === 'unsafe' && options.mode !== 'baseline' && options.suggestFixes !== false) {
    const reorder = buildReorderFix(report);
    if (reorder) report.fixes.push(reorder);
    if (!report.fixes.some((f) => f.status === 'verified')) report.fixes.push(...buildAdvice(config, report));
  }
  report.durationMs = Date.now() - started;
  saveReport(options.workDir, report);
  return report;
}

async function rehearseOnce(config: Config, options: RehearseOptions): Promise<{ report: RunReport; plan: FixPlan | null }> {
  const started = Date.now();
  const names = config.migrations.map((m) => m.name);
  const n = names.length;
  const evidenceDir = path.join(options.workDir, 'results', config.slug, 'evidence');
  rmSync(evidenceDir, { recursive: true, force: true });
  mkdirSync(evidenceDir, { recursive: true });
  let phase = 'Starting';
  const say = (event: Partial<ProgressEvent> & { message: string }) => options.onProgress?.({ phase, trialsRun: session?.trialsRun ?? 0, ...event });
  let session: Session | undefined;
  say({ message: 'Starting the database server, the frontends and the browser' });

  session = await Session.open(config, { workDir: options.workDir, evidenceDir });
  try {
    const active = session;
    const ledger = new Ledger(async (check) => {
      const key = checkKey(check);
      say({ message: describeCheck(check), check: { key, status: 'running' } });
      const result = await active.check(check);
      say({ message: `${result.verdict}: ${describeCheck(check)}`, check: { key, status: result.verdict } });
      return result;
    });

    // The two pure versions come first: their traffic is the yardstick for explaining failures.
    phase = 'Normal tests';
    const pure = await Promise.all([START, goal(n)].map((s) => ledger.result(checksFor(s)[0]!)));
    const native = { old: pure[0]!.verdict !== 'broken', new: pure[1]!.verdict !== 'broken' };

    let search: SearchResult = { order: null, reachableStates: [], blockedSteps: [], checksAsked: 0 };
    let agreement: Agreement | null = null;
    let rollback: RollbackReport | null = null;
    if (options.mode === 'exhaustive') {
      phase = 'All combinations';
      await ledger.testAll(allChecks(n));
    }
    if (options.mode !== 'baseline') {
      phase = 'Configured order';
      await ledger.testAll(walk(config.releaseOrder, n).flatMap(checksFor));
    }
    const configured = orderReport(config.releaseOrder, names, ledger);
    if (options.mode === 'exhaustive') {
      const compared = await compareModes(names, ledger);
      agreement = compared.agreement;
      search = compared.replay;
    } else if (options.mode === 'smart') {
      if (configured.safe) {
        // Every complete order has the same number of steps, so a safe configured order is already a shortest one.
        search = { order: config.releaseOrder, reachableStates: walk(config.releaseOrder, n), blockedSteps: [], checksAsked: 0 };
      } else {
        phase = 'Searching for a safe order';
        search = await findSafeOrder(names, ledger);
      }
    }
    const combinationsForOrder = ledger.tested.size;
    if (options.mode !== 'baseline') {
      phase = 'Rollback check';
      const useFound = search.order !== null && !configured.safe;
      rollback = await checkRollback(useFound ? search.order! : config.releaseOrder, useFound ? 'suggested' : 'configured', n, ledger);
    }

    const verdict = options.mode === 'baseline' ? (native.old && native.new) : configured.safe;
    const all = allChecks(n);
    // Checks finish in any order; the report always lists them in the same one.
    const checks = all.map((c) => ledger.results.get(checkKey(c))).filter((r) => r !== undefined);
    const failures = checks.flatMap((c) => c.failureIds.map((id) => active.failures.get(id)!));
    const flaky = checks.filter((c) => c.verdict === 'flaky').length;
    phase = 'Finished';
    const elapsed = Date.now() - started;
    let migrationReport: RunReport['migrationReport'] = null;
    if ((options.checkMigrations ?? options.mode !== 'baseline') && n > 0 && config.migrationRows > 0) {
      phase = 'Migration check';
      say({ message: `Running ${n} migration(s) on tables with ${config.migrationRows} rows` });
      // The planned order says which backends are running at the moment of each migration.
      const states = walk(config.releaseOrder, n);
      const live = config.releaseOrder.flatMap((kind, i) => (kind === 'migrate' ? [versions(states[i]!.backends)] : []));
      migrationReport = await active.checkMigrations(live);
    }
    const deadlocks = provenDeadlocks({ migrationReport });
    const warnings = [
      ...(flaky ? [`${flaky} check(s) gave different results when repeated. They are labelled "flaky" and do not count as broken. Look at them before releasing.`] : []),
      ...(deadlocks.length ? [`While the app is in use, a migration can end in a deadlock: ${deadlocks.join(', ')}. See the migration check.`] : []),
    ];
    const report: RunReport = {
      formatVersion: REPORT_FORMAT,
      tool: 'ReleaseRehearsal',
      project: config.name,
      slug: config.slug,
      description: config.description,
      configPath: config.path,
      mode: options.mode,
      startedAt: new Date(started).toISOString(),
      durationMs: elapsed,
      rehearsalMs: elapsed,
      verdict: verdict ? 'safe' : 'unsafe',
      headline: headline(configured, search, native, options.mode),
      assumptions: ASSUMPTIONS,
      warnings,
      migrations: names,
      scenarios: config.scenarios.map(({ id, title }) => ({ id, title })),
      configured,
      search: { ...search, found: search.order !== null, order: search.order ? orderReport(search.order, names, ledger) : null },
      rollback,
      migrationReport,
      checks,
      failures,
      counts: {
        combinationsTested: ledger.tested.size,
        combinationsTotal: allCombinations(n).length,
        combinationsForOrder,
        crossChecksRun: checks.filter((c) => c.check.type === 'crossData').length,
        crossChecksTotal: all.filter((c) => c.type === 'crossData').length,
        trialsRun: session.trialsRun,
      },
      agreement,
      fixes: [],
    };
    let plan: FixPlan | null = null;
    if (options.mode !== 'baseline' && options.suggestFixes !== false && !configured.safe && native.old && native.new) {
      const routes = findFieldRenames(session.normal.old, session.normal.new);
      plan = await buildCodeFix(config, path.join(options.workDir, 'fixes', config.slug), routes, (r) => active.inspectColumn(r));
    }
    return { report, plan };
  } finally {
    await session.close();
    say({ message: 'Everything was stopped and cleaned up' });
  }
}

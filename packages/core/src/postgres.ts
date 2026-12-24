/**
 * A private PostgreSQL server for one run. It uses the locally installed programs when they
 * exist and otherwise the ones from the embedded-postgres package, but always with its own
 * data folder and port, so databases that belong to the user are never touched.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { ToolError, messageOf } from './errors.ts';
import { freePort, type Watchdog } from './processes.ts';
import type { DatabaseError } from './types.ts';

const run = promisify(execFile);
const USER = 'rehearsal';

interface Programs {
  initdb: string;
  postgres: string;
  source: 'local' | 'embedded';
  version: string;
}

async function versionOf(postgres: string): Promise<string | null> {
  try {
    const { stdout } = await run(postgres, ['--version']);
    return /(\d+(\.\d+)?)/.exec(stdout)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Finds PostgreSQL 13 or newer: first on this machine, then in the npm package. */
export async function findPrograms(): Promise<Programs> {
  if (process.env.REHEARSE_PG !== 'embedded') {
    const folders = (process.env.PATH ?? '').split(path.delimiter);
    for (const root of ['/opt/homebrew/opt', '/usr/local/opt', '/usr/lib/postgresql', '/Applications/Postgres.app/Contents/Versions']) {
      if (existsSync(root)) folders.push(...readdirSync(root).filter((d) => /^(postgresql.*|\d+|latest)$/.test(d)).map((d) => path.join(root, d, 'bin')));
    }
    for (const dir of folders) {
      const initdb = path.join(dir, 'initdb');
      const postgres = path.join(dir, 'postgres');
      if (!dir || !existsSync(initdb) || !existsSync(postgres)) continue;
      const version = await versionOf(postgres);
      if (version && Number.parseInt(version) >= 13) return { initdb, postgres, source: 'local', version };
    }
  }
  try {
    const here = createRequire(import.meta.url);
    const fromPackage = createRequire(here.resolve('embedded-postgres'));
    const platform = process.platform === 'win32' ? 'windows' : process.platform;
    const entry = fromPackage.resolve(`@embedded-postgres/${platform}-${process.arch}`);
    const { initdb, postgres } = await import(pathToFileURL(entry).href) as { initdb: string; postgres: string };
    const version = await versionOf(postgres);
    if (!version) throw new Error(`${postgres} does not run`);
    return { initdb, postgres, source: 'embedded', version };
  } catch (e) {
    throw new ToolError('PostgreSQL was not found on this machine or in the embedded-postgres package. Run "npm install" again.', [messageOf(e)]);
  }
}

/** Creates an empty server data folder once; every run then copies it, which is much faster. */
export async function prepareCluster(workDir: string): Promise<{ programs: Programs; template: string }> {
  const programs = await findPrograms();
  const template = path.join(workDir, `pg-${programs.source}-${programs.version}`);
  if (!existsSync(path.join(template, 'data', 'PG_VERSION'))) {
    mkdirSync(workDir, { recursive: true });
    const making = `${template}.${process.pid}.tmp`;
    mkdirSync(making, { recursive: true, mode: 0o700 });
    const passwordFile = path.join(making, 'password');
    writeFileSync(passwordFile, randomBytes(18).toString('hex'), { mode: 0o600 });
    try {
      await run(programs.initdb, ['-D', path.join(making, 'data'), '-U', USER, '--auth=scram-sha-256', `--pwfile=${passwordFile}`, '--encoding=UTF8', '--locale=C', '--no-sync']);
      rmSync(template, { recursive: true, force: true });
      renameSync(making, template);
    } catch (e) {
      rmSync(making, { recursive: true, force: true });
      if (!existsSync(path.join(template, 'data', 'PG_VERSION'))) throw new ToolError('Could not create the PostgreSQL data folder.', [messageOf(e)]);
    }
  }
  return { programs, template };
}

/** Reads queries and their values from the lines of the server log. */
export function parseQueries(lines: string[]): { sql: string; values: (string | null)[] }[] {
  const found = new Map<string, (string | null)[]>();
  let sql: string | null = null;
  const keep = () => {
    if (sql !== null && /^\s*(?:WITH|SELECT|INSERT|UPDATE|DELETE)\b/i.test(sql) && /\b(?:FROM|INTO|UPDATE)\b/i.test(sql) && !/\bpg_|information_schema/i.test(sql) && !found.has(sql)) found.set(sql, []);
  };
  for (const line of lines) {
    const start = /^LOG:\s+\w{5}: (?:statement|execute [^:]*): (.*)$/.exec(line);
    const details = /^DETAIL:\s+(?:P|p)arameters: (.*)$/.exec(line);
    if (start) {
      keep();
      sql = start[1]!;
    } else if (sql !== null && details) {
      const known = found.has(sql);
      keep();
      if (!known && found.has(sql)) found.set(sql, [...details[1]!.matchAll(/\$\d+ = (?:NULL|'((?:[^']|'')*)')/g)].map((m) => (m[1] === undefined ? null : m[1].replaceAll("''", "'"))));
      sql = null;
    } else if (/^[A-Z]+:\s/.test(line)) {
      keep();
      sql = null;
    } else if (sql !== null) sql += `\n${line}`;
  }
  keep();
  return [...found].map(([text, values]) => ({ sql: text, values }));
}

export class Database {
  #server: ChildProcess;
  #admin: pg.Pool;
  #dir: string;
  #port: number;
  #password: string;
  #watchdog: Watchdog;
  #log = new Map<string, string[]>();
  #counter = 0;
  readonly programs: Programs;

  private constructor(parts: { server: ChildProcess; admin: pg.Pool; dir: string; port: number; password: string; watchdog: Watchdog; programs: Programs }) {
    this.#server = parts.server;
    this.#admin = parts.admin;
    this.#dir = parts.dir;
    this.#port = parts.port;
    this.#password = parts.password;
    this.#watchdog = parts.watchdog;
    this.programs = parts.programs;
  }

  static async start(workDir: string, watchdog: Watchdog): Promise<Database> {
    const { programs, template } = await prepareCluster(workDir);
    const dir = path.join(workDir, 'sessions', `${process.pid}-${randomBytes(4).toString('hex')}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    watchdog.addFolder(dir);
    const data = path.join(dir, 'data');
    cpSync(path.join(template, 'data'), data, { recursive: true, mode: constants.COPYFILE_FICLONE });
    const password = readFileSync(path.join(template, 'password'), 'utf8');
    const port = await freePort();
    const settings: Record<string, string> = {
      port: String(port),
      listen_addresses: '127.0.0.1',
      unix_socket_directories: '',
      max_connections: '150',
      shared_buffers: '64MB',
      // Speed matters more than surviving a power cut: the data is thrown away after the run.
      fsync: 'off',
      synchronous_commit: 'off',
      full_page_writes: 'off',
      autovacuum: 'off',
      log_line_prefix: '@@%d@@ ',
      log_error_verbosity: 'verbose',
      lc_messages: 'C',
    };
    const server = spawn(programs.postgres, ['-D', data, ...Object.entries(settings).flatMap(([k, v]) => ['-c', `${k}=${v}`])], {
      detached: true,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    watchdog.addProcess(server.pid!);
    let early = '';
    let db: Database | null = null;
    let rest = '';
    server.stderr!.on('data', (chunk: Buffer) => {
      early = (early + chunk).slice(-5000);
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) if (db) db.#collect(line);
    });

    const deadline = Date.now() + 20_000;
    for (;;) {
      const admin = new pg.Pool({ host: '127.0.0.1', port, user: USER, password, database: 'postgres', max: 4 });
      admin.on('error', () => {});
      try {
        await admin.query('SELECT 1');
        db = new Database({ server, admin, dir, port, password, watchdog, programs });
        return db;
      } catch (e) {
        await admin.end().catch(() => {});
        if (server.exitCode !== null || Date.now() > deadline) {
          try { process.kill(-server.pid!, 'SIGKILL'); } catch { /* already gone */ }
          rmSync(dir, { recursive: true, force: true });
          throw new ToolError('The private PostgreSQL server did not start.', [messageOf(e), early.trim()]);
        }
        await sleep(30);
      }
    }
  }

  #collect(line: string) {
    const match = /^@@(.*?)@@ (.*)$/.exec(line);
    if (match) {
      const list = this.#log.get(match[1]!) ?? [];
      list.push(match[2]!);
      this.#log.set(match[1]!, list);
      this.#lastLogged = match[1]!;
    } else if (this.#lastLogged) {
      this.#log.get(this.#lastLogged)?.push(line); // continuation of a multi-line statement
    }
  }
  #lastLogged = '';

  /** Errors that PostgreSQL logged for one database, oldest first. */
  errors(name: string): DatabaseError[] {
    const out: DatabaseError[] = [];
    let inStatement = false;
    for (const line of this.#log.get(name) ?? []) {
      const error = /^(?:ERROR|FATAL):\s+(\w{5}): (.*)$/.exec(line);
      const statement = /^STATEMENT:\s+(.*)$/.exec(line);
      const last = out.at(-1);
      if (error) out.push({ code: error[1]!, message: error[2]!, statement: null });
      else if (statement && last) last.statement = statement[1]!;
      else if (inStatement && last && !/^[A-Z]+: /.test(line)) last.statement += `\n${line}`;
      inStatement = statement !== null || (inStatement && !/^[A-Z]+: /.test(line));
    }
    return out;
  }

  /** Makes the server log every query that is sent to one database. */
  async recordQueries(name: string): Promise<void> {
    await this.#admin.query(`ALTER DATABASE ${name} SET log_statement = 'all'`);
  }

  /** The different queries that were recorded, with the values of their first use. */
  queries(name: string): { sql: string; values: (string | null)[] }[] {
    return parseQueries(this.#log.get(name) ?? []);
  }

  async connect(name: string): Promise<pg.Client> {
    const client = new pg.Client({ connectionString: this.url(name) });
    client.on('error', () => {});
    await client.connect();
    return client;
  }

  url(name: string): string {
    return `postgres://${USER}:${this.#password}@127.0.0.1:${this.#port}/${name}`;
  }

  /** Creates a clean database, optionally as a copy of a prepared template. */
  async create(prefix: string, template?: string): Promise<string> {
    const name = `${prefix}_${++this.#counter}`;
    await this.#admin.query(`CREATE DATABASE ${name}${template ? ` TEMPLATE ${template}` : ''}`);
    return name;
  }

  async drop(name: string): Promise<void> {
    await this.#admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    this.#log.delete(name);
  }

  async list(): Promise<string[]> {
    const { rows } = await this.#admin.query(`SELECT datname FROM pg_database WHERE datname NOT IN ('postgres', 'template0', 'template1') ORDER BY datname`);
    return rows.map((r) => r.datname as string);
  }

  async query<T extends pg.QueryResultRow>(name: string, sql: string, values?: unknown[]): Promise<T[]> {
    const client = await this.connect(name);
    try {
      const result = await client.query<T>(sql, values);
      return result.rows ?? [];
    } finally {
      await client.end();
    }
  }

  async runFile(name: string, file: string): Promise<void> {
    await this.query(name, readFileSync(file, 'utf8'));
  }

  /** Stops the server and deletes its data folder, and with it every database of this run. */
  async stop(): Promise<void> {
    await this.#admin.end().catch(() => {});
    const pid = this.#server.pid!;
    if (this.#server.exitCode === null && this.#server.signalCode === null) {
      const exited = new Promise((resolve) => this.#server.once('exit', resolve));
      this.#server.kill('SIGQUIT'); // immediate shutdown; the data is not needed again
      await Promise.race([exited, sleep(5000, null, { ref: false })]);
      try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ }
    }
    this.#watchdog.removeProcess(pid);
    rmSync(this.#dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    this.#watchdog.removeFolder(this.#dir);
  }
}

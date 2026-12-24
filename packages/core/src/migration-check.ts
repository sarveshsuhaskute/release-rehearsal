/**
 * Looks at the moment in which a migration runs, while the app is still in use.
 *  1. Fills the tables with more rows.
 *  2. Runs the migration statement by statement in one transaction and asks PostgreSQL which
 *     locks it holds and which rows it touched. A lock is kept until the end of the transaction,
 *     so every later statement makes it longer.
 *  3. For queries that the app really sent, stops the migration at the critical statement, lets
 *     the query run into the lock, and continues. If both then wait for each other, PostgreSQL
 *     reports a deadlock. Nothing here depends on lucky timing.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { messageOf } from './errors.ts';
import type { AppQuery, MigrationCheck, MigrationFinding, TableLock, Version } from './types.ts';

// ---------- reading SQL ----------

/** Splits a script at its semicolons, but not inside quotes, comments or function bodies. */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  const skipTo = (end: string, from: number) => {
    const at = sql.indexOf(end, from);
    return at === -1 ? sql.length : at + end.length;
  };
  while (i < sql.length) {
    const two = sql.slice(i, i + 2);
    const dollar = sql[i] === '$' ? /^\$(?:[A-Za-z_]\w*)?\$/.exec(sql.slice(i, i + 70)) : null;
    if (two === '--') i = skipTo('\n', i);
    else if (two === '/*') i = skipTo('*/', i + 2);
    else if (sql[i] === "'" || sql[i] === '"') i = skipTo(sql[i]!, i + 1); // a doubled quote simply starts the next string
    else if (dollar) i = skipTo(dollar[0], i + dollar[0].length);
    else if (sql[i] === ';') {
      out.push(sql.slice(start, ++i));
      start = i;
    } else i++;
  }
  out.push(sql.slice(start));
  const bare = (s: string) => s.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, '').replace(/;/g, '').trim();
  return out.map((s) => s.trim()).filter((s) => bare(s) !== '');
}

/** Statements that cannot be part of a transaction, or that manage their own. */
const OWN_TRANSACTION = /\bCONCURRENTLY\b|^\s*(?:BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION|VACUUM|REINDEX|ALTER\s+SYSTEM)\b/i;

const short = (sql: string) => {
  const line = sql.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
};
const mentions = (sql: string, table: string) => new RegExp(`(^|[^\\w$])"?${table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?([^\\w$]|$)`, 'i').test(sql);
const q = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** The first row of a query that always returns one. */
async function one<T extends pg.QueryResultRow>(client: pg.Client, sql: string, values: unknown[] = []): Promise<T> {
  return (await client.query<T>(sql, values)).rows[0]!;
}

// ---------- more rows ----------

interface Column {
  name: string;
  type: string;
  length: number | null;
  automatic: boolean;
}

/** An expression that makes a value different in every copied row, or null when the type does not allow it. */
function vary(c: Column): string | null {
  const name = `s.${q(c.name)}`;
  if (/^(smallint|integer|bigint|numeric)/.test(c.type)) return `${name} + s.copy_number + (SELECT max(${q(c.name)}) FROM source)`;
  if (c.type === 'uuid') return 'gen_random_uuid()';
  if (/^(text|character)/.test(c.type)) {
    if (c.length !== null && c.length < 8) return null;
    const kept = c.length === null ? name : `left(${name}, ${c.length - 8})`;
    return `${kept} || lpad(s.copy_number::text, 8, '0')`;
  }
  if (/^(timestamp|date)/.test(c.type)) return `(${name} + s.copy_number * interval '1 day')::${c.type}`;
  return null;
}

/** Copies the rows of every table until it has about `rows` rows. Returns what could not be enlarged. */
export async function enlarge(client: pg.Client, rows: number): Promise<string[]> {
  const notes: string[] = [];
  const { rows: tables } = await client.query<{ oid: string; name: string; full: string }>(`
    SELECT c.oid::text, c.relname AS name, c.oid::regclass::text AS full FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema') ORDER BY c.relname`);
  await client.query("SET session_replication_role = 'replica'"); // triggers of the app must not run for copied rows
  for (const table of tables) {
    const { count } = await one<{ count: number }>(client, `SELECT count(*)::int AS count FROM ${table.full}`);
    if (count === 0) {
      notes.push(`The table "${table.name}" is empty in the test data, so its size could not be simulated.`);
      continue;
    }
    const { rows: columns } = await client.query<Column>(`
      SELECT a.attname AS name, format_type(a.atttypid, NULL) AS type, CASE WHEN a.atttypmod > 4 AND a.atttypid IN ('varchar'::regtype, 'bpchar'::regtype) THEN a.atttypmod - 4 END AS length,
             (a.attidentity <> '' OR a.attgenerated <> '' OR coalesce(pg_get_expr(d.adbin, d.adrelid), '') LIKE 'nextval(%') AS automatic
        FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE a.attrelid = $1::oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [table.oid]);
    const { rows: unique } = await client.query<{ names: string[]; plain: boolean }>(`
      SELECT array(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)) AS names, i.indexprs IS NULL AS plain
        FROM pg_index i WHERE i.indrelid = $1::oid AND i.indisunique`, [table.oid]);
    const { foreign } = await one<{ foreign: string[] }>(client, `
      SELECT coalesce(array_agg(DISTINCT a.attname::text), '{}') AS foreign FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
       WHERE k.conrelid = $1::oid AND k.contype = 'f'`, [table.oid]);

    const varied = new Map<string, string>();
    const byName = new Map(columns.map((c) => [c.name, c]));
    const possible = unique.every(({ names, plain }) => {
      if (names.some((n) => byName.get(n)?.automatic || varied.has(n))) return true;
      const own = names.filter((n) => !foreign.includes(n));
      const name = plain ? own.find((n) => vary(byName.get(n)!) !== null) : undefined;
      if (!name) return false;
      varied.set(name, vary(byName.get(name)!)!);
      return true;
    });
    const used = columns.filter((c) => !c.automatic);
    try {
      if (!possible) throw new Error('its unique values cannot be varied');
      await client.query(`WITH source AS MATERIALIZED (SELECT * FROM ${table.full})
        INSERT INTO ${table.full} (${used.map((c) => q(c.name)).join(', ')})
        SELECT ${used.map((c) => varied.get(c.name) ?? `s.${q(c.name)}`).join(', ')}
          FROM (SELECT source.*, row_number() OVER () AS copy_number FROM source CROSS JOIN generate_series(1, $1)) s LIMIT $2`,
      [Math.ceil(rows / count), Math.max(0, rows - count)]);
    } catch (e) {
      notes.push(`The table "${table.name}" could not be enlarged (${messageOf(e)}), so its size could not be simulated.`);
    }
  }
  await client.query('RESET session_replication_role');
  return notes;
}

// ---------- one migration ----------

interface Snapshot {
  locks: Map<string, TableLock['blocks']>;
  touched: Map<string, number>;
  storage: Map<string, string>;
  indexes: Map<string, number>;
}

async function snapshot(client: pg.Client): Promise<Snapshot> {
  const { rows } = await client.query<{ name: string; reads: boolean; writes: boolean; touched: string; storage: string; indexes: number }>(`
    SELECT c.oid::regclass::text AS name, coalesce(l.reads, false) AS reads, coalesce(l.writes, false) AS writes,
           coalesce(greatest(s.n_tup_upd + s.n_tup_del, s.seq_tup_read), 0)::text AS touched, coalesce(pg_relation_filenode(c.oid), 0)::text AS storage,
           (SELECT count(*)::int FROM pg_index i WHERE i.indrelid = c.oid) AS indexes
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_stat_xact_user_tables s ON s.relid = c.oid
      LEFT JOIN (SELECT relation, bool_or(mode = 'AccessExclusiveLock') AS reads, bool_or(mode IN ('ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')) AS writes
                   FROM pg_locks WHERE pid = pg_backend_pid() AND locktype = 'relation' AND granted GROUP BY relation) l ON l.relation = c.oid
     WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema')`);
  return {
    locks: new Map(rows.filter((r) => r.writes).map((r) => [r.name, r.reads ? 'reads and writes' : 'writes'])),
    touched: new Map(rows.map((r) => [r.name, Number(r.touched)])),
    storage: new Map(rows.map((r) => [r.name, r.storage])),
    indexes: new Map(rows.map((r) => [r.name, r.indexes])),
  };
}

interface Profile {
  ms: number;
  /** For every existing table that gets locked: the first statement that does it, and the strongest lock. */
  locks: Map<string, { at: number; blocks: TableLock['blocks'] }>;
  /** Statements that go through all rows of a large table. */
  work: { at: number; table: string; how: string }[];
}

async function profile(client: pg.Client, statements: string[], sizes: Map<string, number>, large: number): Promise<Profile> {
  const result: Profile = { ms: 0, locks: new Map(), work: [] };
  await client.query('BEGIN');
  try {
    let before = await snapshot(client);
    for (const [at, statement] of statements.entries()) {
      const started = performance.now();
      await client.query(statement);
      result.ms += performance.now() - started;
      const after = await snapshot(client);
      for (const [table, blocks] of after.locks) {
        if (!sizes.has(table)) continue; // created by this migration, so nobody else uses it yet
        const known = result.locks.get(table);
        if (!known) result.locks.set(table, { at, blocks });
        else if (blocks === 'reads and writes') known.blocks = blocks;
      }
      for (const [table, size] of sizes) {
        if (size < large || !after.storage.has(table)) continue;
        const rows = after.touched.get(table)! - before.touched.get(table)!;
        if (after.storage.get(table) !== before.storage.get(table)) result.work.push({ at, table, how: 'writes a new copy' });
        else if (after.indexes.get(table)! > before.indexes.get(table)!) result.work.push({ at, table, how: 'builds an index over all rows' });
        else if (rows >= size * 0.9) result.work.push({ at, table, how: 'goes through all rows' });
      }
      before = after;
    }
  } finally {
    await client.query('ROLLBACK');
  }
  return result;
}

function longLocks(p: Profile, statements: string[]): MigrationFinding[] {
  const out: MigrationFinding[] = [];
  for (const [table, lock] of p.locks) {
    const during = p.work.filter((w) => w.at >= lock.at);
    if (during.length === 0) continue;
    const byJob = new Map<string, Set<string>>();
    for (const w of during) byJob.set(w.how, (byJob.get(w.how) ?? new Set()).add(`"${w.table}"`));
    const jobs = [...byJob].map(([how, tables]) => `${how} of ${[...tables].join(' and ')}`);
    const onlyIndex = during.every((w) => w.how.startsWith('builds')) && lock.blocks === 'writes';
    out.push({
      kind: 'long-lock',
      table,
      title: `"${table}" is locked for ${lock.blocks} while the migration ${jobs.join(', and ')}`,
      detail: `The bigger the table, the longer the app ${lock.blocks === 'writes' ? 'cannot save anything in it' : 'cannot use it at all'}. The lock starts with: ${short(statements[lock.at]!)}`,
      advice: onlyIndex
        ? 'Build the index with CREATE INDEX CONCURRENTLY, in a step of its own.'
        : 'Split the migration: first only the quick change of the table, then the work on the rows in small batches as a step of its own.',
      query: null,
    });
  }
  return out;
}

// ---------- deadlocks ----------

/** Runs the migration up to one statement, lets a query of the app start, and then continues. */
async function collide(connect: () => Promise<pg.Client>, statements: string[], at: number, query: AppQuery): Promise<boolean> {
  const [migration, app, observer] = await Promise.all([connect(), connect(), connect()]);
  try {
    const { pid } = await one<{ pid: number }>(app, 'SELECT pg_backend_pid() AS pid');
    for (const c of [migration, app]) await c.query("SET deadlock_timeout = '40ms'; SET statement_timeout = '20s'");
    await migration.query('BEGIN');
    for (const s of statements.slice(0, at)) await migration.query(s);
    await app.query('BEGIN');
    let answer: { code?: string } | 'done' | null = null;
    const running = app.query(query.sql, query.values).then(() => { answer = 'done'; }, (e: { code?: string }) => { answer = e; });
    for (;;) {
      const { rows } = await observer.query<{ waits: boolean }>("SELECT coalesce(wait_event_type = 'Lock', false) AS waits FROM pg_stat_activity WHERE pid = $1", [pid]);
      if (answer) return false; // it did not have to wait, so it cannot be part of a deadlock
      if (rows[0]?.waits) break;
      await sleep(5);
    }
    const failure = await migration.query(statements[at]!).then(() => null, (e: { code?: string }) => e);
    await migration.query('ROLLBACK');
    await running;
    return [failure, answer as { code?: string } | null].some((e) => e?.code === '40P01');
  } finally {
    await Promise.all([migration, app, observer].map((c) => c.end().catch(() => {})));
  }
}

async function findDeadlocks(connect: () => Promise<pg.Client>, statements: string[], p: Profile, queries: AppQuery[]): Promise<MigrationFinding[]> {
  const out: MigrationFinding[] = [];
  const order = [...p.locks].sort((a, b) => a[1].at - b[1].at);
  const plain = (table: string) => table.split('.').at(-1)!.replaceAll('"', '');
  for (const [wanted, lock] of order) {
    const held = order.filter(([, l]) => l.at < lock.at).map(([t]) => t);
    const candidates = queries.filter((x) => mentions(x.sql, plain(wanted)) && held.some((t) => mentions(x.sql, plain(t))));
    for (const query of candidates) {
      if (!(await collide(connect, statements, lock.at, query))) continue;
      const other = held.find((t) => mentions(query.sql, plain(t)))!;
      out.push({
        kind: 'deadlock',
        table: wanted,
        title: `The migration and a running query of the ${query.backend} backend can block each other (deadlock)`,
        detail: `The migration holds "${other}" and wants "${wanted}". The query holds "${wanted}" and wants "${other}". PostgreSQL then cancels one of them: either the migration fails, or a user gets an error. This was made to happen on a test database.`,
        advice: 'Change only one table per migration, so that it never holds one table while it waits for another. Set a lock_timeout and repeat the migration if it is hit.',
        query: short(query.sql),
      });
      break; // one proof per statement is enough
    }
  }
  return out;
}

// ---------- all migrations ----------

export interface MigrationInput {
  name: string;
  sql: string;
  /** Backends that run while this migration is applied, according to the release order. */
  live: Version[];
}

export async function checkMigrations(connect: () => Promise<pg.Client>, migrations: MigrationInput[], queries: AppQuery[], rows: number): Promise<{ checks: MigrationCheck[]; notes: string[] }> {
  const client = await connect();
  const checks: MigrationCheck[] = [];
  try {
    const notes = await enlarge(client, rows);
    for (const m of migrations) {
      const statements = splitStatements(m.sql);
      const check: MigrationCheck = { migration: m.name, ms: 0, locks: [], findings: [], notes: [] };
      if (statements.some((s) => OWN_TRANSACTION.test(s))) {
        check.notes.push('Not checked, because it contains a statement that cannot run inside a transaction.');
      } else {
        const { rows: found } = await client.query<{ name: string }>(`SELECT c.oid::regclass::text AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname NOT IN ('pg_catalog', 'information_schema')`);
        const sizes = new Map<string, number>();
        for (const { name } of found) sizes.set(name, (await one<{ n: number }>(client, `SELECT count(*)::int AS n FROM ${name}`)).n);
        const p = await profile(client, statements, sizes, rows / 2);
        check.ms = Math.round(p.ms);
        check.locks = [...p.locks].map(([table, l]) => ({ table, blocks: l.blocks }));
        check.findings = [...await findDeadlocks(connect, statements, p, queries.filter((x) => m.live.includes(x.backend))), ...longLocks(p, statements)];
      }
      checks.push(check);
      await client.query(m.sql);
    }
    return { checks, notes };
  } finally {
    await client.end().catch(() => {});
  }
}

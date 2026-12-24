import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkMigrations } from '../../src/migration-check.ts';
import { Database } from '../../src/postgres.ts';
import { Watchdog } from '../../src/processes.ts';
import type { AppQuery } from '../../src/types.ts';

let dir: string;
let watchdog: Watchdog;
let db: Database;
let base: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'rehearsal-migration-'));
  watchdog = new Watchdog();
  db = await Database.start(dir, watchdog);
  base = await db.create('base');
  await db.query(base, `
    CREATE TABLE visitor (id uuid PRIMARY KEY, name varchar(20) NOT NULL UNIQUE, host text);
    CREATE TABLE visit (id serial PRIMARY KEY, visitor_id uuid NOT NULL REFERENCES visitor (id), page text NOT NULL);
    CREATE TABLE settings (only_one boolean PRIMARY KEY, title text);
    CREATE TABLE empty_table (id int PRIMARY KEY);
    INSERT INTO visitor VALUES ('11111111-1111-4111-8111-111111111111', 'a name of 20 letters', 'x');
    INSERT INTO visit (visitor_id, page) VALUES ('11111111-1111-4111-8111-111111111111', '/'), ('11111111-1111-4111-8111-111111111111', '/b');
    INSERT INTO settings VALUES (true, 'T');`);
});
afterAll(async () => {
  await db.stop();
  await watchdog.close();
  rmSync(dir, { recursive: true, force: true });
});

const join: AppQuery = { backend: 'old', sql: 'SELECT count(*) FROM visitor JOIN visit ON visit.visitor_id = visitor.id WHERE visitor.name = $1', values: ['x'] };

async function check(sql: string | string[], queries: AppQuery[] = [], rows = 300) {
  const name = await db.create('check', base);
  const list = [sql].flat().map((text, i) => ({ name: `${i + 1}.sql`, sql: text, live: ['old' as const] }));
  try {
    return { name, ...await checkMigrations(() => db.connect(name), list, queries, rows) };
  } finally {
    await db.drop(name);
  }
}
const kinds = (r: Awaited<ReturnType<typeof check>>, i = 0) => r.checks[i]!.findings.map((f) => `${f.kind} ${f.table}`);

describe('migration check', () => {
  it('has nothing to say about a quick change', async () => {
    const r = await check('ALTER TABLE visit ADD COLUMN tag text');
    expect(r.checks[0]).toMatchObject({ locks: [{ table: 'visit', blocks: 'reads and writes' }], findings: [] });
    expect(r.notes).toEqual([
      'The table "empty_table" is empty in the test data, so its size could not be simulated.',
      expect.stringContaining('The table "settings" could not be enlarged'),
    ]);
  });

  it('warns when all rows are changed while the table is locked, but not when only rows are locked', async () => {
    const locked = await check("ALTER TABLE visit ADD COLUMN host text; UPDATE visit SET host = 'h'");
    expect(kinds(locked)).toEqual(['long-lock visit']);
    expect(locked.checks[0]!.findings[0]!.title).toBe('"visit" is locked for reads and writes while the migration goes through all rows of "visit"');
    const split = await check(['ALTER TABLE visit ADD COLUMN host text', "UPDATE visit SET host = 'h'"]);
    expect(split.checks.flatMap((c) => c.findings)).toEqual([]);
  });

  it('notices a rewritten table and an index that is built under a lock', async () => {
    const r = await check(['ALTER TABLE visit ALTER COLUMN id TYPE bigint', 'CREATE INDEX ON visit (page)', 'ALTER TABLE visit ALTER COLUMN page SET NOT NULL']);
    expect(r.checks[0]!.findings[0]!.title).toContain('writes a new copy of "visit"');
    expect(r.checks[1]!.findings[0]).toMatchObject({ title: '"visit" is locked for writes while the migration builds an index over all rows of "visit"', advice: expect.stringContaining('CONCURRENTLY') });
  });

  it('proves a deadlock between a migration and a query of the app, every time', async () => {
    const sql = "ALTER TABLE visit ADD COLUMN host text; ALTER TABLE visitor DROP COLUMN host";
    for (let i = 0; i < 3; i++) {
      const [finding] = (await check(sql, [join])).checks[0]!.findings;
      expect(finding).toMatchObject({ kind: 'deadlock', table: 'visitor', query: expect.stringContaining('FROM visitor JOIN visit') });
    }
  });

  it('reports no deadlock when the order of locks is the same, or the query needs only one table', async () => {
    expect(kinds(await check('ALTER TABLE visitor DROP COLUMN host; ALTER TABLE visit ADD COLUMN host text', [join]))).toEqual([]);
    const single: AppQuery = { backend: 'old', sql: 'SELECT host FROM visitor', values: [] };
    expect(kinds(await check('ALTER TABLE visit ADD COLUMN host text; ALTER TABLE visitor DROP COLUMN host', [single]))).toEqual([]);
    const other: AppQuery = { ...join, backend: 'new' }; // the new backend is not running yet
    expect(kinds(await check('ALTER TABLE visit ADD COLUMN host text; ALTER TABLE visitor DROP COLUMN host', [other]))).toEqual([]);
  });

  it('skips what cannot run in a transaction, but still checks the next migration', async () => {
    const r = await check(['CREATE INDEX CONCURRENTLY ON visit (page)', "ALTER TABLE visit ADD COLUMN x text; UPDATE visit SET x = ''"]);
    expect(r.checks[0]).toMatchObject({ findings: [], notes: [expect.stringContaining('cannot run inside a transaction')] });
    expect(kinds(r, 1)).toEqual(['long-lock visit']);
  });
});

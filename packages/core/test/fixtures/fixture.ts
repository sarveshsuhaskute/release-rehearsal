import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stringify } from 'yaml';
import { loadConfig, type Config } from '../../src/config.ts';

export interface Fixture {
  dir: string;
  configPath: string;
  config: Config;
  remove(): void;
}

export interface FixtureOptions {
  oldBackend?: string;
  newBackend?: string;
  oldFrontend?: string;
  newFrontend?: string;
  migrations?: string[];
  order?: string[];
}

const usual = ['start_new_backend', 'retire_old_backend', 'serve_new_frontend', 'retire_old_frontend'];

/** Writes a small old and new app plus a config into a temporary folder. */
export function makeFixture(o: FixtureOptions = {}): Fixture {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'rehearsal-fixture-')));
  const app = path.join(import.meta.dirname, 'app');
  for (const v of ['old', 'new']) cpSync(app, path.join(dir, v), { recursive: true });
  symlinkSync(path.resolve(import.meta.dirname, '../../../../node_modules'), path.join(dir, 'node_modules'));
  mkdirSync(path.join(dir, 'db'));
  writeFileSync(path.join(dir, 'db/schema.sql'), `
    CREATE TABLE kinds (code text PRIMARY KEY, label text NOT NULL);
    CREATE TABLE contacts (id serial PRIMARY KEY, name text NOT NULL, phone text, source text);`);
  writeFileSync(path.join(dir, 'db/seed.sql'), `INSERT INTO kinds VALUES ('home', 'Home'); INSERT INTO contacts (name, phone) VALUES ('Seeded', '111');`);
  const migrations = (o.migrations ?? []).map((sql, i) => {
    writeFileSync(path.join(dir, `db/${i + 1}.sql`), sql);
    return `./db/${i + 1}.sql`;
  });
  const side = (v: 'old' | 'new', backend = '', frontend = '') => ({
    frontend: { dir: `./${v}`, start: `node frontend.mjs ${frontend}`, health: '/' },
    backend: { dir: `./${v}`, start: `node backend.mjs ${backend}`, health: '/health' },
  });
  const configPath = path.join(dir, 'rehearsal.yaml');
  writeFileSync(configPath, stringify({
    version: 1,
    name: 'fixture',
    old: side('old', o.oldBackend, o.oldFrontend),
    new: side('new', o.newBackend, o.newFrontend),
    database: { schema: './db/schema.sql', seed: './db/seed.sql', migrations },
    release_order: o.order ?? [...migrations.map(() => 'migrate'), ...usual],
    scenarios: [{
      id: 'add-contact',
      title: 'Add a contact',
      prepare: [{ open: '/' }, { fill: { id: 'name', value: 'Asha' } }, { fill: { id: 'phone', value: '222' } }, { select: { id: 'kind', value: 'Home' } }],
      submit: [{ click: { id: 'save' } }, { expect: { id: 'message', equals: 'Saved' } }],
      verify: [{ open: '/' }, { expect: { id: 'phone-cell', row: 'Seeded', equals: '111' } }, { expect: { id: 'phone-cell', row: 'Asha', equals: '222' } }],
      saved: [{ table: 'contacts', where: { name: 'Asha' }, expect: { 'phone|mobile': '222' } }],
    }],
  }));
  return { dir, configPath, config: loadConfig(configPath), remove: () => rmSync(dir, { recursive: true, force: true }) };
}

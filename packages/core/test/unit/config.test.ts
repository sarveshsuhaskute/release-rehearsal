import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { ToolError } from '../../src/errors.ts';

let dir: string;

const SCENARIO = `
  - id: save
    title: Save a thing
    prepare: [{ open: / }, { fill: { id: name, value: 5 } }]
    submit: [{ click: { id: save } }]
    verify: [{ open: / }, { expect: { id: name, equals: 5 } }]
`;

function config(changes: Partial<Record<'migrations' | 'order' | 'scenarios' | 'extra' | 'start' | 'version', string>> = {}) {
  return `
version: ${changes.version ?? 1}
name: My Shop!
old:
  frontend: { dir: ./old, start: "${changes.start ?? 'node x.js'}", health: / }
  backend: { dir: ./old, start: node x.js, health: "http://localhost:{port}/health" }
new:
  frontend: { dir: ./new, start: node x.js, health: / }
  backend: { dir: ./new, start: node x.js, health: /health }
database:
  schema: ./schema.sql
  migrations: ${changes.migrations ?? '[./1.sql]'}
release_order: ${changes.order ?? '[migrate, start_new_backend, retire_old_backend, serve_new_frontend, retire_old_frontend]'}
${changes.extra ?? ''}
scenarios:${changes.scenarios ?? SCENARIO}`;
}

function load(source: string) {
  writeFileSync(path.join(dir, 'rehearsal.yaml'), source);
  return loadConfig(path.join(dir, 'rehearsal.yaml'));
}

function errorsOf(source: string): string {
  try {
    load(source);
  } catch (e) {
    expect(e).toBeInstanceOf(ToolError);
    return [(e as ToolError).message, ...(e as ToolError).details].join('\n');
  }
  throw new Error('expected the config to be rejected');
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'rehearsal-config-'));
  for (const d of ['old', 'new']) mkdirSync(path.join(dir, d));
  for (const f of ['schema.sql', '1.sql']) writeFileSync(path.join(dir, f), 'SELECT 1;');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('accepts a complete file, resolves paths and fills in defaults', () => {
    const c = load(config());
    expect(c.slug).toBe('my-shop');
    expect(c.apps.old.backend.dir).toBe(path.join(dir, 'old'));
    expect(c.migrations).toEqual([{ name: '1.sql', file: path.join(dir, '1.sql') }]);
    expect(c.apiPrefix).toBe('/api');
    expect(c.stepTimeoutMs).toBe(10_000);
    expect(c.scenarios[0]!.prepare[1]).toEqual({ fill: { id: 'name', value: '5', optional: false } });
  });

  it('accepts a release without migrations', () => {
    expect(load(config({ migrations: '[]', order: '[start_new_backend, retire_old_backend, serve_new_frontend, retire_old_frontend]' })).migrations).toEqual([]);
  });

  it('names a missing file, broken YAML, and an unsupported version', () => {
    expect(() => loadConfig(path.join(dir, 'nope.yaml'))).toThrow(/Cannot read the config file/);
    expect(errorsOf('name: [unclosed')).toMatch(/not valid YAML/);
    expect(errorsOf(config({ version: '2' }))).toMatch(/version: must be 1/);
  });

  it('reports missing folders and files together', () => {
    rmSync(path.join(dir, 'old'), { recursive: true });
    rmSync(path.join(dir, '1.sql'));
    const text = errorsOf(config());
    expect(text).toMatch(/old\.frontend\.dir: folder not found: \.\/old/);
    expect(text).toMatch(/database\.migrations\.0: file not found/);
  });

  it('reports missing and unknown settings by name', () => {
    expect(errorsOf(config({ start: '' }))).toMatch(/old\.frontend\.start: must not be empty/);
    expect(errorsOf(config({ extra: 'relase_order: []' }))).toMatch(/unknown setting "relase_order"/);
    expect(errorsOf('version: 1\nname: x')).toMatch(/old: is required but missing/);
  });

  it('rejects scenarios that cannot detect anything, bad steps and duplicate ids', () => {
    expect(errorsOf(config({ scenarios: '\n  - { id: a, title: A, prepare: [{ open: / }] }' }))).toMatch(/cannot detect wrong data/);
    expect(errorsOf(config({ scenarios: '\n  - { id: a, title: A, verify: [{ opne: / }] }' }))).toMatch(/scenarios\.0\.verify\.0: must be one of: open, fill/);
    expect(errorsOf(config({ scenarios: '\n  - { id: a, title: A, verify: [{ expect: { id: x, equals: 1 } }] }' }))).toMatch(/must begin with an "open" step/);
    expect(errorsOf(config({ scenarios: SCENARIO + SCENARIO }))).toMatch(/"save" is used more than once/);
  });

  it('accepts a CSS selector instead of a test id, but not both or neither', () => {
    const one = (target: string) => config({ scenarios: `\n  - { id: a, title: A, verify: [{ open: / }, { expect: { ${target}, equals: 1 } }] }` });
    expect(load(one("css: '#total'")).scenarios[0]!.verify[1]).toEqual({ expect: { css: '#total', equals: '1' } });
    expect(errorsOf(one("css: '#total', id: total"))).toMatch(/verify\.1/);
    expect(errorsOf(one('row: x'))).toMatch(/verify\.1/);
  });

  it('explains what is wrong with a release order', () => {
    expect(errorsOf(config({ order: '[jump]' }))).toMatch(/release_order\.0: must be one of: migrate/);
    expect(errorsOf(config({ order: '[retire_old_backend]' }))).toMatch(/new backend has not been started yet/);
    expect(errorsOf(config({ order: '[migrate, migrate]' }))).toMatch(/there are only 1 migration/);
    expect(errorsOf(config({ order: '[migrate, start_new_backend]' }))).toMatch(/missing "retire_old_backend", "serve_new_frontend", "retire_old_frontend"/);
  });
});

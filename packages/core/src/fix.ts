/**
 * Suggests fixes. Two kinds can be written automatically: a column rename becomes "add, copy,
 * keep in sync, drop later", and a renamed API field gets a small Express adapter that accepts
 * both names. Fixes go into a copy of the project; the original is never changed.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseDocument, stringify } from 'yaml';
import type { Config, SavedCheck, Scenario } from './config.ts';
import { parseJson, renamedFields, type Rename } from './diff.ts';
import type { Exchange, FixFile, FixSuggestion, RunReport, StepKind } from './types.ts';

// ---------- what can be fixed ----------

export interface ColumnRename {
  migration: number;
  statement: string;
  table: string;
  old: string;
  new: string;
}

const NAME = String.raw`(?:"[^"]+"|[A-Za-z_][\w$]*)`;
const RENAME = new RegExp(String.raw`ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?((?:${NAME}\.)?${NAME})\s+RENAME\s+(?:COLUMN\s+)?(${NAME})\s+TO\s+(${NAME})\s*;?`, 'gi');
const plain = (name: string) => (name.startsWith('"') ? name.slice(1, -1) : name.toLowerCase());

/** Blanks out SQL comments without moving any other character. */
function withoutComments(sql: string): string {
  return sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
}

export function findColumnRenames(migrationSql: string[]): ColumnRename[] {
  return migrationSql.flatMap((sql, migration) =>
    [...withoutComments(sql).matchAll(RENAME)]
      .filter((m) => !/^(to|constraint)$/i.test(m[2]!))
      .map((m) => ({ migration, statement: sql.slice(m.index, m.index + m[0].length), table: plain(m[1]!.split('.').at(-1)!), old: plain(m[2]!), new: plain(m[3]!) })));
}

export interface RouteRename {
  method: string;
  /** Path pattern as a regular expression; numbers in the path match any value. */
  pattern: string;
  request: Rename[];
  response: Rename[];
}

const routeOf = (x: Exchange) => x.path.split('?')[0]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/\d+(?=\/|$)/g, '/[^/]+');

/**
 * Compares the traffic of the fully old and the fully new version for the same scenario. The
 * data is the same, so a field that changed its name but not its value was renamed.
 */
export function findFieldRenames(oldTraffic: Map<string, Exchange[]>, newTraffic: Map<string, Exchange[]>): RouteRename[] {
  const found = new Map<string, RouteRename>();
  for (const [scenario, before] of oldTraffic) {
    const after = newTraffic.get(scenario) ?? [];
    const used = new Set<number>();
    for (const a of before) {
      const b = after.find((x) => !used.has(x.id) && x.method === a.method && routeOf(x) === routeOf(a));
      if (!b || a.status >= 300 || b.status >= 300) continue;
      used.add(b.id);
      const key = `${a.method} ${routeOf(a)}`;
      const entry = found.get(key) ?? { method: a.method, pattern: routeOf(a), request: [], response: [] };
      const add = (list: Rename[], more: Rename[]) => {
        for (const r of more) if (!list.some((x) => x.old === r.old && x.new === r.new)) list.push(r);
      };
      add(entry.request, renamedFields(parseJson(a.requestBody), parseJson(b.requestBody)));
      add(entry.response, renamedFields(parseJson(a.responseBody), parseJson(b.responseBody)));
      if (entry.request.length + entry.response.length > 0) found.set(key, entry);
    }
  }
  return [...found.values()];
}

// ---------- generated files ----------

export interface ColumnInfo {
  type: string;
  notNull: boolean;
  defaultValue: string | null;
  /** Indexes and constraints on the old column, which the new column does not get automatically. */
  dependents: string[];
}

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Adds the column and the trigger. This needs a lock on the table, so it must not touch any row. */
export function expandSql(r: ColumnRename, info: ColumnInfo): string {
  const fn = q(`sync_${r.table}_${r.old}_${r.new}`);
  const [t, o, n] = [q(r.table), q(r.old), q(r.new)];
  return `-- Step 1 of 3: add the new column beside the old one and keep both in sync from now on.
ALTER TABLE ${t} ADD COLUMN ${n} ${info.type};
${info.notNull ? `ALTER TABLE ${t} ADD CONSTRAINT ${check(r)} CHECK (${n} IS NOT NULL) NOT VALID; -- only for new rows, so no row is read\n` : ''}
CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $sync$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.${n} IS NULL THEN
      NEW.${n} := NEW.${o};       -- written by the old version
    ELSE
      NEW.${o} := NEW.${n};       -- written by the new version
    END IF;
  ELSIF NEW.${n} IS DISTINCT FROM OLD.${n} THEN
    NEW.${o} := NEW.${n};
  ELSIF NEW.${o} IS DISTINCT FROM OLD.${o} THEN
    NEW.${n} := NEW.${o};
  END IF;
  RETURN NEW;
END
$sync$;

CREATE TRIGGER ${fn} BEFORE INSERT OR UPDATE ON ${t}
  FOR EACH ROW EXECUTE FUNCTION ${fn}();
`;
}

const check = (r: ColumnRename) => q(`${r.table}_${r.new}_filled`);

/** Copies the existing rows. Runs after the lock of step 1 is released, so the app can go on working. */
export function copySql(r: ColumnRename, info: ColumnInfo): string {
  const [t, o, n] = [q(r.table), q(r.old), q(r.new)];
  return `-- Step 2 of 3: copy the rows that existed before. On a very large table, do this in batches.
UPDATE ${t} SET ${n} = ${o} WHERE ${n} IS DISTINCT FROM ${o};
${info.notNull ? `ALTER TABLE ${t} VALIDATE CONSTRAINT ${check(r)}; -- reads all rows, but does not block the app\n` : ''}`;
}

export function contractSql(r: ColumnRename, info: ColumnInfo): string {
  const fn = q(`sync_${r.table}_${r.old}_${r.new}`);
  const [t, o, n] = [q(r.table), q(r.old), q(r.new)];
  return `-- Step 3 of 3: run this only after the old backend is retired. Rolling back is not possible afterwards.
DROP TRIGGER ${fn} ON ${t};
DROP FUNCTION ${fn}();
${info.defaultValue !== null ? `ALTER TABLE ${t} ALTER COLUMN ${n} SET DEFAULT ${info.defaultValue};\n` : ''}${info.notNull ? `ALTER TABLE ${t} ALTER COLUMN ${n} SET NOT NULL; -- quick, because the constraint already proves it\nALTER TABLE ${t} DROP CONSTRAINT ${check(r)};\n` : ''}ALTER TABLE ${t} DROP COLUMN ${o};
`;
}

export function adapterSource(routes: RouteRename[], style: 'esm' | 'cjs'): string {
  return `// Accepts and returns both the old and the new name of renamed API fields.
// Remove it once the old frontend is retired.
const ROUTES = ${JSON.stringify(routes, null, 2)};

/** Copies each value to the name that is missing, at every level of the JSON. */
function addNames(value, renames) {
  if (Array.isArray(value)) {
    for (const item of value) addNames(item, renames);
  } else if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const item of Object.values(value)) addNames(item, renames);
    for (const { old, new: current } of renames) {
      if (old in value && !(current in value)) value[current] = value[old];
      else if (current in value && !(old in value)) value[old] = value[current];
    }
  }
  return value;
}

${style === 'esm' ? 'export ' : ''}function releaseAdapter(req, res, next) {
  const route = ROUTES.find((r) => r.method === req.method && new RegExp(\`^\${r.pattern}/?$\`).test(req.path));
  if (route) {
    addNames(req.body, route.request);
    const json = res.json.bind(res);
    // Convert to plain JSON first, so that the objects of the app itself are not changed.
    res.json = (body) => json(body === undefined ? body : addNames(JSON.parse(JSON.stringify(body)), route.response));
  }
  next();
}
${style === 'cjs' ? '\nmodule.exports = { releaseAdapter };\n' : ''}`;
}

/** Adds the adapter after the JSON body parser. Returns null when that line is not found. */
export function installAdapter(source: string): { source: string; style: 'esm' | 'cjs' } | null {
  const parser = /^([ \t]*)([A-Za-z_$][\w$]*)\.use\(\s*(?:[\w$]+\.)?json\([^)]*\)\s*\);?[ \t]*$/m.exec(source);
  if (!parser) return null;
  const style = /^\s*import\s/m.test(source) ? 'esm' : 'cjs';
  const load = style === 'esm' ? "import { releaseAdapter } from './release-adapter.mjs';\n" : "const { releaseAdapter } = require('./release-adapter.cjs');\n";
  const end = parser.index + parser[0].length;
  const changed = `${source.slice(0, end)}\n${parser[1]}${parser[2]}.use(releaseAdapter);${source.slice(end)}`;
  const shebang = /^#!.*\n/.exec(changed)?.[0] ?? '';
  return { source: shebang + load + changed.slice(shebang.length), style };
}

// ---------- the changed copy ----------

/** Copies an app folder. Its packages are linked, not copied, because they are large. */
function copyApp(from: string, to: string) {
  cpSync(from, to, { recursive: true, filter: (src) => path.basename(src) !== 'node_modules' && path.basename(src) !== '.git' });
  for (let dir = from; ; dir = path.dirname(dir)) {
    const packages = path.join(dir, 'node_modules');
    if (existsSync(packages)) return symlinkSync(packages, path.join(to, 'node_modules'));
    if (dir === path.dirname(dir)) return;
  }
}

function entryFile(dir: string, start: string): string | null {
  return start.split(/\s+/).map((w) => w.replace(/^["']|["']$/g, '')).find((w) => /\.[cm]?[jt]s$/.test(w) && existsSync(path.join(dir, w))) ?? null;
}

function writeConfig(file: string, config: Config, parts: { newBackendDir: string; schema: string; seed: string | null; migrations: string[]; order: StepKind[]; scenarios: Scenario[] }) {
  const app = (v: 'old' | 'new', dirs: { backend?: string } = {}) => ({
    frontend: { ...config.apps[v].frontend },
    backend: { ...config.apps[v].backend, ...(dirs.backend ? { dir: dirs.backend } : {}) },
  });
  writeFileSync(file, `# Written by ReleaseRehearsal. The original project was not changed.\n${stringify({
    version: 1,
    name: `${config.name}-fixed`,
    description: `Suggested fix for ${config.name}`,
    old: app('old'),
    new: app('new', { backend: parts.newBackendDir }),
    api_prefix: config.apiPrefix,
    database: { schema: parts.schema, ...(parts.seed ? { seed: parts.seed } : {}), migrations: parts.migrations },
    scenarios: parts.scenarios,
    release_order: parts.order,
    options: { step_timeout_ms: config.stepTimeoutMs, settle_ms: config.settleMs, start_timeout_ms: config.startTimeoutMs, migration_rows: config.migrationRows, ...(config.workers ? { workers: config.workers } : {}) },
  })}`);
}

/** While both columns exist, a saved check that names only one of them would be too strict. */
function allowBothNames(checks: SavedCheck[], renames: ColumnRename[]): SavedCheck[] {
  const widen = (table: string, record: Record<string, string>) => Object.fromEntries(Object.entries(record).map(([key, value]) => {
    const names = new Set(key.split('|'));
    for (const r of renames) if (r.table === table && (names.has(r.old) || names.has(r.new))) names.add(r.old).add(r.new);
    return [[...names].join('|'), value];
  }));
  return checks.map((c) => ({ table: c.table, where: widen(c.table, c.where), expect: widen(c.table, c.expect) }));
}

export type InspectColumn = (rename: ColumnRename) => Promise<ColumnInfo | null>;

export interface FixPlan {
  suggestion: FixSuggestion;
  configPath: string;
}

/** Writes a fixed copy of the project, or returns null when nothing can be fixed automatically. */
export async function buildCodeFix(config: Config, targetDir: string, routes: RouteRename[], inspect: InspectColumn): Promise<FixPlan | null> {
  const sql = config.migrations.map((m) => readFileSync(m.file, 'utf8'));
  const renames = findColumnRenames(sql);
  if (renames.length === 0 && routes.length === 0) return null;

  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(path.join(targetDir, 'db'), { recursive: true });
  const backend = config.apps.new.backend;
  const backendCopy = path.join(targetDir, 'new-backend');
  copyApp(backend.dir, backendCopy);
  const files: FixFile[] = [];
  const notes: string[] = [];
  const write = (relative: string, purpose: string, content: string) => {
    writeFileSync(path.join(targetDir, relative), content);
    files.push({ path: relative, purpose, content });
  };

  const changedSql = [...sql];
  const contract: string[] = [];
  const copies = new Map<number, string[]>();
  for (const r of renames) {
    const info = await inspect(r);
    if (!info) {
      notes.push(`The column "${r.old}" of "${r.table}" could not be inspected, so its rename was left as it is.`);
      continue;
    }
    changedSql[r.migration] = changedSql[r.migration]!.replace(r.statement, () => expandSql(r, info));
    contract.push(contractSql(r, info));
    copies.set(r.migration, [...(copies.get(r.migration) ?? []), copySql(r, info)]);
    if (info.dependents.length) notes.push(`These belong to the old column "${r.old}" and are not recreated for "${r.new}": ${info.dependents.join('; ')}. Add them yourself before dropping the old column.`);
  }
  const migrations = config.migrations.flatMap((m, i) => {
    const same = changedSql[i] === sql[i];
    const relative = same ? `db/${m.name}` : `db/${m.name.replace(/(\.sql)?$/i, '')}_add_and_sync.sql`;
    if (same) cpSync(m.file, path.join(targetDir, relative));
    else write(relative, 'Replaces the rename: adds the new column and keeps both columns in sync.', changedSql[i]!);
    if (!copies.has(i)) return [`./${relative}`];
    const copy = relative.replace('_add_and_sync.sql', '_copy.sql');
    write(copy, 'Copies the existing rows, as a step of its own so that the table is not locked.', copies.get(i)!.join('\n'));
    return [`./${relative}`, `./${copy}`];
  });
  if (contract.length) {
    const relative = `db/${String(migrations.length + 1).padStart(3, '0')}_drop_old_columns.sql`;
    write(relative, 'Runs last, after the old backend is retired: drops the old column and the trigger.', contract.join('\n'));
    migrations.push(`./${relative}`);
  }

  if (routes.length) {
    const entry = entryFile(backendCopy, backend.start);
    const installed = entry ? installAdapter(readFileSync(path.join(backendCopy, entry), 'utf8')) : null;
    if (entry && installed) {
      const name = `release-adapter.${installed.style === 'esm' ? 'mjs' : 'cjs'}`;
      write(path.join('new-backend', path.dirname(entry), name), 'Small Express adapter that accepts and returns both names of the renamed API fields.', adapterSource(routes, installed.style));
      write(path.join('new-backend', entry), 'The new backend with the adapter switched on (one import and one line after the JSON parser).', installed.source);
    } else {
      notes.push('The line that switches on the JSON body parser (app.use(express.json())) was not found, so the adapter could not be installed automatically.');
    }
  }
  if (files.length === 0) return null;

  for (const [from, to] of [[config.schemaFile, 'db/base-schema.sql'], [config.seedFile, 'db/base-seed.sql']] as const) if (from) cpSync(from, path.join(targetDir, to));
  // Keep the order of the team, and put the clean-up migration at the very end.
  let step = 0;
  const order: StepKind[] = config.releaseOrder.flatMap((kind): StepKind[] => (kind === 'migrate' && copies.has(step++) ? ['migrate', 'migrate'] : [kind]));
  if (contract.length) order.push('migrate');
  const scenarios = config.scenarios.map((s) => ({ ...s, saved: allowBothNames(s.saved, renames) }));
  const configPath = path.join(targetDir, 'rehearsal.yaml');
  writeConfig(configPath, config, { newBackendDir: backendCopy, schema: './db/base-schema.sql', seed: config.seedFile ? './db/base-seed.sql' : null, migrations, order, scenarios });

  const parts = [
    ...renames.map((r) => `column ${r.table}.${r.old} → ${r.new}`),
    ...[...new Set(routes.flatMap((r) => [...r.request, ...r.response].map((x) => `API field ${x.old} → ${x.new}`)))],
  ];
  return {
    configPath,
    suggestion: {
      id: 'code-change',
      kind: 'code-change',
      title: `Make the rename in small steps (${parts.join(', ')})`,
      explanation: [
        contract.length ? 'Instead of renaming the column in one step, add the new column, let a trigger keep both columns equal, and then copy the existing rows. Drop the old column only when no old backend is left.' : '',
        routes.length ? 'Let the new backend accept and return both the old and the new field name until the old frontend is retired.' : '',
      ].filter(Boolean).join(' '),
      files, notes,
      status: 'not-tested',
      copyDir: targetDir,
      after: null,
    },
  };
}

// ---------- advice in words ----------

export function buildReorderFix(report: RunReport): FixSuggestion | null {
  const order = report.search.order;
  if (report.configured.safe || !order) return null;
  return {
    id: 'reorder',
    kind: 'reorder',
    title: 'Release the same parts in a different order',
    explanation: `No code change is needed. This order is safe: ${order.steps.map((s, i) => `${i + 1}. ${s.label}`).join('; ')}.`,
    files: [{ path: 'rehearsal.yaml (release_order)', purpose: 'Replace the release_order in the config with this one.', content: `release_order:\n${order.steps.map((s) => `  - ${s.kind}`).join('\n')}\n` }],
    notes: [],
    status: order.safe ? 'verified' : 'failed',
    copyDir: null,
    after: null,
  };
}

/** Changes the release order in a config that this tool wrote. */
export function replaceOrder(configPath: string, order: StepKind[]) {
  const doc = parseDocument(readFileSync(configPath, 'utf8'));
  doc.set('release_order', order);
  writeFileSync(configPath, doc.toString());
}

const ADVICE: { id: string; when: (sql: string, r: RunReport) => boolean; title: string; text: string }[] = [
  {
    id: 'drop-column', when: (sql) => /\bDROP\s+COLUMN\b/i.test(sql), title: 'Drop columns only after nobody uses them',
    text: 'In-between version: a backend that neither reads nor writes the column, while the column still exists. If the new backend stores the same data elsewhere, it must fill both places until the old backend is retired. Drop the column in a later release.',
  },
  {
    id: 'not-null', when: (sql, r) => /SET\s+NOT\s+NULL|ADD\s+COLUMN\s[^;]*NOT\s+NULL/i.test(sql) && hasDatabaseError(r, '23502'), title: 'Add required columns in two steps',
    text: 'In-between version: the column exists but may be empty, or has a default value. First add the column that way and release the backend that fills it. Once the old backend is retired, fill the remaining rows and set NOT NULL.',
  },
  {
    id: 'column-type', when: (sql) => /ALTER\s+COLUMN\s+\S+\s+(SET\s+DATA\s+)?TYPE\b/i.test(sql), title: 'Change a column type with a second column',
    text: 'In-between version: keep the old column, add a new column with the new type, and have a backend that writes both and reads the new one. Remove the old column in a later release.',
  },
  {
    id: 'data-meaning', when: (sql) => /\bUPDATE\b/i.test(sql) && !/ADD\s+COLUMN/i.test(sql), title: 'Do not change the meaning of stored values in place',
    text: 'In-between version: store the new meaning or unit in a new column (for example duration_seconds beside duration) and have a backend that writes both. Old code then never meets a value that it would misread. For changed codes, let the backend accept both the old and the new code.',
  },
  {
    id: 'required-field', when: (_sql, r) => r.failures.some((f) => f.category === 'request-rejected'), title: 'Accept old requests a little longer',
    text: 'In-between version: a new backend that also accepts requests from old pages, by treating the new field as optional or by understanding both formats. Make it strict only after the old frontend is retired.',
  },
  {
    id: 'missing-endpoint', when: (_sql, r) => r.failures.some((f) => f.category === 'missing-endpoint'), title: 'Keep removed endpoints for one more release',
    text: 'In-between version: a new backend that still has the old endpoint, for example as a thin wrapper around the new one. Remove it after the old frontend is retired.',
  },
  {
    id: 'response-change', when: (_sql, r) => r.failures.some((f) => ['page-crash', 'wrong-value'].includes(f.category) && f.spec.reader.frontend !== f.spec.reader.backend), title: 'Keep the old answer format for old pages',
    text: 'In-between version: a new backend that offers the new format under a new address (such as /api/v2/...) or adds new fields beside the old ones. Old pages keep getting what they expect.',
  },
];

function hasDatabaseError(r: RunReport, code: string): boolean {
  return r.failures.some((f) => f.evidence.databaseError?.code === code);
}

/** Explains which in-between version is needed when no fix can be written automatically. */
export function buildAdvice(config: Config, report: RunReport): FixSuggestion[] {
  const sql = config.migrations.map((m) => withoutComments(readFileSync(m.file, 'utf8'))).join('\n');
  const chosen = ADVICE.filter((a) => a.when(sql, report));
  const list = chosen.length ? chosen : [{
    id: 'general', title: 'Add an in-between version',
    text: 'The old and the new version cannot run side by side. Release an in-between version first that understands both the old and the new data and requests, and remove the old behaviour in a later release.',
  }];
  return list.map(({ id, title, text }) => ({ id, kind: 'advice', title, explanation: text, files: [], notes: [], status: 'not-tested', copyDir: null, after: null }));
}

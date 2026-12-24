/** Reads and validates rehearsal.yaml. Every problem is reported at once, in plain English. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseDocument } from 'yaml';
import { z } from 'zod';
import { ToolError } from './errors.ts';
import { START, applyStep } from './model.ts';
import { STEP_KINDS, type StepKind, type Version } from './types.ts';

const text = z.string().min(1, 'must not be empty');
const scalar = z.union([z.string(), z.number(), z.boolean()]).transform(String);

const app = z.strictObject({
  dir: text,
  start: text,
  health: text.regex(/^(\/|https?:\/\/localhost:\{port\}\/)/, 'must be a path such as /health, or a URL such as http://localhost:{port}/health'),
});

/** An element is named by its data-testid ("id") or, for apps without test ids, by a CSS selector ("css"). */
const locator = { id: text.optional(), css: text.optional(), row: scalar.optional() };
const oneName = (v: { id?: string | undefined; css?: string | undefined }) => (v.id === undefined) !== (v.css === undefined);
const ONE_NAME = 'needs exactly one of "id" (the data-testid) or "css" (a CSS selector)';
const step = z.union([
  z.strictObject({ open: text.startsWith('/', 'must start with /') }),
  z.strictObject({ fill: z.strictObject({ ...locator, value: scalar, optional: z.boolean().default(false) }).refine(oneName, ONE_NAME) }),
  z.strictObject({ select: z.strictObject({ ...locator, value: scalar, optional: z.boolean().default(false) }).refine(oneName, ONE_NAME) }),
  z.strictObject({ click: z.strictObject({ ...locator, optional: z.boolean().default(false) }).refine(oneName, ONE_NAME) }),
  z.strictObject({ expect: z.strictObject({ ...locator, contains: scalar.optional(), equals: scalar.optional() })
    .refine(oneName, ONE_NAME)
    .refine((v) => (v.contains === undefined) !== (v.equals === undefined), 'needs exactly one of "contains" or "equals"') }),
], { error: 'must be one of: open, fill, select, click, expect (check the spelling and the fields inside it)' });

const savedCheck = z.strictObject({
  table: text.regex(/^[a-z_][a-z0-9_]*$/i, 'must be a plain table name'),
  where: z.record(z.string(), scalar).refine((o) => Object.keys(o).length > 0, 'needs at least one column'),
  expect: z.record(z.string(), scalar).refine((o) => Object.keys(o).length > 0, 'needs at least one column'),
});

const scenario = z.strictObject({
  id: text.regex(/^[a-z0-9-]+$/, 'may only use lower-case letters, digits and hyphens'),
  title: text,
  prepare: z.array(step).default([]),
  submit: z.array(step).default([]),
  verify: z.array(step).default([]),
  saved: z.array(savedCheck).default([]),
}).refine((s) => s.verify.length + s.saved.length > 0, 'needs at least one "verify" step or "saved" check, otherwise it cannot detect wrong data')
  .refine((s) => s.submit.length === 0 || s.prepare.length > 0, 'has "submit" steps but no "prepare" steps to open the page first')
  .refine((s) => s.verify.length === 0 || 'open' in s.verify[0]!, '"verify" must begin with an "open" step, because it always runs in a fresh page');

const schema = z.strictObject({
  version: z.literal(1, 'must be 1'),
  name: text,
  description: z.string().default(''),
  old: z.strictObject({ frontend: app, backend: app }),
  new: z.strictObject({ frontend: app, backend: app }),
  api_prefix: text.startsWith('/', 'must start with /').default('/api'),
  database: z.strictObject({
    schema: text,
    seed: text.optional(),
    migrations: z.array(text).default([]),
  }),
  scenarios: z.union([text, z.array(z.unknown()).min(1, 'needs at least one scenario')]),
  release_order: z.array(z.enum(STEP_KINDS, { error: `must be one of: ${STEP_KINDS.join(', ')}` })),
  options: z.strictObject({
    step_timeout_ms: z.number().int().min(100).max(60_000).default(10_000),
    settle_ms: z.number().int().min(100).max(60_000).default(1000),
    start_timeout_ms: z.number().int().min(500).max(120_000).default(20_000),
    workers: z.number().int().min(1).max(16).optional(),
    migration_rows: z.number().int().min(0).max(1_000_000).default(5000),
  }).prefault({}),
});

export type Step = z.output<typeof step>;
export type SavedCheck = z.output<typeof savedCheck>;
export type Scenario = z.output<typeof scenario>;

export interface AppSpec {
  dir: string;
  start: string;
  health: string;
}

export interface Config {
  path: string;
  dir: string;
  name: string;
  slug: string;
  description: string;
  apps: Record<Version, { frontend: AppSpec; backend: AppSpec }>;
  apiPrefix: string;
  schemaFile: string;
  seedFile: string | null;
  migrations: { name: string; file: string }[];
  scenarios: Scenario[];
  releaseOrder: StepKind[];
  stepTimeoutMs: number;
  /** A step gives up early once the page has been quiet and unchanged for this long. */
  settleMs: number;
  startTimeoutMs: number;
  workers: number | null;
  /** Rows per table for the migration check; 0 switches it off. */
  migrationRows: number;
}

function problems(error: z.ZodError, prefix = ''): string[] {
  return error.issues.map((issue) => {
    const where = [prefix, ...issue.path.map(String)].filter(Boolean).join('.') || 'file';
    if (issue.code === 'unrecognized_keys') return `${where}: unknown setting ${issue.keys.map((k) => `"${k}"`).join(', ')}`;
    if (issue.code === 'invalid_type' && issue.input === undefined && /undefined/.test(issue.message)) return `${where}: is required but missing`;
    return `${where}: ${issue.message}`;
  });
}

function readYaml(file: string, what: string): unknown {
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    throw new ToolError(`Cannot read the ${what} file: ${file}`);
  }
  const doc = parseDocument(source);
  if (doc.errors.length) throw new ToolError(`The ${what} file is not valid YAML: ${file}`, doc.errors.map((e) => e.message.split('\n')[0]!));
  return doc.toJS();
}

export function loadConfig(configPath: string): Config {
  const file = path.resolve(configPath);
  const dir = path.dirname(file);
  const parsed = schema.safeParse(readYaml(file, 'config'), { reportInput: true });
  if (!parsed.success) throw new ToolError(`The config file has problems: ${file}`, problems(parsed.error));
  const c = parsed.data;
  const found: string[] = [];
  const resolve = (p: string) => path.resolve(dir, p);

  const needFile = (p: string, where: string) => {
    const full = resolve(p);
    if (!existsSync(full) || !statSync(full).isFile()) found.push(`${where}: file not found: ${p}`);
    return full;
  };
  const needApp = (a: AppSpec, where: string): AppSpec => {
    const full = resolve(a.dir);
    if (!existsSync(full) || !statSync(full).isDirectory()) found.push(`${where}.dir: folder not found: ${a.dir}`);
    return { ...a, dir: full };
  };

  const apps = {
    old: { frontend: needApp(c.old.frontend, 'old.frontend'), backend: needApp(c.old.backend, 'old.backend') },
    new: { frontend: needApp(c.new.frontend, 'new.frontend'), backend: needApp(c.new.backend, 'new.backend') },
  };
  const schemaFile = needFile(c.database.schema, 'database.schema');
  const seedFile = c.database.seed ? needFile(c.database.seed, 'database.seed') : null;
  const migrations = c.database.migrations.map((m, i) => ({ name: path.basename(m), file: needFile(m, `database.migrations.${i}`) }));

  let raw: unknown = c.scenarios;
  if (typeof c.scenarios === 'string') {
    const scenarioFile = needFile(c.scenarios, 'scenarios');
    raw = existsSync(scenarioFile) ? readYaml(scenarioFile, 'scenarios') : [];
  }
  const scenarios = z.array(scenario).safeParse(raw, { reportInput: true });
  let list: Scenario[] = [];
  if (scenarios.success) {
    list = scenarios.data;
    if (list.length === 0 && found.length === 0) found.push('scenarios: needs at least one scenario');
    const ids = list.map((s) => s.id);
    for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) found.push(`scenarios: the id "${id}" is used more than once`);
  } else {
    found.push(...problems(scenarios.error, 'scenarios'));
  }
  found.push(...checkOrder(c.release_order, migrations.length));
  if (found.length) throw new ToolError(`The config file has problems: ${file}`, found);

  return {
    path: file,
    dir,
    name: c.name,
    slug: c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project',
    description: c.description,
    apps,
    apiPrefix: c.api_prefix.replace(/\/$/, ''),
    schemaFile,
    seedFile,
    migrations,
    scenarios: list,
    releaseOrder: c.release_order,
    stepTimeoutMs: c.options.step_timeout_ms,
    settleMs: c.options.settle_ms,
    startTimeoutMs: c.options.start_timeout_ms,
    workers: c.options.workers ?? null,
    migrationRows: c.options.migration_rows,
  };
}

/** Checks that the written order only uses allowed steps and finishes the release. */
export function checkOrder(order: StepKind[], migrationCount: number): string[] {
  let state = START;
  for (const [i, kind] of order.entries()) {
    const next = applyStep(state, kind, migrationCount);
    if (!next) {
      const why: Record<StepKind, string> = {
        migrate: `there are only ${migrationCount} migration(s)`,
        start_new_backend: 'the new backend was already started',
        retire_old_backend: state.backends === 'old' ? 'the new backend has not been started yet' : 'the old backend was already retired',
        serve_new_frontend: 'the new frontend is already being served',
        retire_old_frontend: state.frontends === 'old' ? 'the new frontend is not being served yet' : 'the old frontend was already retired',
      };
      return [`release_order.${i}: "${kind}" is not possible here because ${why[kind]}`];
    }
    state = next;
  }
  const missing: string[] = [];
  if (state.stage < migrationCount) missing.push(`${migrationCount - state.stage} more "migrate"`);
  if (state.backends === 'old') missing.push('"start_new_backend"');
  if (state.backends !== 'new') missing.push('"retire_old_backend"');
  if (state.frontends === 'old') missing.push('"serve_new_frontend"');
  if (state.frontends !== 'new') missing.push('"retire_old_frontend"');
  return missing.length ? [`release_order: the release does not finish; missing ${missing.join(', ')}`] : [];
}

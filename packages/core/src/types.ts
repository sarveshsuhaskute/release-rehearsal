/**
 * Shared vocabulary of the tool. This file imports nothing, so that the dashboard
 * can use the same types as the engine.
 */

export type Version = 'old' | 'new';

/** One frontend version, one backend version and one database stage. */
export interface Combination {
  frontend: Version;
  backend: Version;
  stage: number;
}

/** Which versions of one component are live: only old, both, or only new. */
export type Live = 'old' | 'both' | 'new';

export interface ReleaseState {
  frontends: Live;
  backends: Live;
  stage: number;
}

export const STEP_KINDS = [
  'migrate',
  'start_new_backend',
  'retire_old_backend',
  'serve_new_frontend',
  'retire_old_frontend',
] as const;
export type StepKind = (typeof STEP_KINDS)[number];

/**
 * A check is the smallest thing the search can ask the runner about.
 * - combination: do all scenarios pass on one (F, B, D)? Includes the stale-tab
 *   test when F is the old frontend.
 * - crossData: is data written through one backend read correctly through the other?
 */
export type Check =
  | { type: 'combination'; combo: Combination }
  | { type: 'crossData'; writer: Combination; reader: Combination };

export type Verdict = 'pass' | 'broken' | 'flaky';

export type TrialMode = 'fresh' | 'stale-tab' | 'cross-data';

/** One execution of one scenario in one situation, on its own clean database. */
export interface TrialSpec {
  mode: TrialMode;
  scenarioId: string;
  writer: Combination;
  reader: Combination;
}

export interface Exchange {
  id: number;
  at: number;
  method: string;
  path: string;
  requestBody: string | null;
  status: number;
  responseBody: string | null;
  contentType: string;
  backend: Version;
  ms: number;
}

export interface DatabaseError {
  code: string;
  message: string;
  statement: string | null;
}

export interface WrongValue {
  where: string;
  expected: string;
  actual: string;
}

export interface Evidence {
  failedStep: string;
  error: string;
  screenshot: string | null;
  exchange: Exchange | null;
  exchanges: Exchange[];
  serverLog: string;
  databaseError: DatabaseError | null;
  wrongValue: WrongValue | null;
  pageErrors: string[];
  stepLog: string[];
}

export interface Failure {
  id: string;
  spec: TrialSpec;
  scenarioTitle: string;
  title: string;
  cause: string;
  causeKnown: boolean;
  category: CauseCategory;
  verdict: 'broken' | 'flaky';
  /** Outcome of the first run and the two reruns: true = passed. */
  attempts: boolean[];
  evidence: Evidence;
}

export type CauseCategory =
  | 'backend-did-not-start'
  | 'database-error'
  | 'missing-endpoint'
  | 'request-rejected'
  | 'server-error'
  | 'page-crash'
  | 'value-not-saved'
  | 'wrong-value'
  | 'unknown';

export interface CheckResult {
  key: string;
  check: Check;
  verdict: Verdict;
  failureIds: string[];
  trials: number;
  ms: number;
}

export interface OrderStep {
  kind: StepKind;
  label: string;
  /** File name of the migration, for migrate steps. */
  migration?: string;
}

export interface StateReport {
  state: ReleaseState;
  /** null when a check that this state needs was never run. */
  safe: boolean | null;
  failedChecks: string[];
}

export interface OrderReport {
  steps: OrderStep[];
  /** One more entry than steps: the state before the release comes first. */
  states: StateReport[];
  safe: boolean;
}

export interface RollbackPoint {
  afterStep: number;
  result: 'safe' | 'unsafe' | 'not-testable';
  reason: string;
  failureIds: string[];
}

export interface RollbackReport {
  order: 'configured' | 'suggested';
  points: RollbackPoint[];
  /** Index of the first step (0-based) after which rollback is unsafe. */
  firstUnsafeStep: number | null;
}

export interface BlockedStep {
  from: ReleaseState;
  step: OrderStep;
  to: ReleaseState;
  failedCheck: string;
}

export interface SearchReport {
  found: boolean;
  order: OrderReport | null;
  /** When no order exists: the states that could be reached even if every untested check were fine... */
  reachableStates: ReleaseState[];
  /** ...and every step out of them, each blocked by a failed check. */
  blockedSteps: BlockedStep[];
  /** Checks that the search asked for, beyond those of the configured order. */
  checksAsked: number;
}

export interface Counts {
  combinationsTested: number;
  combinationsTotal: number;
  /** Combinations tested before the rollback check started. */
  combinationsForOrder: number;
  crossChecksRun: number;
  crossChecksTotal: number;
  trialsRun: number;
}

export interface Agreement {
  agree: boolean;
  detail: string;
}

export interface FixFile {
  path: string;
  purpose: string;
  content: string;
}

export interface FixSuggestion {
  id: string;
  kind: 'reorder' | 'code-change' | 'advice';
  title: string;
  explanation: string;
  files: FixFile[];
  notes: string[];
  status: 'verified' | 'failed' | 'not-tested';
  /** Folder of the changed copy, for code changes. */
  copyDir: string | null;
  /** Result of rehearsing the changed copy. */
  after: RunReport | null;
}

/** A query that a backend sent during its normal tests. */
export interface AppQuery {
  backend: Version;
  sql: string;
  values: (string | null)[];
}

export interface TableLock {
  table: string;
  blocks: 'reads and writes' | 'writes';
}

export interface MigrationFinding {
  kind: 'deadlock' | 'long-lock';
  table: string;
  title: string;
  detail: string;
  advice: string;
  /** For deadlocks: the query of the app that was used for the proof. */
  query: string | null;
}

export interface MigrationCheck {
  migration: string;
  /** Running time on the enlarged tables. Only a rough guide; findings never depend on it. */
  ms: number;
  locks: TableLock[];
  findings: MigrationFinding[];
  notes: string[];
}

export interface MigrationReport {
  /** Rows per table that were simulated. */
  rows: number;
  /** Different queries of the app that were tried. */
  queries: number;
  checks: MigrationCheck[];
  notes: string[];
}

/** Raise this number when a field of the report is renamed or removed. */
export const REPORT_FORMAT = 3;

export interface RunReport {
  formatVersion: typeof REPORT_FORMAT;
  tool: 'ReleaseRehearsal';
  project: string;
  slug: string;
  description: string;
  configPath: string;
  mode: 'smart' | 'exhaustive' | 'baseline';
  startedAt: string;
  durationMs: number;
  /** Time without building and rehearsing fixes. */
  rehearsalMs: number;
  verdict: 'safe' | 'unsafe';
  headline: string;
  assumptions: string[];
  warnings: string[];
  migrations: string[];
  scenarios: { id: string; title: string }[];
  configured: OrderReport;
  search: SearchReport;
  rollback: RollbackReport | null;
  /** What the migrations do to an app that is in use; null when it was not checked. */
  migrationReport: MigrationReport | null;
  checks: CheckResult[];
  failures: Failure[];
  counts: Counts;
  agreement: Agreement | null;
  fixes: FixSuggestion[];
}

export interface ProgressEvent {
  phase: string;
  message: string;
  check?: { key: string; status: 'running' | Verdict };
  trialsRun?: number;
}

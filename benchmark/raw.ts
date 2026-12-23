/** What the benchmark keeps of each run. */
import type { RunReport } from '@rehearsal/core/types';

export interface RawRun {
  verdict: 'safe' | 'unsafe';
  headline: string;
  seconds: number;
  combinationsTested: number;
  combinationsForOrder: number;
  combinationsTotal: number;
  dataChecks: number;
  scenarioRuns: number;
  /** Broken checks in the configured release order. */
  brokenInOrder: string[];
  flakyChecks: number;
  causes: { check: string; mode: string; cause: string; known: boolean }[];
  safeOrder: string[] | null;
  rollbackLimit: number | null;
  agreement: boolean | null;
  fixes: { kind: string; status: string; title: string }[];
}

export interface RawCase {
  id: string;
  description: string;
  migrations: number;
  startedAt: string;
  /** Load of the computer before the runs (1-minute average); high values make the times longer. */
  load: number;
  baseline: RawRun;
  smart: RawRun;
  exhaustive: RawRun;
}

export function shorten(r: RunReport): RawRun {
  const checkOf = new Map(r.checks.flatMap((c) => c.failureIds.map((id) => [id, c.key] as const)));
  return {
    verdict: r.verdict,
    headline: r.headline,
    seconds: Math.round(r.rehearsalMs / 100) / 10,
    combinationsTested: r.counts.combinationsTested,
    combinationsForOrder: r.counts.combinationsForOrder,
    combinationsTotal: r.counts.combinationsTotal,
    dataChecks: r.counts.crossChecksRun,
    scenarioRuns: r.counts.trialsRun,
    brokenInOrder: [...new Set(r.configured.states.flatMap((s) => s.failedChecks))],
    flakyChecks: r.checks.filter((c) => c.verdict === 'flaky').length,
    causes: r.failures.map((f) => ({ check: checkOf.get(f.id) ?? '', mode: f.spec.mode, cause: f.cause, known: f.causeKnown })),
    safeOrder: r.search.order?.steps.map((s) => s.kind) ?? null,
    rollbackLimit: r.rollback?.firstUnsafeStep ?? null,
    agreement: r.agreement?.agree ?? null,
    fixes: r.fixes.map((f) => ({ kind: f.kind, status: f.status, title: f.title })),
  };
}

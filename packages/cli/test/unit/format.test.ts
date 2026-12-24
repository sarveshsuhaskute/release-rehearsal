import { describe, expect, it } from 'vitest';
import type { Failure, FixSuggestion, OrderReport, ReplayResult, RunReport } from '@rehearsal/core';
import { formatMigrations, formatReplay, formatReport } from '../../src/format.ts';

const state = (stage: number, backends: 'old' | 'both' | 'new' = 'old') => ({ frontends: 'old' as const, backends, stage });
const order = (safe: boolean | null): OrderReport => ({
  steps: [{ kind: 'migrate', label: 'Apply migration 1: 1.sql', migration: '1.sql' }],
  states: [{ state: state(0), safe: true, failedChecks: [] }, { state: state(1), safe, failedChecks: safe === false ? ['combo:old/old/1'] : [] }],
  safe: safe === true,
});
const combo = { frontend: 'old', backend: 'old', stage: 1 } as const;
const failure = { id: 'x-1', verdict: 'broken', title: 'Save: old + old', cause: 'The old backend uses the column "a".', spec: { mode: 'fresh', scenarioId: 's', writer: combo, reader: combo } } as Failure;
const fix = (f: Partial<FixSuggestion>): FixSuggestion => ({ id: 'f', kind: 'advice', title: 'Do it in steps', explanation: 'Because.', files: [], notes: [], status: 'not-tested', copyDir: null, after: null, ...f });

function report(r: Partial<RunReport> = {}): RunReport {
  return {
    formatVersion: 3, tool: 'ReleaseRehearsal', project: 'shop', slug: 'shop', description: 'A change', configPath: '', mode: 'smart', startedAt: '', durationMs: 2500, rehearsalMs: 2500,
    verdict: 'safe', headline: 'All good.', assumptions: ['Old tabs stay open.'], warnings: [], migrations: ['1.sql'], scenarios: [], configured: order(true),
    search: { found: true, order: order(true), reachableStates: [], blockedSteps: [], checksAsked: 0 },
    rollback: { order: 'configured', points: [], firstUnsafeStep: null }, migrationReport: null,
    checks: [{ key: 'combo:old/old/0', check: { type: 'combination', combo: { ...combo, stage: 0 } }, verdict: 'pass', failureIds: [], trials: 1, ms: 1 }],
    failures: [], counts: { combinationsTested: 4, combinationsTotal: 8, combinationsForOrder: 3, crossChecksRun: 1, crossChecksTotal: 16, trialsRun: 9 }, agreement: null, fixes: [], ...r,
  };
}

describe('text report', () => {
  it('shows verdict, grid, effort and assumptions of a safe release', () => {
    const text = formatReport(report());
    expect(text).toContain('SAFE  shop: All good.');
    expect(text).toMatch(/old \+ old\s+✔ ok\s+· not tested/);
    expect(text).toContain('4 of 8 (3 for the release order, the rest for the rollback check)');
    expect(text).toContain('Time: 2.5 s');
    expect(text).toContain('- Old tabs stay open.');
    expect(text).not.toContain('Failures');
  });

  it('shows failures, the proof, the rollback limit, fixes and warnings of an unsafe release', () => {
    const text = formatReport(report({
      verdict: 'unsafe', configured: order(false), failures: [failure], warnings: ['1 check(s) gave different results'],
      search: { found: false, order: null, reachableStates: [state(0)], blockedSteps: [{ from: state(0), to: state(1), step: order(false).steps[0]!, failedCheck: 'combo:old/old/1' }], checksAsked: 1 },
      rollback: { order: 'configured', points: [], firstUnsafeStep: 0 },
      fixes: [fix({}), fix({ kind: 'code-change', status: 'verified', copyDir: '/copy', files: [{ path: 'a.sql', purpose: 'adds a column', content: '' }], notes: ['An index is missing.'], after: report() }), fix({ status: 'failed' })],
    }));
    for (const part of ['UNSAFE', 'could not get past 1 state(s)', 'Apply migration 1: 1.sql (from frontend old, backend old, stage 0) → combo:old/old/1', 'rollback is unsafe from here on',
      'x-1', 'uses the column "a"', 'advice, not tested', 'VERIFIED by a second rehearsal', 'tested, but it does not make the release safe', 'a.sql: adds a column', 'Note: An index is missing.', 'gave different results']) expect(text).toContain(part);
  });

  it('shows another safe order, agreement of both modes, and failures outside a safe order', () => {
    expect(formatReport(report({ configured: order(false), verdict: 'unsafe', rollback: { order: 'suggested', points: [], firstUnsafeStep: 0 } }))).toContain('Safe order that was found');
    expect(formatReport(report({ mode: 'exhaustive', agreement: { agree: true, detail: 'Both methods agree.' } }))).toContain('✔ Both methods agree.');
    expect(formatReport(report({ failures: [failure] }))).toContain('None of these happen in the release order of the config');
    expect(formatReport(report({ mode: 'baseline', configured: order(null) }))).not.toContain('Release order');
  });
});

describe('text of the migration check', () => {
  it('marks quick, slow, blocked and skipped migrations', () => {
    const base = { ms: 1, locks: [{ table: 'a', blocks: 'writes' as const }], notes: [] };
    const finding = { table: 'a', title: 'T', detail: 'D', advice: 'A' };
    const text = formatMigrations({
      rows: 100, queries: 3, notes: ['The table "b" is empty.'],
      checks: [
        { ...base, migration: '1.sql', locks: [], findings: [] },
        { ...base, migration: '2.sql', findings: [{ ...finding, kind: 'long-lock', query: null }] },
        { ...base, migration: '3.sql', findings: [{ ...finding, kind: 'deadlock', query: 'SELECT 1 FROM a' }] },
        { ...base, migration: '4.sql', findings: [], notes: ['Not checked.'] },
      ],
    });
    expect(text).toMatch(/1\.sql {2}✔ no long lock\n {4}Locks: no table that is in use/);
    expect(text).toMatch(/2\.sql {2}! long lock on large tables\n {4}Locks: a \(blocks writes\)/);
    expect(text).toMatch(/3\.sql {2}✘ DEADLOCK[^]*Query: SELECT 1 FROM a/);
    expect(text).toMatch(/4\.sql {2}· not checked\n {4}Not checked\./);
    expect(text).toContain('100 rows per table and 3 different queries');
  });
});

describe('text of a replay', () => {
  const replay = (r: Partial<ReplayResult>): string => formatReplay({ id: 'x-1', before: failure, reproduced: false, detail: 'Detail.', now: null, ...r });
  it('tells the three outcomes apart', () => {
    const now = { cause: 'C', error: 'E', stepLog: ['ok: open /'] };
    expect(replay({})).toContain('It passed this time.');
    expect(replay({ now })).toContain('A different failure happened.');
    expect(replay({ now, reproduced: true })).toMatch(/The failure happened again\.[^]*Cause now: {3}C[^]*ok: open \//);
  });
});

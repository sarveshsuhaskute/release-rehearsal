import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { barChart } from './chart.ts';
import type { RawCase, RawRun } from './raw.ts';
import { scoreCase, toCsv } from './scoring.ts';

const run = (r: Partial<RawRun>): RawRun => ({
  verdict: 'safe', headline: '', seconds: 1, combinationsTested: 1, combinationsForOrder: 1, combinationsTotal: 4, dataChecks: 0, scenarioRuns: 1,
  brokenInOrder: [], flakyChecks: 0, causes: [], safeOrder: [], rollbackLimit: null, agreement: null, fixes: [], ...r,
});
const raw = (smart: Partial<RawRun>, baseline: Partial<RawRun> = {}, exhaustive: Partial<RawRun> = smart): RawCase => ({
  id: 'case-01', description: '', migrations: 0, startedAt: '', load: 0, smart: run(smart), baseline: run(baseline), exhaustive: run({ agreement: true, ...exhaustive }),
});
const bug = { bug: 'x', broken: 'combo:old/new/0', safe_order_exists: false };

describe('scoring', () => {
  it('counts a bug as caught only when the right check is named', () => {
    expect(scoreCase(raw({ verdict: 'unsafe', brokenInOrder: ['combo:old/new/0'], safeOrder: null }), bug)).toMatchObject({ caught: true, orderAnswerCorrect: true, modesAgree: true });
    expect(scoreCase(raw({ verdict: 'unsafe', brokenInOrder: ['combo:new/new/0'] }), bug)).toMatchObject({ alarm: true, caught: false, orderAnswerCorrect: false });
    expect(scoreCase(raw({}), bug)).toMatchObject({ caught: false, falseAlarm: false });
  });

  it('counts an alarm on a safe release as false, for the tool and the baseline', () => {
    const none = { bug: 'none', safe_order_exists: true };
    expect(scoreCase(raw({ verdict: 'unsafe' }), none)).toMatchObject({ falseAlarm: true, caught: false });
    expect(scoreCase(raw({}, { verdict: 'unsafe' }), none)).toMatchObject({ baselineFalseAlarm: true, normalTestsPass: false });
  });

  it('notices when the two modes disagree', () => {
    expect(scoreCase(raw({}, {}, { verdict: 'unsafe' }), bug).modesAgree).toBe(false);
  });

  it('writes valid CSV and SVG', () => {
    expect(toCsv([{ a: 1, b: 'x, "y"' }, { a: null, b: true }])).toBe('a,b\n1,"x, ""y"""\n,true\n');
    const svg = barChart({ title: 'A & B', subtitle: '', unit: '', series: [{ name: 's', colour: '#000' }], rows: [{ label: '<x>', values: [0] }] });
    expect(svg).toContain('A &amp; B');
    expect(svg).not.toMatch(/NaN|Infinity|<x>/);
  });
});

describe('honesty of the benchmark', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const sources = (dir: string) => (readdirSync(path.join(root, dir), { recursive: true }) as string[]).filter((f) => /\.(m?js|tsx?)$/.test(f) && !/node_modules|dist/.test(f)).map((f) => path.join(root, dir, f));

  it('only the scorer reads the answers; the tool does not even know the case names', () => {
    for (const file of ['packages/core/src', 'packages/cli/src', 'packages/cli/bin', 'packages/dashboard/src'].flatMap(sources)) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/answers\.yaml|case-\d|planted/);
    }
    for (const file of ['benchmark/run.ts', 'demo/build-demo.ts']) expect(readFileSync(path.join(root, file), 'utf8')).not.toMatch(/answers\.yaml/);
  });
});

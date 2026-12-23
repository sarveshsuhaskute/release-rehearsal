/** Scores the raw results. This is the only program that reads the correct answers. */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { barChart } from './chart.ts';
import type { RawCase } from './raw.ts';
import { scoreCase, toCsv, type Answer } from './scoring.ts';

const here = import.meta.dirname;
const out = path.join(here, 'results');
const answers = parse(readFileSync(path.join(here, 'answers.yaml'), 'utf8')) as Record<string, Answer>;
const raws = readdirSync(path.join(out, 'raw')).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(path.join(out, 'raw', f), 'utf8')) as RawCase);

const missing = Object.keys(answers).filter((id) => !raws.some((r) => r.id === id));
if (missing.length) {
  console.error(`Not scored: there are no results yet for ${missing.join(', ')}.`);
  process.exit(2);
}

const scores = raws.map((r) => scoreCase(r, answers[r.id]!));
const count = (test: (s: (typeof scores)[number]) => boolean) => scores.filter(test).length;
const sum = (pick: (r: RawCase) => number) => Math.round(raws.reduce((n, r) => n + pick(r), 0) * 10) / 10;
const fixes = raws.flatMap((r) => r.smart.fixes.map((f) => ({ id: r.id, ...f })));
const planted = count((s) => s.planted);
const failures = raws.flatMap((r) => r.smart.causes);

const summary = {
  note: 'The bugs were planted by the author of the tool, so these results may not carry over to real projects.',
  measuredFrom: raws.map((r) => r.startedAt).sort()[0],
  measuredTo: raws.map((r) => r.startedAt).sort().at(-1),
  machine: `${os.cpus()[0]?.model}, ${os.cpus().length} cores, Node ${process.version}`,
  loadDuringRuns: { lowest: Math.min(...raws.map((r) => r.load)), highest: Math.max(...raws.map((r) => r.load)) },
  cases: raws.length,
  normalTestsPass: count((s) => s.normalTestsPass),
  planted,
  safeReleases: raws.length - planted,
  bugsCaught: count((s) => s.caught),
  falseAlarms: count((s) => s.falseAlarm),
  baselineBugsCaught: count((s) => s.baselineCaught),
  baselineFalseAlarms: count((s) => s.baselineFalseAlarm),
  orderAnswersCorrect: count((s) => s.orderAnswerCorrect),
  modesAgree: count((s) => s.modesAgree),
  combinations: { smart: sum((r) => r.smart.combinationsTested), smartForOrderOnly: sum((r) => r.smart.combinationsForOrder), exhaustive: sum((r) => r.exhaustive.combinationsTested) },
  dataChecks: { smart: sum((r) => r.smart.dataChecks), exhaustive: sum((r) => r.exhaustive.dataChecks) },
  scenarioRuns: { baseline: sum((r) => r.baseline.scenarioRuns), smart: sum((r) => r.smart.scenarioRuns), exhaustive: sum((r) => r.exhaustive.scenarioRuns) },
  seconds: { baseline: sum((r) => r.baseline.seconds), smart: sum((r) => r.smart.seconds), exhaustive: sum((r) => r.exhaustive.seconds) },
  flakyChecks: sum((r) => r.smart.flakyChecks + r.exhaustive.flakyChecks),
  codeFixes: { suggested: fixes.filter((f) => f.kind === 'code-change').length, verified: fixes.filter((f) => f.kind === 'code-change' && f.status === 'verified').length },
  reorderFixes: { suggested: fixes.filter((f) => f.kind === 'reorder').length, verified: fixes.filter((f) => f.kind === 'reorder' && f.status === 'verified').length },
  adviceOnly: raws.filter((r) => r.smart.fixes.length > 0 && r.smart.fixes.every((f) => f.kind === 'advice')).length,
  causes: { total: failures.length, known: failures.filter((f) => f.known).length },
};

const rows = raws.map((r, i) => ({
  case: r.id, planted_bug: scores[i]!.bug, migrations: r.migrations, normal_tests_pass: scores[i]!.normalTestsPass,
  tool_verdict: r.smart.verdict, bug_caught: scores[i]!.planted ? scores[i]!.caught : null, false_alarm: scores[i]!.planted ? null : scores[i]!.falseAlarm,
  baseline_verdict: r.baseline.verdict, baseline_bug_caught: scores[i]!.planted ? scores[i]!.baselineCaught : null, baseline_false_alarm: scores[i]!.planted ? null : scores[i]!.baselineFalseAlarm,
  safe_order_found: r.smart.safeOrder !== null, order_answer_correct: scores[i]!.orderAnswerCorrect, modes_agree: scores[i]!.modesAgree,
  combinations_smart: r.smart.combinationsTested, combinations_smart_order_only: r.smart.combinationsForOrder, combinations_exhaustive: r.exhaustive.combinationsTested,
  scenario_runs_baseline: r.baseline.scenarioRuns, scenario_runs_smart: r.smart.scenarioRuns, scenario_runs_exhaustive: r.exhaustive.scenarioRuns,
  seconds_baseline: r.baseline.seconds, seconds_smart: r.smart.seconds, seconds_exhaustive: r.exhaustive.seconds,
  fix: r.smart.fixes.map((f) => `${f.kind}: ${f.status}`).join('; ') || null, machine_load: r.load,
}));

const TOOL = '#257de0';
const OTHER = '#f47230';
const THIRD = '#00b894';
const label = (i: number) => `${raws[i]!.id.replace('case-', '')}  ${scores[i]!.bug === 'none' ? 'safe release' : scores[i]!.bug}`;
const of = (n: number, total: number) => `${n} of ${total}`;
const safeCount = raws.length - planted;
const charts: Record<string, string> = {
  'detection.svg': barChart({
    title: 'Bugs caught and false alarms', subtitle: `${planted} releases with a planted bug, ${safeCount} safe releases. The author planted the bugs.`, unit: 'releases', max: planted,
    series: [{ name: 'ReleaseRehearsal', colour: TOOL }, { name: 'Baseline: only fully old and fully new', colour: OTHER }],
    rows: [
      { label: 'Planted bugs caught', values: [summary.bugsCaught, summary.baselineBugsCaught], texts: [of(summary.bugsCaught, planted), of(summary.baselineBugsCaught, planted)] },
      { label: 'False alarms on safe releases', values: [summary.falseAlarms, summary.baselineFalseAlarms], texts: [of(summary.falseAlarms, safeCount), of(summary.baselineFalseAlarms, safeCount)] },
    ],
  }),
  'combinations.svg': barChart({
    title: 'Combinations tested per release', subtitle: `In total ${summary.combinations.smart} in smart mode and ${summary.combinations.exhaustive} in exhaustive mode. Includes the rollback check.`, unit: 'combinations',
    series: [{ name: 'Smart', colour: TOOL }, { name: 'Exhaustive', colour: OTHER }],
    rows: raws.map((r, i) => ({ label: label(i), values: [r.smart.combinationsTested, r.exhaustive.combinationsTested] })),
  }),
  'time.svg': barChart({
    title: 'Time per release', subtitle: `Without the time for testing fixes. Load average ${summary.loadDuringRuns.lowest} to ${summary.loadDuringRuns.highest}, from this benchmark and other programs.`, unit: 'seconds',
    series: [{ name: 'Baseline', colour: THIRD }, { name: 'Smart', colour: TOOL }, { name: 'Exhaustive', colour: OTHER }],
    rows: raws.map((r, i) => ({ label: label(i), values: [r.baseline.seconds, r.smart.seconds, r.exhaustive.seconds] })),
  }),
  'fixes.svg': barChart({
    title: `Suggested fixes for the ${summary.bugsCaught} releases called unsafe`, subtitle: 'Verified: the changed copy passed a second rehearsal, or every state of the new order was tested.', unit: 'releases',
    series: [{ name: 'Releases', colour: TOOL }],
    rows: [
      { label: 'Another order, verified', values: [summary.reorderFixes.verified] },
      { label: 'Code change, verified', values: [summary.codeFixes.verified] },
      { label: 'Code change, not verified', values: [summary.codeFixes.suggested - summary.codeFixes.verified] },
      { label: 'Advice in words only', values: [summary.adviceOnly] },
    ],
  }),
};

writeFileSync(path.join(out, 'results.csv'), toCsv(rows));
writeFileSync(path.join(out, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
for (const [name, svg] of Object.entries(charts)) writeFileSync(path.join(out, name), svg);

console.log(`
Benchmark result (${summary.cases} releases; the bugs were planted by the author, so real projects may differ)
  Normal tests pass on fully old and fully new:  ${of(summary.normalTestsPass, summary.cases)}
  Planted bugs caught:   tool ${of(summary.bugsCaught, planted)}, baseline ${of(summary.baselineBugsCaught, planted)}
  False alarms:          tool ${of(summary.falseAlarms, safeCount)}, baseline ${of(summary.baselineFalseAlarms, safeCount)}
  "Does a safe order exist?" answered correctly: ${of(summary.orderAnswersCorrect, summary.cases)}
  Smart and exhaustive mode agree:               ${of(summary.modesAgree, summary.cases)}
  Combinations tested:   smart ${summary.combinations.smart}, exhaustive ${summary.combinations.exhaustive}
  Time:                  baseline ${summary.seconds.baseline} s, smart ${summary.seconds.smart} s, exhaustive ${summary.seconds.exhaustive} s
  Code fixes:            ${summary.codeFixes.verified} verified of ${summary.codeFixes.suggested} suggested
  Other release orders:  ${summary.reorderFixes.verified} verified of ${summary.reorderFixes.suggested} suggested
Saved in ${path.relative(process.cwd(), out) || '.'}`);

if (summary.normalTestsPass !== summary.cases) {
  console.error('\nSome releases fail their normal tests, so the benchmark is not valid.');
  process.exit(2);
}

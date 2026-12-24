/** Plain-text reports for the terminal. */
import type { FixSuggestion, MigrationReport, OrderReport, ReplayResult, RunReport, Verdict } from '@rehearsal/core';
import { stripVTControlCharacters } from 'node:util';
import { comboKey } from '@rehearsal/core';

const useColour = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const paint = (code: number) => (s: string) => (useColour ? `\x1b[${code}m${s}\x1b[0m` : s);
export const bold = paint(1);
export const dim = paint(2);
const red = paint(31);
const green = paint(32);
const yellow = paint(33);

const heading = (s: string) => `\n${bold(s)}\n`;
const MARK: Record<Verdict | 'untested', string> = { pass: green('✔ ok'), broken: red('✘ BROKEN'), flaky: yellow('~ flaky'), untested: dim('· not tested') };

function grid(r: RunReport): string {
  const verdicts = new Map(r.checks.filter((c) => c.check.type === 'combination').map((c) => [c.key, c.verdict]));
  const cell = (key: string) => {
    const mark = MARK[verdicts.get(`combo:${key}`) ?? 'untested'];
    return mark + ' '.repeat(Math.max(1, 15 - stripVTControlCharacters(mark).length));
  };
  const lines = [`  ${'frontend + backend'.padEnd(20)}${Array.from({ length: r.migrations.length + 1 }, (_, d) => `stage ${d}`.padEnd(15)).join('')}`];
  for (const frontend of ['old', 'new'] as const) {
    for (const backend of ['old', 'new'] as const) {
      lines.push(`  ${`${frontend} + ${backend}`.padEnd(20)}${Array.from({ length: r.migrations.length + 1 }, (_, stage) => cell(comboKey({ frontend, backend, stage }))).join('')}`);
    }
  }
  return lines.join('\n');
}

function order(o: OrderReport, limit: number | null): string {
  return o.steps.map((step, i) => {
    const after = o.states[i + 1]!;
    const mark = after.safe === null ? MARK.untested : after.safe ? green('✔ safe') : red('✘ UNSAFE');
    const rollback = limit === i ? yellow('\n     ── rollback is unsafe from here on ──') : '';
    return `  ${i + 1}. ${step.label}\n     ${mark}${rollback}`;
  }).join('\n');
}

function fix(f: FixSuggestion): string {
  const status = { verified: green('VERIFIED by a second rehearsal'), failed: red('tested, but it does not make the release safe'), 'not-tested': dim('advice, not tested') }[f.status];
  const lines = [`  ${bold(f.title)}`, `  Status: ${f.kind === 'reorder' && f.status === 'verified' ? green('VERIFIED: every state of this order was tested') : status}`, `  ${f.explanation}`];
  if (f.copyDir) lines.push(`  Changed copy: ${f.copyDir}`, ...f.files.map((x) => `    ${x.path}: ${x.purpose}`));
  lines.push(...f.notes.map((n) => `  Note: ${n}`));
  if (f.after) lines.push(`  Order that was rehearsed:\n${order(f.after.configured, f.after.rollback?.firstUnsafeStep ?? null)}`);
  return lines.join('\n');
}

export function formatMigrations(m: MigrationReport): string {
  const out: string[] = [];
  for (const c of m.checks) {
    const locks = c.locks.map((l) => `${l.table} (blocks ${l.blocks})`).join(', ') || 'no table that is in use';
    const mark = c.findings.some((f) => f.kind === 'deadlock') ? red('✘ DEADLOCK') : c.findings.length ? yellow('! long lock on large tables') : c.notes.length ? dim('· not checked') : green('✔ no long lock');
    out.push(`  ${bold(c.migration)}  ${mark}`);
    if (!c.notes.length) out.push(`    Locks: ${locks}`);
    for (const f of c.findings) out.push(`    ${f.kind === 'deadlock' ? red('✘') : yellow('!')} ${f.title}`, `      ${f.detail}`, ...(f.query ? [`      Query: ${f.query}`] : []), `      Advice: ${f.advice}`);
    out.push(...c.notes.map((n) => `    ${n}`));
  }
  out.push(dim(`  Tried with ${m.rows} rows per table and ${m.queries} different queries that the app sent during its tests.`), ...m.notes.map((n) => dim(`  ${n}`)));
  return out.join('\n');
}

export function formatReport(r: RunReport): string {
  const out: string[] = [];
  const limitFor = (which: 'configured' | 'suggested') => (r.rollback?.order === which ? r.rollback.firstUnsafeStep : null);
  out.push(heading(`${r.verdict === 'safe' ? green('SAFE') : red('UNSAFE')}  ${r.project}: ${r.headline}`));
  if (r.description) out.push(`${r.description}\n`);
  out.push(heading('Combinations'), grid(r));
  if (r.migrations.length) out.push(dim(`  Stage 0 is the database before the release.${r.migrations.map((m, i) => ` Stage ${i + 1}: after ${m}.`).join('')}`));
  if (r.mode !== 'baseline') out.push(heading('Release order in the config'), order(r.configured, limitFor('configured')));
  if (!r.configured.safe && r.search.order) out.push(heading('Safe order that was found'), order(r.search.order, limitFor('suggested')));
  if (r.mode !== 'baseline' && !r.search.found) {
    out.push(heading('Why no safe order exists'), `  Even if everything that was not tested worked, the release could not get past ${r.search.reachableStates.length} state(s). Every step out of them leads to a failed check:`);
    const seen = new Set<string>();
    for (const b of r.search.blockedSteps) {
      const line = `  - ${b.step.label} (from frontend ${b.from.frontends}, backend ${b.from.backends}, stage ${b.from.stage}) → ${b.failedCheck}`;
      if (!seen.has(line)) out.push(line);
      seen.add(line);
    }
  }
  if (r.failures.length) {
    out.push(heading(`Failures (${r.failures.length})`));
    if (r.verdict === 'safe') out.push('  None of these happen in the release order of the config. They appear after a rollback that comes too late, or in states that this order avoids.');
    for (const f of r.failures) out.push(`  ${f.verdict === 'broken' ? red('✘') : yellow('~ flaky')} ${bold(f.id)}  ${f.title}\n    ${f.cause}`);
    out.push(dim('  Run "rehearse replay <id>" to repeat one of them.'));
  }
  if (r.migrationReport) out.push(heading('What the migrations do to an app in use'), formatMigrations(r.migrationReport));
  if (r.fixes.length) out.push(heading('Suggested fixes'), r.fixes.map(fix).join('\n\n'));
  const c = r.counts;
  out.push(heading('Effort'), `  Combinations tested: ${c.combinationsTested} of ${c.combinationsTotal}${r.mode === 'smart' && c.combinationsForOrder < c.combinationsTested ? ` (${c.combinationsForOrder} for the release order, the rest for the rollback check)` : ''}`,
    `  Data checks between backends: ${c.crossChecksRun} of ${c.crossChecksTotal}`, `  Scenario runs: ${c.trialsRun}`, `  Time: ${(r.durationMs / 1000).toFixed(1)} s`);
  if (r.agreement) out.push(`  ${r.agreement.agree ? green('✔') : red('✘')} ${r.agreement.detail}`);
  if (r.warnings.length) out.push(heading('Warnings'), ...r.warnings.map((w) => yellow(`  ${w}`)));
  out.push(heading('Assumptions'), ...r.assumptions.map((a) => `  - ${a}`));
  return out.join('\n');
}

export function formatReplay(r: ReplayResult): string {
  const lines = [heading(`Replay of ${r.id}`), `  ${r.before.title}`, `  Saved cause: ${r.before.cause}`, '', `  ${r.reproduced ? red('✘ The failure happened again.') : r.now ? yellow('~ A different failure happened.') : green('✔ It passed this time.')} ${r.detail}`];
  if (r.now) lines.push(`  Cause now:   ${r.now.cause}`, '', ...r.now.stepLog.map((s) => `    ${s}`), `    ${r.now.error}`);
  return lines.join('\n');
}

import type { ReactNode } from 'react';
import { comboKey } from '@rehearsal/core/model';
import type { CheckResult, MigrationReport, OrderReport, RollbackReport, RunReport, Verdict, Version } from '@rehearsal/core/types';

export type CellStatus = Verdict | 'running' | 'untested';

const ICONS: Record<CellStatus | 'safe' | 'unsafe', ReactNode> = {
  pass: <path d="M3 8.5l3.2 3.2L13 4.8" />,
  safe: <path d="M3 8.5l3.2 3.2L13 4.8" />,
  broken: <path d="M4 4l8 8M12 4l-8 8" />,
  unsafe: <path d="M4 4l8 8M12 4l-8 8" />,
  flaky: <path d="M2 8c2-5 4-5 6 0s4 5 6 0" />,
  running: <path d="M8 2.5a5.5 5.5 0 1 0 5.5 5.5" />,
  untested: <path d="M4 8h8" />,
};

export function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg className={`icon icon-${name}`} viewBox="0 0 16 16" aria-hidden="true">{ICONS[name]}</svg>;
}

const WORDS: Record<CellStatus, string> = { pass: 'Passes', broken: 'Breaks', flaky: 'Flaky', running: 'Running', untested: 'Not tested' };

interface GridProps {
  migrations: string[];
  /** Status by check key; missing keys were not tested. */
  status: Map<string, CellStatus>;
  compact?: boolean;
  /** Opens the failures behind a cell. */
  onOpen?: (checkKeys: string[]) => void;
}

const PAIRS: [Version, Version][] = [['old', 'old'], ['old', 'new'], ['new', 'old'], ['new', 'new']];
const RANK: CellStatus[] = ['broken', 'running', 'flaky', 'pass', 'untested'];

/** The grid of combinations, plus one row per direction for data that crosses between the backends. */
export function Grid({ migrations, status, onOpen, compact = false }: GridProps) {
  const stages = Array.from({ length: migrations.length + 1 }, (_, i) => i);
  const cell = (keys: string[], label: string) => {
    const found = keys.map((k) => status.get(k) ?? 'untested');
    const s = RANK.find((r) => found.includes(r))!;
    const content = <><Icon name={s} />{WORDS[s]}</>;
    const failing = (s === 'broken' || s === 'flaky') && onOpen;
    return failing
      ? <button className={`cell ${s}`} onClick={() => onOpen(keys)} aria-label={`${label}: ${WORDS[s]}. Show failures`}>{content}</button>
      : <span className={`cell ${s}`}>{content}</span>;
  };
  const crossKeys = (from: Version, to: Version, stage: number) =>
    (['old', 'new'] as const).flatMap((fw) => (['old', 'new'] as const).map((fr) =>
      `cross:${comboKey({ frontend: fw, backend: from, stage })}->${comboKey({ frontend: fr, backend: to, stage })}`));
  return (
    <div className="scroll">
      <table className={compact ? 'grid compact' : 'grid'} style={{ minWidth: compact ? `${9 + stages.length * 6}rem` : `${14.5 + stages.length * 9}rem` }}>
        <thead>
          <tr>
            <th scope="col">Frontend + backend</th>
            {stages.map((d) => <th scope="col" key={d}>Stage {d}<small>{d === 0 ? 'before migrations' : `after ${migrations[d - 1]}`}</small></th>)}
          </tr>
        </thead>
        <tbody>
          {PAIRS.map(([f, b]) => (
            <tr key={f + b}>
              <th scope="row">{f} page + {b} backend</th>
              {stages.map((stage) => <td key={stage}>{cell([`combo:${comboKey({ frontend: f, backend: b, stage })}`], `${f} page, ${b} backend, stage ${stage}`)}</td>)}
            </tr>
          ))}
          {([['old', 'new'], ['new', 'old']] as const).map(([from, to], i) => (
            <tr key={from} className={i === 0 ? 'first-data' : ''}>
              <th scope="row">data: {from} writes, {to} reads</th>
              {stages.map((stage) => <td key={stage}>{cell(crossKeys(from, to, stage), `data written by the ${from} backend, read by the ${to} backend, stage ${stage}`)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function statusOf(checks: CheckResult[]): Map<string, CellStatus> {
  return new Map(checks.map((c) => [c.key, c.verdict]));
}

/** The steps of a release order, with the rollback limit marked. */
export function Timeline({ order, rollback }: { order: OrderReport; rollback: RollbackReport | null }) {
  const limit = rollback?.firstUnsafeStep ?? null;
  return (
    <ol className="timeline">
      {order.steps.map((step, i) => {
        const { safe } = order.states[i + 1]!;
        const kind = safe === null ? 'untested' : safe ? 'safe' : 'unsafe';
        return (
          <li key={i} className={`step ${kind}`}>
            <span className="dot"><Icon name={kind} /></span>
            <span className="step-text">
              <span>{step.label}</span>
              <small>{safe === null ? 'Not tested' : safe ? 'Safe' : 'Unsafe'}</small>
            </span>
            {limit === i && <p className="limit"><strong>Rollback limit.</strong> {rollback!.points[i]!.reason}</p>}
          </li>
        );
      })}
    </ol>
  );
}

export function RollbackNote({ rollback }: { rollback: RollbackReport }) {
  if (rollback.firstUnsafeStep === null) {
    return rollback.points.some((p) => p.result === 'not-testable')
      ? <p className="note">No unsafe rollback was found, but at some steps the new version is broken and could not write data to test with.</p>
      : <p className="note">Rolling back is safe after every step.</p>;
  }
  return null;
}

export function Migrations({ report }: { report: MigrationReport }) {
  return (
    <>
      <ul className="migrations">
        {report.checks.map((c) => {
          const deadlock = c.findings.some((f) => f.kind === 'deadlock');
          const [status, icon] = deadlock ? ['Can end in a deadlock', 'broken'] as const : c.findings.length ? ['Long lock on large tables', 'flaky'] as const : c.notes.length ? ['Not checked', 'untested'] as const : ['No long lock', 'pass'] as const;
          return (
            <li key={c.migration}>
              <div className="fix-head"><h3>{c.migration}</h3><span className={`badge ${icon}`}><Icon name={icon} />{status}</span></div>
              {c.notes.length === 0 && <p className="note">Locks {c.locks.length ? c.locks.map((l) => `${l.table} (blocks ${l.blocks})`).join(', ') : 'no table that is in use'}</p>}
              {c.findings.map((f) => (
                <details key={f.title}>
                  <summary><strong>{f.title}</strong></summary>
                  <p>{f.detail}</p>
                  {f.query && <pre tabIndex={0}>{f.query}</pre>}
                  <p><strong>Advice:</strong> {f.advice}</p>
                </details>
              ))}
              {c.notes.map((n) => <p key={n}>{n}</p>)}
            </li>
          );
        })}
      </ul>
      <p className="note">Tried with {report.rows} rows per table and {report.queries} different queries that the app sent during its tests. This does not change the verdict above.</p>
      {report.notes.map((n) => <p className="note" key={n}>{n}</p>)}
    </>
  );
}

export function VerdictBanner({ report }: { report: RunReport }) {
  const c = report.counts;
  return (
    <section className={`verdict ${report.verdict}`} aria-label="Result">
      <Icon name={report.verdict} />
      <div>
        <h2>{report.verdict === 'safe' ? 'Safe' : 'Unsafe'}</h2>
        <p>{report.headline}</p>
        <p className="counts">
          {c.combinationsTested} of {c.combinationsTotal} combinations tested, {c.trialsRun} scenario runs, {(report.durationMs / 1000).toFixed(1)} s ({report.mode} mode)
        </p>
      </div>
    </section>
  );
}

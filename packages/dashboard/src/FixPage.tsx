import { failuresInOrder } from '@rehearsal/core/model';
import type { RunReport } from '@rehearsal/core/types';
import { FixBadge } from './Overview.tsx';
import { Grid, Icon, RollbackNote, Timeline, statusOf } from './parts.tsx';

function Side({ title, report }: { title: string; report: RunReport }) {
  const during = failuresInOrder(report).size;
  return (
    <section>
      <h2>{title}</h2>
      <p className={`mini ${report.verdict}`}><Icon name={report.verdict} /><strong>{report.verdict === 'safe' ? 'Safe' : 'Unsafe'}.</strong> {during} {during === 1 ? 'failure' : 'failures'} during the release</p>
      <Grid compact migrations={report.migrations} status={statusOf(report.checks)} />
      <h3>Release order</h3>
      <Timeline order={report.configured} rollback={report.rollback?.order === 'configured' ? report.rollback : null} />
      {report.rollback?.order === 'configured' && <RollbackNote rollback={report.rollback} />}
    </section>
  );
}

export function FixPage({ report, id }: { report: RunReport; id: string }) {
  const fix = report.fixes.find((f) => f.id === id);
  if (!fix?.after) return <p>This fix is not in the latest result. <a href={`#/${report.slug}`}>Back to the overview</a></p>;
  return (
    <>
      <p className="back"><a href={`#/${report.slug}`}>← Back to the overview</a></p>
      <div className="fix-head"><h2>{fix.title}</h2><FixBadge fix={fix} /></div>
      <p>{fix.explanation}</p>
      <div className="columns">
        <Side title="Before" report={report} />
        <Side title="After the fix" report={fix.after} />
      </div>
      <section>
        <h2>What was changed</h2>
        <p>The original project was not touched. The changed copy is in <code>{fix.copyDir}</code></p>
        {fix.notes.map((n) => <p key={n} className="warning"><Icon name="flaky" />{n}</p>)}
        {fix.files.map((f) => (
          <details key={f.path}>
            <summary><code>{f.path}</code> {f.purpose}</summary>
            <pre tabIndex={0}>{f.content}</pre>
          </details>
        ))}
      </section>
    </>
  );
}

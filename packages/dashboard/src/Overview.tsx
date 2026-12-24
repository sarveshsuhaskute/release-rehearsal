import type { FixSuggestion, RunReport } from '@rehearsal/core/types';
import { Grid, Icon, Migrations, RollbackNote, Timeline, VerdictBanner, statusOf } from './parts.tsx';

export const FIX_STATUS: Record<FixSuggestion['status'], string> = { verified: 'Verified', failed: 'Tested, not enough', 'not-tested': 'Advice, not tested' };

export function FixBadge({ fix }: { fix: FixSuggestion }) {
  const icon = fix.status === 'verified' ? 'pass' : fix.status === 'failed' ? 'broken' : 'untested';
  return <span className={`badge ${icon}`}><Icon name={icon} />{FIX_STATUS[fix.status]}</span>;
}

export function Overview({ report, go }: { report: RunReport; go: (hash: string) => void }) {
  const { configured, search, rollback, failures, fixes } = report;
  const openFailures = (keys: string[]) => {
    const ids = report.checks.filter((c) => keys.includes(c.key)).flatMap((c) => c.failureIds);
    if (ids[0]) go(`#/${report.slug}/failure/${ids[0]}`);
  };
  const codeFix = fixes.find((f) => f.kind === 'code-change' && f.after);
  return (
    <>
      <VerdictBanner report={report} />
      {report.warnings.map((w) => <p key={w} className="warning"><Icon name="flaky" />{w}</p>)}

      <section>
        <h2>Which combinations work</h2>
        <Grid migrations={report.migrations} status={statusOf(report.checks)} onOpen={openFailures} />
        <p className="note">Smart mode leaves out what it does not need. A data check is also left out when one of its two sides already breaks.</p>
      </section>

      {report.mode !== 'baseline' && (
        <div className="columns">
          <section>
            <h2>Release order in the config</h2>
            <Timeline order={configured} rollback={rollback?.order === 'configured' ? rollback : null} />
            {rollback?.order === 'configured' && <RollbackNote rollback={rollback} />}
          </section>
          {!configured.safe && (
            <section>
              {search.order ? (
                <>
                  <h2>Safe order that was found</h2>
                  <Timeline order={search.order} rollback={rollback?.order === 'suggested' ? rollback : null} />
                  {rollback?.order === 'suggested' && <RollbackNote rollback={rollback} />}
                </>
              ) : (
                <>
                  <h2>No safe order exists</h2>
                  <p>{search.reachableStates.length === 1 ? 'Every possible first step leads to a failure:' : `Every order runs into a failure. Even if everything untested worked, the release could not get past ${search.reachableStates.length} states. These steps fail:`}</p>
                  <ul className="blocked">
                    {[...new Set(search.blockedSteps.map((b) => b.step.label))].map((label) => <li key={label}><Icon name="broken" />{label}</li>)}
                  </ul>
                  {codeFix?.status === 'verified' && (
                    <div className="after-fix">
                      <h3>Safe order with the suggested fix</h3>
                      <Timeline order={codeFix.after!.configured} rollback={codeFix.after!.rollback} />
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      )}

      {report.migrationReport && (
        <section>
          <h2>What the migrations do to an app in use</h2>
          <Migrations report={report.migrationReport} />
        </section>
      )}

      {fixes.length > 0 && (
        <section>
          <h2>Suggested fixes</h2>
          <ul className="fixes">
            {fixes.map((f) => (
              <li key={f.id}>
                <div className="fix-head"><h3>{f.title}</h3><FixBadge fix={f} /></div>
                <p>{f.explanation}</p>
                {f.after && <a className="button" href={`#/${report.slug}/fix/${f.id}`}>Compare before and after</a>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {failures.length > 0 && (
        <section>
          <h2>Failures ({failures.length})</h2>
          {report.verdict === 'safe' && <p>None of these happen in the release order of the config. They appear after a rollback that comes too late, or in states that this order avoids.</p>}
          <ul className="failures">
            {failures.map((f) => (
              <li key={f.id}>
                <a href={`#/${report.slug}/failure/${f.id}`}>
                  <Icon name={f.verdict} />
                  <span><strong>{f.cause}</strong><small>{f.title}</small></span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>Assumptions</h2>
        <ul className="plain">{report.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
      </section>
    </>
  );
}

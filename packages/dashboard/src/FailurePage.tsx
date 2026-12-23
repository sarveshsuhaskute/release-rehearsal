import { useState } from 'react';
import type { ReplayResult } from '../../core/src/replay.ts';
import type { Exchange, RunReport } from '@rehearsal/core/types';
import { startReplay } from './api.ts';
import { Icon } from './parts.tsx';

function pretty(body: string | null): string {
  if (!body) return '(empty)';
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function Traffic({ x }: { x: Exchange }) {
  return (
    <div className="columns">
      <div><h3>Request</h3><pre tabIndex={0}>{`${x.method} ${x.path}\n\n${pretty(x.requestBody)}`}</pre></div>
      <div><h3>Response from the {x.backend} backend</h3><pre tabIndex={0}>{`Status ${x.status}\n\n${pretty(x.responseBody)}`}</pre></div>
    </div>
  );
}

export function FailurePage({ report, id, busy }: { report: RunReport; id: string; busy: boolean }) {
  const [result, setResult] = useState<ReplayResult | null>(null);
  const [state, setState] = useState<'idle' | 'running' | string>('idle');
  const f = report.failures.find((x) => x.id === id);
  if (!f) return <p>This failure is not in the latest result. <a href={`#/${report.slug}`}>Back to the overview</a></p>;
  const e = f.evidence;

  async function runAgain() {
    setState('running');
    setResult(null);
    try {
      setResult(await startReplay(id));
      setState('idle');
    } catch (error) {
      setState((error as Error).message);
    }
  }

  return (
    <>
      <p className="back"><a href={`#/${report.slug}`}>← Back to the overview</a></p>
      <section className={`verdict ${f.verdict === 'broken' ? 'unsafe' : 'flaky'}`}>
        <Icon name={f.verdict} />
        <div>
          <h2 className="cause">{f.cause}</h2>
          <p>{f.title}</p>
          <p className="counts">{f.verdict === 'broken' ? 'Broken: it failed three times out of three.' : 'Flaky: it failed at first, but not every time when repeated.'} Id: {f.id}</p>
        </div>
      </section>

      <div className="replay">
        <button className="button" onClick={runAgain} disabled={busy || state === 'running'}>{state === 'running' ? 'Replaying…' : 'Replay'}</button>
        <p role="status">
          {state === 'running' && 'Running this one situation again on a clean database.'}
          {result && <><Icon name={result.now ? 'broken' : 'pass'} />{result.detail}{result.now && ` ${result.now.cause}`}</>}
          {!['idle', 'running'].includes(state) && `The replay could not run: ${state}`}
        </p>
      </div>

      <div className="columns">
        <section>
          <h2>What the user saw</h2>
          {e.screenshot
            ? <img className="shot" src={`/api/evidence/${report.slug}/${f.id}/screenshot.png`} alt={`The page at the moment of the failure. ${e.error}`} />
            : <p>There is no screenshot, because the failure happened before a page was open.</p>}
        </section>
        <section>
          <h2>What went wrong</h2>
          <dl>
            <dt>Failed step</dt><dd>{e.failedStep}</dd>
            {e.wrongValue ? <><dt>Expected</dt><dd><code>{e.wrongValue.expected}</code></dd><dt>Found</dt><dd><code>{e.wrongValue.actual || '(empty)'}</code></dd></> : <><dt>Error</dt><dd>{e.error}</dd></>}
            {e.databaseError && <><dt>Database error {e.databaseError.code}</dt><dd>{e.databaseError.message}</dd></>}
            {e.pageErrors.length > 0 && <><dt>Error in the page</dt><dd>{e.pageErrors[0]}</dd></>}
          </dl>
          <h3>Steps</h3>
          <ol className="steps">{e.stepLog.map((s, i) => <li key={i} className={s.startsWith('FAILED') ? 'failed' : ''}>{s}</li>)}</ol>
        </section>
      </div>

      <section>
        <h2>Request and response</h2>
        {e.exchange ? <Traffic x={e.exchange} /> : <p>No API request was made before the failure.</p>}
      </section>
      <section>
        <h2>Server log</h2>
        <pre tabIndex={0}>{e.serverLog || '(empty)'}</pre>
        {e.databaseError?.statement && <><h3>Query that the database refused</h3><pre tabIndex={0}>{e.databaseError.statement}</pre></>}
      </section>
    </>
  );
}

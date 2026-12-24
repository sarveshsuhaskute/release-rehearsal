import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ProgressEvent, RunReport } from '@rehearsal/core/types';
import type { Project, UiEvent } from '../../cli/src/ui-types.ts';
import { getProjects, getReport, startRun } from './api.ts';
import { FailurePage } from './FailurePage.tsx';
import { FixPage } from './FixPage.tsx';
import { Overview } from './Overview.tsx';
import { Grid, type CellStatus } from './parts.tsx';
import './style.css';

interface Live {
  slug: string;
  event: ProgressEvent | null;
  cells: Map<string, CellStatus>;
}

function useHash(): string[] {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return hash.replace(/^#\/?/, '').split('/');
}

function App() {
  const [slugInUrl, page, id] = useHash();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [report, setReport] = useState<RunReport | null | undefined>(undefined); // undefined = loading
  const [live, setLive] = useState<Live | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<RunReport['mode']>('smart');
  const [error, setError] = useState('');
  const main = useRef<HTMLElement>(null);

  const project = projects?.find((p) => p.slug === slugInUrl) ?? projects?.[0];
  const slug = project?.slug;
  const shown = useRef(slug);
  useEffect(() => { shown.current = slug; }, [slug]);

  const refresh = useCallback(async () => {
    try {
      setProjects(await getProjects());
      if (shown.current) setReport(await getReport(shown.current));
    } catch (e) {
      setError(`The dashboard server does not answer: ${(e as Error).message}`);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!slug) return;
    setReport(undefined);
    setError('');
    void getReport(slug).then((r) => { if (shown.current === slug) setReport(r); });
  }, [slug]);
  // After following a link, continue reading at the new page. Not on the first load: then Tab must start at the top.
  const firstPage = useRef(true);
  useEffect(() => {
    if (!firstPage.current) {
      main.current?.focus({ preventScroll: true });
      scrollTo(0, 0);
    }
    firstPage.current = false;
  }, [page, id]);

  useEffect(() => {
    const source = new EventSource('/api/events');
    source.addEventListener('message', (m: MessageEvent<string>) => {
      const e = JSON.parse(m.data) as UiEvent;
      if (e.type === 'state') {
        setBusy(e.running !== null);
        if (e.running === null) setLive(null);
        else if (e.running !== 'replay') setLive({ slug: e.running, event: null, cells: new Map() });
      } else if (e.type === 'progress') {
        setLive((old) => {
          // The rehearsal of a fix is a different project, so it starts with an empty grid.
          const fresh = !old || (e.event.phase !== old.event?.phase && e.event.phase === 'Rehearsing the suggested fix');
          const cells = new Map(fresh ? [] : old.cells);
          if (e.event.check) cells.set(e.event.check.key, e.event.check.status);
          return { slug: e.slug, event: e.event, cells };
        });
      } else {
        setBusy(false);
        setLive(null);
        if (e.error && e.slug === shown.current) setError(e.error);
        void refresh();
      }
    });
    return () => source.close();
  }, [refresh]);

  async function run() {
    if (!slug) return;
    setError('');
    location.hash = `#/${slug}`;
    try {
      await startRun(slug, mode);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>Skip to the result</a>
      <header>
        <h1>ReleaseRehearsal</h1>
        <form onSubmit={(e) => { e.preventDefault(); void run(); }}>
          <label>Project
            <select value={slug ?? ''} onChange={(e) => { location.hash = `#/${e.target.value}`; }}>
              {projects?.map((p) => <option key={p.configPath} value={p.slug}>{p.name}{p.last ? (p.last.verdict === 'safe' ? ' (safe)' : ' (unsafe)') : ''}</option>)}
            </select>
          </label>
          <label>Mode
            <select value={mode} onChange={(e) => setMode(e.target.value as RunReport['mode'])}>
              <option value="smart">Smart: test what is needed</option>
              <option value="exhaustive">Exhaustive: test everything</option>
              <option value="baseline">Baseline: only old and new</option>
            </select>
          </label>
          <button className="button primary" disabled={busy || !slug}>{busy ? 'Running…' : 'Run rehearsal'}</button>
        </form>
      </header>
      <main id="main" ref={main} tabIndex={-1}>
        {error && <p className="error" role="alert">{error}</p>}
        {projects?.length === 0 && <p>No projects yet. Start the dashboard with a config: <code>rehearse ui path/to/rehearsal.yaml</code></p>}
        {project && (
          <div className="project">
            <p className="description">{project.description}</p>
            {project.error ? <p className="error">{project.error}</p> : <p className="note">Running a rehearsal executes the code in {project.folders.join(', ')}</p>}
          </div>
        )}
        {live && live.slug === slug ? <Progress live={live} project={project!} />
          : report ? (page === 'failure' ? <FailurePage key={id} report={report} id={id!} busy={busy} />
            : page === 'fix' ? <FixPage report={report} id={id!} />
              : <Overview report={report} go={(h) => { location.hash = h; }} />)
            : report === null && project && !project.error ? <p className="empty">This release has not been rehearsed yet. Choose a mode and press “Run rehearsal”.</p> : null}
      </main>
    </>
  );
}

function Progress({ live, project }: { live: Live; project: Project }) {
  const fixing = live.event?.phase === 'Rehearsing the suggested fix';
  return (
    <section className="progress">
      <h2>{live.event?.phase ?? 'Starting'}</h2>
      <p role="status">{live.event?.message ?? 'Starting the database server, the frontends and the browser'}</p>
      <p className="counts">{live.event?.trialsRun ?? 0} scenario runs finished</p>
      <Grid migrations={fixing && [...live.cells.keys()].some((k) => k.endsWith(`/${project.migrations.length + 1}`)) ? [...project.migrations, 'clean-up'] : project.migrations} status={live.cells} />
    </section>
  );
}

createRoot(document.getElementById('root')!).render(<App />);

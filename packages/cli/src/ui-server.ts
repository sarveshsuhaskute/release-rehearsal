/** Serves the dashboard. Listens on this computer only, because it can start programs. */
import { existsSync, readdirSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ToolError, listReports, loadConfig, loadReport, messageOf, rehearse, replay, type Mode } from '@rehearsal/core';
import type { Project, UiEvent } from './ui-types.ts';

export interface UiOptions {
  port: number;
  workDir: string;
  configs: string[];
  root: string;
}

export async function startUi({ port, workDir, configs, root }: UiOptions): Promise<{ url: string; close(): Promise<void> }> {
  const dist = path.join(root, 'packages/dashboard/dist');
  if (!existsSync(path.join(dist, 'index.html'))) throw new ToolError('The dashboard has not been built yet.', ['Run "npm run setup" first.']);

  // Only configs that were named on the command line, belong to the demo, or were rehearsed before.
  const demo = path.join(root, 'demo/build');
  const named = configs.length ? configs : existsSync(demo) ? readdirSync(demo).filter((d) => !d.startsWith('.')).sort((a, b) => Number(b === 'phone-to-mobile') - Number(a === 'phone-to-mobile') || a.localeCompare(b)).map((d) => path.join(demo, d, 'rehearsal.yaml')) : [];
  const projects = (): Project[] => {
    const inFixes = (p: string) => p.startsWith(path.join(workDir, 'fixes') + path.sep);
    const files = new Set([...named, ...listReports(workDir).map((r) => r.configPath).filter((p) => !inFixes(p) && existsSync(p))]);
    return [...files].map((file) => {
      try {
        const c = loadConfig(file);
        const report = loadReport(workDir, c.slug);
        return {
          slug: c.slug, name: c.name, description: c.description, configPath: file, error: null, migrations: c.migrations.map((m) => m.name),
          folders: [...new Set([c.apps.old, c.apps.new].flatMap((a) => [a.frontend.dir, a.backend.dir]))].map((d) => path.relative(root, d)),
          last: report ? { verdict: report.verdict, mode: report.mode, startedAt: report.startedAt } : null,
        };
      } catch (e) {
        const detail = e instanceof ToolError ? [e.message, ...e.details].join(' ') : messageOf(e);
        return { slug: path.basename(path.dirname(file)), name: path.basename(path.dirname(file)), description: '', configPath: file, folders: [], migrations: [], error: detail, last: null };
      }
    });
  };

  const app = express();
  const listeners = new Set<Response>();
  let running: string | null = null;
  const send = (event: UiEvent) => {
    for (const res of listeners) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  // Other websites open in the same browser must not be able to use this server.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!/^(localhost|127\.0\.0\.1):\d+$/.test(req.headers.host ?? '')) return void res.status(403).json({ error: 'Open the dashboard through localhost.' });
    if (req.method !== 'GET' && req.headers['x-rehearsal'] !== '1') return void res.status(403).json({ error: 'This request did not come from the dashboard.' });
    next();
  });
  app.use(express.json());

  app.get('/api/projects', (_req, res) => void res.json(projects()));
  app.get('/api/reports/:slug', (req, res) => {
    const report = loadReport(workDir, req.params.slug);
    if (report) res.json(report);
    else res.status(404).json({ error: 'This project has not been rehearsed yet.' });
  });
  app.get('/api/evidence/:slug/:id/screenshot.png', (req, res) => {
    const { slug, id } = req.params;
    if (![slug, id].every((p) => /^[a-z0-9-]+$/.test(p))) return void res.status(400).end();
    res.sendFile(path.join(workDir, 'results', slug, 'evidence', id, 'screenshot.png'), { dotfiles: 'allow' }, (e) => {
      if (e && !res.headersSent) res.status(404).end();
    });
  });
  app.get('/api/events', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'state', running } satisfies UiEvent)}\n\n`);
    listeners.add(res);
    req.on('close', () => listeners.delete(res));
  });
  app.post('/api/runs', (req, res) => {
    const project = projects().find((p) => p.slug === req.body?.slug);
    const mode = req.body?.mode as Mode;
    if (!project || !['smart', 'exhaustive', 'baseline'].includes(mode)) return void res.status(400).json({ error: 'Unknown project or mode.' });
    if (project.error) return void res.status(400).json({ error: project.error });
    if (running) return void res.status(409).json({ error: `"${running}" is still running.` });
    running = project.slug;
    send({ type: 'state', running });
    res.status(202).json({ ok: true });
    void (async () => {
      let error: string | null = null;
      try {
        await rehearse(loadConfig(project.configPath), { mode, workDir, onProgress: (event) => send({ type: 'progress', slug: project.slug, event }) });
      } catch (e) {
        error = e instanceof ToolError ? [e.message, ...e.details].join(' ') : messageOf(e);
      }
      running = null;
      send({ type: 'done', slug: project.slug, error });
    })();
  });
  app.post('/api/replay', async (req, res) => {
    if (running) return void res.status(409).json({ error: `"${running}" is still running.` });
    running = 'replay';
    send({ type: 'state', running });
    try {
      res.json(await replay(workDir, String(req.body?.id)));
    } catch (e) {
      res.status(400).json({ error: messageOf(e) });
    } finally {
      running = null;
      send({ type: 'state', running });
    }
  });

  app.use(express.static(dist));
  app.get('/{*page}', (_req, res) => void res.sendFile(path.join(dist, 'index.html')));

  const server = await new Promise<import('node:http').Server>((resolve, reject) => {
    const s = app.listen(port, '127.0.0.1', (e?: Error) => (e ? reject(new ToolError(`Port ${port} cannot be used: ${e.message}`, ['Choose another one with --port.'])) : resolve(s)));
  });
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }),
  };
}

import type { ReplayResult } from '../../core/src/replay.ts';
import type { RunReport } from '@rehearsal/core/types';
import type { Project } from '../../cli/src/ui-types.ts';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-rehearsal': '1' }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}`);
  return data as T;
}

export const getProjects = () => call<Project[]>('/api/projects');
export const getReport = (slug: string) => call<RunReport>(`/api/reports/${slug}`).catch(() => null);
export const startRun = (slug: string, mode: RunReport['mode']) => call('/api/runs', { slug, mode });
export const startReplay = (id: string) => call<ReplayResult>('/api/replay', { id });

/** What the dashboard server and the dashboard say to each other. Types only. */
import type { ProgressEvent, RunReport } from '@rehearsal/core/types';

export interface Project {
  slug: string;
  name: string;
  description: string;
  configPath: string;
  folders: string[];
  migrations: string[];
  error: string | null;
  last: { verdict: 'safe' | 'unsafe'; mode: RunReport['mode']; startedAt: string } | null;
}

export type UiEvent =
  | { type: 'state'; running: string | null }
  | { type: 'progress'; slug: string; event: ProgressEvent }
  | { type: 'done'; slug: string; error: string | null };

import type { StepKind } from '@rehearsal/core/types';

/** One edit to a file of the clinic app. `find` must occur exactly once. */
export interface Edit {
  file: string;
  find: string;
  replace: string;
}

export interface ReleaseCase {
  id: string;
  /** What a developer would write in the release notes. Shown by the tool. */
  description: string;
  /** Edits to the old version, only where the shared base app does not fit. */
  old?: Edit[];
  /** Edits that turn the old version into the new version. */
  new: Edit[];
  migrations: { name: string; sql: string }[];
  /** Edits to the shared scenarios. */
  scenarios?: Edit[];
  order: StepKind[];
}

export const edit = (file: string, find: string, replace: string): Edit => ({ file, find, replace });

export const SERVER = 'backend/server.ts';
export const PATIENTS = 'frontend/src/Patients.tsx';
export const APPOINTMENTS = 'frontend/src/Appointments.tsx';
export const FORMAT = 'frontend/src/format.ts';
export const SCENARIOS = 'scenarios.yaml';

/** The usual order: all migrations first, then a rolling update of the backend, then the frontend. */
export function usualOrder(migrations: number, after = 0): StepKind[] {
  return [
    ...Array<StepKind>(migrations).fill('migrate'),
    'start_new_backend', 'retire_old_backend', 'serve_new_frontend', 'retire_old_frontend',
    ...Array<StepKind>(after).fill('migrate'),
  ];
}

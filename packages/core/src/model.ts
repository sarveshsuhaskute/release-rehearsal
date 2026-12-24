/** The release state model: which states exist, which steps link them, which checks each needs. */
import type { Check, Combination, Live, OrderStep, ReleaseState, RunReport, StepKind, Version } from './types.ts';

export const START: ReleaseState = { frontends: 'old', backends: 'old', stage: 0 };

export function goal(migrationCount: number): ReleaseState {
  return { frontends: 'new', backends: 'new', stage: migrationCount };
}

export function stateKey(s: ReleaseState): string {
  return `F=${s.frontends},B=${s.backends},D=${s.stage}`;
}

export function comboKey(c: Combination): string {
  return `${c.frontend}/${c.backend}/${c.stage}`;
}

export function checkKey(check: Check): string {
  return check.type === 'combination'
    ? `combo:${comboKey(check.combo)}`
    : `cross:${comboKey(check.writer)}->${comboKey(check.reader)}`;
}

export function versions(live: Live): Version[] {
  return live === 'both' ? ['old', 'new'] : [live];
}

/** Applies one step, or returns null when the step is not allowed in this state. */
export function applyStep(s: ReleaseState, step: StepKind, migrationCount: number): ReleaseState | null {
  switch (step) {
    case 'migrate':
      return s.stage < migrationCount ? { ...s, stage: s.stage + 1 } : null;
    case 'start_new_backend':
      return s.backends === 'old' ? { ...s, backends: 'both' } : null;
    case 'retire_old_backend':
      return s.backends === 'both' ? { ...s, backends: 'new' } : null;
    case 'serve_new_frontend':
      return s.frontends === 'old' ? { ...s, frontends: 'both' } : null;
    case 'retire_old_frontend':
      return s.frontends === 'both' ? { ...s, frontends: 'new' } : null;
  }
}

const progress: Record<Live, number> = { old: 0, both: 1, new: 2 };

/** Every step moves the release forward by one, so this is the exact distance to the goal. */
export function remainingSteps(s: ReleaseState, migrationCount: number): number {
  return migrationCount - s.stage + (2 - progress[s.backends]) + (2 - progress[s.frontends]);
}

export function allStates(migrationCount: number): ReleaseState[] {
  const lives: Live[] = ['old', 'both', 'new'];
  const out: ReleaseState[] = [];
  for (let stage = 0; stage <= migrationCount; stage++) {
    for (const frontends of lives) for (const backends of lives) out.push({ frontends, backends, stage });
  }
  return out;
}

export function allCombinations(migrationCount: number): Combination[] {
  const out: Combination[] = [];
  for (let stage = 0; stage <= migrationCount; stage++) {
    for (const frontend of ['old', 'new'] as const) {
      for (const backend of ['old', 'new'] as const) out.push({ frontend, backend, stage });
    }
  }
  return out;
}

export function combinationsOf(s: ReleaseState): Combination[] {
  return versions(s.frontends).flatMap((frontend) =>
    versions(s.backends).map((backend) => ({ frontend, backend, stage: s.stage })),
  );
}

/**
 * All checks a state needs. Combination checks come first, because a data check
 * between two combinations says nothing new when one of them is already broken.
 */
export function checksFor(s: ReleaseState): Check[] {
  const combos = combinationsOf(s);
  const checks: Check[] = combos.map((combo) => ({ type: 'combination', combo }));
  if (s.backends === 'both') {
    for (const writer of combos) {
      for (const reader of combos) {
        if (writer.backend !== reader.backend) checks.push({ type: 'crossData', writer, reader });
      }
    }
  }
  return checks;
}

/** Every distinct check that some state needs. */
export function allChecks(migrationCount: number): Check[] {
  const seen = new Map<string, Check>();
  for (const s of allStates(migrationCount)) {
    for (const c of checksFor(s)) seen.set(checkKey(c), c);
  }
  return [...seen.values()];
}

export function combosInCheck(check: Check): Combination[] {
  return check.type === 'combination' ? [check.combo] : [check.writer, check.reader];
}

const LABELS: Record<Exclude<StepKind, 'migrate'>, string> = {
  start_new_backend: 'Start the new backend beside the old one',
  retire_old_backend: 'Retire the old backend',
  serve_new_frontend: 'Start serving the new frontend',
  retire_old_frontend: 'Retire the old frontend (all old tabs closed or reloaded)',
};

export function describeStep(kind: StepKind, before: ReleaseState, migrationNames: string[]): OrderStep {
  if (kind !== 'migrate') return { kind, label: LABELS[kind] };
  const migration = migrationNames[before.stage] ?? `migration ${before.stage + 1}`;
  return { kind, migration, label: `Apply migration ${before.stage + 1}: ${migration}` };
}

/** The states visited by an order, starting with the state before the release. */
export function walk(order: StepKind[], migrationCount: number): ReleaseState[] {
  const states = [START];
  order.forEach((step, i) => {
    const next = applyStep(states[i]!, step, migrationCount);
    if (!next) throw new Error(`Step ${i + 1} (${step}) is not allowed after ${stateKey(states[i]!)}.`);
    states.push(next);
  });
  return states;
}

export function describeCombo(c: Combination): string {
  return `${c.frontend} frontend + ${c.backend} backend, database stage ${c.stage}`;
}

export function describeCheck(check: Check): string {
  if (check.type === 'combination') return describeCombo(check.combo);
  const { writer: w, reader: r } = check;
  const part = (c: Combination) => `${c.backend} backend (${c.frontend} frontend)`;
  return `data written through the ${part(w)} and read through the ${part(r)}, database stage ${w.stage}`;
}

/** Migrations for which a deadlock with a query of the app was made to happen. */
export function provenDeadlocks(report: Pick<RunReport, 'migrationReport'>): string[] {
  return (report.migrationReport?.checks ?? []).filter((c) => c.findings.some((f) => f.kind === 'deadlock')).map((c) => c.migration);
}

/** Failures that happen in some state of the configured order. The others only matter for other orders or after a rollback. */
export function failuresInOrder(report: RunReport): Set<string> {
  const failed = new Set(report.configured.states.flatMap((s) => s.failedChecks));
  return new Set(report.checks.filter((c) => failed.has(c.key)).flatMap((c) => c.failureIds));
}

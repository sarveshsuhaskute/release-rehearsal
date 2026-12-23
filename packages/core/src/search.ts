/** Finds the shortest safe release order. Knows nothing about apps: it only asks "is this check fine?". */
import { START, applyStep, checkKey, checksFor, describeStep, goal, remainingSteps, stateKey } from './model.ts';
import { STEP_KINDS, type BlockedStep, type Check, type ReleaseState, type StepKind } from './types.ts';

/** Answers whether a check is fine. Expected to remember earlier answers. */
export interface Oracle {
  ok(check: Check): Promise<boolean>;
  /** How many checks of this list would have to be run for the first time. */
  unknown(checks: Check[]): number;
}

export interface StateAnswer {
  safe: boolean;
  failedCheck: string | null;
}

/** Tests one state and stops at the first failed check. */
export async function testState(state: ReleaseState, oracle: Oracle): Promise<StateAnswer> {
  for (const check of checksFor(state)) {
    if (!(await oracle.ok(check))) return { safe: false, failedCheck: checkKey(check) };
  }
  return { safe: true, failedCheck: null };
}

export interface SearchResult {
  order: StepKind[] | null;
  reachableSafeStates: ReleaseState[];
  blockedSteps: BlockedStep[];
  statesExamined: number;
}

interface Node {
  state: ReleaseState;
  path: StepKind[];
}

/**
 * A* over the graph of release states. The estimate is the exact number of steps left, so the
 * first path that reaches the goal is a shortest one. A state is only tested when it is taken
 * from the queue. Among equally good states the search prefers the one closest to the goal, then
 * the one that needs the fewest new checks, which keeps the number of tested combinations low.
 */
export async function findSafeOrder(migrationNames: string[], oracle: Oracle): Promise<SearchResult> {
  const n = migrationNames.length;
  const target = stateKey(goal(n));
  const queue: Node[] = [{ state: START, path: [] }];
  const queued = new Set([stateKey(START)]);
  const answers = new Map<string, StateAnswer>();
  const safeStates: ReleaseState[] = [];

  while (queue.length > 0) {
    let best = 0;
    const score = queue.map(({ state, path }) => [path.length + remainingSteps(state, n), -path.length, oracle.unknown(checksFor(state))] as const);
    for (let i = 1; i < queue.length; i++) {
      const difference = score[i]!.map((v, k) => v - score[best]![k]!).find((d) => d !== 0) ?? 0;
      if (difference < 0) best = i;
    }
    const { state, path } = queue.splice(best, 1)[0]!;
    const key = stateKey(state);
    const answer = await testState(state, oracle);
    answers.set(key, answer);
    if (!answer.safe) continue;
    safeStates.push(state);
    if (key === target) return { order: path, reachableSafeStates: safeStates, blockedSteps: [], statesExamined: answers.size };
    for (const kind of STEP_KINDS) {
      const next = applyStep(state, kind, n);
      if (next && !queued.has(stateKey(next))) {
        queued.add(stateKey(next));
        queue.push({ state: next, path: [...path, kind] });
      }
    }
  }

  // No order exists. The proof: every step out of the safe states we can reach is blocked by a failed check.
  const blockedSteps: BlockedStep[] = [];
  for (const from of safeStates) {
    for (const kind of STEP_KINDS) {
      const to = applyStep(from, kind, n);
      const answer = to && answers.get(stateKey(to));
      if (to && answer && !answer.safe) blockedSteps.push({ from, to, step: describeStep(kind, from, migrationNames), failedCheck: answer.failedCheck! });
    }
  }
  return { order: null, reachableSafeStates: safeStates, blockedSteps, statesExamined: answers.size };
}

/** Independent second method, used to confirm the search: marks all safe states, then walks the graph breadth first. */
export function safeOrderExists(migrationCount: number, isSafe: (s: ReleaseState) => boolean): boolean {
  if (!isSafe(START)) return false;
  const seen = new Set([stateKey(START)]);
  let layer = [START];
  while (layer.length > 0) {
    const next: ReleaseState[] = [];
    for (const state of layer) {
      for (const kind of STEP_KINDS) {
        const to = applyStep(state, kind, migrationCount);
        if (!to || seen.has(stateKey(to)) || !isSafe(to)) continue;
        seen.add(stateKey(to));
        next.push(to);
      }
    }
    layer = next;
  }
  return seen.has(stateKey(goal(migrationCount)));
}

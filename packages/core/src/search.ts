/** Finds the shortest safe release order. Knows nothing about apps: it only asks "is this check fine?". */
import { START, allStates, applyStep, checkKey, checksFor, describeStep, goal, remainingSteps, stateKey, walk } from './model.ts';
import { STEP_KINDS, type BlockedStep, type Check, type ReleaseState, type StepKind } from './types.ts';

/** Answers whether a check is fine. Expected to remember earlier answers. */
export interface Oracle {
  ok(check: Check): Promise<boolean>;
  /** The answer if it is already known, otherwise null. Must not run anything. */
  known(check: Check): boolean | null;
}

export interface SearchResult {
  order: StepKind[] | null;
  /** When no order exists: the states that could be reached even if every untested check were fine... */
  reachableStates: ReleaseState[];
  /** ...and all steps out of them, each blocked by a failed check. */
  blockedSteps: BlockedStep[];
  checksAsked: number;
}

interface Edge {
  kind: StepKind;
  to: string;
}

/** The complete graph, with states sorted so that every step leads to a later state. */
function buildGraph(n: number) {
  const states = allStates(n).sort((a, b) => remainingSteps(b, n) - remainingSteps(a, n));
  return states.map((state) => ({
    state,
    key: stateKey(state),
    checks: checksFor(state),
    edges: STEP_KINDS.flatMap((kind): Edge[] => {
      const to = applyStep(state, kind, n);
      return to ? [{ kind, to: stateKey(to) }] : [];
    }),
  }));
}
type Graph = ReturnType<typeof buildGraph>;

/** Counts the complete orders that only visit states accepted by `allowed`. */
function countOrders(graph: Graph, allowed: (node: Graph[number]) => boolean): number {
  const ways = new Map<string, number>();
  for (const node of graph.toReversed()) {
    const isGoal = node.edges.length === 0;
    ways.set(node.key, !allowed(node) ? 0 : isGoal ? 1 : node.edges.reduce((sum, e) => sum + ways.get(e.to)!, 0));
  }
  return ways.get(stateKey(START))!;
}

/**
 * Lazy shortest-path search. Untested checks are assumed to be fine until they are needed:
 *  1. Among all orders without a known failure, take the one with the fewest untested checks.
 *  2. If nothing on it is untested, it is safe: done.
 *  3. Otherwise test one check on it, the one whose failure would rule out the most orders.
 *  4. Repeat. If no order without a known failure is left, none exists.
 * Every order has the same number of steps, so the order that is found is always a shortest one.
 */
export async function findSafeOrder(migrationNames: string[], oracle: Oracle): Promise<SearchResult> {
  const n = migrationNames.length;
  const graph = buildGraph(n);
  let checksAsked = 0;
  for (;;) {
    const failed = new Set<string>();
    const untested = new Set<string>();
    for (const check of graph.flatMap((node) => node.checks)) {
      const answer = oracle.known(check);
      if (answer === false) failed.add(checkKey(check));
      if (answer === null) untested.add(checkKey(check));
    }
    const possible = (node: Graph[number]) => !node.checks.some((c) => failed.has(checkKey(c)));

    // Cheapest order: walk backwards from the goal. The cost of a step is the number of untested checks it adds.
    const best = new Map<string, { cost: number; next: Edge | null }>();
    const nodes = new Map(graph.map((node) => [node.key, node]));
    const newChecks = (from: Graph[number] | null, to: Graph[number]) => {
      const before = new Set(from?.checks.map(checkKey));
      return to.checks.filter((c) => untested.has(checkKey(c)) && !before.has(checkKey(c))).length;
    };
    for (const node of graph.toReversed()) {
      if (!possible(node)) continue;
      if (node.edges.length === 0) best.set(node.key, { cost: 0, next: null });
      for (const edge of node.edges) {
        const rest = best.get(edge.to);
        if (!rest) continue;
        const cost = rest.cost + newChecks(node, nodes.get(edge.to)!);
        if (!best.has(node.key) || cost < best.get(node.key)!.cost) best.set(node.key, { cost, next: edge });
      }
    }
    if (!best.has(stateKey(START))) return { order: null, ...explainDeadEnd(graph, migrationNames, failed), checksAsked };

    const order: StepKind[] = [];
    const open = new Map<string, Check>();
    for (let key: string | null = stateKey(START); key !== null;) {
      for (const c of nodes.get(key)!.checks) if (untested.has(checkKey(c))) open.set(checkKey(c), c);
      const next: Edge | null = best.get(key)!.next;
      if (next) order.push(next.kind);
      key = next?.to ?? null;
    }
    if (open.size === 0) return { order, reachableStates: walk(order, n), blockedSteps: [], checksAsked };

    // A data check says nothing new while one of its two combinations is untested, so combinations go first.
    const combinations = [...open.values()].filter((c) => c.type === 'combination');
    const candidates = combinations.length ? combinations : [...open.values()];
    let choice = candidates[0]!;
    let fewestLeft = Infinity;
    for (const c of candidates) {
      const left = countOrders(graph, (node) => possible(node) && !node.checks.some((x) => checkKey(x) === checkKey(c)));
      if (left < fewestLeft) [choice, fewestLeft] = [c, left];
    }
    await oracle.ok(choice);
    checksAsked++;
  }
}

/** The proof that no order exists: a set of states, and a failed check behind every step that leaves it. */
function explainDeadEnd(graph: Graph, names: string[], failed: Set<string>): Pick<SearchResult, 'reachableStates' | 'blockedSteps'> {
  const failedCheck = (node: Graph[number]) => node.checks.map(checkKey).find((k) => failed.has(k)) ?? null;
  const nodes = new Map(graph.map((node) => [node.key, node]));
  const reached = new Set<string>();
  if (!failedCheck(nodes.get(stateKey(START))!)) reached.add(stateKey(START));
  const blockedSteps: BlockedStep[] = [];
  for (const node of graph) {
    if (!reached.has(node.key)) continue;
    for (const edge of node.edges) {
      const to = nodes.get(edge.to)!;
      const reason = failedCheck(to);
      if (reason) blockedSteps.push({ from: node.state, to: to.state, step: describeStep(edge.kind, node.state, names), failedCheck: reason });
      else reached.add(edge.to);
    }
  }
  return { reachableStates: graph.filter((node) => reached.has(node.key)).map((node) => node.state), blockedSteps };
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

import { describe, expect, it } from 'vitest';
import { START, allChecks, allStates, applyStep, checkKey, checksFor, goal, stateKey, walk } from '../../src/model.ts';
import { findSafeOrder, safeOrderExists, type Oracle } from '../../src/search.ts';
import { STEP_KINDS, type Check, type ReleaseState, type StepKind } from '../../src/types.ts';

const names = (n: number) => Array.from({ length: n }, (_, i) => `m${i + 1}.sql`);

/** An oracle backed by a list of broken checks. It records what it was asked. */
function fake(broken: Iterable<string>) {
  const bad = new Set(broken);
  const asked = new Set<string>();
  const oracle: Oracle = {
    ok: async (c: Check) => { asked.add(checkKey(c)); return !bad.has(checkKey(c)); },
    known: (c) => (asked.has(checkKey(c)) ? !bad.has(checkKey(c)) : null),
  };
  const isSafe = (s: ReleaseState) => checksFor(s).every((c) => !bad.has(checkKey(c)));
  return { oracle, asked, isSafe };
}

/** Third, deliberately simple method: try every complete order. */
function allOrders(n: number, state = START, path: StepKind[] = []): StepKind[][] {
  if (stateKey(state) === stateKey(goal(n))) return [path];
  return STEP_KINDS.flatMap((k) => {
    const next = applyStep(state, k, n);
    return next ? allOrders(n, next, [...path, k]) : [];
  });
}

describe('safe-order search', () => {
  it('finds an order of minimal length and tests only part of the combinations when all is well', async () => {
    const { oracle, asked } = fake([]);
    const r = await findSafeOrder(names(3), oracle);
    expect(r.order).toHaveLength(3 + 4);
    expect(() => walk(r.order!, 3)).not.toThrow();
    expect([...asked].filter((k) => k.startsWith('combo:')).length).toBeLessThan(16);
  });

  it('moves a column drop to after the old backend is retired', async () => {
    const { oracle } = fake(['combo:old/old/1', 'combo:new/old/1']);
    const { order } = await findSafeOrder(names(1), oracle);
    expect(order!.indexOf('migrate')).toBeGreaterThan(order!.indexOf('retire_old_backend'));
  });

  it('serves the new frontend first when the new backend rejects old pages', async () => {
    const { oracle } = fake(['combo:old/new/0']);
    const { order } = await findSafeOrder([], oracle);
    expect(order).toEqual(['serve_new_frontend', 'retire_old_frontend', 'start_new_backend', 'retire_old_backend']);
  });

  it('proves that no order exists when old and new cannot talk to each other', async () => {
    const { oracle } = fake(['combo:old/new/0', 'combo:new/old/0']);
    const r = await findSafeOrder([], oracle);
    expect(r.order).toBeNull();
    expect(r.reachableStates).toEqual([START]);
    expect(r.blockedSteps.map((b) => [b.step.kind, b.failedCheck])).toEqual([
      ['start_new_backend', 'combo:old/new/0'],
      ['serve_new_frontend', 'combo:new/old/0'],
    ]);
  });

  it('proves that no order exists when only the data check between the backends fails', async () => {
    const bad = allChecks(1).filter((c) => c.type === 'crossData').map(checkKey);
    const { oracle } = fake(bad);
    const r = await findSafeOrder(names(1), oracle);
    expect(r.order).toBeNull();
    // Without two live backends every state is fine, so the release gets as far as six states.
    expect(r.reachableStates).toHaveLength(6);
    expect(r.blockedSteps.every((b) => b.step.kind === 'start_new_backend' && b.failedCheck.startsWith('cross:'))).toBe(true);
  });

  it('reports no order when the first or the last state is broken', async () => {
    for (const bad of ['combo:old/old/0', 'combo:new/new/2']) {
      const { oracle } = fake([bad]);
      expect((await findSafeOrder(names(2), oracle)).order).toBeNull();
    }
  });

  it('stops as soon as the known failures block every order', async () => {
    // Nothing works except fully old and fully new. Of the 16 combinations only a few have to be tested.
    const bad = allChecks(3).map(checkKey).filter((k) => !['combo:old/old/0', 'combo:new/new/3'].includes(k));
    const { oracle, asked } = fake(bad);
    const r = await findSafeOrder(names(3), oracle);
    expect(r.order).toBeNull();
    expect(asked.size).toBeLessThanOrEqual(8);
    expect(r.checksAsked).toBe(asked.size);
  });

  it('never asks for the same check twice and asks nothing when everything is known', async () => {
    const { oracle, asked } = fake([]);
    const first = await findSafeOrder(names(2), oracle);
    expect(first.checksAsked).toBe(asked.size);
    expect((await findSafeOrder(names(2), oracle)).checksAsked).toBe(0);
  });

  it('agrees with two other methods on 400 random releases, and its proof is complete', async () => {
    let seed = 12345;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    let found = 0;
    for (let round = 0; round < 400; round++) {
      const n = round % 4;
      const chance = [0.05, 0.12, 0.25][round % 3]!;
      const { oracle, isSafe } = fake(allChecks(n).map(checkKey).filter(() => random() < chance));
      const r = await findSafeOrder(names(n), oracle);
      const byHand = allOrders(n).some((order) => walk(order, n).every(isSafe));
      expect(r.order !== null).toBe(byHand);
      expect(safeOrderExists(n, isSafe)).toBe(byHand);
      if (r.order) {
        found++;
        expect(r.order).toHaveLength(n + 4);
        expect(walk(r.order, n).every(isSafe)).toBe(true);
      } else {
        const reached = new Set(r.reachableStates.map(stateKey));
        const blocked = new Set(r.blockedSteps.map((b) => `${stateKey(b.from)}|${b.step.kind}`));
        expect(reached.has(stateKey(goal(n)))).toBe(false);
        for (const b of r.blockedSteps) expect(await oracle.ok(allChecks(n).find((c) => checkKey(c) === b.failedCheck)!)).toBe(false);
        for (const s of allStates(n).filter((x) => reached.has(stateKey(x)))) {
          for (const k of STEP_KINDS) {
            const to = applyStep(s, k, n);
            if (to) expect(reached.has(stateKey(to)) || blocked.has(`${stateKey(s)}|${k}`)).toBe(true);
          }
        }
      }
    }
    expect(found).toBeGreaterThan(50);
    expect(found).toBeLessThan(350);
  });
});

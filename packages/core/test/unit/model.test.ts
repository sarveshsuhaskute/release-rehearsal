import { describe, expect, it } from 'vitest';
import { START, allChecks, allCombinations, allStates, applyStep, checkKey, checksFor, combinationsOf, goal, remainingSteps, walk } from '../../src/model.ts';

describe('release state model', () => {
  it('counts states, combinations and checks', () => {
    expect(allStates(2)).toHaveLength(27);
    expect(allCombinations(2)).toHaveLength(12);
    expect(allChecks(2).filter((c) => c.type === 'combination')).toHaveLength(12);
    // per stage: 4 writers x 2 readers on the other backend
    expect(allChecks(2).filter((c) => c.type === 'crossData')).toHaveLength(24);
  });

  it('allows only the five steps, each in its place', () => {
    expect(applyStep(START, 'migrate', 0)).toBeNull();
    expect(applyStep(START, 'retire_old_backend', 1)).toBeNull();
    expect(applyStep(START, 'retire_old_frontend', 1)).toBeNull();
    const both = applyStep(START, 'start_new_backend', 1)!;
    expect(both).toEqual({ frontends: 'old', backends: 'both', stage: 0 });
    expect(applyStep(both, 'start_new_backend', 1)).toBeNull();
    expect(applyStep(both, 'retire_old_backend', 1)!.backends).toBe('new');
  });

  it('knows the exact distance to the goal in every state', () => {
    for (const s of allStates(3)) {
      let current = s;
      let steps = 0;
      const kinds = ['migrate', 'start_new_backend', 'retire_old_backend', 'serve_new_frontend', 'retire_old_frontend'] as const;
      for (let moved = true; moved;) {
        const next = kinds.map((k) => applyStep(current, k, 3)).find(Boolean);
        moved = Boolean(next);
        if (next) { current = next; steps++; }
      }
      expect(current).toEqual(goal(3));
      expect(remainingSteps(s, 3)).toBe(steps);
    }
  });

  it('asks for every live combination, and for data checks only while two backends are live', () => {
    expect(checksFor(START).map(checkKey)).toEqual(['combo:old/old/0']);
    expect(checksFor({ frontends: 'both', backends: 'new', stage: 1 }).map(checkKey)).toEqual(['combo:old/new/1', 'combo:new/new/1']);
    const two = checksFor({ frontends: 'old', backends: 'both', stage: 1 }).map(checkKey);
    expect(two).toEqual(['combo:old/old/1', 'combo:old/new/1', 'cross:old/old/1->old/new/1', 'cross:old/new/1->old/old/1']);
    expect(checksFor({ frontends: 'both', backends: 'both', stage: 0 })).toHaveLength(4 + 8);
    expect(combinationsOf({ frontends: 'both', backends: 'both', stage: 0 })).toHaveLength(4);
  });

  it('rejects an order with an impossible step', () => {
    expect(() => walk(['retire_old_backend'], 0)).toThrow(/not allowed/);
  });
});

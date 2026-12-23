import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { rehearse, type Mode } from '../../src/engine.ts';
import { makeFixture, type Fixture, type FixtureOptions } from '../fixtures/fixture.ts';

let fixture: Fixture | null = null;
afterEach(() => { fixture?.remove(); fixture = null; });

function run(options: FixtureOptions, mode: Mode = 'smart') {
  fixture ??= makeFixture(options);
  return rehearse(fixture.config, { mode, workDir: path.join(fixture.dir, 'work') });
}

describe('complete rehearsals', () => {
  it('confirms a safe release and marks no rollback limit', async () => {
    const r = await run({ migrations: ['ALTER TABLE contacts ADD COLUMN city text'] });
    expect(r).toMatchObject({ verdict: 'safe', headline: 'The release order in the config is safe.', failures: [] });
    expect(r.counts).toMatchObject({ combinationsTested: 4, combinationsTotal: 8, crossChecksTotal: 16 });
    expect(r.rollback!.points.map((p) => p.result)).toEqual(['safe', 'safe', 'safe', 'safe', 'safe']);
    expect(r.rollback!.firstUnsafeStep).toBeNull();
  });

  it('finds a better order for a dropped column, and the step after which rollback is unsafe', async () => {
    // The old backend stamps each contact with a source; the new backend does not need the column.
    const r = await run({ migrations: ['ALTER TABLE contacts DROP COLUMN source'], oldBackend: 'extra=source' });
    expect(r).toMatchObject({ verdict: 'unsafe', headline: 'The release order in the config is unsafe, but a safe order exists.' });
    const kinds = r.search.order!.steps.map((s) => s.kind);
    expect(r.search.order!.safe).toBe(true);
    expect(kinds.indexOf('migrate')).toBeGreaterThan(kinds.indexOf('retire_old_backend'));
    expect(r.rollback).toMatchObject({ order: 'suggested', firstUnsafeStep: kinds.indexOf('migrate') });
  });

  it('proves that no order exists when the backends write different columns', async () => {
    const r = await run({
      migrations: ['ALTER TABLE contacts ADD COLUMN mobile text; UPDATE contacts SET mobile = phone', 'ALTER TABLE contacts DROP COLUMN phone'],
      newBackend: 'read=mobile',
      order: ['migrate', 'start_new_backend', 'retire_old_backend', 'serve_new_frontend', 'retire_old_frontend', 'migrate'],
    });
    expect(r.verdict).toBe('unsafe');
    expect(r.search.found).toBe(false);
    expect(r.search.blockedSteps.some((b) => b.failedCheck.startsWith('cross:'))).toBe(true);
  });

  it('smart and exhaustive mode agree, and smart mode tests fewer combinations', async () => {
    const options = { migrations: ['ALTER TABLE contacts DROP COLUMN source'], oldBackend: 'extra=source' };
    const smart = await run(options);
    const full = await run(options, 'exhaustive');
    expect(full.agreement).toMatchObject({ agree: true });
    expect(full.search.found).toBe(smart.search.found);
    expect(full.search.found).toBe(true);
    expect(full.counts.combinationsTested).toBe(8);
    expect(smart.counts.combinationsForOrder).toBeLessThan(8);
  });

  it('baseline mode tests only fully old and fully new', async () => {
    const r = await run({ migrations: ['ALTER TABLE contacts RENAME COLUMN phone TO mobile'], newBackend: 'read=mobile' }, 'baseline');
    expect(r).toMatchObject({ verdict: 'safe', failures: [] });
    expect(r.counts.combinationsTested).toBe(2);
  });
});

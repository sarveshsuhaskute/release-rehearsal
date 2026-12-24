import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Session } from '../../src/session.ts';
import type { Check, Combination, Failure, Version } from '../../src/types.ts';
import { makeFixture, type Fixture, type FixtureOptions } from '../fixtures/fixture.ts';

let fixture: Fixture | null = null;
let session: Session | null = null;

async function open(options: FixtureOptions = {}) {
  fixture = makeFixture(options);
  session = await Session.open(fixture.config, { workDir: path.join(fixture.dir, 'work'), evidenceDir: path.join(fixture.dir, 'evidence') });
  return session;
}
afterEach(async () => {
  await session?.close();
  if (fixture) expect(readdirSync(path.join(fixture.dir, 'work/sessions'))).toEqual([]); // no database left behind
  fixture?.remove();
  session = fixture = null;
});

const combo = (frontend: Version, backend: Version, stage: number): Combination => ({ frontend, backend, stage });
const single = (frontend: Version, backend: Version, stage: number): Check => ({ type: 'combination', combo: combo(frontend, backend, stage) });

async function onlyFailure(s: Session, check: Check): Promise<Failure> {
  const result = await s.check(check);
  expect(result.failureIds).toHaveLength(1);
  return s.failures.get(result.failureIds[0]!)!;
}

describe('running combinations', () => {
  it('passes on a healthy release and leaves only the templates and frontends running', async () => {
    const s = await open({ migrations: ['ALTER TABLE contacts ADD COLUMN city text'] });
    for (const c of [single('old', 'old', 0), single('old', 'new', 1), single('new', 'new', 1)]) {
      expect((await s.check(c)).verdict).toBe('pass');
    }
    expect(s.trialsRun).toBe(4); // one of the three also has a stale-tab run
    expect(await s.inventory()).toEqual({ processes: 2, databases: ['stage_1', 'stage_2'], templates: 2 });
  });

  it('collects complete evidence and a cause for a renamed column', async () => {
    const s = await open({ migrations: ['ALTER TABLE contacts RENAME COLUMN phone TO mobile'], newBackend: 'read=mobile' });
    const result = await s.check(single('old', 'old', 1));
    expect(result.verdict).toBe('broken');
    const f = s.failures.get(result.failureIds[0]!)!;
    expect(f.cause).toBe('The old backend uses the column "phone", which does not exist after migration 1 (1.sql).');
    expect(f.category).toBe('database-error');
    expect(f.attempts).toEqual([false, false, false]);
    expect(f.evidence.databaseError).toMatchObject({ code: '42703', statement: expect.stringContaining('contacts') });
    expect(f.evidence.exchange!.status).toBe(500);
    expect(f.evidence.serverLog).toContain('request failed: column "phone"');
    expect(readFileSync(f.evidence.screenshot!).subarray(1, 4).toString()).toBe('PNG');
    expect(existsSync(path.join(fixture!.dir, 'evidence', f.id, 'server.log'))).toBe(true);
  });

  it('catches silent data loss even though every answer was successful', async () => {
    const s = await open({ newBackend: 'field=mobile', newFrontend: 'send=mobile' });
    const f = (await onlyFailureOf(s, single('old', 'new', 0), 'fresh'));
    expect(f.category).toBe('value-not-saved');
    expect(f.cause).toMatch(/^Silent data loss: the new backend accepted "phone" from the old page and answered 201/);
    expect(f.evidence.exchanges.every((x) => x.status < 400)).toBe(true);
  });

  it('follows a page that sends the user on right after loading', async () => {
    fixture = makeFixture();
    const [scenario] = fixture.config.scenarios;
    scenario!.prepare[0] = { open: '/moved' };
    scenario!.verify[0] = { open: '/moved' };
    session = await Session.open(fixture.config, { workDir: path.join(fixture.dir, 'work'), evidenceDir: path.join(fixture.dir, 'evidence') });
    expect((await session.check(single('old', 'old', 0))).verdict).toBe('pass');
  });

  it('reports a backend that does not start, with the reason from its log', async () => {
    const s = await open({ newBackend: 'crash=1' });
    const f = await onlyFailure(s, single('new', 'new', 0));
    expect(f.category).toBe('backend-did-not-start');
    expect(f.cause).toContain('missing setting CLINIC_KEY');
  });

  it('labels a failure that does not repeat as flaky, not broken', async () => {
    const s = await open({ oldBackend: 'flaky=once.txt' });
    const result = await s.check(single('old', 'old', 0));
    expect(result.verdict).toBe('flaky');
    expect(s.failures.get(result.failureIds[0]!)).toMatchObject({ verdict: 'flaky', attempts: [false, true, true] });
  });
});

async function onlyFailureOf(s: Session, check: Check, mode: string): Promise<Failure> {
  const { failureIds } = await s.check(check);
  return failureIds.map((id) => s.failures.get(id)!).find((f) => f.spec.mode === mode)!;
}

describe('stale tab', () => {
  it('finds a failure that only a page opened before the release can have', async () => {
    const s = await open({ migrations: [`UPDATE kinds SET code = 'H' WHERE code = 'home'`] });
    const f = await onlyFailure(s, single('old', 'new', 1)); // the freshly loaded page passes
    expect(f.spec.mode).toBe('stale-tab');
    expect(f.cause).toBe('The new backend rejects the request of the old page (POST /api/contacts): "unknown kind home".');
    expect(f.evidence.stepLog).toContain('release moved on: new backend, database stage 1; the page stayed open');
  });
});

describe('cross-version data', () => {
  it('finds data that one backend writes and the other cannot read, in both directions', async () => {
    const s = await open({ migrations: ['ALTER TABLE contacts ADD COLUMN mobile text; UPDATE contacts SET mobile = phone'], newBackend: 'read=mobile' });
    expect((await s.check(single('old', 'old', 1))).verdict).toBe('pass');
    expect((await s.check(single('old', 'new', 1))).verdict).toBe('pass');
    for (const [from, to] of [['old', 'new'], ['new', 'old']] as const) {
      const f = await onlyFailure(s, { type: 'crossData', writer: combo('old', from, 1), reader: combo('old', to, 1) });
      expect(f.spec).toMatchObject({ mode: 'cross-data', writer: { backend: from }, reader: { backend: to } });
      expect(f.evidence.wrongValue).toMatchObject({ expected: '222', actual: '' });
    }
  });
});

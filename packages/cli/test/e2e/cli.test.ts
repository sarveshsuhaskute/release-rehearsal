import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ReplayResult } from '../../../core/src/replay.ts';
import type { RunReport } from '../../../core/src/types.ts';

const root = path.resolve(import.meta.dirname, '../../../..');
const bin = path.join(root, 'packages/cli/bin/rehearse.js');
const demo = (id: string) => path.join(root, 'demo/build', id, 'rehearsal.yaml');
let work: string;

function rehearse(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [bin, ...args], { cwd: work, maxBuffer: 50_000_000 }, (e, out, err) => resolve({ code: e ? Number(e.code) : 0, out, err }));
  });
}

beforeAll(() => {
  if (!existsSync(demo('phone-to-mobile'))) throw new Error('Run "npm run setup" before the end-to-end tests.');
  work = mkdtempSync(path.join(tmpdir(), 'rehearsal-cli-'));
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('command line', () => {
  it('explains itself, and answers 2 to wrong use and wrong configs', async () => {
    expect(await rehearse('help')).toMatchObject({ code: 0, out: expect.stringContaining('rehearse run <config>') });
    expect(await rehearse()).toMatchObject({ code: 2 });
    expect(await rehearse('dance')).toMatchObject({ code: 2, err: expect.stringContaining('Unknown command "dance"') });
    expect(await rehearse('run')).toMatchObject({ code: 2, err: expect.stringContaining('exactly one config file') });
    expect(await rehearse('run', 'a.yaml', '--fast')).toMatchObject({ code: 2, err: expect.stringContaining('--fast') });
    expect(await rehearse('replay', 'nothing-1')).toMatchObject({ code: 2, err: expect.stringContaining('no saved failure') });
    writeFileSync(path.join(work, 'bad.yaml'), 'version: 1\nname: x\n');
    expect(await rehearse('run', 'bad.yaml')).toMatchObject({ code: 2, err: expect.stringContaining('old: is required but missing') });
  });

  it('answers 2 when an app or a migration does not work at all', async () => {
    const dir = path.join(work, 'broken');
    mkdirSync(dir);
    const source = readFileSync(demo('case-15'), 'utf8').replaceAll('./', `${path.join(root, 'demo/build/case-15')}/`);
    writeFileSync(path.join(dir, 'app.yaml'), source.replace('start: node server.mjs', 'start: node missing.mjs'));
    expect(await rehearse('run', path.join(dir, 'app.yaml'))).toMatchObject({ code: 2, err: expect.stringContaining('The old frontend did not start') });
    writeFileSync(path.join(dir, 'bad.sql'), 'ALTER TABLE nowhere ADD COLUMN x text;');
    writeFileSync(path.join(dir, 'migration.yaml'), source.replace('migrations: []', 'migrations: [bad.sql]').replace('release_order:', 'release_order:\n  - migrate'));
    expect(await rehearse('run', path.join(dir, 'migration.yaml'))).toMatchObject({ code: 2, err: expect.stringContaining('The migration bad.sql could not be applied') });
  });

  it('answers 0 and writes JSON for a safe release', async () => {
    const r = await rehearse('run', demo('case-15'), '--json', '--output', 'safe.json');
    expect(r.code).toBe(0);
    expect(r.err).toContain('Warning: this runs the code in the folders named in the config');
    const report = JSON.parse(r.out) as RunReport;
    expect(report).toMatchObject({ verdict: 'safe', project: 'case-15', failures: [] });
    expect(JSON.parse(readFileSync(path.join(work, 'safe.json'), 'utf8'))).toEqual(report);
  });

  it('checks only the migrations, and answers 0 when nothing can block', async () => {
    const r = await rehearse('migrations', demo('case-18'), '--json');
    expect(r.code).toBe(0);
    const { checks } = JSON.parse(r.out) as NonNullable<RunReport['migrationReport']>;
    expect(checks.map((c) => c.findings.map((f) => f.kind))).toEqual([['long-lock'], []]);
  });

  it('phone to mobile: shows the failure, the evidence, a verified fix and a safe order, and replays', async () => {
    const r = await rehearse('run', demo('phone-to-mobile'), '--output', 'phone.json');
    expect(r.code).toBe(1);
    for (const text of ['UNSAFE', 'Why no safe order exists', 'VERIFIED by a second rehearsal', 'rollback is unsafe from here on', 'Old browser tabs stay open']) expect(r.out).toContain(text);
    const report = JSON.parse(readFileSync(path.join(work, 'phone.json'), 'utf8')) as RunReport;
    const stale = report.failures.find((f) => f.spec.mode === 'stale-tab' && f.spec.writer.backend === 'new' && f.spec.writer.stage === 1)!;
    expect(stale.cause).toBe('The new backend rejects the request of the old page (POST /api/patients): "fullName, mobile and email are required".');
    expect(existsSync(stale.evidence.screenshot!)).toBe(true);
    expect(report.fixes[0]).toMatchObject({ status: 'verified', after: { verdict: 'safe', configured: { safe: true } } });

    const again = await rehearse('replay', stale.id, '--json');
    expect(again.code).toBe(1);
    expect(JSON.parse(again.out) as ReplayResult).toMatchObject({ reproduced: true, now: { cause: stale.cause } });
    expect(readdirSync(path.join(work, '.rehearsal/sessions'))).toEqual([]);
  });
});

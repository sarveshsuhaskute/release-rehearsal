import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { rehearse } from '../../src/engine.ts';
import { failuresInOrder } from '../../src/model.ts';
import { replay } from '../../src/replay.ts';
import { makeFixture, type Fixture } from '../fixtures/fixture.ts';

let fixture: Fixture | null = null;
afterEach(() => { fixture?.remove(); fixture = null; });

const fingerprint = (dir: string) => execFileSync('sh', ['-c', 'find old new db rehearsal.yaml -type f -exec shasum {} + | sort'], { cwd: dir, encoding: 'utf8' });

describe('suggested fixes', () => {
  it('fixes a rename in the database and the API, verifies it, and leaves the original alone', async () => {
    fixture = makeFixture({ migrations: ['ALTER TABLE contacts RENAME COLUMN phone TO mobile'], newBackend: 'read=mobile field=mobile', newFrontend: 'send=mobile' });
    const before = fingerprint(fixture.dir);
    const workDir = path.join(fixture.dir, 'work');
    const r = await rehearse(fixture.config, { mode: 'smart', workDir });
    expect(r).toMatchObject({ verdict: 'unsafe', search: { found: false } });
    const [fix] = r.fixes;
    expect(r.fixes).toHaveLength(1);
    expect(fix).toMatchObject({ kind: 'code-change', status: 'verified', after: { verdict: 'safe' } });
    expect(failuresInOrder(fix!.after!).size).toBe(0); // the only failures come from rolling back after the drop
    expect(fix!.after!.failures.every((f) => f.spec.writer.stage === 3)).toBe(true);
    expect(fix!.files.map((f) => path.basename(f.path)).sort()).toEqual(['003_drop_old_columns.sql', '1_add_and_sync.sql', '1_copy.sql', 'backend.mjs', 'release-adapter.mjs']);
    expect(readFileSync(path.join(fix!.copyDir!, 'db/1_add_and_sync.sql'), 'utf8')).toContain('CREATE TRIGGER');
    // Dropping the old column is the step after which rollback is unsafe.
    expect(fix!.after!.rollback!.firstUnsafeStep).toBe(fix!.after!.configured.steps.length - 1);
    // The fix must follow the advice that the tool gives: no long lock and no deadlock.
    expect(fix!.after!.migrationReport!.checks.map((c) => c.findings)).toEqual([[], [], []]);
    expect(fingerprint(fixture.dir)).toBe(before);

    const again = await replay(workDir, r.failures[0]!.id);
    expect(again).toMatchObject({ reproduced: true, now: { cause: r.failures[0]!.cause } });
  });

  it('gives advice, and no "verified" label, when it cannot write a fix', async () => {
    fixture = makeFixture({ migrations: ["ALTER TABLE contacts ADD COLUMN via text; UPDATE contacts SET via = 'desk'; ALTER TABLE contacts ALTER COLUMN via SET NOT NULL"], newBackend: 'extra=via' });
    const r = await rehearse(fixture.config, { mode: 'smart', workDir: path.join(fixture.dir, 'work') });
    expect(r.search.found).toBe(false);
    expect(r.fixes.map((f) => [f.kind, f.id, f.status])).toEqual([['advice', 'not-null', 'not-tested']]);
  });
});

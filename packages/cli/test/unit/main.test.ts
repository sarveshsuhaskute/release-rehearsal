import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { main } from '../../src/main.ts';

let out = '';
let err = '';
let dir: string;
beforeEach(() => {
  out = err = '';
  dir = mkdtempSync(path.join(tmpdir(), 'rehearsal-main-'));
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => { out += s; return true; });
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => { err += s; return true; });
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

describe('command line, wrong use', () => {
  it('prints help on request', async () => {
    for (const word of ['help', '--help', '-h']) expect(await main([word])).toBe(0);
    for (const command of ['run <config>', 'migrations <config>', 'replay <failure-id>', 'benchmark', 'ui']) expect(out).toContain(`rehearse ${command}`);
  });

  it.each([
    [[], 'No command given'],
    [['fly'], 'Unknown command "fly"'],
    [['run'], 'exactly one config file'],
    [['run', 'a', 'b'], 'exactly one config file'],
    [['run', 'a', '--exhaustive', '--baseline'], 'not both'],
    [['run', 'missing.yaml'], 'Cannot read the config file'],
    [['run', 'a', '--quick'], '--quick'],
    [['migrations'], 'exactly one config file'],
    [['migrations', 'demo/build/case-15/rehearsal.yaml'], 'has no migrations'],
    [['replay'], 'exactly one failure id'],
    [['ui', '--port', 'x'], 'not a valid port'],
  ])('answers 2 to %j', async (args, message) => {
    expect(await main(args)).toBe(2);
    expect(err).toContain(message);
  });

  it('answers 2 when a failure to replay does not exist', async () => {
    expect(await main(['replay', 'x-1', '--work-dir', dir])).toBe(2);
    expect(err).toContain('No failures are saved yet');
  });
});

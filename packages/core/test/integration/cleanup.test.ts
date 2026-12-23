import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { makeFixture } from '../fixtures/fixture.ts';

interface Proc { pid: number; parent: number; command: string }

function processes(): Proc[] {
  return execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 50_000_000 }).trim().split('\n').map((line) => {
    const [, pid, parent, command] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)!;
    return { pid: Number(pid), parent: Number(parent), command: command! };
  });
}

function descendants(root: number): Proc[] {
  const all = processes();
  const found = all.filter((p) => p.pid === root);
  for (const p of found) found.push(...all.filter((c) => c.parent === p.pid));
  return found.slice(1);
}

async function stopWith(how: 'SIGINT' | 'SIGTERM' | 'SIGKILL' | 'throw') {
  const fixture = makeFixture();
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../fixtures/hold.ts'), fixture.configPath, how], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
    await new Promise<void>((resolve, reject) => {
      child.stdout.on('data', (d) => String(d).includes('BUSY') && resolve());
      void exited.then(() => reject(new Error('stopped too early')));
    });
    const before = descendants(child.pid!);
    const text = before.map((p) => p.command).join('\n');
    expect(text).toMatch(/postgres/);
    expect(text).toMatch(/frontend\.mjs/);
    expect(text).toMatch(/headless/);
    if (how !== 'throw') child.kill(how);
    const code = await exited;
    const sessions = path.join(fixture.dir, 'work/sessions');
    let left: Proc[] = [];
    for (let i = 0; i < 150; i++) {
      const now = processes();
      left = now.filter((p) => before.some((b) => b.pid === p.pid && b.command === p.command) || p.command.includes(fixture.dir));
      if (left.length === 0 && readdirSync(sessions).length === 0) break;
      await sleep(100);
    }
    expect(left).toEqual([]);
    expect(existsSync(sessions) ? readdirSync(sessions) : []).toEqual([]);
    return code;
  } finally {
    child.kill('SIGKILL');
    fixture.remove();
  }
}

describe('nothing is left behind', () => {
  it('after Ctrl+C', async () => expect(await stopWith('SIGINT')).toBe(130));
  it('after a normal kill', async () => expect(await stopWith('SIGTERM')).toBe(143));
  it('after kill -9', async () => expect(await stopWith('SIGKILL')).toBe(null));
  it('after an unexpected error in the tool', async () => expect(await stopWith('throw')).toBe(2));
});

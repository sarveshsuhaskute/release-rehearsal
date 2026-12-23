/**
 * A small helper process that outlives the tool. The tool tells it, line by line, which
 * process groups and folders exist. When the tool ends for any reason, even kill -9, the
 * pipe closes and the watchdog removes whatever is still registered.
 *   +pid 123   -pid 123   +dir /some/folder   -dir /some/folder
 */
import { rmSync } from 'node:fs';
import { createInterface } from 'node:readline';

const pids = new Set();
const dirs = new Set();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {});

createInterface({ input: process.stdin })
  .on('line', (line) => {
    const [, sign, kind, value] = /^([+-])(pid|dir) (.+)$/.exec(line) ?? [];
    if (!sign) return;
    const set = kind === 'pid' ? pids : dirs;
    const item = kind === 'pid' ? Number(value) : value;
    if (sign === '+') set.add(item);
    else set.delete(item);
  })
  .on('close', async () => {
    const signalAll = (signal) => {
      for (const pid of pids) {
        try {
          process.kill(-pid, signal);
        } catch {
          pids.delete(pid); // already gone
        }
      }
    };
    signalAll('SIGTERM');
    for (let i = 0; i < 40 && pids.size; i++) {
      await new Promise((r) => setTimeout(r, 50));
      signalAll(0);
    }
    signalAll('SIGKILL');
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

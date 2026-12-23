/** Starts app processes on free ports and guarantees that they are stopped again. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { ToolError } from './errors.ts';

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** The parent side of watchdog.mjs. */
export class Watchdog {
  #child: ChildProcess;

  constructor() {
    this.#child = spawn(process.execPath, [path.join(import.meta.dirname, 'watchdog.mjs')], {
      detached: true, // so that Ctrl+C in the terminal does not stop it
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    this.#child.unref();
    this.#child.stdin!.on('error', () => {});
  }

  #tell(line: string) {
    if (this.#child.stdin!.writable) this.#child.stdin!.write(`${line}\n`);
  }
  addProcess(pid: number) { this.#tell(`+pid ${pid}`); }
  removeProcess(pid: number) { this.#tell(`-pid ${pid}`); }
  addFolder(dir: string) { this.#tell(`+dir ${dir}`); }
  removeFolder(dir: string) { this.#tell(`-dir ${dir}`); }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.#child.exitCode !== null) return resolve();
      this.#child.ref(); // keep waiting for it even when nothing else is running
      this.#child.once('exit', () => resolve());
      this.#child.stdin!.end();
    });
  }
}

export class StartError extends Error {
  log: string;
  constructor(message: string, log: string) {
    super(message);
    this.log = log;
  }
}

export interface RunningApp {
  url: string;
  pid: number;
  log(): string;
  stop(): Promise<void>;
}

export interface StartOptions {
  command: string;
  cwd: string;
  health: string;
  env: Record<string, string>;
  timeoutMs: number;
}

const MAX_LOG = 200_000;

export class ProcessManager {
  #running = new Set<RunningApp>();
  #watchdog: Watchdog;
  #closed = false;

  constructor(watchdog: Watchdog) {
    this.#watchdog = watchdog;
  }

  async start(options: StartOptions): Promise<RunningApp> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#startOnce(options);
      } catch (e) {
        // Another program may take the free port in the short time before the app binds it.
        if (e instanceof StartError && e.log.includes('EADDRINUSE') && attempt < 3) continue;
        throw e;
      }
    }
  }

  async #startOnce({ command, cwd, health, env, timeoutMs }: StartOptions): Promise<RunningApp> {
    if (this.#closed) throw new ToolError('The run was stopped.');
    const port = await freePort();
    const withPort = (s: string) => s.replaceAll('{port}', String(port));
    const child = spawn(withPort(command), {
      cwd,
      shell: true,
      detached: true, // gives the app its own process group, so that its children stop with it
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env, PORT: String(port) },
    });
    let log = '';
    const collect = (chunk: Buffer) => { log = (log + chunk.toString()).slice(-MAX_LOG); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const exited = new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.once('error', (e) => { log += e.message; resolve(); });
    });
    if (child.pid === undefined) {
      await exited;
      throw new StartError(`"${command}" could not be started in ${cwd}`, log);
    }
    const pid = child.pid;
    this.#watchdog.addProcess(pid);
    const signal = (s: NodeJS.Signals) => {
      try { process.kill(-pid, s); } catch { /* already gone */ }
    };
    const app: RunningApp = {
      url: `http://127.0.0.1:${port}`,
      pid,
      log: () => log,
      stop: async () => {
        signal('SIGTERM');
        const done = await Promise.race([exited.then(() => true), sleep(1500, false, { ref: false })]);
        signal('SIGKILL'); // also ends children that ignored the first signal
        if (!done) await exited;
        this.#running.delete(app);
        this.#watchdog.removeProcess(pid);
      },
    };
    this.#running.add(app);

    const target = health.startsWith('/') ? `${app.url}${health}` : withPort(health);
    const deadline = Date.now() + timeoutMs;
    let gone = false;
    void exited.then(() => { gone = true; });
    while (Date.now() < deadline && !gone) {
      try {
        const res = await fetch(target, { signal: AbortSignal.timeout(2000) });
        await res.arrayBuffer();
        if (res.ok) return app;
      } catch { /* not listening yet */ }
      await sleep(20);
    }
    await app.stop();
    const why = gone ? 'stopped before it was ready' : `did not answer ${health} within ${timeoutMs} ms`;
    throw new StartError(`"${command}" ${why}`, log);
  }

  count(): number {
    return this.#running.size;
  }

  async stopAll(): Promise<void> {
    this.#closed = true;
    await Promise.all([...this.#running].map((app) => app.stop()));
  }
}

/** Command line of ReleaseRehearsal. */
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ToolError, loadConfig, provenDeadlocks, rehearse, replay, type Config, type ProgressEvent } from '@rehearsal/core';
import { bold, dim, formatMigrations, formatReplay, formatReport } from './format.ts';
import { startUi } from './ui-server.ts';

const HELP = `ReleaseRehearsal: rehearses the mixed old/new states of a web app release.

Usage
  rehearse run <config>                test the release order in the config and look for a safe one
  rehearse run <config> --exhaustive   test every combination and confirm the smart search
  rehearse run <config> --baseline     test only fully old and fully new (what most teams do)
  rehearse migrations <config>         only check what the migrations lock (quick)
  rehearse replay <failure-id>         repeat one saved failure (--headed shows the browser)
  rehearse benchmark                   run and score the 18 benchmark releases
  rehearse ui [config...]              open the dashboard (--port 4300)

Options
  --json               print the result as JSON on standard output
  --output <file>      also write the JSON result to a file
  --no-fix             do not build and test suggested fixes
  --strict             also answer 1 when a migration can end in a deadlock
  --work-dir <folder>  where results are kept (default: .rehearsal)

Exit codes: 0 = the release order in the config is safe, 1 = unsafe, 2 = tool or config error.
For "migrations": 0 = no deadlock was found, 1 = a deadlock was made to happen.
For "replay": 0 = the scenario passed this time, 1 = it failed again.`;

const root = path.resolve(import.meta.dirname, '../../..');

function warnAboutCode(config: Config) {
  const dirs = new Set(Object.values(config.apps).flatMap((a) => [a.frontend.dir, a.backend.dir]));
  process.stderr.write(`${bold('Warning:')} this runs the code in the folders named in the config:\n${[...dirs].map((d) => `  ${path.relative(process.cwd(), d) || d}`).join('\n')}\n`);
}

function progressPrinter() {
  let last = '';
  return (e: ProgressEvent) => {
    if (e.check?.status === 'running') return;
    const line = `${dim(`[${e.phase}]`)} ${e.message}`;
    if (line !== last) process.stderr.write(`${line}\n`);
    last = line;
  };
}

async function run(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      exhaustive: { type: 'boolean' }, baseline: { type: 'boolean' }, json: { type: 'boolean' }, 'no-fix': { type: 'boolean' }, strict: { type: 'boolean' },
      output: { type: 'string' }, 'work-dir': { type: 'string', default: '.rehearsal' },
    },
  });
  if (positionals.length !== 1) throw new ToolError('"rehearse run" needs exactly one config file.', ['Example: rehearse run demo/build/phone-to-mobile/rehearsal.yaml']);
  if (values.exhaustive && values.baseline) throw new ToolError('Use either --exhaustive or --baseline, not both.');
  const config = loadConfig(positionals[0]!);
  warnAboutCode(config);
  const report = await rehearse(config, {
    mode: values.exhaustive ? 'exhaustive' : values.baseline ? 'baseline' : 'smart',
    workDir: path.resolve(values['work-dir']),
    suggestFixes: !values['no-fix'],
    onProgress: progressPrinter(),
  });
  const json = JSON.stringify(report, null, 2);
  if (values.output) writeFileSync(values.output, `${json}\n`);
  process.stdout.write(`${values.json ? json : formatReport(report)}\n`);
  if (report.agreement && !report.agreement.agree) throw new ToolError(report.agreement.detail);
  if (values.strict && provenDeadlocks(report).length) return 1;
  return report.verdict === 'safe' ? 0 : 1;
}

async function runMigrations(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { json: { type: 'boolean' }, 'work-dir': { type: 'string', default: '.rehearsal' } },
  });
  if (positionals.length !== 1) throw new ToolError('"rehearse migrations" needs exactly one config file.');
  const config = loadConfig(positionals[0]!);
  if (config.migrations.length === 0) throw new ToolError('This config has no migrations.');
  if (config.migrationRows === 0) throw new ToolError('The migration check is switched off in the config (options.migration_rows is 0).');
  warnAboutCode(config);
  // The normal tests are needed, because they show which queries the app sends.
  const report = await rehearse(config, { mode: 'baseline', checkMigrations: true, suggestFixes: false, workDir: path.resolve(values['work-dir'], 'migrations'), onProgress: progressPrinter() });
  if (report.verdict !== 'safe') process.stderr.write(`Note: ${report.headline} Queries of failed tests are missing from this check.\n`);
  process.stdout.write(`${values.json ? JSON.stringify(report.migrationReport, null, 2) : `\n${formatMigrations(report.migrationReport!)}`}\n`);
  return provenDeadlocks(report).length ? 1 : 0;
}

async function runReplay(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { json: { type: 'boolean' }, headed: { type: 'boolean' }, 'work-dir': { type: 'string', default: '.rehearsal' } },
  });
  if (positionals.length !== 1) throw new ToolError('"rehearse replay" needs exactly one failure id.');
  const result = await replay(path.resolve(values['work-dir']), positionals[0]!, { headed: values.headed ?? false });
  process.stdout.write(`${values.json ? JSON.stringify(result, null, 2) : formatReplay(result)}\n`);
  return result.now ? 1 : 0;
}

/** The benchmark is a separate program: this tool must never see the file with the correct answers. */
async function runBenchmark(args: string[]): Promise<number> {
  const script = path.join(root, 'benchmark', 'run.ts');
  if (!existsSync(script)) throw new ToolError('The benchmark is not part of this installation.');
  const child = spawn(process.execPath, [script, ...args], { stdio: 'inherit' });
  const relay = () => {}; // Ctrl+C reaches the child directly; wait for it to clean up
  process.on('SIGINT', relay);
  const code = await new Promise<number>((resolve) => child.once('exit', (c) => resolve(c ?? 2)));
  process.off('SIGINT', relay);
  return code;
}

async function runUi(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { port: { type: 'string', default: '4300' }, 'work-dir': { type: 'string', default: '.rehearsal' } },
  });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ToolError(`"${values.port}" is not a valid port.`);
  const ui = await startUi({ port, workDir: path.resolve(values['work-dir']), configs: positionals.map((p) => path.resolve(p)), root });
  process.stdout.write(`Dashboard: ${ui.url}\nPress Ctrl+C to stop.\n`);
  await new Promise(() => {}); // runs until the process is stopped
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  try {
    switch (command) {
      case 'run': return await run(rest);
      case 'migrations': return await runMigrations(rest);
      case 'replay': return await runReplay(rest);
      case 'benchmark': return await runBenchmark(rest);
      case 'ui': return await runUi(rest);
      case 'help': case '--help': case '-h': process.stdout.write(`${HELP}\n`); return 0;
      default: throw new ToolError(command ? `Unknown command "${command}".` : 'No command given.', ['Run "rehearse help" to see what is possible.']);
    }
  } catch (e) {
    const usage = e instanceof TypeError && 'code' in e && String(e.code).startsWith('ERR_PARSE_ARGS');
    if (e instanceof ToolError) process.stderr.write(`Error: ${e.message}\n${e.details.filter(Boolean).map((d) => `  - ${d}\n`).join('')}`);
    else process.stderr.write(usage ? `Error: ${e.message}\n` : `Unexpected error: ${e instanceof Error ? e.stack : String(e)}\n`);
    return 2;
  }
}

/**
 * Runs the 18 benchmark releases, each in three modes, and saves the raw results. This program
 * does not know the correct answers. It starts benchmark/score.ts at the end, which does.
 *   node benchmark/run.ts                       all cases
 *   node benchmark/run.ts --only case-03,case-07   some cases; the others keep their saved results
 *   node benchmark/run.ts --score-only          only score the saved results again
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ToolError, loadConfig, messageOf, rehearse, type Mode } from '@rehearsal/core';
import { shorten, type RawCase } from './raw.ts';

const root = path.resolve(import.meta.dirname, '..');
const releases = path.join(root, 'demo/build');
const rawDir = path.join(import.meta.dirname, 'results/raw');
const workDir = path.join(root, '.rehearsal/benchmark');

async function runCase(id: string): Promise<RawCase> {
  const config = loadConfig(path.join(releases, id, 'rehearsal.yaml'));
  const load = Math.round(os.loadavg()[0]! * 10) / 10;
  const startedAt = new Date().toISOString();
  const one = async (mode: Mode, suggestFixes: boolean) => shorten(await rehearse(config, { mode, workDir, suggestFixes }));
  const baseline = await one('baseline', false);
  const smart = await one('smart', true);
  const exhaustive = await one('exhaustive', false);
  return { id, description: config.description, migrations: config.migrations.length, startedAt, load, baseline, smart, exhaustive };
}

try {
  const { values } = parseArgs({ options: { only: { type: 'string' }, 'score-only': { type: 'boolean' } } });
  if (!values['score-only']) {
    if (!existsSync(releases)) throw new ToolError('The benchmark releases do not exist yet. Run "npm run setup" first.');
    const all = readdirSync(releases).filter((d) => /^case-\d+$/.test(d)).sort();
    const wanted = values.only?.split(',') ?? all;
    for (const id of wanted) if (!all.includes(id)) throw new ToolError(`There is no benchmark release "${id}".`);
    mkdirSync(rawDir, { recursive: true });
    for (const [i, id] of wanted.entries()) {
      const result = await runCase(id);
      writeFileSync(path.join(rawDir, `${id}.json`), `${JSON.stringify(result, null, 2)}\n`);
      console.log(`${i + 1}/${wanted.length} ${id}: baseline ${result.baseline.verdict}, smart ${result.smart.verdict}, exhaustive ${result.exhaustive.verdict}`
        + ` | combinations ${result.smart.combinationsTested}/${result.exhaustive.combinationsTested} | seconds ${result.baseline.seconds}/${result.smart.seconds}/${result.exhaustive.seconds}`);
    }
  }
  process.exitCode = spawnSync(process.execPath, [path.join(import.meta.dirname, 'score.ts')], { stdio: 'inherit' }).status ?? 2;
} catch (e) {
  console.error(`Error: ${messageOf(e)}`);
  process.exitCode = 2;
}

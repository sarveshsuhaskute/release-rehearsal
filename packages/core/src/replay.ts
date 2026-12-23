/** Runs one saved failure again, exactly as it was run before. */
import path from 'node:path';
import { loadConfig } from './config.ts';
import { START, goal } from './model.ts';
import { Session } from './session.ts';
import { findFailure } from './store.ts';
import type { Failure } from './types.ts';

export interface ReplayResult {
  id: string;
  reproduced: boolean;
  /** Short explanation of how this run compares with the saved one. */
  detail: string;
  before: Failure;
  now: { cause: string; error: string; stepLog: string[] } | null;
}

export async function replay(workDir: string, id: string, options: { headed?: boolean } = {}): Promise<ReplayResult> {
  const { report, failure } = findFailure(workDir, id);
  const config = loadConfig(report.configPath);
  const session = await Session.open(config, {
    workDir,
    evidenceDir: path.join(workDir, 'results', report.slug, 'replay'),
    headed: options.headed ?? false,
    slowMoMs: options.headed ? 400 : 0,
  });
  try {
    // The normal traffic of both versions is needed to explain a wrong value.
    if (!options.headed) {
      for (const state of [START, goal(config.migrations.length)]) {
        const version = state.backends === 'old' ? 'old' : 'new';
        const combo = { frontend: version, backend: version, stage: state.stage } as const;
        await session.trial({ mode: 'fresh', scenarioId: failure.spec.scenarioId, writer: combo, reader: combo });
      }
    }
    const { problem } = await session.trial(failure.spec);
    if (!problem) return { id, reproduced: false, before: failure, now: null, detail: 'The scenario passed this time. Either something was changed since, or the failure is flaky.' };
    const same = problem.evidence.failedStep === failure.evidence.failedStep;
    return {
      id, before: failure, reproduced: same,
      detail: same ? 'The same step failed again.' : `It failed again, but at a different step: ${problem.evidence.failedStep}`,
      now: { cause: options.headed ? failure.cause : problem.cause.text, error: problem.evidence.error, stepLog: problem.evidence.stepLog },
    };
  } finally {
    await session.close();
  }
}

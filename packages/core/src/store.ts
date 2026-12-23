/** Saves reports as JSON files and finds them again. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ToolError } from './errors.ts';
import { REPORT_FORMAT, type Failure, type RunReport } from './types.ts';

const resultsDir = (workDir: string) => path.join(workDir, 'results');
const fileOf = (workDir: string, slug: string) => path.join(resultsDir(workDir), slug, 'report.json');

export function saveReport(workDir: string, report: RunReport): string {
  const file = fileOf(workDir, report.slug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(report, null, 2));
  renameSync(`${file}.tmp`, file); // readers never see half a file
  return file;
}

export function loadReport(workDir: string, slug: string): RunReport | null {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  const file = fileOf(workDir, slug);
  if (!existsSync(file)) return null;
  const report = JSON.parse(readFileSync(file, 'utf8')) as RunReport;
  return report.formatVersion === REPORT_FORMAT ? report : null; // written by another version of the tool: run it again
}

export function listReports(workDir: string): RunReport[] {
  if (!existsSync(resultsDir(workDir))) return [];
  return readdirSync(resultsDir(workDir)).sort().map((slug) => loadReport(workDir, slug)).filter((r) => r !== null);
}

export function findFailure(workDir: string, id: string): { report: RunReport; failure: Failure } {
  const reports = listReports(workDir);
  for (const report of reports) {
    const failure = report.failures.find((f) => f.id === id);
    if (failure) return { report, failure };
  }
  const known = reports.flatMap((r) => r.failures.map((f) => f.id));
  throw new ToolError(`There is no saved failure with the id "${id}".`, known.length ? [`Known ids: ${known.slice(0, 12).join(', ')}${known.length > 12 ? ', ...' : ''}`] : ['No failures are saved yet. Run "rehearse run <config>" first.']);
}

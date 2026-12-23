import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findFailure, listReports, loadReport, saveReport } from '../../src/store.ts';
import { REPORT_FORMAT, type RunReport } from '../../src/types.ts';

let dir: string;
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'rehearsal-store-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const report = (slug: string, formatVersion: number = REPORT_FORMAT) => ({ formatVersion, slug, failures: [{ id: `${slug}-1` }] }) as unknown as RunReport;

describe('saved reports', () => {
  it('finds reports and failures again', () => {
    saveReport(dir, report('a'));
    saveReport(dir, report('b'));
    expect(listReports(dir).map((r) => r.slug)).toEqual(['a', 'b']);
    expect(findFailure(dir, 'b-1').report.slug).toBe('b');
    expect(() => findFailure(dir, 'c-1')).toThrow(/no saved failure/);
  });

  it('ignores reports in another format and names that are not names', () => {
    saveReport(dir, report('old', REPORT_FORMAT - 1));
    expect(loadReport(dir, 'old')).toBeNull();
    expect(loadReport(dir, '../secret')).toBeNull();
  });
});

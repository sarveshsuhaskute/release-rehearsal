/** Compares raw results with the correct answers. Pure functions, so that they can be tested. */
import type { RawCase, RawRun } from './raw.ts';

export interface Answer {
  bug: string;
  broken?: string;
  safe_order_exists: boolean;
}

export interface CaseScore {
  id: string;
  bug: string;
  planted: boolean;
  normalTestsPass: boolean;
  /** Alarm = the configured release order is called unsafe. */
  alarm: boolean;
  /** For planted bugs: the alarm names the check that the planted bug breaks. */
  caught: boolean;
  falseAlarm: boolean;
  baselineCaught: boolean;
  baselineFalseAlarm: boolean;
  orderAnswerCorrect: boolean;
  modesAgree: boolean;
}

export function scoreCase(raw: RawCase, answer: Answer): CaseScore {
  const planted = answer.bug !== 'none';
  const names = (r: RawRun) => answer.broken !== undefined && r.brokenInOrder.includes(answer.broken);
  const alarm = raw.smart.verdict === 'unsafe';
  const baselineAlarm = raw.baseline.verdict === 'unsafe';
  return {
    id: raw.id,
    bug: answer.bug,
    planted,
    normalTestsPass: !baselineAlarm,
    alarm,
    caught: planted && alarm && names(raw.smart),
    falseAlarm: !planted && alarm,
    baselineCaught: planted && baselineAlarm,
    baselineFalseAlarm: !planted && baselineAlarm,
    orderAnswerCorrect: (raw.smart.safeOrder !== null) === answer.safe_order_exists,
    modesAgree: raw.exhaustive.agreement === true
      && raw.exhaustive.verdict === raw.smart.verdict
      && (raw.exhaustive.safeOrder !== null) === (raw.smart.safeOrder !== null),
  };
}

export function toCsv(rows: Record<string, string | number | boolean | null>[]): string {
  const cell = (v: unknown) => {
    const s = v === null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  const columns = Object.keys(rows[0] ?? {});
  return `${[columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n')}\n`;
}

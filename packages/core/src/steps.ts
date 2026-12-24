/** Runs scenario steps in a browser page and checks the saved data. */
import { setTimeout as sleep } from 'node:timers/promises';
import type { Locator, Page } from 'playwright';
import type { SavedCheck, Step } from './config.ts';
import type { WrongValue } from './types.ts';

export class StepFailure extends Error {
  step: string;
  wrongValue: WrongValue | null;
  constructor(step: string, message: string, wrongValue: WrongValue | null = null) {
    super(message);
    this.step = step;
    this.wrongValue = wrongValue;
  }
}

const ROW = 'tr, li, [role="row"], [data-testrow]';

interface Target {
  id?: string | undefined;
  css?: string | undefined;
  row?: string | undefined;
}

function find(page: Page, target: Target): Locator {
  const scope = target.row === undefined ? page : page.locator(ROW).filter({ hasText: target.row }).first();
  return (target.css === undefined ? scope.getByTestId(target.id!) : scope.locator(target.css)).first();
}

const place = (t: Target) => `"${t.css ?? t.id}"${t.row === undefined ? '' : ` in the row "${t.row}"`}`;

export function describeStep(step: Step): string {
  if ('open' in step) return `open ${step.open}`;
  if ('fill' in step) return `fill ${place(step.fill)} with "${step.fill.value}"`;
  if ('select' in step) return `select "${step.select.value}" in ${place(step.select)}`;
  if ('click' in step) return `click ${place(step.click)}`;
  const e = step.expect;
  return `expect ${place(e)} to ${e.equals !== undefined ? `be "${e.equals}"` : `contain "${e.contains}"`}`;
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

async function textOf(locator: Locator): Promise<string | null> {
  if ((await locator.count()) === 0) return null; // not on the page (yet)
  try {
    return await locator.evaluate((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.textContent ?? ''), undefined, { timeout: 1000 });
  } catch {
    return null; // it was removed in the meantime
  }
}

export interface StepContext {
  page: Page;
  origin: string;
  timeoutMs: number;
  /** Milliseconds since the page last sent or received anything; 0 while a request is open. */
  quietFor: () => number;
  settleMs: number;
}

const PROBE_PAUSE_MS = 30;

/**
 * Repeats a test until it holds. Gives up early once the page has settled: no open request and no
 * change for a while. "A while" is counted in time and in probes. Each probe needs an answer from
 * the page itself, so on an overloaded computer, where the page is slow, the wait becomes longer.
 */
async function until<T>(ctx: StepContext, probe: () => Promise<{ ok: boolean; seen: T }>): Promise<{ ok: boolean; seen: T }> {
  const deadline = Date.now() + ctx.timeoutMs;
  let last = await probe();
  let stableSince = Date.now();
  let quietProbes = 0;
  const enoughProbes = ctx.settleMs / (PROBE_PAUSE_MS + 10);
  while (!last.ok) {
    const settled = quietProbes >= enoughProbes && Math.min(ctx.quietFor(), Date.now() - stableSince) > ctx.settleMs;
    if (settled || Date.now() > deadline) break;
    await sleep(PROBE_PAUSE_MS);
    const next = await probe();
    if (next.seen !== last.seen) stableSince = Date.now();
    quietProbes = next.seen === last.seen && ctx.quietFor() > 0 ? quietProbes + 1 : 0;
    last = next;
  }
  return last;
}

/**
 * A page that was drawn by the server looks ready before its script has taken over. A click in this
 * moment is lost, so wait until the browser has nothing left to do. The page may also send the user
 * somewhere else first, for example to the login page; then wait for that page instead.
 */
async function untilIdle(page: Page): Promise<void> {
  for (let redirects = 0; redirects < 5; redirects++) {
    try {
      return await page.evaluate(() => new Promise<void>((resolve) => {
        requestIdleCallback(() => requestIdleCallback(() => resolve(), { timeout: 5000 }), { timeout: 5000 });
      }));
    } catch {
      await page.waitForLoadState('load').catch(() => {});
    }
  }
}

export async function runStep(ctx: StepContext, step: Step): Promise<'done' | 'skipped'> {
  const { page, timeoutMs: timeout } = ctx;
  const name = describeStep(step);
  try {
    if ('open' in step) {
      await page.goto(ctx.origin + step.open, { timeout: Math.max(timeout, 15_000), waitUntil: 'load' });
      await untilIdle(page);
      return 'done';
    }
    if ('expect' in step) {
      const { equals, contains } = step.expect;
      const expected = tidy(equals ?? contains!);
      const locator = find(page, step.expect);
      const { ok, seen } = await until(ctx, async () => {
        const raw = await textOf(locator);
        const actual = raw === null ? null : tidy(raw);
        return { seen: actual, ok: actual !== null && (equals !== undefined ? actual === expected : actual.includes(expected)) };
      });
      if (ok) return 'done';
      const actual = seen ?? '(not on the page)';
      throw new StepFailure(name, `expected ${place(step.expect)} to ${equals !== undefined ? 'be' : 'contain'} "${expected}" but found "${actual}"`, { where: `page element ${place(step.expect)}`, expected, actual });
    }
    const target = 'fill' in step ? step.fill : 'select' in step ? step.select : step.click;
    const locator = find(page, target);
    if (target.optional) {
      // The element may exist in one version only. With test ids, the page is drawn as soon as any of them
      // is there. Without test ids, wait until the element appears or the page has settled.
      if (target.id !== undefined) await page.locator('[data-testid]').first().waitFor({ state: 'attached', timeout });
      else await until(ctx, async () => ({ ok: (await locator.count()) > 0, seen: null }));
      if ((await locator.count()) === 0) return 'skipped';
    }
    const { ok } = await until(ctx, async () => {
      const wanted = 'select' in step ? locator.locator('option').filter({ hasText: step.select.value }) : locator;
      const seen = (await wanted.count()) > 0;
      return { ok: seen, seen };
    });
    if (!ok) throw new StepFailure(name, `could not ${name}: ${'select' in step ? 'the page does not offer this choice' : 'the element is not on the page'}`);
    if ('fill' in step) await locator.fill(step.fill.value, { timeout });
    else if ('select' in step) await locator.selectOption({ label: step.select.value }, { timeout });
    else await locator.click({ timeout });
    return 'done';
  } catch (e) {
    if (e instanceof StepFailure) throw e;
    const first = (e as Error).message.split('\n')[0]!;
    throw new StepFailure(name, /Timeout/.test(first) ? `could not ${name} within ${timeout} ms` : first);
  }
}

/** Start of every query that checks saved data. It marks them as queries of the tool, not of the app. */
export const SAVED_CHECK_SQL = 'SELECT to_jsonb(t) AS row';

type Query = (sql: string, values: unknown[]) => Promise<{ row: Record<string, unknown> }[]>;

const show = (v: unknown) => (v === null || v === undefined ? '(empty)' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/**
 * Compares a saved row with the expected values. A name such as "phone|mobile" means: whichever
 * of these columns exists. When several exist, one of them holding the value is enough; whether
 * every live backend can read it is the job of the cross-version data test.
 */
export async function runSavedCheck(query: Query, check: SavedCheck): Promise<void> {
  const where = Object.entries(check.where);
  const step = `check the saved row in "${check.table}" where ${where.map(([k, v]) => `${k} is "${v}"`).join(' and ')}`;
  const condition = where.map(([names], i) => `(${names.split('|').map((n) => `to_jsonb(t)->>'${n.replaceAll("'", "''")}' = $${i + 1}`).join(' OR ')})`).join(' AND ');
  const rows = await query(`${SAVED_CHECK_SQL} FROM "${check.table}" t WHERE ${condition}`, where.map(([, v]) => v));
  if (rows.length === 0) throw new StepFailure(step, 'no such row was saved', { where: `table "${check.table}"`, expected: 'a saved row', actual: '(no row)' });
  const row = rows.at(-1)!.row;
  for (const [names, expected] of Object.entries(check.expect)) {
    const existing = names.split('|').filter((n) => n in row);
    if (existing.some((n) => show(row[n]) === expected)) continue;
    const actual = existing.length ? existing.map((n) => show(row[n])).join(' / ') : '(no such column)';
    const column = existing.length ? existing.join(' / ') : names;
    throw new StepFailure(step, `expected column "${column}" to hold "${expected}" but it holds "${actual}"`, { where: `column "${column}" of table "${check.table}"`, expected, actual });
  }
}

/**
 * Turns evidence into one plain English sentence. Every rule repeats a fact that is visible in
 * the evidence. When no rule fits, the answer is "cause unknown"; the tool never guesses.
 */
import { changedFields, kindOf, parseJson, type FieldChange } from './diff.ts';
import type { CauseCategory, DatabaseError, Exchange, Version, WrongValue } from './types.ts';

export interface CauseInput {
  /** Version of the page in the phase that failed. */
  page: Version;
  backend: Version;
  stage: number;
  migrations: string[];
  startupLog: string | null;
  databaseError: DatabaseError | null;
  exchange: Exchange | null;
  /** All traffic of this trial, to compare with what this page normally gets. */
  exchanges: Exchange[];
  normal: Exchange[];
  pageErrors: string[];
  wrongValue: WrongValue | null;
  serverLog: string;
}

export interface Cause {
  text: string;
  known: boolean;
  category: CauseCategory;
}

const quote = (v: unknown) => (v === null || v === undefined || v === '' ? 'empty' : `"${typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : v}"`);

function lastErrorLine(log: string): string | null {
  const lines = log.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.findLast((l) => /error|failed|exception|cannot/i.test(l) && !l.startsWith('at '))?.slice(0, 200) ?? null;
}

function databaseCause(e: DatabaseError, c: CauseInput): string {
  const who = `The ${c.backend} backend`;
  const stage = c.stage === 0 ? 'before any migration has run' : `after migration ${c.stage} (${c.migrations[c.stage - 1]})`;
  const column = /column "?([\w.]+)"?/.exec(e.message)?.[1]?.split('.').at(-1);
  switch (e.code) {
    case '42703': return `${who} uses the column "${column}", which does not exist ${stage}.`;
    case '42P01': return `${who} uses the table "${/relation "([^"]+)"/.exec(e.message)?.[1]}", which does not exist ${stage}.`;
    case '23502': return `${who} leaves the column "${column}" empty, but the database requires a value ${stage}.`;
    default: return `The database refused a query of the ${c.backend} backend ${stage}: ${e.message}.`;
  }
}

function serverMessage(x: Exchange): string {
  const body = parseJson(x.responseBody);
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>;
    const text = [b.error, b.message, b.detail].find((v) => typeof v === 'string');
    if (text) return text as string;
  }
  return (x.responseBody ?? '').slice(0, 120) || `status ${x.status}`;
}

const route = (x: Exchange) => `${x.method} ${x.path.split('?')[0]}`;

/**
 * The most important failed request: the worst status, then the first in alphabetical order. A page often
 * sends requests at the same time, so "the last one" would be a different one in every run.
 */
export function worstExchange(exchanges: Exchange[]): Exchange | null {
  const failed = exchanges.filter((x) => x.status >= 400);
  return failed.sort((a, b) => b.status - a.status || route(a).localeCompare(route(b)) || a.id - b.id)[0] ?? null;
}

/**
 * Finds an answer that differs from what this page gets when the whole release is on its own version. With
 * several, the first in alphabetical order is taken, because their order in time is different in every run.
 */
function changedAnswer(c: CauseInput): { exchange: Exchange; change: FieldChange } | null {
  const seen = new Map<string, number>();
  for (const x of c.exchanges.toSorted((a, b) => route(a).localeCompare(route(b)) || a.id - b.id)) {
    if (x.status >= 400) continue;
    const nth = seen.get(route(x)) ?? 0;
    seen.set(route(x), nth + 1);
    const normal = c.normal.filter((n) => route(n) === route(x))[nth];
    if (!normal || normal.status !== x.status) continue;
    const a = parseJson(normal.responseBody);
    const b = parseJson(x.responseBody);
    if (a === undefined || b === undefined) continue;
    const changes = changedFields(a, b);
    if (changes.length > 0) return { exchange: x, change: changes[0]! };
  }
  return null;
}

function describeChange({ exchange: x, change }: { exchange: Exchange; change: FieldChange }, page: Version): string {
  const { field, normal, now } = change;
  const source = `The answer of the ${x.backend} backend to ${route(x)}`;
  if (field === '') return `${source} is ${kindOf(now)}, but the ${page} page expects ${kindOf(normal)}.`;
  if (now === undefined) return `${source} no longer has the field "${field}", which the ${page} page needs.`;
  const unit = kindOf(normal) !== kindOf(now) && now !== null ? ` (${kindOf(now)})` : '';
  const before = unit ? ` (${kindOf(normal)})` : '';
  return `${source} has ${quote(now)}${unit} in "${field}", where the ${page} page normally gets ${quote(normal)}${before}.`;
}

export function findCause(c: CauseInput): Cause {
  const cause = (category: CauseCategory, text: string): Cause => ({ category, text, known: true });
  const x = c.exchange;

  if (c.startupLog !== null) {
    if (c.databaseError) return cause('backend-did-not-start', `${databaseCause(c.databaseError, c)} The backend stops at start-up.`);
    const line = lastErrorLine(c.startupLog);
    if (line) return cause('backend-did-not-start', `The ${c.backend} backend does not start at database stage ${c.stage}: ${line}`);
    return { category: 'backend-did-not-start', known: false, text: `Cause unknown: the ${c.backend} backend does not start at database stage ${c.stage}, and its log gives no reason.` };
  }
  if (x && x.status >= 500) {
    if (c.databaseError) return cause('database-error', databaseCause(c.databaseError, c));
    const line = lastErrorLine(c.serverLog);
    if (line) return cause('server-error', `The ${c.backend} backend failed on ${route(x)}: ${line}`);
    return { category: 'server-error', known: false, text: `Cause unknown: the ${c.backend} backend answered ${x.status} to ${route(x)} without logging a reason.` };
  }
  if (x && x.status === 404) return cause('missing-endpoint', `The ${c.page} page calls ${route(x)}, but the ${c.backend} backend answers "404 not found".`);
  if (x && x.status === 405) return cause('request-rejected', `The ${c.page} page calls ${route(x)}, but the ${c.backend} backend does not allow ${x.method} at this address (405).`);
  if (x && x.status >= 400) return cause('request-rejected', `The ${c.backend} backend rejects the request of the ${c.page} page (${route(x)}): "${serverMessage(x)}".`);

  const changed = changedAnswer(c);
  if (c.pageErrors.length) {
    const reason = changed ? ` ${describeChange(changed, c.page)}` : '';
    return cause('page-crash', `The ${c.page} page crashed: ${c.pageErrors[0]!.split('\n')[0]!.slice(0, 160)}.${reason}`);
  }
  if (c.wrongValue) {
    const { expected, actual, where } = c.wrongValue;
    if (/^\((empty|no row|no such column)\)/.test(actual)) {
      for (const sent of c.exchanges.filter((e) => e.method !== 'GET' && e.status < 300)) {
        const body = parseJson(sent.requestBody);
        const field = body && typeof body === 'object' ? Object.entries(body).find(([, v]) => String(v) === expected)?.[0] : undefined;
        if (field) return cause('value-not-saved', `Silent data loss: the ${sent.backend} backend accepted "${field}" from the ${c.page} page and answered ${sent.status}, but did not save it (${where} is empty).`);
      }
    }
    if (changed) return cause('wrong-value', describeChange(changed, c.page));
    return { category: 'wrong-value', known: false, text: `Cause unknown: ${where} is ${quote(actual)} instead of ${quote(expected)}.` };
  }
  return { category: 'unknown', known: false, text: 'Cause unknown: a step could not be completed, and neither the server, the database nor the page reported an error.' };
}

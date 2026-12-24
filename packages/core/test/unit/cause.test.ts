import { describe, expect, it } from 'vitest';
import { findCause, worstExchange, type CauseInput } from '../../src/cause.ts';
import type { Exchange } from '../../src/types.ts';

const exchange = (x: Partial<Exchange> = {}): Exchange => ({
  id: 1, at: 0, method: 'GET', path: '/api/items', requestBody: null, status: 200, responseBody: '[]', contentType: 'application/json', backend: 'new', ms: 1, ...x,
});
const base: CauseInput = {
  page: 'old', backend: 'new', stage: 1, migrations: ['001.sql'], startupLog: null, databaseError: null, exchange: null, exchanges: [], normal: [], pageErrors: [], wrongValue: null, serverLog: '',
};
const wrong = (expected: string, actual: string) => ({ where: 'page element "x"', expected, actual });

describe('one-line causes', () => {
  it('names the required column that was left empty', () => {
    const c = findCause({ ...base, exchange: exchange({ status: 500 }), databaseError: { code: '23502', message: 'null value in column "via" of relation "p" violates not-null constraint', statement: null } });
    expect(c).toMatchObject({ known: true, category: 'database-error', text: 'The new backend leaves the column "via" empty, but the database requires a value after migration 1 (001.sql).' });
  });

  it('names a missing endpoint and repeats the message of a rejected request', () => {
    expect(findCause({ ...base, exchange: exchange({ status: 404, method: 'POST' }) }).text).toBe('The old page calls POST /api/items, but the new backend answers "404 not found".');
    expect(findCause({ ...base, exchange: exchange({ status: 405, responseBody: null }) }).text).toBe('The old page calls GET /api/items, but the new backend does not allow GET at this address (405).');
    expect(findCause({ ...base, exchange: exchange({ status: 400, responseBody: '{"error":"size is required"}' }) }).text).toContain('"size is required"');
  });

  it('explains a page crash by the changed answer', () => {
    const x = exchange({ responseBody: '{"items":[]}' });
    const c = findCause({ ...base, exchange: x, exchanges: [x], normal: [exchange()], pageErrors: ['TypeError: rows.map is not a function'] });
    expect(c.text).toBe('The old page crashed: TypeError: rows.map is not a function. The answer of the new backend to GET /api/items is an object, but the old page expects a list.');
  });

  it('explains a wrong value by the field that differs from normal traffic', () => {
    const x = exchange({ responseBody: '[{"id":1,"fee":"500.00","extra":1}]' });
    const c = findCause({ ...base, exchange: x, exchanges: [x], normal: [exchange({ responseBody: '[{"id":1,"fee":500}]' })], wrongValue: wrong('550', '500.0050') });
    expect(c.text).toBe('The answer of the new backend to GET /api/items has "500.00" (text) in "fee", where the old page normally gets "500" (a number).');
  });

  it('does not name ids, times or tokens that differ in every run', () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    const body = (n: number, region: string) => JSON.stringify({ id: id(n), at: `2026-01-0${n}T10:00:00Z`, token: 'x'.repeat(50) + n, region });
    const answer = (n: number, region: string) => exchange({ responseBody: body(n, region) });
    const same = { exchange: answer(2, 'CA'), exchanges: [answer(2, 'CA')], normal: [answer(1, 'CA')], wrongValue: wrong('a', 'b') };
    expect(findCause({ ...base, ...same }).known).toBe(false);
    expect(findCause({ ...base, ...same, exchanges: [answer(2, 'NY')] }).text).toContain('"region"');
  });

  it('gives the same cause whichever parallel request is answered first', () => {
    const a = exchange({ id: 1, path: '/api/a', responseBody: '{"fee":"5.0"}' });
    const b = exchange({ id: 2, path: '/api/b', responseBody: '{"fee":"5.0"}' });
    const normal = [a, b].map((x) => ({ ...x, responseBody: '{"fee":5}' }));
    const text = (list: Exchange[]) => findCause({ ...base, exchanges: list, normal, wrongValue: wrong('5', '5.0') }).text;
    expect(text([a, b])).toBe(text([{ ...b, id: 1 }, { ...a, id: 2 }]));
    const failed = [exchange({ id: 1, status: 404 }), exchange({ id: 2, status: 500, path: '/api/z' }), exchange({ id: 3, status: 500, path: '/api/c' })];
    expect(worstExchange(failed)!.path).toBe('/api/c');
    expect(worstExchange(failed.toReversed())!.path).toBe('/api/c');
    expect(worstExchange([exchange()])).toBeNull();
  });

  it('says "cause unknown" instead of guessing', () => {
    const cases: Partial<CauseInput>[] = [
      { wrongValue: wrong('5', '6'), exchange: exchange() },
      { exchange: exchange({ status: 500 }) },
      { startupLog: '' },
      {},
    ];
    for (const c of cases) {
      const found = findCause({ ...base, ...c });
      expect(found.known).toBe(false);
      expect(found.text).toMatch(/^Cause unknown: /);
    }
  });

  it('does not blame a database error when the request itself succeeded', () => {
    const c = findCause({ ...base, exchange: exchange(), databaseError: { code: '42703', message: 'column "a" does not exist', statement: null }, wrongValue: wrong('1', '2') });
    expect(c.known).toBe(false);
  });
});

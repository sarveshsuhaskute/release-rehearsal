import { describe, expect, it, vi } from 'vitest';
import { adapterSource, findColumnRenames, findFieldRenames, installAdapter } from '../../src/fix.ts';
import type { Exchange } from '../../src/types.ts';

describe('finding column renames', () => {
  it('reads the usual ways to write one', () => {
    const sql = `-- ALTER TABLE a RENAME COLUMN no TO never;
      ALTER TABLE patients RENAME COLUMN phone TO mobile;
      alter table only public."Orders" rename "Due Date" to due_on`;
    expect(findColumnRenames(['SELECT 1;', sql])).toMatchObject([
      { migration: 1, table: 'patients', old: 'phone', new: 'mobile', statement: 'ALTER TABLE patients RENAME COLUMN phone TO mobile;' },
      { migration: 1, table: 'Orders', old: 'Due Date', new: 'due_on' },
    ]);
  });

  it('ignores renamed tables and constraints', () => {
    expect(findColumnRenames(['ALTER TABLE a RENAME TO b; ALTER TABLE a RENAME CONSTRAINT x TO y;'])).toEqual([]);
  });
});

let nextId = 0;
const call = (method: string, path: string, request: unknown, response: unknown, status = 200): Exchange => ({
  id: ++nextId, at: 0, method, path, status, ms: 1, contentType: 'application/json', backend: 'old',
  requestBody: request === null ? null : JSON.stringify(request), responseBody: JSON.stringify(response),
});

describe('finding renamed API fields', () => {
  it('compares requests and answers of both versions and generalises ids in the path', () => {
    const before = new Map([['s', [call('PUT', '/api/people/7?x=1', { name: 'A', phone: '1' }, { list: [{ id: 7, phone: '1' }] })]]]);
    const after = new Map([['s', [call('PUT', '/api/people/7', { name: 'A', mobile: '1' }, { list: [{ id: 7, mobile: '1' }] })]]]);
    expect(findFieldRenames(before, after)).toEqual([{
      method: 'PUT', pattern: '/api/people/[^/]+', request: [{ old: 'phone', new: 'mobile' }], response: [{ old: 'phone', new: 'mobile' }],
    }]);
  });

  it('does not guess when values differ, are empty, or fit more than one name', () => {
    const pair = (a: unknown, b: unknown) => findFieldRenames(new Map([['s', [call('POST', '/api/x', a, {})]]]), new Map([['s', [call('POST', '/api/x', b, {})]]]));
    expect(pair({ a: 1 }, { b: 2 })).toEqual([]);
    expect(pair({ a: '' }, { b: '' })).toEqual([]);
    expect(pair({ a: 1 }, { b: 1, c: 1 })).toEqual([]);
    expect(pair({ a: 1, b: 1 }, { c: 1 })).toEqual([]);
  });
});

describe('the Express adapter', () => {
  const routes = [{ method: 'POST', pattern: '/api/x/[^/]+', request: [{ old: 'phone', new: 'mobile' }], response: [{ old: 'phone', new: 'mobile' }] }];

  async function adapter() {
    const url = `data:text/javascript,${encodeURIComponent(adapterSource(routes, 'esm'))}`;
    return (await import(/* @vite-ignore */ url)).releaseAdapter as (req: unknown, res: unknown, next: () => void) => void;
  }

  it('adds the missing name to requests and answers, whichever name came in', async () => {
    const releaseAdapter = await adapter();
    for (const body of [{ phone: '1' }, { mobile: '1' }]) {
      const req = { method: 'POST', path: '/api/x/5', body };
      const sent = vi.fn();
      const res = { json: sent as (b: unknown) => void };
      const next = vi.fn();
      releaseAdapter(req, res, next);
      expect(next).toHaveBeenCalledOnce();
      expect(req.body).toEqual({ phone: '1', mobile: '1' });
      res.json({ rows: [{ mobile: '2' }], at: new Date(0) });
      expect(sent).toHaveBeenCalledWith({ rows: [{ mobile: '2', phone: '2' }], at: '1970-01-01T00:00:00.000Z' });
    }
  });

  it('leaves other routes and existing values alone', async () => {
    const releaseAdapter = await adapter();
    const other = { method: 'GET', path: '/api/x/5', body: { phone: '1' } };
    releaseAdapter(other, { json: () => {} }, () => {});
    expect(other.body).toEqual({ phone: '1' });
    const both = { method: 'POST', path: '/api/x/5', body: { phone: '1', mobile: '2' } };
    releaseAdapter(both, { json: () => {} }, () => {});
    expect(both.body).toEqual({ phone: '1', mobile: '2' });
  });

  it('is installed right after the JSON parser, in both module styles', () => {
    const esm = installAdapter(`import express from 'express';\nconst app = express();\napp.use(express.json());\napp.get('/', h);\n`)!;
    expect(esm.style).toBe('esm');
    expect(esm.source).toContain(`app.use(express.json());\napp.use(releaseAdapter);\napp.get('/', h);`);
    const cjs = installAdapter(`#!/usr/bin/env node\nconst express = require('express');\n  server.use(express.json({ limit: '1mb' }))\n`)!;
    expect(cjs.style).toBe('cjs');
    expect(cjs.source.split('\n').slice(0, 2)).toEqual(['#!/usr/bin/env node', "const { releaseAdapter } = require('./release-adapter.cjs');"]);
    expect(cjs.source).toContain('  server.use(releaseAdapter);');
    expect(installAdapter('const app = fastify();')).toBeNull();
  });
});

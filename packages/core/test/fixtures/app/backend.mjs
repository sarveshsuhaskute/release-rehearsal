// Options: field=<API name> read=<column> write=<column> extra=<column to fill> flaky=<file> crash=1
import { existsSync, writeFileSync } from 'node:fs';
import express from 'express';
import pg from 'pg';
const option = (name, fallback) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? fallback;
const field = option('field', 'phone');
const read = option('read', 'phone');
const write = option('write', read);
const extra = option('extra');
const flaky = option('flaky');
if (option('crash')) throw new Error('missing setting CLINIC_KEY');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const app = express();
app.use(express.json());
app.get('/health', (_req, res) => res.send('ok'));
app.get('/api/kinds', async (_req, res) => res.json((await db.query('SELECT code, label FROM kinds')).rows));
app.get('/api/contacts', async (_req, res) => res.json((await db.query(`SELECT name, ${read} AS ${field} FROM contacts ORDER BY id`)).rows));
app.post('/api/contacts', async (req, res) => {
  if (flaky && !existsSync(flaky)) {
    writeFileSync(flaky, '');
    throw new Error('temporary problem');
  }
  if ((await db.query('SELECT 1 FROM kinds WHERE code = $1', [req.body.kind])).rowCount === 0) return res.status(400).json({ error: `unknown kind ${req.body.kind}` });
  await db.query(`INSERT INTO contacts (name, ${write}${extra ? `, ${extra}` : ''}) VALUES ($1, $2${extra ? `, 'web'` : ''})`, [req.body.name, req.body[field] ?? null]);
  res.status(201).json({ ok: true });
});
app.use((err, _req, res, _next) => {
  console.error(`request failed: ${err.message}`);
  res.status(500).json({ error: 'server error' });
});
app.listen(process.env.PORT, '127.0.0.1');

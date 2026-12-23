import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import pg from 'pg';

pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value); // keep dates as YYYY-MM-DD text

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
const app = express();
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// ---------- patients ----------

const PATIENT_FIELDS = `id, full_name AS "fullName", phone, email, insurance_no AS "insuranceNo"`;

app.get('/api/patients', async (_req, res) => {
  const { rows } = await db.query(`SELECT ${PATIENT_FIELDS} FROM patients ORDER BY id`);
  res.json(rows);
});

app.post('/api/patients', async (req, res) => {
  const { fullName, phone, email, insuranceNo } = req.body;
  if (!fullName || !phone || !email) {
    res.status(400).json({ error: 'fullName, phone and email are required' });
    return;
  }
  const { rows } = await db.query(
    `INSERT INTO patients (full_name, phone, email, insurance_no) VALUES ($1, $2, $3, $4) RETURNING ${PATIENT_FIELDS}`,
    [fullName, phone, email, insuranceNo || null],
  );
  res.status(201).json(rows[0]);
});

// ---------- lists used by the booking form ----------

app.get('/api/doctors', async (_req, res) => {
  const { rows } = await db.query('SELECT id, name, specialty, fee FROM doctors ORDER BY id');
  res.json(rows);
});

app.get('/api/visit-types', async (_req, res) => {
  const { rows } = await db.query('SELECT code, label FROM visit_types ORDER BY label');
  res.json(rows);
});

// ---------- appointments ----------

app.get('/api/appointments', async (_req, res) => {
  const { rows } = await db.query(
    `SELECT a.id, p.full_name AS "patientName", d.name AS "doctorName", d.fee, v.label AS "visitType",
            a.starts_on AS "startsOn", a.slot, a.duration, a.status, a.notes
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN doctors d ON d.id = a.doctor_id
       JOIN visit_types v ON v.code = a.visit_type
      ORDER BY a.starts_on, a.slot`,
  );
  res.json(rows);
});

app.post('/api/appointments', async (req, res) => {
  const { patientId, doctorId, visitType, startsOn, slot, duration, notes } = req.body;
  if (!patientId || !doctorId || !startsOn || !slot || !duration) {
    res.status(400).json({ error: 'patientId, doctorId, startsOn, slot and duration are required' });
    return;
  }
  const known = await db.query('SELECT 1 FROM visit_types WHERE code = $1', [visitType]);
  if (known.rowCount === 0) {
    res.status(400).json({ error: `unknown visit type "${visitType}"` });
    return;
  }
  const { rows } = await db.query(
    `INSERT INTO appointments (patient_id, doctor_id, visit_type, starts_on, slot, duration, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [patientId, doctorId, visitType, startsOn, slot, duration, notes || null],
  );
  res.status(201).json(rows[0]);
});

app.post('/api/appointments/:id/cancel', async (req, res) => {
  await db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [req.params.id]);
  res.json({ ok: true });
});

app.patch('/api/appointments/:id', async (req, res) => {
  await db.query('UPDATE appointments SET status = $1 WHERE id = $2', [req.body.status, req.params.id]);
  res.json({ ok: true });
});

// ---------- errors ----------

app.use('/api', (req, res) => {
  res.status(404).json({ error: `no such endpoint: ${req.method} ${req.originalUrl}` });
});

app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error(`${req.method} ${req.originalUrl} failed: ${err.message}`);
  res.status(500).json({ error: 'Something went wrong on the server' });
});

const port = Number(process.env.PORT);
app.listen(port, '127.0.0.1', () => console.log(`clinic backend listening on ${port}`));

/** Twelve releases, each with one release bug planted on purpose. */
import { APPOINTMENTS, FORMAT, PATIENTS, SCENARIOS, SERVER, edit, usualOrder, type ReleaseCase } from './types.ts';

export const planted: ReleaseCase[] = [
  {
    id: 'case-01',
    description: 'Rename the database column insurance_no to policy_no, and add an index on appointment dates.',
    new: [
      edit(SERVER, 'email, insurance_no AS "insuranceNo"', 'email, policy_no AS "insuranceNo"'),
      edit(SERVER, '(full_name, phone, email, insurance_no)', '(full_name, phone, email, policy_no)'),
    ],
    migrations: [
      { name: '001_index_appointment_dates.sql', sql: 'CREATE INDEX appointments_starts_on ON appointments (starts_on);' },
      { name: '002_rename_insurance_no.sql', sql: 'ALTER TABLE patients RENAME COLUMN insurance_no TO policy_no;' },
    ],
    scenarios: [edit(SCENARIOS, 'expect: { phone: 98200 33333 }', 'expect: { phone: 98200 33333, insurance_no|policy_no: INS-2001 }')],
    order: usualOrder(2),
  },
  {
    id: 'case-02',
    description: 'Stop collecting insurance numbers: remove the field and drop its column.',
    new: [
      edit(SERVER, ', email, insurance_no AS "insuranceNo"', ', email'),
      edit(SERVER, 'phone, email, insuranceNo } = req.body', 'phone, email } = req.body'),
      edit(SERVER, '(full_name, phone, email, insurance_no) VALUES ($1, $2, $3, $4)', '(full_name, phone, email) VALUES ($1, $2, $3)'),
      edit(SERVER, '[fullName, phone, email, insuranceNo || null]', '[fullName, phone, email]'),
      edit(PATIENTS, '  insuranceNo: string | null;\n', ''),
      edit(PATIENTS, "        insuranceNo: form.get('insuranceNo'),\n", ''),
      edit(PATIENTS, '        <label>Insurance number <input name="insuranceNo" data-testid="patient-insurance" /></label>\n', ''),
      edit(PATIENTS, '<th>Insurance</th>', ''),
      edit(PATIENTS, '              <td data-testid="patient-insurance-cell">{p.insuranceNo}</td>\n', ''),
    ],
    migrations: [{ name: '001_drop_insurance_no.sql', sql: 'ALTER TABLE patients DROP COLUMN insurance_no;' }],
    scenarios: [
      edit(SCENARIOS, '{ id: patient-insurance, value: INS-2001 }', '{ id: patient-insurance, value: INS-2001, optional: true }'),
      edit(SCENARIOS, '    - expect: { id: patient-insurance-cell, row: asha@example.com, equals: INS-2001 }\n', ''),
    ],
    order: usualOrder(1),
  },
  {
    id: 'case-03',
    description: 'Ask for the date of birth when registering a patient. The field is required.',
    new: [
      edit(SERVER, 'email, insuranceNo } = req.body', 'email, insuranceNo, dateOfBirth } = req.body'),
      edit(SERVER, "  const { rows } = await db.query(\n    `INSERT INTO patients (full_name, phone, email, insurance_no) VALUES ($1, $2, $3, $4)",
        "  if (!dateOfBirth) {\n    res.status(400).json({ error: 'dateOfBirth is required' });\n    return;\n  }\n  const { rows } = await db.query(\n    `INSERT INTO patients (full_name, phone, email, insurance_no, date_of_birth) VALUES ($1, $2, $3, $4, $5)"),
      edit(SERVER, '[fullName, phone, email, insuranceNo || null]', '[fullName, phone, email, insuranceNo || null, dateOfBirth]'),
      edit(PATIENTS, "        insuranceNo: form.get('insuranceNo'),\n", "        insuranceNo: form.get('insuranceNo'),\n        dateOfBirth: form.get('dateOfBirth'),\n"),
      edit(PATIENTS, '        <button data-testid="patient-submit">', '        <label>Date of birth <input type="date" name="dateOfBirth" data-testid="patient-dob" /></label>\n        <button data-testid="patient-submit">'),
    ],
    migrations: [{ name: '001_add_date_of_birth.sql', sql: 'ALTER TABLE patients ADD COLUMN date_of_birth date;' }],
    scenarios: [edit(SCENARIOS, '    - fill: { id: patient-insurance, value: INS-2001 }\n', '    - fill: { id: patient-insurance, value: INS-2001 }\n    - fill: { id: patient-dob, value: 1990-05-20, optional: true }\n')],
    order: usualOrder(1),
  },
  {
    id: 'case-04',
    description: 'Rename the API field notes to reason, to match the wording used by the doctors.',
    new: [
      edit(SERVER, 'a.status, a.notes', 'a.status, a.notes AS reason'),
      edit(SERVER, 'slot, duration, notes } = req.body', 'slot, duration, reason } = req.body'),
      edit(SERVER, 'duration, notes || null]', 'duration, reason || null]'),
      edit(APPOINTMENTS, '  notes: string | null;', '  reason: string | null;'),
      edit(APPOINTMENTS, "        notes: form.get('notes'),", "        reason: form.get('notes'),"),
      edit(APPOINTMENTS, '{a.notes}', '{a.reason}'),
    ],
    migrations: [],
    order: usualOrder(0),
  },
  {
    id: 'case-05',
    description: 'Cancel appointments with PATCH and remove the old cancel endpoint.',
    new: [
      edit(SERVER, "app.post('/api/appointments/:id/cancel', async (req, res) => {\n  await db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [req.params.id]);\n  res.json({ ok: true });\n});\n\n", ''),
      edit(APPOINTMENTS, "await send('POST', `/api/appointments/${id}/cancel`);", "await send('PATCH', `/api/appointments/${id}`, { status: 'cancelled' });"),
    ],
    migrations: [{ name: '001_index_status.sql', sql: 'CREATE INDEX appointments_status ON appointments (status);' }],
    order: usualOrder(1),
  },
  {
    id: 'case-06',
    description: 'Send dates through the API as DD/MM/YYYY, the format printed on the clinic forms.',
    new: [
      edit(SERVER, '            a.starts_on AS "startsOn"', `            to_char(a.starts_on, 'DD/MM/YYYY') AS "startsOn"`),
      edit(SERVER, "  const known = await db.query('SELECT 1", "  const parts = /^(\\d{2})\\/(\\d{2})\\/(\\d{4})$/.exec(startsOn);\n  if (!parts) {\n    res.status(400).json({ error: 'startsOn must look like DD/MM/YYYY' });\n    return;\n  }\n  const day = `${parts[3]}-${parts[2]}-${parts[1]}`;\n  const known = await db.query('SELECT 1"),
      edit(SERVER, 'visitType, startsOn, slot, duration, notes || null]', 'visitType, day, slot, duration, notes || null]'),
      edit(FORMAT, "const [year, month, day] = value.split('-');", "const [day, month, year] = value.split('/');"),
      edit(FORMAT, '  return value;', "  return value.split('-').reverse().join('/');"),
    ],
    migrations: [],
    order: usualOrder(0),
  },
  {
    id: 'case-07',
    description: 'Replace the visit type codes checkup and followup with the national codes GEN and REV.',
    new: [
      edit(APPOINTMENTS, "  async function submit(event", "  /** Looks the code up again when booking, so that a page left open still sends a current code. */\n  async function currentCode(label: string) {\n    const all = await get<{ code: string; label: string }[]>('/api/visit-types');\n    return all.find((v) => v.label === label)?.code;\n  }\n\n  async function submit(event"),
      edit(APPOINTMENTS, "visitType: form.get('visitType'),", "visitType: await currentCode(String(form.get('visitType'))),"),
      edit(APPOINTMENTS, 'value: v.code, label: v.label', 'value: v.label, label: v.label'),
    ],
    migrations: [
      { name: '001_index_visit_type.sql', sql: 'CREATE INDEX appointments_visit_type ON appointments (visit_type);' },
      { name: '002_new_visit_type_codes.sql', sql: `ALTER TABLE appointments DROP CONSTRAINT appointments_visit_type_fkey;
UPDATE visit_types SET code = 'GEN' WHERE code = 'checkup';
UPDATE visit_types SET code = 'REV' WHERE code = 'followup';
UPDATE appointments SET visit_type = 'GEN' WHERE visit_type = 'checkup';
UPDATE appointments SET visit_type = 'REV' WHERE visit_type = 'followup';
ALTER TABLE appointments ADD FOREIGN KEY (visit_type) REFERENCES visit_types (code);` },
    ],
    order: usualOrder(2),
  },
  {
    id: 'case-08',
    description: 'Store consultation fees with paise: change the column from integer to numeric.',
    new: [
      edit(SERVER, "// ---------- patients ----------", "pg.types.setTypeParser(pg.types.builtins.NUMERIC, Number);\n\n// ---------- patients ----------"),
    ],
    migrations: [{ name: '001_fee_numeric.sql', sql: 'ALTER TABLE doctors ALTER COLUMN fee TYPE numeric(10, 2);' }],
    order: usualOrder(1),
  },
  {
    id: 'case-09',
    description: 'Return the appointment list inside an object, to make room for a total count.',
    new: [
      edit(SERVER, "ORDER BY a.starts_on, a.slot`,\n  );\n  res.json(rows);", "ORDER BY a.starts_on, a.slot`,\n  );\n  res.json({ items: rows, total: rows.length });"),
      edit(APPOINTMENTS, "get<Appointment[]>('/api/appointments').then(setAppointments)", "get<{ items: Appointment[] }>('/api/appointments').then((page) => setAppointments(page.items))"),
    ],
    migrations: [],
    order: usualOrder(0),
  },
  {
    id: 'case-10',
    description: 'Record how each patient registered, in a new column that must always be filled.',
    new: [
      edit(SERVER, '(full_name, phone, email, insurance_no) VALUES ($1, $2, $3, $4)', "(full_name, phone, email, insurance_no, registered_via) VALUES ($1, $2, $3, $4, 'web')"),
    ],
    migrations: [
      { name: '001_index_patient_name.sql', sql: 'CREATE INDEX patients_full_name ON patients (full_name);' },
      { name: '002_add_registered_via.sql', sql: `ALTER TABLE patients ADD COLUMN registered_via text;
UPDATE patients SET registered_via = 'desk';
ALTER TABLE patients ALTER COLUMN registered_via SET NOT NULL;` },
    ],
    order: usualOrder(2),
  },
  {
    id: 'case-11',
    description: 'Store appointment lengths in seconds, as the calendar system does.',
    new: [
      edit(SERVER, 'a.slot, a.duration, a.status', 'a.slot, a.duration / 60 AS duration, a.status'),
      edit(SERVER, 'slot, duration, notes || null]', 'slot, duration * 60, notes || null]'),
    ],
    migrations: [{ name: '001_duration_in_seconds.sql', sql: 'UPDATE appointments SET duration = duration * 60;' }],
    order: usualOrder(1),
  },
  {
    id: 'case-12',
    description: 'Split the full name of a patient into first name and last name.',
    new: [
      edit(SERVER, 'id, full_name AS "fullName"', `id, concat_ws(' ', first_name, last_name) AS "fullName"`),
      edit(SERVER, 'const { fullName, phone, email, insuranceNo } = req.body;', "const { fullName, phone, email, insuranceNo } = req.body;\n  const [firstName, ...rest] = String(fullName ?? '').split(' ');"),
      edit(SERVER, '(full_name, phone, email, insurance_no) VALUES ($1, $2, $3, $4)', '(first_name, last_name, phone, email, insurance_no) VALUES ($1, $2, $3, $4, $5)'),
      edit(SERVER, '[fullName, phone, email, insuranceNo || null]', "[firstName, rest.join(' '), phone, email, insuranceNo || null]"),
      edit(SERVER, 'p.full_name AS "patientName"', `concat_ws(' ', p.first_name, p.last_name) AS "patientName"`),
    ],
    migrations: [
      { name: '001_add_first_and_last_name.sql', sql: `ALTER TABLE patients ADD COLUMN first_name text, ADD COLUMN last_name text;
UPDATE patients SET first_name = split_part(full_name, ' ', 1), last_name = split_part(full_name, ' ', 2);
ALTER TABLE patients ALTER COLUMN full_name DROP NOT NULL;` },
      { name: '002_drop_full_name.sql', sql: 'ALTER TABLE patients DROP COLUMN full_name;' },
    ],
    order: usualOrder(1, 1),
  },
];

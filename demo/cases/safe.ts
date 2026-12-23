/** Six releases with no release bug. They measure false alarms. */
import { APPOINTMENTS, PATIENTS, SERVER, edit, usualOrder, type ReleaseCase } from './types.ts';

const SYNC_TRIGGER = `ALTER TABLE appointments ADD COLUMN remarks text;
UPDATE appointments SET remarks = notes;
CREATE FUNCTION sync_notes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.remarks := coalesce(NEW.remarks, NEW.notes);
    NEW.notes := NEW.remarks;
  ELSIF NEW.remarks IS DISTINCT FROM OLD.remarks THEN
    NEW.notes := NEW.remarks;
  ELSE
    NEW.remarks := NEW.notes;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sync_notes BEFORE INSERT OR UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION sync_notes();`;

export const safe: ReleaseCase[] = [
  {
    id: 'case-13',
    description: 'Record an optional address for each patient.',
    new: [
      edit(SERVER, 'email, insuranceNo } = req.body', 'email, insuranceNo, address } = req.body'),
      edit(SERVER, '(full_name, phone, email, insurance_no) VALUES ($1, $2, $3, $4)', '(full_name, phone, email, insurance_no, address) VALUES ($1, $2, $3, $4, $5)'),
      edit(SERVER, '[fullName, phone, email, insuranceNo || null]', '[fullName, phone, email, insuranceNo || null, address || null]'),
      edit(PATIENTS, "        insuranceNo: form.get('insuranceNo'),\n", "        insuranceNo: form.get('insuranceNo'),\n        address: form.get('address'),\n"),
      edit(PATIENTS, '        <button data-testid="patient-submit">', '        <label>Address (optional) <input name="address" data-testid="patient-address" /></label>\n        <button data-testid="patient-submit">'),
    ],
    migrations: [{ name: '001_add_address.sql', sql: 'ALTER TABLE patients ADD COLUMN address text;' }],
    order: usualOrder(1),
  },
  {
    id: 'case-14',
    description: 'Show a notice from the clinic above the appointment list, stored in a new table.',
    new: [
      edit(SERVER, "// ---------- appointments ----------", "app.get('/api/notice', async (_req, res) => {\n  const { rows } = await db.query('SELECT message FROM notices ORDER BY id DESC LIMIT 1');\n  res.json(rows[0] ?? { message: '' });\n});\n\n// ---------- appointments ----------"),
      edit(APPOINTMENTS, "  const [message, setMessage] = useState('');", "  const [message, setMessage] = useState('');\n  const [notice, setNotice] = useState('');"),
      edit(APPOINTMENTS, '      load(),\n', "      load(),\n      get<{ message: string }>('/api/notice').then((n) => setNotice(n.message)),\n"),
      edit(APPOINTMENTS, '      <h1>Appointments</h1>', '      <h1>Appointments</h1>\n      <p data-testid="notice">{notice}</p>'),
    ],
    migrations: [
      { name: '001_create_notices.sql', sql: 'CREATE TABLE notices (id serial PRIMARY KEY, message text NOT NULL);' },
      { name: '002_first_notice.sql', sql: "INSERT INTO notices (message) VALUES ('The clinic is closed on Sunday.');" },
    ],
    order: usualOrder(2),
  },
  {
    id: 'case-15',
    description: 'Reword the headings and buttons. No backend or database change.',
    new: [
      edit(PATIENTS, '<h1>Patients</h1>', '<h1>Our patients</h1>'),
      edit(PATIENTS, 'Add patient</button>', 'Register patient</button>'),
      edit(APPOINTMENTS, '<h1>Appointments</h1>', '<h1>Appointment book</h1>'),
    ],
    migrations: [],
    order: usualOrder(0),
  },
  {
    id: 'case-16',
    description: 'Rewrite the appointment query with subqueries and add the indexes it uses.',
    new: [
      edit(SERVER, 'p.full_name AS "patientName", d.name AS "doctorName"', '(SELECT full_name FROM patients WHERE id = a.patient_id) AS "patientName", d.name AS "doctorName"'),
      edit(SERVER, '       JOIN patients p ON p.id = a.patient_id\n', ''),
    ],
    migrations: [
      { name: '001_index_patient_id.sql', sql: 'CREATE INDEX appointments_patient_id ON appointments (patient_id);' },
      { name: '002_index_doctor_id.sql', sql: 'CREATE INDEX appointments_doctor_id ON appointments (doctor_id);' },
      { name: '003_analyze.sql', sql: 'ANALYZE appointments;' },
    ],
    order: usualOrder(3),
  },
  {
    id: 'case-17',
    description: 'Record where each appointment was booked, with a default, and show it in the list.',
    new: [
      edit(SERVER, 'a.status, a.notes', 'a.status, a.notes, a.channel'),
      edit(APPOINTMENTS, '  notes: string | null;', '  notes: string | null;\n  channel?: string;'),
      edit(APPOINTMENTS, '<td>{a.doctorName}</td>', "<td title={`Booked through: ${a.channel ?? 'unknown'}`}>{a.doctorName}</td>"),
    ],
    migrations: [{ name: '001_add_channel.sql', sql: "ALTER TABLE appointments ADD COLUMN channel text NOT NULL DEFAULT 'web';" }],
    order: usualOrder(1),
  },
  {
    id: 'case-18',
    description: 'Rename the column notes to remarks in small steps: add, copy, keep in sync, drop last.',
    new: [
      edit(SERVER, 'a.status, a.notes', 'a.status, a.remarks AS notes'),
      edit(SERVER, 'starts_on, slot, duration, notes)', 'starts_on, slot, duration, remarks)'),
    ],
    migrations: [
      { name: '001_add_remarks_and_sync.sql', sql: SYNC_TRIGGER },
      { name: '002_drop_notes.sql', sql: 'DROP TRIGGER sync_notes ON appointments;\nDROP FUNCTION sync_notes();\nALTER TABLE appointments DROP COLUMN notes;' },
    ],
    scenarios: [edit('scenarios.yaml', 'expect: { starts_on: 2027-03-14, notes: Skin rash }', 'expect: { starts_on: 2027-03-14, notes|remarks: Skin rash }')],
    order: usualOrder(1, 1),
  },
];

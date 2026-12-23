/** The example from the project brief: phone becomes mobile in the database, the API and the page. */
import { PATIENTS, SCENARIOS, SERVER, edit, usualOrder, type ReleaseCase } from './types.ts';

export const phoneToMobile: ReleaseCase = {
  id: 'phone-to-mobile',
  description: 'Rename phone to mobile everywhere: database column, API field and page.',
  new: [
    edit(SERVER, '"fullName", phone, email', '"fullName", mobile, email'),
    edit(SERVER, 'const { fullName, phone, email, insuranceNo } = req.body;', 'const { fullName, mobile, email, insuranceNo } = req.body;'),
    edit(SERVER, "if (!fullName || !phone || !email) {\n    res.status(400).json({ error: 'fullName, phone and email are required' });", "if (!fullName || !mobile || !email) {\n    res.status(400).json({ error: 'fullName, mobile and email are required' });"),
    edit(SERVER, '(full_name, phone, email, insurance_no) VALUES', '(full_name, mobile, email, insurance_no) VALUES'),
    edit(SERVER, '[fullName, phone, email, insuranceNo || null]', '[fullName, mobile, email, insuranceNo || null]'),
    edit(PATIENTS, '  phone: string;', '  mobile: string;'),
    edit(PATIENTS, "phone: form.get('phone'),", "mobile: form.get('mobile'),"),
    edit(PATIENTS, '<label>Phone <input name="phone"', '<label>Mobile <input name="mobile"'),
    edit(PATIENTS, '<th>Phone</th>', '<th>Mobile</th>'),
    edit(PATIENTS, '{p.phone}', '{p.mobile}'),
  ],
  migrations: [{ name: '001_rename_phone_to_mobile.sql', sql: 'ALTER TABLE patients RENAME COLUMN phone TO mobile;' }],
  scenarios: [edit(SCENARIOS, 'expect: { phone: 98200 33333 }', 'expect: { phone|mobile: 98200 33333 }')],
  order: usualOrder(1),
};

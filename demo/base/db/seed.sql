INSERT INTO doctors (name, specialty, fee) VALUES
  ('Dr Kavita Mehta', 'General medicine', 500),
  ('Dr Arjun Pillai', 'Skin care', 800);

INSERT INTO patients (full_name, phone, email, insurance_no) VALUES
  ('Imran Shaikh', '98200 11111', 'imran@example.com', 'INS-1001'),
  ('Meera Nair',   '98200 22222', 'meera@example.com', 'INS-1002');

INSERT INTO visit_types (code, label) VALUES
  ('checkup', 'Check-up'),
  ('followup', 'Follow-up');

INSERT INTO appointments (patient_id, doctor_id, visit_type, starts_on, slot, duration, notes) VALUES
  (1, 1, 'checkup', '2027-03-10', '09:00', 30, 'Fever for two days');

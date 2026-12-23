CREATE TABLE doctors (
  id        serial PRIMARY KEY,
  name      text NOT NULL,
  specialty text NOT NULL,
  fee       integer NOT NULL            -- consultation fee in rupees
);

CREATE TABLE patients (
  id           serial PRIMARY KEY,
  full_name    text NOT NULL,
  phone        text NOT NULL,
  email        text NOT NULL UNIQUE,
  insurance_no text
);

CREATE TABLE visit_types (
  code  text PRIMARY KEY,
  label text NOT NULL
);

CREATE TABLE appointments (
  id         serial PRIMARY KEY,
  patient_id integer NOT NULL REFERENCES patients (id),
  doctor_id  integer NOT NULL REFERENCES doctors (id),
  visit_type text NOT NULL REFERENCES visit_types (code),
  starts_on  date NOT NULL,
  slot       text NOT NULL,
  duration   integer NOT NULL,          -- minutes
  status     text NOT NULL DEFAULT 'booked',
  notes      text
);

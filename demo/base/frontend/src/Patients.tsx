import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { get, send } from './api.ts';

interface Patient {
  id: number;
  fullName: string;
  phone: string;
  email: string;
  insuranceNo: string | null;
}

export function Patients() {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [message, setMessage] = useState('');

  const load = () => get<Patient[]>('/api/patients').then(setPatients);
  useEffect(() => {
    load().catch((e: Error) => setMessage(`Could not load patients: ${e.message}`));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await send('POST', '/api/patients', {
        fullName: form.get('fullName'),
        phone: form.get('phone'),
        email: form.get('email'),
        insuranceNo: form.get('insuranceNo'),
      });
      setMessage('Patient saved');
      await load();
    } catch (e) {
      setMessage(`Could not save: ${(e as Error).message}`);
    }
  }

  return (
    <>
      <h1>Patients</h1>
      <form onSubmit={submit}>
        <label>Full name <input name="fullName" data-testid="patient-name" /></label>
        <label>Phone <input name="phone" data-testid="patient-phone" /></label>
        <label>Email <input name="email" data-testid="patient-email" /></label>
        <label>Insurance number <input name="insuranceNo" data-testid="patient-insurance" /></label>
        <button data-testid="patient-submit">Add patient</button>
      </form>
      <p className="message" role="status" data-testid="patient-message">{message}</p>
      <table>
        <thead>
          <tr><th>Name</th><th>Phone</th><th>Email</th><th>Insurance</th></tr>
        </thead>
        <tbody>
          {patients.map((p) => (
            <tr key={p.id}>
              <td data-testid="patient-name-cell">{p.fullName}</td>
              <td data-testid="patient-phone-cell">{p.phone}</td>
              <td>{p.email}</td>
              <td data-testid="patient-insurance-cell">{p.insuranceNo}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

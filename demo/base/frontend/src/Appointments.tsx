import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { get, send } from './api.ts';
import { showDate, showStatus, showTotal, toApiDate } from './format.ts';

interface Appointment {
  id: number;
  patientName: string;
  doctorName: string;
  fee: number;
  visitType: string;
  startsOn: string;
  slot: string;
  duration: number;
  status: string;
  notes: string | null;
}
interface Option {
  value: string | number;
  label: string;
}

export function Appointments() {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [patients, setPatients] = useState<Option[]>([]);
  const [doctors, setDoctors] = useState<Option[]>([]);
  const [visitTypes, setVisitTypes] = useState<Option[]>([]);
  const [message, setMessage] = useState('');

  const load = () => get<Appointment[]>('/api/appointments').then(setAppointments);
  useEffect(() => {
    Promise.all([
      load(),
      get<{ id: number; fullName: string }[]>('/api/patients').then((all) =>
        setPatients(all.map((p) => ({ value: p.id, label: p.fullName })))),
      get<{ id: number; name: string }[]>('/api/doctors').then((all) =>
        setDoctors(all.map((d) => ({ value: d.id, label: d.name })))),
      get<{ code: string; label: string }[]>('/api/visit-types').then((all) =>
        setVisitTypes(all.map((v) => ({ value: v.code, label: v.label })))),
    ]).catch((e: Error) => setMessage(`Could not load appointments: ${e.message}`));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await send('POST', '/api/appointments', {
        patientId: Number(form.get('patientId')),
        doctorId: Number(form.get('doctorId')),
        visitType: form.get('visitType'),
        startsOn: toApiDate(String(form.get('startsOn'))),
        slot: form.get('slot'),
        duration: Number(form.get('duration')),
        notes: form.get('notes'),
      });
      setMessage('Appointment booked');
      await load();
    } catch (e) {
      setMessage(`Could not book: ${(e as Error).message}`);
    }
  }

  async function cancel(id: number) {
    try {
      await send('POST', `/api/appointments/${id}/cancel`);
      setMessage('Appointment cancelled');
      await load();
    } catch (e) {
      setMessage(`Could not cancel: ${(e as Error).message}`);
    }
  }

  return (
    <>
      <h1>Appointments</h1>
      <form onSubmit={submit}>
        <Choice label="Patient" name="patientId" testId="appointment-patient" options={patients} />
        <Choice label="Doctor" name="doctorId" testId="appointment-doctor" options={doctors} />
        <Choice label="Visit type" name="visitType" testId="appointment-visit-type" options={visitTypes} />
        <label>Date <input type="date" name="startsOn" data-testid="appointment-date" /></label>
        <Choice label="Time" name="slot" testId="appointment-slot"
          options={['09:00', '10:30', '14:00'].map((t) => ({ value: t, label: t }))} />
        <Choice label="Length" name="duration" testId="appointment-duration"
          options={[30, 60].map((m) => ({ value: m, label: `${m} min` }))} />
        <label>Notes <input name="notes" data-testid="appointment-notes" /></label>
        <button data-testid="appointment-submit">Book</button>
      </form>
      <p className="message" role="status" data-testid="appointment-message">{message}</p>
      <table>
        <thead>
          <tr>
            <th>Patient</th><th>Doctor</th><th>Visit</th><th>Date</th><th>Time</th>
            <th>Length</th><th>Total</th><th>Notes</th><th>Status</th><th></th>
          </tr>
        </thead>
        <tbody>
          {appointments.map((a) => (
            <tr key={a.id}>
              <td data-testid="appointment-patient-cell">{a.patientName}</td>
              <td>{a.doctorName}</td>
              <td data-testid="appointment-visit-cell">{a.visitType}</td>
              <td data-testid="appointment-date-cell">{showDate(a.startsOn)}</td>
              <td data-testid="appointment-slot-cell">{a.slot}</td>
              <td data-testid="appointment-duration-cell">{a.duration} min</td>
              <td data-testid="appointment-total-cell">{showTotal(a.fee)}</td>
              <td data-testid="appointment-notes-cell">{a.notes}</td>
              <td data-testid="appointment-status-cell">{showStatus(a.status)}</td>
              <td><button type="button" data-testid="appointment-cancel" onClick={() => cancel(a.id)}>Cancel</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Choice(props: { label: string; name: string; testId: string; options: Option[] }) {
  return (
    <label>
      {props.label}
      <select name={props.name} data-testid={props.testId}>
        {props.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

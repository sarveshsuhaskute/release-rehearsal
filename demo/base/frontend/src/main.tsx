import { createRoot } from 'react-dom/client';
import { Appointments } from './Appointments.tsx';
import { Patients } from './Patients.tsx';
import './style.css';

const page = location.pathname.startsWith('/appointments') ? <Appointments /> : <Patients />;

createRoot(document.getElementById('root')!).render(
  <>
    <header>
      <strong>Lakeside Clinic</strong>
      <nav>
        <a href="/patients">Patients</a>
        <a href="/appointments">Appointments</a>
      </nav>
    </header>
    <main>{page}</main>
  </>,
);

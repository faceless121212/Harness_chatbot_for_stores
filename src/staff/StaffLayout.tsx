import { useEffect, useState, type FormEvent } from 'react';
import { NavLink, Outlet, Link } from 'react-router-dom';
import { api, ApiRequestError } from '../api.ts';
import ClockBanner from '../ClockBanner.tsx';
import './staff.css';

type Staff = { id: number; email: string; name: string };

export const STAFF_SECTIONS = [
  { path: 'tickets', label: 'Tickets', ready: true },
  { path: 'orders', label: 'Orders', ready: true },
  { path: 'stock', label: 'Stock', ready: true },
  { path: 'returns', label: 'Returns', ready: true },
  { path: 'promo-codes', label: 'Promo codes', ready: true },
  { path: 'dev', label: 'Dev tools', ready: true },
  { path: 'settings', label: 'Settings', ready: true },
];

export default function StaffLayout() {
  const [staff, setStaff] = useState<Staff | null | undefined>(undefined);

  useEffect(() => {
    api<{ staff: Staff | null }>('/staff/me').then((r) => setStaff(r.staff), () => setStaff(null));
  }, []);

  if (staff === undefined) return <div className="staff-loading">Loading…</div>;
  if (staff === null) return <StaffLogin onLogin={setStaff} />;

  const logout = async () => {
    await api('/staff/logout', { method: 'POST' });
    setStaff(null);
  };

  return (
    <>
    <ClockBanner />
    <div className="staff">
      <aside className="staff-sidebar">
        <Link to="/staff" className="wordmark small">Lacehouse <span>Staff</span></Link>
        <nav>
          {STAFF_SECTIONS.map((s) => (
            <NavLink key={s.path} to={`/staff/${s.path}`} className={({ isActive }) => (isActive ? 'active' : '')}>
              {s.label}
              {!s.ready && <span className="soon">soon</span>}
            </NavLink>
          ))}
        </nav>
        <div className="staff-user">
          <div>{staff.name}</div>
          <div className="muted">{staff.email}</div>
          <button className="link" onClick={logout}>Sign out</button>
        </div>
      </aside>
      <main className="staff-main">
        <Outlet />
      </main>
    </div>
    </>
  );
}

function StaffLogin({ onLogin }: { onLogin: (s: Staff) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ staff: Staff }>('/staff/login', { method: 'POST', body: { email, password } });
      onLogin(r.staff);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="staff-login">
      <form className="card" onSubmit={submit}>
        <div className="wordmark small">Lacehouse <span>Staff</span></div>
        <h1>Sign in</h1>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}

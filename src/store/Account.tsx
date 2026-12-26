import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.ts';
import { useSession } from './session.tsx';
import {
  errorMessage, fmtDate, fmtDateTime, money, ORDER_STATUS_LABEL, TICKET_STATUS_LABEL, TICKET_TYPE_LABEL,
  type Order, type Ticket,
  AUTHOR_LABEL,
} from './lib.ts';
import { Badge, ErrorNote, Loading } from './ui.tsx';

export default function Account() {
  const { customer, loading } = useSession();
  if (loading) return <Loading />;
  if (!customer) {
    return (
      <div className="account-page">
        <div className="account-intro">
          <p className="eyebrow">Account</p>
          <h1>Sign in or create an account</h1>
          <p className="muted">See your orders, cancel before shipping, start returns and follow your support tickets.</p>
        </div>
        <AuthForms />
        <p className="muted small center guest-hint">
          Ordered as a guest? Use <Link to="/order-lookup">Order lookup</Link> with your order number and email.
        </p>
      </div>
    );
  }
  return <AccountHome />;
}

/** Sign-in and registration forms. There is no password recovery (SPEC §3). */
export function AuthForms({ compact }: { compact?: boolean }) {
  const { login, register } = useSession();
  const [mode, setMode] = useState<'signin' | 'register'>('signin');

  const signIn = <AuthForm key="signin" kind="signin" onSubmit={(v) => login(v.email, v.password)} />;
  const signUp = <AuthForm key="register" kind="register" onSubmit={(v) => register(v.email, v.password, v.name)} />;

  if (compact) {
    return (
      <div className="auth-compact">
        {mode === 'signin' ? signIn : signUp}
        <p className="small muted">
          {mode === 'signin'
            ? <>New to Lacehouse? <button type="button" className="link" onClick={() => setMode('register')}>Create an account</button></>
            : <>Already have an account? <button type="button" className="link" onClick={() => setMode('signin')}>Sign in</button></>}
        </p>
      </div>
    );
  }
  return (
    <div className="auth-grid">
      <section className="card"><h2>Sign in</h2>{signIn}</section>
      <section className="card"><h2>Create an account</h2>{signUp}</section>
    </div>
  );
}

function AuthForm({ kind, onSubmit }: {
  kind: 'signin' | 'register';
  onSubmit: (v: { email: string; password: string; name: string }) => Promise<unknown>;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await onSubmit({ email, password, name });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      {kind === 'register' && (
        <label>Name<input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
      )}
      <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></label>
      <label>
        Password
        <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
          autoComplete={kind === 'register' ? 'new-password' : 'current-password'} />
        {kind === 'register' && <span className="muted small">At least 8 characters.</span>}
      </label>
      <ErrorNote message={error} />
      <div>
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? 'Please wait…' : kind === 'register' ? 'Create account' : 'Sign in'}
        </button>
      </div>
    </form>
  );
}

function AccountHome() {
  const { customer, logout } = useSession();
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api<{ orders: Order[] }>('/account/orders').then((r) => live && setOrders(r.orders)).catch((e) => live && setError(errorMessage(e)));
    api<{ tickets: Ticket[] }>('/account/tickets').then((r) => live && setTickets(r.tickets)).catch((e) => live && setError(errorMessage(e)));
    return () => { live = false; };
  }, []);

  async function signOut() {
    try { await logout(); navigate('/account'); } catch (e) { setError(errorMessage(e)); }
  }

  return (
    <div className="account-page signed-in">
      <div className="account-head">
        <div>
          <p className="eyebrow">Account</p>
          <h1>Hi, {customer!.name.split(' ')[0]}</h1>
          <p className="muted">{customer!.name} · {customer!.email}</p>
        </div>
        <button type="button" className="btn" onClick={signOut}>Sign out</button>
      </div>
      <ErrorNote message={error} />

      <section className="account-section">
        <h2 className="section-title">Orders</h2>
        {!orders ? <Loading /> : orders.length === 0 ? (
          <div className="empty card"><p>No orders yet.</p><Link to="/catalog" className="btn primary">Shop the catalog</Link></div>
        ) : (
          <div className="order-list">
            {orders.map((o) => (
              <Link key={o.id} to={`/account/orders/${o.number}`} className="order-row">
                <span className="order-thumbs">
                  {o.items.slice(0, 3).map((i) => i.image && <img key={i.id} src={i.image} alt="" />)}
                </span>
                <span className="order-row-main">
                  <strong>{o.number}</strong>
                  <span className="muted small">{fmtDate(o.placed_at)} · {o.items.length} {o.items.length === 1 ? 'item' : 'items'}</span>
                </span>
                <Badge status={o.display_status}>{ORDER_STATUS_LABEL[o.display_status] ?? o.display_status}</Badge>
                <strong className="order-row-total">{money(o.total_cents)}</strong>
                <span className="chev" aria-hidden>›</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="account-section">
        <h2 className="section-title">Support tickets</h2>
        {!tickets ? <Loading /> : tickets.length === 0 ? (
          <p className="muted">No tickets. Questions? Use the chat button in the corner.</p>
        ) : (
          <div className="ticket-list">
            {tickets.map((t) => <TicketItem key={t.id} t={t} />)}
          </div>
        )}
      </section>
    </div>
  );
}

function TicketItem({ t }: { t: Ticket }) {
  const last = t.messages[t.messages.length - 1];
  return (
    <details className="ticket card">
      <summary>
        <span className="ticket-main">
          <strong>{t.number}</strong>
          <span className="muted small">{TICKET_TYPE_LABEL[t.type] ?? t.type}{t.order_number ? ` · ${t.order_number}` : ''} · {fmtDate(t.created_at)}</span>
          {last && <span className="ticket-preview small">{last.author === 'customer' ? 'You: ' : 'Lacehouse: '}{last.body || '(photo)'}</span>}
        </span>
        <Badge status={t.status}>{TICKET_STATUS_LABEL[t.status] ?? t.status}</Badge>
      </summary>
      <div className="thread">
        {t.messages.map((m) => (
          <div key={m.id} className={`bubble ${m.author}`}>
            {m.body && <p>{m.body}</p>}
            {m.attachments.length > 0 && (
              <div className="bubble-photos">
                {m.attachments.map((a) => <a key={a} href={a} target="_blank" rel="noreferrer"><img src={a} alt="Attached photo" /></a>)}
              </div>
            )}
            <span className="bubble-meta">{AUTHOR_LABEL[m.author] ?? m.author} · {fmtDateTime(m.created_at)}</span>
          </div>
        ))}
      </div>
    </details>
  );
}

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api.ts';
import { errorMessage, type Order } from './lib.ts';
import { ErrorNote } from './ui.tsx';
import OrderView from './OrderView.tsx';

export default function OrderLookup() {
  const [params] = useSearchParams();
  const [number, setNumber] = useState(params.get('number') ?? '');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [found, setFound] = useState<{ order: Order; email: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoKey = useRef<string | null>(null);

  const lookup = useCallback(async (num: string, mail: string) => {
    setBusy(true); setError(null);
    try {
      const r = await api<{ order: Order }>('/guest/lookup', { method: 'POST', body: { number: num.trim(), email: mail.trim() } });
      setFound({ order: r.order, email: mail.trim() });
    } catch (e) {
      setFound(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);

  // Test-scenario links land here with ?number=...&email=...: prefill and submit automatically.
  useEffect(() => {
    const n = params.get('number') ?? '';
    const m = params.get('email') ?? '';
    if (n) setNumber(n);
    if (m) setEmail(m);
    const key = `${n}|${m}`;
    if (n && m && autoKey.current !== key) {
      autoKey.current = key;
      void lookup(n, m);
    }
  }, [params, lookup]);

  const reload = useCallback(async () => {
    if (!found) return;
    const r = await api<{ order: Order }>('/guest/lookup', { method: 'POST', body: { number: found.order.number, email: found.email } });
    setFound({ order: r.order, email: found.email });
  }, [found]);

  function submit(e: FormEvent) {
    e.preventDefault();
    void lookup(number, email);
  }

  if (found) {
    return (
      <div className="order-page">
        <button type="button" className="back-link link" onClick={() => setFound(null)}>← Look up another order</button>
        <OrderView order={found.order} guestEmail={found.email} reload={reload} />
      </div>
    );
  }

  return (
    <div className="lookup-page">
      <div className="lookup-card card">
        <p className="eyebrow">Guest orders</p>
        <h1>Order lookup</h1>
        <p className="muted">Enter the order number and the email you used at checkout to view your order, start a return or report a problem.</p>
        <form className="stack" onSubmit={submit}>
          <label>Order number<input required value={number} onChange={(e) => setNumber(e.target.value)} placeholder="LH-100001" autoCapitalize="characters" /></label>
          <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" /></label>
          <ErrorNote message={error} />
          <button type="submit" className="btn primary lg" disabled={busy}>{busy ? 'Looking up…' : 'Find my order'}</button>
        </form>
        <p className="muted small">Have an account? Your orders are in <Link to="/account">Account</Link>.</p>
      </div>
    </div>
  );
}

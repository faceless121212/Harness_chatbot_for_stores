// Returns (SPEC §5.5, §5.6, §6, §8): Requested → Received → Checked → Refunded.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';
import { dateTime, errorMessage, eur, METHOD_LABEL, type ReturnView } from './format.ts';
import { Empty, FlashMessage, ReturnStatus, useAction } from './ui.tsx';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'requested', label: 'Requested' },
  { value: 'received', label: 'Received' },
  { value: 'checked', label: 'Checked' },
  { value: 'refunded', label: 'Refunded' },
];
const FILTER_KEY = 'lacehouse.staff.returnFilter';

type RefundResult = { return: ReturnView; refundCents: number; note: string | null };

export default function Returns() {
  const [filter, setFilterState] = useState(() => sessionStorage.getItem(FILTER_KEY) ?? '');
  const [returns, setReturns] = useState<ReturnView[] | null>(null);
  const [error, setError] = useState('');
  const { busy, flash, setFlash, run } = useAction();

  const setFilter = (v: string) => { sessionStorage.setItem(FILTER_KEY, v); setFilterState(v); };

  const load = useCallback(() => {
    return api<{ returns: ReturnView[] }>(`/staff/returns${filter ? `?status=${filter}` : ''}`).then(
      (r) => { setReturns(r.returns); setError(''); },
      (err) => setError(errorMessage(err, 'Could not load returns.')),
    );
  }, [filter]);
  useEffect(() => { load(); }, [load]);

  const act = async (r: ReturnView, step: 'received' | 'check' | 'refund') => {
    const key = `${r.id}-${step}`;
    if (step === 'refund') {
      await run(key, () => api<RefundResult>(`/staff/returns/${r.id}/refund`, { method: 'POST' }), (res) => ({
        text: `${r.number}: refund of ${eur(res.refundCents)} created.`,
        detail: res.note,
      }));
    } else {
      await run(key, () => api<{ return: ReturnView }>(`/staff/returns/${r.id}/${step}`, { method: 'POST' }),
        () => `${r.number}: ${step === 'received' ? 'marked received at the warehouse' : 'warehouse check recorded as passed'}.`);
    }
    await load();
  };

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Returns</h1>
        <div className="segmented" role="tablist" aria-label="Return status">
          {FILTERS.map((f) => (
            <button key={f.value} role="tab" aria-selected={filter === f.value} className={filter === f.value ? 'on' : ''} onClick={() => setFilter(f.value)}>{f.label}</button>
          ))}
        </div>
        <button className="btn ghost sm" onClick={() => load()}>Refresh</button>
      </div>
      <p className="muted small">
        Steps in order: mark received → record the warehouse check → refund. Refunds go to the original payment method
        (PayPal at once, card within 3 business days). The store courier fee (€3) is deducted from the refund.
      </p>
      <p className="muted small q-note">A failed warehouse check outcome is not defined yet (SPEC Q12). Only a passed check can be recorded.</p>

      <FlashMessage flash={flash} onClose={() => setFlash(null)} />
      {error && <p className="error">{error}</p>}
      {returns && returns.length === 0 && <Empty>No returns{filter ? ` with status ${filter}` : ''}.</Empty>}
      {returns && returns.length > 0 && (
        <table className="table dense">
          <thead>
            <tr><th>Return</th><th>Order</th><th>Items</th><th>Method</th><th className="num">Courier fee</th><th className="num">Expected refund</th><th>Status</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {returns.map((r) => {
              const next = r.status === 'requested' ? 'received' : r.status === 'received' ? 'check' : r.status === 'checked' ? 'refund' : null;
              const steps: { step: 'received' | 'check' | 'refund'; label: string; doneAt: string | null }[] = [
                { step: 'received', label: 'Mark received', doneAt: r.received_at },
                { step: 'check', label: 'Record check (passed)', doneAt: r.checked_at },
                { step: 'refund', label: 'Refund', doneAt: r.refunded_at },
              ];
              return (
                <tr key={r.id}>
                  <td>
                    <div className="mono strong">{r.number}</div>
                    <div className="muted small">{dateTime(r.created_at)} · by {r.created_by}</div>
                  </td>
                  <td><Link to={`/staff/orders/${r.order_id}`} className="mono">{r.order_number}</Link></td>
                  <td>
                    {r.items.map((it) => (
                      <div key={it.itemId}>{it.brand} {it.name} · EU {it.size} <span className="muted">({eur(it.refundCents)})</span></div>
                    ))}
                  </td>
                  <td>{METHOD_LABEL[r.method] ?? r.method}</td>
                  <td className="num">{r.courier_fee_cents ? `−${eur(r.courier_fee_cents)}` : <span className="muted">free</span>}</td>
                  <td className="num strong">{eur(r.expectedRefundCents)}</td>
                  <td><ReturnStatus status={r.status} /></td>
                  <td>
                    <div className="steps">
                      {steps.map((s) => s.doneAt ? (
                        <div key={s.step} className="step done" title={dateTime(s.doneAt)}>✓ {s.label.replace('Mark ', '').replace('Record ', '')} <span className="muted small">{dateTime(s.doneAt)}</span></div>
                      ) : (
                        <button key={s.step} className={`btn sm ${next === s.step ? 'primary' : ''}`} disabled={busy !== null}
                          onClick={() => act(r, s.step)}>
                          {busy === `${r.id}-${s.step}` ? 'Saving…' : s.label}
                        </button>
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

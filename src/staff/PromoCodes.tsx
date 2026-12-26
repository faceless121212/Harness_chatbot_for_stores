// Promo codes (SPEC §5.2, §8): list with conditions and usage; create and edit.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../api.ts';
import { dateTime, errorMessage, eur, isoToPragueLocal, pragueLocalToIso } from './format.ts';
import { Empty, FlashMessage, useAction } from './ui.tsx';

type PromoRow = {
  id: number; code: string; type: 'percent' | 'fixed' | 'free_shipping'; value: number; min_subtotal_cents: number | null;
  valid_from: string | null; valid_to: string | null; total_limit: number | null; per_customer_limit: number | null;
  first_order_only: number; excludes_sale: number; personal_customer_id: number | null; active: number; created_at: string;
  scenario_run_id: number | null; personal_email: string | null; uses: number;
};

type FormState = {
  code: string; type: 'percent' | 'fixed' | 'free_shipping'; value: string; minSubtotal: string; validFrom: string; validTo: string;
  totalLimit: string; perCustomerLimit: string; firstOrderOnly: boolean; excludesSale: boolean; personalEmail: string; active: boolean;
};

const EMPTY: FormState = {
  code: '', type: 'percent', value: '', minSubtotal: '', validFrom: '', validTo: '', totalLimit: '', perCustomerLimit: '',
  firstOrderOnly: false, excludesSale: false, personalEmail: '', active: true,
};

function toForm(p: PromoRow): FormState {
  return {
    code: p.code, type: p.type,
    value: p.type === 'percent' ? String(p.value) : p.type === 'fixed' ? (p.value / 100).toFixed(2) : '',
    minSubtotal: p.min_subtotal_cents != null ? (p.min_subtotal_cents / 100).toFixed(2) : '',
    validFrom: isoToPragueLocal(p.valid_from), validTo: isoToPragueLocal(p.valid_to),
    totalLimit: p.total_limit != null ? String(p.total_limit) : '', perCustomerLimit: p.per_customer_limit != null ? String(p.per_customer_limit) : '',
    firstOrderOnly: !!p.first_order_only, excludesSale: !!p.excludes_sale, personalEmail: p.personal_email ?? '', active: !!p.active,
  };
}

/** Body for POST/PUT /api/staff/promo-codes — matches savePromo() in server/routes/staff.ts. */
function toBody(f: FormState) {
  return {
    code: f.code.trim(),
    type: f.type,
    value: f.type === 'free_shipping' ? 0 : f.value.replace(',', '.'),       // percent: whole %, fixed: EUR
    minSubtotal: f.minSubtotal.trim() ? f.minSubtotal.replace(',', '.') : '', // EUR
    validFrom: f.validFrom ? pragueLocalToIso(f.validFrom) : '',              // Prague wall time → ISO instant
    validTo: f.validTo ? pragueLocalToIso(f.validTo) : '',
    totalLimit: f.totalLimit.trim(),
    perCustomerLimit: f.perCustomerLimit.trim(),
    firstOrderOnly: f.firstOrderOnly,
    excludesSale: f.excludesSale,
    personalEmail: f.personalEmail.trim(),
    active: f.active,
  };
}

function valueLabel(p: { type: string; value: number }) {
  if (p.type === 'percent') return `${p.value}% off`;
  if (p.type === 'fixed') return `${eur(p.value)} off`;
  return 'Free shipping';
}

function conditions(p: PromoRow): string[] {
  const c: string[] = [];
  if (p.min_subtotal_cents != null) c.push(`Min. subtotal ${eur(p.min_subtotal_cents)}`);
  if (p.valid_from || p.valid_to) c.push(`Valid ${p.valid_from ? dateTime(p.valid_from) : '…'} – ${p.valid_to ? dateTime(p.valid_to) : '…'}`);
  if (p.total_limit != null) c.push(`Total limit ${p.total_limit}`);
  if (p.per_customer_limit != null) c.push(`${p.per_customer_limit} per customer`);
  if (p.first_order_only) c.push('First order only');
  if (p.excludes_sale) c.push('Excludes sale items');
  if (p.personal_email) c.push(`Personal: ${p.personal_email}`);
  return c;
}

export default function PromoCodes() {
  const [codes, setCodes] = useState<PromoRow[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [filter, setFilter] = useState('');
  const [hideScenario, setHideScenario] = useState(false);
  const { flash, setFlash } = useAction();

  const load = useCallback(() => {
    api<{ promoCodes: PromoRow[] }>('/staff/promo-codes').then(
      (r) => { setCodes(r.promoCodes); setError(''); },
      (err) => setError(errorMessage(err, 'Could not load promo codes.')),
    );
  }, []);
  useEffect(load, [load]);

  const shown = useMemo(() => (codes ?? []).filter((p) =>
    (!filter.trim() || p.code.toLowerCase().includes(filter.trim().toLowerCase())) && (!hideScenario || p.scenario_run_id == null)), [codes, filter, hideScenario]);

  const editingRow = typeof editing === 'number' ? codes?.find((c) => c.id === editing) : undefined;

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Promo codes</h1>
        <input className="search" type="search" placeholder="Filter codes" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter codes" />
        <label className="check-label"><input type="checkbox" checked={hideScenario} onChange={(e) => setHideScenario(e.target.checked)} /> Hide scenario codes</label>
        <button className="btn primary push" onClick={() => { setFlash(null); setEditing('new'); }}>New code</button>
      </div>
      <p className="muted small">One code per order. Times are Prague time. Uses count orders that used the code (a full cancellation gives the use back).</p>
      <FlashMessage flash={flash} onClose={() => setFlash(null)} />
      {error && <p className="error">{error}</p>}

      {editing === 'new' && (
        <PromoForm initial={EMPTY} onCancel={() => setEditing(null)}
          onSaved={(code) => { setEditing(null); setFlash({ kind: 'ok', text: `${code} created.` }); load(); }} />
      )}

      {codes && shown.length === 0 && <Empty>{codes.length ? 'No codes match.' : 'No promo codes yet.'}</Empty>}
      {shown.length > 0 && (
        <table className="table dense">
          <thead>
            <tr><th>Code</th><th>Discount</th><th>Conditions</th><th className="num">Uses</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              editing === p.id && editingRow ? (
                <tr key={p.id} className="editing-row">
                  <td colSpan={6}>
                    <PromoForm id={p.id} initial={toForm(editingRow)} onCancel={() => setEditing(null)}
                      onSaved={(code) => { setEditing(null); setFlash({ kind: 'ok', text: `${code} saved.` }); load(); }} />
                  </td>
                </tr>
              ) : (
                <tr key={p.id} className={p.active ? '' : 'dim'}>
                  <td>
                    <code className="strong">{p.code}</code>
                    {p.scenario_run_id != null && <div className="muted small">scenario run #{p.scenario_run_id}</div>}
                  </td>
                  <td className="nowrap">{valueLabel(p)}</td>
                  <td>
                    {conditions(p).length === 0 ? <span className="muted">None</span> : (
                      <div className="chips">{conditions(p).map((c) => <span key={c} className="chip">{c}</span>)}</div>
                    )}
                  </td>
                  <td className="num">{p.uses}{p.total_limit != null && <span className="muted"> / {p.total_limit}</span>}</td>
                  <td>{p.active ? <span className="badge tone-ok">Active</span> : <span className="badge tone-muted">Inactive</span>}</td>
                  <td className="actions"><button className="btn sm" onClick={() => { setFlash(null); setEditing(p.id); }}>Edit</button></td>
                </tr>
              )
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function PromoForm({ id, initial, onSaved, onCancel }: { id?: number; initial: FormState; onSaved: (code: string) => void; onCancel: () => void }) {
  const [f, setF] = useState<FormState>(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ promoCode: PromoRow }>(id ? `/staff/promo-codes/${id}` : '/staff/promo-codes', { method: id ? 'PUT' : 'POST', body: toBody(f) });
      onSaved(r.promoCode.code);
    } catch (err) {
      setError(errorMessage(err, 'Could not save the code.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card promo-form" onSubmit={submit}>
      <h3>{id ? `Edit ${initial.code}` : 'New promo code'}</h3>
      <div className="form-grid">
        <label>Code<input value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="e.g. WINTER10" required autoFocus /></label>
        <label>Type
          <select value={f.type} onChange={(e) => set('type', e.target.value as FormState['type'])}>
            <option value="percent">Percent off</option>
            <option value="fixed">Fixed amount off</option>
            <option value="free_shipping">Free shipping</option>
          </select>
        </label>
        {f.type !== 'free_shipping' ? (
          <label>{f.type === 'percent' ? 'Percent (whole %)' : 'Amount (EUR)'}
            <div className="affix">
              {f.type === 'fixed' && <span>€</span>}
              <input type="number" step={f.type === 'percent' ? 1 : 0.01} value={f.value} onChange={(e) => set('value', e.target.value)} required />
              {f.type === 'percent' && <span>%</span>}
            </div>
          </label>
        ) : <div className="muted small form-hint">Delivery becomes free; no amount needed.</div>}
        <label>Minimum subtotal (EUR)
          <div className="affix"><span>€</span><input type="number" step={0.01} min={0} value={f.minSubtotal} onChange={(e) => set('minSubtotal', e.target.value)} placeholder="none" /></div>
        </label>
        <label>Valid from (Prague)<input type="datetime-local" value={f.validFrom} onChange={(e) => set('validFrom', e.target.value)} /></label>
        <label>Valid to (Prague)<input type="datetime-local" value={f.validTo} onChange={(e) => set('validTo', e.target.value)} /></label>
        <label>Total use limit<input type="number" min={1} step={1} value={f.totalLimit} onChange={(e) => set('totalLimit', e.target.value)} placeholder="unlimited" /></label>
        <label>Per-customer limit<input type="number" min={1} step={1} value={f.perCustomerLimit} onChange={(e) => set('perCustomerLimit', e.target.value)} placeholder="unlimited" /></label>
        <label className="span-2">Personal code for (customer email)
          <input type="email" value={f.personalEmail} onChange={(e) => set('personalEmail', e.target.value)} placeholder="anyone" />
        </label>
      </div>
      <div className="row wrap checks">
        <label className="check-label"><input type="checkbox" checked={f.firstOrderOnly} onChange={(e) => set('firstOrderOnly', e.target.checked)} /> First order only</label>
        <label className="check-label"><input type="checkbox" checked={f.excludesSale} onChange={(e) => set('excludesSale', e.target.checked)} /> Excludes sale items</label>
        <label className="check-label"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> Active</label>
      </div>
      <p className="muted small">A personal code must belong to an existing customer account; guest orders with the same email can use it (D5).</p>
      {error && <p className="error" role="alert">Refused: {error}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : id ? 'Save changes' : 'Create code'}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

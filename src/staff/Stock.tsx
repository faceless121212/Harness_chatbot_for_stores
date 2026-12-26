// Stock (SPEC §8, D17): stock per model and size, editable; Notify-me requests below.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.ts';
import { dateTime, errorMessage } from './format.ts';
import { Empty } from './ui.tsx';

type Product = { id: number; slug: string; name: string; colour: string; brand: string; image: string | null; sizes: { size: number; stock: number }[] };
type NotifyRequest = { id: number; size: number; email: string; created_at: string; restocked_at: string | null; name: string; brand: string };

const SIZES = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46];

export default function Stock() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [notify, setNotify] = useState<NotifyRequest[]>([]);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [onlyZero, setOnlyZero] = useState(false);
  const [cellError, setCellError] = useState<{ key: string; text: string } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ products: Product[]; notifyRequests: NotifyRequest[] }>('/staff/stock').then(
      (r) => { setProducts(r.products); setNotify(r.notifyRequests); setError(''); },
      (err) => setError(errorMessage(err, 'Could not load stock.')),
    );
  }, []);
  useEffect(load, [load]);

  const save = async (p: Product, size: number, value: string) => {
    const key = `${p.id}-${size}`;
    const current = p.sizes.find((s) => s.size === size)?.stock;
    if (value.trim() === '' || Number(value) === current) return;
    setCellError(null);
    try {
      const r = await api<{ productId: number; size: number; stock: number }>(`/staff/stock/${p.id}/${size}`, { method: 'PUT', body: { stock: Number(value) } });
      setProducts((ps) => ps?.map((x) => x.id !== p.id ? x : { ...x, sizes: x.sizes.map((s) => s.size === size ? { ...s, stock: r.stock } : s) }) ?? null);
      setSaved(key);
      setTimeout(() => setSaved((k) => (k === key ? null : k)), 1500);
      if (current === 0 && r.stock > 0) load(); // Notify-me requests get marked restocked
    } catch (err) {
      setCellError({ key, text: `${p.brand} ${p.name} EU ${size}: ${errorMessage(err)}` });
    }
  };

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (products ?? []).filter((p) =>
      (!f || `${p.brand} ${p.name} ${p.colour} ${p.slug}`.toLowerCase().includes(f)) &&
      (!onlyZero || p.sizes.some((s) => s.stock === 0)));
  }, [products, filter, onlyZero]);

  const zeroCount = (products ?? []).reduce((a, p) => a + p.sizes.filter((s) => s.stock === 0).length, 0);
  const totalPairs = (products ?? []).reduce((a, p) => a + p.sizes.reduce((b, s) => b + s.stock, 0), 0);

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Stock</h1>
        <input className="search" type="search" placeholder="Filter by brand or model" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter products" />
        <label className="check-label"><input type="checkbox" checked={onlyZero} onChange={(e) => setOnlyZero(e.target.checked)} /> Only models with sold-out sizes</label>
        <button className="btn ghost sm" onClick={load}>Refresh</button>
      </div>
      <p className="muted small">
        {products ? <>{products.length} models · {totalPairs} pairs in stock · <span className="zero-swatch" /> {zeroCount} sold-out sizes. </> : null}
        Edit a number and press Enter or leave the field to save. Raising a size from 0 marks its Notify-me requests as restocked.
      </p>
      {error && <p className="error">{error}</p>}
      {cellError && <p className="error" role="alert">Refused: {cellError.text}</p>}

      {products && (
        <div className="table-scroll">
          <table className="table dense stock-table">
            <thead>
              <tr>
                <th>Model</th>
                {SIZES.map((s) => <th key={s} className="num">{s}</th>)}
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id}>
                  <td>
                    <div className="item-cell">
                      {p.image && <img src={p.image} alt="" className="thumb" />}
                      <div>
                        <div><strong>{p.brand}</strong> {p.name}</div>
                        <div className="muted small">{p.colour}</div>
                      </div>
                    </div>
                  </td>
                  {SIZES.map((size) => {
                    const s = p.sizes.find((x) => x.size === size);
                    const key = `${p.id}-${size}`;
                    if (!s) return <td key={size} className="num muted">—</td>;
                    return (
                      <td key={size} className={`stock-cell ${s.stock === 0 ? 'zero' : ''} ${saved === key ? 'saved' : ''} ${cellError?.key === key ? 'bad' : ''}`}>
                        <StockInput value={s.stock} label={`${p.brand} ${p.name} EU ${size}`} onCommit={(v) => save(p, size, v)} />
                      </td>
                    );
                  })}
                  <td className="num strong">{p.sizes.reduce((a, s) => a + s.stock, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Notify-me requests</h2>
      <p className="muted small">Stored when a customer asks to be told about a sold-out size. No emails are sent (D17).</p>
      {notify.length === 0 ? <Empty>No Notify-me requests.</Empty> : (
        <table className="table dense">
          <thead><tr><th>Model</th><th>Size</th><th>Email</th><th>Requested</th><th>Restocked</th></tr></thead>
          <tbody>
            {notify.map((n) => (
              <tr key={n.id}>
                <td><strong>{n.brand}</strong> {n.name}</td>
                <td>EU {n.size}</td>
                <td>{n.email}</td>
                <td className="nowrap">{dateTime(n.created_at)}</td>
                <td className="nowrap">{n.restocked_at ? <span className="badge tone-ok">{dateTime(n.restocked_at)}</span> : <span className="badge tone-warn">Waiting</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function StockInput({ value, label, onCommit }: { value: number; label: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <input
      type="number"
      min={0}
      step={1}
      value={v}
      aria-label={`Stock for ${label}`}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onCommit(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') { setV(String(value)); }
      }}
    />
  );
}

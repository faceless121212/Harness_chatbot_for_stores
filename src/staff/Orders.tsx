// Orders (SPEC §6, §8): searchable list and detail with staff actions.
// Every action goes through the same server rules as the customer's; refusals show the server's message.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.ts';
import {
  COUNTRY_NAME, dateTime, day, errorMessage, eur, isClaim, label, ITEM_STATUS_LABEL, METHOD_LABEL, REFUND_SOURCE_LABEL,
  TICKET_TYPE_LABEL, type Order,
} from './format.ts';
import { Empty, FlashMessage, GuestBadge, LateBadge, OrderStatus, RefundStatus, ReturnStatus, TicketStatus, useAction } from './ui.tsx';

export default function Orders() {
  const { id } = useParams();
  return id ? <OrderDetail key={id} id={Number(id)} /> : <OrderList />;
}

// --- List ----------------------------------------------------------------------------------------

const STATUSES = ['', 'placed', 'shipped', 'delivered', 'lost', 'cancelled'];
const LIST_KEY = 'lacehouse.staff.orderFilter';

function OrderList() {
  const saved = (() => { try { return JSON.parse(sessionStorage.getItem(LIST_KEY) ?? '{}') as { q?: string; status?: string }; } catch { return {}; } })();
  const [q, setQ] = useState(saved.q ?? '');
  const [status, setStatus] = useState(saved.status ?? '');
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback((query: string, st: string) => {
    setLoading(true);
    const qs = new URLSearchParams();
    if (query.trim()) qs.set('q', query.trim());
    if (st) qs.set('status', st);
    api<{ orders: Order[] }>(`/staff/orders?${qs}`).then(
      (r) => { setOrders(r.orders); setError(''); },
      (err) => setError(errorMessage(err, 'Could not load orders.')),
    ).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    sessionStorage.setItem(LIST_KEY, JSON.stringify({ q, status }));
    const t = setTimeout(() => load(q, status), 250);
    return () => clearTimeout(t);
  }, [q, status, load]);

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Orders</h1>
        <input className="search" type="search" placeholder="Search number, email or name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search orders" />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          {STATUSES.map((s) => <option key={s} value={s}>{s ? label({ placed: 'Placed', shipped: 'Shipped', delivered: 'Delivered', lost: 'Lost', cancelled: 'Cancelled' }, s) : 'All statuses'}</option>)}
        </select>
        <button className="btn ghost sm" onClick={() => load(q, status)}>{loading ? 'Loading…' : 'Refresh'}</button>
      </div>
      <p className="muted small">"Placed" includes partially cancelled orders. Up to 200 newest orders are listed.</p>
      {error && <p className="error">{error}</p>}
      {orders && orders.length === 0 && <Empty>No orders match.</Empty>}
      {orders && orders.length > 0 && (
        <table className="table dense hover">
          <thead>
            <tr><th>Order</th><th>Placed</th><th>Customer</th><th>Country</th><th>Items</th><th className="num">Total</th><th className="num">Refunded</th><th>Status</th></tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td><Link to={`/staff/orders/${o.id}`} className="mono strong">{o.number}</Link></td>
                <td className="nowrap">{dateTime(o.placed_at)}</td>
                <td>
                  <div>{o.name} {o.guest && <GuestBadge />}</div>
                  <div className="muted small">{o.email}</div>
                </td>
                <td>{o.country}</td>
                <td>{o.items.length}</td>
                <td className="num">{eur(o.total_cents)}</td>
                <td className="num">{o.refunded_cents ? eur(o.refunded_cents) : <span className="muted">—</span>}</td>
                <td>
                  <OrderStatus status={o.display_status} />
                  {o.tickets.some((t) => isClaim(t.type)) && <span className="badge tone-violet">Claim</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// --- Detail --------------------------------------------------------------------------------------

type CancelResult = { order: Order; fullCancellation: boolean; refundCents: number };
type LostResult = { order: Order; refundCents: number; note: string | null };
type CompResult = { order: Order; refundCents: number };

function OrderDetail({ id }: { id: number }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [returnMethod, setReturnMethod] = useState<'self_ship' | 'courier'>('self_ship');
  const [compAmount, setCompAmount] = useState('');
  const [compReason, setCompReason] = useState('');
  const { busy, flash, setFlash, run } = useAction();
  const navigate = useNavigate();

  const load = useCallback(() => {
    return api<{ order: Order }>(`/staff/orders/${id}`).then(
      (r) => { setOrder(r.order); setLoadError(''); },
      (err) => setLoadError(errorMessage(err, 'Could not load the order.')),
    );
  }, [id]);
  useEffect(() => { load(); }, [load]);

  // Keep only items that can still be selected after a refresh.
  useEffect(() => {
    if (!order) return;
    setSelected((s) => new Set([...s].filter((iid) => order.items.find((i) => i.id === iid)?.status === 'active')));
  }, [order]);

  const activeItems = useMemo(() => order?.items.filter((i) => i.status === 'active') ?? [], [order]);

  if (loadError) return <div className="page"><p className="error">{loadError}</p><button className="btn" onClick={() => navigate('/staff/orders')}>Back to orders</button></div>;
  if (!order) return <div className="page muted">Loading…</div>;
  const o = order;

  const act = async <T,>(name: string, path: string, body: unknown, success: (r: T) => string | { text: string; detail?: string | null }) => {
    const r = await run(name, () => api<T>(path, { method: 'POST', body }), success);
    await load(); // refresh after success and after refusal (state may have moved on)
    return r;
  };

  const toggle = (iid: number) => setSelected((s) => { const n = new Set(s); if (n.has(iid)) n.delete(iid); else n.add(iid); return n; });
  const selectedIds = [...selected];

  const ship = () => act<{ order: Order }>('ship', `/staff/orders/${id}/ship`, {}, (r) =>
    `Marked shipped. Expected delivery ${day(r.order.expected_delivery_date)}.`);
  const deliver = () => act<{ order: Order }>('deliver', `/staff/orders/${id}/deliver`, {}, () => 'Marked delivered.');
  const cancelAll = () => {
    if (!confirm(`Cancel the whole order ${o.number}? Every active item is cancelled, stock goes back and the customer is refunded.`)) return;
    act<CancelResult>('cancel', `/staff/orders/${id}/cancel`, {}, (r) =>
      `Order cancelled. Refund ${eur(r.refundCents)} to ${METHOD_LABEL[o.payment_method]}${r.fullCancellation ? ' (delivery fee included)' : ''}.`);
  };
  const cancelSelected = () => {
    if (!selectedIds.length) return;
    if (!confirm(`Cancel ${selectedIds.length} selected item(s)?`)) return;
    act<CancelResult>('cancelItems', `/staff/orders/${id}/cancel`, { itemIds: selectedIds }, (r) =>
      `${selectedIds.length} item(s) cancelled. Refund ${eur(r.refundCents)} to ${METHOD_LABEL[o.payment_method]}.` +
      (r.fullCancellation ? ' That was the last active item, so the order is fully cancelled (delivery fee refunded, code use given back).' : ''));
  };
  const declareLost = () => {
    if (!confirm(`Declare ${o.number} lost? The customer gets a full refund including delivery.`)) return;
    act<LostResult>('lost', `/staff/orders/${id}/lost`, {}, (r) => ({ text: `Declared lost. Refund ${eur(r.refundCents)}.`, detail: r.note }));
  };
  const createReturn = () => {
    if (!selectedIds.length) return;
    act<{ return: { number: string; expectedRefundCents: number } }>('return', `/staff/orders/${id}/returns`,
      { itemIds: selectedIds, method: returnMethod }, (r) =>
        `Return ${r.return.number} created (${METHOD_LABEL[returnMethod]}). Expected refund ${eur(r.return.expectedRefundCents)} after the warehouse check.`);
  };
  const compensate = async (e: FormEvent) => {
    e.preventDefault();
    const r = await act<CompResult>('comp', `/staff/orders/${id}/compensation`, { amount: Number(compAmount.replace(',', '.')), reason: compReason },
      (res) => `Compensation of ${eur(res.refundCents)} issued to ${METHOD_LABEL[o.payment_method]}. The customer keeps the items.`);
    if (r) { setCompAmount(''); setCompReason(''); }
  };

  const timeline: { label: string; value: string | null; done: boolean; tone?: string }[] = [
    { label: 'Placed', value: dateTime(o.placed_at), done: true },
    ...(o.cancelled_at ? [{ label: 'Cancelled', value: dateTime(o.cancelled_at), done: true, tone: 'muted' }] : []),
    { label: 'Shipped', value: o.shipped_at ? dateTime(o.shipped_at) : null, done: !!o.shipped_at },
    { label: 'Expected delivery', value: o.expected_delivery_date ? day(o.expected_delivery_date) : null, done: !!o.expected_delivery_date },
    { label: 'Delivered', value: o.delivered_at ? dateTime(o.delivered_at) : null, done: !!o.delivered_at },
    ...(o.lost_at ? [{ label: 'Declared lost', value: dateTime(o.lost_at), done: true, tone: 'err' }] : []),
  ];

  const itemsGross = o.items.reduce((a, i) => a + i.unit_price_cents, 0);

  return (
    <div className="page wide order-detail">
      <div className="crumbs"><Link to="/staff/orders">← Orders</Link></div>
      <div className="page-head">
        <h1 className="mono">{o.number}</h1>
        <OrderStatus status={o.display_status} />
        {o.guest && <GuestBadge />}
        <button className="btn ghost sm push" onClick={() => load()}>Refresh</button>
      </div>

      <FlashMessage flash={flash} onClose={() => setFlash(null)} />

      <div className="order-grid">
        <div className="order-main">
          {/* Items */}
          <section className="panel">
            <div className="panel-head">
              <h3>Items</h3>
              <span className="muted small">Select active items to cancel them or create a return.</span>
            </div>
            <table className="table dense flush">
              <thead>
                <tr><th className="check"></th><th>Item</th><th>Size</th><th className="num">Price</th><th className="num">Discount share</th><th className="num">Net</th><th>Status</th></tr>
              </thead>
              <tbody>
                {o.items.map((i) => (
                  <tr key={i.id} className={i.status !== 'active' ? 'dim' : ''}>
                    <td className="check">
                      <input type="checkbox" disabled={i.status !== 'active'} checked={selected.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select ${i.name}`} />
                    </td>
                    <td>
                      <div className="item-cell">
                        {i.image && <img src={i.image} alt="" className="thumb" />}
                        <div>
                          <div><strong>{i.brand}</strong> {i.name}</div>
                          <div className="muted small">{i.colour} · item #{i.id}{i.on_sale ? ' · on sale' : ''}</div>
                        </div>
                      </div>
                    </td>
                    <td>EU {i.size}</td>
                    <td className="num">{eur(i.unit_price_cents)}</td>
                    <td className="num">{i.discount_cents ? `−${eur(i.discount_cents)}` : <span className="muted">—</span>}</td>
                    <td className="num">{eur(i.unit_price_cents - i.discount_cents)}</td>
                    <td>
                      <span className={`badge tone-${i.status === 'active' ? 'ok' : i.status === 'cancelled' ? 'muted' : 'info'}`}>{label(ITEM_STATUS_LABEL, i.status)}</span>
                      {i.cancelled_at && <div className="muted small">{dateTime(i.cancelled_at)}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="totals">
              <div><span>Subtotal</span><span>{eur(o.subtotal_cents)}</span></div>
              {itemsGross !== o.subtotal_cents && <div className="muted small"><span>Items at list price</span><span>{eur(itemsGross)}</span></div>}
              <div><span>Discount{o.promo_code ? <> · code <code>{o.promo_code}</code></> : ''}</span><span>{o.discount_cents ? `−${eur(o.discount_cents)}` : '—'}</span></div>
              <div><span>Delivery</span><span>{o.delivery_cents ? eur(o.delivery_cents) : 'Free'}</span></div>
              <div className="grand"><span>Total paid</span><span>{eur(o.total_cents)}</span></div>
              <div><span>Refunded</span><span>{o.refunded_cents ? `−${eur(o.refunded_cents)}` : '—'}</span></div>
              <div className="strong"><span>Remaining</span><span>{eur(o.remaining_cents)}</span></div>
            </div>
          </section>

          {/* Refunds */}
          <section className="panel">
            <div className="panel-head"><h3>Refunds</h3><span className="muted small">To the original payment method: PayPal at once, card within 3 business days.</span></div>
            {o.refunds.length === 0 ? <Empty>No refunds.</Empty> : (
              <table className="table dense flush">
                <thead><tr><th>Source</th><th className="num">Amount</th><th>Method</th><th>Status</th><th>Created</th><th>Completes</th><th>Reason / note</th></tr></thead>
                <tbody>
                  {o.refunds.map((r) => (
                    <tr key={r.id}>
                      <td>{label(REFUND_SOURCE_LABEL, r.source)}{r.return_id && <div className="muted small">return #{r.return_id}</div>}</td>
                      <td className="num strong">{eur(r.amount_cents)}</td>
                      <td>{METHOD_LABEL[r.method]}</td>
                      <td><RefundStatus status={r.status} /></td>
                      <td className="nowrap">{dateTime(r.created_at)}</td>
                      <td className="nowrap">{r.completed_at ? <>Done {dateTime(r.completed_at)}</> : dateTime(r.completes_at)}</td>
                      <td>
                        {r.reason && <div>{r.reason}</div>}
                        {r.note && <div className="note">{r.note}</div>}
                        {!r.reason && !r.note && <span className="muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* Returns */}
          <section className="panel">
            <div className="panel-head">
              <h3>Returns</h3>
              <span className="muted small">
                {o.last_return_day_label ? <>Return deadline: <strong>{o.last_return_day_label}</strong>{o.can_return ? '' : ' (closed or nothing left to return)'}</> : 'Returns open after delivery.'}
              </span>
              <Link to="/staff/returns" className="small push">All returns →</Link>
            </div>
            {o.returns.length === 0 ? <Empty>No returns.</Empty> : (
              <table className="table dense flush">
                <thead><tr><th>Return</th><th>Items</th><th>Method</th><th className="num">Expected refund</th><th>Status</th><th>Created</th></tr></thead>
                <tbody>
                  {o.returns.map((r) => (
                    <tr key={r.id}>
                      <td className="mono">{r.number}</td>
                      <td>{r.items.map((it) => <div key={it.itemId}>{it.brand} {it.name} · EU {it.size} <span className="muted">({eur(it.refundCents)})</span></div>)}</td>
                      <td>{METHOD_LABEL[r.method]}{r.courier_fee_cents ? <div className="muted small">fee −{eur(r.courier_fee_cents)}</div> : null}</td>
                      <td className="num">{eur(r.expectedRefundCents)}</td>
                      <td><ReturnStatus status={r.status} /></td>
                      <td className="nowrap">{dateTime(r.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* Tickets */}
          <section className="panel">
            <div className="panel-head"><h3>Tickets about this order</h3></div>
            {o.tickets.length === 0 ? <Empty>No tickets linked to this order.</Empty> : (
              <table className="table dense flush">
                <thead><tr><th>Ticket</th><th>Type</th><th>Status</th><th>Opened</th><th>Answer due</th></tr></thead>
                <tbody>
                  {o.tickets.map((t) => (
                    <tr key={t.id}>
                      <td><Link to={`/staff/tickets/${t.id}`} className="mono">{t.number}</Link></td>
                      <td>{label(TICKET_TYPE_LABEL, t.type)} {!!t.late && <LateBadge />}</td>
                      <td><TicketStatus status={t.status} /></td>
                      <td className="nowrap">{dateTime(t.created_at)}</td>
                      <td className="nowrap">{t.due_at ? dateTime(t.due_at) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>

        <aside className="order-side">
          <section className="panel">
            <h3>Customer</h3>
            <div className="kv">
              <div><span>Name</span><span>{o.name}</span></div>
              <div><span>Email</span><span>{o.email}</span></div>
              {o.phone && <div><span>Phone</span><span>{o.phone}</span></div>}
              <div><span>Account</span><span>{o.guest ? <><GuestBadge /> <span className="muted small">only support can cancel</span></> : `Customer #${o.customer_id}`}</span></div>
              <div><span>Address</span><span>{o.address_line}<br />{o.postal_code} {o.city}<br />{COUNTRY_NAME[o.country] ?? o.country} ({o.country})</span></div>
              <div><span>Delivery</span><span>Courier</span></div>
              <div><span>Payment</span><span>{METHOD_LABEL[o.payment_method]}</span></div>
            </div>
          </section>

          <section className="panel">
            <h3>Timeline</h3>
            <ol className="timeline">
              {timeline.map((s) => (
                <li key={s.label} className={`${s.done ? 'done' : ''} ${s.tone ? `tone-${s.tone}` : ''}`}>
                  <span className="dot" />
                  <span className="tl-label">{s.label}</span>
                  <span className="tl-value">{s.value ?? <span className="muted">—</span>}</span>
                </li>
              ))}
            </ol>
            <div className="kv small">
              {o.transit_damage_on_time_until && <div><span>Transit damage on time until</span><span>{day(o.transit_damage_on_time_until)}</span></div>}
              {o.lost_eligible_from && <div><span>Can be declared lost from</span><span>{day(o.lost_eligible_from)}</span></div>}
            </div>
          </section>

          <section className="panel actions-panel">
            <h3>Actions</h3>
            <div className="action-row">
              <button className="btn" onClick={ship} disabled={o.status !== 'placed' || !!busy}>{busy === 'ship' ? 'Saving…' : 'Mark shipped'}</button>
              <button className="btn" onClick={deliver} disabled={o.status !== 'shipped' || !!busy}>{busy === 'deliver' ? 'Saving…' : 'Mark delivered'}</button>
            </div>

            <div className="action-block">
              <div className="action-title">Cancel</div>
              <div className="action-row">
                <button className="btn" onClick={cancelAll} disabled={!!busy || activeItems.length === 0}>Cancel whole order</button>
                <button className="btn" onClick={cancelSelected} disabled={!!busy || selectedIds.length === 0}>Cancel selected ({selectedIds.length})</button>
              </div>
              {!o.can_cancel && activeItems.length > 0 && <p className="muted small">Cancelling is only possible before shipping; the server will refuse it now.</p>}
            </div>

            <div className="action-block">
              <div className="action-title">Lost parcel</div>
              <button className="btn" onClick={declareLost} disabled={!o.can_declare_lost || !!busy}>Declare lost</button>
              {!o.can_declare_lost && (
                <p className="muted small">
                  {o.status === 'lost' ? 'Already declared lost.'
                    : o.status === 'delivered' ? 'Delivered orders cannot be declared lost.'
                    : o.lost_eligible_from ? <>Can be declared lost from <strong>{day(o.lost_eligible_from)}</strong> (10 business days after the expected delivery date).</>
                    : 'Available once the order has shipped and 10 business days have passed since the expected delivery date.'}
                </p>
              )}
            </div>

            <div className="action-block">
              <div className="action-title">Return on behalf of the customer</div>
              <div className="action-row">
                <select value={returnMethod} onChange={(e) => setReturnMethod(e.target.value as 'self_ship' | 'courier')} aria-label="Return method">
                  <option value="self_ship">Self-ship (free)</option>
                  <option value="courier">Store courier (−€3.00)</option>
                </select>
                <button className="btn" onClick={createReturn} disabled={!!busy || selectedIds.length === 0}>Create return ({selectedIds.length})</button>
              </div>
              <p className="muted small">Uses the selected items. No exchanges: a new size is a return plus a new order.</p>
            </div>

            <form className="action-block" onSubmit={compensate}>
              <div className="action-title">Compensation <span className="muted small">— at most {eur(o.remaining_cents)}</span></div>
              <div className="action-row">
                <label className="money-input" aria-label="Amount in EUR">
                  <span>€</span>
                  <input type="number" step="0.01" value={compAmount} onChange={(e) => setCompAmount(e.target.value)} placeholder="0.00" />
                </label>
                <input className="grow" value={compReason} onChange={(e) => setCompReason(e.target.value)} placeholder="Reason (required), e.g. late delivery" aria-label="Reason" />
              </div>
              <button className="btn" disabled={!!busy || !compAmount}>Issue compensation</button>
              <p className="muted small">A partial refund as an apology; the customer keeps the items.</p>
            </form>
          </section>
        </aside>
      </div>
    </div>
  );
}

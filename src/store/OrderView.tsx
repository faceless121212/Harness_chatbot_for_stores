// The order page shared by the account (/account/orders/:number) and the guest order lookup.
// Which actions appear comes only from the server's view fields (can_cancel, can_return, can_declare_lost, ...);
// every refusal shows the server's message.
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';
import {
  countryName, errorMessage, fmtDate, fmtDateTime, fmtDay, ITEM_STATUS_LABEL, money, ORDER_STATUS_LABEL, PAYMENT_LABEL,
  PHOTO_ACCEPT, REFUND_SOURCE_LABEL, RETURN_STATUS_LABEL, TICKET_STATUS_LABEL, TICKET_TYPE_LABEL, uploadPhoto, useMeta,
  type Order, type ReturnView,
} from './lib.ts';
import { Badge, ErrorNote } from './ui.tsx';

export const openChat = () => window.dispatchEvent(new Event('lacehouse:open-chat'));

type Props = {
  order: Order;
  /** Set for the guest order lookup: actions go to /api/guest/... with this email. */
  guestEmail?: string;
  reload: () => Promise<void>;
};

type Selecting = 'cancel' | 'return' | null;

export default function OrderView({ order, guestEmail, reload }: Props) {
  const meta = useMeta();
  const isGuestView = guestEmail != null;
  const base = isGuestView ? `/guest/orders/${encodeURIComponent(order.number)}` : `/account/orders/${encodeURIComponent(order.number)}`;
  const withEmail = (body: Record<string, unknown>) => (isGuestView ? { ...body, email: guestEmail } : body);

  const [selecting, setSelecting] = useState<Selecting>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [returnMethod, setReturnMethod] = useState<'self_ship' | 'courier' | ''>('');
  const [confirmWhole, setConfirmWhole] = useState(false);
  const [confirmLost, setConfirmLost] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activeItems = order.items.filter((i) => i.status === 'active');

  function startSelecting(kind: Selecting) {
    setSelecting(kind); setSelected(new Set()); setError(null); setNotice(null); setConfirmWhole(false); setReturnMethod('');
  }
  function toggle(id: number) {
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  }

  async function run(fn: () => Promise<string>) {
    setBusy(true); setError(null); setNotice(null);
    try {
      const msg = await fn();
      setSelecting(null); setSelected(new Set()); setConfirmWhole(false); setConfirmLost(false); setClaimOpen(false);
      await reload();
      setNotice(msg);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const refundLine = (cents: number, note?: string | null) =>
    cents > 0 ? ` A refund of ${money(cents)} goes to your ${PAYMENT_LABEL[order.payment_method] ?? order.payment_method}.${note ? ` ${note}` : ''}` : note ? ` ${note}` : '';

  const cancelWhole = () => run(async () => {
    const r = await api<{ refundCents?: number }>(`${base}/cancel`, { method: 'POST', body: withEmail({}) });
    return `Your order is cancelled.${refundLine(r.refundCents ?? 0)}`;
  });
  const cancelSelected = () => run(async () => {
    const r = await api<{ refundCents?: number; fullCancellation?: boolean }>(`${base}/cancel`, {
      method: 'POST', body: withEmail({ itemIds: [...selected] }),
    });
    return `${r.fullCancellation ? 'Your order is cancelled.' : `${selected.size === 1 ? 'Item' : 'Items'} cancelled.`}${refundLine(r.refundCents ?? 0)}`;
  });
  const startReturn = () => run(async () => {
    const r = await api<{ return: ReturnView }>(`${base}/returns`, {
      method: 'POST', body: withEmail({ itemIds: [...selected], method: returnMethod }),
    });
    return `Return ${r.return.number} requested. Expected refund: ${money(r.return.expectedRefundCents)} after our warehouse checks the items.`;
  });
  const declareLost = () => run(async () => {
    const r = await api<{ refundCents?: number; note?: string | null }>(`${base}/lost`, { method: 'POST', body: withEmail({}) });
    return `Your parcel is reported as lost.${refundLine(r.refundCents ?? 0, r.note)}`;
  });

  const status = order.display_status;
  const isShipped = order.status === 'shipped';
  const isDelivered = order.status === 'delivered';

  return (
    <div className="order-view">
      <div className="order-head">
        <div>
          <p className="eyebrow">{isGuestView ? 'Guest order' : 'Order'}</p>
          <h1>{order.number}</h1>
          <p className="muted">Placed {fmtDateTime(order.placed_at)}</p>
        </div>
        <Badge status={status}>{ORDER_STATUS_LABEL[status] ?? status}</Badge>
      </div>

      <Timeline order={order} />

      {notice && <div className="notice" role="status">{notice}</div>}
      <ErrorNote message={error} />

      {/* Actions */}
      <div className="order-actions">
        {order.can_cancel && !isGuestView && order.customer_id != null && (
          <div className="action-card">
            <div>
              <strong>Cancel</strong>
              <p className="muted small">You can cancel the whole order or single items before it ships.</p>
            </div>
            {confirmWhole ? (
              <div className="row wrap">
                <span className="small">Cancel the whole order?</span>
                <button type="button" className="btn danger" disabled={busy} onClick={cancelWhole}>Yes, cancel order</button>
                <button type="button" className="btn ghost" onClick={() => setConfirmWhole(false)}>Keep it</button>
              </div>
            ) : (
              <div className="row wrap">
                <button type="button" className="btn" disabled={busy} onClick={() => { startSelecting(null); setConfirmWhole(true); }}>Cancel whole order</button>
                <button type="button" className="btn" disabled={busy} onClick={() => startSelecting('cancel')}>Cancel selected items</button>
              </div>
            )}
          </div>
        )}
        {order.can_cancel && (isGuestView || order.customer_id == null) && (
          <div className="action-card info">
            <div>
              <strong>Need to cancel?</strong>
              <p className="muted small">Guest orders can be cancelled by our support team — use the chat.</p>
            </div>
            <button type="button" className="btn" onClick={openChat}>Open chat</button>
          </div>
        )}

        {order.can_return && (
          <div className="action-card">
            <div>
              <strong>Return items</strong>
              <p className="muted small">
                {order.last_return_day_label ? <>Last day to start a return: <strong>{order.last_return_day_label}</strong>. </> : null}
                No exchanges — for another size, return this pair and place a new order.
              </p>
            </div>
            <button type="button" className="btn" disabled={busy} onClick={() => startSelecting('return')}>Start a return</button>
          </div>
        )}
        {!order.can_return && isDelivered && order.last_return_day_label && (
          <p className="muted small">Return deadline for this order: {order.last_return_day_label}.</p>
        )}

        {!isGuestView && order.can_declare_lost && (
          <div className="action-card warn">
            <div>
              <strong>Parcel hasn't arrived?</strong>
              <p className="muted small">You can report it as lost and get a full refund.</p>
            </div>
            {confirmLost ? (
              <div className="row wrap">
                <button type="button" className="btn danger" disabled={busy} onClick={declareLost}>Yes, report as lost</button>
                <button type="button" className="btn ghost" onClick={() => setConfirmLost(false)}>Not now</button>
              </div>
            ) : (
              <button type="button" className="btn" disabled={busy} onClick={() => setConfirmLost(true)}>Declare parcel lost</button>
            )}
          </div>
        )}
        {!isGuestView && !order.can_declare_lost && isShipped && order.lost_eligible_from && (
          <p className="muted small">If your parcel doesn't arrive, you can report it as lost from {fmtDay(order.lost_eligible_from)}.</p>
        )}
        {isGuestView && isShipped && (
          <p className="muted small">Parcel not arriving? <button type="button" className="link" onClick={openChat}>Contact us in the chat</button>.</p>
        )}

        {isDelivered && (
          <div className="action-card">
            <div>
              <strong>Report a problem</strong>
              <p className="muted small">Defect, wrong item or damaged in transit — add photos so we can help.</p>
            </div>
            <button type="button" className="btn" onClick={() => { setClaimOpen((o) => !o); setNotice(null); setError(null); }}>
              {claimOpen ? 'Close' : 'Report a problem'}
            </button>
          </div>
        )}
      </div>

      {claimOpen && (
        <ClaimForm order={order} base={base} withEmail={withEmail}
          onDone={(num) => run(async () => `Thanks — we opened ticket ${num}. Our team will reply within 30 days.`)} />
      )}

      {selecting && (
        <div className="select-bar card">
          <strong>{selecting === 'cancel' ? 'Select the items to cancel' : 'Select the items to return'}</strong>
          {selecting === 'return' && (
            <div className="return-methods">
              <label className={`pay-opt${returnMethod === 'self_ship' ? ' on' : ''}`}>
                <input type="radio" name="return-method" checked={returnMethod === 'self_ship'} onChange={() => setReturnMethod('self_ship')} />
                <span><strong>Self-ship</strong><span className="muted small block">Free — send the parcel yourself</span></span>
              </label>
              <label className={`pay-opt${returnMethod === 'courier' ? ' on' : ''}`}>
                <input type="radio" name="return-method" checked={returnMethod === 'courier'} onChange={() => setReturnMethod('courier')} />
                <span><strong>Store courier</strong><span className="muted small block">€3.00 deducted from the refund</span></span>
              </label>
            </div>
          )}
          <div className="row wrap">
            <span className="muted small">{selected.size} selected</span>
            <button type="button" className="btn primary" disabled={busy || selected.size === 0}
              onClick={selecting === 'cancel' ? cancelSelected : startReturn}>
              {selecting === 'cancel' ? 'Cancel selected items' : 'Request return'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setSelecting(null)}>Back</button>
          </div>
        </div>
      )}

      <div className="order-grid">
        <section className="card order-items">
          <h2>Items</h2>
          <ul className="item-list">
            {order.items.map((i) => {
              const selectable = selecting != null && i.status === 'active';
              return (
                <li key={i.id} className={`item${selectable ? ' selectable' : ''}${selected.has(i.id) ? ' picked' : ''}`}
                  onClick={selectable ? () => toggle(i.id) : undefined}>
                  {selecting && (
                    <input type="checkbox" aria-label={`Select ${i.name} EU ${i.size}`} disabled={!selectable}
                      checked={selected.has(i.id)} onChange={() => toggle(i.id)} onClick={(e) => e.stopPropagation()} />
                  )}
                  <Link to={`/product/${i.slug}`} className="item-img" onClick={(e) => selectable && e.preventDefault()}>
                    {i.image && <img src={i.image} alt="" />}
                  </Link>
                  <div className="item-info">
                    <strong>{i.name}</strong>
                    <span className="muted small">{i.brand} · {i.colour} · EU {i.size}</span>
                    <Badge status={i.status}>{ITEM_STATUS_LABEL[i.status] ?? i.status}</Badge>
                  </div>
                  <div className="item-price">
                    <span>{money(i.unit_price_cents)}</span>
                    {i.discount_cents > 0 && (
                      <>
                        <span className="muted small">discount {money(-i.discount_cents)}</span>
                        <strong className="small">paid {money(i.unit_price_cents - i.discount_cents)}</strong>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {selecting && activeItems.length === 0 && <p className="muted small">No active items left.</p>}
          <dl className="totals">
            <div><dt>Subtotal</dt><dd>{money(order.subtotal_cents)}</dd></div>
            {order.discount_cents > 0 && <div className="discount"><dt>Discount{order.promo_code ? ` (${order.promo_code})` : ''}</dt><dd>{money(-order.discount_cents)}</dd></div>}
            <div><dt>Courier delivery</dt><dd>{order.delivery_cents === 0 ? 'Free' : money(order.delivery_cents)}</dd></div>
            <div className="grand"><dt>Total</dt><dd>{money(order.total_cents)}</dd></div>
            {order.refunded_cents > 0 && <div><dt>Refunded</dt><dd>{money(-order.refunded_cents)}</dd></div>}
          </dl>
        </section>

        <aside className="order-side">
          <section className="card">
            <h2>Delivery address</h2>
            <p>
              {order.name}<br />{order.address_line}<br />{order.postal_code} {order.city}<br />{countryName(meta?.countries, order.country)}
              {order.phone && <><br /><span className="muted">{order.phone}</span></>}
            </p>
            <p className="muted small">Courier · {order.email}</p>
          </section>
          <section className="card">
            <h2>Payment</h2>
            <p>{PAYMENT_LABEL[order.payment_method] ?? order.payment_method} <span className="muted small">(simulated)</span></p>
          </section>
        </aside>
      </div>

      {order.refunds.length > 0 && (
        <section className="card order-block">
          <h2>Refunds</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Amount</th><th>Method</th><th>Source</th><th>Status</th><th>Date</th></tr></thead>
              <tbody>
                {order.refunds.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{money(r.amount_cents)}</strong></td>
                    <td>{PAYMENT_LABEL[r.method] ?? r.method}</td>
                    <td>{REFUND_SOURCE_LABEL[r.source] ?? r.source}{r.reason && <div className="muted small">{r.reason}</div>}</td>
                    <td>
                      <Badge status={r.status}>{r.status === 'completed' ? 'Completed' : 'Pending'}</Badge>
                      <div className="muted small">
                        {r.status === 'completed' ? fmtDateTime(r.completed_at) : r.completes_at ? `Completes by ${fmtDay(r.completes_at)}` : ''}
                      </div>
                    </td>
                    <td>{fmtDate(r.created_at)}{r.note && <div className="muted small">{r.note}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {order.returns.length > 0 && (
        <section className="card order-block">
          <h2>Returns</h2>
          <div className="returns">
            {order.returns.map((r) => (
              <div key={r.id} className="return-item">
                <div className="return-head">
                  <strong>{r.number}</strong>
                  <Badge status={r.status}>{RETURN_STATUS_LABEL[r.status] ?? r.status}</Badge>
                  <span className="muted small">Requested {fmtDate(r.created_at)}</span>
                </div>
                <ul className="plain small">
                  {r.items.map((it) => <li key={it.itemId}>{it.brand} {it.name} · EU {it.size} — {money(it.refundCents)}</li>)}
                </ul>
                <div className="small">
                  {r.method === 'courier' ? `Store courier (fee ${money(r.courier_fee_cents)})` : 'Self-ship (free)'} ·{' '}
                  Expected refund <strong>{money(r.expectedRefundCents)}</strong>
                </div>
                <div className="muted small">
                  {r.received_at && <>Received {fmtDate(r.received_at)} · </>}
                  {r.checked_at && <>Checked {fmtDate(r.checked_at)} · </>}
                  {r.refunded_at && <>Refunded {fmtDate(r.refunded_at)}</>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {order.tickets.length > 0 && (
        <section className="card order-block">
          <h2>Tickets and claims</h2>
          <ul className="plain ticket-mini">
            {order.tickets.map((t) => (
              <li key={t.id}>
                <strong>{t.number}</strong> <span>{TICKET_TYPE_LABEL[t.type] ?? t.type}</span>{' '}
                <Badge status={t.status}>{TICKET_STATUS_LABEL[t.status] ?? t.status}</Badge>
                {!!t.late && <span className="badge err">Late report</span>}
                <span className="muted small"> · opened {fmtDate(t.created_at)}{t.due_at && t.status !== 'closed' ? ` · answer by ${fmtDate(t.due_at)}` : ''}</span>
                {!!t.messages?.length && (
                  <div className="claim-thread">
                    {t.messages.map((m, i) => (
                      <div key={i} className={`bubble ${m.author === 'staff' ? 'staff' : 'customer'}`}>
                        <p>{m.body}</p>
                        {m.attachments.length > 0 && (
                          <div className="bubble-photos">
                            {m.attachments.map((url) => <a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt="Attached photo" /></a>)}
                          </div>
                        )}
                        <span className="bubble-meta">{m.author === 'staff' ? 'Lacehouse support' : 'You'} · {fmtDate(m.created_at)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <p className="muted small">Replies to a claim appear here. The chat is for other questions and opens its own ticket.</p>
        </section>
      )}
    </div>
  );
}

function Timeline({ order }: { order: Order }) {
  const steps: { label: string; value: string; done: boolean }[] = [
    { label: 'Placed', value: fmtDate(order.placed_at), done: true },
  ];
  if (order.status === 'cancelled') {
    steps.push({ label: 'Cancelled', value: fmtDate(order.cancelled_at), done: true });
  } else {
    steps.push({ label: 'Shipped', value: order.shipped_at ? fmtDate(order.shipped_at) : 'Not yet', done: !!order.shipped_at });
    steps.push({
      label: 'Expected delivery',
      value: order.expected_delivery_date ? fmtDay(order.expected_delivery_date) : 'Set when shipped',
      done: !!order.expected_delivery_date,
    });
    if (order.status === 'lost') steps.push({ label: 'Reported lost', value: fmtDate(order.lost_at), done: true });
    else steps.push({ label: 'Delivered', value: order.delivered_at ? fmtDate(order.delivered_at) : 'Not yet', done: !!order.delivered_at });
  }
  return (
    <ol className="timeline">
      {steps.map((s) => (
        <li key={s.label} className={s.done ? 'done' : ''}>
          <span className="dot" aria-hidden />
          <span className="t-label">{s.label}</span>
          <span className="t-value">{s.value}</span>
        </li>
      ))}
    </ol>
  );
}

const CLAIM_TYPES = [
  { value: 'claim_defect', label: 'Defect' },
  { value: 'claim_wrong_item', label: 'Wrong item' },
  { value: 'claim_transit_damage', label: 'Damaged in transit' },
];

function ClaimForm({ order, base, withEmail, onDone }: {
  order: Order; base: string;
  withEmail: (b: Record<string, unknown>) => Record<string, unknown>;
  onDone: (ticketNumber: string) => void;
}) {
  const [type, setType] = useState('');
  const [itemId, setItemId] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true); setError(null);
    try {
      for (const f of Array.from(files)) {
        const url = await uploadPhoto(f);
        setPhotos((p) => [...p, url]);
      }
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setUploading(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api<{ ticket: { number: string } }>(`${base}/claims`, {
        method: 'POST', body: withEmail({ type, itemId: itemId ? Number(itemId) : null, description, photos }),
      });
      onDone(r.ticket.number);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="card claim-form" onSubmit={submit}>
      <h2>Report a problem</h2>
      <div className="field">
        <span className="label-text">What happened?</span>
        <div className="seg">
          {CLAIM_TYPES.map((t) => (
            <label key={t.value} className={`seg-opt${type === t.value ? ' on' : ''}`}>
              <input type="radio" name="claim-type" value={t.value} checked={type === t.value} onChange={() => setType(t.value)} />
              {t.label}
            </label>
          ))}
        </div>
        {type === 'claim_transit_damage' && (
          <p className="muted small">
            Transit damage should be reported within 3 business days of delivery
            {order.transit_damage_on_time_until ? <> — for this order, by <strong>{fmtDay(order.transit_damage_on_time_until)}</strong></> : null}.
            Later reports are still accepted.
          </p>
        )}
      </div>
      <label>
        Item (optional)
        <select value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">Whole order</option>
          {order.items.map((i) => <option key={i.id} value={i.id}>{i.brand} {i.name} · EU {i.size}</option>)}
        </select>
      </label>
      <label>
        Description
        <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Tell us what's wrong" />
      </label>
      <div className="field">
        <span className="label-text">Photos</span>
        <div className="photo-row">
          {photos.map((p) => (
            <span key={p} className="photo-thumb">
              <img src={p} alt="Uploaded photo" />
              <button type="button" aria-label="Remove photo" onClick={() => setPhotos((x) => x.filter((y) => y !== p))}>×</button>
            </span>
          ))}
          <label className="photo-add">
            <input type="file" accept={PHOTO_ACCEPT} multiple onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
            {uploading ? 'Uploading…' : '+ Add photo'}
          </label>
        </div>
        <span className="muted small">PNG, JPEG or WebP, up to 5 MB each. At least one photo.</span>
      </div>
      <ErrorNote message={error} />
      <div><button type="submit" className="btn primary" disabled={busy || uploading}>{busy ? 'Sending…' : 'Submit claim'}</button></div>
    </form>
  );
}

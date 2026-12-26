import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api } from '../api.ts';
import { useSession } from './session.tsx';
import { countryName, errorMessage, fmtDate, LAST_ORDER_KEY, money, PAYMENT_LABEL, useMeta, type Order } from './lib.ts';
import { ErrorNote, Loading } from './ui.tsx';

function storedOrder(number: string): Order | null {
  try {
    const o = JSON.parse(sessionStorage.getItem(LAST_ORDER_KEY) ?? 'null') as Order | null;
    return o && o.number === number ? o : null;
  } catch {
    return null;
  }
}

export default function OrderConfirmed() {
  const { number = '' } = useParams();
  const location = useLocation();
  const meta = useMeta();
  const { customer, loading } = useSession();
  const fromState = (location.state as { order?: Order } | null)?.order;
  const [order, setOrder] = useState<Order | null>(fromState?.number === number ? fromState : storedOrder(number));
  const [error, setError] = useState<string | null>(null);

  // Signed-in customers: refresh from the account API so the page also works after a reload.
  useEffect(() => {
    if (loading || !customer) return;
    api<{ order: Order }>(`/account/orders/${encodeURIComponent(number)}`)
      .then((r) => setOrder(r.order))
      .catch((e) => { if (!order) setError(errorMessage(e)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [number, customer, loading]);

  if (!order) {
    if (loading || (customer && !error)) return <Loading />;
    return (
      <div className="page-narrow center-block">
        <h1>Order {number}</h1>
        <ErrorNote message={error} />
        <p className="muted">Look up your order with its number and email.</p>
        <Link to={`/order-lookup?number=${encodeURIComponent(number)}`} className="btn primary">Order lookup</Link>
      </div>
    );
  }

  const active = order.items;
  return (
    <div className="confirm-page">
      <div className="confirm-hero">
        <span className="confirm-check" aria-hidden>✓</span>
        <p className="eyebrow">Order placed</p>
        <h1>Thank you, {order.name.split(' ')[0]}!</h1>
        <p className="lede">Your order number is <strong>{order.number}</strong> · email <strong>{order.email}</strong></p>
      </div>

      {order.guest ? (
        <div className="callout">
          <strong>You ordered as a guest.</strong> To view this order later, start a return or report a problem, use{' '}
          <Link to={`/order-lookup?number=${encodeURIComponent(order.number)}&email=${encodeURIComponent(order.email)}`}>Order lookup</Link>{' '}
          with your order number <strong>{order.number}</strong> and email <strong>{order.email}</strong>. Keep them handy.
        </div>
      ) : (
        <div className="callout">
          You can follow this order in <Link to={`/account/orders/${order.number}`}>your account</Link>.
        </div>
      )}

      <div className="confirm-grid">
        <section className="card">
          <h2>Items</h2>
          <ul className="mini-lines">
            {active.map((i) => (
              <li key={i.id}>
                <span className="mini-img">{i.image && <img src={i.image} alt="" />}</span>
                <span className="grow"><strong>{i.name}</strong><span className="muted small block">{i.brand} · EU {i.size}</span></span>
                <span>{money(i.unit_price_cents)}</span>
              </li>
            ))}
          </ul>
          <dl className="totals">
            <div><dt>Subtotal</dt><dd>{money(order.subtotal_cents)}</dd></div>
            {order.discount_cents > 0 && <div className="discount"><dt>Discount{order.promo_code ? ` (${order.promo_code})` : ''}</dt><dd>{money(-order.discount_cents)}</dd></div>}
            <div><dt>Courier delivery</dt><dd>{order.delivery_cents === 0 ? 'Free' : money(order.delivery_cents)}</dd></div>
            <div className="grand"><dt>Total</dt><dd>{money(order.total_cents)}</dd></div>
          </dl>
        </section>
        <section className="card">
          <h2>Delivery</h2>
          <p>
            {order.name}<br />{order.address_line}<br />{order.postal_code} {order.city}<br />{countryName(meta?.countries, order.country)}
            {order.phone && <><br />{order.phone}</>}
          </p>
          <h2>Payment</h2>
          <p>{PAYMENT_LABEL[order.payment_method] ?? order.payment_method} <span className="muted small">(simulated)</span></p>
          <h2>Placed</h2>
          <p>{fmtDate(order.placed_at)}</p>
          <p className="muted small">The expected delivery date is set when your order ships.</p>
        </section>
      </div>
      <div className="row center-row">
        <Link to="/catalog" className="btn">Continue shopping</Link>
      </div>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.ts';
import { useCart } from './cart-state.tsx';
import { useSession } from './session.tsx';
import { errorMessage, imageOf, LAST_ORDER_KEY, money, useAllProducts, useMeta, type Order } from './lib.ts';
import { ErrorNote, Loading, useQuote } from './ui.tsx';
import { PromoField, Totals } from './Cart.tsx';
import { AuthForms } from './Account.tsx';

type Who = 'signin' | 'guest';

export default function Checkout() {
  const cart = useCart();
  const { customer, loading: sessionLoading } = useSession();
  const meta = useMeta();
  const products = useAllProducts();
  const navigate = useNavigate();

  const [who, setWho] = useState<Who>('guest');
  const [email, setEmail] = useState('');
  const [quoteEmail, setQuoteEmail] = useState('');
  const [name, setName] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [city, setCity] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [phone, setPhone] = useState('');
  const [payment, setPayment] = useState<'card' | 'paypal'>('card');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (customer && !name) setName(customer.name); }, [customer, name]);
  // Promo conditions depend on the guest's email (D5), so quote with it once it is typed.
  useEffect(() => {
    const t = setTimeout(() => setQuoteEmail(email.trim()), 500);
    return () => clearTimeout(t);
  }, [email]);

  const promoCodes = cart.promoCode ? [cart.promoCode] : [];
  const { quote, error: quoteError } = useQuote(cart.lines, cart.country, promoCodes, customer ? null : quoteEmail);

  if (!cart.lines.length) {
    return (
      <div className="page-narrow center-block">
        <h1>Your cart is empty</h1>
        <Link to="/catalog" className="btn primary lg">Shop the catalog</Link>
      </div>
    );
  }
  if (sessionLoading) return <Loading />;

  async function placeOrder(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await api<{ order: Order }>('/orders', {
        method: 'POST',
        body: {
          lines: cart.lines, country: cart.country ?? '', name, addressLine, city, postalCode, phone,
          email: customer ? undefined : email, paymentMethod: payment, deliveryMethod: 'courier', promoCodes,
        },
      });
      try { sessionStorage.setItem(LAST_ORDER_KEY, JSON.stringify(r.order)); } catch { /* ignore */ }
      cart.clear();
      navigate(`/order-confirmed/${r.order.number}`, { state: { order: r.order } });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const bySlug = new Map(products?.map((p) => [p.slug, p]) ?? []);
  const issues = quote?.issues ?? [];

  return (
    <div className="checkout-page">
      <h1>Checkout</h1>
      <div className="checkout-layout">
        <div className="checkout-steps">
          <section className="card step">
            <h2><span className="step-num">1</span> Contact</h2>
            {customer ? (
              <p>Signed in as <strong>{customer.name}</strong> · {customer.email}</p>
            ) : (
              <>
                <div className="seg wide" role="tablist">
                  <button type="button" role="tab" aria-selected={who === 'guest'} className={`seg-opt${who === 'guest' ? ' on' : ''}`} onClick={() => setWho('guest')}>Continue as guest</button>
                  <button type="button" role="tab" aria-selected={who === 'signin'} className={`seg-opt${who === 'signin' ? ' on' : ''}`} onClick={() => setWho('signin')}>Sign in / create account</button>
                </div>
                {who === 'guest' ? (
                  <label>
                    Email
                    <input type="email" form="checkout-form" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
                    <span className="muted small">We use it to identify your order. You can look it up later with the order number and this email.</span>
                  </label>
                ) : (
                  <AuthForms compact />
                )}
              </>
            )}
          </section>

          <form id="checkout-form" onSubmit={placeOrder} className="checkout-form">
            <section className="card step">
              <h2><span className="step-num">2</span> Delivery</h2>
              <div className="delivery-method">
                <div>
                  <strong>Courier delivery</strong>
                  <div className="muted small">
                    {quote?.deliveryBusinessDays != null ? `${quote.deliveryBusinessDays} business days from dispatch` : 'Choose a country to see the delivery time'}
                  </div>
                </div>
                <strong>{quote ? (quote.deliveryCents === 0 ? 'Free' : money(quote.deliveryCents)) : '—'}</strong>
              </div>
              <div className="form-grid">
                <label className="span-2">Full name<input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></label>
                <label className="span-2">Address<input required value={addressLine} onChange={(e) => setAddressLine(e.target.value)} autoComplete="address-line1" placeholder="Street and number" /></label>
                <label>City<input required value={city} onChange={(e) => setCity(e.target.value)} autoComplete="address-level2" /></label>
                <label>Postal code<input required value={postalCode} onChange={(e) => setPostalCode(e.target.value)} autoComplete="postal-code" /></label>
                <label>
                  Country
                  <select required value={cart.country ?? ''} onChange={(e) => cart.setCountry(e.target.value || null)} autoComplete="country">
                    <option value="">Choose a country</option>
                    {meta?.countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                </label>
                <label>Phone<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" /></label>
              </div>
            </section>

            <section className="card step">
              <h2><span className="step-num">3</span> Payment</h2>
              <div className="pay-options">
                <label className={`pay-opt${payment === 'card' ? ' on' : ''}`}>
                  <input type="radio" name="payment" value="card" checked={payment === 'card'} onChange={() => setPayment('card')} />
                  <span><strong>Card</strong><span className="muted small block">Refunds within 3 business days</span></span>
                </label>
                <label className={`pay-opt${payment === 'paypal' ? ' on' : ''}`}>
                  <input type="radio" name="payment" value="paypal" checked={payment === 'paypal'} onChange={() => setPayment('paypal')} />
                  <span><strong>PayPal</strong><span className="muted small block">Refunds at once</span></span>
                </label>
              </div>
              <p className="demo-note">Payment is simulated in this demo. No card details are collected.</p>
            </section>
          </form>
        </div>

        <aside className="summary card">
          <h2>Order summary</h2>
          <ul className="mini-lines">
            {cart.lines.map((l) => {
              const p = bySlug.get(l.slug);
              const q = quote?.lines.find((x) => x.slug === l.slug && x.size === l.size);
              return (
                <li key={`${l.slug}-${l.size}`}>
                  <span className="mini-img">{p && <img src={imageOf(p)} alt="" />}<span className="mini-qty">{l.qty}</span></span>
                  <span className="grow"><strong>{q?.name ?? p?.name}</strong><span className="muted small block">{q?.brand ?? p?.brand} · EU {l.size}</span></span>
                  <span>{q ? money(q.lineCents) : ''}</span>
                </li>
              );
            })}
          </ul>
          <PromoField quote={quote} email={customer ? null : quoteEmail} />
          {issues.map((x, k) => <p key={k} className="error-box">{x.message}</p>)}
          <ErrorNote message={quoteError} />
          {quote && <Totals quote={quote} />}
          <ErrorNote message={error} />
          <button type="submit" form="checkout-form" className="btn primary lg block" disabled={busy || (!customer && who === 'signin')}>
            {busy ? 'Placing order…' : quote ? `Place order · ${money(quote.totalCents)}` : 'Place order'}
          </button>
          {!customer && who === 'signin' && <p className="muted small center">Sign in above, or continue as a guest.</p>}
          <Link to="/cart" className="muted small center">Back to cart</Link>
        </aside>
      </div>
    </div>
  );
}

import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.ts';
import { useCart } from './cart-state.tsx';
import { errorMessage, imageOf, money, useAllProducts, useMeta, type Quote } from './lib.ts';
import { ErrorNote, Loading, useQuote } from './ui.tsx';

export default function Cart() {
  const cart = useCart();
  const meta = useMeta();
  const products = useAllProducts();
  const navigate = useNavigate();
  const promoCodes = cart.promoCode ? [cart.promoCode] : [];
  const { quote, error, loading } = useQuote(cart.lines, cart.country, promoCodes);

  if (!cart.lines.length) {
    return (
      <div className="page-narrow center-block">
        <h1>Your cart is empty</h1>
        <p className="muted">Find your next pair in the catalog.</p>
        <Link to="/catalog" className="btn primary lg">Shop the catalog</Link>
      </div>
    );
  }

  const bySlug = new Map(products?.map((p) => [p.slug, p]) ?? []);
  const lineIssues = (i: number) => quote?.issues.filter((x) => x.line === i) ?? [];
  const globalIssues = quote?.issues.filter((x) => x.line == null) ?? [];

  return (
    <div className="cart-page">
      <h1>Cart <span className="muted count-label">({cart.count} {cart.count === 1 ? 'item' : 'items'})</span></h1>
      <div className="checkout-layout">
        <section className="cart-lines">
          {cart.lines.map((l, i) => {
            const p = bySlug.get(l.slug);
            const q = quote?.lines.find((x) => x.slug === l.slug && x.size === l.size);
            return (
              <div key={`${l.slug}-${l.size}`} className="cart-line">
                <Link to={`/product/${l.slug}`} className="cart-line-img">
                  {p && <img src={imageOf(p)} alt="" width={1080} height={720} />}
                </Link>
                <div className="cart-line-info">
                  <div className="muted small">{q?.brand ?? p?.brand}</div>
                  <Link to={`/product/${l.slug}`} className="cart-line-name">{q?.name ?? p?.name ?? l.slug}</Link>
                  <div className="muted small">{p?.colour} · EU {l.size}</div>
                  {q && <div className="small">{money(q.unitCents)}{q.onSale && <span className="tag sale inline sm">Sale</span>}</div>}
                  {lineIssues(i).map((x, k) => <p key={k} className="error">{x.message}</p>)}
                  <div className="cart-line-actions">
                    <div className="qty" aria-label="Quantity">
                      <button type="button" onClick={() => cart.setQty(l.slug, l.size, l.qty - 1)} aria-label="Decrease quantity">−</button>
                      <span>{l.qty}</span>
                      <button type="button" onClick={() => cart.setQty(l.slug, l.size, l.qty + 1)} aria-label="Increase quantity">+</button>
                    </div>
                    <button type="button" className="link" onClick={() => cart.remove(l.slug, l.size)}>Remove</button>
                  </div>
                </div>
                <div className="cart-line-total">{q ? money(q.lineCents) : ''}</div>
              </div>
            );
          })}
        </section>

        <aside className="summary card">
          <h2>Summary</h2>
          <label>
            Deliver to
            <select value={cart.country ?? ''} onChange={(e) => cart.setCountry(e.target.value || null)}>
              <option value="">Choose a country</option>
              {meta?.countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </label>
          <PromoField quote={quote} />
          {globalIssues.map((x, k) => <p key={k} className="error-box">{x.message}</p>)}
          <ErrorNote message={error} />
          {quote ? <Totals quote={quote} /> : loading && <Loading label="Calculating…" />}
          <button type="button" className="btn primary lg block" onClick={() => navigate('/checkout')}>Checkout</button>
          <Link to="/catalog" className="muted small center">Continue shopping</Link>
        </aside>
      </div>
    </div>
  );
}

export function Totals({ quote }: { quote: Quote }) {
  return (
    <dl className="totals">
      <div><dt>Subtotal</dt><dd>{money(quote.subtotalCents)}</dd></div>
      {quote.discountCents > 0 && (
        <div className="discount"><dt>Discount{quote.promo?.applied ? ` (${quote.promo.code})` : ''}</dt><dd>{money(-quote.discountCents)}</dd></div>
      )}
      <div>
        <dt>
          Courier delivery
          {quote.deliveryBusinessDays != null && <span className="muted small block">{quote.deliveryBusinessDays} business days from dispatch</span>}
        </dt>
        <dd>{quote.deliveryCents === 0 ? 'Free' : money(quote.deliveryCents)}</dd>
      </div>
      <div className="grand"><dt>Total</dt><dd>{money(quote.totalCents)}</dd></div>
    </dl>
  );
}

/** One promo code field. The server decides whether a code applies and why not. */
export function PromoField({ quote, email }: { quote: Quote | null; email?: string | null }) {
  const cart = useCart();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function apply(e: FormEvent) {
    e.preventDefault();
    const code = draft.trim();
    if (!code) return;
    setError(null);
    if (!cart.promoCode) { cart.setPromoCode(code); setDraft(''); return; }
    // A code is already set: ask the server (it enforces one code per order) instead of replacing silently.
    setBusy(true);
    try {
      const q = await api<Quote>('/cart/quote', {
        method: 'POST', body: { lines: cart.lines, country: cart.country, promoCodes: [cart.promoCode, code], email: email || undefined },
      });
      if (q.promo && !q.promo.applied && q.promo.error) setError(q.promo.error.message);
      else { cart.setPromoCode(code); setDraft(''); }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const promo = quote?.promo;
  return (
    <div className="promo">
      <form className="promo-form" onSubmit={apply}>
        <label className="grow">
          Promo code
          <input value={draft} onChange={(e) => { setDraft(e.target.value); setError(null); }} placeholder="Enter code" autoCapitalize="characters" />
        </label>
        <button type="submit" className="btn" disabled={busy || !draft.trim()}>Apply</button>
      </form>
      {cart.promoCode && (
        <div className={`promo-chip${promo && !promo.applied ? ' bad' : ''}`}>
          <span>
            <strong>{cart.promoCode}</strong>{' '}
            {promo?.applied ? <span className="ok-text">applied</span> : promo?.error ? <span>not applied</span> : null}
          </span>
          <button type="button" className="link" onClick={() => { cart.setPromoCode(null); setError(null); }}>Remove</button>
        </div>
      )}
      {promo && !promo.applied && promo.error && <p className="error">{promo.error.message}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

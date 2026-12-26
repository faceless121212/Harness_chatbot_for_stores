// Small shared storefront components and hooks.
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';
import type { CartLine } from './cart-state.tsx';
import { errorMessage, imageOf, money, statusTone, type Product, type Quote } from './lib.ts';

export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  const pct = Math.max(0, Math.min(100, (value / 5) * 100));
  return (
    <span className="stars" style={{ fontSize: size }} aria-label={`${value.toFixed(1)} out of 5`} role="img">
      <span className="stars-bg">★★★★★</span>
      <span className="stars-fg" style={{ width: `${pct}%` }}>★★★★★</span>
    </span>
  );
}

export function Price({ price, sale, large }: { price: number; sale: number | null; large?: boolean }) {
  return (
    <span className={`price${large ? ' large' : ''}`}>
      {sale != null ? (
        <>
          <span className="price-sale">{money(sale)}</span>
          <s className="price-was">{money(price)}</s>
        </>
      ) : (
        <span>{money(price)}</span>
      )}
    </span>
  );
}

export function ProductCard({ p }: { p: Product }) {
  return (
    <Link to={`/product/${p.slug}`} className="product-card">
      <div className="product-card-media">
        <img src={imageOf(p, 'side')} alt={`${p.brand} ${p.name}, side view`} loading="lazy" width={1080} height={720} />
        {p.sale_price_cents != null && <span className="tag sale">Sale</span>}
      </div>
      <div className="product-card-body">
        <div className="product-card-brand">{p.brand}</div>
        <div className="product-card-name">{p.name}</div>
        <div className="product-card-colour">{p.colour}</div>
        <div className="product-card-foot">
          <Price price={p.price_cents} sale={p.sale_price_cents} />
          {p.rating != null && p.review_count > 0 && (
            <span className="product-card-rating">
              <Stars value={p.rating} size={12} /> <span className="muted small">{p.rating.toFixed(1)} ({p.review_count})</span>
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

export function Badge({ status, children }: { status: string; children: ReactNode }) {
  return <span className={`badge ${statusTone(status)}`}>{children}</span>;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="loading"><span className="spinner" aria-hidden /> {label}</div>;
}

export function ErrorNote({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return <p className="error-box" role="alert">{message}</p>;
}

/** Debounced server quote for the current cart. */
export function useQuote(lines: CartLine[], country: string | null, promoCodes: string[], email?: string | null) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const key = JSON.stringify({ lines, country, promoCodes, email: email ?? null });

  useEffect(() => {
    let live = true;
    if (!lines.length) { setQuote(null); setError(null); return; }
    setLoading(true);
    const t = setTimeout(() => {
      api<Quote>('/cart/quote', { method: 'POST', body: { lines, country, promoCodes, email: email || undefined } })
        .then((q) => { if (live) { setQuote(q); setError(null); } })
        .catch((e) => { if (live) { setError(errorMessage(e)); } })
        .finally(() => { if (live) setLoading(false); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { quote, error, loading };
}

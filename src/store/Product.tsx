import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, ApiRequestError } from '../api.ts';
import { useCart } from './cart-state.tsx';
import { useSession } from './session.tsx';
import { errorMessage, FIT_LABEL, fmtDate, type Fit, type ProductDetail } from './lib.ts';
import { ErrorNote, Loading, Price, Stars } from './ui.tsx';

const SIZES = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46];
const VIEW_LABEL: Record<string, string> = { side: 'Side', 'three-quarter': 'Three-quarter', sole: 'Sole' };
const FITS: Fit[] = ['runs_small', 'true_to_size', 'runs_large'];

export default function Product() {
  const { slug = '' } = useParams();
  const [data, setData] = useState<ProductDetail | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);

  const load = useCallback(() => {
    return api<ProductDetail>(`/catalog/products/${encodeURIComponent(slug)}`)
      .then((d) => { setData(d); setError(null); })
      .catch((e) => setError({ message: errorMessage(e), notFound: e instanceof ApiRequestError && e.status === 404 }));
  }, [slug]);

  useEffect(() => { setData(null); void load(); }, [load]);

  if (error) {
    return (
      <div className="page-narrow center-block">
        <h1>{error.notFound ? 'Product not found' : 'Something went wrong'}</h1>
        <p className="muted">{error.message}</p>
        <Link to="/catalog" className="btn primary">Back to catalog</Link>
      </div>
    );
  }
  if (!data) return <Loading />;
  return <ProductView key={data.product.slug} data={data} reload={load} />;
}

function ProductView({ data, reload }: { data: ProductDetail; reload: () => Promise<void> }) {
  const { product: p, reviews, fit, canReview } = data;
  const cart = useCart();
  const [imgIndex, setImgIndex] = useState(0);
  const [size, setSize] = useState<number | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [sizeHint, setSizeHint] = useState(false);

  const stockOf = (s: number) => p.sizes.find((x) => x.size === s)?.stock ?? 0;
  const selectedOut = size != null && stockOf(size) <= 0;
  const image = p.images[imgIndex] ?? p.images[0];

  function addToCart() {
    if (size == null) { setSizeHint(true); return; }
    cart.add(p.slug, size, 1);
    setAdded(`EU ${size}`);
  }

  const fitCounts = Object.fromEntries(FITS.map((f) => [f, fit.find((x) => x.fit === f)?.n ?? 0])) as Record<Fit, number>;
  const fitTotal = FITS.reduce((a, f) => a + fitCounts[f], 0);

  return (
    <div className="product-page">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link to="/catalog">Catalog</Link> <span>/</span>{' '}
        <Link to={`/catalog?brand=${p.brand_slug}`}>{p.brand}</Link> <span>/</span> <span className="muted">{p.name}</span>
      </nav>

      <div className="product-layout">
        <div className="gallery">
          <div className="gallery-main">
            {image && <img src={image.url} alt={`${p.brand} ${p.name}, ${VIEW_LABEL[image.view] ?? image.view} view`} width={1080} height={720} />}
          </div>
          <div className="gallery-thumbs" role="tablist" aria-label="Photos">
            {p.images.map((img, i) => (
              <button key={img.url} type="button" role="tab" aria-selected={i === imgIndex}
                className={`thumb${i === imgIndex ? ' active' : ''}`} onClick={() => setImgIndex(i)}>
                <img src={img.url} alt={`${VIEW_LABEL[img.view] ?? img.view} view`} width={1080} height={720} />
              </button>
            ))}
          </div>
        </div>

        <div className="buy-box">
          <Link to={`/catalog?brand=${p.brand_slug}`} className="buy-brand">{p.brand}</Link>
          <h1 className="buy-title">{p.name}</h1>
          <p className="muted buy-colour">{p.colour}</p>
          <div className="buy-meta">
            <Price price={p.price_cents} sale={p.sale_price_cents} large />
            {p.rating != null && p.review_count > 0 && (
              <a href="#reviews" className="buy-rating"><Stars value={p.rating} /> {p.rating.toFixed(1)} · {p.review_count} reviews</a>
            )}
          </div>
          {p.sale_price_cents != null && <span className="tag sale inline">On sale</span>}

          <div className="size-picker">
            <div className="size-picker-head">
              <span className="label-text">Select size (EU)</span>
              {size != null && <span className="muted small">{selectedOut ? `EU ${size} · out of stock` : `EU ${size}`}</span>}
            </div>
            <div className="size-grid">
              {SIZES.map((s) => {
                const out = stockOf(s) <= 0;
                return (
                  <button key={s} type="button"
                    className={`size-btn${out ? ' oos' : ''}${size === s ? ' selected' : ''}`}
                    aria-pressed={size === s} aria-disabled={out}
                    title={out ? 'Out of stock — get notified' : undefined}
                    onClick={() => { setSize(s); setSizeHint(false); setAdded(null); }}>
                    {s}
                  </button>
                );
              })}
            </div>
            {sizeHint && <p className="error">Please choose a size.</p>}
          </div>

          {selectedOut && size != null ? (
            <NotifyMe slug={p.slug} size={size} />
          ) : (
            <button type="button" className="btn primary lg block" onClick={addToCart}>Add to cart</button>
          )}
          {added && (
            <div className="notice added-notice">
              Added {p.name} in {added} to your cart. <Link to="/cart">View cart →</Link>
            </div>
          )}

          <ul className="buy-points">
            <li>Courier delivery · free from €100</li>
            <li>3 business days in the EU, 7 elsewhere</li>
          </ul>

          <div className="product-info">
            <h2>Description</h2>
            <p>{p.description}</p>
            <h2>Materials</h2>
            <p>{p.materials}</p>
          </div>
        </div>
      </div>

      <section id="reviews" className="reviews">
        <h2 className="section-title">Reviews</h2>
        <div className="reviews-layout">
          <div className="reviews-summary card">
            {p.rating != null && p.review_count > 0 ? (
              <>
                <div className="avg">
                  <span className="avg-num">{p.rating.toFixed(1)}</span>
                  <div><Stars value={p.rating} size={18} /><div className="muted small">{p.review_count} reviews</div></div>
                </div>
                <h3>Fit</h3>
                {FITS.map((f) => (
                  <div key={f} className="fit-row">
                    <span>{FIT_LABEL[f]}</span>
                    <span className="fit-bar"><span style={{ width: fitTotal ? `${(fitCounts[f] / fitTotal) * 100}%` : 0 }} /></span>
                    <span className="muted small">{fitCounts[f]}</span>
                  </div>
                ))}
              </>
            ) : (
              <p className="muted">No reviews yet.</p>
            )}
          </div>
          <div className="reviews-list">
            {canReview && <ReviewForm slug={p.slug} onDone={reload} />}
            {reviews.map((r) => (
              <article key={r.id} className="review">
                <div className="review-head">
                  <Stars value={r.rating} />
                  <span className="fit-pill">{FIT_LABEL[r.fit] ?? r.fit}</span>
                </div>
                <p>{r.text}</p>
                <div className="muted small">{r.author} · {fmtDate(r.created_at)}</div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function NotifyMe({ slug, size }: { slug: string; size: number }) {
  const { customer } = useSession();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(customer?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => { setOpen(false); setDone(false); setError(null); }, [size]);
  useEffect(() => { if (customer && !email) setEmail(customer.email); }, [customer, email]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api(`/catalog/products/${encodeURIComponent(slug)}/notify`, { method: 'POST', body: { size, email } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) return <div className="notice">Thanks — your request for EU {size} is saved. We'll note it when this size is back in stock.</div>;
  if (!open) {
    return (
      <div className="notify">
        <button type="button" className="btn primary lg block" disabled>Add to cart</button>
        <p className="muted small">EU {size} is out of stock. Leave your email to be notified when it's back.</p>
        <button type="button" className="btn lg block" onClick={() => setOpen(true)}>Notify me</button>
      </div>
    );
  }
  return (
    <form className="notify-form" onSubmit={submit}>
      <label>
        Email for EU {size}
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoFocus />
      </label>
      <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Notify me'}</button>
      <ErrorNote message={error} />
    </form>
  );
}

function ReviewForm({ slug, onDone }: { slug: string; onDone: () => Promise<void> }) {
  const [rating, setRating] = useState(0);
  const [fit, setFit] = useState<Fit | ''>('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await api(`/catalog/products/${encodeURIComponent(slug)}/reviews`, { method: 'POST', body: { rating, fit, text } });
      setDone(true); setRating(0); setFit(''); setText('');
      await onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) return <div className="notice">Thanks — your review is posted.</div>;
  return (
    <form className="card review-form" onSubmit={submit}>
      <h3>Write a review</h3>
      <div className="field">
        <span className="label-text">Rating</span>
        <div className="star-input" role="radiogroup" aria-label="Rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`}
              className={n <= rating ? 'on' : ''} onClick={() => setRating(n)}>★</button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="label-text">Fit</span>
        <div className="seg">
          {FITS.map((f) => (
            <label key={f} className={`seg-opt${fit === f ? ' on' : ''}`}>
              <input type="radio" name="fit" value={f} checked={fit === f} onChange={() => setFit(f)} />
              {FIT_LABEL[f]}
            </label>
          ))}
        </div>
      </div>
      <label>
        Your review
        <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="How do they wear, fit and feel?" />
      </label>
      <ErrorNote message={error} />
      <div><button type="submit" className="btn primary" disabled={busy}>{busy ? 'Posting…' : 'Post review'}</button></div>
    </form>
  );
}

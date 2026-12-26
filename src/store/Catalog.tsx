import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.ts';
import { errorMessage, useMeta, type Product } from './lib.ts';
import { ErrorNote, Loading, ProductCard } from './ui.tsx';

const SIZES = [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46];
const SORTS = [
  { value: '', label: 'Featured' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
];

export default function Catalog() {
  const meta = useMeta();
  const [params, setParams] = useSearchParams();
  const brands = (params.get('brand') ?? '').split(',').filter(Boolean);
  const size = params.get('size') ?? '';
  const min = params.get('min') ?? '';
  const max = params.get('max') ?? '';
  const sort = params.get('sort') ?? '';

  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [minDraft, setMinDraft] = useState(min);
  const [maxDraft, setMaxDraft] = useState(max);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => { setMinDraft(min); setMaxDraft(max); }, [min, max]);

  const query = params.toString();
  useEffect(() => {
    let live = true;
    setError(null);
    const q = new URLSearchParams();
    for (const k of ['brand', 'size', 'min', 'max', 'sort']) { const v = params.get(k); if (v) q.set(k, v); }
    api<{ products: Product[] }>(`/catalog/products${q.toString() ? `?${q}` : ''}`)
      .then((r) => live && setProducts(r.products))
      .catch((e) => live && setError(errorMessage(e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  }
  function toggleBrand(slug: string) {
    const set = new Set(brands);
    if (set.has(slug)) set.delete(slug); else set.add(slug);
    // keep the brand order stable (meta order)
    const ordered = (meta?.brands.map((b) => b.slug) ?? [...set]).filter((s) => set.has(s));
    update({ brand: ordered.join(',') || null });
  }
  function applyPrice() {
    const clean = (s: string) => (s.trim() && Number(s) >= 0 ? String(Number(s)) : null);
    update({ min: clean(minDraft), max: clean(maxDraft) });
  }
  const activeCount = brands.length + (size ? 1 : 0) + (min ? 1 : 0) + (max ? 1 : 0);
  const brandName = (slug: string) => meta?.brands.find((b) => b.slug === slug)?.name ?? slug;
  const title = brands.length === 1 ? brandName(brands[0]) : 'All sneakers';

  return (
    <div className="catalog">
      <div className="catalog-head">
        <div>
          <p className="eyebrow">Catalog</p>
          <h1>{title}</h1>
          {brands.length === 1 && meta && (
            <p className="muted">{meta.brands.find((b) => b.slug === brands[0])?.tagline}</p>
          )}
        </div>
        <div className="catalog-tools">
          <button type="button" className="btn filters-toggle" onClick={() => setFiltersOpen((o) => !o)} aria-expanded={filtersOpen}>
            Filters{activeCount ? ` (${activeCount})` : ''}
          </button>
          <label className="sort-label">
            <span className="sr-only">Sort</span>
            <select value={sort} onChange={(e) => update({ sort: e.target.value || null })}>
              {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="catalog-body">
        <aside className={`filters${filtersOpen ? ' open' : ''}`} aria-label="Filters">
          <div className="filter-group">
            <h3>Brand</h3>
            {meta?.brands.map((b) => (
              <label key={b.slug} className="check">
                <input type="checkbox" checked={brands.includes(b.slug)} onChange={() => toggleBrand(b.slug)} />
                <span>{b.name}</span>
                <span className="muted small">{b.category}</span>
              </label>
            ))}
          </div>
          <div className="filter-group">
            <h3>Size (EU)</h3>
            <p className="muted small hint">Shows models with this size in stock.</p>
            <div className="size-grid compact">
              {SIZES.map((s) => (
                <button key={s} type="button" className={`size-btn${size === String(s) ? ' selected' : ''}`}
                  aria-pressed={size === String(s)} onClick={() => update({ size: size === String(s) ? null : String(s) })}>
                  {s}
                </button>
              ))}
            </div>
          </div>
          <div className="filter-group">
            <h3>Price (€)</h3>
            <form className="price-range" onSubmit={(e) => { e.preventDefault(); applyPrice(); }}>
              <input type="number" inputMode="decimal" min={0} placeholder="Min" value={minDraft}
                onChange={(e) => setMinDraft(e.target.value)} onBlur={applyPrice} aria-label="Minimum price in euros" />
              <span className="muted">–</span>
              <input type="number" inputMode="decimal" min={0} placeholder="Max" value={maxDraft}
                onChange={(e) => setMaxDraft(e.target.value)} onBlur={applyPrice} aria-label="Maximum price in euros" />
              <button type="submit" className="btn sm">Go</button>
            </form>
            <p className="muted small hint">Uses the sale price when a model is on sale.</p>
          </div>
          {activeCount > 0 && (
            <button type="button" className="btn ghost clear-filters" onClick={() => setParams(sort ? { sort } : {}, { replace: true })}>
              Clear all filters
            </button>
          )}
        </aside>

        <section className="catalog-results">
          {activeCount > 0 && (
            <div className="chips">
              {brands.map((b) => (
                <button key={b} type="button" className="chip" onClick={() => toggleBrand(b)}>{brandName(b)} ×</button>
              ))}
              {size && <button type="button" className="chip" onClick={() => update({ size: null })}>EU {size} ×</button>}
              {min && <button type="button" className="chip" onClick={() => update({ min: null })}>From €{min} ×</button>}
              {max && <button type="button" className="chip" onClick={() => update({ max: null })}>Up to €{max} ×</button>}
            </div>
          )}
          <ErrorNote message={error} />
          {!products && !error && <Loading />}
          {products && (
            <>
              <p className="muted small result-count">{products.length} {products.length === 1 ? 'model' : 'models'}</p>
              {products.length === 0 ? (
                <div className="empty">
                  <p>No models match these filters.</p>
                  <button type="button" className="btn" onClick={() => setParams({}, { replace: true })}>Clear filters</button>
                </div>
              ) : (
                <div className="product-grid">
                  {products.map((p) => <ProductCard key={p.slug} p={p} />)}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

import { Link } from 'react-router-dom';
import { imageOf, useAllProducts, useMeta } from './lib.ts';
import { ProductCard } from './ui.tsx';

export default function Home() {
  const meta = useMeta();
  const products = useAllProducts();

  // Featured: on-sale models first, then the best rated; one per brand where possible.
  const featured = (() => {
    if (!products) return [];
    const ranked = [...products].sort((a, b) =>
      Number(b.sale_price_cents != null) - Number(a.sale_price_cents != null) || (b.rating ?? 0) - (a.rating ?? 0));
    const picked: typeof ranked = [];
    const brands = new Set<string>();
    for (const p of ranked) { if (!brands.has(p.brand_slug)) { picked.push(p); brands.add(p.brand_slug); } }
    for (const p of ranked) { if (picked.length >= 8) break; if (!picked.includes(p)) picked.push(p); }
    return picked.slice(0, 8);
  })();
  const heroProduct = products?.find((p) => p.brand_slug === 'ondra') ?? products?.[0];

  return (
    <div className="home">
      <section className="home-hero">
        <div className="home-hero-copy">
          <p className="eyebrow">New season · Prague</p>
          <h1>Sneakers, picked in Prague.</h1>
          <p className="lede">
            Five independent brands and thirty models — from canvas classics to trail grip.
            Delivered by courier across Europe, the UK and the US.
          </p>
          <div className="row hero-ctas">
            <Link to="/catalog" className="btn primary lg">Shop the catalog</Link>
            <Link to="/catalog?sort=price_asc" className="btn lg">Lowest prices</Link>
          </div>
          <ul className="hero-points">
            <li>Free delivery from €100</li>
            <li>Returns within 30 days</li>
            <li>EU 36–46</li>
          </ul>
        </div>
        <div className="home-hero-media">
          {heroProduct && (
            <Link to={`/product/${heroProduct.slug}`}>
              <img src={imageOf(heroProduct, 'three-quarter')} alt={`${heroProduct.brand} ${heroProduct.name}`} width={1080} height={720} />
              <span className="hero-caption">{heroProduct.brand} {heroProduct.name}</span>
            </Link>
          )}
        </div>
      </section>

      {meta && (
        <section className="brand-strip" aria-label="Brands">
          {meta.brands.map((b) => (
            <Link key={b.slug} to={`/catalog?brand=${b.slug}`} className="brand-tile" title={b.tagline}>
              <img src={b.logo_url} alt="" width={56} height={56} />
              <span>
                <strong>{b.name}</strong>
                <span className="muted small">{b.category}</span>
              </span>
            </Link>
          ))}
        </section>
      )}

      <section className="home-section">
        <div className="section-head">
          <h2>Featured</h2>
          <Link to="/catalog" className="link-arrow">View all models →</Link>
        </div>
        <div className="product-grid">
          {featured.map((p) => <ProductCard key={p.slug} p={p} />)}
        </div>
      </section>

      {meta && (
        <section className="home-section">
          <div className="section-head"><h2>Shop by brand</h2></div>
          <div className="brand-cards">
            {meta.brands.map((b) => (
              <Link key={b.slug} to={`/catalog?brand=${b.slug}`} className="brand-card">
                <img src={b.logo_url} alt="" width={72} height={72} />
                <strong>{b.name}</strong>
                <span className="muted small">{b.tagline}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

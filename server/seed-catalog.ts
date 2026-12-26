// Seeds brands, products, stock and reviews once, and links generated photos/logos on every start.
// Stock and reviews are deterministic (seeded by product slug), so a fresh database always looks the same.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { db, ROOT, tx } from './db.ts';
import { BRANDS, MODELS, SIZES, type Fit, type ModelData } from './catalog-data.ts';

const VIEWS = ['side', 'three-quarter', 'sole'] as const;
const MEDIA = path.join(ROOT, 'public', 'media');

function rng(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stockFor(m: ModelData): Map<number, number> {
  const r = rng(`stock:${m.slug}`);
  const limited = m.brand === 'ondra';
  const out = new Map<number, number>();
  for (const size of SIZES) {
    const edge = size <= 37 || size >= 45; // fewer pairs in edge sizes
    const zeroChance = limited ? 0.3 : edge ? 0.18 : 0.05;
    const max = limited ? 4 : edge ? 5 : 12;
    out.set(size, r() < zeroChance ? 0 : 1 + Math.floor(r() * max));
  }
  return out;
}

const AUTHORS = [
  'Tomáš K.', 'Anna M.', 'Lukas W.', 'Sophie B.', 'Jakub N.', 'Elena R.', 'Marco P.', 'Klára S.', 'Felix H.',
  'Zuzana P.', 'Oliver T.', 'Martina D.', 'Piotr Z.', 'Léa F.', 'Daniel V.', 'Ingrid L.', 'Matteo G.', 'Eva H.',
];

const PRAISE: Record<string, string[]> = {
  knotwork: [
    'Easy to wear with everything. I have worn them almost every day since they arrived.',
    'Comfortable straight out of the box, no break-in needed.',
    'Simple and well made. The sole feels sturdier than I expected for the price.',
    'Nice colour in real life, a bit warmer than in the photos.',
  ],
  northpace: [
    'Good cushioning on long runs, my legs feel fresher afterwards.',
    'Light and breathable. Did a half marathon in them without any blisters.',
    'Grip is fine on wet asphalt. The upper holds the foot well on corners.',
    'Comfortable from the first run. Took them straight to a 15 km session.',
  ],
  ondra: [
    'Great support when changing direction. Feels locked in on court.',
    'Looks even better in person. Happy I got a pair before they sold out.',
    'Grip on indoor courts is excellent. Cushioning is firm but responsive.',
    'Solid build quality. Wear them on court and off.',
  ],
  'morrow-lab': [
    'Beautiful leather and very clean look. Exactly what I wanted.',
    'Took a week to soften up, now they are the most comfortable shoes I own.',
    'Quality stitching, no glue marks. Worth the price.',
    'Minimal and smart. I wear them to the office with trousers.',
  ],
  tarnhill: [
    'Excellent grip in mud and on wet rock. Felt safe on steep descents.',
    'Comfortable on a full day of hiking in the Krkonoše mountains.',
    'Toe bumper saved me a few times on rocky trails. Very durable so far.',
    'Drains well after stream crossings and dries quickly.',
  ],
};

const COMPLAINTS = [
  'Laces are a bit short.',
  'The insole could be thicker.',
  'Took a few days for the heel to stop rubbing.',
  'A little warm on hot days.',
  'Delivery was quick, but the box was slightly dented.',
];

const FIT_NOTES: Record<Fit, string[]> = {
  runs_small: ['Runs small — I went half a size up and would recommend a full size.', 'Narrow and short, size up.'],
  true_to_size: ['True to size for me.', 'My usual size fits perfectly.'],
  runs_large: ['Runs large, I sized down one.', 'Roomy fit, consider going a size down.'],
};

function reviewsFor(m: ModelData) {
  const r = rng(`reviews:${m.slug}`);
  const pick = <T,>(arr: T[]) => arr[Math.floor(r() * arr.length)];
  const count = 2 + Math.floor(r() * 4); // 2–5 reviews
  const used = new Set<string>();
  const out: { author: string; rating: number; text: string; fit: Fit; createdAt: string }[] = [];
  for (let i = 0; i < count; i++) {
    let author = pick(AUTHORS);
    while (used.has(author)) author = pick(AUTHORS);
    used.add(author);
    // Most votes match the model's fit; some disagree.
    const roll = r();
    const fit: Fit = roll < 0.7 ? m.fit : roll < 0.9 ? 'true_to_size' : m.fit === 'runs_small' ? 'true_to_size' : 'runs_small';
    const rating = Math.min(5, Math.max(2, Math.round(4.3 + (r() - 0.6) * 2.4)));
    const parts = [pick(PRAISE[m.brand]), pick(FIT_NOTES[fit])];
    if (rating <= 4 && r() < 0.7) parts.push(pick(COMPLAINTS));
    const daysAgo = 5 + Math.floor(r() * 300);
    out.push({ author, rating, text: parts.join(' '), fit, createdAt: new Date(Date.UTC(2026, 11, 20) - daysAgo * 86400_000).toISOString() });
  }
  return out;
}

export function seedCatalog() {
  const hasBrands = (db.prepare('SELECT COUNT(*) AS n FROM brands').get() as { n: number }).n > 0;
  if (!hasBrands) {
    tx(() => {
      const insBrand = db.prepare('INSERT INTO brands (slug, name, category, tagline) VALUES (?, ?, ?, ?)');
      for (const b of BRANDS) insBrand.run(b.slug, b.name, b.category, b.tagline);
      const brandId = new Map((db.prepare('SELECT id, slug FROM brands').all() as { id: number; slug: string }[]).map((b) => [b.slug, b.id]));

      const insProduct = db.prepare(
        `INSERT INTO products (slug, brand_id, name, colour, description, materials, price_cents, sale_price_cents)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insSize = db.prepare('INSERT INTO product_sizes (product_id, size, stock) VALUES (?, ?, ?)');
      const insReview = db.prepare(
        'INSERT INTO reviews (product_id, author, rating, text, fit, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const m of MODELS) {
        const { lastInsertRowid } = insProduct.run(
          m.slug, brandId.get(m.brand)!, m.name, m.colour, m.description, m.materials,
          Math.round(m.price * 100), m.salePrice ? Math.round(m.salePrice * 100) : null,
        );
        const pid = Number(lastInsertRowid);
        for (const [size, stock] of stockFor(m)) insSize.run(pid, size, stock);
        for (const rv of reviewsFor(m)) insReview.run(pid, rv.author, rv.rating, rv.text, rv.fit, rv.createdAt);
      }
    });
    console.log(`[seed] catalog: ${BRANDS.length} brands, ${MODELS.length} products`);
  }
  syncMedia();
}

/** Link photos and logos that exist on disk (runs on every start, so newly generated images appear). */
export function syncMedia() {
  const upsertImage = db.prepare(
    `INSERT INTO product_images (product_id, view, url, position) VALUES (?, ?, ?, ?)
     ON CONFLICT(product_id, view) DO UPDATE SET url = excluded.url`,
  );
  const products = db.prepare('SELECT id, slug FROM products').all() as { id: number; slug: string }[];
  for (const p of products) {
    VIEWS.forEach((view, i) => {
      const file = `${p.slug}-${view}.webp`;
      if (existsSync(path.join(MEDIA, 'products', file))) upsertImage.run(p.id, view, `/media/products/${file}`, i);
    });
  }
  const setLogo = db.prepare('UPDATE brands SET logo_url = ? WHERE slug = ?');
  for (const b of BRANDS) {
    if (existsSync(path.join(MEDIA, 'brands', `${b.slug}.png`))) setLogo.run(`/media/brands/${b.slug}.png`, b.slug);
  }
}

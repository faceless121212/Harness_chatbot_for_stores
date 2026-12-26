// Customer-facing API: catalog, account, cart/checkout, orders, guest order lookup, chat, uploads.
import { Router, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { db, ROOT } from '../db.ts';
import { sessionUserId, startSession, endSession, parseCookies } from '../auth.ts';
import { COUNTRIES, RuleError } from '../rules.ts';
import * as store from '../store.ts';
import { enqueueAgentTurn } from '../agent/agent.ts';

export const shopRouter = Router();

function customerId(req: Request): number | null {
  const id = sessionUserId(req, 'customer');
  return id != null && store.getCustomer(id) ? id : null;
}
function requireCustomer(req: Request): number {
  const id = customerId(req);
  if (id == null) throw new RuleError('AUTH_REQUIRED', 'Please sign in.', undefined, 401);
  return id;
}
function guestToken(req: Request, res: Response): string {
  let t = parseCookies(req).lh_guest;
  if (!t) {
    t = randomBytes(16).toString('hex');
    res.cookie('lh_guest', t, { httpOnly: true, sameSite: 'lax', maxAge: 180 * 86400_000, path: '/' });
  }
  return t;
}

// --- Catalog -------------------------------------------------------------------------

shopRouter.get('/catalog/meta', (_req, res) => {
  res.json({
    brands: db.prepare('SELECT slug, name, category, tagline, logo_url FROM brands ORDER BY id').all(),
    countries: COUNTRIES,
    sizes: [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46],
  });
});

const productSelect = `
  SELECT p.id, p.slug, p.name, p.colour, p.description, p.materials, p.price_cents, p.sale_price_cents,
         COALESCE(p.sale_price_cents, p.price_cents) AS effective_cents,
         b.slug AS brand_slug, b.name AS brand, b.category AS brand_category,
         (SELECT ROUND(AVG(rating), 1) FROM reviews r WHERE r.product_id = p.id) AS rating,
         (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id) AS review_count
  FROM products p JOIN brands b ON b.id = p.brand_id`;

function images(productId: number) {
  return db.prepare('SELECT view, url FROM product_images WHERE product_id = ? ORDER BY position').all(productId);
}
function sizes(productId: number) {
  return db.prepare('SELECT size, stock FROM product_sizes WHERE product_id = ? ORDER BY size').all(productId) as { size: number; stock: number }[];
}

shopRouter.get('/catalog/products', (req, res) => {
  const brands = String(req.query.brand ?? '').split(',').filter(Boolean);
  const size = req.query.size ? Number(req.query.size) : null;
  const min = req.query.min ? Math.round(Number(req.query.min) * 100) : null;
  const max = req.query.max ? Math.round(Number(req.query.max) * 100) : null;
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (brands.length) { where.push(`b.slug IN (${brands.map(() => '?').join(',')})`); args.push(...brands); }
  if (size) { where.push('EXISTS (SELECT 1 FROM product_sizes s WHERE s.product_id = p.id AND s.size = ? AND s.stock > 0)'); args.push(size); }
  if (min != null) { where.push('COALESCE(p.sale_price_cents, p.price_cents) >= ?'); args.push(min); }
  if (max != null) { where.push('COALESCE(p.sale_price_cents, p.price_cents) <= ?'); args.push(max); }
  const order = req.query.sort === 'price_asc' ? 'effective_cents ASC' : req.query.sort === 'price_desc' ? 'effective_cents DESC' : 'p.id ASC';
  const rows = db.prepare(`${productSelect} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY ${order}`).all(...args) as { id: number }[];
  res.json({ products: rows.map((p) => ({ ...p, images: images(p.id), sizes: sizes(p.id) })) });
});

shopRouter.get('/catalog/products/:slug', (req, res) => {
  const p = db.prepare(`${productSelect} WHERE p.slug = ?`).get(String(req.params.slug)) as { id: number } | undefined;
  if (!p) throw new RuleError('PRODUCT_NOT_FOUND', 'This product does not exist.', undefined, 404);
  const reviews = db.prepare('SELECT id, author, rating, text, fit, created_at FROM reviews WHERE product_id = ? ORDER BY created_at DESC').all(p.id);
  const fit = db.prepare('SELECT fit, COUNT(*) AS n FROM reviews WHERE product_id = ? GROUP BY fit').all(p.id);
  const cid = customerId(req);
  const canReview = cid != null && !!db.prepare(`SELECT 1 FROM orders o JOIN order_items i ON i.order_id = o.id
      WHERE o.customer_id = ? AND o.status = 'delivered' AND i.product_id = ? LIMIT 1`).get(cid, p.id);
  res.json({ product: { ...p, images: images(p.id), sizes: sizes(p.id) }, reviews, fit, canReview });
});

shopRouter.post('/catalog/products/:slug/reviews', (req, res) => {
  res.json(store.postReview(requireCustomer(req), String(req.params.slug), req.body ?? {}));
});

shopRouter.post('/catalog/products/:slug/notify', (req, res) => {
  res.json(store.requestNotify(String(req.params.slug), Number(req.body?.size), String(req.body?.email ?? '')));
});

// --- Account (no password recovery, §3) ----------------------------------------------------

shopRouter.post('/account/register', (req, res) => {
  const c = store.registerCustomer(req.body?.email, req.body?.password, req.body?.name);
  startSession(res, 'customer', c.id);
  res.json({ customer: c });
});
shopRouter.post('/account/login', (req, res) => {
  const c = store.authenticateCustomer(req.body?.email, req.body?.password);
  startSession(res, 'customer', c.id);
  res.json({ customer: c });
});
shopRouter.post('/account/logout', (req, res) => {
  endSession(req, res, 'customer');
  res.json({ ok: true });
});
shopRouter.get('/account/me', (req, res) => {
  const id = customerId(req);
  res.json({ customer: id != null ? store.getCustomer(id) : null });
});

// --- Cart and checkout ------------------------------------------------------------------------

shopRouter.post('/cart/quote', (req, res) => {
  const cid = customerId(req);
  const email = cid != null ? store.getCustomer(cid)!.email : req.body?.email ?? null;
  res.json(store.quote({ lines: req.body?.lines ?? [], country: req.body?.country ?? null, promoCodes: req.body?.promoCodes ?? [], identity: { customerId: cid, email } }));
});

shopRouter.post('/orders', (req, res) => {
  const cid = customerId(req);
  const actor: store.Actor = cid != null ? { kind: 'customer', customerId: cid } : { kind: 'guest', email: String(req.body?.email ?? '') };
  const order = store.placeOrder(actor, req.body ?? {});
  res.json({ order: store.orderView(order.id) });
});

// --- Customer orders --------------------------------------------------------------------------

const me = (req: Request): store.Actor => ({ kind: 'customer', customerId: requireCustomer(req) });

shopRouter.get('/account/orders', (req, res) => {
  res.json({ orders: store.ordersForCustomer(requireCustomer(req)) });
});
shopRouter.get('/account/orders/:number', (req, res) => {
  res.json({ order: store.orderView(store.orderFor(me(req), String(req.params.number)).id) });
});
shopRouter.post('/account/orders/:number/cancel', (req, res) => {
  const r = store.cancel(me(req), String(req.params.number), req.body?.itemIds);
  res.json({ ...r, order: store.orderView(r.order.id) });
});
shopRouter.post('/account/orders/:number/returns', (req, res) => {
  const r = store.createReturn(me(req), String(req.params.number), req.body?.itemIds ?? [], String(req.body?.method ?? ''));
  res.json({ return: r });
});
shopRouter.post('/account/orders/:number/lost', (req, res) => {
  const r = store.declareLost(me(req), String(req.params.number));
  res.json({ ...r, order: store.orderView(r.order.id) });
});
shopRouter.post('/account/orders/:number/claims', (req, res) => {
  res.json({ ticket: store.publicTicketView(store.createClaim(me(req), String(req.params.number), req.body ?? {}).id) });
});
shopRouter.get('/account/tickets', (req, res) => {
  const ids = db.prepare('SELECT id FROM tickets WHERE customer_id = ? ORDER BY id DESC').all(requireCustomer(req)) as { id: number }[];
  res.json({ tickets: ids.map((t) => store.publicTicketView(t.id)) });
});

// --- Guest order lookup (D13): view, start a return, report a problem. Cancelling is support-only. ---

const guest = (req: Request): store.Actor => ({ kind: 'guest', email: String(req.body?.email ?? '') });

shopRouter.post('/guest/lookup', (req, res) => {
  res.json({ order: store.orderView(store.orderFor(guest(req), String(req.body?.number ?? '')).id) });
});
shopRouter.post('/guest/orders/:number/cancel', (req, res) => {
  const r = store.cancel(guest(req), String(req.params.number), req.body?.itemIds);
  res.json(r);
});
shopRouter.post('/guest/orders/:number/returns', (req, res) => {
  res.json({ return: store.createReturn(guest(req), String(req.params.number), req.body?.itemIds ?? [], String(req.body?.method ?? '')) });
});
shopRouter.post('/guest/orders/:number/lost', (req, res) => {
  res.json(store.declareLost(guest(req), String(req.params.number)));
});
shopRouter.post('/guest/orders/:number/claims', (req, res) => {
  res.json({ ticket: store.publicTicketView(store.createClaim(guest(req), String(req.params.number), req.body ?? {}, guestToken(req, res)).id) });
});

// --- Support chat (§7, D20) -------------------------------------------------------------------------

function chatIdentity(req: Request, res: Response): store.ChatIdentity {
  const cid = customerId(req);
  return cid != null ? { customerId: cid } : { guestToken: guestToken(req, res), email: req.body?.email ?? null };
}
shopRouter.get('/chat', (req, res) => {
  const t = store.openTicketFor(chatIdentity(req, res));
  res.json({ ticket: t ? store.publicTicketView(t.id) : null, signedIn: customerId(req) != null });
});
shopRouter.post('/chat/messages', (req, res) => {
  const t = store.sendChatMessage(chatIdentity(req, res), req.body?.body, req.body?.attachments ?? []);
  // The support agent answers first, in the background; the widget polls and shows "typing" meanwhile.
  if (t.handled_by === 'agent') void enqueueAgentTurn(t.id).catch((e) => console.error('[agent] turn failed', e));
  res.json({ ticket: store.publicTicketView(t.id) });
});

// --- Photo uploads (claims and chat) -------------------------------------------------------------------

const UPLOADS = path.join(ROOT, 'public', 'media', 'uploads');
shopRouter.post('/uploads', (req, res) => {
  const m = /^data:(image\/(png|jpeg|webp));base64,(.+)$/.exec(String(req.body?.dataUrl ?? ''));
  if (!m) throw new RuleError('UPLOAD_INVALID', 'Please upload a PNG, JPEG or WebP photo.');
  const buf = Buffer.from(m[3], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new RuleError('UPLOAD_TOO_LARGE', 'Photos can be at most 5 MB.');
  mkdirSync(UPLOADS, { recursive: true });
  const name = `${randomBytes(12).toString('hex')}.${m[2] === 'jpeg' ? 'jpg' : m[2]}`;
  writeFileSync(path.join(UPLOADS, name), buf);
  res.json({ url: `/media/uploads/${name}` });
});

// Shared test fixture: a fresh in-memory store (npm test sets LACEHOUSE_DB=:memory:), one per test file.
import { seed } from '../server/seed.ts';
import { seedCatalog } from '../server/seed-catalog.ts';
import { db } from '../server/db.ts';
import { clock } from '../server/clock.ts';
import { pragueTime } from '../server/calendar.ts';
import * as store from '../server/store.ts';
import { RuleError } from '../server/rules.ts';

if (process.env.LACEHOUSE_DB !== ':memory:') {
  throw new Error('Run tests with `npm test` (uses an in-memory database, never the dev database).');
}
const log = console.log;
console.log = () => {};
seed();
seedCatalog();
console.log = log;

export { db, clock, store, RuleError };
export const staffId = (db.prepare('SELECT id FROM staff_users LIMIT 1').get() as { id: number }).id;
export const staff: store.Actor = { kind: 'staff', staffId };

let n = 0;
export function customer(name = 'Test Customer') {
  return store.registerCustomer(`t${++n}-${Date.now()}@lacehouse.test`, 'test-password-1', name);
}
export const actor = (c: { id: number }): store.Actor => ({ kind: 'customer', customerId: c.id });
export const guest = (email: string): store.Actor => ({ kind: 'guest', email });

/** Prague wall-clock time. */
export const at = (date: string, h = 10, mi = 0) => pragueTime(date, h, mi);
export const setClock = (date: string, h = 10, mi = 0) => clock.setTo(at(date, h, mi));

export function stock(slug: string, size: number, n = 20) {
  const p = db.prepare('SELECT id FROM products WHERE slug = ?').get(slug) as { id: number };
  store.setStock(p.id, size, n);
}

export function order(a: store.Actor, items: { slug: string; size?: number; qty?: number }[], opts: {
  country?: string; payment?: 'card' | 'paypal'; promo?: string | string[]; placedAt?: Date; shippedAt?: Date; deliveredAt?: Date; email?: string;
} = {}) {
  for (const i of items) stock(i.slug, i.size ?? 42);
  const o = store.placeOrder(a, {
    lines: items.map((i) => ({ slug: i.slug, size: i.size ?? 42, qty: i.qty ?? 1 })),
    country: opts.country ?? 'CZ', name: 'Test Person', addressLine: 'Street 1', city: 'Praha', postalCode: '11000',
    email: opts.email ?? (a.kind === 'guest' ? a.email : undefined), paymentMethod: opts.payment ?? 'card',
    promoCodes: opts.promo == null ? [] : Array.isArray(opts.promo) ? opts.promo : [opts.promo], at: opts.placedAt,
  });
  if (opts.shippedAt || opts.deliveredAt) store.markShipped(o.id, opts.shippedAt ?? opts.placedAt);
  if (opts.deliveredAt) store.markDelivered(o.id, opts.deliveredAt);
  return o;
}
export const itemIds = (orderId: number) => store.orderView(orderId).items.map((i) => i.id);

let pc = 0;
export function promo(fields: Partial<{ type: string; value: number; min_subtotal_cents: number; valid_from: string; valid_to: string;
  total_limit: number; per_customer_limit: number; first_order_only: number; excludes_sale: number; personal_customer_id: number }>) {
  const code = `T${++pc}${Date.now() % 100000}`;
  db.prepare(`INSERT INTO promo_codes (code, type, value, min_subtotal_cents, valid_from, valid_to, total_limit, per_customer_limit,
    first_order_only, excludes_sale, personal_customer_id, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`).run(
    code, fields.type ?? 'percent', fields.value ?? 10, fields.min_subtotal_cents ?? null, fields.valid_from ?? null, fields.valid_to ?? null,
    fields.total_limit ?? null, fields.per_customer_limit ?? null, fields.first_order_only ?? 0, fields.excludes_sale ?? 0,
    fields.personal_customer_id ?? null, new Date().toISOString());
  return code;
}

/** Runs fn and returns the RuleError code it threw, or null if it was allowed. */
export function codeOf(fn: () => unknown): string | null {
  try { fn(); return null; } catch (e) { if (e instanceof RuleError) return e.code; throw e; }
}
/** The quote's promo outcome: null when applied, else the refusal code. */
export function promoOutcome(lines: { slug: string; size?: number }[], codes: string | string[], identity: store.Identity, now?: Date): string | null {
  const q = store.quote({ lines: lines.map((l) => ({ slug: l.slug, size: l.size ?? 42, qty: 1 })), country: 'CZ',
    promoCodes: Array.isArray(codes) ? codes : [codes], identity, at: now });
  return q.promo?.applied ? null : q.promo?.error?.code ?? 'NO_PROMO';
}
export const refundSum = (orderId: number) => store.refundedCents(orderId);

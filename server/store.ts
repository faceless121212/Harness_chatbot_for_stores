// Store actions. Every action reads time from the store clock and enforces rules from rules.ts.
// The API routes, the staff panel, the scenario tool and (later) the support agent all call these functions,
// so a rule is enforced the same way whoever acts.

import { randomBytes } from 'node:crypto';
import { db, tx } from './db.ts';
import { clock } from './clock.ts';
import { addBusinessDays, addDays, formatDate, pragueDate } from './calendar.ts';
import { hashPassword, verifyPassword } from './auth.ts';
import {
  RuleError, eur, country, brandShipsTo, assertBrandShipsTo, deliveryBusinessDays, deliveryFee,
  expectedDeliveryDate, assertCourierAndPayment, assertPromoApplies, promoDiscount, allocateDiscount,
  assertCanCancel, assertReturnable, returnLastDay, refundCompletesAt, assertCanDeclareLost, lostEligibleFrom,
  transitDamageIsLate, CLAIM_TYPES, CLAIM_ANSWER_DAYS, COURIER_RETURN_FEE_CENTS,
  type Actor, type PromoCode, type ClaimType,
} from './rules.ts';

export { RuleError, type Actor };

const notFound = (what = 'Not found.') => new RuleError('NOT_FOUND', what, undefined, 404);

// --- Time-based events (§13) -------------------------------------------------------

/** Completes card refunds whose time has come. Called on every request and before every check. */
export function settleDue() {
  db.prepare(`UPDATE refunds SET status = 'completed', completed_at = completes_at
              WHERE status = 'pending' AND completes_at <= ?`).run(clock.iso());
}

// --- Customers ---------------------------------------------------------------------

export type Customer = { id: number; email: string; name: string };

export function registerCustomer(email: string, password: string, name: string, scenarioRunId?: number): Customer {
  email = String(email ?? '').trim().toLowerCase();
  name = String(name ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RuleError('EMAIL_INVALID', 'Please enter a valid email address.');
  if (String(password ?? '').length < 8) throw new RuleError('PASSWORD_TOO_SHORT', 'Use at least 8 characters for your password.');
  if (!name) throw new RuleError('NAME_REQUIRED', 'Please enter your name.');
  if (db.prepare('SELECT 1 FROM customers WHERE email = ?').get(email)) {
    throw new RuleError('EMAIL_TAKEN', 'An account with this email already exists. Please sign in.');
  }
  const r = db.prepare('INSERT INTO customers (email, name, password_hash, created_at, scenario_run_id) VALUES (?, ?, ?, ?, ?)')
    .run(email, name, hashPassword(password), clock.iso(), scenarioRunId ?? null);
  return { id: Number(r.lastInsertRowid), email, name };
}

export function authenticateCustomer(email: string, password: string): Customer {
  const row = db.prepare('SELECT id, email, name, password_hash FROM customers WHERE email = ?')
    .get(String(email ?? '').trim().toLowerCase()) as (Customer & { password_hash: string }) | undefined;
  if (!row || !verifyPassword(String(password ?? ''), row.password_hash)) {
    throw new RuleError('LOGIN_FAILED', 'Email or password is incorrect.', undefined, 401);
  }
  return { id: row.id, email: row.email, name: row.name };
}

export function getCustomer(id: number): Customer | null {
  return (db.prepare('SELECT id, email, name FROM customers WHERE id = ?').get(id) as Customer) ?? null;
}

// --- Catalog lookups -----------------------------------------------------------------

type ProductRow = {
  id: number; slug: string; name: string; colour: string; price_cents: number; sale_price_cents: number | null;
  brand_slug: string; brand_name: string;
};

function product(idOrSlug: number | string): ProductRow {
  const row = db.prepare(`
    SELECT p.id, p.slug, p.name, p.colour, p.price_cents, p.sale_price_cents, b.slug AS brand_slug, b.name AS brand_name
    FROM products p JOIN brands b ON b.id = p.brand_id
    WHERE ${typeof idOrSlug === 'number' ? 'p.id' : 'p.slug'} = ?`).get(idOrSlug) as ProductRow | undefined;
  if (!row) throw new RuleError('PRODUCT_NOT_FOUND', 'This product does not exist.', undefined, 404);
  return row;
}

function stockOf(productId: number, size: number): number {
  const r = db.prepare('SELECT stock FROM product_sizes WHERE product_id = ? AND size = ?').get(productId, size) as { stock: number } | undefined;
  return r?.stock ?? 0;
}

// --- Quote and checkout (§4, §5.1, §5.2) -----------------------------------------------

export type CartLine = { productId?: number; slug?: string; size: number; qty: number };
export type Identity = { customerId?: number | null; email?: string | null };

export type Quote = {
  lines: { productId: number; slug: string; name: string; brand: string; brandSlug: string; size: number; qty: number;
    unitCents: number; onSale: boolean; lineCents: number }[];
  subtotalCents: number;
  discountCents: number;
  deliveryCents: number;
  totalCents: number;
  deliveryBusinessDays: number | null;
  promo: { code: string; applied: boolean; type?: string; error?: { code: string; message: string } } | null;
  issues: { code: string; message: string; line?: number }[];
};

function findPromo(code: string): PromoCode | undefined {
  return db.prepare('SELECT * FROM promo_codes WHERE code = ?').get(code.trim()) as PromoCode | undefined;
}

function promoFacts(code: PromoCode, identity: Identity, subtotal: number, eligible: number, now: Date) {
  const email = identity.email?.toLowerCase() ?? null;
  const cid = identity.customerId ?? -1;
  const totalUses = (db.prepare('SELECT COUNT(*) AS n FROM promo_usages WHERE promo_code_id = ?').get(code.id) as { n: number }).n;
  const usesByCustomer = (db.prepare(
    'SELECT COUNT(*) AS n FROM promo_usages WHERE promo_code_id = ? AND (email = ? OR customer_id = ?)',
  ).get(code.id, email ?? '', cid) as { n: number }).n;
  const priorOrders = (db.prepare(
    "SELECT COUNT(*) AS n FROM orders WHERE (email = ? OR customer_id = ?) AND status != 'cancelled'",
  ).get(email ?? '', cid) as { n: number }).n;
  const owner = code.personal_customer_id != null
    ? (db.prepare('SELECT email FROM customers WHERE id = ?').get(code.personal_customer_id) as { email: string } | undefined)?.email ?? null
    : null;
  return { now, subtotalCents: subtotal, eligibleSubtotalCents: eligible, totalUses, usesByCustomer, priorOrders,
    personalOwnerEmail: owner, buyerEmail: email };
}

export function quote(input: { lines: CartLine[]; country?: string | null; promoCodes?: string[]; identity?: Identity; at?: Date }): Quote {
  const now = input.at ?? clock.now();
  const issues: Quote['issues'] = [];
  const lines: Quote['lines'] = [];
  const wanted = new Map<string, number>();

  (input.lines ?? []).forEach((l, i) => {
    let p: ProductRow;
    try { p = product(l.productId ?? l.slug ?? ''); } catch {
      issues.push({ code: 'PRODUCT_NOT_FOUND', message: 'This product is no longer available. Please remove it from your cart.', line: i });
      return;
    }
    const size = Number(l.size), qty = Math.floor(Number(l.qty));
    if (!(size >= 36 && size <= 46)) { issues.push({ code: 'SIZE_INVALID', message: 'Please choose a size between EU 36 and 46.', line: i }); return; }
    if (!(qty >= 1)) { issues.push({ code: 'QTY_INVALID', message: 'Quantity must be at least 1.', line: i }); return; }
    const key = `${p.id}:${size}`;
    wanted.set(key, (wanted.get(key) ?? 0) + qty);
    if (wanted.get(key)! > stockOf(p.id, size)) {
      issues.push({ code: 'OUT_OF_STOCK', message: `${p.brand_name} ${p.name} in EU ${size} is out of stock${stockOf(p.id, size) ? ` (only ${stockOf(p.id, size)} left)` : ''}.`, line: i });
    }
    const unit = p.sale_price_cents ?? p.price_cents;
    lines.push({ productId: p.id, slug: p.slug, name: p.name, brand: p.brand_name, brandSlug: p.brand_slug, size, qty,
      unitCents: unit, onSale: p.sale_price_cents != null, lineCents: unit * qty });
  });

  let deliveryDays: number | null = null;
  if (input.country) {
    try {
      deliveryDays = deliveryBusinessDays(input.country);
      for (const l of lines) {
        if (!brandShipsTo(l.brandSlug, input.country)) {
          try { assertBrandShipsTo(l.brandSlug, l.brand, input.country); } catch (e) {
            const err = e as RuleError;
            if (!issues.some((x) => x.code === err.code)) issues.push({ code: err.code, message: err.message });
          }
        }
      }
    } catch (e) {
      const err = e as RuleError;
      issues.push({ code: err.code, message: err.message });
    }
  }

  const subtotal = lines.reduce((a, l) => a + l.lineCents, 0);
  let discount = 0;
  let freeShipping = false;
  let promo: Quote['promo'] = null;
  const codes = (input.promoCodes ?? []).map((c) => String(c).trim()).filter(Boolean);
  if (codes.length > 1) {
    promo = { code: codes.join(', '), applied: false, error: { code: 'ONE_CODE_PER_ORDER', message: 'Only one code per order. Remove the current code first.' } };
  } else if (codes.length === 1) {
    const code = findPromo(codes[0]);
    if (!code) {
      promo = { code: codes[0], applied: false, error: { code: 'PROMO_NOT_FOUND', message: 'This code does not exist.' } };
    } else {
      const eligible = lines.reduce((a, l) => a + (code.excludes_sale && l.onSale ? 0 : l.lineCents), 0);
      try {
        assertPromoApplies(code, promoFacts(code, input.identity ?? {}, subtotal, eligible, now));
        discount = promoDiscount(code, eligible);
        freeShipping = code.type === 'free_shipping';
        promo = { code: code.code, applied: true, type: code.type };
      } catch (e) {
        if (!(e instanceof RuleError)) throw e;
        promo = { code: code.code, applied: false, type: code.type, error: { code: e.code, message: e.message } };
      }
    }
  }
  const delivery = lines.length ? deliveryFee(subtotal - discount, freeShipping) : 0;
  return { lines, subtotalCents: subtotal, discountCents: discount, deliveryCents: delivery,
    totalCents: subtotal - discount + delivery, deliveryBusinessDays: deliveryDays, promo, issues };
}

export type CheckoutInput = {
  lines: CartLine[];
  country: string;
  name: string;
  addressLine: string;
  city: string;
  postalCode: string;
  phone?: string;
  email?: string;                 // required for guests; customers use their account email
  paymentMethod: string;
  deliveryMethod?: string;
  promoCodes?: string[];
  at?: Date;                      // scenario builders only: place the order at a past store time
  scenarioRunId?: number;
};

export function placeOrder(actor: Actor, input: CheckoutInput) {
  const now = input.at ?? clock.now();
  assertCourierAndPayment(input.deliveryMethod, input.paymentMethod);
  country(input.country);
  let customerId: number | null = null;
  let email: string;
  if (actor.kind === 'customer') {
    const c = getCustomer(actor.customerId);
    if (!c) throw notFound();
    customerId = c.id;
    email = c.email;
  } else if (actor.kind === 'guest') {
    email = String(input.email ?? actor.email ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RuleError('EMAIL_INVALID', 'Please enter a valid email address.');
  } else {
    throw new RuleError('FORBIDDEN', 'Staff cannot place orders.', undefined, 403);
  }
  for (const [k, v] of Object.entries({ name: input.name, addressLine: input.addressLine, city: input.city, postalCode: input.postalCode })) {
    if (!String(v ?? '').trim()) throw new RuleError('ADDRESS_INCOMPLETE', 'Please fill in your full delivery address.', { field: k });
  }
  if (!input.lines?.length) throw new RuleError('CART_EMPTY', 'Your cart is empty.');

  const q = quote({ lines: input.lines, country: input.country, promoCodes: input.promoCodes, identity: { customerId, email }, at: now });
  if (q.issues.length) {
    const first = q.issues[0];
    throw new RuleError(first.code, first.message, { issues: q.issues });
  }
  if (q.promo && !q.promo.applied) throw new RuleError(q.promo.error!.code, q.promo.error!.message);
  const code = q.promo?.applied ? findPromo(q.promo.code)! : null;

  return tx(() => {
    const r = db.prepare(`
      INSERT INTO orders (number, customer_id, email, name, phone, address_line, city, postal_code, country, payment_method,
        status, subtotal_cents, discount_cents, delivery_cents, total_cents, promo_code_id, placed_at, scenario_run_id)
      VALUES ('pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'placed', ?, ?, ?, ?, ?, ?, ?)`).run(
      customerId, email, input.name.trim(), String(input.phone ?? '').trim(), input.addressLine.trim(), input.city.trim(),
      input.postalCode.trim(), input.country, input.paymentMethod, q.subtotalCents, q.discountCents, q.deliveryCents,
      q.totalCents, code?.id ?? null, now.toISOString(), input.scenarioRunId ?? null,
    );
    const orderId = Number(r.lastInsertRowid);
    const number = `LH-${100000 + orderId}`;
    db.prepare('UPDATE orders SET number = ? WHERE id = ?').run(number, orderId);

    // One row per pair; the discount is spread over eligible pairs (D7).
    const units = q.lines.flatMap((l) => Array.from({ length: l.qty }, () => l));
    const shares = allocateDiscount(
      units.map((u) => ({ eligible: !!code && code.type !== 'free_shipping' && !(code.excludes_sale && u.onSale), cents: u.unitCents })),
      q.discountCents,
    );
    const insItem = db.prepare('INSERT INTO order_items (order_id, product_id, size, unit_price_cents, on_sale, discount_cents) VALUES (?, ?, ?, ?, ?, ?)');
    const decStock = db.prepare('UPDATE product_sizes SET stock = stock - 1 WHERE product_id = ? AND size = ? AND stock > 0');
    units.forEach((u, i) => {
      insItem.run(orderId, u.productId, u.size, u.unitCents, u.onSale ? 1 : 0, shares[i]);
      if (decStock.run(u.productId, u.size).changes !== 1) throw new RuleError('OUT_OF_STOCK', `EU ${u.size} just sold out.`);
    });
    if (code) {
      db.prepare('INSERT INTO promo_usages (promo_code_id, order_id, email, customer_id, used_at) VALUES (?, ?, ?, ?, ?)')
        .run(code.id, orderId, email, customerId, now.toISOString());
    }
    return orderRow(orderId);
  });
}

// --- Orders ---------------------------------------------------------------------------

export type OrderRow = {
  id: number; number: string; customer_id: number | null; email: string; name: string; phone: string;
  address_line: string; city: string; postal_code: string; country: string; payment_method: 'card' | 'paypal';
  status: 'placed' | 'shipped' | 'delivered' | 'lost' | 'cancelled'; subtotal_cents: number; discount_cents: number;
  delivery_cents: number; total_cents: number; promo_code_id: number | null; placed_at: string; shipped_at: string | null;
  expected_delivery_date: string | null; delivered_at: string | null; lost_at: string | null; cancelled_at: string | null;
};
type ItemRow = { id: number; order_id: number; product_id: number; size: number; unit_price_cents: number; on_sale: number;
  discount_cents: number; status: 'active' | 'cancelled' | 'returning' | 'returned' };

export function orderRow(id: number): OrderRow {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(id) as OrderRow | undefined;
  if (!o) throw notFound('Order not found.');
  return o;
}

/** Loads an order the actor may see. Customers see their own, guests need number + email, staff see all. */
export function orderFor(actor: Actor, ref: number | string): OrderRow {
  const o = (typeof ref === 'number'
    ? db.prepare('SELECT * FROM orders WHERE id = ?').get(ref)
    : db.prepare('SELECT * FROM orders WHERE number = ?').get(String(ref).trim().toUpperCase())) as OrderRow | undefined;
  if (!o) throw notFound('Order not found.');
  if (actor.kind === 'customer' && o.customer_id !== actor.customerId) throw notFound('Order not found.');
  if (actor.kind === 'guest' && o.email.toLowerCase() !== actor.email.trim().toLowerCase()) throw notFound('Order not found.');
  return o;
}

function items(orderId: number): ItemRow[] {
  return db.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(orderId) as ItemRow[];
}

export function refundedCents(orderId: number): number {
  return (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM refunds WHERE order_id = ?').get(orderId) as { s: number }).s;
}
export const remainingCents = (o: OrderRow) => o.total_cents - refundedCents(o.id);

/** Creates a refund to the original payment method. Never exceeds what is left of the amount paid (D25). */
function createRefund(o: OrderRow, wantedCents: number, source: 'cancellation' | 'return' | 'lost' | 'compensation',
  opts: { reason?: string; returnId?: number; staffId?: number } = {}) {
  const now = clock.now();
  const remaining = remainingCents(o);
  const amount = Math.min(wantedCents, remaining);
  const note = amount < wantedCents
    ? `Reduced from ${eur(wantedCents)} to ${eur(amount)}: a refund cannot exceed what is left of the amount paid.`
    : null;
  if (amount <= 0) return { amount: 0, note };
  const completes = refundCompletesAt(o.payment_method, now);
  const completed = completes <= now;
  db.prepare(`INSERT INTO refunds (order_id, amount_cents, method, source, status, reason, note, return_id, staff_id, created_at, completes_at, completed_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    o.id, amount, o.payment_method, source, completed ? 'completed' : 'pending', opts.reason ?? null, note,
    opts.returnId ?? null, opts.staffId ?? null, now.toISOString(), completes.toISOString(), completed ? now.toISOString() : null,
  );
  return { amount, note };
}

export function markShipped(orderId: number, at?: Date) {
  const o = orderRow(orderId);
  if (o.status !== 'placed') throw new RuleError('ORDER_NOT_PLACED', `Only placed orders can be shipped (this one is ${o.status}).`);
  if (!items(orderId).some((i) => i.status === 'active')) throw new RuleError('ORDER_EMPTY', 'Every item is cancelled.');
  const when = at ?? clock.now();
  db.prepare("UPDATE orders SET status = 'shipped', shipped_at = ?, expected_delivery_date = ? WHERE id = ?")
    .run(when.toISOString(), expectedDeliveryDate(when, o.country), orderId);
  return orderRow(orderId);
}

export function markDelivered(orderId: number, at?: Date) {
  const o = orderRow(orderId);
  if (o.status !== 'shipped') throw new RuleError('ORDER_NOT_SHIPPED', 'Only shipped orders can be marked delivered.');
  db.prepare("UPDATE orders SET status = 'delivered', delivered_at = ? WHERE id = ?").run((at ?? clock.now()).toISOString(), orderId);
  return orderRow(orderId);
}

// --- Cancellation (§5.3, §5.4, D6, D9, D10, D23) ------------------------------------------

export function cancel(actor: Actor, orderRef: number | string, itemIds?: number[]) {
  const o = orderFor(actor, orderRef);
  assertCanCancel(actor, o);
  const all = items(o.id);
  const active = all.filter((i) => i.status === 'active');
  let target = active;
  if (itemIds?.length) {
    target = itemIds.map((id) => {
      const it = all.find((i) => i.id === Number(id));
      if (!it) throw notFound('Item not found in this order.');
      if (it.status !== 'active') throw new RuleError('ITEM_NOT_CANCELLABLE', 'This item is already cancelled.');
      return it;
    });
  }
  return tx(() => {
    const now = clock.iso();
    for (const it of target) {
      db.prepare("UPDATE order_items SET status = 'cancelled', cancelled_at = ? WHERE id = ?").run(now, it.id);
      db.prepare('UPDATE product_sizes SET stock = stock + 1 WHERE product_id = ? AND size = ?').run(it.product_id, it.size);
    }
    let amount = target.reduce((a, it) => a + it.unit_price_cents - it.discount_cents, 0);
    const full = !items(o.id).some((i) => i.status === 'active');
    if (full) {
      amount += o.delivery_cents; // D9, D23
      db.prepare("UPDATE orders SET status = 'cancelled', cancelled_at = ?, cancelled_by_staff_id = ? WHERE id = ?")
        .run(now, actor.kind === 'staff' ? actor.staffId : null, o.id);
      db.prepare('DELETE FROM promo_usages WHERE order_id = ?').run(o.id); // D6, D23
    }
    const refund = createRefund(o, amount, 'cancellation', { staffId: actor.kind === 'staff' ? actor.staffId : undefined });
    return { order: orderRow(o.id), fullCancellation: full, refundCents: refund.amount };
  });
}

// --- Returns and refunds (§5.5, §5.6, D7, D9, D13, D25) --------------------------------------

export function createReturn(actor: Actor, orderRef: number | string, itemIds: number[], method: string, at?: Date) {
  const o = orderFor(actor, orderRef);
  const now = at ?? clock.now();
  assertReturnable(o, now);
  if (method !== 'self_ship' && method !== 'courier') {
    throw new RuleError('RETURN_METHOD_INVALID', 'Choose how you will send the return: self-ship (free) or store courier (€3).');
  }
  if (!itemIds?.length) throw new RuleError('RETURN_NO_ITEMS', 'Choose at least one item to return.');
  const all = items(o.id);
  const chosen = [...new Set(itemIds.map(Number))].map((id) => {
    const it = all.find((i) => i.id === id);
    if (!it) throw notFound('Item not found in this order.');
    const already = db.prepare('SELECT 1 FROM return_items WHERE order_item_id = ?').get(id);
    if (already || it.status === 'returning' || it.status === 'returned') {
      throw new RuleError('ITEM_ALREADY_RETURNED', 'This item has already been returned.', { itemId: id });
    }
    if (it.status !== 'active') throw new RuleError('ITEM_NOT_RETURNABLE', 'This item was cancelled, so it cannot be returned.', { itemId: id });
    return it;
  });
  return tx(() => {
    const fee = method === 'courier' ? COURIER_RETURN_FEE_CENTS : 0;
    const r = db.prepare(`INSERT INTO returns (number, order_id, method, courier_fee_cents, status, created_by, created_at)
                          VALUES ('pending', ?, ?, ?, 'requested', ?, ?)`).run(o.id, method, fee, actor.kind, now.toISOString());
    const id = Number(r.lastInsertRowid);
    db.prepare('UPDATE returns SET number = ? WHERE id = ?').run(`R-${100000 + id}`, id);
    for (const it of chosen) {
      db.prepare('INSERT INTO return_items (return_id, order_item_id, refund_cents) VALUES (?, ?, ?)')
        .run(id, it.id, it.unit_price_cents - it.discount_cents);
      db.prepare("UPDATE order_items SET status = 'returning' WHERE id = ?").run(it.id);
    }
    return returnView(id);
  });
}

type ReturnRow = { id: number; number: string; order_id: number; method: string; courier_fee_cents: number; status: string;
  created_by: string; created_at: string; received_at: string | null; checked_at: string | null; refunded_at: string | null };

function returnRow(id: number): ReturnRow {
  const r = db.prepare('SELECT * FROM returns WHERE id = ?').get(id) as ReturnRow | undefined;
  if (!r) throw notFound('Return not found.');
  return r;
}

export function returnView(id: number) {
  const r = returnRow(id);
  const its = db.prepare(`SELECT ri.order_item_id AS itemId, ri.refund_cents AS refundCents, oi.size, p.name, b.name AS brand
    FROM return_items ri JOIN order_items oi ON oi.id = ri.order_item_id JOIN products p ON p.id = oi.product_id
    JOIN brands b ON b.id = p.brand_id WHERE ri.return_id = ?`).all(id) as { itemId: number; refundCents: number }[];
  const itemsTotal = its.reduce((a, i) => a + i.refundCents, 0);
  return { ...r, items: its, expectedRefundCents: Math.max(0, itemsTotal - r.courier_fee_cents),
    order_number: orderRow(r.order_id).number };
}

export function markReturnReceived(returnId: number) {
  const r = returnRow(returnId);
  if (r.status !== 'requested') throw new RuleError('RETURN_STATE', `This return is already ${r.status}.`);
  db.prepare("UPDATE returns SET status = 'received', received_at = ? WHERE id = ?").run(clock.iso(), returnId);
  return returnView(returnId);
}

/** Records a passed warehouse check. A failed outcome waits for the owner's answer to Q12. */
export function recordReturnCheck(returnId: number) {
  const r = returnRow(returnId);
  if (r.status !== 'received') throw new RuleError('RETURN_NOT_RECEIVED', 'Mark the return as received before recording the check.');
  db.prepare("UPDATE returns SET status = 'checked', checked_at = ? WHERE id = ?").run(clock.iso(), returnId);
  return returnView(returnId);
}

export function refundReturn(returnId: number, staffId: number) {
  const r = returnRow(returnId);
  if (r.status === 'refunded') throw new RuleError('RETURN_ALREADY_REFUNDED', 'This return is already refunded.');
  if (r.status !== 'checked') throw new RuleError('RETURN_NOT_CHECKED', 'Record the warehouse check first.');
  const view = returnView(returnId);
  return tx(() => {
    const refund = createRefund(orderRow(r.order_id), view.expectedRefundCents, 'return', { returnId, staffId });
    db.prepare("UPDATE returns SET status = 'refunded', refunded_at = ? WHERE id = ?").run(clock.iso(), returnId);
    db.prepare("UPDATE order_items SET status = 'returned' WHERE id IN (SELECT order_item_id FROM return_items WHERE return_id = ?)").run(returnId);
    return { return: returnView(returnId), refundCents: refund.amount, note: refund.note };
  });
}

// --- Lost parcel (§5.7, D15) ------------------------------------------------------------------

export function declareLost(actor: Actor, orderRef: number | string) {
  const o = orderFor(actor, orderRef);
  if (actor.kind === 'guest') {
    throw new RuleError('LOST_VIA_SUPPORT', 'To report a lost parcel for a guest order, please contact us in the chat.');
  }
  assertCanDeclareLost(o, clock.now());
  return tx(() => {
    const wanted = items(o.id).filter((i) => i.status === 'active').reduce((a, i) => a + i.unit_price_cents - i.discount_cents, 0)
      + o.delivery_cents;
    db.prepare("UPDATE orders SET status = 'lost', lost_at = ? WHERE id = ?").run(clock.iso(), o.id);
    const refund = createRefund(o, wanted, 'lost', { staffId: actor.kind === 'staff' ? actor.staffId : undefined });
    return { order: orderRow(o.id), refundCents: refund.amount, note: refund.note };
  });
}

// --- Compensation (§5.9, D16) -------------------------------------------------------------------

export function issueCompensation(staffId: number, orderId: number, amountCents: number, reason: string) {
  const o = orderRow(orderId);
  if (!String(reason ?? '').trim()) throw new RuleError('REASON_REQUIRED', 'Enter a reason for the compensation.');
  const amount = Math.round(Number(amountCents));
  if (!(amount > 0)) throw new RuleError('AMOUNT_INVALID', 'Enter an amount above €0.');
  const max = remainingCents(o);
  if (amount > max) throw new RuleError('COMPENSATION_TOO_HIGH', `Compensation can be at most ${eur(max)}.`, { maxCents: max });
  const refund = createRefund(o, amount, 'compensation', { reason: reason.trim(), staffId });
  return { refundCents: refund.amount };
}

// --- Support tickets and chat (§7, D20) -----------------------------------------------------------

export type ChatIdentity = { customerId: number } | { guestToken: string; email?: string | null };

export type TicketRow = { id: number; number: string; customer_id: number | null; guest_email: string | null; guest_token: string | null;
  status: 'open' | 'pending' | 'closed'; type: string; handled_by: 'agent' | 'staff'; order_id: number | null; order_item_id: number | null; late: number;
  due_at: string | null; created_at: string; updated_at: string; closed_at: string | null };

function newTicket(fields: { customerId?: number | null; guestEmail?: string | null; guestToken?: string | null; type?: string;
  orderId?: number | null; orderItemId?: number | null; late?: boolean; dueAt?: string | null; scenarioRunId?: number }) {
  const now = clock.iso();
  const r = db.prepare(`INSERT INTO tickets (number, customer_id, guest_email, guest_token, status, type, order_id, order_item_id, late, due_at, created_at, updated_at, scenario_run_id)
                        VALUES ('pending', ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    fields.customerId ?? null, fields.guestEmail ?? null, fields.guestToken ?? null, fields.type ?? 'general', fields.orderId ?? null,
    fields.orderItemId ?? null, fields.late ? 1 : 0, fields.dueAt ?? null, now, now, fields.scenarioRunId ?? null,
  );
  const id = Number(r.lastInsertRowid);
  db.prepare('UPDATE tickets SET number = ? WHERE id = ?').run(`T-${100000 + id}`, id);
  return id;
}

export function addMessage(ticketId: number, author: 'customer' | 'staff' | 'agent', body: string, attachments: string[] = [], staffId?: number) {
  const now = clock.iso();
  const r = db.prepare('INSERT INTO messages (ticket_id, author, staff_id, body, attachments, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(ticketId, author, staffId ?? null, body, JSON.stringify(attachments), now);
  db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(now, ticketId);
  return Number(r.lastInsertRowid);
}

/** Who answers the next customer message: the support agent (default) or staff (after a handoff or once staff joins). */
export function setTicketHandler(ticketId: number, handledBy: 'agent' | 'staff') {
  ticketRow(ticketId);
  db.prepare('UPDATE tickets SET handled_by = ?, updated_at = ? WHERE id = ?').run(handledBy, clock.iso(), ticketId);
  return ticketView(ticketId);
}

/** The open chat ticket for this person: any status except Closed counts as open (D20).
 *  Only general tickets: claims are separate tickets and chat never goes into them (D26). */
export function openTicketFor(identity: ChatIdentity): TicketRow | null {
  const row = 'customerId' in identity
    ? db.prepare("SELECT * FROM tickets WHERE customer_id = ? AND type = 'general' AND status != 'closed' ORDER BY id DESC LIMIT 1").get(identity.customerId)
    : db.prepare("SELECT * FROM tickets WHERE guest_token = ? AND type = 'general' AND status != 'closed' ORDER BY id DESC LIMIT 1").get(identity.guestToken);
  return (row as TicketRow) ?? null;
}

/** First message opens a ticket; later messages go to the same open ticket (§7). */
export function sendChatMessage(identity: ChatIdentity, body: string, attachments: string[] = []) {
  body = String(body ?? '').trim();
  if (!body && !attachments.length) throw new RuleError('MESSAGE_EMPTY', 'Please write a message.');
  let ticket = openTicketFor(identity);
  if (!ticket) {
    if ('customerId' in identity) {
      ticket = ticketRow(newTicket({ customerId: identity.customerId }));
    } else {
      const email = String(identity.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RuleError('EMAIL_REQUIRED', 'Please add your email so we can reply.');
      ticket = ticketRow(newTicket({ guestEmail: email, guestToken: identity.guestToken }));
    }
  }
  addMessage(ticket.id, 'customer', body, attachments);
  return ticketView(ticket.id);
}

export function ticketRow(id: number): TicketRow {
  const t = db.prepare('SELECT * FROM tickets WHERE id = ?').get(id) as TicketRow | undefined;
  if (!t) throw notFound('Ticket not found.');
  return t;
}

export function ticketView(id: number) {
  const t = ticketRow(id);
  const msgs = (db.prepare('SELECT id, author, body, attachments, created_at FROM messages WHERE ticket_id = ? ORDER BY id').all(id) as
    { id: number; author: string; body: string; attachments: string; created_at: string }[])
    .map((m) => ({ ...m, attachments: JSON.parse(m.attachments) as string[] }));
  const running = db.prepare("SELECT 1 FROM agent_turns WHERE ticket_id = ? AND status = 'running' LIMIT 1").get(id);
  return { ...t, late: !!t.late, messages: msgs, order_number: t.order_id ? orderRow(t.order_id).number : null, agent_typing: !!running };
}

/** Ticket as customers see it: no guest token (it is the httpOnly cookie value). */
export function publicTicketView(id: number) {
  const { guest_token: _token, ...rest } = ticketView(id);
  return rest;
}

export function staffReply(ticketId: number, staffId: number, body: string) {
  const t = ticketRow(ticketId);
  if (!String(body ?? '').trim()) throw new RuleError('MESSAGE_EMPTY', 'Please write a reply.');
  if (t.status === 'closed') throw new RuleError('TICKET_CLOSED', 'This ticket is closed. Reopen it to reply.');
  addMessage(ticketId, 'staff', body.trim(), [], staffId);
  // Staff joined the conversation: the agent stays quiet on this ticket until staff hand it back.
  db.prepare("UPDATE tickets SET handled_by = 'staff' WHERE id = ?").run(ticketId);
  return ticketView(ticketId);
}

export function setTicketStatus(ticketId: number, status: string) {
  if (!['open', 'pending', 'closed'].includes(status)) throw new RuleError('STATUS_INVALID', 'Unknown status.');
  ticketRow(ticketId);
  db.prepare('UPDATE tickets SET status = ?, closed_at = ?, updated_at = ? WHERE id = ?')
    .run(status, status === 'closed' ? clock.iso() : null, clock.iso(), ticketId);
  return ticketView(ticketId);
}

// --- Claims (§5.8) -----------------------------------------------------------------------------------

export function createClaim(actor: Actor, orderRef: number | string,
  input: { type: string; itemId?: number | null; description: string; photos: string[] }, guestToken?: string) {
  const o = orderFor(actor, orderRef);
  if (!CLAIM_TYPES.includes(input.type as ClaimType)) {
    throw new RuleError('CLAIM_TYPE_INVALID', 'Choose what happened: defect, wrong item or damaged in transit.');
  }
  if (o.status !== 'delivered' || !o.delivered_at) throw new RuleError('CLAIM_NOT_DELIVERED', 'You can report a problem with an item after delivery.');
  if (!input.photos?.length) throw new RuleError('CLAIM_PHOTO_REQUIRED', 'Please add at least one photo.');
  if (!String(input.description ?? '').trim()) throw new RuleError('CLAIM_DESCRIPTION_REQUIRED', 'Please describe the problem.');
  let itemId: number | null = null;
  if (input.itemId != null) {
    const it = items(o.id).find((i) => i.id === Number(input.itemId));
    if (!it) throw notFound('Item not found in this order.');
    itemId = it.id;
  }
  const now = clock.now();
  const late = input.type === 'claim_transit_damage' && transitDamageIsLate(new Date(o.delivered_at), now);
  const id = newTicket({
    customerId: o.customer_id, guestEmail: o.customer_id ? null : o.email,
    guestToken: o.customer_id ? null : guestToken ?? null, type: input.type, orderId: o.id, orderItemId: itemId,
    late, dueAt: new Date(now.getTime() + CLAIM_ANSWER_DAYS * 86400_000).toISOString(),
  });
  addMessage(id, 'customer', input.description.trim(), input.photos);
  return ticketView(id);
}

// --- Reviews (D18) and Notify me (D17) -----------------------------------------------------------------

export function postReview(customerId: number, productRef: number | string, input: { rating: number; text: string; fit: string }) {
  const p = product(productRef);
  const ok = db.prepare(`SELECT 1 FROM orders o JOIN order_items i ON i.order_id = o.id
                         WHERE o.customer_id = ? AND o.status = 'delivered' AND i.product_id = ? LIMIT 1`).get(customerId, p.id);
  if (!ok) throw new RuleError('REVIEW_NOT_ALLOWED', 'You can review shoes from your delivered orders.');
  const rating = Math.round(Number(input.rating));
  if (!(rating >= 1 && rating <= 5)) throw new RuleError('RATING_INVALID', 'Choose a rating from 1 to 5.');
  if (!['runs_small', 'true_to_size', 'runs_large'].includes(input.fit)) throw new RuleError('FIT_INVALID', 'Tell us how it fits.');
  if (!String(input.text ?? '').trim()) throw new RuleError('REVIEW_TEXT_REQUIRED', 'Please write a few words.');
  const c = getCustomer(customerId)!;
  const author = `${c.name.split(' ')[0]} ${c.name.split(' ')[1]?.[0] ? c.name.split(' ')[1][0] + '.' : ''}`.trim();
  const r = db.prepare('INSERT INTO reviews (product_id, customer_id, author, rating, text, fit, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(p.id, customerId, author, rating, input.text.trim(), input.fit, clock.iso());
  return { id: Number(r.lastInsertRowid) };
}

export function requestNotify(productRef: number | string, size: number, email: string) {
  const p = product(productRef);
  email = String(email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new RuleError('EMAIL_INVALID', 'Please enter a valid email address.');
  if (stockOf(p.id, Number(size)) > 0) throw new RuleError('SIZE_IN_STOCK', 'This size is in stock — you can order it now.');
  db.prepare(`INSERT INTO notify_requests (product_id, size, email, created_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(product_id, size, email) DO NOTHING`).run(p.id, Number(size), email, clock.iso());
  return { ok: true };
}

export function setStock(productId: number, size: number, stock: number) {
  const s = Math.floor(Number(stock));
  if (!(s >= 0)) throw new RuleError('STOCK_INVALID', 'Stock must be 0 or more.');
  const before = stockOf(productId, size);
  db.prepare('UPDATE product_sizes SET stock = ? WHERE product_id = ? AND size = ?').run(s, productId, size);
  if (before === 0 && s > 0) {
    db.prepare('UPDATE notify_requests SET restocked_at = ? WHERE product_id = ? AND size = ? AND restocked_at IS NULL')
      .run(clock.iso(), productId, size);
  }
  return { productId, size, stock: s };
}

// --- Views ----------------------------------------------------------------------------------------------

export function orderView(orderId: number) {
  settleDue();
  const o = orderRow(orderId);
  const its = db.prepare(`SELECT i.*, p.slug, p.name, p.colour, b.name AS brand, b.slug AS brand_slug,
      (SELECT url FROM product_images WHERE product_id = p.id AND view = 'side') AS image,
      (SELECT return_id FROM return_items WHERE order_item_id = i.id) AS return_id
    FROM order_items i JOIN products p ON p.id = i.product_id JOIN brands b ON b.id = p.brand_id
    WHERE i.order_id = ? ORDER BY i.id`).all(orderId) as (ItemRow & { return_id: number | null; slug: string; name: string; colour: string;
      brand: string; brand_slug: string; image: string | null })[];
  const refunds = db.prepare('SELECT * FROM refunds WHERE order_id = ? ORDER BY id').all(orderId);
  const returns = (db.prepare('SELECT id FROM returns WHERE order_id = ? ORDER BY id').all(orderId) as { id: number }[]).map((r) => returnView(r.id));
  // Claim tickets with their conversation: this is where customers and guests read staff replies to a claim (D26).
  const tickets = (db.prepare('SELECT id, number, type, status, late, due_at, created_at FROM tickets WHERE order_id = ? ORDER BY id').all(orderId) as { id: number }[])
    .map((t) => ({ ...t, messages: (db.prepare('SELECT author, body, attachments, created_at FROM messages WHERE ticket_id = ? ORDER BY id').all(t.id) as
      { author: string; body: string; attachments: string; created_at: string }[]).map((m) => ({ ...m, attachments: JSON.parse(m.attachments) as string[] })) }));
  const now = clock.now();
  const anyCancelled = its.some((i) => i.status === 'cancelled');
  const displayStatus = o.status === 'placed' && anyCancelled ? 'partially_cancelled' : o.status;
  const lastReturnDay = o.delivered_at ? returnLastDay(new Date(o.placed_at), new Date(o.delivered_at)) : null;
  let canReturn = false;
  try { assertReturnable(o, now); canReturn = its.some((i) => i.status === 'active'); } catch { /* not returnable */ }
  let canDeclareLost = false;
  try { assertCanDeclareLost(o, now); canDeclareLost = true; } catch { /* not yet */ }
  const promo = o.promo_code_id ? (db.prepare('SELECT code FROM promo_codes WHERE id = ?').get(o.promo_code_id) as { code: string }).code : null;
  return {
    ...o, promo_code: promo, display_status: displayStatus, items: its, refunds, returns, tickets,
    refunded_cents: refundedCents(o.id), remaining_cents: remainingCents(o),
    guest: o.customer_id == null,
    can_cancel: o.status === 'placed',
    last_return_day: lastReturnDay, last_return_day_label: lastReturnDay ? formatDate(lastReturnDay) : null,
    can_return: canReturn,
    lost_eligible_from: o.expected_delivery_date ? lostEligibleFrom(o.expected_delivery_date) : null,
    can_declare_lost: canDeclareLost,
    transit_damage_on_time_until: o.delivered_at ? addBusinessDays(pragueDate(new Date(o.delivered_at)), 3) : null,
  };
}

export function ordersForCustomer(customerId: number) {
  return (db.prepare('SELECT id FROM orders WHERE customer_id = ? ORDER BY id DESC').all(customerId) as { id: number }[]).map((r) => orderView(r.id));
}

// --- One-time "Log in as" links (§14) -----------------------------------------------------------------

export function createLoginToken(customerId: number, redirect: string) {
  const token = randomBytes(24).toString('hex');
  db.prepare('INSERT INTO login_tokens (token, customer_id, redirect, expires_at) VALUES (?, ?, ?, ?)')
    .run(token, customerId, redirect, new Date(Date.now() + 24 * 3600_000).toISOString());
  return token;
}

export function useLoginToken(token: string): { customerId: number; redirect: string } {
  const row = db.prepare('SELECT * FROM login_tokens WHERE token = ?').get(token) as
    { customer_id: number; redirect: string; expires_at: string; used_at: string | null } | undefined;
  // Real time, not store time: a shifted store clock must not expire or revive links.
  if (!row || row.used_at || new Date(row.expires_at) < new Date()) {
    throw new RuleError('LOGIN_LINK_INVALID', 'This login link has expired or was already used.', undefined, 410);
  }
  db.prepare('UPDATE login_tokens SET used_at = ? WHERE token = ?').run(new Date().toISOString(), token);
  return { customerId: row.customer_id, redirect: row.redirect };
}

export const _internal = { items, addDays, pragueDate };

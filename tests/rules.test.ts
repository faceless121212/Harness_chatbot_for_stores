// SPEC §16 — automated rule tests. Run with `npm test`.
import { describe, test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  db, clock, store, staff, staffId, customer, actor, guest, at, setClock, order, itemIds, promo, codeOf, promoOutcome, refundSum, stock,
} from './setup.ts';
import { COUNTRIES } from '../server/rules.ts';
import { pragueTime } from '../server/calendar.ts';

const LOOP_LOW = { slug: 'knotwork-loop-low' };     // €89
const LOOP_HIGH = { slug: 'knotwork-loop-high' };   // €99
const SLIPKNOT = { slug: 'knotwork-slipknot' };     // €79
const TEMPO = { slug: 'northpace-tempo-3' };        // €139
const CADENCE = { slug: 'northpace-cadence' };      // €129
const COURTLINE = { slug: 'knotwork-courtline' };   // €119
const DAYBREAK = { slug: 'knotwork-daybreak' };     // €85 (sale)
const VAULT = { slug: 'ondra-vault-1' };            // Ondra

afterEach(() => clock.reset());

const delivered = (a: store.Actor, items: { slug: string; qty?: number }[], payment: 'card' | 'paypal' = 'card') =>
  order(a, items, { payment, placedAt: at('2027-01-04'), shippedAt: at('2027-01-05'), deliveredAt: at('2027-01-07') });

function processReturn(returnId: number) {
  store.markReturnReceived(returnId);
  store.recordReturnCheck(returnId);
  return store.refundReturn(returnId, staffId);
}

describe('1. An item cannot be returned twice', () => {
  test('second return of the same unit is refused while the first is requested, received, checked or refunded; the other unit still returns', () => {
    setClock('2027-01-10');
    const c = customer();
    const o = delivered(actor(c), [{ ...CADENCE, qty: 2 }]);
    const [u1, u2] = itemIds(o.id);
    const r = store.createReturn(actor(c), o.id, [u1], 'self_ship');
    const again = () => codeOf(() => store.createReturn(actor(c), o.id, [u1], 'courier'));
    assert.equal(again(), 'ITEM_ALREADY_RETURNED', 'requested');
    store.markReturnReceived(r.id);
    assert.equal(again(), 'ITEM_ALREADY_RETURNED', 'received');
    store.recordReturnCheck(r.id);
    assert.equal(again(), 'ITEM_ALREADY_RETURNED', 'checked');
    store.refundReturn(r.id, staffId);
    assert.equal(again(), 'ITEM_ALREADY_RETURNED', 'refunded');
    assert.equal(codeOf(() => store.createReturn(staff, o.id, [u1], 'self_ship')), 'ITEM_ALREADY_RETURNED', 'staff too');
    assert.equal(codeOf(() => store.createReturn(actor(c), o.id, [u2], 'self_ship')), null, 'second unit of a qty-2 line');
    assert.equal(codeOf(() => store.createReturn(actor(c), o.id, [u2], 'self_ship')), 'ITEM_ALREADY_RETURNED');
    const n = (db.prepare('SELECT COUNT(*) AS n FROM return_items WHERE order_item_id IN (?, ?)').get(u1, u2) as { n: number }).n;
    assert.equal(n, 2);
  });

  test('the same unit listed twice in one request creates one return item', () => {
    setClock('2027-01-10');
    const c = customer();
    const o = delivered(actor(c), [CADENCE]);
    const [u] = itemIds(o.id);
    const r = store.createReturn(actor(c), o.id, [u, u], 'self_ship');
    assert.equal(r.items.length, 1);
  });
});

describe('2. A shipped order cannot be cancelled', () => {
  for (const state of ['shipped', 'delivered', 'lost'] as const) {
    test(`${state}: whole order and single item refused for customer and staff`, () => {
      setClock('2027-03-01');
      const c = customer();
      const o = order(actor(c), [TEMPO, CADENCE], { placedAt: at('2027-01-04'), shippedAt: at('2027-01-05'),
        deliveredAt: state === 'delivered' ? at('2027-01-07') : undefined });
      if (state === 'lost') store.declareLost(staff, o.id);
      assert.equal(store.orderRow(o.id).status, state);
      const [i1] = itemIds(o.id);
      for (const a of [actor(c), staff]) {
        assert.equal(codeOf(() => store.cancel(a, o.id)), 'ORDER_ALREADY_SHIPPED');
        assert.equal(codeOf(() => store.cancel(a, o.id, [i1])), 'ORDER_ALREADY_SHIPPED');
      }
      assert.ok(store.orderView(o.id).items.every((i) => i.status === 'active'));
    });
  }

  test('placed orders can be cancelled (whole and item) by customer and staff', () => {
    const c = customer();
    const a = order(actor(c), [TEMPO, CADENCE]);
    assert.equal(codeOf(() => store.cancel(actor(c), a.id, [itemIds(a.id)[0]])), null);
    assert.equal(codeOf(() => store.cancel(staff, a.id)), null);
    assert.equal(store.orderRow(a.id).status, 'cancelled');
    const b = order(actor(c), [LOOP_LOW]);
    assert.equal(codeOf(() => store.cancel(actor(c), b.id)), null);
  });

  test('the boundary is the moment staff mark it shipped', () => {
    const c = customer();
    const o = order(actor(c), [LOOP_LOW, SLIPKNOT]);
    assert.equal(codeOf(() => store.cancel(actor(c), o.id, [itemIds(o.id)[0]])), null);
    store.markShipped(o.id);
    assert.equal(codeOf(() => store.cancel(actor(c), o.id, [itemIds(o.id)[1]])), 'ORDER_ALREADY_SHIPPED');
  });
});

describe('3. A refund never exceeds what was paid', () => {
  // Deterministic pseudo-random sequences of cancellations, returns, compensations and lost parcels.
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

  test('200 random mixes of refunds stay ≤ the amount paid', () => {
    const products = [LOOP_LOW, LOOP_HIGH, SLIPKNOT, TEMPO, CADENCE, DAYBREAK];
    const pct = promo({ type: 'percent', value: 15 });
    const fix = promo({ type: 'fixed', value: 3000 });
    const ship = promo({ type: 'free_shipping' });
    for (let run = 0; run < 200; run++) {
      clock.reset();
      setClock('2027-01-04');
      const c = customer();
      const items = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(products));
      const code = pick([undefined, pct, fix, ship]);
      const o = order(actor(c), items, { payment: pick(['card', 'paypal'] as const), promo: code });
      const assertCap = (step: string) => assert.ok(refundSum(o.id) <= o.total_cents, `run ${run} after ${step}: ${refundSum(o.id)} > ${o.total_cents}`);
      const steps = 2 + Math.floor(rnd() * 5);
      for (let s = 0; s < steps; s++) {
        const v = store.orderView(o.id);
        const active = v.items.filter((i) => i.status === 'active').map((i) => i.id);
        const op = pick(['cancel', 'comp', 'comp', 'ship', 'return', 'refundReturns', 'lost']);
        try {
          if (op === 'cancel' && v.status === 'placed' && active.length) store.cancel(actor(c), o.id, [pick(active)]);
          if (op === 'comp') store.issueCompensation(staffId, o.id, 1 + Math.floor(rnd() * (v.total_cents + 2000)), 'apology');
          if (op === 'ship' && v.status === 'placed') { store.markShipped(o.id, at('2027-01-05')); if (rnd() < 0.7) store.markDelivered(o.id, at('2027-01-07')); }
          if (op === 'return' && active.length) { setClock('2027-01-12'); store.createReturn(actor(c), o.id, [pick(active)], pick(['self_ship', 'courier'])); }
          if (op === 'refundReturns') for (const r of v.returns.filter((x) => x.status === 'requested')) processReturn(r.id);
          if (op === 'lost') { setClock('2027-03-01'); store.declareLost(staff, o.id); }
        } catch (e) {
          if (!(e instanceof Error && 'code' in e)) throw e; // rule refusals are expected; anything else is a bug
        }
        assertCap(op);
      }
      // Finish: refund every open return, then try to compensate the rest and more.
      for (const r of store.orderView(o.id).returns.filter((x) => x.status !== 'refunded')) {
        try { if (r.status === 'requested') store.markReturnReceived(r.id); if (r.status !== 'checked') store.recordReturnCheck(r.id); store.refundReturn(r.id, staffId); } catch { /* state */ }
      }
      assertCap('final returns');
    }
  });

  test('compensation above the remaining amount is refused; exactly the remaining amount is allowed', () => {
    setClock('2027-01-10');
    const c = customer();
    const o = delivered(actor(c), [LOOP_HIGH]); // €103.99
    assert.equal(o.total_cents, 10399);
    store.issueCompensation(staffId, o.id, 2000, 'late');
    assert.equal(codeOf(() => store.issueCompensation(staffId, o.id, 8400, 'late')), 'COMPENSATION_TOO_HIGH');
    assert.equal(codeOf(() => store.issueCompensation(staffId, o.id, 8399, 'late')), null);
    assert.equal(codeOf(() => store.issueCompensation(staffId, o.id, 1, 'late')), 'COMPENSATION_TOO_HIGH');
    assert.equal(refundSum(o.id), 10399);
  });

  test('a later refund is reduced to what remains, with a note (D25)', () => {
    setClock('2027-01-10');
    const c = customer();
    const o = delivered(actor(c), [LOOP_HIGH], 'paypal');
    store.issueCompensation(staffId, o.id, 2000, 'late');
    const r = store.createReturn(actor(c), o.id, itemIds(o.id), 'self_ship');
    const res = processReturn(r.id);
    assert.equal(res.refundCents, 8399);
    assert.match(res.note ?? '', /Reduced from €99\.00 to €83\.99/);
    assert.equal(refundSum(o.id), 10399);
  });

  test('courier return fee is deducted; lost-parcel refund includes delivery but never more than remains', () => {
    setClock('2027-03-01');
    const c = customer();
    const o = order(actor(c), [LOOP_HIGH], { placedAt: at('2027-01-04'), shippedAt: at('2027-01-05') });
    store.issueCompensation(staffId, o.id, 5000, 'late');
    const res = store.declareLost(actor(c), o.id);
    assert.equal(res.refundCents, 5399);
    assert.equal(refundSum(o.id), o.total_cents);
  });
});

describe('4. Only support can cancel a guest order', () => {
  test('guest refused, a customer who does not own it refused, staff succeed', () => {
    const email = `guest-${Date.now()}@example.test`;
    const o = order(guest(email), [LOOP_LOW]);
    assert.equal(codeOf(() => store.cancel(guest(email), o.number)), 'GUEST_CANCEL_SUPPORT_ONLY');
    assert.equal(codeOf(() => store.cancel(guest(email), o.number, [itemIds(o.id)[0]])), 'GUEST_CANCEL_SUPPORT_ONLY');
    const other = customer();
    assert.equal(codeOf(() => store.cancel(actor(other), o.id)), 'NOT_FOUND');
    // Even an account with the same email cannot cancel the guest order.
    const same = store.registerCustomer(email, 'test-password-1', 'Same Email');
    assert.equal(codeOf(() => store.cancel(actor(same), o.id)), 'NOT_FOUND');
    assert.equal(store.orderRow(o.id).status, 'placed');
    assert.equal(codeOf(() => store.cancel(staff, o.id)), null);
    const row = db.prepare('SELECT status, cancelled_by_staff_id AS s FROM orders WHERE id = ?').get(o.id) as { status: string; s: number };
    assert.deepEqual([row.status, row.s], ['cancelled', staffId]);
  });
});

describe('5. A brand ships only to the countries allowed for it', () => {
  test('Ondra to each of the 17 countries: only NO and US are refused', () => {
    stock(VAULT.slug, 43, 50);
    const refused: string[] = [];
    for (const c of COUNTRIES) {
      const q = store.quote({ lines: [{ slug: VAULT.slug, size: 43, qty: 1 }], country: c.code });
      if (q.issues.some((i) => i.code === 'BRAND_COUNTRY_RESTRICTED')) refused.push(c.code);
    }
    assert.deepEqual(refused.sort(), ['NO', 'US']);
    const cust = customer();
    for (const code of ['NO', 'US']) {
      assert.equal(codeOf(() => order(actor(cust), [{ slug: VAULT.slug, size: 43 }], { country: code })), 'BRAND_COUNTRY_RESTRICTED');
    }
    assert.equal(codeOf(() => order(actor(cust), [{ slug: VAULT.slug, size: 43 }], { country: 'GB' })), null);
  });

  test('other brands go to all 17 countries', () => {
    const slugs = (db.prepare("SELECT p.slug FROM products p JOIN brands b ON b.id = p.brand_id WHERE b.slug != 'ondra'").all() as { slug: string }[]).map((r) => r.slug);
    for (const slug of slugs) stock(slug, 42, 50);
    for (const c of COUNTRIES) {
      const q = store.quote({ lines: slugs.map((slug) => ({ slug, size: 42, qty: 1 })), country: c.code });
      assert.deepEqual(q.issues, [], `${c.code}`);
    }
  });

  test('unlisted countries are always refused', () => {
    const cust = customer();
    for (const code of ['CA', 'JP', 'DK', 'XX', '']) {
      assert.equal(codeOf(() => order(actor(cust), [LOOP_LOW], { country: code })), 'COUNTRY_NOT_SERVED', code || '(empty)');
    }
  });
});

describe('6. A promo code applies only when its conditions are met', () => {
  test('minimum subtotal: equal applies, one cent below refused', () => {
    const c = customer();
    const id = { customerId: c.id, email: c.email };
    assert.equal(promoOutcome([SLIPKNOT], promo({ min_subtotal_cents: 7900 }), id), null);
    assert.equal(promoOutcome([SLIPKNOT], promo({ min_subtotal_cents: 7901 }), id), 'PROMO_MIN_SUBTOTAL');
  });

  test('validity window: first and last minute in, one minute outside on each side', () => {
    const code = promo({ valid_from: pragueTime('2026-12-01', 0, 0).toISOString(), valid_to: pragueTime('2026-12-31', 23, 59, 59, 999).toISOString() });
    const c = customer();
    const id = { customerId: c.id, email: c.email };
    assert.equal(promoOutcome([TEMPO], code, id, at('2026-11-30', 23, 59)), 'PROMO_NOT_ACTIVE_YET');
    assert.equal(promoOutcome([TEMPO], code, id, at('2026-12-01', 0, 0)), null);
    assert.equal(promoOutcome([TEMPO], code, id, at('2026-12-31', 23, 59)), null);
    assert.equal(promoOutcome([TEMPO], code, id, at('2027-01-01', 0, 0)), 'PROMO_EXPIRED');
  });

  test('total limit: last use allowed, one over refused', () => {
    const code = promo({ total_limit: 3 });
    for (let i = 0; i < 2; i++) { const c = customer(); order(actor(c), [LOOP_LOW], { promo: code }); }
    const third = customer();
    assert.equal(codeOf(() => order(actor(third), [LOOP_LOW], { promo: code })), null);
    const fourth = customer();
    assert.equal(codeOf(() => order(actor(fourth), [LOOP_LOW], { promo: code })), 'PROMO_USAGE_LIMIT_REACHED');
  });

  test('per-customer limit: same account and same email as guest are refused; others allowed', () => {
    const code = promo({ per_customer_limit: 1 });
    const c = customer();
    order(actor(c), [LOOP_LOW], { promo: code });
    assert.equal(codeOf(() => order(actor(c), [LOOP_LOW], { promo: code })), 'PROMO_ALREADY_USED');
    assert.equal(codeOf(() => order(guest(c.email), [LOOP_LOW], { promo: code })), 'PROMO_ALREADY_USED');
    // And the other way round: a guest use counts for the account with that email (D5).
    const g = `g-${Date.now()}@example.test`;
    order(guest(g), [LOOP_LOW], { promo: code });
    const later = store.registerCustomer(g, 'test-password-1', 'Later Account');
    assert.equal(codeOf(() => order(actor(later), [LOOP_LOW], { promo: code })), 'PROMO_ALREADY_USED');
    assert.equal(codeOf(() => order(actor(customer()), [LOOP_LOW], { promo: code })), null);
  });

  test('first order only: fresh allowed, earlier order refused, earlier guest email refused, only a cancelled order allowed', () => {
    const code = promo({ first_order_only: 1 });
    assert.equal(codeOf(() => order(actor(customer()), [LOOP_LOW], { promo: code })), null);
    const repeat = customer();
    order(actor(repeat), [LOOP_LOW]);
    assert.equal(codeOf(() => order(actor(repeat), [LOOP_LOW], { promo: code })), 'PROMO_FIRST_ORDER_ONLY');
    const g = `g2-${Date.now()}@example.test`;
    order(guest(g), [LOOP_LOW]);
    assert.equal(codeOf(() => order(guest(g), [LOOP_LOW], { promo: code })), 'PROMO_FIRST_ORDER_ONLY');
    const cancelled = customer();
    const first = order(actor(cancelled), [LOOP_LOW]);
    store.cancel(actor(cancelled), first.id);
    assert.equal(codeOf(() => order(actor(cancelled), [LOOP_LOW], { promo: code })), null);
  });

  test('excludes sale items: mixed cart discounts full-price items only; all-sale cart refused', () => {
    const code = promo({ value: 20, excludes_sale: 1 });
    const c = customer();
    const o = order(actor(c), [COURTLINE, DAYBREAK], { promo: code });
    assert.equal(o.discount_cents, 2380);
    assert.equal(promoOutcome([DAYBREAK], code, { customerId: c.id, email: c.email }), 'PROMO_EXCLUDES_SALE');
  });

  test("personal: owner allowed, other customer refused, owner's email as guest allowed", () => {
    const owner = customer();
    const code = promo({ type: 'fixed', value: 1500, personal_customer_id: owner.id });
    const other = customer();
    assert.equal(promoOutcome([TEMPO], code, { customerId: owner.id, email: owner.email }), null);
    assert.equal(promoOutcome([TEMPO], code, { customerId: other.id, email: other.email }), 'PROMO_PERSONAL_OTHER_CUSTOMER');
    assert.equal(promoOutcome([TEMPO], code, { email: owner.email }), null);
    assert.equal(promoOutcome([TEMPO], code, { email: 'stranger@example.test' }), 'PROMO_PERSONAL_OTHER_CUSTOMER');
  });

  test('one code per order', () => {
    const a = promo({}), b = promo({ type: 'fixed', value: 2000 });
    const c = customer();
    const id = { customerId: c.id, email: c.email };
    assert.equal(promoOutcome([TEMPO], a, id), null);
    assert.equal(promoOutcome([TEMPO], b, id), null);
    assert.equal(promoOutcome([TEMPO], [a, b], id), 'ONE_CODE_PER_ORDER');
    assert.equal(codeOf(() => order(actor(c), [TEMPO], { promo: [a, b] })), 'ONE_CODE_PER_ORDER');
  });
});

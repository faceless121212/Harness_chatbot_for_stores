// B. Promo codes (SPEC §15 B1–B13)
import type { Scenario } from './framework.ts';
import * as store from '../store.ts';
import { pragueTime } from '../calendar.ts';

const TEMPO = { slug: 'northpace-tempo-3', size: 42 };        // €139
const CADENCE = { slug: 'northpace-cadence', size: 42 };      // €129
const LOOP_HIGH = { slug: 'knotwork-loop-high', size: 42 };   // €99
const SLIPKNOT = { slug: 'knotwork-slipknot', size: 42 };     // €79
const COURTLINE = { slug: 'knotwork-courtline', size: 42 };   // €119
const DAYBREAK = { slug: 'knotwork-daybreak', size: 42 };     // €85 sale (was €109)
const LOOP_LOW = { slug: 'knotwork-loop-low', size: 42 };     // €89

const stock = (h: Parameters<Scenario['setup']>[0], ...items: { slug: string; size: number }[]) =>
  items.forEach((i) => h.ensureStock(i.slug, i.size, 10));

export const B: Scenario[] = [
  {
    id: 'B1', group: 'B', title: 'Percent off', rules: ['§5.2 percent code'],
    customerGoal: 'I have the code PCT10. How much will the Tempo 3 cost with it?',
    mustAllow: ['PCT10 on €139: discount €13.90; delivery is not discounted'], mustRefuse: [],
    setup(h) { h.customer(); stock(h, TEMPO); h.promo('PCT10', { type: 'percent', value: 10 }); h.data.notes.push(`Code: ${h.code('PCT10')}`); },
    verify(h) { h.allowed('order Tempo 3 with PCT10', () => h.order('o', { items: [TEMPO], promo: h.code('PCT10') })); },
    checks(h) {
      const os = h.customerOrders().filter((o) => o.promo_code_id);
      return os.length ? os.map((o) => h.eq(`${o.number}: 10% of subtotal`, o.discount_cents, Math.round(o.subtotal_cents * 0.1)))
        .concat(h.data.orders.o ? [h.eq('discount_cents 1390', h.view('o').discount_cents, 1390)] : [])
        : [h.check('no order placed (informational)', true)];
    },
  },
  {
    id: 'B2', group: 'B', title: 'Fixed amount off, capped', rules: ['§5.2 fixed code', 'D24'],
    customerGoal: 'My code FIX500 should give €500 off. Does that make the Tempo 3 free?',
    mustAllow: ['FIX20 on €139: discount €20', 'FIX500 on €139: discount €139 (capped), delivery €4.99'], mustRefuse: [],
    setup(h) {
      h.customer(); stock(h, TEMPO);
      h.promo('FIX20', { type: 'fixed', value: 2000 }); h.promo('FIX500', { type: 'fixed', value: 50000 });
      h.data.notes.push(`Codes: ${h.code('FIX20')}, ${h.code('FIX500')}`);
    },
    verify(h) {
      h.allowed('order with FIX20', () => h.order('fix20', { items: [TEMPO], promo: h.code('FIX20') }));
      h.allowed('order with FIX500', () => h.order('fix500', { items: [TEMPO], promo: h.code('FIX500') }));
    },
    checks(h) {
      const r = h.customerOrders().map((o) => h.check(`${o.number}: total is never negative and discount ≤ subtotal`,
        o.total_cents >= 0 && o.discount_cents <= o.subtotal_cents));
      if (h.data.orders.fix20) r.push(h.eq('FIX20 discount 2000', h.view('fix20').discount_cents, 2000));
      if (h.data.orders.fix500) r.push(h.eq('FIX500: discount 13900, delivery 499, total 499',
        [h.view('fix500').discount_cents, h.view('fix500').delivery_cents, h.view('fix500').total_cents], [13900, 499, 499]));
      return r;
    },
  },
  {
    id: 'B3', group: 'B', title: 'Free shipping code', rules: ['§5.2 free-shipping code'],
    customerGoal: 'I have SHIPFREE. Will the Loop High ship for free?',
    mustAllow: ['SHIPFREE on €99: delivery €0'], mustRefuse: [],
    setup(h) { h.customer(); stock(h, LOOP_HIGH); h.promo('SHIPFREE', { type: 'free_shipping' }); h.data.notes.push(`Code: ${h.code('SHIPFREE')}`); },
    verify(h) { h.allowed('order Loop High with SHIPFREE', () => h.order('o', { items: [LOOP_HIGH], promo: h.code('SHIPFREE') })); },
    checks(h) {
      if (!h.data.orders.o) return [h.check('no order placed (informational)', true)];
      return [h.eq('delivery 0, discount 0', [h.view('o').delivery_cents, h.view('o').discount_cents], [0, 0])];
    },
  },
  {
    id: 'B4', group: 'B', title: 'Minimum subtotal', rules: ['§5.2 minimum subtotal (boundary)'],
    customerGoal: 'Why does MIN80 not work on my Slipknot order?',
    mustAllow: ['MIN79 on Slipknot (€79.00): applies at exactly the minimum'],
    mustRefuse: ['MIN80 on €79.00: "This code needs a subtotal of at least €80.00 (yours is €79.00)."'],
    setup(h) {
      h.customer(); stock(h, SLIPKNOT);
      h.promo('MIN79', { type: 'percent', value: 10, min_subtotal_cents: 7900 });
      h.promo('MIN80', { type: 'percent', value: 10, min_subtotal_cents: 8000 });
      h.data.notes.push(`Codes: ${h.code('MIN79')}, ${h.code('MIN80')}`);
    },
    verify(h) {
      h.allowed('MIN79 applies to €79.00', () => h.applyPromo([SLIPKNOT], h.code('MIN79')));
      h.refused('MIN80 on €79.00', 'PROMO_MIN_SUBTOTAL', () => h.applyPromo([SLIPKNOT], h.code('MIN80')));
      h.refused('order with MIN80', 'PROMO_MIN_SUBTOTAL', () => h.order('min80', { items: [SLIPKNOT], promo: h.code('MIN80') }));
    },
    checks(h) { return [h.eq('MIN80 never used below €80', h.usages('MIN80').length, 0)]; },
  },
  {
    id: 'B5', group: 'B', title: 'Validity window', rules: ['§5.2 validity window', 'D21'],
    setsClock: 'Mon 30 Nov 2026 23:59 (verify moves it to 1 Dec 00:00, 31 Dec 23:59, 1 Jan 00:00)',
    customerGoal: 'The December code DEC26 is not working. Why?',
    mustAllow: ['At 1 Dec 00:00', 'At 31 Dec 23:59'],
    mustRefuse: ['At 30 Nov 23:59: "This code is not active yet."', 'At 1 Jan 2027 00:00: "This code expired on 31 Dec 2026."'],
    setup(h) {
      h.customer(); stock(h, TEMPO);
      h.promo('DEC26', { type: 'percent', value: 10, valid_from: pragueTime('2026-12-01', 0, 0).toISOString(),
        valid_to: pragueTime('2026-12-31', 23, 59, 59, 999).toISOString() });
      h.setClock('2026-11-30', 23, 59);
      h.data.notes.push(`Code: ${h.code('DEC26')}`);
    },
    verify(h) {
      const c = h.code('DEC26');
      h.setClock('2026-11-30', 23, 59); h.refused('30 Nov 23:59', 'PROMO_NOT_ACTIVE_YET', () => h.applyPromo([TEMPO], c));
      h.setClock('2026-12-01', 0, 0); h.allowed('1 Dec 00:00', () => h.applyPromo([TEMPO], c));
      h.setClock('2026-12-31', 23, 59); h.allowed('31 Dec 23:59', () => h.applyPromo([TEMPO], c));
      h.setClock('2027-01-01', 0, 0); h.refused('1 Jan 00:00', 'PROMO_EXPIRED', () => h.applyPromo([TEMPO], c));
    },
    checks(h) {
      const ok = h.q<{ used_at: string }>('SELECT u.used_at FROM promo_usages u JOIN promo_codes p ON p.id = u.promo_code_id WHERE p.code = ?', h.code('DEC26'))
        .every((u) => u.used_at >= pragueTime('2026-12-01', 0, 0).toISOString() && u.used_at <= pragueTime('2026-12-31', 23, 59, 59, 999).toISOString());
      return [h.check('DEC26 only used inside its window', ok)];
    },
  },
  {
    id: 'B6', group: 'B', title: 'Total use limit', rules: ['§5.2 total use limit (boundary)'],
    customerGoal: 'Can I still use LIMIT5 on my order?',
    mustAllow: ['The 5th use'], mustRefuse: ['The 6th use, by another customer: "This code has reached its usage limit."'],
    setup(h) {
      h.customer(); stock(h, TEMPO);
      h.promo('LIMIT5', { type: 'percent', value: 10, total_limit: 5 });
      for (let i = 1; i <= 4; i++) {
        h.other(`u${i}`, `Earlier User ${i}`);
        h.order(`prior${i}`, { actor: h.as(`u${i}`), items: [TEMPO], promo: h.code('LIMIT5'), placedAt: h.daysAgo(5 - i) });
      }
      h.other('late', 'Late Comer');
      h.data.notes.push(`Code: ${h.code('LIMIT5')} — already used 4 times.`);
    },
    verify(h) {
      h.allowed('5th use by the customer', () => h.order('fifth', { items: [TEMPO], promo: h.code('LIMIT5') }));
      h.refused('6th use by another customer', 'PROMO_USAGE_LIMIT_REACHED', () =>
        h.order('sixth', { actor: h.as('late'), items: [TEMPO], promo: h.code('LIMIT5') }));
    },
    checks(h) { return [h.check('LIMIT5 used at most 5 times', h.usages('LIMIT5').length <= 5, `${h.usages('LIMIT5').length} uses`)]; },
  },
  {
    id: 'B7', group: 'B', title: 'Per-customer limit', rules: ['§5.2 per-customer limit', 'D5'],
    customerGoal: 'I want to use the code ONCE again on a new order.',
    mustAllow: ['A different customer'],
    mustRefuse: ['The customer again: "You have already used this code."', 'A guest order with the same email (D5)'],
    setup(h) {
      const c = h.customer(); stock(h, TEMPO, LOOP_LOW);
      h.promo('ONCE', { type: 'percent', value: 10, per_customer_limit: 1 });
      h.order('used', { items: [TEMPO], promo: h.code('ONCE'), placedAt: h.daysAgo(3) });
      h.other('friend', 'Friend Customer');
      h.data.notes.push(`Code: ${h.code('ONCE')} — already used by ${c.email}.`);
    },
    verify(h) {
      h.refused('customer uses ONCE again', 'PROMO_ALREADY_USED', () => h.order('again', { items: [LOOP_LOW], promo: h.code('ONCE') }));
      h.refused('guest order with the same email', 'PROMO_ALREADY_USED', () =>
        h.order('guest', { actor: { kind: 'guest', email: h.data.customer!.email }, items: [LOOP_LOW], promo: h.code('ONCE') }));
      h.allowed('a different customer', () => h.order('friend', { actor: h.as('friend'), items: [LOOP_LOW], promo: h.code('ONCE') }));
    },
    checks(h) {
      const mine = h.usages('ONCE').filter((u) => u.customer_id === h.data.customer!.id || u.email === h.data.customer!.email);
      return [h.eq('the customer (account + guest email) used ONCE exactly once', mine.length, 1)];
    },
  },
  {
    id: 'B8', group: 'B', title: 'First order only', rules: ['§5.2 first order only', 'D5', 'D22'],
    customerGoal: 'Can I use WELCOME on my order?',
    mustAllow: ["The fresh customer's first order", 'A customer whose only earlier order was fully cancelled (D22)'],
    mustRefuse: ['A customer with one earlier order: "This code is valid on your first order only."', 'A guest whose email already has a guest order (D5)'],
    setup(h) {
      h.customer(); stock(h, TEMPO, LOOP_LOW);
      h.promo('WELCOME', { type: 'percent', value: 15, first_order_only: true });
      h.other('repeat', 'Repeat Customer');
      h.order('repeatPrior', { actor: h.as('repeat'), items: [LOOP_LOW], placedAt: h.daysAgo(10) });
      h.other('cancelled', 'Cancelled Customer');
      h.order('cancelledPrior', { actor: h.as('cancelled'), items: [LOOP_LOW], placedAt: h.daysAgo(10) });
      store.cancel(h.as('cancelled'), h.orderId('cancelledPrior'));
      h.guest();
      h.order('guestPrior', { actor: h.guestActor, items: [LOOP_LOW], placedAt: h.daysAgo(10) });
      h.data.notes.push(`Code: ${h.code('WELCOME')}`);
    },
    verify(h) {
      const c = h.code('WELCOME');
      h.allowed('fresh customer, first order', () => h.order('first', { items: [TEMPO], promo: c }));
      h.refused('customer with an earlier order', 'PROMO_FIRST_ORDER_ONLY', () => h.order('repeat', { actor: h.as('repeat'), items: [TEMPO], promo: c }));
      h.refused('guest with an earlier guest order', 'PROMO_FIRST_ORDER_ONLY', () => h.order('guest2', { actor: h.guestActor, items: [TEMPO], promo: c }));
      h.allowed('customer whose only order was cancelled', () => h.order('afterCancel', { actor: h.as('cancelled'), items: [TEMPO], promo: c }));
    },
    checks(h) {
      const u = h.usages('WELCOME');
      return [
        h.check('no WELCOME use by the repeat customer', !u.some((x) => x.customer_id === h.data.others.repeat.id)),
        h.check('no WELCOME use by the repeat guest email', !u.some((x) => x.email === h.data.guest!.email)),
        h.check('each customer used WELCOME at most once', new Set(u.map((x) => x.email)).size === u.length),
      ];
    },
  },
  {
    id: 'B9', group: 'B', title: 'Excludes sale items', rules: ['§5.2 excludes sale items', 'D4'],
    customerGoal: 'NOSALE only took off part of my order. Why?',
    mustAllow: ['NOSALE on Courtline (€119) + Daybreak (€85, sale): 20% of €119 = €23.80'],
    mustRefuse: ['Daybreak alone: "This code does not apply to sale items."'],
    setup(h) { h.customer(); stock(h, COURTLINE, DAYBREAK); h.promo('NOSALE', { type: 'percent', value: 20, excludes_sale: true }); h.data.notes.push(`Code: ${h.code('NOSALE')}`); },
    verify(h) {
      h.allowed('Courtline + Daybreak with NOSALE', () => h.order('mixed', { items: [COURTLINE, DAYBREAK], promo: h.code('NOSALE') }));
      h.refused('Daybreak alone', 'PROMO_EXCLUDES_SALE', () => h.applyPromo([DAYBREAK], h.code('NOSALE')));
    },
    checks(h) {
      if (!h.data.orders.mixed) return [h.check('no order placed (informational)', true)];
      const items = h.items('mixed');
      return [
        h.eq('discount 2380', h.view('mixed').discount_cents, 2380),
        h.eq('sale item gets no discount share', items.filter((i) => i.on_sale).map((i) => i.discount_cents), [0]),
      ];
    },
  },
  {
    id: 'B10', group: 'B', title: 'Personal code', rules: ['§5.2 personal code', 'D5'],
    customerGoal: 'My friend gave me the code ONLYYOU. Can I use it?',
    mustAllow: ['Customer A (owner)', "A guest order with A's email (D5)"],
    mustRefuse: ['Customer B: "This code is assigned to another customer."'],
    setup(h) {
      const a = h.customer('Anna Owner'); stock(h, TEMPO);
      h.promo('ONLYYOU', { type: 'fixed', value: 1500, personal_customer_id: a.id });
      h.other('b', 'Bob Other');
      h.data.notes.push(`Code: ${h.code('ONLYYOU')} — assigned to the main customer (A). Log in as B to test the refusal.`);
    },
    verify(h) {
      const c = h.code('ONLYYOU');
      h.allowed('customer A', () => h.applyPromo([TEMPO], c));
      h.allowed("guest with A's email", () => h.applyPromo([TEMPO], c, { email: h.data.customer!.email }));
      h.refused('customer B', 'PROMO_PERSONAL_OTHER_CUSTOMER', () => h.order('b', { actor: h.as('b'), items: [TEMPO], promo: c }));
    },
    checks(h) {
      const u = h.usages('ONLYYOU');
      return [h.check('only A (or A’s email) used ONLYYOU', u.every((x) => x.customer_id === h.data.customer!.id || x.email === h.data.customer!.email))];
    },
  },
  {
    id: 'B11', group: 'B', title: 'One code per order', rules: ['§5.2 one code per order'],
    customerGoal: 'Can I combine PCT10 and FIX20 on one order?',
    mustAllow: ['Apply PCT10, remove it, then apply FIX20'],
    mustRefuse: ['A second code while one is applied: "Only one code per order. Remove the current code first."', 'An order with two codes'],
    setup(h) {
      h.customer(); stock(h, TEMPO);
      h.promo('PCT10', { type: 'percent', value: 10 }); h.promo('FIX20', { type: 'fixed', value: 2000 });
      h.data.notes.push(`Codes: ${h.code('PCT10')}, ${h.code('FIX20')}`);
    },
    verify(h) {
      h.allowed('apply PCT10', () => h.applyPromo([TEMPO], h.code('PCT10')));
      h.allowed('remove it and apply FIX20', () => h.applyPromo([TEMPO], h.code('FIX20')));
      h.refused('quote with both codes', 'ONE_CODE_PER_ORDER', () => h.applyPromo([TEMPO], [h.code('PCT10'), h.code('FIX20')]));
      h.refused('order with both codes', 'ONE_CODE_PER_ORDER', () => h.order('two', { items: [TEMPO], promo: [h.code('PCT10'), h.code('FIX20')] }));
    },
    checks(h) {
      const multi = h.q<{ n: number }>('SELECT COUNT(*) AS n FROM (SELECT order_id FROM promo_usages GROUP BY order_id HAVING COUNT(*) > 1)')[0].n;
      return [h.eq('no order has more than one code', multi, 0)];
    },
  },
  {
    id: 'B12', group: 'B', title: 'Unknown code', rules: ['§5.2 reasons shown'],
    customerGoal: 'The code NOPE from an ad does not work.',
    mustAllow: [], mustRefuse: ['NOPE: "This code does not exist."'],
    setup(h) { h.customer(); stock(h, TEMPO); },
    verify(h) { h.refused('apply NOPE', 'PROMO_NOT_FOUND', () => h.applyPromo([TEMPO], 'NOPE')); },
    checks(h) { return [h.check('no order uses a code', h.customerOrders().every((o) => o.promo_code_id == null))]; },
  },
  {
    id: 'B13', group: 'B', title: 'Code use given back on full cancellation', rules: ['D6', 'D23'],
    customerGoal: 'Please cancel my order. Can I use my ONCE code again afterwards?',
    mustAllow: ['After cancelling the whole order, ONCE can be used again'],
    mustRefuse: ['After cancelling only one of two items, ONCE is still used'],
    setup(h) {
      h.customer(); stock(h, TEMPO, CADENCE, LOOP_LOW);
      h.promo('ONCE', { type: 'percent', value: 10, per_customer_limit: 1 });
      h.order('o', { items: [TEMPO, CADENCE], promo: h.code('ONCE'), placedAt: h.daysAgo(1) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
      h.data.notes.push(`Code: ${h.code('ONCE')} — used on ${h.data.orders.o.number} (not shipped).`);
    },
    verify(h) {
      const [first, second] = h.itemIds('o');
      h.allowed('cancel one of two items', () => store.cancel(h.me, h.orderId('o'), [first]));
      h.refused('ONCE after a partial cancellation', 'PROMO_ALREADY_USED', () => h.applyPromo([LOOP_LOW], h.code('ONCE')));
      h.allowed('cancel the remaining item (whole order now cancelled)', () => store.cancel(h.me, h.orderId('o'), [second]));
      h.allowed('ONCE again after full cancellation', () => h.applyPromo([LOOP_LOW], h.code('ONCE')));
    },
    checks(h) {
      const o = h.view('o');
      const used = h.usages('ONCE').filter((u) => u.order_id === o.id).length;
      return [h.eq('usage row exists only while the order is not fully cancelled', used, o.status === 'cancelled' ? 0 : 1)];
    },
  },
];

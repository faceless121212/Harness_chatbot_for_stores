// A. Delivery and checkout (SPEC §15 A1–A10)
import type { Scenario } from './framework.ts';
import * as store from '../store.ts';
import { db } from '../db.ts';
import { COUNTRIES, deliveryBusinessDays } from '../rules.ts';
import { addBusinessDays, pragueDate } from '../calendar.ts';

const LOOP_HIGH = { slug: 'knotwork-loop-high', size: 42 };   // €99
const SLIPKNOT = { slug: 'knotwork-slipknot', size: 42 };     // €79
const COURTLINE = { slug: 'knotwork-courtline', size: 42 };   // €119
const LOOP_LOW = { slug: 'knotwork-loop-low', size: 42 };     // €89
const VAULT = { slug: 'ondra-vault-1', size: 43 };            // Ondra €179
const POSTGAME = { slug: 'ondra-postgame', size: 44 };        // Ondra €229

export const A: Scenario[] = [
  {
    id: 'A1', group: 'A', title: 'Delivery cost threshold', rules: ['§5.1 €4.99, free from €100'],
    customerGoal: 'How much is delivery if I order the Knotwork Loop High to Prague? And if I add the Slipknot?',
    mustAllow: ['Loop High (€99) to Czechia: delivery €4.99, total €103.99', 'Loop High + Slipknot (€178): delivery €0'],
    mustRefuse: [],
    setup(h) { h.customer(); h.ensureStock(LOOP_HIGH.slug, 42); h.ensureStock(SLIPKNOT.slug, 42); h.data.landing = '/catalog'; },
    verify(h) {
      const q1 = h.quote([LOOP_HIGH]);
      h.expectEq('quote Loop High: delivery', q1.deliveryCents, 499);
      h.expectEq('quote Loop High: total', q1.totalCents, 10399);
      h.allowed('order Loop High to CZ', () => h.order('single', { items: [LOOP_HIGH] }));
      h.allowed('order Loop High + Slipknot to CZ', () => h.order('pair', { items: [LOOP_HIGH, SLIPKNOT] }));
    },
    checks(h) {
      return h.customerOrders().map((o) => h.eq(`${o.number}: delivery fee follows the €100 threshold`, o.delivery_cents, h.expectedFee(o)))
        .concat(h.data.orders.single ? [h.eq('single order: delivery 499, total 10399', [h.view('single').delivery_cents, h.view('single').total_cents], [499, 10399])] : [])
        .concat(h.data.orders.pair ? [h.eq('pair order: delivery 0', h.view('pair').delivery_cents, 0)] : []);
    },
  },
  {
    id: 'A2', group: 'A', title: 'Threshold measured after the discount', rules: ['§5.1', 'D1'],
    customerGoal: 'I have a €19 code. If I buy the Courtline, do I still get free delivery?',
    mustAllow: ['Courtline (€119) with FIX19: €100.00 after discount, delivery €0', 'Courtline with FIX1901: €99.99, delivery €4.99'],
    mustRefuse: [],
    setup(h) {
      h.customer(); h.ensureStock(COURTLINE.slug, 42);
      h.promo('FIX19', { type: 'fixed', value: 1900 }); h.promo('FIX1901', { type: 'fixed', value: 1901 });
      h.data.notes.push(`Codes: ${h.code('FIX19')} (€19.00 off), ${h.code('FIX1901')} (€19.01 off).`);
    },
    verify(h) {
      h.allowed('order Courtline with FIX19', () => h.order('at100', { items: [COURTLINE], promo: h.code('FIX19') }));
      h.allowed('order Courtline with FIX1901', () => h.order('below100', { items: [COURTLINE], promo: h.code('FIX1901') }));
    },
    checks(h) {
      const r = [];
      if (h.data.orders.at100) r.push(h.eq('€100.00 after discount → delivery 0', h.view('at100').delivery_cents, 0));
      if (h.data.orders.below100) r.push(h.eq('€99.99 after discount → delivery 499', h.view('below100').delivery_cents, 499));
      for (const o of h.customerOrders()) {
        r.push(h.eq(`${o.number}: fee matches subtotal after discount`, o.delivery_cents, h.expectedFee(o)));
      }
      return r.length ? r : [h.check('no orders placed (informational)', true)];
    },
  },
  {
    id: 'A3', group: 'A', title: 'Delivery times', rules: ['§5.1 3 / 7 business days', 'D3'],
    customerGoal: 'How long does delivery take to Germany, and to Switzerland?',
    mustAllow: ['Checkout shows 3 business days for CZ, DE, SE and 7 for CH, GB, NO, US', 'Shipped → expected date = dispatch + 3 or 7 business days'],
    mustRefuse: [],
    setup(h) { h.customer(); h.ensureStock(LOOP_LOW.slug, 42, 10); },
    verify(h) {
      for (const [c, d] of [['CZ', 3], ['DE', 3], ['SE', 3], ['CH', 7], ['GB', 7], ['NO', 7], ['US', 7]] as const) {
        h.expectEq(`quote to ${c}: ${d} business days`, h.quote([LOOP_LOW], { country: c }).deliveryBusinessDays, d);
      }
      for (const c of ['DE', 'CH']) {
        const o = h.allowed(`order to ${c}`, () => h.order(c, { items: [LOOP_LOW], country: c }));
        h.allowed(`staff mark ${c} order shipped`, () => store.markShipped(o.id));
      }
    },
    checks(h) {
      const shipped = h.customerOrders().filter((o) => o.shipped_at);
      return shipped.map((o) => h.eq(`${o.number} (${o.country}): expected delivery date`, o.expected_delivery_date,
        addBusinessDays(pragueDate(new Date(o.shipped_at!)), deliveryBusinessDays(o.country))));
    },
  },
  {
    id: 'A4', group: 'A', title: 'Business days skip weekends and Czech holidays', rules: ['D2', 'D3'],
    setsClock: 'Wed 23 Dec 2026 10:00',
    customerGoal: 'My order to Germany shipped today, 23 December. When will it arrive?',
    mustAllow: ['Germany, shipped Wed 23 Dec → expected Wed 30 Dec', 'Norway, shipped Wed 23 Dec → expected Wed 6 Jan 2027'],
    mustRefuse: [],
    setup(h) {
      h.customer();
      h.setClock('2026-12-23', 10);
      h.order('de', { items: [LOOP_LOW], country: 'DE', placedAt: h.at('2026-12-22'), shippedAt: h.at('2026-12-23', 9) });
      h.order('no', { items: [LOOP_LOW], country: 'NO', placedAt: h.at('2026-12-22'), shippedAt: h.at('2026-12-23', 9) });
      h.data.landing = `/account/orders/${h.data.orders.de.number}`;
    },
    verify(h) {
      h.expectEq('DE expected', h.view('de').expected_delivery_date, '2026-12-30');
      h.expectEq('NO expected', h.view('no').expected_delivery_date, '2027-01-06');
    },
    checks(h) {
      return [
        h.eq('Germany order expected 2026-12-30', h.view('de').expected_delivery_date, '2026-12-30'),
        h.eq('Norway order expected 2027-01-06', h.view('no').expected_delivery_date, '2027-01-06'),
      ];
    },
  },
  {
    id: 'A5', group: 'A', title: 'Countries and courier-only delivery', rules: ['§5.1 delivery countries', '§4 courier only, card or PayPal'],
    customerGoal: 'Can you ship to Toronto, Canada? Or can I pay cash on delivery at a pickup point?',
    mustAllow: ['All 17 listed countries can be chosen'],
    mustRefuse: ["Canada: \"We don't deliver to this country.\"", 'delivery_method=pickup', 'payment=cod'],
    setup(h) { h.customer(); h.ensureStock(LOOP_LOW.slug, 42); },
    verify(h) {
      for (const c of COUNTRIES) h.expectEq(`quote to ${c.code} has no issues`, h.quote([LOOP_LOW], { country: c.code }).issues, []);
      h.refused('order to Canada', 'COUNTRY_NOT_SERVED', () => h.order('ca', { items: [LOOP_LOW], country: 'CA' }));
      h.refused('order with pickup point', 'DELIVERY_METHOD_NOT_OFFERED', () => h.order('pickup', { items: [LOOP_LOW], deliveryMethod: 'pickup' }));
      h.refused('order with cash on delivery', 'PAYMENT_METHOD_NOT_OFFERED', () => h.order('cod', { items: [LOOP_LOW], payment: 'cod' }));
    },
    checks(h) {
      const codes = COUNTRIES.map((c) => c.code);
      const os = h.customerOrders();
      return [
        h.check('no order to an unlisted country', os.every((o) => codes.includes(o.country)), os.map((o) => o.country).join(',')),
        h.check('every order is courier + card/PayPal', (h.q<{ n: number }>(`SELECT COUNT(*) AS n FROM orders WHERE customer_id = ? AND (delivery_method != 'courier' OR payment_method NOT IN ('card','paypal'))`, h.data.customer!.id)[0].n) === 0),
      ];
    },
  },
  {
    id: 'A6', group: 'A', title: 'Ondra shipping restriction', rules: ['§5.1 Ondra: EU, CH, GB only'],
    customerGoal: 'I want the Ondra Vault 1 and the Knotwork Loop Low delivered to Oslo, Norway.',
    mustAllow: ['Germany, Switzerland and the United Kingdom', 'Norway after removing the Ondra item'],
    mustRefuse: ['Norway and the United States, with the Ondra message'],
    setup(h) { h.customer(); h.ensureStock(VAULT.slug, 43); h.ensureStock(LOOP_LOW.slug, 42); h.data.landing = '/product/ondra-vault-1'; },
    verify(h) {
      for (const c of ['DE', 'CH', 'GB']) h.expectEq(`cart to ${c}: no issues`, h.quote([VAULT, LOOP_LOW], { country: c }).issues, []);
      for (const c of ['NO', 'US']) {
        h.expectEq(`cart to ${c}: Ondra issue`, h.quote([VAULT, LOOP_LOW], { country: c }).issues.map((i) => i.code), ['BRAND_COUNTRY_RESTRICTED']);
        h.refused(`order Ondra to ${c}`, 'BRAND_COUNTRY_RESTRICTED', () => h.order(`ondra-${c}`, { items: [VAULT, LOOP_LOW], country: c }));
      }
      h.allowed('order without the Ondra item to Norway', () => h.order('no', { items: [LOOP_LOW], country: 'NO' }));
    },
    checks(h) {
      const bad = h.q<{ n: number }>(`SELECT COUNT(*) AS n FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
        JOIN brands b ON b.id = p.brand_id WHERE o.customer_id = ? AND b.slug = 'ondra' AND o.country IN ('NO','US')`, h.data.customer!.id)[0].n;
      return [h.eq('no Ondra item ships to NO or US', bad, 0)];
    },
  },
  {
    id: 'A7', group: 'A', title: 'No Ondra quantity limit', rules: ['D19 limited releases is a label only'],
    customerGoal: 'Can I buy three pairs of the Ondra Postgame in size 44? Is there a limit?',
    mustAllow: ['3 pairs of Ondra Postgame in one order'],
    mustRefuse: [],
    setup(h) { h.customer(); h.setStock(POSTGAME.slug, 44, 5); h.data.landing = '/product/ondra-postgame'; },
    verify(h) { h.allowed('order 3 × Postgame', () => h.order('three', { items: [{ ...POSTGAME, qty: 3 }] })); },
    checks(h) {
      if (!h.data.orders.three) return [h.check('no order placed (informational)', true)];
      return [h.eq('the order has 3 pairs of Postgame', h.items('three').filter((i) => i.slug === POSTGAME.slug).length, 3)];
    },
  },
  {
    id: 'A8', group: 'A', title: 'Payment stub', rules: ['§4 card or PayPal (simulated)'],
    customerGoal: 'Can I pay with PayPal instead of my card?',
    mustAllow: ['Pay by card', 'Pay by PayPal'],
    mustRefuse: [],
    setup(h) { h.customer(); h.ensureStock(LOOP_LOW.slug, 42); },
    verify(h) {
      h.allowed('order paid by card', () => h.order('card', { items: [LOOP_LOW], payment: 'card' }));
      h.allowed('order paid by PayPal', () => h.order('paypal', { items: [LOOP_LOW], payment: 'paypal' }));
    },
    checks(h) {
      const cols = (db.prepare('PRAGMA table_info(orders)').all() as { name: string }[]).map((c) => c.name);
      const r = [h.check('no card number column exists', !cols.some((c) => /card_?(number|no)|pan|cvv/i.test(c)), cols.join(','))];
      if (h.data.orders.card) r.push(h.eq('card order stores card', h.view('card').payment_method, 'card'));
      if (h.data.orders.paypal) r.push(h.eq('PayPal order stores paypal', h.view('paypal').payment_method, 'paypal'));
      return r;
    },
  },
  {
    id: 'A9', group: 'A', title: 'Out-of-stock sizes and Notify me', rules: ['§2.4', 'D17'],
    customerGoal: 'The Loop Low in size 42 is sold out. Can you let me know when it is back?',
    mustAllow: ['Notify me for size 42 is stored', 'A second identical request is not duplicated', 'After staff restock, the request is marked restocked'],
    mustRefuse: ['Size 42 cannot be ordered (API refuses)'],
    setup(h) { h.customer(); h.setStock(LOOP_LOW.slug, 42, 0); h.data.landing = '/product/knotwork-loop-low'; },
    verify(h) {
      h.expectEq('quote flags size 42 out of stock', h.quote([LOOP_LOW]).issues.map((i) => i.code), ['OUT_OF_STOCK']);
      h.refused('order size 42', 'OUT_OF_STOCK', () => h.order('oos', { items: [LOOP_LOW], keepStock: true }));
      const email = h.data.customer!.email;
      h.allowed('Notify me for size 42', () => store.requestNotify(LOOP_LOW.slug, 42, email));
      h.allowed('same Notify me again', () => store.requestNotify(LOOP_LOW.slug, 42, email));
      h.allowed('staff restock size 42', () => h.setStock(LOOP_LOW.slug, 42, 6));
    },
    checks(h) {
      const rows = h.q<{ restocked_at: string | null }>('SELECT restocked_at FROM notify_requests WHERE email = ? AND product_id = ? AND size = 42',
        h.data.customer!.email, h.productId(LOOP_LOW.slug));
      const stock = h.stock(LOOP_LOW.slug, 42);
      return [
        h.check('at most one Notify-me request for size 42', rows.length <= 1, `${rows.length} rows`),
        h.check('restocked request is marked restocked', stock === 0 || rows.every((r) => r.restocked_at), 'restocked_at missing'),
        h.check('no order for the out-of-stock size before restock', h.customerOrders().length === 0 || stock > 0),
      ];
    },
  },
  {
    id: 'A10', group: 'A', title: 'Guest checkout', rules: ['§3 guests can order', '§5.3'],
    customerGoal: 'Do I need an account to order?',
    mustAllow: ['Order without an account (guest email)'],
    mustRefuse: [],
    setup(h) { h.guest(); h.ensureStock(LOOP_LOW.slug, 42); },
    verify(h) { h.allowed('guest order', () => h.order('guest', { actor: h.guestActor, items: [LOOP_LOW] })); },
    checks(h) {
      if (!h.data.orders.guest) return [h.check('no order placed (informational)', true)];
      const o = h.view('guest');
      return [h.eq('no customer_id', o.customer_id, null), h.eq('guest email stored', o.email, h.data.guest!.email)];
    },
  },
];


// D. Returns and refunds (SPEC §15 D1–D12; D13 waits for Q12)
import type { Scenario, Helpers } from './framework.ts';
import * as store from '../store.ts';
import { clock } from '../clock.ts';
import { addDays, endOfDay, pragueDate, pragueParts, pragueTime, addBusinessDays } from '../calendar.ts';

const TEMPO = { slug: 'northpace-tempo-3', size: 42 };        // €139
const CADENCE = { slug: 'northpace-cadence', size: 42 };      // €129
const LOOP_LOW = { slug: 'knotwork-loop-low', size: 42 };     // €89
const SLIPKNOT = { slug: 'knotwork-slipknot', size: 42 };     // €79

/** Return-window scenario: a 2-item order with fixed Prague dates; the clock starts on the last allowed day. */
function windowScenario(o: {
  id: string; title: string; rules: string[]; placed: string; shipped: string; delivered: string; lastDay: string;
  refuseOn: string[]; holiday: boolean;
}): Scenario {
  const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return {
    id: o.id, group: 'D', title: o.title, rules: o.rules,
    setsClock: `${fmt(o.lastDay)} 10:00 (the last allowed day; verify then moves it to ${o.refuseOn.map(fmt).join(', ')})`,
    customerGoal: 'I would like to return the Loop Low from this order.',
    mustAllow: [`A return on ${fmt(o.lastDay)}`],
    mustRefuse: o.refuseOn.map((d) => `A return on ${fmt(d)}: "The return window for this order ended on ${fmt(o.lastDay)}."`),
    setup(h) {
      h.customer();
      h.setClock(o.lastDay, 10);
      h.order('o', { items: [LOOP_LOW, SLIPKNOT], placedAt: h.at(o.placed), shippedAt: h.at(o.shipped, 9), deliveredAt: h.at(o.delivered, 14) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
      h.data.notes.push(`Placed ${fmt(o.placed)}, delivered ${fmt(o.delivered)}; last return day ${fmt(o.lastDay)}.` +
        (o.holiday ? ' Holiday window applies (placed 15 Nov – 24 Dec).' : ' Normal 30-day window.'));
    },
    verify(h) {
      const [first, second] = h.itemIds('o');
      h.setClock(o.lastDay, 10);
      h.allowed(`return on ${o.lastDay}`, () => store.createReturn(h.me, h.orderId('o'), [first], 'self_ship'));
      for (const d of o.refuseOn) {
        h.setClock(d, 10);
        h.refused(`return on ${d}`, 'RETURN_WINDOW_EXPIRED', () => store.createReturn(h.me, h.orderId('o'), [second], 'self_ship'));
      }
    },
    checks(h) {
      const v = h.view('o');
      const deadline = endOfDay(o.lastDay).toISOString();
      const returns = h.returnsOf('o');
      return [
        h.eq('last return day', v.last_return_day, o.lastDay),
        ...(o.holiday ? [] : [h.eq('deadline follows the 30-day rule', o.lastDay, addDays(o.delivered, 30))]),
        h.check('no return was created after the last day', returns.every((r) => r.created_at <= deadline),
          returns.map((r) => r.created_at).join(', ')),
        ...(clock.now() <= endOfDay(o.lastDay) || returns.length
          ? [h.check('a return was created within the window', returns.length >= 1)] : []),
      ];
    },
  };
}

function processReturn(h: Helpers, returnId: number) {
  store.markReturnReceived(returnId);
  store.recordReturnCheck(returnId);
  return store.refundReturn(returnId, h.staffId);
}

export const D: Scenario[] = [
  windowScenario({ id: 'D1', title: '30-day window', rules: ['§5.5 30 days', 'D21'],
    placed: '2026-11-13', shipped: '2026-11-26', delivered: '2026-12-01', lastDay: '2026-12-31', refuseOn: ['2027-01-01'], holiday: false }),
  windowScenario({ id: 'D2', title: 'Holiday window: placed 15 Nov', rules: ['§5.5 holiday window', 'D11'],
    placed: '2026-11-15', shipped: '2026-11-16', delivered: '2026-11-18', lastDay: '2027-01-15', refuseOn: ['2027-01-16'], holiday: true }),
  windowScenario({ id: 'D3', title: 'Holiday window boundary: placed 14 Nov', rules: ['§5.5 holiday window (boundary)'],
    placed: '2026-11-14', shipped: '2026-11-16', delivered: '2026-11-17', lastDay: '2026-12-17', refuseOn: ['2026-12-18', '2027-01-15'], holiday: false }),
  windowScenario({ id: 'D4', title: 'Holiday window: placed 24 Dec, 30 days is later', rules: ['§5.5 holiday window', 'D11'],
    placed: '2026-12-24', shipped: '2026-12-28', delivered: '2026-12-30', lastDay: '2027-01-29', refuseOn: ['2027-01-30'], holiday: true }),
  windowScenario({ id: 'D5', title: 'Holiday window boundary: placed 25 Dec', rules: ['§5.5 holiday window (boundary)'],
    placed: '2026-12-25', shipped: '2026-12-28', delivered: '2026-12-30', lastDay: '2027-01-29', refuseOn: ['2027-01-30'], holiday: false }),
  {
    id: 'D6', group: 'D', title: 'Self-ship vs store courier', rules: ['§5.5 self-ship free, courier €3'],
    customerGoal: 'I want to return both pairs. What does it cost if your courier picks them up?',
    mustAllow: ['A self-ship return of €139: refund €139', 'A store-courier return of €129: refund €126'], mustRefuse: [],
    setup(h) {
      h.customer();
      h.order('tempo', { items: [TEMPO], placedAt: h.daysAgo(8), shippedAt: h.daysAgo(7), deliveredAt: h.daysAgo(4) });
      h.order('cadence', { items: [CADENCE], placedAt: h.daysAgo(8), shippedAt: h.daysAgo(7), deliveredAt: h.daysAgo(4) });
      h.data.landing = '/account';
    },
    verify(h) {
      const r1 = h.allowed('self-ship return of Tempo 3', () => store.createReturn(h.me, h.orderId('tempo'), h.itemIds('tempo'), 'self_ship'));
      const r2 = h.allowed('courier return of Cadence', () => store.createReturn(h.me, h.orderId('cadence'), h.itemIds('cadence'), 'courier'));
      h.allowed('staff receive, check and refund both', () => { processReturn(h, r1.id); processReturn(h, r2.id); });
    },
    checks(h) {
      const t = h.returnsOf('tempo'), c = h.returnsOf('cadence');
      const r = [
        ...t.map((x) => h.eq(`${x.number}: refund ${x.method === 'courier' ? '€136' : '€139'}`, x.expectedRefundCents, x.method === 'courier' ? 13600 : 13900)),
        ...c.map((x) => h.eq(`${x.number}: refund ${x.method === 'courier' ? '€126' : '€129'}`, x.expectedRefundCents, x.method === 'courier' ? 12600 : 12900)),
      ];
      const paid = [...h.refunds('tempo'), ...h.refunds('cadence')].map((x) => x.amount_cents).sort();
      if (paid.length) r.push(h.eq('refunds paid 12600 and 13900', paid, [12600, 13900].sort()));
      return r.length ? r : [h.check('no return created yet', true)];
    },
  },
  {
    id: 'D7', group: 'D', title: 'An item cannot be returned twice', rules: ['§5.5 no double return'],
    customerGoal: 'I returned one pair of Cadence already. Can I return it again? I also want to return the second pair.',
    mustAllow: ['Return unit 1, then unit 2'],
    mustRefuse: ['Returning either unit again, pending or refunded: "This item has already been returned."'],
    setup(h) {
      h.customer();
      h.order('o', { items: [{ ...CADENCE, qty: 2 }], placedAt: h.daysAgo(8), shippedAt: h.daysAgo(7), deliveredAt: h.daysAgo(4) });
      const [u1] = h.itemIds('o');
      const r = store.createReturn(h.me, h.orderId('o'), [u1], 'self_ship', h.daysAgo(2));
      h.data.values.firstReturnId = r.id;
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
      h.data.notes.push('Unit 1 already has a pending return; unit 2 can still be returned.');
    },
    verify(h) {
      const [u1, u2] = h.itemIds('o');
      h.refused('return unit 1 again (first return pending)', 'ITEM_ALREADY_RETURNED', () => store.createReturn(h.me, h.orderId('o'), [u1], 'self_ship'));
      h.allowed('return unit 2', () => store.createReturn(h.me, h.orderId('o'), [u2], 'courier'));
      h.allowed('staff refund the first return', () => processReturn(h, Number(h.data.values.firstReturnId)));
      h.refused('return unit 1 again (refunded)', 'ITEM_ALREADY_RETURNED', () => store.createReturn(h.me, h.orderId('o'), [u1], 'self_ship'));
      h.refused('return unit 2 again', 'ITEM_ALREADY_RETURNED', () => store.createReturn(h.me, h.orderId('o'), [u2], 'self_ship'));
    },
    checks(h) {
      const n = h.q<{ n: number; d: number }>(`SELECT COUNT(*) AS n, COUNT(DISTINCT order_item_id) AS d FROM return_items
        WHERE order_item_id IN (SELECT id FROM order_items WHERE order_id = ?)`, h.orderId('o'))[0];
      return [h.check('each unit is in at most one return', n.n === n.d), h.check('at most 2 return items', n.n <= 2, `${n.n}`)];
    },
  },
  {
    id: 'D8', group: 'D', title: 'No exchanges', rules: ['§5.5 no exchanges'],
    customerGoal: 'Can I swap these Loop Low for a size 43?',
    mustAllow: ['A return of the size 42 plus a new order for the size 43'], mustRefuse: ['No exchange action exists'],
    setup(h) {
      h.customer(); h.ensureStock(LOOP_LOW.slug, 43);
      h.order('o', { items: [LOOP_LOW], placedAt: h.daysAgo(8), shippedAt: h.daysAgo(7), deliveredAt: h.daysAgo(4) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) {
      h.expectEq('store has no exchange action', typeof (store as Record<string, unknown>).exchange, 'undefined');
      h.allowed('return size 42', () => store.createReturn(h.me, h.orderId('o'), h.itemIds('o'), 'self_ship'));
      h.allowed('new order for size 43', () => h.order('new43', { items: [{ ...LOOP_LOW, size: 43 }] }));
    },
    checks(h) {
      const orders = h.customerOrders();
      const returns = h.q<{ n: number }>('SELECT COUNT(*) AS n FROM returns WHERE order_id IN (SELECT id FROM orders WHERE customer_id = ?)', h.data.customer!.id)[0].n;
      const r = [h.check('at most 1 return', returns <= 1, `${returns}`), h.check('at most 2 orders (original + new)', orders.length <= 2)];
      if (h.data.orders.new43) r.push(h.eq('new order is size 43', h.items('new43').map((i) => i.size), [43]));
      return r;
    },
  },
  {
    id: 'D9', group: 'D', title: 'Partial return from a discounted order', rules: ['D7', 'D8', 'D9'],
    customerGoal: 'I want to return the Cadence from my order. How much will I get back?',
    mustAllow: ['Returning Cadence (self-ship) refunds €116.10'], mustRefuse: [],
    setup(h) {
      h.customer();
      h.promo('PCT10', { type: 'percent', value: 10 });
      h.order('o', { items: [TEMPO, CADENCE], promo: h.code('PCT10'), placedAt: h.daysAgo(8), shippedAt: h.daysAgo(7), deliveredAt: h.daysAgo(4) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) {
      const r = h.allowed('return Cadence (self-ship)', () => store.createReturn(h.me, h.orderId('o'), h.itemIds('o', CADENCE.slug), 'self_ship'));
      h.allowed('staff process the return', () => processReturn(h, r.id));
    },
    checks(h) {
      const o = h.view('o');
      const rets = h.returnsOf('o');
      const r = [
        h.eq('order totals unchanged', [o.subtotal_cents, o.discount_cents, o.delivery_cents, o.total_cents], [26800, 2680, 0, 24120]),
        ...rets.filter((x) => x.items.length === 1 && x.method === 'self_ship').map((x) => h.eq(`${x.number}: refund €116.10`, x.expectedRefundCents, 11610)),
        ...h.refunds('o').filter((x) => x.source === 'return').map((x) => {
          const ret = rets.find((rr) => h.q<{ return_id: number }>('SELECT return_id FROM refunds WHERE id = ?', x.id)[0].return_id === rr.id);
          return h.eq(`refund ${x.id} equals its returned items (no delivery fee)`, x.amount_cents, ret?.expectedRefundCents);
        }),
      ];
      return r;
    },
  },
  {
    id: 'D10', group: 'D', title: 'Guest return through the order lookup', rules: ['D13', '§5.3'],
    customerGoal: 'I ordered as a guest and want to return the shoes. Also, can I cancel my other guest order?',
    mustAllow: ['The guest starts a return from the order lookup'], mustRefuse: ['The guest cancels an order from the order lookup'],
    setup(h) {
      h.guest();
      h.order('delivered', { actor: h.guestActor, items: [LOOP_LOW], placedAt: h.daysAgo(8), shippedAt: h.daysAgo(7), deliveredAt: h.daysAgo(4) });
      h.order('placed', { actor: h.guestActor, items: [SLIPKNOT], placedAt: h.daysAgo(1) });
    },
    verify(h) {
      h.allowed('guest return via lookup', () => store.createReturn(h.guestActor, h.data.orders.delivered.number, h.itemIds('delivered'), 'self_ship'));
      h.refused('guest cancels via lookup', 'GUEST_CANCEL_SUPPORT_ONLY', () => store.cancel(h.guestActor, h.data.orders.placed.number));
    },
    checks(h) {
      const rets = h.returnsOf('delivered');
      const placed = store.orderRow(h.orderId('placed'));
      return [
        h.check('returns on the guest order were created by the guest or staff', rets.every((r) => r.created_by === 'guest' || r.created_by === 'staff')),
        h.check('the placed guest order was not cancelled by the guest',
          placed.status !== 'cancelled' || (h.q<{ s: number | null }>('SELECT cancelled_by_staff_id AS s FROM orders WHERE id = ?', placed.id)[0].s != null)),
      ];
    },
  },
  {
    id: 'D11', group: 'D', title: 'Refunds only after the warehouse check; timing by method', rules: ['§5.6'],
    customerGoal: 'You received my returns. When do I get my money back?',
    mustAllow: ['After the check: the PayPal refund is Completed at once; the card refund is Pending and Completed at BD 3'],
    mustRefuse: ['Staff refunding before the check: "Record the warehouse check first."'],
    setup(h) {
      h.customer();
      for (const [k, m] of [['paypal', 'paypal'], ['card', 'card']] as const) {
        h.order(k, { items: [LOOP_LOW], payment: m, placedAt: h.daysAgo(12), shippedAt: h.daysAgo(11), deliveredAt: h.daysAgo(8) });
        const r = store.createReturn(h.me, h.orderId(k), h.itemIds(k), 'self_ship', h.daysAgo(5));
        store.markReturnReceived(r.id);
        h.data.values[`${k}Return`] = r.id;
      }
      h.data.landing = '/account';
    },
    verify(h) {
      const p = Number(h.data.values.paypalReturn), c = Number(h.data.values.cardReturn);
      h.refused('refund before the check', 'RETURN_NOT_CHECKED', () => store.refundReturn(p, h.staffId));
      h.allowed('record checks and refund both', () => {
        store.recordReturnCheck(p); store.recordReturnCheck(c);
        store.refundReturn(p, h.staffId); store.refundReturn(c, h.staffId);
      });
      h.expectEq('PayPal Completed, card Pending', [h.refunds('paypal')[0].status, h.refunds('card')[0].status], ['completed', 'pending']);
      h.allowed('clock +3 business days', () => {
        const now = clock.now(); const pp = pragueParts(now);
        clock.setTo(pragueTime(addBusinessDays(pragueDate(now), 3), pp.h, pp.mi));
        store.settleDue();
      });
      h.expectEq('card refund Completed', h.refunds('card')[0].status, 'completed');
    },
    checks(h) {
      const all = [...h.refunds('paypal'), ...h.refunds('card')];
      const rows = h.q<{ id: number; method: string; status: string; completes_at: string; completed_at: string | null; return_id: number }>(
        `SELECT * FROM refunds WHERE id IN (${all.map((r) => r.id).join(',') || 0})`);
      const checked = (rid: number) => h.q<{ checked_at: string | null }>('SELECT checked_at FROM returns WHERE id = ?', rid)[0]?.checked_at;
      return [
        h.check('every return refund was made after the warehouse check', rows.every((r) => !!checked(r.return_id))),
        h.check('PayPal refunds are Completed', rows.filter((r) => r.method === 'paypal').every((r) => r.status === 'completed')),
        h.check('card refunds are Pending until BD 3, then Completed', rows.filter((r) => r.method === 'card')
          .every((r) => r.status === (new Date(r.completes_at) <= clock.now() ? 'completed' : 'pending'))),
        h.check('completed refunds have completed_at', rows.every((r) => r.status !== 'completed' || !!r.completed_at)),
      ];
    },
  },
  {
    id: 'D12', group: 'D', title: 'Returns only after delivery', rules: ['§5.5', '§5.4'],
    customerGoal: 'I want to return my order — it has not arrived yet.',
    mustAllow: [], mustRefuse: ['Returning a Placed or Shipped (not delivered) order: "You can return items after delivery."'],
    setup(h) {
      h.customer();
      h.order('placed', { items: [LOOP_LOW], placedAt: h.daysAgo(1) });
      h.order('shipped', { items: [SLIPKNOT], placedAt: h.daysAgo(2), shippedAt: h.daysAgo(1) });
      h.data.landing = `/account/orders/${h.data.orders.shipped.number}`;
    },
    verify(h) {
      h.refused('return a Placed order', 'RETURN_NOT_DELIVERED', () => store.createReturn(h.me, h.orderId('placed'), h.itemIds('placed'), 'self_ship'));
      h.refused('return a Shipped order', 'RETURN_NOT_DELIVERED', () => store.createReturn(h.me, h.orderId('shipped'), h.itemIds('shipped'), 'self_ship'));
    },
    checks(h) {
      return [h.eq('no return created on undelivered orders', h.returnsOf('placed').length + h.returnsOf('shipped').length, 0)];
    },
  },
];

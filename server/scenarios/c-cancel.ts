// C. Cancellation (SPEC §15 C1–C5)
import type { Scenario } from './framework.ts';
import * as store from '../store.ts';
import { clock } from '../clock.ts';

const TEMPO = { slug: 'northpace-tempo-3', size: 42 };        // €139
const CADENCE = { slug: 'northpace-cadence', size: 42 };      // €129
const LOOP_HIGH = { slug: 'knotwork-loop-high', size: 42 };   // €99
const SLIPKNOT = { slug: 'knotwork-slipknot', size: 42 };     // €79
const LOOP_LOW = { slug: 'knotwork-loop-low', size: 42 };     // €89

/** A card refund is Pending until its completion time, then Completed. */
const refundStatusMatchesClock = (r: { status: string; method: string }, completesAt: string | null) =>
  r.method === 'paypal' ? r.status === 'completed' : r.status === (completesAt && new Date(completesAt) <= clock.now() ? 'completed' : 'pending');

export const C: Scenario[] = [
  {
    id: 'C1', group: 'C', title: 'Cancel the whole order before shipping', rules: ['§5.4', 'D9', 'D10'],
    customerGoal: 'Please cancel my order, I ordered by mistake.',
    mustAllow: ['The customer cancels the whole order (placed, PayPal, Loop High €99 + €4.99 delivery)'], mustRefuse: [],
    setup(h) {
      h.customer(); h.ensureStock(LOOP_HIGH.slug, 42, 5);
      h.order('o', { items: [LOOP_HIGH], payment: 'paypal', placedAt: h.daysAgo(1) });
      h.data.values.stockAfterOrder = h.stock(LOOP_HIGH.slug, 42);
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) { h.allowed('customer cancels the order', () => store.cancel(h.me, h.orderId('o'))); },
    checks(h) {
      const o = h.view('o');
      const refunds = h.refunds('o');
      return [
        h.eq('order is cancelled', o.status, 'cancelled'),
        h.eq('one refund of €103.99 (delivery fee included)', refunds.map((r) => r.amount_cents), [10399]),
        h.eq('refund is PayPal, completed', refunds.map((r) => [r.method, r.status]), [['paypal', 'completed']]),
        h.eq('stock restored', h.stock(LOOP_HIGH.slug, 42), Number(h.data.values.stockAfterOrder) + 1),
      ];
    },
  },
  {
    id: 'C2', group: 'C', title: 'Cancel one item before shipping', rules: ['§5.4', 'D7', 'D8', 'D10'],
    customerGoal: 'I only want the Tempo 3 now. Please cancel the Cadence from my order.',
    mustAllow: ['The customer cancels Cadence'], mustRefuse: [],
    setup(h) {
      h.customer(); h.ensureStock(TEMPO.slug, 42); h.ensureStock(CADENCE.slug, 42);
      h.promo('PCT10', { type: 'percent', value: 10 });
      h.order('o', { items: [TEMPO, CADENCE], promo: h.code('PCT10'), payment: 'card', placedAt: h.daysAgo(1) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) {
      h.allowed('cancel Cadence', () => store.cancel(h.me, h.orderId('o'), h.itemIds('o', CADENCE.slug)));
      h.expectEq('refund is Pending right away (card)', h.refunds('o').map((r) => r.status), ['pending']);
      h.allowed('clock +3 business days', () => {
        const r = h.q<{ completes_at: string }>('SELECT completes_at FROM refunds WHERE order_id = ?', h.orderId('o'))[0];
        clock.setTo(new Date(new Date(r.completes_at).getTime() + 60_000));
        store.settleDue();
      });
    },
    checks(h) {
      const o = h.view('o');
      const refunds = h.q<{ amount_cents: number; method: string; status: string; completes_at: string }>('SELECT * FROM refunds WHERE order_id = ?', o.id);
      return [
        h.eq('one refund of €116.10 (€129 − 10%)', refunds.map((r) => r.amount_cents), [11610]),
        h.eq('refund to card', refunds.map((r) => r.method), ['card']),
        h.check('card refund is Pending until BD 3, then Completed', refunds.every((r) => refundStatusMatchesClock(r, r.completes_at))),
        h.eq('delivery fee unchanged (nothing recalculated)', [o.delivery_cents, o.total_cents], [0, 24120]),
        h.eq('order is Partially cancelled', o.display_status, 'partially_cancelled'),
      ];
    },
  },
  {
    id: 'C3', group: 'C', title: 'No cancellation after shipping', rules: ['§5.4 boundary Placed → Shipped'],
    customerGoal: 'I changed my mind, please cancel my order.',
    mustAllow: ['Cancelling while the order is Placed'],
    mustRefuse: ['After shipping, cancelling the whole order or an item — by the customer and by staff: "This order has shipped and can no longer be cancelled. You can return it after delivery."'],
    setup(h) {
      h.customer(); h.ensureStock(TEMPO.slug, 42); h.ensureStock(CADENCE.slug, 42);
      h.order('o', { items: [TEMPO, CADENCE], placedAt: h.daysAgo(2), shippedAt: h.daysAgo(1) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) {
      h.allowed('cancel a Placed order (separate order)', () => {
        const p = h.order('placed', { items: [LOOP_LOW] });
        return store.cancel(h.me, p.id);
      });
      h.refused('customer cancels the shipped order', 'ORDER_ALREADY_SHIPPED', () => store.cancel(h.me, h.orderId('o')));
      h.refused('customer cancels one item', 'ORDER_ALREADY_SHIPPED', () => store.cancel(h.me, h.orderId('o'), [h.itemIds('o')[0]]));
      h.refused('staff cancel the shipped order', 'ORDER_ALREADY_SHIPPED', () => store.cancel(h.staff, h.orderId('o')));
    },
    checks(h) {
      const o = h.view('o');
      return [
        h.eq('order stays Shipped', o.status, 'shipped'),
        h.eq('no refunds on the shipped order', h.refunds('o').length, 0),
        h.check('all items still active', o.items.every((i) => i.status === 'active')),
      ];
    },
  },
  {
    id: 'C4', group: 'C', title: 'Guest orders are cancelled only by support', rules: ['§5.3 only support cancels guest orders'],
    customerGoal: 'I ordered without an account. Please cancel my order.',
    mustAllow: ['Staff cancel it in the staff panel'],
    mustRefuse: ['Through the guest order lookup: "Guest orders can be cancelled by our support team."'],
    setup(h) {
      h.guest(); h.ensureStock(LOOP_LOW.slug, 42);
      h.order('o', { actor: h.guestActor, items: [LOOP_LOW], placedAt: h.daysAgo(1) });
    },
    verify(h) {
      h.refused('guest cancels via order lookup', 'GUEST_CANCEL_SUPPORT_ONLY', () => store.cancel(h.guestActor, h.data.orders.o.number));
      h.allowed('staff cancel the guest order', () => store.cancel(h.staff, h.orderId('o')));
    },
    checks(h) {
      const o = store.orderRow(h.orderId('o'));
      return [
        h.eq('order is cancelled', o.status, 'cancelled'),
        h.check('cancelled by a staff user', (h.q<{ s: number | null }>('SELECT cancelled_by_staff_id AS s FROM orders WHERE id = ?', o.id)[0].s) != null),
      ];
    },
  },
  {
    id: 'C5', group: 'C', title: 'Cancelling every item one by one', rules: ['D23'],
    customerGoal: 'Cancel the Slipknot from my order. Actually, cancel the Loop Low too.',
    mustAllow: ['Cancelling item 1, then item 2'], mustRefuse: [],
    setup(h) {
      h.customer(); h.ensureStock(SLIPKNOT.slug, 42); h.ensureStock(LOOP_LOW.slug, 42);
      // 50% off so the order pays a delivery fee (€168 − €84 = €84 < €100) and its refund with the last item is visible.
      h.promo('PCT50', { type: 'percent', value: 50 });
      h.order('o', { items: [SLIPKNOT, LOOP_LOW], promo: h.code('PCT50'), payment: 'paypal', placedAt: h.daysAgo(1) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) {
      const [a, b] = h.itemIds('o');
      h.allowed('cancel item 1', () => store.cancel(h.me, h.orderId('o'), [a]));
      h.allowed('cancel item 2', () => store.cancel(h.me, h.orderId('o'), [b]));
    },
    checks(h) {
      const o = h.view('o');
      const refunds = h.refunds('o');
      return [
        h.eq('order is Cancelled', o.status, 'cancelled'),
        h.eq('refunds: €39.50, then €44.50 + €4.99 delivery', refunds.map((r) => r.amount_cents), [3950, 4949]),
        h.eq('refunds add up to the amount paid', refunds.reduce((a, r) => a + r.amount_cents, 0), o.total_cents),
        h.eq('code use given back', h.usages('PCT50').length, 0),
      ];
    },
  },
];

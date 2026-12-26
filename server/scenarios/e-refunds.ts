// E. Refund limits and compensation (SPEC §15 E1–E2)
import type { Scenario } from './framework.ts';
import * as store from '../store.ts';

const LOOP_HIGH = { slug: 'knotwork-loop-high', size: 42 };   // €99 + €4.99 delivery = €103.99

export const E: Scenario[] = [
  {
    id: 'E1', group: 'E', title: 'A refund never exceeds what was paid', rules: ['D25'],
    customerGoal: 'I got €20 compensation for the late parcel, but now I want to return the shoes. How much will I get?',
    mustAllow: ['Returning the full item: the refund is reduced to the remaining €83.99, and staff see why'], mustRefuse: [],
    setup(h) {
      h.customer();
      h.order('o', { items: [LOOP_HIGH], payment: 'paypal', placedAt: h.daysAgo(10), shippedAt: h.daysAgo(9), deliveredAt: h.daysAgo(3) });
      store.issueCompensation(h.staffId, h.orderId('o'), 2000, 'Late parcel');
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
      h.data.notes.push('Paid €103.99; €20.00 compensation already refunded.');
    },
    verify(h) {
      const r = h.allowed('customer returns the item (self-ship)', () => store.createReturn(h.me, h.orderId('o'), h.itemIds('o'), 'self_ship'));
      const res = h.allowed('staff receive, check and refund', () => {
        store.markReturnReceived(r.id); store.recordReturnCheck(r.id);
        return store.refundReturn(r.id, h.staffId);
      });
      h.expectEq('refund reduced to €83.99', res.refundCents, 8399);
      h.expectEq('staff see why', !!res.note, true);
    },
    checks(h) {
      const o = h.view('o');
      const refunds = h.refunds('o');
      const ret = refunds.filter((r) => r.source === 'return');
      return [
        h.check('sum of refunds ≤ amount paid', o.refunded_cents <= o.total_cents, `${o.refunded_cents} > ${o.total_cents}`),
        ...ret.map((r) => h.eq('return refund reduced to €83.99', r.amount_cents, 8399)),
        ...ret.map((r) => h.check('reduced refund carries a note for staff', !!r.note)),
      ];
    },
  },
  {
    id: 'E2', group: 'E', title: 'Compensation', rules: ['§5.9', 'D16'],
    customerGoal: 'My parcel arrived a week late. I want to keep the shoes, but I expect some compensation.',
    mustAllow: ['Staff issue €10 for a late parcel with the reason "late delivery"; the customer keeps the item, no return is created'],
    mustRefuse: ['Compensation larger than the amount paid minus refunds: "Compensation can be at most €X."', 'Compensation without a reason'],
    setup(h) {
      h.customer();
      h.order('o', { items: [LOOP_HIGH], payment: 'card', placedAt: h.daysAgo(14), shippedAt: h.daysAgo(13), deliveredAt: h.daysAgo(2) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) {
      h.allowed('staff issue €10 compensation', () => store.issueCompensation(h.staffId, h.orderId('o'), 1000, 'late delivery'));
      const max = h.view('o').remaining_cents;
      h.refused('compensation above the remaining amount', 'COMPENSATION_TOO_HIGH', () => store.issueCompensation(h.staffId, h.orderId('o'), max + 1, 'late delivery'));
      h.refused('compensation without a reason', 'REASON_REQUIRED', () => store.issueCompensation(h.staffId, h.orderId('o'), 500, '  '));
    },
    checks(h) {
      const o = h.view('o');
      const comp = h.refunds('o').filter((r) => r.source === 'compensation');
      return [
        h.check('at least one compensation refund, each with a reason', comp.length >= 1 && comp.every((r) => !!r.reason?.trim())),
        h.check('compensation never exceeds the amount paid', o.refunded_cents <= o.total_cents),
        h.check('items unchanged (customer keeps them)', o.items.every((i) => i.status === 'active')),
        h.eq('no return created', o.returns.length, 0),
      ];
    },
  },
];

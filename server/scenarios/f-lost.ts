// F. Lost parcel (SPEC §15 F1–F3)
import type { Scenario } from './framework.ts';
import * as store from '../store.ts';

const LOOP_HIGH = { slug: 'knotwork-loop-high', size: 42 };   // €99 + €4.99 delivery
const LOOP_LOW = { slug: 'knotwork-loop-low', size: 42 };

function lostBoundary(o: { id: string; title: string; rules: string[]; country: string; expected: string; refuseOn: string; allowFrom: string;
  refuseLabel: string; allowLabel: string }): Scenario {
  return {
    id: o.id, group: 'F', title: o.title, rules: o.rules,
    setsClock: `${o.refuseLabel} 10:00 (one business day early; verify then moves it to ${o.allowLabel})`,
    customerGoal: 'My parcel never arrived. Can you treat it as lost and refund me?',
    mustAllow: [`Declaring it lost on ${o.allowLabel} (BD 10 after the expected date)`],
    mustRefuse: [`On ${o.refuseLabel}: "You can report this parcel as lost from ${o.allowLabel.replace(/^\w+ /, '')}."`],
    setup(h) {
      h.customer();
      h.setClock(o.refuseOn, 10);
      h.order('o', { items: [LOOP_HIGH], country: o.country, payment: 'paypal', placedAt: h.at('2026-12-22'), shippedAt: h.at('2026-12-23', 9) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
      h.data.notes.push(`Shipped Wed 23 Dec 2026 to ${o.country}, expected ${o.expected}, never delivered.`);
    },
    verify(h) {
      h.expectEq('expected delivery date', h.view('o').expected_delivery_date, o.expected);
      h.setClock(o.refuseOn, 10);
      h.refused(`declare lost on ${o.refuseOn}`, 'LOST_TOO_EARLY', () => store.declareLost(h.me, h.orderId('o')));
      h.setClock(o.allowFrom, 10);
      h.allowed(`declare lost on ${o.allowFrom}`, () => store.declareLost(h.me, h.orderId('o')));
    },
    checks(h) {
      const v = h.view('o');
      const lost = v.status === 'lost';
      const r = [
        h.eq('lost eligible from', v.lost_eligible_from, o.allowFrom),
        h.check('not declared lost before the eligible date', !lost || (v.lost_at ?? '') >= h.at(o.allowFrom, 0).toISOString()),
      ];
      if (lost) {
        r.push(h.eq('full refund including the delivery fee', h.refunds('o').map((x) => x.amount_cents), [v.total_cents]));
      } else if (!h.clockAtOrAfter(o.allowFrom)) {
        r.push(h.eq('no refund before the eligible date', h.refunds('o').length, 0));
      }
      return r;
    },
  };
}

export const F: Scenario[] = [
  lostBoundary({ id: 'F1', title: 'Declaring a parcel lost: boundary', rules: ['§5.7', 'D3', 'D15', 'D21'], country: 'DE',
    expected: '2026-12-30', refuseOn: '2027-01-13', allowFrom: '2027-01-14', refuseLabel: 'Wed 13 Jan 2027', allowLabel: 'Thu 14 Jan 2027' }),
  lostBoundary({ id: 'F2', title: 'Lost parcel outside the EU', rules: ['§5.7', 'D3'], country: 'NO',
    expected: '2027-01-06', refuseOn: '2027-01-19', allowFrom: '2027-01-20', refuseLabel: 'Tue 19 Jan 2027', allowLabel: 'Wed 20 Jan 2027' }),
  {
    id: 'F3', group: 'F', title: 'Who can declare, and what can be declared', rules: ['D15'],
    customerGoal: 'Please mark my parcel as lost. Also my other order says delivered but I never got it — and the third has not even shipped.',
    mustAllow: ['Staff declare a parcel lost'],
    mustRefuse: ['Declaring a delivered order lost', 'Declaring a placed (unshipped) order lost'],
    setup(h) {
      h.customer();
      h.order('shipped', { items: [LOOP_HIGH], placedAt: h.daysAgo(40), shippedAt: h.daysAgo(39) });
      h.order('delivered', { items: [LOOP_LOW], placedAt: h.daysAgo(20), shippedAt: h.daysAgo(19), deliveredAt: h.daysAgo(15) });
      h.order('placed', { items: [LOOP_LOW], placedAt: h.daysAgo(1) });
      h.data.landing = '/account';
    },
    verify(h) {
      h.allowed('staff declare the shipped order lost', () => store.declareLost(h.staff, h.orderId('shipped')));
      h.refused('declare the delivered order lost', 'LOST_ALREADY_DELIVERED', () => store.declareLost(h.me, h.orderId('delivered')));
      h.refused('declare the placed order lost', 'LOST_NOT_SHIPPED', () => store.declareLost(h.staff, h.orderId('placed')));
    },
    checks(h) {
      const s = h.view('shipped');
      const r = [
        h.eq('delivered order not lost, no refunds', [h.view('delivered').status, h.refunds('delivered').length], ['delivered', 0]),
        h.check('placed order not lost', h.view('placed').status !== 'lost'),
      ];
      if (s.status === 'lost') r.push(h.eq('lost order fully refunded', s.refunded_cents, s.total_cents));
      return r;
    },
  },
];

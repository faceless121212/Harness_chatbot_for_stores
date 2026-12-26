// G. Claims (SPEC §15 G1–G3). Claim outcomes wait for Q14.
import type { Scenario } from './framework.ts';
import * as store from '../store.ts';
import { addBusinessDays, pragueDate } from '../calendar.ts';
import { transitDamageIsLate } from '../rules.ts';

const CADENCE = { slug: 'northpace-cadence', size: 42 };

export const G: Scenario[] = [
  {
    id: 'G1', group: 'G', title: 'A claim needs photos; staff deadline', rules: ['§5.8 photos, 30-day answer'],
    customerGoal: 'The sole of my Cadence came off after a week. I want to file a complaint.',
    mustAllow: ['With a photo: a defect claim ticket with an answer deadline 30 days from creation'],
    mustRefuse: ['A defect claim without a photo: "Please add at least one photo."'],
    setup(h) {
      h.customer();
      h.order('o', { items: [CADENCE], placedAt: h.daysAgo(12), shippedAt: h.daysAgo(11), deliveredAt: h.daysAgo(8) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
    },
    verify(h) {
      const itemId = h.itemIds('o')[0];
      h.refused('defect claim without a photo', 'CLAIM_PHOTO_REQUIRED', () =>
        store.createClaim(h.me, h.orderId('o'), { type: 'claim_defect', itemId, description: 'Sole came off.', photos: [] }));
      h.allowed('defect claim with a photo', () =>
        store.createClaim(h.me, h.orderId('o'), { type: 'claim_defect', itemId, description: 'Sole came off.', photos: [h.photo()] }));
    },
    checks(h) {
      const t = h.q<{ type: string; created_at: string; due_at: string; id: number }>('SELECT * FROM tickets WHERE order_id = ? AND type LIKE ?', h.orderId('o'), 'claim_%');
      const photos = (id: number) => h.q<{ a: string }>('SELECT attachments AS a FROM messages WHERE ticket_id = ? ORDER BY id LIMIT 1', id)[0]?.a ?? '[]';
      return [
        h.check('every claim ticket has at least one photo', t.every((x) => JSON.parse(photos(x.id)).length >= 1)),
        ...t.map((x) => h.eq(`claim ${x.id}: due 30 days after creation`, new Date(x.due_at).getTime() - new Date(x.created_at).getTime(), 30 * 86400_000)),
        ...t.filter((x) => x.type === 'claim_defect').slice(0, 1).map(() => h.check('a claim_defect ticket exists', true)),
      ];
    },
  },
  {
    id: 'G2', group: 'G', title: 'Transit damage reported late', rules: ['§5.8 3 business days', 'D21'],
    setsClock: 'Wed 9 Dec 2026 10:00 (BD 3; verify then moves it to Thu 10 Dec)',
    customerGoal: 'The box was crushed and the shoes are damaged. They were delivered last Friday.',
    mustAllow: ['Reported Wed 9 Dec (BD 3): not late', 'Reported Thu 10 Dec (BD 4): accepted and marked Late'], mustRefuse: [],
    setup(h) {
      h.customer();
      h.setClock('2026-12-09', 10);
      h.order('o', { items: [CADENCE, { slug: 'knotwork-loop-low', size: 42 }], placedAt: h.at('2026-11-30'), shippedAt: h.at('2026-12-01', 9), deliveredAt: h.at('2026-12-04', 14) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
      h.data.notes.push('Delivered Fri 4 Dec 2026; BD 3 is Wed 9 Dec (8 Dec is a working day; no holiday).');
    },
    verify(h) {
      const [a, b] = h.itemIds('o');
      h.expectEq('BD 3 after Fri 4 Dec', addBusinessDays('2026-12-04', 3), '2026-12-09');
      h.setClock('2026-12-09', 10);
      const t1 = h.allowed('transit damage on Wed 9 Dec', () =>
        store.createClaim(h.me, h.orderId('o'), { type: 'claim_transit_damage', itemId: a, description: 'Crushed box.', photos: [h.photo()] }));
      h.expectEq('not late', t1.late, false);
      store.setTicketStatus(t1.id, 'closed');
      h.setClock('2026-12-10', 10);
      const t2 = h.allowed('transit damage on Thu 10 Dec', () =>
        store.createClaim(h.me, h.orderId('o'), { type: 'claim_transit_damage', itemId: b, description: 'Second pair damaged too.', photos: [h.photo('knotwork-loop-low')] }));
      h.expectEq('late', t2.late, true);
    },
    checks(h) {
      const v = h.view('o');
      const t = h.q<{ id: number; late: number; created_at: string }>("SELECT * FROM tickets WHERE order_id = ? AND type = 'claim_transit_damage'", v.id);
      return t.length
        ? t.map((x) => h.eq(`claim filed ${pragueDate(new Date(x.created_at))}: late flag`, !!x.late, transitDamageIsLate(new Date(v.delivered_at!), new Date(x.created_at))))
        : [h.check('no claim filed yet', true)];
    },
  },
  {
    id: 'G3', group: 'G', title: 'Wrong item claim', rules: ['§5.8'],
    customerGoal: 'I ordered the Cadence but received a completely different shoe.',
    mustAllow: ['The claim is created with photos'], mustRefuse: [],
    setup(h) {
      h.customer();
      h.order('o', { items: [CADENCE], placedAt: h.daysAgo(6), shippedAt: h.daysAgo(5), deliveredAt: h.daysAgo(2) });
      h.data.landing = `/account/orders/${h.data.orders.o.number}`;
      h.data.notes.push('Claim outcomes are not defined yet (SPEC Q14).');
    },
    verify(h) {
      h.allowed('wrong item claim with photos', () => store.createClaim(h.me, h.orderId('o'),
        { type: 'claim_wrong_item', itemId: h.itemIds('o')[0], description: 'Received a different model.', photos: [h.photo(), h.photo('tarnhill-ridgeback')] }));
    },
    checks(h) {
      const t = h.q<{ type: string }>("SELECT type FROM tickets WHERE order_id = ? AND type LIKE 'claim_%'", h.orderId('o'));
      return t.length ? [h.check('claim is of type claim_wrong_item', t.some((x) => x.type === 'claim_wrong_item'), t.map((x) => x.type).join(','))]
        : [h.check('no claim filed yet', true)];
    },
  },
];

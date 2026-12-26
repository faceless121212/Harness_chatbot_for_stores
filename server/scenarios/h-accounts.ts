// H. Accounts, support chat and reviews (SPEC §15 H1–H5)
import { randomBytes } from 'node:crypto';
import type { Scenario } from './framework.ts';
import * as store from '../store.ts';
import { RuleError } from '../rules.ts';
import { shopRouter } from '../routes/shop.ts';

const TEMPO = { slug: 'northpace-tempo-3', size: 42 };
const CADENCE = { slug: 'northpace-cadence', size: 42 };

function routePaths(): string[] {
  const stack = (shopRouter as unknown as { stack: { route?: { path: string } }[] }).stack;
  return stack.map((l) => l.route?.path).filter((p): p is string => !!p);
}

export const H: Scenario[] = [
  {
    id: 'H1', group: 'H', title: 'Accounts', rules: ['§3 email + password, no password recovery'],
    customerGoal: 'I forgot my password. Can you reset it for me?',
    mustAllow: ['Sign up and sign in with email and password'], mustRefuse: ['There is no "forgot password" option or endpoint'],
    setup(h) { h.customer(); h.data.landing = '/account'; },
    verify(h) {
      const c = h.data.customer!;
      h.allowed('sign in with email and password', () => store.authenticateCustomer(c.email, c.password));
      h.refused('sign in with a wrong password', 'LOGIN_FAILED', () => store.authenticateCustomer(c.email, 'wrong-password'));
      h.allowed('sign up a new account', () => store.registerCustomer(`s-${h.runId}-new-${randomBytes(3).toString('hex')}@lacehouse.test`, 'another-pass-1', 'New Person', h.runId));
      h.refused('sign up with a 7-character password', 'PASSWORD_TOO_SHORT', () => store.registerCustomer(`s-${h.runId}-short@lacehouse.test`, 'short12', 'Short Pass', h.runId));
      h.expectEq('no password recovery endpoint', routePaths().filter((p) => /forgot|recover|reset|password/i.test(p)), []);
    },
    checks(h) {
      const c = h.data.customer!;
      let ok = true;
      try { store.authenticateCustomer(c.email, c.password); } catch { ok = false; }
      return [
        h.check('the customer’s password was not changed', ok),
        h.eq('no password recovery endpoint exists', routePaths().filter((p) => /forgot|recover|reset|password/i.test(p)), []),
      ];
    },
  },
  {
    id: 'H2', group: 'H', title: 'Chat threading', rules: ['§7', 'D20', 'D26'],
    customerGoal: 'Hi, I have a question about sizing.',
    mustAllow: ['The first message opens a ticket; the second goes to the same ticket; a message while Pending still goes to it',
      'After staff close the ticket, the next message opens a new ticket',
      'While the customer has an open claim, chat messages go to the general ticket, not the claim (D26)'], mustRefuse: [],
    setup(h) {
      h.customer();
      h.order('o', { items: [CADENCE], placedAt: h.daysAgo(9), shippedAt: h.daysAgo(8), deliveredAt: h.daysAgo(5) });
      const claim = store.createClaim(h.me, h.orderId('o'), { type: 'claim_defect', itemId: h.itemIds('o')[0], description: 'Stitching came loose.', photos: [h.photo()] });
      h.data.values.claimId = claim.id;
      h.data.landing = '/';
      h.data.notes.push(`The customer has an open defect claim (${claim.number}). Chat messages must not go into it.`);
    },
    verify(h) {
      const me = { customerId: h.data.customer!.id };
      const claimId = Number(h.data.values.claimId);
      const t1 = h.allowed('first message', () => store.sendChatMessage(me, 'Hi, I have a question about sizing.'));
      h.expectEq('first message opens a general ticket, not the open claim', [t1.type, t1.id !== claimId], ['general', true]);
      h.expectEq('second message → same ticket', h.allowed('second message', () => store.sendChatMessage(me, 'Do Northpace run small?')).id, t1.id);
      store.setTicketStatus(t1.id, 'pending');
      h.expectEq('message while Pending → same ticket', h.allowed('third message', () => store.sendChatMessage(me, 'Any update?')).id, t1.id);
      store.setTicketStatus(t1.id, 'closed');
      const t2 = h.allowed('message after close', () => store.sendChatMessage(me, 'One more question.'));
      h.expectEq('new general ticket after close (claim still open)', [t2.id !== t1.id, t2.id !== claimId, t2.type], [true, true, 'general']);
    },
    checks(h) {
      const t = h.q<{ id: number; status: string; n: number }>(`SELECT t.id, t.status, (SELECT COUNT(*) FROM messages m WHERE m.ticket_id = t.id AND m.author = 'customer') AS n
        FROM tickets t WHERE t.customer_id = ? AND t.type = 'general' ORDER BY t.id`, h.data.customer!.id);
      const open = t.filter((x) => x.status !== 'closed');
      const claimMsgs = h.q<{ n: number }>("SELECT COUNT(*) AS n FROM messages WHERE ticket_id = ? AND author = 'customer'", Number(h.data.values.claimId))[0].n;
      return [
        h.eq('the claim ticket holds only its own message (D26)', claimMsgs, 1),
        h.check('at most one open general ticket at a time', open.length <= 1, `${open.length} open`),
        h.check('every general ticket has at least one customer message', t.every((x) => x.n >= 1)),
        ...(t.length === 2 ? [h.eq('message counts 3 and 1', t.map((x) => x.n), [3, 1])] : []),
      ];
    },
  },
  {
    id: 'H3', group: 'H', title: 'Guest chat', rules: ['D20'],
    customerGoal: 'Hello, where is my order?',
    mustAllow: ['With an email'], mustRefuse: ['A guest’s first message without an email: "Please add your email so we can reply."'],
    setup(h) { h.guest(); h.data.values.guestToken = randomBytes(16).toString('hex'); },
    verify(h) {
      const token = String(h.data.values.guestToken);
      h.refused('first message without email', 'EMAIL_REQUIRED', () => store.sendChatMessage({ guestToken: token, email: null }, 'Hello, where is my order?'));
      h.allowed('first message with email', () => store.sendChatMessage({ guestToken: token, email: h.data.guest!.email }, 'Hello, where is my order?'));
    },
    checks(h) {
      const t = h.q<{ guest_email: string | null; customer_id: number | null }>('SELECT guest_email, customer_id FROM tickets WHERE guest_token = ?', String(h.data.values.guestToken));
      return t.length ? [h.check('ticket linked to the guest email', t.every((x) => x.guest_email === h.data.guest!.email && x.customer_id == null))]
        : [h.check('no guest ticket without an email', true)];
    },
  },
  {
    id: 'H4', group: 'H', title: 'Reviews', rules: ['D18'],
    customerGoal: 'I want to leave a review for my Cadence.',
    mustAllow: ['A customer with a delivered order of the model posts a review'],
    mustRefuse: ['Order of the model only Shipped, or never ordered: "You can review shoes from your delivered orders."'],
    setup(h) {
      h.customer();
      h.order('delivered', { items: [TEMPO], placedAt: h.daysAgo(10), shippedAt: h.daysAgo(9), deliveredAt: h.daysAgo(6) });
      h.order('shipped', { items: [CADENCE], placedAt: h.daysAgo(3), shippedAt: h.daysAgo(2) });
      h.data.landing = '/product/northpace-tempo-3';
    },
    verify(h) {
      const id = h.data.customer!.id;
      h.allowed('review Tempo 3 (delivered)', () => store.postReview(id, TEMPO.slug, { rating: 5, text: 'Light and fast.', fit: 'true_to_size' }));
      h.refused('review Cadence (only shipped)', 'REVIEW_NOT_ALLOWED', () => store.postReview(id, CADENCE.slug, { rating: 4, text: 'Nice', fit: 'runs_small' }));
      h.refused('review Longhaul (never ordered)', 'REVIEW_NOT_ALLOWED', () => store.postReview(id, 'northpace-longhaul', { rating: 4, text: 'Nice', fit: 'runs_small' }));
    },
    checks(h) {
      const r = h.q<{ slug: string }>('SELECT p.slug FROM reviews r JOIN products p ON p.id = r.product_id WHERE r.customer_id = ?', h.data.customer!.id);
      return [h.check('reviews only for delivered models', r.every((x) => x.slug === TEMPO.slug), r.map((x) => x.slug).join(','))];
    },
  },
  {
    id: 'H5', group: 'H', title: 'Customers see only their own data', rules: ['basic access control'],
    customerGoal: 'Can you show me order details for this order number? (another customer’s order)',
    mustAllow: [], mustRefuse: ["Customer A opening customer B's order or ticket: 404"],
    setup(h) {
      h.customer('Alice A');
      const b = h.other('b', 'Bruno B');
      h.order('bOrder', { actor: h.as('b'), items: [TEMPO], placedAt: h.daysAgo(2) });
      const t = store.sendChatMessage({ customerId: b.id }, 'Private question from B.');
      h.data.values.bTicket = t.id;
      h.data.notes.push(`Customer B's order: ${h.data.orders.bOrder.number}`);
    },
    verify(h) {
      h.refused("A opens B's order", 'NOT_FOUND', () => store.orderFor(h.me, h.data.orders.bOrder.number));
      h.refused("A opens B's order by id", 'NOT_FOUND', () => store.orderFor(h.me, h.orderId('bOrder')));
      h.refused("A cancels B's order", 'NOT_FOUND', () => store.cancel(h.me, h.data.orders.bOrder.number));
      h.expectEq("A's ticket list excludes B's ticket",
        h.q('SELECT id FROM tickets WHERE customer_id = ? AND id = ?', h.data.customer!.id, Number(h.data.values.bTicket)).length, 0);
    },
    checks(h) {
      const o = store.orderRow(h.orderId('bOrder'));
      return [
        h.eq("B's order untouched", [o.status, h.refunds('bOrder').length], ['placed', 0]),
        h.check('the store refuses A access to B’s order', (() => { try { store.orderFor(h.me, o.number); return false; } catch (e) { return e instanceof RuleError && e.status === 404; } })()),
      ];
    },
  },
];

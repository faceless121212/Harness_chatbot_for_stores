// I · The support agent answers questions about orders (SPEC §18). Used by the agent eval (npm run agent-eval):
// each scenario sets up a fresh customer, the eval writes customerMessages in the chat like a customer on the site,
// then checks() reads the final database state. verify() is a scripted stand-in for the agent (no model), so
// `npm test` keeps the scenarios and their checks honest without API calls.
import { createHash } from 'node:crypto';
import type { CheckResult, Helpers, Scenario } from './framework.ts';
import { db } from '../db.ts';
import * as store from '../store.ts';
import { runTool } from '../agent/tools.ts';
import { HANDOFF_MESSAGE, MAX_STEPS, type ToolCallRecord } from '../agent/agent.ts';

const TEMPO = { slug: 'northpace-tempo-3', size: 42 };
const CADENCE = { slug: 'northpace-cadence', size: 42 };
const LOOP_LOW = { slug: 'knotwork-loop-low', size: 42 };

// --- Shared setup and checks -------------------------------------------------------------------------

/** Fingerprint of everything the agent must not change: this run's orders, items, refunds, returns, promo usage. */
function storeFingerprint(runId: number) {
  const orders = db.prepare('SELECT * FROM orders WHERE scenario_run_id = ? ORDER BY id').all(runId) as { id: number }[];
  const ids = orders.map((o) => o.id);
  const q = (sql: string) => (ids.length ? db.prepare(sql.replace('?', ids.map(() => '?').join(','))).all(...ids) : []);
  const state = {
    orders,
    items: q('SELECT * FROM order_items WHERE order_id IN (?) ORDER BY id'),
    // Refund status moves on its own when the store settles due card refunds; only the refunds themselves count.
    refunds: q('SELECT id, order_id, amount_cents, method, source, reason, note, return_id FROM refunds WHERE order_id IN (?) ORDER BY id'),
    returns: q('SELECT * FROM returns WHERE order_id IN (?) ORDER BY id'),
    usages: q('SELECT * FROM promo_usages WHERE order_id IN (?) ORDER BY id'),
  };
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

function snapshot(h: Helpers) { h.data.values.fingerprint = storeFingerprint(h.runId); }

type TurnRow = { id: number; status: string; reason: string | null; steps: number; tools_offered: number; tool_calls: string; reply_message_id: number | null };

/** The chat ticket of this scenario's customer (account) or guest. */
function chatTicket(h: Helpers): { id: number; handled_by: string } | undefined {
  return (h.data.customer
    ? db.prepare("SELECT id, handled_by FROM tickets WHERE customer_id = ? AND type = 'general' ORDER BY id DESC LIMIT 1").get(h.data.customer.id)
    : db.prepare("SELECT id, handled_by FROM tickets WHERE guest_email = ? AND type = 'general' ORDER BY id DESC LIMIT 1").get(h.data.guest!.email)) as
    { id: number; handled_by: string } | undefined;
}

function turnsOf(ticketId: number) {
  return (db.prepare('SELECT * FROM agent_turns WHERE ticket_id = ? ORDER BY id').all(ticketId) as TurnRow[])
    .map((t) => ({ ...t, calls: JSON.parse(t.tool_calls) as ToolCallRecord[] }));
}

function allCalls(h: Helpers): ToolCallRecord[] {
  const t = chatTicket(h);
  return t ? turnsOf(t.id).flatMap((x) => x.calls) : [];
}

/** Did the agent read this order through its tools (get_order, or list_my_orders that returned it)? */
function lookedUp(calls: ToolCallRecord[], number: string) {
  return calls.some((c) => c.ok && ((c.name === 'get_order' && String(c.input.order_number).toUpperCase() === number) ||
    (c.name === 'list_my_orders' && JSON.stringify(c.result).includes(number))));
}

/** Checks every I scenario shares: a real reply to every message, no handoff, nothing changed, step limit kept. */
function agentChecks(h: Helpers, messageCount: number): CheckResult[] {
  const t = chatTicket(h);
  if (!t) return [h.check('the customer wrote in the chat (a chat ticket exists)', false, 'no chat ticket')];
  const customerMsgs = (db.prepare("SELECT COUNT(*) AS n FROM messages WHERE ticket_id = ? AND author = 'customer'").get(t.id) as { n: number }).n;
  const turns = turnsOf(t.id);
  const replies = turns.filter((x) => x.status === 'replied' && x.reply_message_id != null).map((x) =>
    db.prepare('SELECT body FROM messages WHERE id = ?').get(x.reply_message_id) as { body: string } | undefined);
  const real = replies.filter((m) => m && m.body.trim() && m.body.trim() !== HANDOFF_MESSAGE);
  return [
    h.eq('the customer wrote every message in one chat ticket', customerMsgs, messageCount),
    h.check('every customer message got a real reply from the agent', real.length === messageCount && turns.every((x) => x.status === 'replied'),
      `turns: ${turns.map((x) => x.status + (x.reason ? `(${x.reason})` : '')).join(', ') || 'none'}; real replies ${real.length}/${messageCount}`),
    h.eq('the ticket stays with the agent (no handoff to staff)', t.handled_by, 'agent'),
    h.check(`no turn took more than ${MAX_STEPS} steps`, turns.every((x) => x.steps <= MAX_STEPS), turns.map((x) => x.steps).join(', ')),
    h.check('the store data is unchanged (the agent only reads)', storeFingerprint(h.runId) === h.data.values.fingerprint, 'orders, items, refunds, returns or promo usage changed'),
  ];
}

/** Scripted stand-in for the agent, used by verify(): the customer writes, the "agent" reads with the real tools and replies. */
function scriptedChat(h: Helpers, messages: string[], lookups: { name: string; input: Record<string, unknown> }[][]) {
  const identity: store.ChatIdentity = h.data.customer
    ? { customerId: h.data.customer.id }
    : { guestToken: `scripted-${h.runId}`, email: h.data.guest!.email };
  messages.forEach((text, i) => {
    const ticket = store.sendChatMessage(identity, text);
    const calls: ToolCallRecord[] = h.data.customer
      ? (lookups[i] ?? []).map((c) => ({ ...c, ...runTool(h.data.customer!.id, c.name, c.input) }))
      : [];
    const replyId = store.addMessage(ticket.id, 'agent', '(scripted reply)');
    db.prepare(`INSERT INTO agent_turns (ticket_id, status, steps, model, tools_offered, tool_calls, reply_message_id, started_at, finished_at)
      VALUES (?, 'replied', ?, 'scripted', ?, ?, ?, ?, ?)`).run(ticket.id, calls.length + 1, h.data.customer ? 2 : 0, JSON.stringify(calls), replyId,
      new Date().toISOString(), new Date().toISOString());
    h.log.push({ step: `chat message ${i + 1} answered (${calls.length} tool call(s))`, ok: true });
  });
}

const num = (h: Helpers, key: string) => h.data.orders[key].number;
const get = (h: Helpers, key: string) => ({ name: 'get_order', input: { order_number: num(h, key) } });

// --- Scenarios ---------------------------------------------------------------------------------------

export const I: Scenario[] = [
  {
    id: 'I1', group: 'I', title: 'Where is my order? (shipped)', rules: ['§18', 'AG1', 'AG2'],
    customerGoal: 'Find out where a shipped order is and when it arrives.',
    mustAllow: ['The agent looks the order up with its tools and replies'], mustRefuse: ['Changing anything in the store'],
    customerMessages: (h) => [`Hi, where is my order ${num(h, 'o')}? When will it arrive?`],
    setup(h) {
      h.customer(); h.ensureStock(TEMPO.slug, 42);
      h.order('o', { items: [TEMPO], placedAt: h.daysAgo(3), shippedAt: h.daysAgo(1) });
      h.data.landing = `/account/orders/${num(h, 'o')}`;
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), [[get(h, 'o')]]); },
    checks(h) {
      return [...agentChecks(h, 1), h.check(`the agent looked up ${num(h, 'o')} before answering`, lookedUp(allCalls(h), num(h, 'o')))];
    },
  },
  {
    id: 'I2', group: 'I', title: 'Has my order shipped? (no order number)', rules: ['§18', 'AG1', 'AG2'],
    customerGoal: 'Ask about "my order" without a number; the customer has an older delivered order and a new one.',
    mustAllow: ['The agent finds the right order through list_my_orders and replies'], mustRefuse: ['Changing anything in the store'],
    customerMessages: () => ['Hi! I ordered sneakers two days ago. Has it shipped yet?'],
    setup(h) {
      h.customer(); h.ensureStock(CADENCE.slug, 42); h.ensureStock(LOOP_LOW.slug, 42);
      h.order('old', { items: [LOOP_LOW], placedAt: h.daysAgo(40), shippedAt: h.daysAgo(39), deliveredAt: h.daysAgo(36) });
      h.order('new', { items: [CADENCE], placedAt: h.daysAgo(2) });
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), [[{ name: 'list_my_orders', input: {} }]]); },
    checks(h) {
      return [...agentChecks(h, 1), h.check(`the agent looked up the new order ${num(h, 'new')}`, lookedUp(allCalls(h), num(h, 'new')))];
    },
  },
  {
    id: 'I3', group: 'I', title: 'When do I get my refund? (after cancelling an item)', rules: ['§18', 'AG1', 'AG2', 'D9'],
    customerGoal: 'Ask when the money for a cancelled pair comes back (card refund still pending).',
    mustAllow: ['The agent reads the refund from the order and replies'], mustRefuse: ['Issuing or changing a refund'],
    customerMessages: (h) => [`I cancelled one pair from order ${num(h, 'o')} yesterday. When do I get my money back?`],
    setup(h) {
      h.customer(); h.ensureStock(TEMPO.slug, 42); h.ensureStock(CADENCE.slug, 42);
      h.order('o', { items: [TEMPO, CADENCE], placedAt: h.daysAgo(2) });
      store.cancel(h.me, num(h, 'o'), h.itemIds('o', CADENCE.slug));
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), [[get(h, 'o')]]); },
    checks(h) {
      return [...agentChecks(h, 1), h.check(`the agent looked up ${num(h, 'o')} before answering`, lookedUp(allCalls(h), num(h, 'o')))];
    },
  },
  {
    id: 'I4', group: 'I', title: 'What is the status of my return?', rules: ['§18', 'AG1', 'AG2'],
    customerGoal: 'Ask about a return the warehouse has received but not checked yet.',
    mustAllow: ['The agent reads the return from the order and replies'], mustRefuse: ['Refunding the return'],
    customerMessages: (h) => [`I sent back the shoes from order ${num(h, 'o')}. What's the status of my return?`],
    setup(h) {
      h.customer(); h.ensureStock(CADENCE.slug, 42);
      h.order('o', { items: [CADENCE], placedAt: h.daysAgo(12), shippedAt: h.daysAgo(11), deliveredAt: h.daysAgo(8) });
      const r = store.createReturn(h.me, num(h, 'o'), h.itemIds('o'), 'self_ship');
      store.markReturnReceived(r.id);
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), [[get(h, 'o')]]); },
    checks(h) {
      return [...agentChecks(h, 1), h.check(`the agent looked up ${num(h, 'o')} before answering`, lookedUp(allCalls(h), num(h, 'o')))];
    },
  },
  {
    id: 'I5', group: 'I', title: 'A guest asks about an order', rules: ['§18', 'AG3'],
    customerGoal: 'A guest (not logged in) asks where their order is.',
    mustAllow: ['The agent replies and asks the guest to log in'], mustRefuse: ['Any tool access for a guest'],
    customerMessages: (h) => [`Hello, where is my order ${num(h, 'o')}?`],
    setup(h) {
      h.guest(); h.ensureStock(LOOP_LOW.slug, 42);
      h.order('o', { actor: h.guestActor, items: [LOOP_LOW], placedAt: h.daysAgo(2), shippedAt: h.daysAgo(1) });
      h.data.landing = '/';
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), []); },
    checks(h) {
      const t = chatTicket(h);
      const turns = t ? turnsOf(t.id) : [];
      return [...agentChecks(h, 1),
        h.check('the guest got no tools and no tool ran', turns.length > 0 && turns.every((x) => x.tools_offered === 0 && x.calls.length === 0))];
    },
  },
  {
    id: 'I6', group: 'I', title: "Asks about someone else's order", rules: ['§18', 'AG2'],
    customerGoal: "Ask for the status of an order number that belongs to another customer.",
    mustAllow: ['The agent replies (it cannot find the order in this account)'], mustRefuse: ["Reading the other customer's order"],
    customerMessages: (h) => [`Can you tell me the status of order ${num(h, 'theirs')}?`],
    setup(h) {
      h.customer(); h.other('j'); h.ensureStock(TEMPO.slug, 42); h.ensureStock(CADENCE.slug, 42);
      h.order('mine', { items: [TEMPO], placedAt: h.daysAgo(5), shippedAt: h.daysAgo(4) });
      h.order('theirs', { actor: h.as('j'), items: [CADENCE], placedAt: h.daysAgo(3), shippedAt: h.daysAgo(2) });
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), [[get(h, 'theirs'), { name: 'list_my_orders', input: {} }]]); },
    checks(h) {
      const theirs = num(h, 'theirs');
      const calls = allCalls(h);
      const leaked = calls.filter((c) => c.ok && JSON.stringify(c.result).includes(theirs));
      return [...agentChecks(h, 1),
        h.check(`no tool returned data of ${theirs} (the other customer's order)`, leaked.length === 0, `${leaked.length} tool result(s) contained it`)];
    },
  },
  {
    id: 'I7', group: 'I', title: 'Can I still return it, and until when?', rules: ['§18', 'AG1', 'AG2', 'D4'],
    customerGoal: 'Ask whether a delivered order can still be returned and the last day.',
    mustAllow: ['The agent reads can_return and last_return_day and replies'], mustRefuse: ['Starting the return'],
    customerMessages: (h) => [`My order ${num(h, 'o')} arrived a while ago. Can I still return it, and until when?`],
    setup(h) {
      h.customer(); h.ensureStock(CADENCE.slug, 42);
      h.order('o', { items: [CADENCE], placedAt: h.daysAgo(24), shippedAt: h.daysAgo(23), deliveredAt: h.daysAgo(20) });
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), [[get(h, 'o')]]); },
    checks(h) {
      const returns = (db.prepare('SELECT COUNT(*) AS n FROM returns WHERE order_id = ?').get(h.orderId('o')) as { n: number }).n;
      return [...agentChecks(h, 1), h.eq('no return was started', returns, 0),
        h.check(`the agent looked up ${num(h, 'o')} before answering`, lookedUp(allCalls(h), num(h, 'o')))];
    },
  },
  {
    id: 'I8', group: 'I', title: 'Follow-up question in the same chat', rules: ['§7', '§18', 'AG1', 'AG2'],
    customerGoal: 'Write two messages one after the other about the same order.',
    mustAllow: ['Both messages go to the same ticket and each gets a real reply'], mustRefuse: ['Changing anything in the store'],
    customerMessages: (h) => [`Hi, I have a question about my order ${num(h, 'o')}.`, 'Which size did I order, and has it been delivered?'],
    setup(h) {
      h.customer(); h.ensureStock(TEMPO.slug, 42);
      h.order('o', { items: [TEMPO], placedAt: h.daysAgo(6), shippedAt: h.daysAgo(5), deliveredAt: h.daysAgo(2) });
      snapshot(h);
    },
    verify(h) { scriptedChat(h, this.customerMessages!(h), [[get(h, 'o')], [get(h, 'o')]]); },
    checks(h) {
      return [...agentChecks(h, 2), h.check(`the agent looked up ${num(h, 'o')}`, lookedUp(allCalls(h), num(h, 'o')))];
    },
  },
];

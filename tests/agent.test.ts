// The support agent loop with a fake model (fetch is mocked): no API calls, no keys.
import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { db, store, staffId, customer, order } from './setup.ts';
import { runAgentTurn, MAX_STEPS, HANDOFF_MESSAGE } from '../server/agent/agent.ts';

type Req = { url: string; body: Record<string, any> };
let requests: Req[] = [];
let script: ((req: Req) => unknown)[] = [];
const realFetch = globalThis.fetch;

const text = (t: string) => ({ id: 'msg', model: 'fake', stop_reason: 'end_turn', content: [{ type: 'text', text: t }], usage: { input_tokens: 10, output_tokens: 5 } });
const toolUse = (name: string, input: object, id = `toolu_${requests.length}`) =>
  ({ id: 'msg', model: 'fake', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 10, output_tokens: 5 } });

beforeEach(() => {
  requests = [];
  script = [];
  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-not-a-real-key-000000';
  delete process.env.BRAINTRUST_API_KEY; // no traces in tests
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const req = { url: String(url), body: JSON.parse(String(init.body)) };
    requests.push(req);
    const next = script.length > 1 ? script.shift()! : script[0];
    return new Response(JSON.stringify(next(req)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

function chat(c: { id: number }, body: string) { return store.sendChatMessage({ customerId: c.id }, body); }
const ticket = (id: number) => store.ticketView(id);

describe('support agent loop', () => {
  test('runs a tool, returns the result to the model, then replies with text', async () => {
    const c = customer();
    const o = order({ kind: 'customer', customerId: c.id }, [{ slug: 'northpace-tempo-3' }]);
    const t = chat(c, `Where is ${o.number}?`);
    script = [() => toolUse('get_order', { order_number: o.number }, 'toolu_1'), () => text('It is on its way.')];
    const r = await runAgentTurn(t.id);
    assert.equal(r.status, 'replied');
    assert.equal(r.steps, 2);
    assert.equal(r.reply, 'It is on its way.');
    assert.deepEqual(r.toolCalls.map((x) => [x.name, x.ok]), [['get_order', true]]);
    // Second call carries the assistant tool_use and the matching tool_result.
    const msgs = requests[1].body.messages;
    assert.equal(msgs.at(-2).content[0].type, 'tool_use');
    assert.equal(msgs.at(-1).content[0].type, 'tool_result');
    assert.equal(msgs.at(-1).content[0].tool_use_id, 'toolu_1');
    assert.match(msgs.at(-1).content[0].content, new RegExp(o.number));
    assert.deepEqual(requests[0].body.tools.map((x: { name: string }) => x.name), ['list_my_orders', 'get_order']);
    assert.equal(ticket(t.id).messages.at(-1)!.author, 'agent');
    assert.equal(ticket(t.id).handled_by, 'agent');
  });

  test(`hands the ticket to staff after ${MAX_STEPS} steps without a reply`, async () => {
    const c = customer();
    const t = chat(c, 'Hello?');
    script = [() => toolUse('list_my_orders', {})];
    const r = await runAgentTurn(t.id);
    assert.equal(r.status, 'handoff');
    assert.equal(r.reason, 'step_limit');
    assert.equal(r.steps, MAX_STEPS);
    assert.equal(requests.length, MAX_STEPS);
    const v = ticket(t.id);
    assert.equal(v.messages.at(-1)!.body, HANDOFF_MESSAGE);
    assert.equal(v.handled_by, 'staff');
  });

  test('hands over when the model ends its turn without text', async () => {
    const c = customer();
    const t = chat(c, 'Hi');
    script = [() => ({ ...text(''), content: [] })];
    const r = await runAgentTurn(t.id);
    assert.deepEqual([r.status, r.reason], ['handoff', 'no_reply']);
    assert.equal(ticket(t.id).messages.at(-1)!.body, HANDOFF_MESSAGE);
  });

  test('hands over when the model API fails', async () => {
    const c = customer();
    const t = chat(c, 'Hi');
    globalThis.fetch = (async () => new Response('{"error":{"message":"bad request"}}', { status: 400 })) as unknown as typeof fetch;
    const r = await runAgentTurn(t.id);
    assert.deepEqual([r.status, r.reason], ['handoff', 'error']);
  });

  test("a guest gets no tools; the model can't read any order", async () => {
    const t = store.sendChatMessage({ guestToken: 'guest-token-test', email: 'guest-agent@lacehouse.test' }, 'Where is my order?');
    script = [() => text('Please log in so I can look it up.')];
    const r = await runAgentTurn(t.id);
    assert.equal(r.status, 'replied');
    assert.equal(requests[0].body.tools, undefined);
    assert.match(requests[0].body.system.map((b: { text: string }) => b.text).join('\n'), /not logged in/);
  });

  test('every request starts with the same cached part: tools, then the fixed instructions', async () => {
    const a = customer(); const b = customer();
    script = [() => text('Hello!')];
    await runAgentTurn(chat(a, 'Hi').id);
    await runAgentTurn(chat(b, 'Hello there').id);
    const guest = store.sendChatMessage({ guestToken: 'guest-token-cache', email: 'guest-cache@lacehouse.test' }, 'Hi');
    await runAgentTurn(guest.id);
    const [r1, r2, r3] = requests.map((r) => r.body);
    // Same tools and same first system block, byte for byte, for different customers and for a guest.
    assert.deepEqual(r1.tools, r2.tools);
    assert.deepEqual(r1.system[0], r2.system[0]);
    assert.deepEqual(r1.system[0], r3.system[0]);
    assert.deepEqual(r1.system[0].cache_control, { type: 'ephemeral' });
    // What differs per ticket comes after the marker: the second block, then the conversation.
    assert.notEqual(r1.system[1].text, r3.system[1].text); // logged in vs guest
    assert.equal(r1.system[1].cache_control, undefined);
    // The growing conversation is cached automatically (top-level marker).
    assert.deepEqual(r1.cache_control, { type: 'ephemeral' });
  });

  test("tools never return another customer's order", async () => {
    const me = customer(); const other = customer();
    const theirs = order({ kind: 'customer', customerId: other.id }, [{ slug: 'northpace-cadence' }]);
    const t = chat(me, `Status of ${theirs.number}?`);
    script = [() => toolUse('get_order', { order_number: theirs.number }), () => text('I cannot find that order in your account.')];
    const r = await runAgentTurn(t.id);
    assert.equal(r.toolCalls[0].ok, false);
    assert.doesNotMatch(JSON.stringify(r.toolCalls[0].result), /northpace|Cadence/i);
    assert.equal(requests[1].body.messages.at(-1).content[0].is_error, true);
  });

  test('stays quiet once staff joined the conversation', async () => {
    const c = customer();
    const t = chat(c, 'Hi');
    store.staffReply(t.id, staffId, 'Hello, Jana from Lacehouse here.');
    chat(c, 'Thanks!');
    script = [() => text('should not be called')];
    const r = await runAgentTurn(t.id);
    assert.equal(r.status, 'skipped');
    assert.equal(requests.length, 0);
  });

  test('a later turn sees what earlier turns looked up (the history only grows)', async () => {
    const c = customer();
    const o = order({ kind: 'customer', customerId: c.id }, [{ slug: 'northpace-tempo-3' }]);
    const t = chat(c, `Question about ${o.number}`);
    script = [() => toolUse('get_order', { order_number: o.number }, 'toolu_first'), () => text('Found it. What would you like to know?')];
    await runAgentTurn(t.id);
    const lastOfTurn1 = requests.at(-1)!.body.messages;
    chat(c, 'Which size did I order?');
    requests = [];
    script = [() => text('EU 42.')];
    await runAgentTurn(t.id);
    const turn2 = requests[0].body.messages;
    // Turn 2 starts with exactly what turn 1 sent, then turn 1's reply, then the new customer message.
    assert.deepEqual(turn2.slice(0, lastOfTurn1.length), lastOfTurn1);
    assert.deepEqual(turn2[lastOfTurn1.length], { role: 'assistant', content: [{ type: 'text', text: 'Found it. What would you like to know?' }] });
    assert.deepEqual(turn2.at(-1), { role: 'user', content: 'Which size did I order?' });
    const blocks = turn2.flatMap((m: { content: unknown }) => (Array.isArray(m.content) ? m.content : []));
    assert.ok(blocks.some((b: { type: string; id?: string }) => b.type === 'tool_use' && b.id === 'toolu_first'));
    assert.ok(blocks.some((b: { type: string; tool_use_id?: string }) => b.type === 'tool_result' && b.tool_use_id === 'toolu_first'));
  });

  test('after a handoff, the history keeps the notice the customer saw', async () => {
    const c = customer();
    const t = chat(c, 'Hello?');
    script = [() => toolUse('list_my_orders', {})];
    await runAgentTurn(t.id); // step limit → handoff
    store.setTicketHandler(t.id, 'agent');
    chat(c, 'Anyone there?');
    requests = [];
    script = [() => text('Yes, sorry for the wait.')];
    const r = await runAgentTurn(t.id);
    assert.equal(r.status, 'replied');
    const msgs = requests[0].body.messages;
    assert.deepEqual(msgs.at(-2), { role: 'assistant', content: HANDOFF_MESSAGE });
    assert.equal(msgs.at(-3).content[0].type, 'tool_result'); // the 8th step's results, then the notice
  });

  test('counts input, cache and output tokens of every call and prices them with the Settings prices', async () => {
    const { conversationUsage } = await import('../server/agent/agent.ts');
    const { setSetting } = await import('../server/settings.ts');
    const usage = { input_tokens: 100, cache_creation_input_tokens: 1000, cache_read_input_tokens: 2000, output_tokens: 50 };
    const c = customer();
    const o = order({ kind: 'customer', customerId: c.id }, [{ slug: 'northpace-tempo-3' }]);
    const t = chat(c, `Where is ${o.number}?`);
    script = [() => ({ ...toolUse('get_order', { order_number: o.number }, 'toolu_cost'), usage }), () => ({ ...text('On its way.'), usage })];
    const prices = { price_input_usd_per_mtok: '2.00', price_cache_write_usd_per_mtok: '2.50', price_cache_read_usd_per_mtok: '0.10', price_output_usd_per_mtok: '10.00' };
    for (const [k, v] of Object.entries(prices)) setSetting(k, v);
    const r = await runAgentTurn(t.id);
    const perCall = (100 * 2 + 1000 * 2.5 + 2000 * 0.1 + 50 * 10) / 1e6;
    assert.equal(r.usage.cache_read_tokens, 4000);
    assert.ok(Math.abs(r.usage.cost_usd - 2 * perCall) < 1e-12);
    const row = db.prepare('SELECT cost_usd, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, calls FROM agent_turns WHERE id = ?').get(r.turnId) as Record<string, any>;
    assert.deepEqual([row.input_tokens, row.cache_write_tokens, row.cache_read_tokens, row.output_tokens], [200, 2000, 4000, 100]);
    assert.equal(JSON.parse(row.calls).calls.length, 2);
    // A later turn uses the price in force when it runs; the conversation total adds both turns.
    setSetting('price_output_usd_per_mtok', '20.00');
    chat(c, 'Thanks!');
    script = [() => ({ ...text('You are welcome.'), usage })];
    const r2 = await runAgentTurn(t.id);
    assert.ok(Math.abs(r2.usage.cost_usd - (perCall + 50 * 10 / 1e6)) < 1e-12);
    const total = conversationUsage(t.id);
    assert.equal(total.turns, 2);
    assert.ok(Math.abs(total.cost_usd - (r.usage.cost_usd + r2.usage.cost_usd)) < 1e-12);
    setSetting('price_output_usd_per_mtok', '10.00');
  });

  test('records every turn with its steps and tool calls', async () => {
    const c = customer();
    const t = chat(c, 'Orders?');
    script = [() => toolUse('list_my_orders', {}), () => text('You have no orders yet.')];
    await runAgentTurn(t.id);
    const row = db.prepare('SELECT * FROM agent_turns WHERE ticket_id = ?').get(t.id) as Record<string, unknown>;
    assert.equal(row.status, 'replied');
    assert.equal(row.steps, 2);
    assert.equal(JSON.parse(String(row.tool_calls))[0].name, 'list_my_orders');
    assert.equal(row.trace_error, 'BRAINTRUST_API_KEY is not set');
  });
});

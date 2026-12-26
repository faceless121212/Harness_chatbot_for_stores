// The support agent: a plain loop around the model.
//   send the conversation → run the tools the model asks for → return the results → repeat
// until the model replies to the customer with text. At most MAX_STEPS model calls per customer message;
// if the limit is hit, or the model ends without a reply, the ticket goes to staff.
import { db } from '../db.ts';
import { clock } from '../clock.ts';
import { formatDate, pragueDate } from '../calendar.ts';
import * as store from '../store.ts';
import { getSetting } from '../settings.ts';
import { callModel, type ContentBlock, type Message, type ModelResponse, type ToolResultBlock, type ToolUseBlock } from './claude.ts';
import { TOOL_DEFINITIONS, runTool } from './tools.ts';
import { Trace } from './tracing.ts';

export const MAX_STEPS = 8;
export const HANDOFF_MESSAGE = 'A colleague will reply in this chat.';
const MAX_TOKENS = 4096;

export type ToolCallRecord = { name: string; input: Record<string, unknown>; ok: boolean; result: unknown };
export type TurnResult = {
  turnId: number; ticketId: number; status: 'replied' | 'handoff' | 'skipped'; reason: string | null;
  steps: number; reply: string | null; toolCalls: ToolCallRecord[]; traceUrl: string | null; traceError: string | null;
};

// --- Prompt ----------------------------------------------------------------------------------------

function systemPrompt(customer: { name: string } | null) {
  const now = clock.now();
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit' }).format(now);
  const lines = [
    'You are the support assistant of Lacehouse, an online sneaker store based in Prague. You answer customers in the store\'s support chat.',
    '',
    'How to answer:',
    '- Reply in plain text, in a few short sentences, in the language the customer writes in. No markdown headings or tables.',
    '- Every fact about an order (status, dates, items, amounts, refunds, returns, what the customer can still do) must come from your tools in this conversation. Never guess or assume.',
    '- Do not state store policies, deadlines or amounts that the tools did not give you. If you do not know something, say so plainly.',
    '- Your tools only read data. You cannot cancel, return, refund or change anything. If the customer asks for that, say you cannot do it in the chat, and if the order details show it is possible (for example can_cancel or can_return), tell them they can do it on the order page in their account.',
    '- Write dates like 31 Dec 2026 and amounts like €103.99.',
    `- Today is ${formatDate(pragueDate(now))}, ${time} in Prague.`,
    '',
  ];
  if (customer) {
    lines.push(`The customer is logged in as ${customer.name}. Your tools show only this customer's orders. If they give an order number your tools cannot find, tell them you cannot find it in their account; never reveal anything about orders of other people.`);
  } else {
    lines.push('The customer is not logged in, so you have no access to any orders. If they ask about an order, ask them to log in to their Lacehouse account (Account, top right) and write again in this chat, so you can look it up. You can still help with general questions that need no order data, but do not make up store policies.');
  }
  return lines.join('\n');
}

/** The ticket's conversation as model messages: customer → user; agent and staff → assistant.
 *  An agent reply is replaced by everything its turn sent the model (assistant content with tool calls, thinking and
 *  tool results), exactly as it was, so the next turn knows what the agent already looked up. Each turn only appends
 *  to what earlier turns sent. */
export function conversation(ticketId: number): Message[] {
  const msgs = db.prepare('SELECT id, author, body, attachments FROM messages WHERE ticket_id = ? ORDER BY id').all(ticketId) as
    { id: number; author: string; body: string; attachments: string }[];
  const turns = new Map((db.prepare('SELECT reply_message_id, status, transcript FROM agent_turns WHERE ticket_id = ? AND reply_message_id IS NOT NULL')
    .all(ticketId) as { reply_message_id: number; status: string; transcript: string | null }[]).map((t) => [t.reply_message_id, t]));
  const out: Message[] = [];
  for (const m of msgs) {
    const photos = (JSON.parse(m.attachments) as string[]).length;
    const body = m.body + (photos ? `\n[The customer attached ${photos} photo${photos > 1 ? 's' : ''}.]` : '');
    if (m.author === 'customer') { out.push({ role: 'user', content: body || '(photo)' }); continue; }
    if (m.author === 'staff') { out.push({ role: 'assistant', content: `[Reply from a Lacehouse staff member] ${body}` }); continue; }
    const turn = turns.get(m.id);
    if (turn?.transcript) {
      out.push(...(JSON.parse(turn.transcript) as Message[]).filter((x) => typeof x.content === 'string' || x.content.length > 0));
      if (turn.status === 'replied') continue; // the transcript ends with the reply itself
    }
    out.push({ role: 'assistant', content: body }); // handoff notice, or a turn recorded without a transcript
  }
  return out;
}

// --- The loop --------------------------------------------------------------------------------------

/** One agent turn: answers the latest customer message of the ticket (or hands it to staff). */
export async function runAgentTurn(ticketId: number): Promise<TurnResult> {
  const ticket = store.ticketRow(ticketId);
  const last = db.prepare('SELECT id, author, body FROM messages WHERE ticket_id = ? ORDER BY id DESC LIMIT 1').get(ticketId) as
    { id: number; author: string; body: string } | undefined;
  const model = getSetting('agent_model');
  const skipped = (reason: string): TurnResult =>
    ({ turnId: 0, ticketId, status: 'skipped', reason, steps: 0, reply: null, toolCalls: [], traceUrl: null, traceError: null });
  if (ticket.handled_by !== 'agent') return skipped('handled_by_staff');
  if (ticket.status === 'closed') return skipped('ticket_closed');
  if (!last || last.author !== 'customer') return skipped('nothing_to_answer'); // e.g. an earlier turn already answered both messages

  const customer = ticket.customer_id ? store.getCustomer(ticket.customer_id) : null;
  const tools = customer ? TOOL_DEFINITIONS : []; // a guest gets no tools
  const turnId = Number(db.prepare(`INSERT INTO agent_turns (ticket_id, customer_message_id, status, model, tools_offered, started_at)
    VALUES (?, ?, 'running', ?, ?, ?)`).run(ticketId, last.id, model, tools.length, new Date().toISOString()).lastInsertRowid);

  const who = customer ? `customer:${customer.email}` : `guest:${ticket.guest_email}`;
  const trace = new Trace('support agent turn', { customer_message: last.body },
    [ticket.number, who], { ticket: ticket.number, ticket_id: ticketId, customer_id: customer?.id ?? null, customer: who, model, turn_id: turnId });

  const system = systemPrompt(customer);
  const messages: Message[] = conversation(ticketId);
  const added: Message[] = []; // what this turn adds to the conversation, saved for later turns
  const append = (m: Message) => { messages.push(m); added.push(m); };
  const toolCalls: ToolCallRecord[] = [];
  let steps = 0;
  let reply: string | null = null;
  let reason: string | null = null;
  let error: string | null = null;

  try {
    while (true) {
      if (steps >= MAX_STEPS) { reason = 'step_limit'; break; }
      steps++;
      const t0 = Date.now();
      let res: ModelResponse;
      try {
        res = await callModel({ model, system, messages, tools, max_tokens: MAX_TOKENS });
      } catch (e) {
        trace.child(`model call ${steps}`, 'llm', { input: { system, messages: messages.slice() }, output: null, startMs: t0, endMs: Date.now(), metadata: { model }, error: (e as Error).message });
        throw e;
      }
      trace.child(`model call ${steps}`, 'llm', {
        // Copies of what was sent: the trace is serialized at the end of the turn, and `messages` keeps growing.
        input: steps === 1 ? { system, messages: messages.slice(), tools: tools.map((t) => t.name) } : { messages: messages.slice(-2) },
        output: res.content, startMs: t0, endMs: Date.now(),
        metadata: { model: res.model, stop_reason: res.stop_reason, step: steps },
        metrics: { prompt_tokens: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0),
          completion_tokens: res.usage.output_tokens,
          tokens: res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0) + res.usage.output_tokens },
      });
      // Keep the full assistant content (thinking and tool_use blocks included) for the next call of this turn.
      append({ role: 'assistant', content: res.content });

      if (res.stop_reason === 'tool_use') {
        const uses = res.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
        const results: ToolResultBlock[] = [];
        for (const use of uses) {
          const s0 = Date.now();
          const out = customer ? runTool(customer.id, use.name, use.input ?? {}) : { ok: false, result: { error: 'No tools for guests.' } };
          toolCalls.push({ name: use.name, input: use.input ?? {}, ok: out.ok, result: out.result });
          trace.child(use.name, 'tool', { input: use.input, output: out.result, startMs: s0, endMs: Date.now(), metadata: { ok: out.ok, step: steps } });
          results.push({ type: 'tool_result', tool_use_id: use.id, content: JSON.stringify(out.result), ...(out.ok ? {} : { is_error: true }) });
        }
        append({ role: 'user', content: results }); // all results of this step in one message
        continue;
      }

      const text = res.content.filter((b): b is { type: 'text'; text: string } => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (res.stop_reason === 'end_turn' && text) { reply = text; break; }
      reason = res.stop_reason === 'end_turn' ? 'no_reply' : res.stop_reason; // max_tokens, refusal, pause_turn, …
      break;
    }
  } catch (e) {
    reason = 'error';
    error = (e as Error).message;
  }

  // Write the outcome: a reply from the agent, or a handoff to staff with the fixed notice.
  let replyMessageId: number;
  if (reply) {
    replyMessageId = store.addMessage(ticketId, 'agent', reply);
  } else {
    replyMessageId = store.addMessage(ticketId, 'agent', HANDOFF_MESSAGE);
    store.setTicketHandler(ticketId, 'staff');
    if (store.ticketRow(ticketId).status === 'pending') store.setTicketStatus(ticketId, 'open');
  }
  const status = reply ? 'replied' : 'handoff';
  const traced = await trace.finish(reply ? { reply } : { handoff: reason, customer_sees: HANDOFF_MESSAGE, error },
    { status, reason, steps, tool_calls: toolCalls.length });
  db.prepare(`UPDATE agent_turns SET status = ?, reason = ?, steps = ?, tool_calls = ?, reply_message_id = ?, error = ?, trace_id = ?,
    trace_url = ?, trace_error = ?, transcript = ?, finished_at = ? WHERE id = ?`).run(status, reason, steps, JSON.stringify(toolCalls), replyMessageId,
    error, trace.rootId, traced.url, traced.error, JSON.stringify(added), new Date().toISOString(), turnId);
  console.log(`[agent] ${ticket.number} turn ${turnId}: ${status}${reason ? ` (${reason})` : ''}, ${steps} step(s), ${toolCalls.length} tool call(s)` +
    `${error ? ` — ${error}` : ''}${traced.error ? ` — trace not logged: ${traced.error}` : ''}`);
  return { turnId, ticketId, status, reason, steps, reply, toolCalls, traceUrl: traced.url, traceError: traced.error };
}

// --- Queue: one turn at a time per ticket ----------------------------------------------------------

const queues = new Map<number, Promise<unknown>>();

/** Starts an agent turn after the current one for this ticket (if any) finishes. */
export function enqueueAgentTurn(ticketId: number): Promise<TurnResult> {
  const prev = queues.get(ticketId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => runAgentTurn(ticketId));
  queues.set(ticketId, next);
  void next.finally(() => { if (queues.get(ticketId) === next) queues.delete(ticketId); }).catch(() => undefined);
  return next;
}

export function agentTurns(ticketId: number) {
  return (db.prepare('SELECT * FROM agent_turns WHERE ticket_id = ? ORDER BY id').all(ticketId) as Record<string, unknown>[])
    .map((t) => ({ ...t, tool_calls: JSON.parse(String(t.tool_calls)) as ToolCallRecord[] }));
}

export type { ContentBlock };

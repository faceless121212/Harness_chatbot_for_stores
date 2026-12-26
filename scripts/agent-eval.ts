// Agent eval (SPEC §18): runs the real support agent on the scenarios that have customer chat messages.
// For each scenario: fresh customer (setup) → write in the chat over HTTP like a customer on the site
// (log in, POST /api/chat/messages, wait for the reply) → check the final database state (checks), never the wording.
// A turn without a real reply to the customer fails. Results go to eval-results/ and the console.
//
//   npm run agent-eval            all agent scenarios (group I)
//   npm run agent-eval -- I1 I6   only these
import { mkdirSync, writeFileSync } from 'node:fs';
import { addUsage, cachedShare, NO_USAGE, type CallUsage } from '../server/agent/cost.ts';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app.ts';
import { ROOT, db } from '../server/db.ts';
import { getSetting } from '../server/settings.ts';
import { SCENARIOS } from '../server/scenarios/index.ts';
import { Helpers, checkRun, runScenario } from '../server/scenarios/framework.ts';
import type { ToolCallRecord } from '../server/agent/agent.ts';

const REPLY_TIMEOUT_MS = 180_000;

const app = createApp(); // loads .env, seeds if needed
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set. Add it in Staff panel → Settings, then run the eval again.');
  process.exit(1);
}
if (!process.env.BRAINTRUST_API_KEY) console.warn('Note: BRAINTRUST_API_KEY is not set, so turns will have no trace links.\n');

const ids = process.argv.slice(2).filter((a) => !a.startsWith('-')).map((a) => a.toUpperCase());
const scenarios = SCENARIOS.filter((s) => s.customerMessages && (!ids.length || ids.includes(s.id)));
if (!scenarios.length) { console.error(`No agent scenarios match ${ids.join(', ')}.`); process.exit(1); }

const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

/** A browser-like client: keeps cookies (session or guest chat cookie) between requests. */
class Customer {
  cookies = new Map<string, string>();
  async request<T>(method: string, url: string, body?: unknown): Promise<T> {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); this.cookies.set(kv.slice(0, i), kv.slice(i + 1)); }
    const json = (await res.json()) as T & { error?: { message: string } };
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${json.error?.message}`);
    return json;
  }
}

type ChatTicket = { id: number; number: string; agent_typing: boolean; messages: { id: number; author: string; body: string }[] };

async function waitForReply(c: Customer, afterMessageId: number): Promise<ChatTicket> {
  const start = Date.now();
  while (Date.now() - start < REPLY_TIMEOUT_MS) {
    await new Promise((r) => setTimeout(r, 1000));
    const { ticket } = await c.request<{ ticket: ChatTicket | null }>('GET', '/chat');
    if (ticket && !ticket.agent_typing && ticket.messages.some((m) => m.id > afterMessageId && m.author !== 'customer')) return ticket;
  }
  throw new Error('No reply within 3 minutes.');
}

type Row = {
  id: string; title: string; pass: boolean; ticket: string | null; runId: number;
  turns: { customer: string; agent: string | null; status: string; reason: string | null; steps: number; tools: string[]; trace: string | null; traceError: string | null; usage: CallUsage }[];
  usage: CallUsage; // the whole conversation
  checks: { name: string; pass: boolean; detail?: string }[]; error: string | null;
};

const rows: Row[] = [];
console.log(`Agent eval · model ${getSetting('agent_model')} · ${scenarios.length} scenario(s)\n`);

for (const s of scenarios) {
  const run = runScenario(s.id);
  const h = new Helpers(run.data);
  const messages = s.customerMessages!(h);
  const c = new Customer();
  let error: string | null = null;
  let ticket: ChatTicket | null = null;
  try {
    if (run.data.customer) await c.request('POST', '/account/login', { email: run.data.customer.email, password: run.data.customer.password });
    for (const text of messages) {
      const sent = await c.request<{ ticket: ChatTicket }>('POST', '/chat/messages', { body: text, ...(run.data.customer ? {} : { email: run.data.guest!.email }) });
      const myMessage = sent.ticket.messages.filter((m) => m.author === 'customer').at(-1)!;
      ticket = await waitForReply(c, myMessage.id);
    }
  } catch (e) { error = (e as Error).message; }

  const check = checkRun(run.data.runId);
  const turns = ticket ? (db.prepare('SELECT t.*, cm.body AS customer_body, rm.body AS reply_body FROM agent_turns t ' +
    'LEFT JOIN messages cm ON cm.id = t.customer_message_id LEFT JOIN messages rm ON rm.id = t.reply_message_id WHERE t.ticket_id = ? ORDER BY t.id')
    .all(ticket.id) as Record<string, unknown>[]) : [];
  const row: Row = {
    id: s.id, title: s.title, pass: !error && check.pass, ticket: ticket?.number ?? null, runId: run.data.runId, error,
    checks: check.results,
    turns: turns.map((t) => ({
      customer: String(t.customer_body ?? ''), agent: (t.reply_body as string) ?? null, status: String(t.status), reason: (t.reason as string) ?? null,
      steps: Number(t.steps), trace: (t.trace_url as string) ?? null, traceError: (t.trace_error as string) ?? null,
      tools: (JSON.parse(String(t.tool_calls)) as ToolCallRecord[]).map((x) => `${x.ok ? '' : '✗ '}${x.name}(${Object.values(x.input).join(', ')})`),
      usage: turnUsage(t),
    })),
    usage: NO_USAGE,
  };
  row.usage = row.turns.reduce((a, t) => addUsage(a, t.usage), NO_USAGE);
  rows.push(row);
  console.log(`${row.pass ? 'PASS' : 'FAIL'}  ${s.id} · ${s.title}  ${row.ticket ?? ''}`);
  for (const t of row.turns) {
    console.log(`      customer: ${t.customer}`);
    console.log(`      agent (${t.status}${t.reason ? `: ${t.reason}` : ''}, ${t.steps} step${t.steps === 1 ? '' : 's'}${t.tools.length ? `, tools: ${t.tools.join(', ')}` : ', no tools'}):`);
    console.log(`        ${String(t.agent).replace(/\n/g, '\n        ')}`);
    console.log(`      cost: ${costLine(t.usage)}`);
    console.log(`      trace: ${t.trace ?? `none (${t.traceError ?? 'not logged'})`}`);
  }
  console.log(`      conversation: ${costLine(row.usage)}`);
  for (const r of row.checks.filter((x) => !x.pass)) console.log(`      ✗ ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  if (error) console.log(`      error: ${error}`);
  console.log('');
}

server.close();
const passed = rows.filter((r) => r.pass).length;
const total = rows.reduce((a, r) => addUsage(a, r.usage), NO_USAGE);
console.log(`${passed}/${rows.length} passed · all conversations: ${costLine(total)}`);

// Report file
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dir = path.join(ROOT, 'eval-results');
mkdirSync(dir, { recursive: true });
const md = [`# Agent eval ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, '',
  `Model: ${getSetting('agent_model')} · ${passed}/${rows.length} passed`, '',
  `Prices (USD per million tokens, from Settings): input ${getSetting('price_input_usd_per_mtok')}, cache write ${getSetting('price_cache_write_usd_per_mtok')}, ` +
    `cache read ${getSetting('price_cache_read_usd_per_mtok')}, output ${getSetting('price_output_usd_per_mtok')}. ` +
    'Cached share = cache-read input tokens / all input tokens (uncached + cache write + cache read).', '',
  '| Scenario | Turns | Cost | Input | Cache write | Cache read | Output | Cached share |', '|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.id} | ${r.turns.length} | $${r.usage.cost_usd.toFixed(4)} | ${r.usage.input_tokens} | ${r.usage.cache_write_tokens} | ${r.usage.cache_read_tokens} | ${r.usage.output_tokens} | ${pct(cachedShare(r.usage))} |`),
  `| **All** | ${rows.reduce((n, r) => n + r.turns.length, 0)} | **$${total.cost_usd.toFixed(4)}** | ${total.input_tokens} | ${total.cache_write_tokens} | ${total.cache_read_tokens} | ${total.output_tokens} | **${pct(cachedShare(total))}** |`, '',
  'Checks read the final store database (tickets, messages, agent turns, orders); the wording of replies is not graded. A turn without a real reply fails.', '',
  ...rows.flatMap((r) => [`## ${r.pass ? '✅' : '❌'} ${r.id} · ${r.title}`, '', `Ticket ${r.ticket ?? '—'} · scenario run ${r.runId}${r.error ? ` · error: ${r.error}` : ''}`, '',
    ...r.turns.flatMap((t, i) => [`**Turn ${i + 1}** — ${t.status}${t.reason ? ` (${t.reason})` : ''}, ${t.steps} step(s), tools: ${t.tools.join(', ') || 'none'}`, '',
      `> Customer: ${t.customer}`, '>', `> Agent: ${String(t.agent).replace(/\n/g, '\n> ')}`, '', `Cost: ${costLine(t.usage)}`, '', `Trace: ${t.trace ?? `none (${t.traceError ?? 'not logged'})`}`, '']),
    ...r.checks.map((x) => `- ${x.pass ? '✓' : '✗'} ${x.name}${x.detail ? ` — ${x.detail}` : ''}`), '']),
].join('\n');
const file = path.join(dir, `agent-eval-${stamp}.md`);
writeFileSync(file, md);
writeFileSync(file.replace(/\.md$/, '.json'), JSON.stringify({ model: getSetting('agent_model'), total, rows }, null, 2));
console.log(`Report: ${path.relative(ROOT, file)}`);
process.exit(passed === rows.length ? 0 : 1);

function turnUsage(t: Record<string, unknown>): CallUsage {
  return { input_tokens: Number(t.input_tokens), cache_write_tokens: Number(t.cache_write_tokens), cache_read_tokens: Number(t.cache_read_tokens),
    output_tokens: Number(t.output_tokens), cost_usd: Number(t.cost_usd) };
}
function pct(x: number) { return `${(x * 100).toFixed(0)}%`; }
function costLine(u: CallUsage) {
  return `$${u.cost_usd.toFixed(4)} · input ${u.input_tokens} · cache write ${u.cache_write_tokens} · cache read ${u.cache_read_tokens} · output ${u.output_tokens} · cached ${pct(cachedShare(u))}`;
}

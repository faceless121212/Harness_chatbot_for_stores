// Tickets (SPEC §7, §8): list → conversation → reply → status, with the customer's orders next to it.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.ts';
import {
  ago, dateTime, errorMessage, eur, isClaim, label, ITEM_STATUS_LABEL, REFUND_SOURCE_LABEL, TICKET_TYPE_LABEL, type Order,
} from './format.ts';
import { DueLabel, Empty, FlashMessage, GuestBadge, LateBadge, OrderStatus, RefundStatus, TicketStatus, useAction, useStoreNow } from './ui.tsx';

type TicketListRow = {
  id: number; number: string; status: 'open' | 'pending' | 'closed'; type: string; late: number; due_at: string | null;
  created_at: string; updated_at: string; email: string | null; customer_name: string | null; order_number: string | null;
  last_message: string | null; last_author: 'customer' | 'staff' | 'agent' | null; handled_by: 'agent' | 'staff'; agent_cost_usd: number;
};

type Message = { id: number; author: 'customer' | 'staff' | 'agent'; body: string; attachments: string[]; created_at: string };
type Ticket = {
  id: number; number: string; customer_id: number | null; guest_email: string | null; status: 'open' | 'pending' | 'closed';
  type: string; order_id: number | null; order_item_id: number | null; late: boolean; due_at: string | null;
  created_at: string; updated_at: string; closed_at: string | null; messages: Message[]; order_number: string | null;
  handled_by: 'agent' | 'staff'; agent_typing: boolean;
};
type ToolCall = { name: string; input: Record<string, unknown>; ok: boolean; result: unknown };
type AgentTurn = {
  id: number; status: 'running' | 'replied' | 'handoff'; reason: string | null; steps: number; model: string; tools_offered: number;
  tool_calls: ToolCall[]; error: string | null; trace_url: string | null; trace_error: string | null; started_at: string; finished_at: string | null;
} & Usage;
type Usage = { input_tokens: number; cache_write_tokens: number; cache_read_tokens: number; output_tokens: number; cost_usd: number };
type TicketDetail = {
  ticket: Ticket; customer: { id: number; email: string; name: string } | null; email: string | null; orders: Order[];
  agentTurns: AgentTurn[]; agentUsage: Usage & { turns: number };
};

/** Agent costs are fractions of a cent per call: show four decimals. */
const usd = (n: number) => '$' + n.toFixed(4);
const tokens = (n: number) => n.toLocaleString('en-US');
const cachedPct = (u: Usage) => {
  const all = u.input_tokens + u.cache_write_tokens + u.cache_read_tokens;
  return all ? Math.round((u.cache_read_tokens / all) * 100) + '%' : '–';
};

const HANDOFF_REASON: Record<string, string> = {
  step_limit: 'hit the 8-step limit', no_reply: 'ended without a reply', max_tokens: 'reply too long', refusal: 'model declined', error: 'error',
};

const FILTERS = [
  { value: 'active', label: 'Open + pending' },
  { value: 'open', label: 'Open' },
  { value: 'pending', label: 'Pending' },
  { value: 'closed', label: 'Closed' },
  { value: '', label: 'All' },
];
const FILTER_KEY = 'lacehouse.staff.ticketFilter';

export default function Tickets() {
  const { id } = useParams();
  const [filter, setFilterState] = useState<string>(() => sessionStorage.getItem(FILTER_KEY) ?? 'active');
  const [tickets, setTickets] = useState<TicketListRow[] | null>(null);
  const [error, setError] = useState('');
  const nowMs = useStoreNow();

  const setFilter = (v: string) => { sessionStorage.setItem(FILTER_KEY, v); setFilterState(v); };

  const load = useCallback(() => {
    api<{ tickets: TicketListRow[] }>(`/staff/tickets${filter ? `?status=${filter}` : ''}`).then(
      (r) => { setTickets(r.tickets); setError(''); },
      (err) => setError(errorMessage(err, 'Could not load tickets.')),
    );
  }, [filter]);

  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <div className="page wide tickets-page">
      <div className="page-head">
        <h1>Tickets</h1>
        <div className="segmented" role="tablist" aria-label="Ticket status">
          {FILTERS.map((f) => (
            <button key={f.value} role="tab" aria-selected={filter === f.value} className={filter === f.value ? 'on' : ''}
              onClick={() => setFilter(f.value)}>{f.label}</button>
          ))}
        </div>
        <button className="btn ghost sm" onClick={load}>Refresh</button>
      </div>
      {error && <p className="error">{error}</p>}

      <div className={`tickets-layout ${id ? 'has-detail' : ''}`}>
        <div className="ticket-list">
          {tickets && tickets.length === 0 && <Empty>No {FILTERS.find((f) => f.value === filter)?.label.toLowerCase()} tickets.</Empty>}
          {tickets?.map((t) => (
            <Link key={t.id} to={`/staff/tickets/${t.id}`} className={`ticket-row ${String(t.id) === id ? 'active' : ''}`}>
              <div className="ticket-row-top">
                <span className="mono">{t.number}</span>
                <TicketStatus status={t.status} />
                {isClaim(t.type) && <span className="badge tone-violet">{label(TICKET_TYPE_LABEL, t.type)}</span>}
                {!!t.late && <LateBadge />}
                <span className="muted small push" title={dateTime(t.updated_at)}>{ago(t.updated_at, nowMs)}</span>
              </div>
              <div className="ticket-row-who">
                <strong>{t.customer_name ?? 'Guest'}</strong> <span className="muted">{t.email}</span>
              </div>
              {t.last_message != null && (
                <div className="ticket-row-preview">
                  <span className="muted">{t.last_author === 'staff' ? 'Staff: ' : t.last_author === 'agent' ? 'Agent: ' : ''}</span>{t.last_message || <em className="muted">(photo)</em>}
                </div>
              )}
              <div className="ticket-row-meta small muted">
                {t.handled_by === 'staff' && t.status !== 'closed' && <span className="badge tone-warn">Needs staff</span>}
                {t.order_number && <span>Order {t.order_number}</span>}
                {t.agent_cost_usd > 0 && <span title="Model cost of the agent's replies in this conversation">Agent {usd(t.agent_cost_usd)}</span>}
                {isClaim(t.type) && <DueLabel dueAt={t.due_at} closed={t.status === 'closed'} nowMs={nowMs} />}
              </div>
            </Link>
          ))}
        </div>

        {id ? <TicketView key={id} id={Number(id)} onChanged={load} nowMs={nowMs} /> : (
          <div className="ticket-placeholder muted">Select a ticket to see the conversation and the customer's orders.</div>
        )}
      </div>
    </div>
  );
}

function TicketView({ id, onChanged, nowMs }: { id: number; onChanged: () => void; nowMs: number }) {
  const [data, setData] = useState<TicketDetail | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reply, setReply] = useState('');
  const { busy, flash, setFlash, run } = useAction();
  const navigate = useNavigate();
  const endRef = useRef<HTMLDivElement>(null);
  const msgCount = data?.ticket.messages.length ?? 0;

  const load = useCallback(() => {
    api<TicketDetail>(`/staff/tickets/${id}`).then(
      (r) => { setData(r); setLoadError(''); },
      (err) => setLoadError(errorMessage(err, 'Could not load the ticket.')),
    );
  }, [id]);

  const typing = !!data?.ticket.agent_typing;
  useEffect(() => {
    load();
    const t = setInterval(load, typing ? 2000 : 15000);
    return () => clearInterval(t);
  }, [load, typing]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [msgCount]);

  if (loadError) return <div className="ticket-detail"><p className="error">{loadError}</p><button className="btn" onClick={() => navigate('/staff/tickets')}>Back to list</button></div>;
  if (!data) return <div className="ticket-detail muted">Loading…</div>;

  const t = data.ticket;
  const claimOrder = t.order_id ? data.orders.find((o) => o.id === t.order_id) : undefined;
  const claimItem = claimOrder && t.order_item_id ? claimOrder.items.find((i) => i.id === t.order_item_id) : undefined;

  const sendReply = async (e: FormEvent) => {
    e.preventDefault();
    const r = await run('reply', () => api<{ ticket: Ticket }>(`/staff/tickets/${id}/reply`, { method: 'POST', body: { body: reply } }));
    if (r) { setReply(''); setData({ ...data, ticket: r.ticket }); onChanged(); }
  };
  const setHandler = async (handledBy: 'agent' | 'staff') => {
    const r = await run('handler', () => api<{ ticket: Ticket }>(`/staff/tickets/${id}/handler`, { method: 'POST', body: { handledBy } }),
      () => (handledBy === 'agent' ? 'Handed back to the agent.' : 'You took over. The agent will not answer this ticket.'));
    if (r) { setData({ ...data, ticket: r.ticket }); onChanged(); setTimeout(load, 1500); }
  };
  const setStatus = async (status: string) => {
    const r = await run('status', () => api<{ ticket: Ticket }>(`/staff/tickets/${id}/status`, { method: 'POST', body: { status } }),
      () => `Ticket marked ${status}.`);
    if (r) { setData({ ...data, ticket: r.ticket }); onChanged(); }
  };

  return (
    <>
      <section className="ticket-detail">
        <header className="ticket-head">
          <div>
            <div className="row wrap">
              <h2 className="mono">{t.number}</h2>
              <span className="badge tone-muted">{label(TICKET_TYPE_LABEL, t.type)}</span>
              {t.late && <LateBadge />}
            </div>
            <div className="muted small">
              {data.customer ? <>{data.customer.name} · {data.customer.email}</> : <>Guest · {data.email}</>}
              {' · '}opened {dateTime(t.created_at)}
              {t.closed_at && <> · closed {dateTime(t.closed_at)}</>}
            </div>
          </div>
          <div className="handler">
            <span className="muted small">Answered by</span>
            <span className={`badge ${t.handled_by === 'agent' ? 'tone-muted' : 'tone-warn'}`}>{t.handled_by === 'agent' ? 'Agent' : 'Staff'}</span>
            <button className="btn sm" disabled={busy === 'handler'} onClick={() => setHandler(t.handled_by === 'agent' ? 'staff' : 'agent')}>
              {t.handled_by === 'agent' ? 'Take over' : 'Hand back to agent'}
            </button>
          </div>
          <label className="inline-label">
            Status
            <select value={t.status} onChange={(e) => setStatus(e.target.value)} disabled={busy === 'status'}>
              <option value="open">Open</option>
              <option value="pending">Pending</option>
              <option value="closed">Closed</option>
            </select>
          </label>
          {data.agentUsage.turns > 0 && (
            <div className="small agent-cost" title="Sum of every model call the agent made in this conversation, at the prices in Settings">
              Conversation cost <strong>{usd(data.agentUsage.cost_usd)}</strong>
              <span className="muted"> · {data.agentUsage.turns} agent turn{data.agentUsage.turns === 1 ? '' : 's'} · input {tokens(data.agentUsage.input_tokens)}
                {' '}· cache write {tokens(data.agentUsage.cache_write_tokens)} · cache read {tokens(data.agentUsage.cache_read_tokens)}
                {' '}({cachedPct(data.agentUsage)} of input) · output {tokens(data.agentUsage.output_tokens)}</span>
            </div>
          )}
        </header>

        {isClaim(t.type) && (
          <div className="claim-box">
            <div className="row wrap">
              <strong>{label(TICKET_TYPE_LABEL, t.type)}</strong>
              {t.late && <LateBadge />}
              <DueLabel dueAt={t.due_at} closed={t.status === 'closed'} nowMs={nowMs} />
            </div>
            <div className="small">
              Order {t.order_id ? <Link to={`/staff/orders/${t.order_id}`}>{t.order_number}</Link> : '—'}
              {claimItem && <> · Item: {claimItem.brand} {claimItem.name} ({claimItem.colour}), EU {claimItem.size} · {label(ITEM_STATUS_LABEL, claimItem.status)}</>}
              {!claimItem && t.order_item_id && <> · Item #{t.order_item_id}</>}
              {claimOrder?.delivered_at && <> · delivered {dateTime(claimOrder.delivered_at)}</>}
            </div>
            <p className="muted small q-note">Claim outcomes are not defined yet (SPEC Q14). Claims can be answered and closed only.</p>
          </div>
        )}

        <div className="conversation">
          {t.messages.length === 0 && <Empty>No messages yet.</Empty>}
          {t.messages.map((m) => (
            <div key={m.id} className={`bubble-row ${m.author}`}>
              <div className={`bubble ${m.author}`}>
                <div className="bubble-meta">{m.author === 'staff' ? 'Staff' : m.author === 'agent' ? 'Agent' : data.customer?.name ?? data.email ?? 'Customer'} · {dateTime(m.created_at)}</div>
                {m.body && <div className="bubble-body">{m.body}</div>}
                {m.attachments.length > 0 && (
                  <div className="attachments">
                    {m.attachments.map((url) => (
                      <a key={url} href={url} target="_blank" rel="noreferrer" title="Open full size">
                        <img src={url} alt="Customer photo" loading="lazy" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
          {t.agent_typing && <div className="bubble-row agent"><div className="bubble agent muted">Agent is writing…</div></div>}
          <div ref={endRef} />
        </div>

        <FlashMessage flash={flash} onClose={() => setFlash(null)} />
        <form className="reply-box" onSubmit={sendReply}>
          <textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder={t.status === 'closed' ? 'This ticket is closed. Reopen it to reply.' : 'Write a reply to the customer…'}
            rows={3}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }}
          />
          <div className="row">
            <span className="muted small">⌘/Ctrl + Enter to send. The customer sees replies in the chat widget{data.customer ? ' and their account' : ''}.</span>
            <button className="btn primary push" disabled={busy === 'reply' || !reply.trim()}>{busy === 'reply' ? 'Sending…' : 'Send reply'}</button>
          </div>
        </form>
      </section>

      <aside className="ticket-orders">
        {data.agentTurns.length > 0 && (
          <>
            <h3>Agent turns <span className="muted">({data.agentTurns.length})</span></h3>
            <ol className="agent-turns">
              {data.agentTurns.map((a, n) => (
                <li key={a.id}>
                  <div className="row wrap">
                    <strong>#{n + 1}</strong>
                    <span className={`badge ${a.status === 'replied' ? 'tone-ok' : a.status === 'handoff' ? 'tone-warn' : 'tone-muted'}`}>
                      {a.status === 'replied' ? 'Replied' : a.status === 'handoff' ? `Handed to staff: ${HANDOFF_REASON[a.reason ?? ''] ?? a.reason}` : 'Running…'}
                    </span>
                    <span className="muted small">{a.steps} step{a.steps === 1 ? '' : 's'} · {a.model}{a.tools_offered ? '' : ' · no tools (guest)'}</span>
                  </div>
                  {a.status !== 'running' && (
                    <div className="small muted">
                      {usd(a.cost_usd)} · in {tokens(a.input_tokens)} · cache write {tokens(a.cache_write_tokens)} · cache read {tokens(a.cache_read_tokens)} · out {tokens(a.output_tokens)}
                    </div>
                  )}
                  {a.tool_calls.length > 0 && (
                    <div className="small mono muted">
                      {a.tool_calls.map((c, i) => <div key={i}>{c.ok ? '✓' : '✗'} {c.name}({Object.values(c.input).join(', ')})</div>)}
                    </div>
                  )}
                  {a.error && <div className="small error">{a.error}</div>}
                  <div className="small">
                    {a.trace_url ? <a href={a.trace_url} target="_blank" rel="noreferrer">Trace in Braintrust ↗</a>
                      : a.status !== 'running' && <span className="muted">No trace: {a.trace_error ?? 'not logged'}</span>}
                  </div>
                </li>
              ))}
            </ol>
          </>
        )}
        <h3>Customer's orders <span className="muted">({data.orders.length})</span></h3>
        {data.orders.length === 0 && <Empty>No orders for {data.email ?? 'this customer'}.</Empty>}
        {data.orders.map((o) => <OrderMini key={o.id} order={o} highlight={o.id === t.order_id} />)}
      </aside>
    </>
  );
}

function OrderMini({ order: o, highlight }: { order: Order; highlight: boolean }) {
  return (
    <div className={`order-mini ${highlight ? 'highlight' : ''}`}>
      <div className="row wrap">
        <Link to={`/staff/orders/${o.id}`} className="mono strong">{o.number}</Link>
        <OrderStatus status={o.display_status} />
        {o.guest && <GuestBadge />}
        <span className="push strong">{eur(o.total_cents)}</span>
      </div>
      <div className="muted small">Placed {dateTime(o.placed_at)} · {o.payment_method === 'paypal' ? 'PayPal' : 'Card'}</div>
      <ul className="mini-items">
        {o.items.map((i) => (
          <li key={i.id}>
            <span>{i.brand} {i.name} · EU {i.size}</span>
            <span className={`muted small ${i.status !== 'active' ? 'strong' : ''}`}>{label(ITEM_STATUS_LABEL, i.status)}</span>
          </li>
        ))}
      </ul>
      {o.refunds.length > 0 && (
        <ul className="mini-refunds">
          {o.refunds.map((r) => (
            <li key={r.id}>
              <span>{label(REFUND_SOURCE_LABEL, r.source)} {eur(r.amount_cents)}</span>
              <RefundStatus status={r.status} />
              {r.note && <div className="note small">{r.note}</div>}
            </li>
          ))}
        </ul>
      )}
      {o.status === 'delivered' && o.last_return_day_label && <div className="muted small">Returnable until {o.last_return_day_label}</div>}
    </div>
  );
}

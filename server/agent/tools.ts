// The agent's tools. Read-only, and bound to the logged-in customer of the ticket: the model never passes a customer id,
// so it can only ever see that customer's orders. Guests get no tools.
import * as store from '../store.ts';
import { RuleError } from '../rules.ts';
import type { ToolDefinition } from './claude.ts';

export const TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: 'list_my_orders',
    description: "List the logged-in customer's orders, newest first: order number, date placed, status, total and items. " +
      'Use it when the customer does not give an order number, or asks about their orders in general.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    strict: true,
  },
  {
    name: 'get_order',
    description: "Show the full details of one of the logged-in customer's orders: items and their status, delivery address and method, " +
      'payment, totals, shipping and delivery dates, refunds, returns, open claims, and what the customer can still do ' +
      '(can_cancel, can_return with last_return_day, can_declare_lost with lost_eligible_from). ' +
      'Returns an error if the order does not exist or belongs to someone else.',
    input_schema: {
      type: 'object',
      properties: { order_number: { type: 'string', description: 'Order number as the customer gives it: LH- followed by digits.' } },
      required: ['order_number'],
      additionalProperties: false,
    },
    strict: true,
  },
];

export type ToolOutcome = { ok: boolean; result: unknown };

const euro = (cents: number | null | undefined) => (cents == null ? null : `€${(cents / 100).toFixed(2)}`);

function orderSummary(o: ReturnType<typeof store.orderView>) {
  return {
    order_number: o.number,
    placed_at: o.placed_at,
    status: o.display_status,
    total: euro(o.total_cents),
    items: o.items.map((i) => `${i.brand} ${i.name} (${i.colour}), EU ${i.size}${i.status !== 'active' ? ` — ${i.status}` : ''}`),
  };
}

function orderDetails(o: ReturnType<typeof store.orderView>) {
  const r = o as Record<string, unknown>;
  return {
    order_number: o.number,
    status: o.display_status,
    placed_at: o.placed_at,
    shipped_at: r.shipped_at ?? null,
    expected_delivery_date: r.expected_delivery_date ?? null,
    delivered_at: r.delivered_at ?? null,
    delivery: { method: r.delivery_method, name: r.name, address: [r.address_line, r.postal_code, r.city, r.country].filter(Boolean).join(', ') },
    payment_method: r.payment_method,
    promo_code: o.promo_code,
    subtotal: euro(r.subtotal_cents as number),
    discount: euro(r.discount_cents as number),
    delivery_fee: euro(r.delivery_cents as number),
    cancelled_at: r.cancelled_at ?? null,
    lost_at: r.lost_at ?? null,
    total_paid: euro(o.total_cents),
    refunded_so_far: euro(o.refunded_cents),
    items: o.items.map((i) => ({
      item_id: i.id, product: `${i.brand} ${i.name}`, colour: i.colour, size_eu: i.size,
      price_paid: euro(i.unit_price_cents - i.discount_cents), on_sale: !!i.on_sale, status: i.status,
    })),
    refunds: (o.refunds as Record<string, unknown>[]).map((f) => ({
      amount: euro(f.amount_cents as number), source: f.source, reason: f.reason, method: f.method, status: f.status,
      created_at: f.created_at, completes_at: f.completes_at ?? null, completed_at: f.completed_at ?? null, note: f.note ?? null,
    })),
    returns: (o.returns as Record<string, unknown>[]).map((x) => ({
      number: x.number, status: x.status, method: x.method, courier_fee: euro(x.courier_fee_cents as number), created_at: x.created_at,
      received_at: x.received_at ?? null, checked_at: x.checked_at ?? null, refunded_at: x.refunded_at ?? null,
      expected_refund: euro(x.expectedRefundCents as number),
    })),
    claims: (o.tickets as unknown as { number: string; type: string; status: string; due_at: string | null }[])
      .map((t) => ({ ticket: t.number, type: t.type, status: t.status, answer_by: t.due_at })),
    can_cancel: o.can_cancel,
    can_return: o.can_return,
    last_return_day: o.last_return_day_label,
    can_declare_lost: o.can_declare_lost,
    lost_eligible_from: o.lost_eligible_from,
  };
}

/** Runs one tool call for the given customer. Errors are returned to the model, not thrown. */
export function runTool(customerId: number, name: string, input: Record<string, unknown>): ToolOutcome {
  const actor: store.Actor = { kind: 'customer', customerId };
  try {
    if (name === 'list_my_orders') {
      return { ok: true, result: { orders: store.ordersForCustomer(customerId).map(orderSummary) } };
    }
    if (name === 'get_order') {
      const ref = String(input.order_number ?? '').trim().toUpperCase();
      if (!/^LH-\d+$/.test(ref)) return { ok: false, result: { error: 'An order number is LH- followed by digits.' } };
      const o = store.orderFor(actor, ref); // throws NOT_FOUND unless the order belongs to this customer
      return { ok: true, result: orderDetails(store.orderView(o.id)) };
    }
    return { ok: false, result: { error: `Unknown tool ${name}.` } };
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, result: { error: e.message, code: e.code } };
    return { ok: false, result: { error: 'The tool failed.' } };
  }
}

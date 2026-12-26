// Shared formatting helpers and API types for the staff panel.
// Money is in cents (EUR); every date is shown in Prague time (SPEC D21).
import { ApiRequestError } from '../api.ts';

export const TZ = 'Europe/Prague';

/** 12900 → "€129.00" */
export function eur(cents: number | null | undefined): string {
  if (cents == null) return '—';
  const sign = cents < 0 ? '−' : '';
  return `${sign}€${(Math.abs(cents) / 100).toFixed(2)}`;
}

/** ISO instant → "25 Dec 2026, 12:13" (Prague) */
export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/** ISO instant → "Fri 25 Dec 2026" (Prague) */
export function dateOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).replace(',', '');
}

/** Calendar date "2026-12-30" → "Wed 30 Dec 2026" */
export function day(date: string | null | undefined): string {
  if (!date) return '—';
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-GB', {
    timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  }).replace(',', '');
}

/** Relative "3 h ago" style label for list views. */
export function ago(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return '';
  const diff = nowMs - new Date(iso).getTime();
  const m = Math.round(diff / 60000);
  if (Math.abs(m) < 1) return 'just now';
  if (Math.abs(m) < 60) return m > 0 ? `${m} min ago` : `in ${-m} min`;
  const h = Math.round(m / 60);
  if (Math.abs(h) < 24) return h > 0 ? `${h} h ago` : `in ${-h} h`;
  const d = Math.round(h / 24);
  return d > 0 ? `${d} d ago` : `in ${-d} d`;
}

function pragueParts(d: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') };
}

function pragueOffsetMs(d: Date): number {
  const p = pragueParts(d);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(d.getTime() / 1000) * 1000;
}

/** "2026-12-01T00:00" (Prague wall time, as from <input type="datetime-local">) → ISO instant. */
export function pragueLocalToIso(local: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(local.trim());
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  let t = guess - pragueOffsetMs(new Date(guess));
  t = guess - pragueOffsetMs(new Date(t));
  return new Date(t).toISOString();
}

/** ISO instant → "2026-12-01T00:00" in Prague wall time (for <input type="datetime-local">). */
export function isoToPragueLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const p = pragueParts(new Date(iso));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}

/** The server's refusal message (SPEC §9: every rule check returns a reason). */
export function errorMessage(err: unknown, fallback = 'Something went wrong.'): string {
  if (err instanceof ApiRequestError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function errorCode(err: unknown): string | null {
  return err instanceof ApiRequestError ? err.code : null;
}

// --- Labels -------------------------------------------------------------------------------------

export const ORDER_STATUS_LABEL: Record<string, string> = {
  placed: 'Placed', shipped: 'Shipped', delivered: 'Delivered', lost: 'Lost', cancelled: 'Cancelled',
  partially_cancelled: 'Partially cancelled',
};
export const ITEM_STATUS_LABEL: Record<string, string> = {
  active: 'Active', cancelled: 'Cancelled', returning: 'Return requested', returned: 'Returned',
};
export const RETURN_STATUS_LABEL: Record<string, string> = {
  requested: 'Requested', received: 'Received', checked: 'Checked', refunded: 'Refunded',
};
export const TICKET_TYPE_LABEL: Record<string, string> = {
  general: 'General', claim_defect: 'Claim · defect', claim_wrong_item: 'Claim · wrong item', claim_transit_damage: 'Claim · damaged in transit',
};
export const REFUND_SOURCE_LABEL: Record<string, string> = {
  cancellation: 'Cancellation', return: 'Return', lost: 'Lost parcel', compensation: 'Compensation',
};
export const METHOD_LABEL: Record<string, string> = { card: 'Card', paypal: 'PayPal', self_ship: 'Self-ship', courier: 'Store courier' };

export const isClaim = (type: string) => type.startsWith('claim_');
export const label = (map: Record<string, string>, key: string | null | undefined) => (key ? map[key] ?? key : '—');

// --- API shapes (see server/store.ts orderView / returnView / ticketView) --------------------------

export type OrderItem = {
  id: number; order_id: number; product_id: number; size: number; unit_price_cents: number; on_sale: number;
  discount_cents: number; status: 'active' | 'cancelled' | 'returning' | 'returned'; cancelled_at: string | null;
  slug: string; name: string; colour: string; brand: string; brand_slug: string; image: string | null; return_id: number | null;
};

export type Refund = {
  id: number; order_id: number; amount_cents: number; method: 'card' | 'paypal';
  source: 'cancellation' | 'return' | 'lost' | 'compensation'; status: 'pending' | 'completed';
  reason: string | null; note: string | null; return_id: number | null; staff_id: number | null;
  created_at: string; completes_at: string; completed_at: string | null;
};

export type ReturnView = {
  id: number; number: string; order_id: number; method: 'self_ship' | 'courier'; courier_fee_cents: number;
  status: 'requested' | 'received' | 'checked' | 'refunded'; created_by: string; created_at: string;
  received_at: string | null; checked_at: string | null; refunded_at: string | null;
  items: { itemId: number; refundCents: number; size: number; name: string; brand: string }[];
  expectedRefundCents: number; order_number: string;
};

export type OrderTicket = { id: number; number: string; type: string; status: string; late: number; due_at: string | null; created_at: string };

export type Order = {
  id: number; number: string; customer_id: number | null; email: string; name: string; phone: string;
  address_line: string; city: string; postal_code: string; country: string; delivery_method?: string;
  payment_method: 'card' | 'paypal'; status: 'placed' | 'shipped' | 'delivered' | 'lost' | 'cancelled';
  subtotal_cents: number; discount_cents: number; delivery_cents: number; total_cents: number; promo_code_id: number | null;
  placed_at: string; shipped_at: string | null; expected_delivery_date: string | null; delivered_at: string | null;
  lost_at: string | null; cancelled_at: string | null; cancelled_by_staff_id?: number | null; scenario_run_id?: number | null;
  promo_code: string | null; display_status: string; items: OrderItem[]; refunds: Refund[]; returns: ReturnView[]; tickets: OrderTicket[];
  refunded_cents: number; remaining_cents: number; guest: boolean; can_cancel: boolean;
  last_return_day: string | null; last_return_day_label: string | null; can_return: boolean;
  lost_eligible_from: string | null; can_declare_lost: boolean; transit_damage_on_time_until: string | null;
};

export type ClockInfo = { now: string; offsetMs: number; shifted: boolean; prague: string };

/** "+21 days", "−3 h", "+1.5 days" */
export function offsetLabel(offsetMs: number): string {
  if (offsetMs === 0) return 'real time';
  const sign = offsetMs > 0 ? '+' : '−';
  const abs = Math.abs(offsetMs);
  const days = abs / 86400000;
  if (days >= 1) return `${sign}${days % 1 ? days.toFixed(1) : days} day${days === 1 ? '' : 's'}`;
  const hours = abs / 3600000;
  if (hours >= 1) return `${sign}${hours % 1 ? hours.toFixed(1) : hours} h`;
  return `${sign}${Math.round(abs / 60000)} min`;
}

export const COUNTRY_NAME: Record<string, string> = {
  CZ: 'Czechia', DE: 'Germany', AT: 'Austria', SK: 'Slovakia', PL: 'Poland', HU: 'Hungary', RO: 'Romania', FR: 'France',
  IT: 'Italy', ES: 'Spain', NL: 'Netherlands', BE: 'Belgium', SE: 'Sweden', CH: 'Switzerland', GB: 'United Kingdom',
  UK: 'United Kingdom', NO: 'Norway', US: 'United States',
};

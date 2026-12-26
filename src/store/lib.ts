// Shared storefront types, formatters and small data helpers.
import { useEffect, useState } from 'react';
import { api, ApiRequestError } from '../api.ts';

// --- Types (mirror server/routes/shop.ts and server/store.ts) -------------------------------

export type Brand = { slug: string; name: string; category: string; tagline: string; logo_url: string };
export type Country = { code: string; name: string; eu: boolean };
export type Meta = { brands: Brand[]; countries: Country[]; sizes: number[] };

export type ProductImage = { view: string; url: string };
export type Product = {
  id: number; slug: string; name: string; colour: string; description: string; materials: string;
  price_cents: number; sale_price_cents: number | null; effective_cents: number;
  brand_slug: string; brand: string; brand_category: string;
  rating: number | null; review_count: number;
  images: ProductImage[]; sizes: { size: number; stock: number }[];
};
export type Fit = 'runs_small' | 'true_to_size' | 'runs_large';
export type Review = { id: number; author: string; rating: number; text: string; fit: Fit; created_at: string };
export type ProductDetail = { product: Product; reviews: Review[]; fit: { fit: Fit; n: number }[]; canReview: boolean };

export type Customer = { id: number; email: string; name: string };

export type QuoteLine = {
  productId: number; slug: string; name: string; brand: string; brandSlug: string; size: number; qty: number;
  unitCents: number; onSale: boolean; lineCents: number;
};
export type Quote = {
  lines: QuoteLine[];
  subtotalCents: number; discountCents: number; deliveryCents: number; totalCents: number;
  deliveryBusinessDays: number | null;
  promo: { code: string; applied: boolean; type?: string; error?: { code: string; message: string } } | null;
  issues: { code: string; message: string; line?: number }[];
};

export type ItemStatus = 'active' | 'cancelled' | 'returning' | 'returned';
export type OrderItem = {
  id: number; order_id: number; product_id: number; size: number; unit_price_cents: number; on_sale: number;
  discount_cents: number; status: ItemStatus; return_id: number | null;
  slug: string; name: string; colour: string; brand: string; brand_slug: string; image: string | null;
};
export type Refund = {
  id: number; amount_cents: number; method: 'card' | 'paypal'; source: 'cancellation' | 'return' | 'lost' | 'compensation';
  status: 'pending' | 'completed'; reason: string | null; note: string | null; return_id: number | null;
  created_at: string; completes_at: string | null; completed_at: string | null;
};
export type ReturnView = {
  id: number; number: string; method: 'self_ship' | 'courier'; courier_fee_cents: number; status: string;
  created_at: string; received_at: string | null; checked_at: string | null; refunded_at: string | null;
  items: { itemId: number; refundCents: number; size: number; name: string; brand: string }[];
  expectedRefundCents: number; order_number: string;
};
export type OrderTicket = { id: number; number: string; type: string; status: string; late: number | boolean; due_at: string | null; created_at: string;
  messages?: { author: string; body: string; attachments: string[]; created_at: string }[] };
export type Order = {
  id: number; number: string; customer_id: number | null; email: string; name: string; phone: string;
  address_line: string; city: string; postal_code: string; country: string; payment_method: 'card' | 'paypal';
  status: 'placed' | 'shipped' | 'delivered' | 'lost' | 'cancelled';
  subtotal_cents: number; discount_cents: number; delivery_cents: number; total_cents: number;
  placed_at: string; shipped_at: string | null; expected_delivery_date: string | null; delivered_at: string | null;
  lost_at: string | null; cancelled_at: string | null;
  promo_code: string | null; display_status: string;
  items: OrderItem[]; refunds: Refund[]; returns: ReturnView[]; tickets: OrderTicket[];
  refunded_cents: number; remaining_cents: number; guest: boolean;
  can_cancel: boolean; last_return_day: string | null; last_return_day_label: string | null; can_return: boolean;
  lost_eligible_from: string | null; can_declare_lost: boolean; transit_damage_on_time_until: string | null;
};
export type Message = { id: number; author: 'customer' | 'staff' | 'agent'; body: string; attachments: string[]; created_at: string };
/** Who wrote a chat message, as customers see it. */
export const AUTHOR_LABEL: Record<string, string> = { customer: 'You', staff: 'Lacehouse support', agent: 'Lacehouse assistant' };

export type Ticket = {
  id: number; number: string; status: 'open' | 'pending' | 'closed'; type: string; late: boolean;
  due_at: string | null; created_at: string; updated_at: string; closed_at: string | null;
  order_number: string | null; messages: Message[];
  handled_by?: 'agent' | 'staff'; agent_typing?: boolean;
};

// --- Formatting ---------------------------------------------------------------------------

export const money = (cents: number) => `${cents < 0 ? '−' : ''}€${(Math.abs(cents) / 100).toFixed(2)}`;

const TZ = 'Europe/Prague';
const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });

/** Accepts an ISO timestamp or a calendar date (YYYY-MM-DD, already in Prague time). */
function toDate(s: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : new Date(s);
}
export const fmtDate = (s: string | null | undefined) => (s ? dateFmt.format(toDate(s)) : '—');
export const fmtDay = (s: string | null | undefined) => (s ? dayFmt.format(toDate(s)) : '—');
export const fmtDateTime = (s: string | null | undefined) => (s ? dateTimeFmt.format(toDate(s)) : '—');
export const fmtTime = (s: string) => timeFmt.format(toDate(s));

export const FIT_LABEL: Record<Fit, string> = { runs_small: 'Runs small', true_to_size: 'True to size', runs_large: 'Runs large' };
export const ORDER_STATUS_LABEL: Record<string, string> = {
  placed: 'Placed', partially_cancelled: 'Partially cancelled', shipped: 'Shipped', delivered: 'Delivered',
  lost: 'Lost', cancelled: 'Cancelled',
};
export const ITEM_STATUS_LABEL: Record<string, string> = {
  active: 'Active', cancelled: 'Cancelled', returning: 'Return requested', returned: 'Returned',
};
export const RETURN_STATUS_LABEL: Record<string, string> = {
  requested: 'Requested', received: 'Received at warehouse', checked: 'Checked', refunded: 'Refunded',
};
export const REFUND_SOURCE_LABEL: Record<string, string> = {
  cancellation: 'Cancellation', return: 'Return', lost: 'Lost parcel', compensation: 'Compensation',
};
export const TICKET_TYPE_LABEL: Record<string, string> = {
  general: 'Support chat', claim_defect: 'Claim · defect', claim_wrong_item: 'Claim · wrong item',
  claim_transit_damage: 'Claim · damaged in transit',
};
export const TICKET_STATUS_LABEL: Record<string, string> = { open: 'Open', pending: 'Pending', closed: 'Closed' };
export const PAYMENT_LABEL: Record<string, string> = { card: 'Card', paypal: 'PayPal' };

export const statusTone = (s: string): string =>
  ({ delivered: 'ok', refunded: 'ok', completed: 'ok', returned: 'ok', active: 'ok',
    cancelled: 'muted', closed: 'muted', partially_cancelled: 'warn', lost: 'err', pending: 'warn',
    returning: 'warn', requested: 'warn', shipped: 'info', received: 'info', checked: 'info', open: 'info' } as Record<string, string>)[s] ?? '';

export const errorMessage = (e: unknown) =>
  e instanceof ApiRequestError ? e.message : e instanceof Error ? e.message : 'Something went wrong. Please try again.';

export const countryName = (countries: Country[] | undefined, code: string) =>
  countries?.find((c) => c.code === code)?.name ?? code;

// --- Cached catalog data --------------------------------------------------------------------

let metaPromise: Promise<Meta> | null = null;
export function loadMeta(): Promise<Meta> {
  if (!metaPromise) metaPromise = api<Meta>('/catalog/meta').catch((e) => { metaPromise = null; throw e; });
  return metaPromise;
}
export function useMeta(): Meta | null {
  const [meta, setMeta] = useState<Meta | null>(null);
  useEffect(() => {
    let live = true;
    loadMeta().then((m) => live && setMeta(m)).catch(() => {});
    return () => { live = false; };
  }, []);
  return meta;
}

let productsPromise: Promise<Product[]> | null = null;
/** All products (unfiltered), cached for the session; used for cart thumbnails. */
export function loadAllProducts(): Promise<Product[]> {
  if (!productsPromise) {
    productsPromise = api<{ products: Product[] }>('/catalog/products').then((r) => r.products)
      .catch((e) => { productsPromise = null; throw e; });
  }
  return productsPromise;
}
export function useAllProducts(): Product[] | null {
  const [list, setList] = useState<Product[] | null>(null);
  useEffect(() => {
    let live = true;
    loadAllProducts().then((p) => live && setList(p)).catch(() => {});
    return () => { live = false; };
  }, []);
  return list;
}

export const imageOf = (p: Pick<Product, 'images'>, view = 'side') =>
  p.images.find((i) => i.view === view)?.url ?? p.images[0]?.url ?? '';

// --- Photo uploads (claims and chat) -------------------------------------------------------

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read this file.'));
    r.readAsDataURL(file);
  });
}
/** Uploads one photo via POST /api/uploads; the server checks type and size. */
export async function uploadPhoto(file: File): Promise<string> {
  const dataUrl = await readAsDataUrl(file);
  const r = await api<{ url: string }>('/uploads', { method: 'POST', body: { dataUrl } });
  return r.url;
}
export const PHOTO_ACCEPT = 'image/png,image/jpeg,image/webp';

/** sessionStorage key for the order just placed (so the confirmation page survives a reload, also for guests). */
export const LAST_ORDER_KEY = 'lacehouse.lastOrder';

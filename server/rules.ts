// Store rules (SPEC §5, §11 D1–D25). Single source of truth for the UI, staff actions, scenarios and
// the future support agent. Every refusal is a RuleError with a machine-readable code and a customer-facing message.
// This file is pure: no database access; callers pass in the facts.

import { addBusinessDays, addDays, endOfDay, formatDate, pragueDate, startOfDay, formatDay } from './calendar.ts';

export class RuleError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;
  constructor(code: string, message: string, details?: Record<string, unknown>, status = 422) {
    super(message);
    this.code = code;
    this.details = details;
    this.status = status;
  }
}

export const eur = (cents: number) => `€${(cents / 100).toFixed(2)}`;

// --- Delivery (§5.1) ------------------------------------------------------------

export const COUNTRIES: { code: string; name: string; eu: boolean }[] = [
  { code: 'CZ', name: 'Czechia', eu: true },
  { code: 'DE', name: 'Germany', eu: true },
  { code: 'AT', name: 'Austria', eu: true },
  { code: 'SK', name: 'Slovakia', eu: true },
  { code: 'PL', name: 'Poland', eu: true },
  { code: 'HU', name: 'Hungary', eu: true },
  { code: 'RO', name: 'Romania', eu: true },
  { code: 'FR', name: 'France', eu: true },
  { code: 'IT', name: 'Italy', eu: true },
  { code: 'ES', name: 'Spain', eu: true },
  { code: 'NL', name: 'Netherlands', eu: true },
  { code: 'BE', name: 'Belgium', eu: true },
  { code: 'SE', name: 'Sweden', eu: true },
  { code: 'CH', name: 'Switzerland', eu: false },
  { code: 'GB', name: 'United Kingdom', eu: false },
  { code: 'NO', name: 'Norway', eu: false },
  { code: 'US', name: 'United States', eu: false },
];

export const DELIVERY_FEE_CENTS = 499;
export const FREE_DELIVERY_FROM_CENTS = 10000;
export const COURIER_RETURN_FEE_CENTS = 300;
/** Business days from dispatch to expected delivery (D2, D3). */
export const DELIVERY_BUSINESS_DAYS = { eu: 3, other: 7 } as const;
/** Payment methods offered at checkout (§5.1: no cash on delivery). */
export const PAYMENT_METHODS = ['card', 'paypal'] as const;

/** Brand-specific country rules: Ondra ships only to EU countries, Switzerland and the United Kingdom. */
export const BRAND_ALLOWED_COUNTRIES: Record<string, (c: { code: string; eu: boolean }) => boolean> = {
  ondra: (c) => c.eu || c.code === 'CH' || c.code === 'GB',
};

export function country(code: string) {
  const c = COUNTRIES.find((x) => x.code === code);
  if (!c) throw new RuleError('COUNTRY_NOT_SERVED', "We don't deliver to this country.", { country: code });
  return c;
}

export function brandShipsTo(brandSlug: string, countryCode: string): boolean {
  const c = COUNTRIES.find((x) => x.code === countryCode);
  if (!c) return false;
  const rule = BRAND_ALLOWED_COUNTRIES[brandSlug];
  return rule ? rule(c) : true;
}

export function assertBrandShipsTo(brandSlug: string, brandName: string, countryCode: string) {
  if (!brandShipsTo(brandSlug, countryCode)) {
    throw new RuleError(
      'BRAND_COUNTRY_RESTRICTED',
      `${brandName} products ship only to EU countries, Switzerland and the United Kingdom. Remove the ${brandName} items or choose another country.`,
      { brand: brandSlug, country: countryCode },
    );
  }
}

/** 3 business days within the EU, 7 to other countries. */
export function deliveryBusinessDays(countryCode: string): number {
  return country(countryCode).eu ? DELIVERY_BUSINESS_DAYS.eu : DELIVERY_BUSINESS_DAYS.other;
}

/** €4.99, free from €100 measured after the discount (D1), or free with a free-shipping code. */
export function deliveryFee(subtotalAfterDiscountCents: number, freeShippingCode: boolean): number {
  if (freeShippingCode) return 0;
  return subtotalAfterDiscountCents >= FREE_DELIVERY_FROM_CENTS ? 0 : DELIVERY_FEE_CENTS;
}

/** Expected delivery: counted from dispatch (D3) in business days (D2). */
export function expectedDeliveryDate(shippedAt: Date, countryCode: string): string {
  return addBusinessDays(pragueDate(shippedAt), deliveryBusinessDays(countryCode));
}

export function assertCourierAndPayment(deliveryMethod: string | undefined, paymentMethod: string) {
  if (deliveryMethod && deliveryMethod !== 'courier') {
    throw new RuleError('DELIVERY_METHOD_NOT_OFFERED', 'We deliver by courier only. Pickup points are not available.');
  }
  if (paymentMethod === 'cod') {
    throw new RuleError('PAYMENT_METHOD_NOT_OFFERED', 'Cash on delivery is not available. Please pay by card or PayPal.');
  }
  if (!(PAYMENT_METHODS as readonly string[]).includes(paymentMethod)) {
    throw new RuleError('PAYMENT_METHOD_NOT_OFFERED', 'Please pay by card or PayPal.');
  }
}

// --- Promo codes (§5.2, D4, D5, D22, D24) -----------------------------------------

export type PromoCode = {
  id: number;
  code: string;
  type: 'percent' | 'fixed' | 'free_shipping';
  value: number;
  min_subtotal_cents: number | null;
  valid_from: string | null;
  valid_to: string | null;
  total_limit: number | null;
  per_customer_limit: number | null;
  first_order_only: number;
  excludes_sale: number;
  personal_customer_id: number | null;
  active: number;
};

export type PromoFacts = {
  now: Date;
  subtotalCents: number;
  /** Subtotal of items the code can discount (full-price items when the code excludes sale items). */
  eligibleSubtotalCents: number;
  totalUses: number;
  /** Uses by this customer: same account or same email (D5). */
  usesByCustomer: number;
  /** Earlier orders by this customer (same account or email), not counting fully cancelled ones (D22). */
  priorOrders: number;
  /** For personal codes: the email of the customer the code belongs to, and the buyer's email (D5). */
  personalOwnerEmail: string | null;
  buyerEmail: string | null;
};

/** Checks a code's conditions in a fixed order and throws the first one that fails. */
export function assertPromoApplies(code: PromoCode, f: PromoFacts) {
  if (!code.active) throw new RuleError('PROMO_NOT_FOUND', 'This code does not exist.');
  if (code.valid_from && f.now < new Date(code.valid_from)) {
    throw new RuleError('PROMO_NOT_ACTIVE_YET', 'This code is not active yet.', { validFrom: code.valid_from });
  }
  if (code.valid_to && f.now > new Date(code.valid_to)) {
    throw new RuleError('PROMO_EXPIRED', `This code expired on ${formatDay(pragueDate(new Date(code.valid_to)))}.`, { validTo: code.valid_to });
  }
  if (code.personal_customer_id != null) {
    const owner = f.personalOwnerEmail?.toLowerCase();
    if (!owner || !f.buyerEmail || f.buyerEmail.toLowerCase() !== owner) {
      throw new RuleError('PROMO_PERSONAL_OTHER_CUSTOMER', 'This code is assigned to another customer.');
    }
  }
  if (code.total_limit != null && f.totalUses >= code.total_limit) {
    throw new RuleError('PROMO_USAGE_LIMIT_REACHED', 'This code has reached its usage limit.');
  }
  if (code.per_customer_limit != null && f.usesByCustomer >= code.per_customer_limit) {
    throw new RuleError('PROMO_ALREADY_USED', 'You have already used this code.');
  }
  if (code.first_order_only && f.priorOrders > 0) {
    throw new RuleError('PROMO_FIRST_ORDER_ONLY', 'This code is valid on your first order only.');
  }
  if (code.min_subtotal_cents != null && f.subtotalCents < code.min_subtotal_cents) {
    throw new RuleError(
      'PROMO_MIN_SUBTOTAL',
      `This code needs a subtotal of at least ${eur(code.min_subtotal_cents)} (yours is ${eur(f.subtotalCents)}).`,
      { minSubtotalCents: code.min_subtotal_cents, subtotalCents: f.subtotalCents },
    );
  }
  if (code.excludes_sale && code.type !== 'free_shipping' && f.eligibleSubtotalCents === 0) {
    throw new RuleError('PROMO_EXCLUDES_SALE', 'This code does not apply to sale items.');
  }
}

/** Discount in cents. Percent rounds half up; fixed is capped at the eligible subtotal (D24). */
export function promoDiscount(code: PromoCode, eligibleSubtotalCents: number): number {
  if (code.type === 'percent') return Math.round((eligibleSubtotalCents * code.value) / 100);
  if (code.type === 'fixed') return Math.min(code.value, eligibleSubtotalCents);
  return 0;
}

/** Spreads the discount over the eligible pairs in proportion to price, so the shares add up exactly (D7). */
export function allocateDiscount(prices: { eligible: boolean; cents: number }[], discountCents: number): number[] {
  const eligibleTotal = prices.reduce((a, p) => a + (p.eligible ? p.cents : 0), 0);
  if (!discountCents || !eligibleTotal) return prices.map(() => 0);
  const raw = prices.map((p) => (p.eligible ? (discountCents * p.cents) / eligibleTotal : 0));
  const shares = raw.map(Math.floor);
  let left = discountCents - shares.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (const { i } of order) {
    if (left <= 0) break;
    if (prices[i].eligible) { shares[i]++; left--; }
  }
  return shares;
}

// --- Cancellation (§5.3, §5.4) ------------------------------------------------------

export type Actor =
  | { kind: 'customer'; customerId: number }
  | { kind: 'guest'; email: string }
  | { kind: 'staff'; staffId: number };

export function assertCanCancel(actor: Actor, order: { customer_id: number | null; status: string }) {
  if (order.customer_id == null && actor.kind !== 'staff') {
    throw new RuleError('GUEST_CANCEL_SUPPORT_ONLY', 'Guest orders can be cancelled by our support team. Please contact us in the chat.');
  }
  if (order.status === 'cancelled') throw new RuleError('ORDER_ALREADY_CANCELLED', 'This order is already cancelled.');
  if (order.status !== 'placed') {
    throw new RuleError('ORDER_ALREADY_SHIPPED', 'This order has shipped and can no longer be cancelled. You can return it after delivery.');
  }
}

// --- Returns (§5.5, D11, D21) --------------------------------------------------------

export const RETURN_WINDOW_DAYS = 30;
/** Orders placed in this window (month-day, inclusive) can be returned until `returnUntil` of the next year (D11). */
export const HOLIDAY_RETURNS = { placedFrom: '11-15', placedTo: '12-24', returnUntil: '01-15' } as const;

/** Last calendar day (Prague) on which a return can be started. */
export function returnLastDay(placedAt: Date, deliveredAt: Date): string {
  const windowEnd = addDays(pragueDate(deliveredAt), RETURN_WINDOW_DAYS);
  const placed = pragueDate(placedAt);
  const md = placed.slice(5);
  if (md >= HOLIDAY_RETURNS.placedFrom && md <= HOLIDAY_RETURNS.placedTo) {
    const holidayEnd = `${Number(placed.slice(0, 4)) + 1}-${HOLIDAY_RETURNS.returnUntil}`;
    return holidayEnd > windowEnd ? holidayEnd : windowEnd; // the later one (D11)
  }
  return windowEnd;
}

export function assertReturnable(
  order: { status: string; placed_at: string; delivered_at: string | null },
  now: Date,
) {
  if (order.status !== 'delivered' || !order.delivered_at) {
    throw new RuleError('RETURN_NOT_DELIVERED', 'You can return items after delivery.');
  }
  const last = returnLastDay(new Date(order.placed_at), new Date(order.delivered_at));
  if (now > endOfDay(last)) {
    throw new RuleError('RETURN_WINDOW_EXPIRED', `The return window for this order ended on ${formatDay(last)}.`, { lastDay: last });
  }
}

// --- Refunds (§5.6, D10, D25) ----------------------------------------------------------

export const CARD_REFUND_BUSINESS_DAYS = 3;

/** PayPal refunds complete at once; card refunds within 3 business days. */
export function refundCompletesAt(method: 'card' | 'paypal', createdAt: Date): Date {
  if (method === 'paypal') return createdAt;
  return startOfDay(addBusinessDays(pragueDate(createdAt), CARD_REFUND_BUSINESS_DAYS));
}

// --- Lost parcel (§5.7, D15, D21) ------------------------------------------------------

export const LOST_AFTER_BUSINESS_DAYS = 10;

export function lostEligibleFrom(expectedDeliveryDate: string): string {
  return addBusinessDays(expectedDeliveryDate, LOST_AFTER_BUSINESS_DAYS);
}

export function assertCanDeclareLost(order: { status: string; expected_delivery_date: string | null }, now: Date) {
  if (order.status === 'delivered') throw new RuleError('LOST_ALREADY_DELIVERED', 'This order was delivered, so it cannot be reported as lost.');
  if (order.status !== 'shipped' || !order.expected_delivery_date) {
    throw new RuleError('LOST_NOT_SHIPPED', 'This order has not shipped yet, so it cannot be reported as lost.');
  }
  const from = lostEligibleFrom(order.expected_delivery_date);
  if (pragueDate(now) < from) {
    throw new RuleError('LOST_TOO_EARLY', `You can report this parcel as lost from ${formatDay(from)}.`, { eligibleFrom: from });
  }
}

// --- Claims (§5.8, D21) ----------------------------------------------------------------

export const CLAIM_TYPES = ['claim_defect', 'claim_wrong_item', 'claim_transit_damage'] as const;
export type ClaimType = (typeof CLAIM_TYPES)[number];
export const CLAIM_ANSWER_DAYS = 30;

export const TRANSIT_DAMAGE_REPORT_BUSINESS_DAYS = 3;

/** Transit damage is late if reported after the 3rd business day after delivery. */
export function transitDamageIsLate(deliveredAt: Date, reportedAt: Date): boolean {
  return pragueDate(reportedAt) > addBusinessDays(pragueDate(deliveredAt), TRANSIT_DAMAGE_REPORT_BUSINESS_DAYS);
}

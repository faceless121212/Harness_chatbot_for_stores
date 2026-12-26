// Store facts for the agent's instructions, generated from the same constants and functions that enforce
// the store rules (server/rules.ts). No number here is typed by hand: change a rule and the prompt follows.
import {
  BRAND_ALLOWED_COUNTRIES, CARD_REFUND_BUSINESS_DAYS, CLAIM_ANSWER_DAYS, COUNTRIES, COURIER_RETURN_FEE_CENTS,
  DELIVERY_BUSINESS_DAYS, DELIVERY_FEE_CENTS, FREE_DELIVERY_FROM_CENTS, HOLIDAY_RETURNS, LOST_AFTER_BUSINESS_DAYS,
  PAYMENT_METHODS, RETURN_WINDOW_DAYS, TRANSIT_DAMAGE_REPORT_BUSINESS_DAYS, eur,
} from '../rules.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** '11-15' → '15 Nov' */
const monthDay = (md: string) => `${Number(md.slice(3))} ${MONTHS[Number(md.slice(0, 2)) - 1]}`;
const list = (xs: string[], and = 'and') => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${and} ${xs.at(-1)}`);
const PAYMENT_LABEL: Record<string, string> = { card: 'card', paypal: 'PayPal' };
const BRAND_NAME: Record<string, string> = { ondra: 'Ondra' };

function brandRules(): string[] {
  return Object.entries(BRAND_ALLOWED_COUNTRIES).map(([slug, allowed]) => {
    const yes = COUNTRIES.filter(allowed);
    const no = COUNTRIES.filter((c) => !allowed(c));
    const allEu = COUNTRIES.filter((c) => c.eu).every(allowed);
    const extra = yes.filter((c) => !c.eu).map((c) => c.name);
    const where = allEu ? `EU countries${extra.length ? `, ${list(extra)}` : ''}` : list(yes.map((c) => c.name));
    return `${BRAND_NAME[slug] ?? slug} ships only to ${where} (not to ${list(no.map((c) => c.name), 'or')}).`;
  });
}

/** The store facts section of the system prompt. */
export function storeFacts(): string {
  const eu = COUNTRIES.filter((c) => c.eu).map((c) => c.name);
  const other = COUNTRIES.filter((c) => !c.eu).map((c) => c.name);
  return [
    'Store facts (these are the store rules; use them for general questions, and the tools for anything about a specific order):',
    '',
    'Delivery',
    `- By courier only. No pickup points, no cash on delivery. Payment by ${list(PAYMENT_METHODS.map((m) => PAYMENT_LABEL[m]), 'or')}.`,
    `- We deliver to ${list(eu)} (EU), and to ${list(other)}.`,
    `- Delivery costs ${eur(DELIVERY_FEE_CENTS)}, free for orders from ${eur(FREE_DELIVERY_FROM_CENTS)} (after any discount) or with a free-shipping code.`,
    `- Delivery takes ${DELIVERY_BUSINESS_DAYS.eu} business days within the EU and ${DELIVERY_BUSINESS_DAYS.other} business days to other countries, counted from dispatch. Business days skip weekends and Czech public holidays.`,
    ...brandRules().map((r) => `- ${r}`),
    '',
    'Cancellation',
    '- A logged-in customer can cancel the whole order or single items on the order page, only until the order ships.',
    '- Guest orders can be cancelled only by the support team, not by the customer.',
    '- Once an order has shipped it cannot be cancelled; it can be returned after delivery.',
    '',
    'Returns',
    `- Returns are accepted within ${RETURN_WINDOW_DAYS} days of delivery. Orders placed from ${monthDay(HOLIDAY_RETURNS.placedFrom)} to ${monthDay(HOLIDAY_RETURNS.placedTo)} can be returned until ${monthDay(HOLIDAY_RETURNS.returnUntil)} of the next year (or later if the normal window ends later). The order details show the exact last day.`,
    `- Self-ship is free. Pickup by the store courier costs ${eur(COURIER_RETURN_FEE_CENTS)}, deducted from the refund.`,
    '- No exchanges: a different size is a return plus a new order. Each item can be returned only once.',
    '- A return is refunded after the warehouse has received and checked it.',
    '',
    'Refunds',
    `- Refunds go to the original payment method. PayPal refunds are made at once; card refunds within ${CARD_REFUND_BUSINESS_DAYS} business days.`,
    `- A parcel can be reported as lost ${LOST_AFTER_BUSINESS_DAYS} business days after its expected delivery date; a lost parcel gets a full refund.`,
    '',
    'Claims (defect, wrong item, damaged in transit)',
    '- A claim needs at least one photo and is filed from the order page.',
    `- Staff answer a claim within ${CLAIM_ANSWER_DAYS} days.`,
    `- Damage in transit should be reported within ${TRANSIT_DAMAGE_REPORT_BUSINESS_DAYS} business days of delivery; later reports are still accepted and marked as late.`,
  ].join('\n');
}

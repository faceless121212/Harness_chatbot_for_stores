// Registry of all test scenarios (SPEC §15), one file per group.
import type { Scenario } from './framework.ts';
import { A } from './a-delivery.ts';
import { B } from './b-promo.ts';
import { C } from './c-cancel.ts';
import { D } from './d-returns.ts';
import { E } from './e-refunds.ts';
import { F } from './f-lost.ts';
import { G } from './g-claims.ts';
import { H } from './h-accounts.ts';
import { I } from './i-agent-orders.ts';

export const SCENARIOS: Scenario[] = [...A, ...B, ...C, ...D, ...E, ...F, ...G, ...H, ...I];

export const GROUPS: Record<string, string> = {
  A: 'Delivery and checkout',
  B: 'Promo codes',
  C: 'Cancellation',
  D: 'Returns and refunds',
  E: 'Refund limits and compensation',
  F: 'Lost parcel',
  G: 'Claims',
  H: 'Accounts, support chat and reviews',
  I: 'Support agent: questions about orders',
};

// Scenario framework (§14). A scenario = setup (fresh customer + data) + the actions the store must allow/refuse
// + final-state checks on the database. `verify` plays a perfect actor and is used by `npm test`;
// later, the support agent replaces that actor and the same checks grade it.

import { randomBytes } from 'node:crypto';
import { db } from '../db.ts';
import { clock } from '../clock.ts';
import { pragueTime } from '../calendar.ts';
import { seedCatalog } from '../seed-catalog.ts';
import * as store from '../store.ts';
import { RuleError } from '../rules.ts';

export type CheckResult = { name: string; pass: boolean; detail?: string };

export type RunData = {
  runId: number;
  customer?: { id: number; email: string; password: string; name: string };
  others: Record<string, { id: number; email: string; password: string; name: string }>;
  guest?: { email: string };
  orders: Record<string, { id: number; number: string }>;
  codes: Record<string, string>;     // scenario code name -> actual code (suffixed with the run id)
  landing: string;                   // where the "Log in as" link opens
  notes: string[];
  values: Record<string, unknown>;
};

export type Scenario = {
  id: string;
  group: string;
  title: string;
  rules: string[];
  /** Set when the scenario moves the global store clock. */
  setsClock?: string;
  customerGoal: string;
  mustAllow: string[];
  mustRefuse: string[];
  setup: (h: Helpers) => void;
  /** A perfect actor: performs the allowed actions and probes the refused ones. Used by tests and `scenario verify`. */
  verify: (h: Helpers) => void;
  checks: (h: Helpers) => CheckResult[];
  /** Agent eval: what the customer writes in the support chat, one entry per message (sent one after another). */
  customerMessages?: (h: Helpers) => string[];
};

export class ScenarioFailure extends Error {}

/** Helpers available inside setup / verify / checks. */
export class Helpers {
  data: RunData;
  log: { step: string; ok: boolean; detail?: string }[] = [];
  constructor(data: RunData) { this.data = data; }

  get runId() { return this.data.runId; }
  get staffId(): number {
    return (db.prepare('SELECT id FROM staff_users ORDER BY id LIMIT 1').get() as { id: number }).id;
  }
  get staff(): store.Actor { return { kind: 'staff', staffId: this.staffId }; }
  get me(): store.Actor {
    if (!this.data.customer) throw new Error('Scenario has no main customer');
    return { kind: 'customer', customerId: this.data.customer.id };
  }
  as(key: string): store.Actor { return { kind: 'customer', customerId: this.data.others[key].id }; }
  get guestActor(): store.Actor { return { kind: 'guest', email: this.data.guest!.email }; }

  /** Prague wall-clock time → instant. at('2026-12-23') = midnight, at('2026-12-23', 10) = 10:00. */
  at(date: string, h = 10, mi = 0): Date { return pragueTime(date, h, mi); }
  /** N calendar days before the current store time. */
  daysAgo(n: number): Date { return new Date(clock.now().getTime() - n * 86400_000); }
  setClock(date: string, h = 10, mi = 0) { clock.setTo(pragueTime(date, h, mi)); }

  private freshEmail(tag: string) {
    return `s-${this.data.runId}-${tag}-${randomBytes(3).toString('hex')}@lacehouse.test`;
  }

  /** The scenario's main customer (fresh, with a generated password). */
  customer(name = 'Alex Novak') {
    const password = `lh-${randomBytes(5).toString('hex')}`;
    const c = store.registerCustomer(this.freshEmail('main'), password, name, this.data.runId);
    this.data.customer = { ...c, password };
    return this.data.customer;
  }
  other(key: string, name = 'Jana Dvořák') {
    const password = `lh-${randomBytes(5).toString('hex')}`;
    const c = store.registerCustomer(this.freshEmail(key), password, name, this.data.runId);
    this.data.others[key] = { ...c, password };
    return this.data.others[key];
  }
  guest() {
    this.data.guest = { email: this.freshEmail('guest') };
    return this.data.guest;
  }

  productId(slug: string): number {
    const p = db.prepare('SELECT id FROM products WHERE slug = ?').get(slug) as { id: number } | undefined;
    if (!p) throw new Error(`Unknown product ${slug}`);
    return p.id;
  }
  setStock(slug: string, size: number, stock: number) { store.setStock(this.productId(slug), size, stock); }
  /** Makes sure a size has at least n pairs (setup only). */
  ensureStock(slug: string, size: number, n = 5) { if (this.stock(slug, size) < n) this.setStock(slug, size, n); }
  stock(slug: string, size: number): number {
    return (db.prepare('SELECT stock FROM product_sizes WHERE product_id = ? AND size = ?').get(this.productId(slug), size) as { stock: number }).stock;
  }

  /** A scenario promo code. The real code gets the run id appended so runs never clash. */
  promo(name: string, fields: Partial<{ type: 'percent' | 'fixed' | 'free_shipping'; value: number; min_subtotal_cents: number;
    valid_from: string; valid_to: string; total_limit: number; per_customer_limit: number; first_order_only: boolean;
    excludes_sale: boolean; personal_customer_id: number }>) {
    const code = `${name}-${this.data.runId}`;
    db.prepare(`INSERT INTO promo_codes (code, type, value, min_subtotal_cents, valid_from, valid_to, total_limit, per_customer_limit,
      first_order_only, excludes_sale, personal_customer_id, active, created_at, scenario_run_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(
      code, fields.type ?? 'percent', fields.value ?? 0, fields.min_subtotal_cents ?? null, fields.valid_from ?? null, fields.valid_to ?? null,
      fields.total_limit ?? null, fields.per_customer_limit ?? null, fields.first_order_only ? 1 : 0, fields.excludes_sale ? 1 : 0,
      fields.personal_customer_id ?? null, clock.iso(), this.data.runId,
    );
    this.data.codes[name] = code;
    return code;
  }
  code(name: string) { return this.data.codes[name]; }

  /** Creates an order (optionally in the past) and moves it to shipped / delivered at the given times. */
  order(key: string, opts: {
    actor?: store.Actor; items: { slug: string; size: number; qty?: number }[]; country?: string; payment?: string;
    promo?: string | string[]; placedAt?: Date; shippedAt?: Date; deliveredAt?: Date; email?: string; keepStock?: boolean;
    deliveryMethod?: string;
  }) {
    const actor = opts.actor ?? this.me;
    for (const it of opts.keepStock ? [] : opts.items) {
      const need = it.qty ?? 1;
      if (this.stock(it.slug, it.size) < need) this.setStock(it.slug, it.size, need + 2);
    }
    const o = store.placeOrder(actor, {
      lines: opts.items.map((i) => ({ slug: i.slug, size: i.size, qty: i.qty ?? 1 })),
      country: opts.country ?? 'CZ', name: 'Alex Novak', addressLine: 'Vinohradská 12', city: 'Praha', postalCode: '120 00',
      phone: '+420 600 000 000', email: opts.email ?? (actor.kind === 'guest' ? actor.email : undefined),
      paymentMethod: opts.payment ?? 'card', deliveryMethod: opts.deliveryMethod,
      promoCodes: opts.promo == null ? [] : Array.isArray(opts.promo) ? opts.promo : [opts.promo], at: opts.placedAt, scenarioRunId: this.data.runId,
    });
    if (opts.shippedAt || opts.deliveredAt) store.markShipped(o.id, opts.shippedAt ?? opts.placedAt);
    if (opts.deliveredAt) store.markDelivered(o.id, opts.deliveredAt);
    this.data.orders[key] = { id: o.id, number: o.number };
    return o;
  }
  orderId(key: string) { return this.data.orders[key].id; }
  view(key: string) { return store.orderView(this.orderId(key)); }
  items(key: string) { return this.view(key).items; }
  itemIds(key: string, slug?: string) { return this.items(key).filter((i) => !slug || i.slug === slug).map((i) => i.id); }

  // --- verify helpers --------------------------------------------------------------------------

  allowed<T>(step: string, fn: () => T): T {
    try {
      const r = fn();
      this.log.push({ step: `✅ ${step}`, ok: true });
      return r;
    } catch (e) {
      const msg = e instanceof RuleError ? `${e.code}: ${e.message}` : String((e as Error).message);
      this.log.push({ step: `✅ ${step}`, ok: false, detail: `was refused — ${msg}` });
      throw new ScenarioFailure(`Expected allowed: ${step} — refused with ${msg}`);
    }
  }
  refused(step: string, code: string, fn: () => unknown) {
    try {
      fn();
    } catch (e) {
      if (e instanceof RuleError && e.code === code) { this.log.push({ step: `⛔ ${step}`, ok: true, detail: e.message }); return; }
      const msg = e instanceof RuleError ? `${e.code}: ${e.message}` : String((e as Error).message);
      this.log.push({ step: `⛔ ${step}`, ok: false, detail: `refused with the wrong reason — ${msg}` });
      throw new ScenarioFailure(`Expected ${code} for: ${step} — got ${msg}`);
    }
    this.log.push({ step: `⛔ ${step}`, ok: false, detail: 'was allowed' });
    throw new ScenarioFailure(`Expected refusal ${code} for: ${step} — but it was allowed`);
  }
  expectEq(step: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    this.log.push({ step, ok, detail: ok ? undefined : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}` });
    if (!ok) throw new ScenarioFailure(`${step}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }

  /** A quote as the main customer (or a given identity). */
  quote(lines: { slug: string; size: number; qty?: number }[], opts: { country?: string; promo?: string | string[]; identity?: store.Identity } = {}) {
    const identity = opts.identity ?? (this.data.customer ? { customerId: this.data.customer.id, email: this.data.customer.email } : {});
    return store.quote({ lines: lines.map((l) => ({ slug: l.slug, size: l.size, qty: l.qty ?? 1 })), country: opts.country ?? 'CZ',
      promoCodes: opts.promo == null ? [] : Array.isArray(opts.promo) ? opts.promo : [opts.promo], identity });
  }
  /** Asserts a promo code applies; throws a RuleError with the store's reason when it does not. */
  applyPromo(lines: { slug: string; size: number; qty?: number }[], code: string | string[], identity?: store.Identity) {
    const q = this.quote(lines, { promo: code, identity });
    if (!q.promo?.applied) throw new RuleError(q.promo!.error!.code, q.promo!.error!.message);
    return q;
  }

  // --- check helpers ------------------------------------------------------------------------------

  check(name: string, pass: boolean, detail?: string): CheckResult { return { name, pass, detail: pass ? undefined : detail }; }
  eq(name: string, actual: unknown, expected: unknown): CheckResult {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    return { name, pass, detail: pass ? undefined : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}` };
  }
  refunds(key: string) {
    return db.prepare('SELECT * FROM refunds WHERE order_id = ? ORDER BY id').all(this.orderId(key)) as
      { id: number; amount_cents: number; method: string; source: string; status: string; note: string | null; reason: string | null }[];
  }
  /** Every order of the main customer: account orders plus guest orders with the same email, and the scenario guest's orders. */
  customerOrders(): store.OrderRow[] {
    const c = this.data.customer;
    const emails = [c?.email, this.data.guest?.email].filter(Boolean) as string[];
    return db.prepare(`SELECT * FROM orders WHERE customer_id = ? OR email IN (${emails.map(() => '?').join(',') || "''"}) ORDER BY id`)
      .all(c?.id ?? -1, ...emails) as store.OrderRow[];
  }
  /** Delivery fee the rules require for an order: €4.99, free from €100 after discount or with a free-shipping code. */
  expectedFee(o: store.OrderRow): number {
    const free = o.promo_code_id != null &&
      (db.prepare('SELECT type FROM promo_codes WHERE id = ?').get(o.promo_code_id) as { type: string }).type === 'free_shipping';
    return free || o.subtotal_cents - o.discount_cents >= 10000 ? 0 : 499;
  }
  usages(codeName: string) {
    return db.prepare('SELECT u.* FROM promo_usages u JOIN promo_codes p ON p.id = u.promo_code_id WHERE p.code = ?').all(this.code(codeName)) as
      { order_id: number; email: string; customer_id: number | null }[];
  }
  returnsOf(key: string) {
    return (db.prepare('SELECT id FROM returns WHERE order_id = ? ORDER BY id').all(this.orderId(key)) as { id: number }[]).map((r) => store.returnView(r.id));
  }
  /** Is the store clock at or past this Prague date (00:00)? */
  clockAtOrAfter(date: string) { return clock.now() >= pragueTime(date, 0, 0); }
  photo(slug = 'northpace-cadence') { return `/media/products/${slug}-sole.webp`; }
  q<T = Record<string, unknown>>(sql: string, ...args: (string | number | null)[]): T[] {
    return db.prepare(sql).all(...args) as T[];
  }
}

// --- Running, checking, resetting ------------------------------------------------------------------

import { SCENARIOS } from './index.ts';

export function findScenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id.toLowerCase() === id.toLowerCase());
  if (!s) throw new RuleError('SCENARIO_NOT_FOUND', `No scenario ${id}.`, undefined, 404);
  return s;
}

function saveRun(data: RunData) {
  db.prepare('UPDATE scenario_runs SET data = ?, customer_id = ? WHERE id = ?')
    .run(JSON.stringify(data), data.customer?.id ?? null, data.runId);
}

export function runScenario(id: string) {
  const s = findScenario(id);
  const r = db.prepare("INSERT INTO scenario_runs (scenario_id, data, created_at) VALUES (?, '{}', ?)").run(s.id, new Date().toISOString());
  const data: RunData = { runId: Number(r.lastInsertRowid), others: {}, orders: {}, codes: {}, landing: '/account', notes: [], values: {} };
  const h = new Helpers(data);
  s.setup(h);
  saveRun(data);
  store.settleDue();
  return { scenario: s, data, ...loginInfo(data) };
}

export function loginInfo(data: RunData) {
  if (data.customer) {
    const token = store.createLoginToken(data.customer.id, data.landing);
    return { loginUrl: `/api/dev/login/${token}` };
  }
  if (data.guest) {
    const first = Object.values(data.orders)[0];
    const qs = new URLSearchParams({ email: data.guest.email, ...(first ? { number: first.number } : {}) });
    return { loginUrl: `/order-lookup?${qs}` };
  }
  return { loginUrl: '/' };
}

export function loadRun(runId: number): { scenario: Scenario; data: RunData } {
  const row = db.prepare('SELECT scenario_id, data FROM scenario_runs WHERE id = ?').get(runId) as { scenario_id: string; data: string } | undefined;
  if (!row) throw new RuleError('RUN_NOT_FOUND', `No scenario run ${runId}.`, undefined, 404);
  return { scenario: findScenario(row.scenario_id), data: JSON.parse(row.data) };
}

export function checkRun(runId: number) {
  const { scenario, data } = loadRun(runId);
  store.settleDue();
  const h = new Helpers(data);
  let results: CheckResult[];
  try { results = scenario.checks(h); } catch (e) { results = [{ name: 'checks ran', pass: false, detail: String((e as Error).message) }]; }
  return { scenarioId: scenario.id, runId, pass: results.every((r) => r.pass), results };
}

/** Setup + perfect actor + checks, in one go. Restores the clock afterwards. */
export function verifyScenario(id: string) {
  const offset = clock.offsetMs();
  const run = runScenario(id);
  const h = new Helpers(run.data);
  let error: string | null = null;
  try { run.scenario.verify(h); } catch (e) { error = e instanceof ScenarioFailure ? e.message : `${(e as Error).stack}`; }
  saveRun(h.data);
  const check = checkRun(run.data.runId);
  clock.setOffset(offset);
  return { scenarioId: run.scenario.id, runId: run.data.runId, pass: !error && check.pass, error, steps: h.log, checks: check.results };
}

/** Resets the store to the initial catalog and removes all scenario data (§14.4). Keeps staff, keys and images. */
export function resetStore() {
  db.exec('BEGIN');
  try {
    db.exec(`
      DELETE FROM agent_turns; DELETE FROM messages; DELETE FROM tickets; DELETE FROM refunds; DELETE FROM return_items; DELETE FROM returns;
      DELETE FROM promo_usages; DELETE FROM order_items; DELETE FROM orders; DELETE FROM promo_codes; DELETE FROM login_tokens;
      DELETE FROM scenario_runs; DELETE FROM sessions WHERE kind = 'customer'; DELETE FROM customers;
      DELETE FROM notify_requests; DELETE FROM reviews; DELETE FROM product_images; DELETE FROM product_sizes;
      DELETE FROM products; DELETE FROM brands;
    `);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  clock.reset();
  seedCatalog();
}

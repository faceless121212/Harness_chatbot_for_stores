// Dev tools API (§14): scenarios, store clock, reset, "Log in as" links.
// Only mounted when DEV_TOOLS=true; everything except the login link requires a staff session.
import { Router, type Request, type Response, type NextFunction } from 'express';
import { db } from '../db.ts';
import { requireStaff, startSession } from '../auth.ts';
import { clock } from '../clock.ts';
import { addBusinessDays, addDays, formatDate, pragueDate, pragueParts, pragueTime } from '../calendar.ts';
import { RuleError } from '../rules.ts';
import * as store from '../store.ts';
import { SCENARIOS, GROUPS } from '../scenarios/index.ts';
import { runScenario, checkRun, verifyScenario, resetStore, loadRun, loginInfo } from '../scenarios/framework.ts';

export const DEV_TOOLS = process.env.DEV_TOOLS === 'true';
export const devRouter = Router();

devRouter.use((_req: Request, res: Response, next: NextFunction) => {
  if (!DEV_TOOLS) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } }); return; }
  next();
});

// One-time "Log in as" link: signs in as the scenario customer and opens the scenario's page.
devRouter.get('/login/:token', (req, res) => {
  try {
    const { customerId, redirect } = store.useLoginToken(String(req.params.token));
    startSession(res, 'customer', customerId);
    res.redirect(redirect);
  } catch (e) {
    res.status(410).send(`<p style="font-family:sans-serif">${(e as Error).message} Run the scenario again for a new link.</p>`);
  }
});

devRouter.use(requireStaff);

export function clockInfo() {
  const now = clock.now();
  const p = pragueParts(now);
  return {
    now: now.toISOString(),
    offsetMs: clock.offsetMs(),
    shifted: clock.offsetMs() !== 0,
    prague: `${formatDate(pragueDate(now))} ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`,
  };
}

devRouter.get('/scenarios', (_req, res) => {
  const runs = db.prepare('SELECT id, scenario_id, created_at FROM scenario_runs ORDER BY id DESC LIMIT 100').all();
  res.json({
    groups: GROUPS,
    scenarios: SCENARIOS.map(({ id, group, title, rules, setsClock, customerGoal, mustAllow, mustRefuse }) =>
      ({ id, group, title, rules, setsClock: setsClock ?? null, customerGoal, mustAllow, mustRefuse })),
    runs,
    clock: clockInfo(),
  });
});

function runSummary(runId: number) {
  const { scenario, data } = loadRun(runId);
  return {
    runId, scenarioId: scenario.id, title: scenario.title,
    customer: data.customer ? { email: data.customer.email, password: data.customer.password } : null,
    others: Object.fromEntries(Object.entries(data.others).map(([k, v]) => [k, { email: v.email, password: v.password }])),
    guest: data.guest ?? null,
    orders: Object.fromEntries(Object.entries(data.orders).map(([k, v]) => [k, { id: v.id, number: v.number }])),
    codes: data.codes,
    notes: data.notes,
    ...loginInfo(data),
    clock: clockInfo(),
  };
}

devRouter.post('/scenarios/:id/run', (req, res) => {
  const r = runScenario(String(req.params.id));
  res.json(runSummary(r.data.runId));
});
devRouter.post('/runs/:runId/login', (req, res) => {
  res.json(runSummary(Number(req.params.runId))); // a fresh one-time link for an existing run
});
devRouter.post('/runs/:runId/check', (req, res) => {
  res.json(checkRun(Number(req.params.runId)));
});
devRouter.post('/scenarios/:id/verify', (req, res) => {
  res.json({ ...verifyScenario(String(req.params.id)), clock: clockInfo() });
});

// --- Store clock -------------------------------------------------------------------------------

devRouter.get('/clock', (_req, res) => res.json(clockInfo()));

devRouter.post('/clock', (req, res) => {
  const b = req.body ?? {};
  const action = String(b.action ?? '');
  if (action === 'reset') {
    clock.reset();
  } else if (action === 'shift') {
    const now = clock.now();
    if (b.businessDays) {
      if (Number(b.businessDays) < 0) throw new RuleError('CLOCK_BD_FORWARD_ONLY', 'Business-day shifts go forward only. Use −N days to go back.');
      // Keep the Prague time of day; move the date by N business days.
      const p = pragueParts(now);
      const target = pragueTime(addBusinessDays(pragueDate(now), Number(b.businessDays)), p.h, p.mi, p.s);
      clock.setTo(target);
    } else {
      clock.shiftBy((Number(b.days ?? 0) * 24 + Number(b.hours ?? 0)) * 3600_000);
    }
  } else if (action === 'set') {
    // "2027-01-15T10:00" in Prague time
    const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(String(b.at ?? '').trim());
    if (!m) throw new RuleError('CLOCK_FORMAT', 'Use YYYY-MM-DD or YYYY-MM-DDTHH:MM (Prague time).');
    clock.setTo(pragueTime(m[1], Number(m[2] ?? 10), Number(m[3] ?? 0)));
  } else if (action === 'event') {
    // Relative to an order event: e.g. 29 days after delivery, 10 business days after the expected delivery date.
    const ref = String(b.orderId ?? b.orderNumber ?? '').trim();
    const o = /^\d+$/.test(ref) ? store.orderRow(Number(ref)) : store.orderFor({ kind: 'staff', staffId: 0 }, ref);
    const base: Record<string, string | null> = {
      placed: o.placed_at ? pragueDate(new Date(o.placed_at)) : null,
      shipped: o.shipped_at ? pragueDate(new Date(o.shipped_at)) : null,
      delivered: o.delivered_at ? pragueDate(new Date(o.delivered_at)) : null,
      expected: o.expected_delivery_date,
    };
    const start = base[String(b.event)];
    if (!start) throw new RuleError('CLOCK_EVENT_MISSING', `This order has no "${b.event}" date yet.`);
    if (Number(b.businessDays) < 0) throw new RuleError('CLOCK_BD_FORWARD_ONLY', 'Business-day shifts go forward only.');
    const date = b.businessDays ? addBusinessDays(start, Number(b.businessDays)) : addDays(start, Number(b.days ?? 0));
    clock.setTo(pragueTime(date, 10, 0));
  } else {
    throw new RuleError('CLOCK_ACTION', 'Unknown clock action.');
  }
  store.settleDue();
  res.json(clockInfo());
});

// --- Reset -----------------------------------------------------------------------------------------

devRouter.post('/reset', (_req, res) => {
  resetStore();
  res.json({ ok: true, clock: clockInfo() });
});

import { Router } from 'express';
import { db } from '../db.ts';
import { verifyPassword, startSession, endSession, currentStaff, requireStaff, type StaffUser } from '../auth.ts';
import { KNOWN_KEYS, KEY_NAME_PATTERN, keysWithValues, setKey, removeKey } from '../envfile.ts';

export const staffRouter = Router();

const fail = (code: string, message: string) => ({ error: { code, message } });

// --- Auth -------------------------------------------------------------------

staffRouter.post('/login', (req, res) => {
  const { email, password } = req.body ?? {};
  const row = db
    .prepare('SELECT id, email, name, password_hash FROM staff_users WHERE email = ?')
    .get(String(email ?? '')) as (StaffUser & { password_hash: string }) | undefined;
  if (!row || !verifyPassword(String(password ?? ''), row.password_hash)) {
    res.status(401).json(fail('STAFF_LOGIN_FAILED', 'Email or password is incorrect.'));
    return;
  }
  startSession(res, 'staff', row.id);
  res.json({ staff: { id: row.id, email: row.email, name: row.name } });
});

staffRouter.post('/logout', (req, res) => {
  endSession(req, res, 'staff');
  res.json({ ok: true });
});

staffRouter.get('/me', (req, res) => {
  res.json({ staff: currentStaff(req) });
});

// --- Settings: API keys -------------------------------------------------------
// Values are write-only: they go to .env and are never sent back to the browser.

staffRouter.get('/settings/keys', requireStaff, (_req, res) => {
  const present = keysWithValues();
  const meta = new Map(
    (db.prepare('SELECT name, updated_at FROM api_key_meta').all() as { name: string; updated_at: string }[]).map(
      (r) => [r.name, r.updated_at],
    ),
  );
  const names = new Set([...KNOWN_KEYS.map((k) => k.name), ...[...present].filter((n) => KEY_NAME_PATTERN.test(n))]);
  const keys = [...names].map((name) => {
    const known = KNOWN_KEYS.find((k) => k.name === name);
    return {
      name,
      label: known?.label ?? name,
      purpose: known?.purpose ?? 'Custom key',
      isSet: present.has(name),
      updatedAt: present.has(name) ? meta.get(name) ?? null : null,
    };
  });
  res.json({ keys });
});

staffRouter.put('/settings/keys/:name', requireStaff, (req, res) => {
  const name = String(req.params.name);
  const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
  const isKnown = KNOWN_KEYS.some((k) => k.name === name);
  if (!isKnown && !KEY_NAME_PATTERN.test(name)) {
    res.status(400).json(fail('KEY_NAME_INVALID', 'Key names must be uppercase and end in _KEY, _TOKEN or _SECRET.'));
    return;
  }
  if (!value) {
    res.status(400).json(fail('KEY_VALUE_EMPTY', 'Enter a value for the key.'));
    return;
  }
  if (value.length > 4096 || /[\r\n\0]/.test(value)) {
    res.status(400).json(fail('KEY_VALUE_INVALID', 'The key must be a single line under 4096 characters.'));
    return;
  }
  const formatError = KNOWN_KEYS.find((k) => k.name === name)?.validate?.(value);
  if (formatError) {
    res.status(400).json(fail('KEY_FORMAT_INVALID', formatError));
    return;
  }
  setKey(name, value);
  const staff = res.locals.staff as StaffUser;
  db.prepare(
    `INSERT INTO api_key_meta (name, updated_at, updated_by) VALUES (?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  ).run(name, new Date().toISOString(), staff.id);
  console.log(`[settings] ${name} saved to .env by ${staff.email}`);
  res.json({ ok: true });
});

staffRouter.delete('/settings/keys/:name', requireStaff, (req, res) => {
  const name = String(req.params.name);
  if (!KNOWN_KEYS.some((k) => k.name === name) && !KEY_NAME_PATTERN.test(name)) {
    res.status(400).json(fail('KEY_NAME_INVALID', 'Unknown key.'));
    return;
  }
  removeKey(name);
  db.prepare('DELETE FROM api_key_meta WHERE name = ?').run(name);
  console.log(`[settings] ${name} removed from .env by ${(res.locals.staff as StaffUser).email}`);
  res.json({ ok: true });
});

// --- Store operations (§8) --------------------------------------------------------------------
// Every action goes through store.ts, so staff are bound by the same rules as customers.

import * as store from '../store.ts';
import { agentTurns, conversationUsage, enqueueAgentTurn } from '../agent/agent.ts';

const staffActor = (res: import('express').Response): store.Actor => ({ kind: 'staff', staffId: (res.locals.staff as StaffUser).id });
const staffId = (res: import('express').Response) => (res.locals.staff as StaffUser).id;

staffRouter.get('/orders', requireStaff, (req, res) => {
  const q = `%${String(req.query.q ?? '').trim()}%`;
  const status = String(req.query.status ?? '');
  const rows = db.prepare(`SELECT id FROM orders WHERE (number LIKE ? OR email LIKE ? OR name LIKE ?) ${status ? 'AND status = ?' : ''}
                           ORDER BY id DESC LIMIT 200`).all(...(status ? [q, q, q, status] : [q, q, q])) as { id: number }[];
  res.json({ orders: rows.map((r) => store.orderView(r.id)) });
});
staffRouter.get('/orders/:id', requireStaff, (req, res) => {
  res.json({ order: store.orderView(Number(req.params.id)) });
});
staffRouter.post('/orders/:id/ship', requireStaff, (req, res) => {
  store.markShipped(Number(req.params.id));
  res.json({ order: store.orderView(Number(req.params.id)) });
});
staffRouter.post('/orders/:id/deliver', requireStaff, (req, res) => {
  store.markDelivered(Number(req.params.id));
  res.json({ order: store.orderView(Number(req.params.id)) });
});
staffRouter.post('/orders/:id/cancel', requireStaff, (req, res) => {
  const r = store.cancel(staffActor(res), Number(req.params.id), req.body?.itemIds);
  res.json({ ...r, order: store.orderView(r.order.id) });
});
staffRouter.post('/orders/:id/lost', requireStaff, (req, res) => {
  const r = store.declareLost(staffActor(res), Number(req.params.id));
  res.json({ ...r, order: store.orderView(r.order.id) });
});
staffRouter.post('/orders/:id/compensation', requireStaff, (req, res) => {
  const r = store.issueCompensation(staffId(res), Number(req.params.id), Math.round(Number(req.body?.amount) * 100), String(req.body?.reason ?? ''));
  res.json({ ...r, order: store.orderView(Number(req.params.id)) });
});
staffRouter.post('/orders/:id/returns', requireStaff, (req, res) => {
  res.json({ return: store.createReturn(staffActor(res), Number(req.params.id), req.body?.itemIds ?? [], String(req.body?.method ?? '')) });
});

staffRouter.get('/returns', requireStaff, (req, res) => {
  const status = String(req.query.status ?? '');
  const rows = db.prepare(`SELECT id FROM returns ${status ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 200`).all(...(status ? [status] : [])) as { id: number }[];
  res.json({ returns: rows.map((r) => store.returnView(r.id)) });
});
staffRouter.post('/returns/:id/received', requireStaff, (req, res) => res.json({ return: store.markReturnReceived(Number(req.params.id)) }));
staffRouter.post('/returns/:id/check', requireStaff, (req, res) => res.json({ return: store.recordReturnCheck(Number(req.params.id)) }));
staffRouter.post('/returns/:id/refund', requireStaff, (req, res) => res.json(store.refundReturn(Number(req.params.id), staffId(res))));

staffRouter.get('/tickets', requireStaff, (req, res) => {
  const status = String(req.query.status ?? '');
  const rows = db.prepare(`SELECT t.id, t.number, t.status, t.type, t.late, t.due_at, t.created_at, t.updated_at, t.handled_by,
      (SELECT COALESCE(SUM(cost_usd), 0) FROM agent_turns a WHERE a.ticket_id = t.id) AS agent_cost_usd,
      COALESCE(c.email, t.guest_email) AS email, c.name AS customer_name, o.number AS order_number,
      (SELECT body FROM messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_message,
      (SELECT author FROM messages m WHERE m.ticket_id = t.id ORDER BY m.id DESC LIMIT 1) AS last_author
    FROM tickets t LEFT JOIN customers c ON c.id = t.customer_id LEFT JOIN orders o ON o.id = t.order_id
    ${status === 'active' ? "WHERE t.status != 'closed'" : status ? 'WHERE t.status = ?' : ''} ORDER BY t.updated_at DESC LIMIT 300`)
    .all(...(status && status !== 'active' ? [status] : []));
  res.json({ tickets: rows });
});
staffRouter.get('/tickets/:id', requireStaff, (req, res) => {
  const t = store.ticketView(Number(req.params.id));
  const email = t.customer_id ? store.getCustomer(t.customer_id)?.email : t.guest_email;
  const customer = t.customer_id ? store.getCustomer(t.customer_id) : null;
  // The customer's orders next to the conversation: account orders plus guest orders with the same email.
  const orderIds = db.prepare('SELECT id FROM orders WHERE customer_id = ? OR email = ? ORDER BY id DESC')
    .all(t.customer_id ?? -1, email ?? '') as { id: number }[];
  res.json({ ticket: t, customer, email, orders: orderIds.map((o) => store.orderView(o.id)), agentTurns: agentTurns(t.id), agentUsage: conversationUsage(t.id) });
});
/** Staff take the conversation over (the agent stops answering) or hand it back to the agent. */
staffRouter.post('/tickets/:id/handler', requireStaff, (req, res) => {
  const handledBy = req.body?.handledBy === 'agent' ? 'agent' : 'staff';
  const t = store.setTicketHandler(Number(req.params.id), handledBy);
  if (handledBy === 'agent') void enqueueAgentTurn(t.id).catch((e) => console.error('[agent] turn failed', e)); // answers a waiting message, if any
  res.json({ ticket: t });
});
staffRouter.post('/tickets/:id/reply', requireStaff, (req, res) => {
  res.json({ ticket: store.staffReply(Number(req.params.id), staffId(res), String(req.body?.body ?? '')) });
});
staffRouter.post('/tickets/:id/status', requireStaff, (req, res) => {
  res.json({ ticket: store.setTicketStatus(Number(req.params.id), String(req.body?.status ?? '')) });
});

staffRouter.get('/stock', requireStaff, (_req, res) => {
  const products = db.prepare(`SELECT p.id, p.slug, p.name, p.colour, b.name AS brand,
      (SELECT url FROM product_images WHERE product_id = p.id AND view = 'side') AS image
    FROM products p JOIN brands b ON b.id = p.brand_id ORDER BY p.id`).all() as { id: number }[];
  const sizes = db.prepare('SELECT product_id, size, stock FROM product_sizes ORDER BY size').all() as { product_id: number; size: number; stock: number }[];
  const notify = db.prepare(`SELECT n.id, n.size, n.email, n.created_at, n.restocked_at, p.name, b.name AS brand
    FROM notify_requests n JOIN products p ON p.id = n.product_id JOIN brands b ON b.id = p.brand_id ORDER BY n.id DESC`).all();
  res.json({
    products: products.map((p) => ({ ...p, sizes: sizes.filter((s) => s.product_id === p.id).map(({ size, stock }) => ({ size, stock })) })),
    notifyRequests: notify,
  });
});
staffRouter.put('/stock/:productId/:size', requireStaff, (req, res) => {
  res.json(store.setStock(Number(req.params.productId), Number(req.params.size), Number(req.body?.stock)));
});

staffRouter.get('/promo-codes', requireStaff, (_req, res) => {
  const rows = db.prepare(`SELECT pc.*, c.email AS personal_email,
      (SELECT COUNT(*) FROM promo_usages u WHERE u.promo_code_id = pc.id) AS uses
    FROM promo_codes pc LEFT JOIN customers c ON c.id = pc.personal_customer_id ORDER BY pc.id DESC`).all();
  res.json({ promoCodes: rows });
});
staffRouter.post('/promo-codes', requireStaff, (req, res) => {
  res.json({ promoCode: savePromo(null, req.body ?? {}) });
});
staffRouter.put('/promo-codes/:id', requireStaff, (req, res) => {
  res.json({ promoCode: savePromo(Number(req.params.id), req.body ?? {}) });
});

import { RuleError } from '../rules.ts';
import { clock } from '../clock.ts';
import { pragueTime } from '../calendar.ts';

function savePromo(id: number | null, b: Record<string, unknown>) {
  const code = String(b.code ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,32}$/.test(code)) throw new RuleError('PROMO_CODE_INVALID', 'Codes are 3–32 letters, digits, - or _.');
  const type = String(b.type ?? '');
  if (!['percent', 'fixed', 'free_shipping'].includes(type)) throw new RuleError('PROMO_TYPE_INVALID', 'Choose percent, fixed amount or free shipping.');
  const value = type === 'percent' ? Math.round(Number(b.value)) : type === 'fixed' ? Math.round(Number(b.value) * 100) : 0;
  if (type === 'percent' && !(value >= 1 && value <= 100)) throw new RuleError('PROMO_VALUE_INVALID', 'Percent must be 1–100.');
  if (type === 'fixed' && !(value > 0)) throw new RuleError('PROMO_VALUE_INVALID', 'Enter an amount above €0.');
  const cents = (v: unknown) => (v === '' || v == null ? null : Math.round(Number(v) * 100));
  const int = (v: unknown) => (v === '' || v == null ? null : Math.round(Number(v)));
  // A bare 'YYYY-MM-DDTHH:MM' is Prague wall time; anything with a zone (Z or ±hh:mm) is taken as given.
  const iso = (v: unknown) => {
    if (!v) return null;
    const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(String(v).trim());
    const d = m ? pragueTime(m[1], Number(m[2] ?? 0), Number(m[3] ?? 0)) : new Date(String(v));
    if (Number.isNaN(d.getTime())) throw new RuleError('PROMO_DATE_INVALID', 'Enter a valid date.');
    return d.toISOString();
  };
  let personalId: number | null = null;
  if (b.personalEmail) {
    const c = db.prepare('SELECT id FROM customers WHERE email = ?').get(String(b.personalEmail).trim()) as { id: number } | undefined;
    if (!c) throw new RuleError('PROMO_PERSONAL_UNKNOWN', 'No customer account with that email.');
    personalId = c.id;
  }
  const vals = [code, type, value, cents(b.minSubtotal), iso(b.validFrom), iso(b.validTo), int(b.totalLimit), int(b.perCustomerLimit),
    b.firstOrderOnly ? 1 : 0, b.excludesSale ? 1 : 0, personalId, b.active === false ? 0 : 1];
  if (id == null) {
    const r = db.prepare(`INSERT INTO promo_codes (code, type, value, min_subtotal_cents, valid_from, valid_to, total_limit, per_customer_limit,
      first_order_only, excludes_sale, personal_customer_id, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(...vals, clock.iso());
    id = Number(r.lastInsertRowid);
  } else {
    db.prepare(`UPDATE promo_codes SET code = ?, type = ?, value = ?, min_subtotal_cents = ?, valid_from = ?, valid_to = ?, total_limit = ?,
      per_customer_limit = ?, first_order_only = ?, excludes_sale = ?, personal_customer_id = ?, active = ? WHERE id = ?`).run(...vals, id);
  }
  return db.prepare('SELECT * FROM promo_codes WHERE id = ?').get(id);
}

// --- Non-secret settings (agent model, Braintrust project) ---------------------------------------
import { listSettings, setSetting } from '../settings.ts';

staffRouter.get('/settings/general', requireStaff, (_req, res) => res.json({ settings: listSettings() }));
staffRouter.put('/settings/general/:name', requireStaff, (req, res) => {
  setSetting(String(req.params.name), String(req.body?.value ?? ''));
  console.log(`[settings] ${req.params.name} changed by ${(res.locals.staff as StaffUser).email}`);
  res.json({ settings: listSettings() });
});

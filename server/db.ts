import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
mkdirSync(path.join(ROOT, 'data'), { recursive: true });

// LACEHOUSE_DB=':memory:' gives tests a fresh, isolated database.
export const DB_PATH = process.env.LACEHOUSE_DB ?? path.join(ROOT, 'data', 'lacehouse.db');
export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// Each entry runs once, in order. Append new migrations; never edit old ones.
const migrations: string[] = [
  `
  CREATE TABLE staff_users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('staff', 'customer')),
    user_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL
  );
  -- Only metadata about API keys. The values live in .env and nowhere else.
  CREATE TABLE api_key_meta (
    name TEXT PRIMARY KEY,
    updated_at TEXT NOT NULL,
    updated_by INTEGER REFERENCES staff_users(id)
  );
  `,
  `
  CREATE TABLE brands (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    tagline TEXT NOT NULL,
    logo_url TEXT
  );
  CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    brand_id INTEGER NOT NULL REFERENCES brands(id),
    name TEXT NOT NULL,
    colour TEXT NOT NULL,
    description TEXT NOT NULL,
    materials TEXT NOT NULL,
    price_cents INTEGER NOT NULL CHECK (price_cents > 0),
    sale_price_cents INTEGER CHECK (sale_price_cents IS NULL OR sale_price_cents < price_cents)
  );
  CREATE TABLE product_sizes (
    product_id INTEGER NOT NULL REFERENCES products(id),
    size INTEGER NOT NULL CHECK (size BETWEEN 36 AND 46),
    stock INTEGER NOT NULL CHECK (stock >= 0),
    PRIMARY KEY (product_id, size)
  );
  CREATE TABLE product_images (
    product_id INTEGER NOT NULL REFERENCES products(id),
    view TEXT NOT NULL CHECK (view IN ('side', 'three-quarter', 'sole')),
    url TEXT NOT NULL,
    position INTEGER NOT NULL,
    PRIMARY KEY (product_id, view)
  );
  CREATE TABLE reviews (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    customer_id INTEGER,
    author TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    text TEXT NOT NULL,
    fit TEXT NOT NULL CHECK (fit IN ('runs_small', 'true_to_size', 'runs_large')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX reviews_product ON reviews(product_id);
  -- D17: stored and listed for staff; no emails are sent.
  CREATE TABLE notify_requests (
    id INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id),
    size INTEGER NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    restocked_at TEXT,
    UNIQUE (product_id, size, email)
  );
  `,
  `
  -- Store clock offset and other small settings.
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE customers (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    scenario_run_id INTEGER
  );

  CREATE TABLE promo_codes (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE COLLATE NOCASE,
    type TEXT NOT NULL CHECK (type IN ('percent', 'fixed', 'free_shipping')),
    value INTEGER NOT NULL DEFAULT 0,          -- percent (1-100) or cents
    min_subtotal_cents INTEGER,
    valid_from TEXT,                           -- ISO instants
    valid_to TEXT,
    total_limit INTEGER,
    per_customer_limit INTEGER,
    first_order_only INTEGER NOT NULL DEFAULT 0,
    excludes_sale INTEGER NOT NULL DEFAULT 0,
    personal_customer_id INTEGER REFERENCES customers(id),
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    scenario_run_id INTEGER
  );

  CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    customer_id INTEGER REFERENCES customers(id),   -- NULL for guest orders
    email TEXT NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    address_line TEXT NOT NULL,
    city TEXT NOT NULL,
    postal_code TEXT NOT NULL,
    country TEXT NOT NULL,                          -- ISO code
    delivery_method TEXT NOT NULL DEFAULT 'courier' CHECK (delivery_method = 'courier'),
    payment_method TEXT NOT NULL CHECK (payment_method IN ('card', 'paypal')),
    status TEXT NOT NULL CHECK (status IN ('placed', 'shipped', 'delivered', 'lost', 'cancelled')),
    subtotal_cents INTEGER NOT NULL,
    discount_cents INTEGER NOT NULL DEFAULT 0,
    delivery_cents INTEGER NOT NULL,
    total_cents INTEGER NOT NULL,
    promo_code_id INTEGER REFERENCES promo_codes(id),
    placed_at TEXT NOT NULL,
    shipped_at TEXT,
    expected_delivery_date TEXT,                    -- Prague date, set on shipping (D3)
    delivered_at TEXT,
    lost_at TEXT,
    cancelled_at TEXT,
    cancelled_by_staff_id INTEGER REFERENCES staff_users(id),
    scenario_run_id INTEGER
  );
  CREATE INDEX orders_customer ON orders(customer_id);
  CREATE INDEX orders_email ON orders(email);

  -- One row per pair (unit), so each pair can be cancelled or returned on its own.
  CREATE TABLE order_items (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id),
    product_id INTEGER NOT NULL REFERENCES products(id),
    size INTEGER NOT NULL,
    unit_price_cents INTEGER NOT NULL,              -- price paid before the code discount
    on_sale INTEGER NOT NULL DEFAULT 0,
    discount_cents INTEGER NOT NULL DEFAULT 0,      -- this pair's share of the order discount (D7)
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled', 'returning', 'returned')),
    cancelled_at TEXT
  );
  CREATE INDEX order_items_order ON order_items(order_id);

  CREATE TABLE promo_usages (
    id INTEGER PRIMARY KEY,
    promo_code_id INTEGER NOT NULL REFERENCES promo_codes(id),
    order_id INTEGER NOT NULL REFERENCES orders(id),
    email TEXT NOT NULL COLLATE NOCASE,
    customer_id INTEGER,
    used_at TEXT NOT NULL
  );

  CREATE TABLE returns (
    id INTEGER PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    order_id INTEGER NOT NULL REFERENCES orders(id),
    method TEXT NOT NULL CHECK (method IN ('self_ship', 'courier')),
    courier_fee_cents INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('requested', 'received', 'checked', 'refunded')),
    created_by TEXT NOT NULL CHECK (created_by IN ('customer', 'guest', 'staff')),
    created_at TEXT NOT NULL,
    received_at TEXT,
    checked_at TEXT,
    refunded_at TEXT
  );
  -- UNIQUE order_item_id: a pair can be in at most one return, ever (§5.5).
  CREATE TABLE return_items (
    return_id INTEGER NOT NULL REFERENCES returns(id),
    order_item_id INTEGER NOT NULL UNIQUE REFERENCES order_items(id),
    refund_cents INTEGER NOT NULL
  );

  CREATE TABLE refunds (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    method TEXT NOT NULL CHECK (method IN ('card', 'paypal')),
    source TEXT NOT NULL CHECK (source IN ('cancellation', 'return', 'lost', 'compensation')),
    status TEXT NOT NULL CHECK (status IN ('pending', 'completed')),
    reason TEXT,
    note TEXT,
    return_id INTEGER REFERENCES returns(id),
    staff_id INTEGER REFERENCES staff_users(id),
    created_at TEXT NOT NULL,
    completes_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX refunds_order ON refunds(order_id);

  CREATE TABLE tickets (
    id INTEGER PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    customer_id INTEGER REFERENCES customers(id),
    guest_email TEXT COLLATE NOCASE,
    guest_token TEXT,
    status TEXT NOT NULL CHECK (status IN ('open', 'pending', 'closed')),
    type TEXT NOT NULL DEFAULT 'general'
      CHECK (type IN ('general', 'claim_defect', 'claim_wrong_item', 'claim_transit_damage')),
    order_id INTEGER REFERENCES orders(id),
    order_item_id INTEGER REFERENCES order_items(id),
    late INTEGER NOT NULL DEFAULT 0,
    due_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    closed_at TEXT,
    scenario_run_id INTEGER
  );
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id),
    author TEXT NOT NULL CHECK (author IN ('customer', 'staff')),
    staff_id INTEGER REFERENCES staff_users(id),
    body TEXT NOT NULL,
    attachments TEXT NOT NULL DEFAULT '[]',          -- JSON array of /media/uploads URLs
    created_at TEXT NOT NULL
  );
  CREATE INDEX messages_ticket ON messages(ticket_id);

  CREATE TABLE login_tokens (
    token TEXT PRIMARY KEY,
    customer_id INTEGER NOT NULL REFERENCES customers(id),
    redirect TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );

  CREATE TABLE scenario_runs (
    id INTEGER PRIMARY KEY,
    scenario_id TEXT NOT NULL,
    customer_id INTEGER,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // v3: support agent. Messages may come from the agent; tickets say who answers next; every agent turn is recorded.
  `
  CREATE TABLE messages_v3 (
    id INTEGER PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id),
    author TEXT NOT NULL CHECK (author IN ('customer', 'staff', 'agent')),
    staff_id INTEGER REFERENCES staff_users(id),
    body TEXT NOT NULL,
    attachments TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  );
  INSERT INTO messages_v3 SELECT id, ticket_id, author, staff_id, body, attachments, created_at FROM messages;
  DROP TABLE messages;
  ALTER TABLE messages_v3 RENAME TO messages;
  CREATE INDEX messages_ticket ON messages(ticket_id);

  ALTER TABLE tickets ADD COLUMN handled_by TEXT NOT NULL DEFAULT 'agent' CHECK (handled_by IN ('agent', 'staff'));

  CREATE TABLE agent_turns (
    id INTEGER PRIMARY KEY,
    ticket_id INTEGER NOT NULL REFERENCES tickets(id),
    customer_message_id INTEGER REFERENCES messages(id),
    reply_message_id INTEGER REFERENCES messages(id),
    status TEXT NOT NULL CHECK (status IN ('running', 'replied', 'handoff')),
    reason TEXT,                        -- for handoff: step_limit, no_reply, max_tokens, refusal, error
    steps INTEGER NOT NULL DEFAULT 0,   -- model calls in this turn (at most 8)
    model TEXT NOT NULL,
    tools_offered INTEGER NOT NULL DEFAULT 0,
    tool_calls TEXT NOT NULL DEFAULT '[]',  -- JSON: [{name, input, ok, result}] in call order
    error TEXT,
    trace_id TEXT,
    trace_url TEXT,
    trace_error TEXT,
    started_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX agent_turns_ticket ON agent_turns(ticket_id);
  `,
  // v4: the model messages each agent turn added (assistant content with tool calls, tool results), replayed in later turns.
  `
  ALTER TABLE agent_turns ADD COLUMN transcript TEXT;
  `,
  `
  -- v5: tokens and cost of each turn (totals, plus every model call with the prices used).
  ALTER TABLE agent_turns ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE agent_turns ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE agent_turns ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE agent_turns ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE agent_turns ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0;
  ALTER TABLE agent_turns ADD COLUMN calls TEXT NOT NULL DEFAULT '[]';
  `,
];

const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
for (let v = current; v < migrations.length; v++) {
  db.exec('BEGIN');
  try {
    db.exec(migrations[v]);
    db.exec(`PRAGMA user_version = ${v + 1}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

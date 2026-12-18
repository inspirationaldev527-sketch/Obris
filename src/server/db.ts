import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.VERCEL
  ? path.join('/tmp', 'team-ticketing-data')
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'orbispass.db');

declare global {
  var _orbispassDb: DatabaseSync | undefined;
}

export function getDb(): DatabaseSync {
  if (!global._orbispassDb) {
    const db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('PRAGMA busy_timeout = 5000;');
    initSchema(db);
    global._orbispassDb = db;
  }
  return global._orbispassDb;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'SUPER_ADMIN',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      venue TEXT NOT NULL,
      event_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      banner_url TEXT NOT NULL DEFAULT '',
      organizer TEXT NOT NULL,
      contact_info TEXT NOT NULL DEFAULT '',
      sales_open_date TEXT NOT NULL DEFAULT '',
      sales_close_date TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'PUBLISHED' CHECK(status IN ('DRAFT','PUBLISHED','SUSPENDED','CLOSED')),
      verification_rules TEXT NOT NULL DEFAULT 'SINGLE_ENTRY_STRICT',
      created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ticket_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      quota INTEGER NOT NULL DEFAULT 1000,
      design_style TEXT NOT NULL DEFAULT 'ORANGE_CLASSIC',
      access_permissions TEXT NOT NULL DEFAULT 'General Admission',
      distribution_mode TEXT NOT NULL DEFAULT 'PAID_OR_ISSUED',
      created_at TEXT NOT NULL,
      UNIQUE(event_id, name)
    );

    CREATE TABLE IF NOT EXISTS ticket_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_code TEXT NOT NULL UNIQUE,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES ticket_categories(id) ON DELETE CASCADE,
      requested_qty INTEGER NOT NULL,
      generated_qty INTEGER NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      idempotency_key TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK(status IN ('IN_PROGRESS','COMPLETED','FAILED')),
      created_by INTEGER REFERENCES admins(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ticket_holders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      organization TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS gates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      location TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(event_id, code)
    );

    CREATE TABLE IF NOT EXISTS scanner_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      assigned_event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
      assigned_gate_id INTEGER REFERENCES gates(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_active_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_number TEXT NOT NULL UNIQUE,
      serial_number TEXT NOT NULL UNIQUE,
      qr_token TEXT NOT NULL UNIQUE,
      qr_token_hash TEXT NOT NULL UNIQUE,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES ticket_categories(id) ON DELETE CASCADE,
      batch_id INTEGER REFERENCES ticket_batches(id) ON DELETE SET NULL,
      holder_id INTEGER REFERENCES ticket_holders(id) ON DELETE SET NULL,
      holder_name TEXT NOT NULL DEFAULT '',
      holder_email TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'UNUSED' CHECK(status IN ('UNUSED','USED','REVOKED','CANCELLED')),
      distribution_status TEXT NOT NULL DEFAULT 'GENERATED' CHECK(distribution_status IN ('GENERATED','DISTRIBUTED','SOLD')),
      verified_at TEXT,
      verified_by_scanner_id INTEGER REFERENCES scanner_accounts(id) ON DELETE SET NULL,
      verified_by_name TEXT NOT NULL DEFAULT '',
      verified_gate_id INTEGER REFERENCES gates(id) ON DELETE SET NULL,
      verified_gate_name TEXT NOT NULL DEFAULT '',
      reissued_from_ticket_id INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tickets_event_status ON tickets(event_id, status);
    CREATE INDEX IF NOT EXISTS idx_tickets_qr_hash ON tickets(qr_token_hash);
    CREATE INDEX IF NOT EXISTS idx_tickets_number ON tickets(ticket_number);

    CREATE TABLE IF NOT EXISTS ticket_verification_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER REFERENCES tickets(id) ON DELETE SET NULL,
      ticket_number_attempted TEXT NOT NULL DEFAULT '',
      token_attempted_prefix TEXT NOT NULL DEFAULT '',
      event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
      scanner_id INTEGER REFERENCES scanner_accounts(id) ON DELETE SET NULL,
      scanner_name TEXT NOT NULL DEFAULT '',
      gate_id INTEGER REFERENCES gates(id) ON DELETE SET NULL,
      gate_name TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL CHECK(action IN ('SCAN_CHECK','CONFIRM_ENTRY')),
      outcome TEXT NOT NULL CHECK(outcome IN ('VALID','ALREADY_USED','INVALID','REVOKED','EVENT_MISMATCH','EVENT_INACTIVE')),
      reason TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_verif_logs_event ON ticket_verification_logs(event_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS ticket_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_ref TEXT NOT NULL UNIQUE,
      ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      category_id INTEGER REFERENCES ticket_categories(id) ON DELETE SET NULL,
      holder_name TEXT NOT NULL DEFAULT '',
      holder_email TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'NGN',
      tx_type TEXT NOT NULL CHECK(tx_type IN ('ISSUANCE','SALE','TRANSFER','REISSUE','REVOCATION')),
      payment_status TEXT NOT NULL DEFAULT 'COMPLETED',
      created_by TEXT NOT NULL DEFAULT 'ADMIN',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_type TEXT NOT NULL CHECK(actor_type IN ('ADMIN','SCANNER','SYSTEM')),
      actor_id INTEGER,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      platform_name TEXT NOT NULL DEFAULT 'TEAM TICKETING',
      platform_logo_url TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'NGN',
      currency_symbol TEXT NOT NULL DEFAULT '₦',
      timezone TEXT NOT NULL DEFAULT 'Africa/Lagos',
      ticket_prefix TEXT NOT NULL DEFAULT 'OP',
      ticket_number_format TEXT NOT NULL DEFAULT '{PREFIX}-{YEAR}-{SEQ6}',
      default_ticket_design TEXT NOT NULL DEFAULT 'ORANGE_EXECUTIVE',
      allow_reentry INTEGER NOT NULL DEFAULT 0,
      strict_event_window INTEGER NOT NULL DEFAULT 0,
      require_confirm_entry INTEGER NOT NULL DEFAULT 1,
      scanner_allow_manual_id INTEGER NOT NULL DEFAULT 1,
      scanner_allow_image_upload INTEGER NOT NULL DEFAULT 1,
      email_enabled INTEGER NOT NULL DEFAULT 0,
      email_sender_name TEXT NOT NULL DEFAULT 'TEAM TICKETING',
      email_sender_address TEXT NOT NULL DEFAULT 'tickets@teamticketing.local',
      smtp_host TEXT NOT NULL DEFAULT '',
      pdf_paper_size TEXT NOT NULL DEFAULT 'A4',
      pdf_include_terms INTEGER NOT NULL DEFAULT 1,
      reservation_minutes INTEGER NOT NULL DEFAULT 15,
      service_fee_percent REAL NOT NULL DEFAULT 2.5,
      paystack_enabled INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ticket_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_reference TEXT NOT NULL UNIQUE,
      payment_reference TEXT NOT NULL UNIQUE,
      gateway_challenge_token TEXT NOT NULL DEFAULT '',
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      customer_name TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      customer_phone TEXT NOT NULL DEFAULT '',
      total_quantity INTEGER NOT NULL,
      subtotal_amount REAL NOT NULL DEFAULT 0,
      fee_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'NGN',
      payment_gateway TEXT NOT NULL DEFAULT 'PAYSTACK',
      payment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(payment_status IN ('PENDING','PAID','FAILED','EXPIRED','REFUNDED')),
      gateway_channel TEXT NOT NULL DEFAULT '',
      gateway_response TEXT NOT NULL DEFAULT '',
      email_status TEXT NOT NULL DEFAULT 'PENDING',
      reserved_until TEXT NOT NULL,
      paid_at TEXT,
      refunded_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_orders_event_status ON ticket_orders(event_id, payment_status);
    CREATE INDEX IF NOT EXISTS idx_orders_email ON ticket_orders(customer_email);
    CREATE INDEX IF NOT EXISTS idx_orders_ref ON ticket_orders(order_reference);

    CREATE TABLE IF NOT EXISTS ticket_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES ticket_orders(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES ticket_categories(id) ON DELETE CASCADE,
      category_name TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      holders_json TEXT NOT NULL DEFAULT '[]'
    );
  `);

  // Safe additive migrations for existing SQLite databases
  const ensureColumn = (table: string, column: string, definition: string): boolean => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
      return true;
    }
    return false;
  };

  ensureColumn('events', 'public_sales_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('events', 'max_tickets_per_order', 'INTEGER NOT NULL DEFAULT 10');
  ensureColumn('events', 'service_fee_percent', 'REAL NOT NULL DEFAULT 0');

  const addedCatPublic = ensureColumn('ticket_categories', 'allow_public_sales', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('ticket_categories', 'max_per_order', 'INTEGER NOT NULL DEFAULT 10');
  if (addedCatPublic) {
    db.exec(
      `UPDATE ticket_categories SET allow_public_sales = 0 WHERE LOWER(name) = 'complimentary' OR distribution_mode = 'INVITE_ONLY';`
    );
  }

  ensureColumn('tickets', 'order_id', 'INTEGER REFERENCES ticket_orders(id) ON DELETE SET NULL');
  ensureColumn('tickets', 'reserved_for_order_id', 'INTEGER');
  ensureColumn('tickets', 'reserved_until', 'TEXT');
  ensureColumn('tickets', 'purchase_reference', "TEXT NOT NULL DEFAULT ''");
  db.exec('CREATE INDEX IF NOT EXISTS idx_tickets_reservation ON tickets(reserved_for_order_id, reserved_until);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_tickets_order ON tickets(order_id);');

  ensureColumn('system_settings', 'reservation_minutes', 'INTEGER NOT NULL DEFAULT 15');
  ensureColumn('system_settings', 'service_fee_percent', 'REAL NOT NULL DEFAULT 2.5');
  ensureColumn('system_settings', 'paystack_enabled', 'INTEGER NOT NULL DEFAULT 1');

  const now = new Date().toISOString();
  db.prepare(`
    INSERT OR IGNORE INTO system_settings (id, updated_at) VALUES (1, ?)
  `).run(now);
  db.exec(`UPDATE system_settings SET platform_name = 'TEAM TICKETING' WHERE id = 1 AND platform_name = 'OrbisPass';`);
  db.exec(`UPDATE system_settings SET email_sender_name = 'TEAM TICKETING' WHERE id = 1 AND email_sender_name = 'OrbisPass Ticketing';`);
  db.exec(`UPDATE system_settings SET email_sender_address = 'tickets@teamticketing.local' WHERE id = 1 AND email_sender_address = 'tickets@orbispass.local';`);
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

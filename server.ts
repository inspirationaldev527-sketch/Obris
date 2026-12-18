import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { getDb, withTransaction } from './src/server/db.ts';
import {
  generateSecureQrToken,
  hashPassword,
  hashQrToken,
  requireAdmin,
  requireAuth,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  type AuthenticatedRequest,
  type SessionPayload,
} from './src/server/auth.ts';
import { seedInitialWorkspace } from './src/server/seed.ts';

const PORT = Number(process.env.PORT || 3000);
const app = express();
app.set('trust proxy', true);
app.use(
  express.json({
    limit: '5mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

// Initialize SQLite database lazily on first access, or initialize schema cleanly
const db = getDb();

// Track authenticated WebSocket clients for Situation Room & Dashboard real-time broadcasts
interface LiveClient {
  ws: WebSocket;
  session: SessionPayload;
}
const liveClients = new Set<LiveClient>();

function broadcastLive(eventType: string, payload: unknown): void {
  const message = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
  for (const client of liveClients) {
    if (client.ws.readyState === WebSocket.OPEN && client.session.role === 'ADMIN') {
      try {
        client.ws.send(message);
      } catch {
        liveClients.delete(client);
      }
    }
  }
}

function getSettingsRow() {
  return db.prepare('SELECT * FROM system_settings WHERE id = 1').get() as Record<string, unknown>;
}

function formatTicketNumber(prefix: string, format: string, year: number, seq: number): string {
  return format
    .replace('{PREFIX}', prefix || 'OP')
    .replace('{YEAR}', String(year))
    .replace('{SEQ6}', String(seq).padStart(6, '0'))
    .replace('{SEQ5}', String(seq).padStart(5, '0'));
}

function extractQrTokenOrTicketId(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const parsed = new URL(trimmed);
      const t = parsed.searchParams.get('t') || parsed.searchParams.get('token');
      if (t) return t.trim();
    }
  } catch {
    // not a URL, inspect as raw token or ticket number
  }
  return trimmed;
}

// ======================= AUTH ROUTES =======================

app.get('/api/auth/status', (_req, res) => {
  try {
    const adminCount = (db.prepare('SELECT COUNT(*) as cnt FROM admins').get() as { cnt: number }).cnt;
    const envPasscodeActive = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
    const settings = getSettingsRow();
    res.json({
      adminConfigured: adminCount > 0,
      envPasscodeActive,
      branding: {
        platformName: settings.platform_name,
        platformLogoUrl: settings.platform_logo_url,
        currency: settings.currency,
        currencySymbol: settings.currency_symbol,
      },
    });
  } catch (err) {
    console.error('Auth status error:', err);
    res.status(500).json({ error: 'Unable to check authentication status.' });
  }
});

app.post('/api/auth/setup-admin', (req, res) => {
  try {
    const { name, email, password, seedDemo } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      seedDemo?: boolean;
    };

    if (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0) {
      res.status(403).json({ error: 'Administrator passcode is managed by environment configuration.' });
      return;
    }

    if (!name || name.trim().length < 2 || !email || !email.includes('@') || !password || password.length < 6) {
      res.status(400).json({ error: 'Provide a valid name, email address, and password (minimum 6 characters).' });
      return;
    }

    const result = withTransaction((txDb) => {
      const existing = (txDb.prepare('SELECT COUNT(*) as cnt FROM admins').get() as { cnt: number }).cnt;
      if (existing > 0) {
        return { conflict: true as const };
      }

      const now = new Date().toISOString();
      const passwordHash = hashPassword(password);
      const inserted = txDb
        .prepare(
          `INSERT INTO admins (name, email, password_hash, role, is_active, created_at, last_login_at)
           VALUES (?, ?, ?, 'SUPER_ADMIN', 1, ?, ?)`
        )
        .run(name.trim(), email.trim().toLowerCase(), passwordHash, now, now);
      const adminId = Number(inserted.lastInsertRowid);

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, 'ADMIN_CLAIMED', 'ADMIN', ?, 'Initial administrator account claimed.', ?)`
        )
        .run(adminId, name.trim(), String(adminId), now);

      return { conflict: false as const, adminId };
    });

    if (result.conflict) {
      res.status(409).json({ error: 'An administrator account has already been configured. Please sign in.' });
      return;
    }

    if (seedDemo !== false) {
      seedInitialWorkspace(result.adminId, name.trim());
    }

    const token = signSessionToken({
      sub: result.adminId,
      role: 'ADMIN',
      name: name.trim(),
      identifier: email.trim().toLowerCase(),
    });

    res.status(201).json({
      token,
      user: {
        id: result.adminId,
        role: 'ADMIN',
        name: name.trim(),
        identifier: email.trim().toLowerCase(),
      },
    });
  } catch (err) {
    console.error('Setup admin error:', err);
    res.status(500).json({ error: 'Failed to create administrator account.' });
  }
});

app.post('/api/auth/login', (req, res) => {
  try {
    const { role, identifier, password } = req.body as {
      role?: 'ADMIN' | 'SCANNER';
      identifier?: string;
      password?: string;
    };

    if (!identifier || !password) {
      res.status(400).json({ error: 'Credentials are required.' });
      return;
    }

    const now = new Date().toISOString();

    if (role === 'SCANNER') {
      const scanner = db
        .prepare(
          `SELECT s.*, e.name as event_name, g.name as gate_name, g.code as gate_code
           FROM scanner_accounts s
           LEFT JOIN events e ON s.assigned_event_id = e.id
           LEFT JOIN gates g ON s.assigned_gate_id = g.id
           WHERE LOWER(s.username) = LOWER(?)`
        )
        .get(identifier.trim()) as Record<string, unknown> | undefined;

      if (!scanner || !verifyPassword(password, String(scanner.password_hash))) {
        res.status(401).json({ error: 'Invalid scanner username or password.' });
        return;
      }

      if (Number(scanner.is_active) !== 1) {
        res.status(403).json({ error: 'This scanner account has been deactivated by an administrator.' });
        return;
      }

      db.prepare('UPDATE scanner_accounts SET last_active_at = ? WHERE id = ?').run(now, Number(scanner.id));

      const token = signSessionToken({
        sub: Number(scanner.id),
        role: 'SCANNER',
        name: String(scanner.name),
        identifier: String(scanner.username),
        assignedEventId: scanner.assigned_event_id ? Number(scanner.assigned_event_id) : null,
        assignedGateId: scanner.assigned_gate_id ? Number(scanner.assigned_gate_id) : null,
      });

      res.json({
        token,
        user: {
          id: Number(scanner.id),
          role: 'SCANNER',
          name: String(scanner.name),
          identifier: String(scanner.username),
          assignedEventId: scanner.assigned_event_id ? Number(scanner.assigned_event_id) : null,
          assignedEventName: scanner.event_name ? String(scanner.event_name) : null,
          assignedGateId: scanner.assigned_gate_id ? Number(scanner.assigned_gate_id) : null,
          assignedGateName: scanner.gate_name ? String(scanner.gate_name) : null,
        },
      });
      return;
    }

    // Admin login
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode && password === envPasscode) {
      let admin = db.prepare('SELECT * FROM admins WHERE LOWER(email) = LOWER(?)').get(identifier.trim()) as
        | Record<string, unknown>
        | undefined;
      if (!admin) {
        const firstAdmin = db.prepare('SELECT * FROM admins ORDER BY id ASC LIMIT 1').get() as
          | Record<string, unknown>
          | undefined;
        if (firstAdmin) {
          admin = firstAdmin;
        } else {
          const ins = db
            .prepare(
              `INSERT INTO admins (name, email, password_hash, role, is_active, created_at, last_login_at)
               VALUES (?, ?, ?, 'SUPER_ADMIN', 1, ?, ?)`
            )
            .run('Administrator', identifier.trim().toLowerCase(), hashPassword(envPasscode), now, now);
          const newId = Number(ins.lastInsertRowid);
          seedInitialWorkspace(newId, 'Administrator');
          admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(newId) as Record<string, unknown>;
        }
      }
      db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?').run(now, Number(admin.id));
      const token = signSessionToken({
        sub: Number(admin.id),
        role: 'ADMIN',
        name: String(admin.name),
        identifier: String(admin.email),
      });
      res.json({
        token,
        user: {
          id: Number(admin.id),
          role: 'ADMIN',
          name: String(admin.name),
          identifier: String(admin.email),
        },
      });
      return;
    }

    const admin = db.prepare('SELECT * FROM admins WHERE LOWER(email) = LOWER(?)').get(identifier.trim()) as
      | Record<string, unknown>
      | undefined;
    if (!admin || !verifyPassword(password, String(admin.password_hash))) {
      res.status(401).json({ error: 'Invalid administrator email or password.' });
      return;
    }
    if (Number(admin.is_active) !== 1) {
      res.status(403).json({ error: 'Administrator account is disabled.' });
      return;
    }

    db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?').run(now, Number(admin.id));
    const token = signSessionToken({
      sub: Number(admin.id),
      role: 'ADMIN',
      name: String(admin.name),
      identifier: String(admin.email),
    });
    res.json({
      token,
      user: {
        id: Number(admin.id),
        role: 'ADMIN',
        name: String(admin.name),
        identifier: String(admin.email),
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Authentication failed.' });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const s = req.session!;
  if (s.role === 'SCANNER') {
    const scanner = db
      .prepare(
        `SELECT s.id, s.name, s.username, s.is_active, s.assigned_event_id, s.assigned_gate_id,
                e.name as event_name, g.name as gate_name
         FROM scanner_accounts s
         LEFT JOIN events e ON s.assigned_event_id = e.id
         LEFT JOIN gates g ON s.assigned_gate_id = g.id
         WHERE s.id = ?`
      )
      .get(s.sub) as Record<string, unknown> | undefined;
    if (!scanner || Number(scanner.is_active) !== 1) {
      res.status(403).json({ error: 'Scanner session is no longer active.' });
      return;
    }
    res.json({
      user: {
        id: Number(scanner.id),
        role: 'SCANNER',
        name: String(scanner.name),
        identifier: String(scanner.username),
        assignedEventId: scanner.assigned_event_id ? Number(scanner.assigned_event_id) : null,
        assignedEventName: scanner.event_name ? String(scanner.event_name) : null,
        assignedGateId: scanner.assigned_gate_id ? Number(scanner.assigned_gate_id) : null,
        assignedGateName: scanner.gate_name ? String(scanner.gate_name) : null,
      },
    });
    return;
  }

  res.json({
    user: {
      id: s.sub,
      role: s.role,
      name: s.name,
      identifier: s.identifier,
    },
  });
});

// ======================= DASHBOARD =======================

app.get('/api/dashboard', requireAuth, requireAdmin, (_req, res) => {
  try {
    const totalEvents = (db.prepare('SELECT COUNT(*) as cnt FROM events').get() as { cnt: number }).cnt;
    const ticketStats = db
      .prepare(
        `SELECT
          COUNT(*) as totalGenerated,
          SUM(CASE WHEN distribution_status IN ('SOLD','DISTRIBUTED') THEN 1 ELSE 0 END) as totalDistributedOrSold,
          SUM(CASE WHEN status = 'USED' THEN 1 ELSE 0 END) as totalUsed,
          SUM(CASE WHEN status = 'UNUSED' THEN 1 ELSE 0 END) as totalUnused,
          SUM(CASE WHEN status IN ('REVOKED','CANCELLED') THEN 1 ELSE 0 END) as totalCancelled,
          COALESCE(SUM(CASE WHEN distribution_status = 'SOLD' AND status != 'REVOKED' AND status != 'CANCELLED' THEN price ELSE 0 END), 0) as totalRevenue
         FROM tickets`
      )
      .get() as Record<string, number>;

    const logStats = db
      .prepare(
        `SELECT
          SUM(CASE WHEN action = 'CONFIRM_ENTRY' AND outcome = 'VALID' THEN 1 ELSE 0 END) as totalVerified,
          SUM(CASE WHEN outcome IN ('INVALID','REVOKED','EVENT_MISMATCH','EVENT_INACTIVE') THEN 1 ELSE 0 END) as totalInvalidScans,
          SUM(CASE WHEN outcome = 'ALREADY_USED' THEN 1 ELSE 0 END) as totalDuplicateScans
         FROM ticket_verification_logs`
      )
      .get() as Record<string, number | null>;

    // Build 14-day generation & verification series
    const genRows = db
      .prepare(
        `SELECT substr(created_at, 1, 10) as day, COUNT(*) as count
         FROM tickets
         GROUP BY day
         ORDER BY day DESC
         LIMIT 14`
      )
      .all() as { day: string; count: number }[];

    const verifRows = db
      .prepare(
        `SELECT substr(created_at, 1, 10) as day,
                SUM(CASE WHEN action = 'CONFIRM_ENTRY' AND outcome = 'VALID' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN outcome IN ('ALREADY_USED','INVALID','REVOKED') THEN 1 ELSE 0 END) as flagged
         FROM ticket_verification_logs
         GROUP BY day
         ORDER BY day DESC
         LIMIT 14`
      )
      .all() as { day: string; verified: number; flagged: number }[];

    const recentEvents = db
      .prepare(
        `SELECT e.*,
                (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id) as total_tickets,
                (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'USED') as used_tickets
         FROM events e
         ORDER BY e.created_at DESC
         LIMIT 5`
      )
      .all();

    const recentTransactions = db
      .prepare(
        `SELECT tx.*, e.name as event_name, c.name as category_name, t.ticket_number
         FROM ticket_transactions tx
         LEFT JOIN events e ON tx.event_id = e.id
         LEFT JOIN ticket_categories c ON tx.category_id = c.id
         LEFT JOIN tickets t ON tx.ticket_id = t.id
         ORDER BY tx.created_at DESC
         LIMIT 8`
      )
      .all();

    const recentScans = db
      .prepare(
        `SELECT l.*, e.name as event_name
         FROM ticket_verification_logs l
         LEFT JOIN events e ON l.event_id = e.id
         ORDER BY l.created_at DESC
         LIMIT 10`
      )
      .all();

    const fraudAlerts = db
      .prepare(
        `SELECT l.*, e.name as event_name
         FROM ticket_verification_logs l
         LEFT JOIN events e ON l.event_id = e.id
         WHERE l.outcome IN ('ALREADY_USED','INVALID','REVOKED','EVENT_MISMATCH')
         ORDER BY l.created_at DESC
         LIMIT 10`
      )
      .all();

    res.json({
      kpis: {
        totalEvents,
        totalGenerated: Number(ticketStats.totalGenerated || 0),
        totalSoldOrDistributed: Number(ticketStats.totalDistributedOrSold || 0),
        totalVerified: Number(logStats.totalVerified || ticketStats.totalUsed || 0),
        totalUnused: Number(ticketStats.totalUnused || 0),
        totalInvalid: Number(logStats.totalInvalidScans || 0),
        totalUsed: Number(ticketStats.totalUsed || 0),
        totalRevenue: Number(ticketStats.totalRevenue || 0),
        totalDuplicateScans: Number(logStats.totalDuplicateScans || 0),
      },
      charts: {
        generationActivity: genRows.reverse(),
        verificationActivity: verifRows.reverse(),
      },
      recentEvents,
      recentTransactions,
      recentScans,
      fraudAlerts,
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard analytics.' });
  }
});

// ======================= EVENTS, CATEGORIES & GATES =======================

app.get('/api/events', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const s = req.session!;
    let queryStr = `
      SELECT e.*,
        (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id) as total_tickets,
        (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'USED') as used_tickets,
        (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status = 'UNUSED') as unused_tickets,
        (SELECT COUNT(*) FROM tickets t WHERE t.event_id = e.id AND t.status IN ('REVOKED','CANCELLED')) as cancelled_tickets,
        (SELECT COALESCE(SUM(t.price), 0) FROM tickets t WHERE t.event_id = e.id AND t.distribution_status = 'SOLD' AND t.status NOT IN ('REVOKED','CANCELLED')) as revenue
      FROM events e
    `;
    const params: unknown[] = [];
    if (s.role === 'SCANNER' && s.assignedEventId) {
      queryStr += ' WHERE e.id = ?';
      params.push(s.assignedEventId);
    }
    queryStr += ' ORDER BY e.event_date ASC, e.id DESC';

    const events = db.prepare(queryStr).all(...(params as string[]));
    const categories = db.prepare('SELECT * FROM ticket_categories ORDER BY id ASC').all();
    const gates = db.prepare('SELECT * FROM gates ORDER BY id ASC').all();

    res.json({ events, categories, gates });
  } catch (err) {
    console.error('Get events error:', err);
    res.status(500).json({ error: 'Failed to load events.' });
  }
});

app.post('/api/events', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const name = String(body.name || '').trim();
    const venue = String(body.venue || '').trim();
    const eventDate = String(body.event_date || '').trim();
    if (!name || !venue || !eventDate) {
      res.status(400).json({ error: 'Event name, venue, and event date are required.' });
      return;
    }

    const now = new Date().toISOString();
    const status = ['DRAFT', 'PUBLISHED', 'SUSPENDED', 'CLOSED'].includes(String(body.status))
      ? String(body.status)
      : 'PUBLISHED';

    const created = withTransaction((txDb) => {
      const evRes = txDb
        .prepare(
          `INSERT INTO events (
            name, description, venue, event_date, start_time, end_time, banner_url,
            organizer, contact_info, sales_open_date, sales_close_date, status,
            verification_rules, public_sales_enabled, max_tickets_per_order, service_fee_percent,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          name,
          String(body.description || ''),
          venue,
          eventDate,
          String(body.start_time || '09:00'),
          String(body.end_time || '17:00'),
          String(body.banner_url || ''),
          String(body.organizer || req.session!.name),
          String(body.contact_info || ''),
          String(body.sales_open_date || ''),
          String(body.sales_close_date || ''),
          status,
          String(body.verification_rules || 'SINGLE_ENTRY_STRICT'),
          body.public_sales_enabled !== undefined ? (body.public_sales_enabled ? 1 : 0) : 1,
          Math.max(1, Math.min(50, Number(body.max_tickets_per_order || 10))),
          Math.max(0, Math.min(25, Number(body.service_fee_percent || 0))),
          req.session!.sub,
          now,
          now
        );
      const eventId = Number(evRes.lastInsertRowid);

      // Always create a default Gate A so scanners can immediately assign to it
      txDb
        .prepare('INSERT INTO gates (event_id, name, code, location, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
        .run(eventId, 'Main Entrance Gate', 'GATE-01', venue, now);

      // Optional initial categories passed from form
      const initialCats = Array.isArray(body.categories) ? body.categories : [];
      if (initialCats.length > 0) {
        const insCat = txDb.prepare(
          `INSERT INTO ticket_categories (event_id, name, price, quota, design_style, access_permissions, distribution_mode, allow_public_sales, max_per_order, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const c of initialCats) {
          const cat = c as Record<string, unknown>;
          if (cat.name && String(cat.name).trim()) {
            const catName = String(cat.name).trim();
            const isComp = catName.toLowerCase() === 'complimentary' || String(cat.distribution_mode || '') === 'INVITE_ONLY';
            insCat.run(
              eventId,
              catName,
              Math.max(0, Number(cat.price || 0)),
              Math.max(1, Number(cat.quota || 500)),
              String(cat.design_style || 'ORANGE_EXECUTIVE'),
              String(cat.access_permissions || 'General Admission'),
              String(cat.distribution_mode || 'PAID'),
              cat.allow_public_sales !== undefined ? (cat.allow_public_sales ? 1 : 0) : isComp ? 0 : 1,
              Math.max(1, Math.min(50, Number(cat.max_per_order || 10))),
              now
            );
          }
        }
      } else {
        txDb
          .prepare(
            `INSERT INTO ticket_categories (event_id, name, price, quota, design_style, access_permissions, distribution_mode, allow_public_sales, max_per_order, created_at)
             VALUES (?, 'Regular', 0, 500, 'ORANGE_EXECUTIVE', 'Standard Entry Access', 'PAID', 1, 10, ?)`
          )
          .run(eventId, now);
      }

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, 'CREATE_EVENT', 'EVENT', ?, ?, ?)`
        )
        .run(req.session!.sub, req.session!.name, String(eventId), `Created event "${name}"`, now);

      return txDb.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
    });

    broadcastLive('events:updated', { event: created });
    res.status(201).json({ event: created });
  } catch (err) {
    console.error('Create event error:', err);
    res.status(500).json({ error: 'Failed to create event.' });
  }
});

app.patch('/api/events/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const eventId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const now = new Date().toISOString();
    const nextStatus =
      body.status && ['DRAFT', 'PUBLISHED', 'SUSPENDED', 'CLOSED'].includes(String(body.status))
        ? String(body.status)
        : String(existing.status);

    db.prepare(
      `UPDATE events SET
        name = ?, description = ?, venue = ?, event_date = ?, start_time = ?, end_time = ?,
        banner_url = ?, organizer = ?, contact_info = ?, sales_open_date = ?, sales_close_date = ?,
        status = ?, verification_rules = ?, public_sales_enabled = ?, max_tickets_per_order = ?,
        service_fee_percent = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      body.name !== undefined ? String(body.name).trim() : String(existing.name),
      body.description !== undefined ? String(body.description) : String(existing.description),
      body.venue !== undefined ? String(body.venue).trim() : String(existing.venue),
      body.event_date !== undefined ? String(body.event_date) : String(existing.event_date),
      body.start_time !== undefined ? String(body.start_time) : String(existing.start_time),
      body.end_time !== undefined ? String(body.end_time) : String(existing.end_time),
      body.banner_url !== undefined ? String(body.banner_url) : String(existing.banner_url),
      body.organizer !== undefined ? String(body.organizer) : String(existing.organizer),
      body.contact_info !== undefined ? String(body.contact_info) : String(existing.contact_info),
      body.sales_open_date !== undefined ? String(body.sales_open_date) : String(existing.sales_open_date),
      body.sales_close_date !== undefined ? String(body.sales_close_date) : String(existing.sales_close_date),
      nextStatus,
      body.verification_rules !== undefined ? String(body.verification_rules) : String(existing.verification_rules),
      body.public_sales_enabled !== undefined
        ? body.public_sales_enabled
          ? 1
          : 0
        : Number(existing.public_sales_enabled ?? 1),
      body.max_tickets_per_order !== undefined
        ? Math.max(1, Math.min(50, Number(body.max_tickets_per_order)))
        : Number(existing.max_tickets_per_order ?? 10),
      body.service_fee_percent !== undefined
        ? Math.max(0, Math.min(25, Number(body.service_fee_percent)))
        : Number(existing.service_fee_percent ?? 0),
      now,
      eventId
    );

    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('ADMIN', ?, ?, 'UPDATE_EVENT', 'EVENT', ?, ?, ?)`
    ).run(req.session!.sub, req.session!.name, String(eventId), `Updated event (status: ${nextStatus})`, now);

    const updated = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
    broadcastLive('events:updated', { event: updated });
    res.json({ event: updated });
  } catch (err) {
    console.error('Update event error:', err);
    res.status(500).json({ error: 'Failed to update event.' });
  }
});

app.delete('/api/events/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const eventId = Number(req.params.id);
    const existing = db.prepare('SELECT name FROM events WHERE id = ?').get(eventId) as { name: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Event not found.' });
      return;
    }

    const now = new Date().toISOString();
    withTransaction((txDb) => {
      txDb.prepare('DELETE FROM events WHERE id = ?').run(eventId);
      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, 'DELETE_EVENT', 'EVENT', ?, ?, ?)`
        )
        .run(req.session!.sub, req.session!.name, String(eventId), `Deleted event "${existing.name}"`, now);
    });

    broadcastLive('events:updated', { deletedEventId: eventId });
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete event error:', err);
    res.status(500).json({ error: 'Failed to delete event.' });
  }
});

app.post('/api/events/:id/categories', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const eventId = Number(req.params.id);
    const {
      name,
      price,
      quota,
      design_style,
      access_permissions,
      distribution_mode,
      allow_public_sales,
      max_per_order,
    } = req.body as Record<string, unknown>;
    if (!name || !String(name).trim()) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }

    const catName = String(name).trim();
    const isComp = catName.toLowerCase() === 'complimentary' || String(distribution_mode || '') === 'INVITE_ONLY';
    const allowPublic =
      allow_public_sales !== undefined ? (allow_public_sales ? 1 : 0) : isComp ? 0 : 1;

    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO ticket_categories (event_id, name, price, quota, design_style, access_permissions, distribution_mode, allow_public_sales, max_per_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        eventId,
        catName,
        Math.max(0, Number(price || 0)),
        Math.max(1, Number(quota || 500)),
        String(design_style || 'ORANGE_EXECUTIVE'),
        String(access_permissions || 'General Admission'),
        String(distribution_mode || 'PAID'),
        allowPublic,
        Math.max(1, Math.min(50, Number(max_per_order || 10))),
        now
      );

    const category = db.prepare('SELECT * FROM ticket_categories WHERE id = ?').get(Number(ins.lastInsertRowid));
    res.status(201).json({ category });
  } catch (err) {
    console.error('Create category error:', err);
    res.status(400).json({ error: 'Category could not be created (check duplicate category name).' });
  }
});

app.patch('/api/categories/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const catId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM ticket_categories WHERE id = ?').get(catId) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    db.prepare(
      `UPDATE ticket_categories SET name = ?, price = ?, quota = ?, design_style = ?, access_permissions = ?, distribution_mode = ?, allow_public_sales = ?, max_per_order = ?
       WHERE id = ?`
    ).run(
      body.name !== undefined ? String(body.name).trim() : String(existing.name),
      body.price !== undefined ? Math.max(0, Number(body.price)) : Number(existing.price),
      body.quota !== undefined ? Math.max(1, Number(body.quota)) : Number(existing.quota),
      body.design_style !== undefined ? String(body.design_style) : String(existing.design_style),
      body.access_permissions !== undefined ? String(body.access_permissions) : String(existing.access_permissions),
      body.distribution_mode !== undefined ? String(body.distribution_mode) : String(existing.distribution_mode),
      body.allow_public_sales !== undefined
        ? body.allow_public_sales
          ? 1
          : 0
        : Number(existing.allow_public_sales ?? 1),
      body.max_per_order !== undefined
        ? Math.max(1, Math.min(50, Number(body.max_per_order)))
        : Number(existing.max_per_order ?? 10),
      catId
    );
    const updated = db.prepare('SELECT * FROM ticket_categories WHERE id = ?').get(catId);
    res.json({ category: updated });
  } catch (err) {
    console.error('Update category error:', err);
    res.status(500).json({ error: 'Failed to update category.' });
  }
});

app.delete('/api/categories/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const catId = Number(req.params.id);
    const ticketCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM tickets WHERE category_id = ?').get(catId) as { cnt: number }
    ).cnt;
    if (ticketCount > 0) {
      res.status(400).json({ error: 'Cannot delete a category that already has generated tickets.' });
      return;
    }
    db.prepare('DELETE FROM ticket_categories WHERE id = ?').run(catId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete category error:', err);
    res.status(500).json({ error: 'Failed to delete category.' });
  }
});

app.post('/api/events/:id/gates', requireAuth, requireAdmin, (req, res) => {
  try {
    const eventId = Number(req.params.id);
    const { name, code, location } = req.body as Record<string, unknown>;
    if (!name || !code) {
      res.status(400).json({ error: 'Gate name and code are required.' });
      return;
    }
    const now = new Date().toISOString();
    const ins = db
      .prepare('INSERT INTO gates (event_id, name, code, location, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run(eventId, String(name).trim(), String(code).trim().toUpperCase(), String(location || ''), now);
    const gate = db.prepare('SELECT * FROM gates WHERE id = ?').get(Number(ins.lastInsertRowid));
    res.status(201).json({ gate });
  } catch (err) {
    console.error('Create gate error:', err);
    res.status(400).json({ error: 'Gate could not be created (check duplicate gate code).' });
  }
});

// ======================= AUTOMATIC TICKET GENERATION =======================

app.get('/api/batches', requireAuth, requireAdmin, (_req, res) => {
  try {
    const batches = db
      .prepare(
        `SELECT b.*, e.name as event_name, c.name as category_name
         FROM ticket_batches b
         LEFT JOIN events e ON b.event_id = e.id
         LEFT JOIN ticket_categories c ON b.category_id = c.id
         ORDER BY b.created_at DESC
         LIMIT 50`
      )
      .all();
    res.json({ batches });
  } catch (err) {
    console.error('Get batches error:', err);
    res.status(500).json({ error: 'Failed to fetch batches.' });
  }
});

app.post('/api/tickets/generate', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const {
      eventId,
      categoryId,
      quantity,
      unitPrice,
      holderName,
      holderEmail,
      distributionStatus,
      idempotencyKey,
    } = req.body as {
      eventId?: number;
      categoryId?: number;
      quantity?: number;
      unitPrice?: number;
      holderName?: string;
      holderEmail?: string;
      distributionStatus?: 'GENERATED' | 'DISTRIBUTED' | 'SOLD';
      idempotencyKey?: string;
    };

    const qty = Math.floor(Number(quantity));
    if (!eventId || !categoryId || !Number.isFinite(qty) || qty < 1 || qty > 10000) {
      res.status(400).json({ error: 'Specify a valid event, category, and quantity between 1 and 10,000.' });
      return;
    }

    const cleanIdempotencyKey = idempotencyKey && String(idempotencyKey).trim() ? String(idempotencyKey).trim() : null;
    if (cleanIdempotencyKey) {
      const existingBatch = db
        .prepare('SELECT * FROM ticket_batches WHERE idempotency_key = ?')
        .get(cleanIdempotencyKey) as Record<string, unknown> | undefined;
      if (existingBatch) {
        res.status(409).json({
          error: 'Duplicate generation prevented. This exact batch request was already processed.',
          batch: existingBatch,
        });
        return;
      }
    }

    const eventRow = db.prepare('SELECT * FROM events WHERE id = ?').get(Number(eventId)) as
      | Record<string, unknown>
      | undefined;
    const categoryRow = db
      .prepare('SELECT * FROM ticket_categories WHERE id = ? AND event_id = ?')
      .get(Number(categoryId), Number(eventId)) as Record<string, unknown> | undefined;

    if (!eventRow || !categoryRow) {
      res.status(404).json({ error: 'Selected event or ticket category was not found.' });
      return;
    }

    const price = unitPrice !== undefined ? Math.max(0, Number(unitPrice)) : Number(categoryRow.price || 0);
    const distStatus =
      distributionStatus && ['GENERATED', 'DISTRIBUTED', 'SOLD'].includes(distributionStatus)
        ? distributionStatus
        : holderName?.trim()
          ? 'SOLD'
          : 'GENERATED';
    const settings = getSettingsRow();
    const prefix = String(settings.ticket_prefix || 'OP');
    const format = String(settings.ticket_number_format || '{PREFIX}-{YEAR}-{SEQ6}');
    const currency = String(settings.currency || 'NGN');
    const year = new Date().getFullYear();

    const result = withTransaction((txDb) => {
      const now = new Date().toISOString();
      const batchCode = `BATCH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const batchInsert = txDb
        .prepare(
          `INSERT INTO ticket_batches (
            batch_code, event_id, category_id, requested_qty, generated_qty, unit_price,
            idempotency_key, status, created_by, created_at
          ) VALUES (?, ?, ?, ?, 0, ?, ?, 'IN_PROGRESS', ?, ?)`
        )
        .run(batchCode, Number(eventId), Number(categoryId), qty, price, cleanIdempotencyKey, req.session!.sub, now);

      const batchId = Number(batchInsert.lastInsertRowid);

      // Determine starting sequence safely inside transaction
      const maxIdRow = txDb.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM tickets').get() as { maxId: number };
      let seq = Number(maxIdRow.maxId) + 1;

      const insertTicket = txDb.prepare(
        `INSERT INTO tickets (
          ticket_number, serial_number, qr_token, qr_token_hash, event_id, category_id, batch_id,
          holder_name, holder_email, price, status, distribution_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNUSED', ?, ?, ?)`
      );

      const insertTx = txDb.prepare(
        `INSERT INTO ticket_transactions (
          transaction_ref, ticket_id, event_id, category_id, holder_name, holder_email,
          amount, currency, tx_type, payment_status, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?)`
      );

      const cleanHolderName = qty === 1 && holderName ? holderName.trim() : '';
      const cleanHolderEmail = qty === 1 && holderEmail ? holderEmail.trim() : '';
      const sampleTickets: Record<string, unknown>[] = [];

      for (let i = 0; i < qty; i++) {
        const currentSeq = seq + i;
        const { token, tokenHash } = generateSecureQrToken();
        const ticketNumber = formatTicketNumber(prefix, format, year, currentSeq);
        const serialNumber = `SN-${eventId}-${categoryId}-${String(currentSeq).padStart(6, '0')}`;

        const tRes = insertTicket.run(
          ticketNumber,
          serialNumber,
          token,
          tokenHash,
          Number(eventId),
          Number(categoryId),
          batchId,
          cleanHolderName,
          cleanHolderEmail,
          price,
          distStatus,
          now,
          now
        );
        const ticketId = Number(tRes.lastInsertRowid);

        insertTx.run(
          `TX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          ticketId,
          Number(eventId),
          Number(categoryId),
          cleanHolderName || (distStatus === 'SOLD' ? 'Point of Sale' : 'Batch Inventory'),
          cleanHolderEmail,
          distStatus === 'SOLD' ? price : 0,
          currency,
          distStatus === 'SOLD' ? 'SALE' : 'ISSUANCE',
          req.session!.name,
          now
        );

        if (i < 12) {
          sampleTickets.push({
            id: ticketId,
            ticket_number: ticketNumber,
            serial_number: serialNumber,
            qr_token: token,
            event_id: Number(eventId),
            event_name: eventRow.name,
            event_date: eventRow.event_date,
            venue: eventRow.venue,
            category_name: categoryRow.name,
            holder_name: cleanHolderName,
            price,
            status: 'UNUSED',
            distribution_status: distStatus,
            created_at: now,
          });
        }
      }

      txDb
        .prepare(`UPDATE ticket_batches SET generated_qty = ?, status = 'COMPLETED' WHERE id = ?`)
        .run(qty, batchId);

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, 'GENERATE_TICKETS', 'BATCH', ?, ?, ?)`
        )
        .run(
          req.session!.sub,
          req.session!.name,
          String(batchId),
          `Generated exactly ${qty} ${String(categoryRow.name)} tickets for "${String(eventRow.name)}" (${batchCode})`,
          now
        );

      const batch = txDb
        .prepare(
          `SELECT b.*, e.name as event_name, c.name as category_name
           FROM ticket_batches b
           LEFT JOIN events e ON b.event_id = e.id
           LEFT JOIN ticket_categories c ON b.category_id = c.id
           WHERE b.id = ?`
        )
        .get(batchId);

      return { batch, sampleTickets };
    });

    broadcastLive('tickets:generated', {
      eventId: Number(eventId),
      quantity: qty,
      batch: result.batch,
    });

    res.status(201).json({
      batch: result.batch,
      generatedCount: qty,
      sampleTickets: result.sampleTickets,
    });
  } catch (err) {
    console.error('Generate tickets error:', err);
    res.status(500).json({ error: 'Ticket batch generation failed safely; no partial tickets were saved.' });
  }
});

// ======================= TICKET MANAGEMENT =======================

function buildTicketsFilter(query: Record<string, unknown>) {
  const clauses: string[] = ['1=1'];
  const params: (string | number)[] = [];

  if (query.eventId && query.eventId !== 'ALL') {
    clauses.push('t.event_id = ?');
    params.push(Number(query.eventId));
  }
  if (query.categoryId && query.categoryId !== 'ALL') {
    clauses.push('t.category_id = ?');
    params.push(Number(query.categoryId));
  }
  if (query.batchId && query.batchId !== 'ALL') {
    clauses.push('t.batch_id = ?');
    params.push(Number(query.batchId));
  }
  if (query.status && query.status !== 'ALL') {
    if (query.status === 'INVALID') {
      clauses.push("t.status IN ('REVOKED','CANCELLED')");
    } else {
      clauses.push('t.status = ?');
      params.push(String(query.status));
    }
  }
  if (query.dateFrom) {
    clauses.push('substr(t.created_at, 1, 10) >= ?');
    params.push(String(query.dateFrom));
  }
  if (query.dateTo) {
    clauses.push('substr(t.created_at, 1, 10) <= ?');
    params.push(String(query.dateTo));
  }
  if (query.search && String(query.search).trim()) {
    const term = `%${String(query.search).trim()}%`;
    clauses.push('(t.ticket_number LIKE ? OR t.serial_number LIKE ? OR t.holder_name LIKE ? OR t.holder_email LIKE ?)');
    params.push(term, term, term, term);
  }

  return { whereSql: clauses.join(' AND '), params };
}

app.get('/api/tickets', requireAuth, requireAdmin, (req, res) => {
  try {
    const { whereSql, params } = buildTicketsFilter(req.query as Record<string, unknown>);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 50)));
    const offset = Math.max(0, Number(req.query.offset || 0));

    const totalRow = db
      .prepare(`SELECT COUNT(*) as total FROM tickets t WHERE ${whereSql}`)
      .get(...params) as { total: number };

    const rows = db
      .prepare(
        `SELECT t.*,
                e.name as event_name, e.event_date, e.start_time, e.end_time, e.venue, e.banner_url as event_banner, e.organizer,
                c.name as category_name, c.access_permissions, c.design_style
         FROM tickets t
         JOIN events e ON t.event_id = e.id
         JOIN ticket_categories c ON t.category_id = c.id
         WHERE ${whereSql}
         ORDER BY t.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    res.json({ tickets: rows, total: Number(totalRow.total) });
  } catch (err) {
    console.error('List tickets error:', err);
    res.status(500).json({ error: 'Failed to load tickets.' });
  }
});

app.get('/api/tickets/export', requireAuth, requireAdmin, (req, res) => {
  try {
    const { whereSql, params } = buildTicketsFilter(req.query as Record<string, unknown>);
    const limit = Math.min(5000, Math.max(1, Number(req.query.limit || 1000)));
    const rows = db
      .prepare(
        `SELECT t.*,
                e.name as event_name, e.event_date, e.start_time, e.end_time, e.venue, e.banner_url as event_banner, e.organizer,
                c.name as category_name, c.access_permissions, c.design_style
         FROM tickets t
         JOIN events e ON t.event_id = e.id
         JOIN ticket_categories c ON t.category_id = c.id
         WHERE ${whereSql}
         ORDER BY t.id DESC
         LIMIT ?`
      )
      .all(...params, limit);
    res.json({ tickets: rows });
  } catch (err) {
    console.error('Export tickets error:', err);
    res.status(500).json({ error: 'Failed to export tickets.' });
  }
});

app.get('/api/tickets/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const ticketId = Number(req.params.id);
    const ticket = db
      .prepare(
        `SELECT t.*,
                e.name as event_name, e.event_date, e.start_time, e.end_time, e.venue, e.banner_url as event_banner, e.organizer,
                c.name as category_name, c.access_permissions, c.design_style
         FROM tickets t
         JOIN events e ON t.event_id = e.id
         JOIN ticket_categories c ON t.category_id = c.id
         WHERE t.id = ?`
      )
      .get(ticketId);
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const logs = db
      .prepare('SELECT * FROM ticket_verification_logs WHERE ticket_id = ? ORDER BY created_at DESC')
      .all(ticketId);
    res.json({ ticket, logs });
  } catch (err) {
    console.error('Get ticket error:', err);
    res.status(500).json({ error: 'Failed to load ticket.' });
  }
});

app.patch('/api/tickets/:id/assign', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const ticketId = Number(req.params.id);
    const { holderName, holderEmail, holderPhone, organization, distributionStatus, isTransfer } = req.body as {
      holderName?: string;
      holderEmail?: string;
      holderPhone?: string;
      organization?: string;
      distributionStatus?: 'GENERATED' | 'DISTRIBUTED' | 'SOLD';
      isTransfer?: boolean;
    };

    const existing = db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    if (existing.status === 'REVOKED' || existing.status === 'CANCELLED') {
      res.status(400).json({ error: 'Cannot assign or transfer a revoked or cancelled ticket.' });
      return;
    }

    const updated = withTransaction((txDb) => {
      const now = new Date().toISOString();
      const name = (holderName || '').trim();
      const email = (holderEmail || '').trim();
      let holderId: number | null = existing.holder_id ? Number(existing.holder_id) : null;

      if (name) {
        const hRes = txDb
          .prepare(
            `INSERT INTO ticket_holders (full_name, email, phone, organization, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, '', ?, ?)`
          )
          .run(name, email, (holderPhone || '').trim(), (organization || '').trim(), now, now);
        holderId = Number(hRes.lastInsertRowid);
      }

      const nextDist =
        distributionStatus && ['GENERATED', 'DISTRIBUTED', 'SOLD'].includes(distributionStatus)
          ? distributionStatus
          : name
            ? 'SOLD'
            : String(existing.distribution_status);

      txDb
        .prepare(
          `UPDATE tickets SET holder_id = ?, holder_name = ?, holder_email = ?, distribution_status = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(holderId, name, email, nextDist, now, ticketId);

      const settings = getSettingsRow();
      txDb
        .prepare(
          `INSERT INTO ticket_transactions (
            transaction_ref, ticket_id, event_id, category_id, holder_name, holder_email,
            amount, currency, tx_type, payment_status, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?)`
        )
        .run(
          `TX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          ticketId,
          Number(existing.event_id),
          Number(existing.category_id),
          name || 'Unassigned',
          email,
          nextDist === 'SOLD' ? Number(existing.price || 0) : 0,
          String(settings.currency || 'NGN'),
          isTransfer ? 'TRANSFER' : 'SALE',
          req.session!.name,
          now
        );

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, ?, 'TICKET', ?, ?, ?)`
        )
        .run(
          req.session!.sub,
          req.session!.name,
          isTransfer ? 'TRANSFER_TICKET' : 'ASSIGN_HOLDER',
          String(ticketId),
          `${isTransfer ? 'Transferred' : 'Assigned'} ${String(existing.ticket_number)} to ${name || 'Unassigned'}`,
          now
        );

      return txDb
        .prepare(
          `SELECT t.*, e.name as event_name, e.event_date, e.venue, c.name as category_name
           FROM tickets t
           JOIN events e ON t.event_id = e.id
           JOIN ticket_categories c ON t.category_id = c.id
           WHERE t.id = ?`
        )
        .get(ticketId);
    });

    res.json({ ticket: updated });
  } catch (err) {
    console.error('Assign ticket error:', err);
    res.status(500).json({ error: 'Failed to update ticket holder.' });
  }
});

app.post('/api/tickets/:id/revoke', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const ticketId = Number(req.params.id);
    const { reason } = req.body as { reason?: string };
    const existing = db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }

    const now = new Date().toISOString();
    withTransaction((txDb) => {
      txDb.prepare(`UPDATE tickets SET status = 'REVOKED', updated_at = ? WHERE id = ?`).run(now, ticketId);
      const settings = getSettingsRow();
      txDb
        .prepare(
          `INSERT INTO ticket_transactions (
            transaction_ref, ticket_id, event_id, category_id, holder_name, holder_email,
            amount, currency, tx_type, payment_status, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'REVOCATION', 'COMPLETED', ?, ?)`
        )
        .run(
          `TX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          ticketId,
          Number(existing.event_id),
          Number(existing.category_id),
          String(existing.holder_name || ''),
          String(existing.holder_email || ''),
          String(settings.currency || 'NGN'),
          req.session!.name,
          now
        );

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, 'REVOKE_TICKET', 'TICKET', ?, ?, ?)`
        )
        .run(
          req.session!.sub,
          req.session!.name,
          String(ticketId),
          `Revoked ${String(existing.ticket_number)}${reason ? `: ${reason}` : ''}`,
          now
        );
    });

    broadcastLive('ticket:revoked', { ticketId, ticketNumber: existing.ticket_number });
    res.json({ ok: true });
  } catch (err) {
    console.error('Revoke ticket error:', err);
    res.status(500).json({ error: 'Failed to revoke ticket.' });
  }
});

app.post('/api/tickets/:id/reissue', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const ticketId = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticketId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    if (existing.status === 'USED') {
      res.status(400).json({ error: 'Used tickets cannot be reissued.' });
      return;
    }

    const settings = getSettingsRow();
    const prefix = String(settings.ticket_prefix || 'OP');
    const format = String(settings.ticket_number_format || '{PREFIX}-{YEAR}-{SEQ6}');
    const year = new Date().getFullYear();

    const newTicket = withTransaction((txDb) => {
      const now = new Date().toISOString();
      // Permanently invalidate old ticket
      txDb.prepare(`UPDATE tickets SET status = 'REVOKED', updated_at = ? WHERE id = ?`).run(now, ticketId);

      const maxIdRow = txDb.prepare('SELECT COALESCE(MAX(id), 0) as maxId FROM tickets').get() as { maxId: number };
      const nextSeq = Number(maxIdRow.maxId) + 1;
      const { token, tokenHash } = generateSecureQrToken();
      const ticketNumber = formatTicketNumber(prefix, format, year, nextSeq);
      const serialNumber = `SN-${existing.event_id}-${existing.category_id}-${String(nextSeq).padStart(6, '0')}`;

      const ins = txDb
        .prepare(
          `INSERT INTO tickets (
            ticket_number, serial_number, qr_token, qr_token_hash, event_id, category_id, batch_id,
            holder_id, holder_name, holder_email, price, status, distribution_status,
            reissued_from_ticket_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNUSED', ?, ?, ?, ?)`
        )
        .run(
          ticketNumber,
          serialNumber,
          token,
          tokenHash,
          Number(existing.event_id),
          Number(existing.category_id),
          existing.batch_id ? Number(existing.batch_id) : null,
          existing.holder_id ? Number(existing.holder_id) : null,
          String(existing.holder_name || ''),
          String(existing.holder_email || ''),
          Number(existing.price || 0),
          String(existing.distribution_status || 'DISTRIBUTED'),
          ticketId,
          now,
          now
        );
      const newId = Number(ins.lastInsertRowid);

      txDb
        .prepare(
          `INSERT INTO ticket_transactions (
            transaction_ref, ticket_id, event_id, category_id, holder_name, holder_email,
            amount, currency, tx_type, payment_status, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'REISSUE', 'COMPLETED', ?, ?)`
        )
        .run(
          `TX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          newId,
          Number(existing.event_id),
          Number(existing.category_id),
          String(existing.holder_name || ''),
          String(existing.holder_email || ''),
          String(settings.currency || 'NGN'),
          req.session!.name,
          now
        );

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, 'REISSUE_TICKET', 'TICKET', ?, ?, ?)`
        )
        .run(
          req.session!.sub,
          req.session!.name,
          String(newId),
          `Reissued ${String(existing.ticket_number)} as ${ticketNumber} (old token permanently invalidated)`,
          now
        );

      return txDb
        .prepare(
          `SELECT t.*, e.name as event_name, e.event_date, e.start_time, e.end_time, e.venue, c.name as category_name, c.access_permissions
           FROM tickets t
           JOIN events e ON t.event_id = e.id
           JOIN ticket_categories c ON t.category_id = c.id
           WHERE t.id = ?`
        )
        .get(newId);
    });

    res.status(201).json({ ticket: newTicket });
  } catch (err) {
    console.error('Reissue ticket error:', err);
    res.status(500).json({ error: 'Failed to reissue ticket.' });
  }
});

// ======================= REAL-TIME QR SCAN & VERIFICATION =======================

app.post('/api/scanner/scan', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const s = req.session!;
    const { qrInput, gateId } = req.body as { qrInput?: string; gateId?: number };
    const cleanInput = extractQrTokenOrTicketId(String(qrInput || ''));
    if (!cleanInput) {
      res.status(400).json({ error: 'Empty QR code or ticket identifier.' });
      return;
    }

    const now = new Date().toISOString();
    const scannerId = s.role === 'SCANNER' ? s.sub : null;
    const scannerName = s.name;
    let resolvedGateId = gateId ? Number(gateId) : s.assignedGateId || null;
    let resolvedGateName = 'Main Verification Desk';

    if (s.role === 'SCANNER') {
      const activeScanner = db.prepare('SELECT is_active, assigned_gate_id FROM scanner_accounts WHERE id = ?').get(s.sub) as
        | { is_active: number; assigned_gate_id: number | null }
        | undefined;
      if (!activeScanner || activeScanner.is_active !== 1) {
        res.status(403).json({ error: 'Scanner account is deactivated.' });
        return;
      }
      db.prepare('UPDATE scanner_accounts SET last_active_at = ? WHERE id = ?').run(now, s.sub);
      if (!resolvedGateId && activeScanner.assigned_gate_id) {
        resolvedGateId = activeScanner.assigned_gate_id;
      }
    }

    if (resolvedGateId) {
      const gateRow = db.prepare('SELECT name FROM gates WHERE id = ?').get(resolvedGateId) as { name: string } | undefined;
      if (gateRow) resolvedGateName = gateRow.name;
    }

    // Lookup ticket strictly in database by SHA-256 hash of qr_token OR exact ticket_number
    const tokenHash = hashQrToken(cleanInput);
    const ticket = db
      .prepare(
        `SELECT t.*, e.name as event_name, e.event_date, e.start_time, e.end_time, e.venue, e.status as event_status,
                c.name as category_name, c.access_permissions
         FROM tickets t
         JOIN events e ON t.event_id = e.id
         JOIN ticket_categories c ON t.category_id = c.id
         WHERE t.qr_token_hash = ? OR UPPER(t.ticket_number) = UPPER(?)`
      )
      .get(tokenHash, cleanInput) as Record<string, unknown> | undefined;

    const tokenPrefix = cleanInput.slice(0, 12);
    const ipAddress = req.ip || '';

    // Case C: Not found -> INVALID
    if (!ticket) {
      const logRes = db
        .prepare(
          `INSERT INTO ticket_verification_logs (
            ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
            scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
          ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, 'SCAN_CHECK', 'INVALID', 'Ticket token or ID not found in database.', ?, ?)`
        )
        .run(
          cleanInput.slice(0, 48),
          tokenPrefix,
          s.assignedEventId || null,
          scannerId,
          scannerName,
          resolvedGateId,
          resolvedGateName,
          ipAddress,
          now
        );

      const alertPayload = {
        id: Number(logRes.lastInsertRowid),
        outcome: 'INVALID',
        ticketNumber: cleanInput.slice(0, 48),
        scannerName,
        gateName: resolvedGateName,
        reason: 'Ticket not found or verification failed.',
        createdAt: now,
      };
      broadcastLive('verification:alert', alertPayload);

      res.json({
        outcome: 'INVALID',
        reason: 'Ticket not found or verification failed.',
        scanTime: now,
        scannerName,
        gateName: resolvedGateName,
      });
      return;
    }

    // Check scanner event assignment restriction
    if (s.role === 'SCANNER' && s.assignedEventId && Number(ticket.event_id) !== Number(s.assignedEventId)) {
      db.prepare(
        `INSERT INTO ticket_verification_logs (
          ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
          scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SCAN_CHECK', 'EVENT_MISMATCH', 'Ticket belongs to a different event.', ?, ?)`
      ).run(
        Number(ticket.id),
        String(ticket.ticket_number),
        tokenPrefix,
        Number(ticket.event_id),
        scannerId,
        scannerName,
        resolvedGateId,
        resolvedGateName,
        ipAddress,
        now
      );

      broadcastLive('verification:alert', {
        outcome: 'EVENT_MISMATCH',
        ticketNumber: ticket.ticket_number,
        eventName: ticket.event_name,
        scannerName,
        gateName: resolvedGateName,
        createdAt: now,
      });

      res.json({
        outcome: 'INVALID',
        reason: `This ticket is for "${String(ticket.event_name)}", not your assigned event.`,
        scanTime: now,
        scannerName,
        gateName: resolvedGateName,
      });
      return;
    }

    // Check ticket revocation / cancellation
    if (ticket.status === 'REVOKED' || ticket.status === 'CANCELLED') {
      db.prepare(
        `INSERT INTO ticket_verification_logs (
          ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
          scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SCAN_CHECK', 'REVOKED', ?, ?, ?)`
      ).run(
        Number(ticket.id),
        String(ticket.ticket_number),
        tokenPrefix,
        Number(ticket.event_id),
        scannerId,
        scannerName,
        resolvedGateId,
        resolvedGateName,
        `Ticket status is ${String(ticket.status)}`,
        ipAddress,
        now
      );

      broadcastLive('verification:alert', {
        outcome: 'REVOKED',
        ticketNumber: ticket.ticket_number,
        eventName: ticket.event_name,
        scannerName,
        gateName: resolvedGateName,
        createdAt: now,
      });

      res.json({
        outcome: 'INVALID',
        reason: `Ticket has been ${String(ticket.status).toLowerCase()} and is permanently invalid.`,
        scanTime: now,
        scannerName,
        gateName: resolvedGateName,
      });
      return;
    }

    // Check event status
    if (ticket.event_status !== 'PUBLISHED') {
      db.prepare(
        `INSERT INTO ticket_verification_logs (
          ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
          scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SCAN_CHECK', 'EVENT_INACTIVE', ?, ?, ?)`
      ).run(
        Number(ticket.id),
        String(ticket.ticket_number),
        tokenPrefix,
        Number(ticket.event_id),
        scannerId,
        scannerName,
        resolvedGateId,
        resolvedGateName,
        `Event status is ${String(ticket.event_status)}`,
        ipAddress,
        now
      );

      res.json({
        outcome: 'INVALID',
        reason: `Event "${String(ticket.event_name)}" is currently ${String(ticket.event_status).toLowerCase()}.`,
        scanTime: now,
        scannerName,
        gateName: resolvedGateName,
      });
      return;
    }

    // Case B: ALREADY USED
    if (ticket.status === 'USED') {
      db.prepare(
        `INSERT INTO ticket_verification_logs (
          ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
          scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SCAN_CHECK', 'ALREADY_USED', 'Duplicate entry attempt on already used ticket.', ?, ?)`
      ).run(
        Number(ticket.id),
        String(ticket.ticket_number),
        tokenPrefix,
        Number(ticket.event_id),
        scannerId,
        scannerName,
        resolvedGateId,
        resolvedGateName,
        ipAddress,
        now
      );

      broadcastLive('verification:duplicate', {
        outcome: 'ALREADY_USED',
        ticketNumber: ticket.ticket_number,
        eventId: ticket.event_id,
        eventName: ticket.event_name,
        scannerName,
        gateName: resolvedGateName,
        originalVerifiedAt: ticket.verified_at,
        originalGate: ticket.verified_gate_name,
        createdAt: now,
      });

      res.json({
        outcome: 'ALREADY_USED',
        reason: 'This ticket has already been admitted and cannot be used again.',
        scanTime: now,
        scannerName,
        gateName: resolvedGateName,
        ticket: {
          id: ticket.id,
          ticketNumber: ticket.ticket_number,
          eventName: ticket.event_name,
          categoryName: ticket.category_name,
          holderName: ticket.holder_name || 'General Bearer',
          eventDate: ticket.event_date,
          status: ticket.status,
          verifiedAt: ticket.verified_at,
          verifiedByName: ticket.verified_by_name,
          verifiedGateName: ticket.verified_gate_name,
        },
      });
      return;
    }

    // Case A: VALID AND UNUSED (Do NOT mark as USED until explicit CONFIRM ENTRY!)
    db.prepare(
      `INSERT INTO ticket_verification_logs (
        ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
        scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SCAN_CHECK', 'VALID', 'Authentic unused ticket awaiting entry confirmation.', ?, ?)`
    ).run(
      Number(ticket.id),
      String(ticket.ticket_number),
      tokenPrefix,
      Number(ticket.event_id),
      scannerId,
      scannerName,
      resolvedGateId,
      resolvedGateName,
      ipAddress,
      now
    );

    res.json({
      outcome: 'VALID',
      scanTime: now,
      scannerName,
      gateName: resolvedGateName,
      ticket: {
        id: ticket.id,
        ticketNumber: ticket.ticket_number,
        serialNumber: ticket.serial_number,
        eventId: ticket.event_id,
        eventName: ticket.event_name,
        eventDate: ticket.event_date,
        venue: ticket.venue,
        categoryName: ticket.category_name,
        accessPermissions: ticket.access_permissions,
        holderName: ticket.holder_name || 'General Bearer',
        status: ticket.status,
      },
    });
  } catch (err) {
    console.error('Scan error:', err);
    res.status(500).json({ error: 'Verification service encountered an error.' });
  }
});

app.post('/api/scanner/confirm-entry', requireAuth, (req: AuthenticatedRequest, res) => {
  try {
    const s = req.session!;
    const { ticketId, gateId } = req.body as { ticketId?: number; gateId?: number };
    if (!ticketId) {
      res.status(400).json({ error: 'Ticket ID is required.' });
      return;
    }

    const now = new Date().toISOString();
    const scannerId = s.role === 'SCANNER' ? s.sub : null;
    const scannerName = s.name;
    let resolvedGateId = gateId ? Number(gateId) : s.assignedGateId || null;
    let resolvedGateName = 'Main Verification Desk';

    if (resolvedGateId) {
      const g = db.prepare('SELECT name FROM gates WHERE id = ?').get(resolvedGateId) as { name: string } | undefined;
      if (g) resolvedGateName = g.name;
    }

    const ipAddress = req.ip || '';

    const atomicResult = withTransaction((txDb) => {
      const current = txDb
        .prepare(
          `SELECT t.*, e.name as event_name, e.event_date, c.name as category_name
           FROM tickets t
           JOIN events e ON t.event_id = e.id
           JOIN ticket_categories c ON t.category_id = c.id
           WHERE t.id = ?`
        )
        .get(Number(ticketId)) as Record<string, unknown> | undefined;

      if (!current) {
        return { kind: 'NOT_FOUND' as const };
      }

      if (s.role === 'SCANNER' && s.assignedEventId && Number(current.event_id) !== Number(s.assignedEventId)) {
        return { kind: 'FORBIDDEN' as const };
      }

      if (current.status === 'REVOKED' || current.status === 'CANCELLED') {
        return { kind: 'REVOKED' as const, ticket: current };
      }

      // ATOMIC CONCURRENCY-SAFE UPDATE: only transitions UNUSED -> USED
      const updated = txDb
        .prepare(
          `UPDATE tickets
           SET status = 'USED',
               verified_at = ?,
               verified_by_scanner_id = ?,
               verified_by_name = ?,
               verified_gate_id = ?,
               verified_gate_name = ?,
               updated_at = ?
           WHERE id = ? AND status = 'UNUSED'
           RETURNING *`
        )
        .get(now, scannerId, scannerName, resolvedGateId, resolvedGateName, now, Number(ticketId)) as
        | Record<string, unknown>
        | undefined;

      if (!updated) {
        // Another gate or concurrent scan just admitted this ticket!
        txDb
          .prepare(
            `INSERT INTO ticket_verification_logs (
              ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
              scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
            ) VALUES (?, ?, '', ?, ?, ?, ?, ?, 'CONFIRM_ENTRY', 'ALREADY_USED', 'Concurrent duplicate confirmation blocked.', ?, ?)`
          )
          .run(
            Number(current.id),
            String(current.ticket_number),
            Number(current.event_id),
            scannerId,
            scannerName,
            resolvedGateId,
            resolvedGateName,
            ipAddress,
            now
          );
        return { kind: 'CONFLICT' as const, ticket: current };
      }

      txDb
        .prepare(
          `INSERT INTO ticket_verification_logs (
            ticket_id, ticket_number_attempted, token_attempted_prefix, event_id,
            scanner_id, scanner_name, gate_id, gate_name, action, outcome, reason, ip_address, created_at
          ) VALUES (?, ?, '', ?, ?, ?, ?, ?, 'CONFIRM_ENTRY', 'VALID', 'Entry confirmed and ticket marked USED.', ?, ?)`
        )
        .run(
          Number(current.id),
          String(current.ticket_number),
          Number(current.event_id),
          scannerId,
          scannerName,
          resolvedGateId,
          resolvedGateName,
          ipAddress,
          now
        );

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES (?, ?, ?, 'CONFIRM_ENTRY', 'TICKET', ?, ?, ?)`
        )
        .run(
          s.role,
          s.sub,
          scannerName,
          String(current.id),
          `Confirmed entry for ${String(current.ticket_number)} at ${resolvedGateName}`,
          now
        );

      return { kind: 'CONFIRMED' as const, ticket: { ...current, ...updated } };
    });

    if (atomicResult.kind === 'NOT_FOUND') {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    if (atomicResult.kind === 'FORBIDDEN') {
      res.status(403).json({ error: 'You are not authorized for this event.' });
      return;
    }
    if (atomicResult.kind === 'REVOKED') {
      res.status(400).json({ outcome: 'INVALID', error: 'Ticket has been revoked and cannot be admitted.' });
      return;
    }
    if (atomicResult.kind === 'CONFLICT') {
      broadcastLive('verification:duplicate', {
        outcome: 'ALREADY_USED',
        ticketNumber: atomicResult.ticket.ticket_number,
        eventId: atomicResult.ticket.event_id,
        eventName: atomicResult.ticket.event_name,
        scannerName,
        gateName: resolvedGateName,
        originalVerifiedAt: atomicResult.ticket.verified_at,
        originalGate: atomicResult.ticket.verified_gate_name,
        createdAt: now,
      });
      res.status(409).json({
        outcome: 'ALREADY_USED',
        reason: 'Duplicate entry prevented! Ticket was already marked USED.',
        ticket: {
          id: atomicResult.ticket.id,
          ticketNumber: atomicResult.ticket.ticket_number,
          eventName: atomicResult.ticket.event_name,
          categoryName: atomicResult.ticket.category_name,
          holderName: atomicResult.ticket.holder_name || 'General Bearer',
          verifiedAt: atomicResult.ticket.verified_at,
          verifiedByName: atomicResult.ticket.verified_by_name,
          verifiedGateName: atomicResult.ticket.verified_gate_name,
        },
      });
      return;
    }

    broadcastLive('verification:confirmed', {
      ticketId: atomicResult.ticket.id,
      ticketNumber: atomicResult.ticket.ticket_number,
      eventId: atomicResult.ticket.event_id,
      eventName: atomicResult.ticket.event_name,
      categoryName: atomicResult.ticket.category_name,
      holderName: atomicResult.ticket.holder_name || 'General Bearer',
      scannerName,
      gateName: resolvedGateName,
      verifiedAt: now,
    });

    res.json({
      outcome: 'CONFIRMED',
      verifiedAt: now,
      scannerName,
      gateName: resolvedGateName,
      ticket: {
        id: atomicResult.ticket.id,
        ticketNumber: atomicResult.ticket.ticket_number,
        eventName: atomicResult.ticket.event_name,
        categoryName: atomicResult.ticket.category_name,
        holderName: atomicResult.ticket.holder_name || 'General Bearer',
        eventDate: atomicResult.ticket.event_date,
        status: 'USED',
      },
    });
  } catch (err) {
    console.error('Confirm entry error:', err);
    res.status(500).json({ error: 'Failed to confirm entry.' });
  }
});

// ======================= SCANNER & GATE MANAGEMENT =======================

app.get('/api/scanners', requireAuth, requireAdmin, (_req, res) => {
  try {
    const scanners = db
      .prepare(
        `SELECT s.id, s.name, s.username, s.assigned_event_id, s.assigned_gate_id, s.is_active, s.last_active_at, s.created_at,
                e.name as event_name, g.name as gate_name, g.code as gate_code,
                (SELECT COUNT(*) FROM ticket_verification_logs l WHERE l.scanner_id = s.id AND l.action = 'CONFIRM_ENTRY' AND l.outcome = 'VALID') as total_confirmed
         FROM scanner_accounts s
         LEFT JOIN events e ON s.assigned_event_id = e.id
         LEFT JOIN gates g ON s.assigned_gate_id = g.id
         ORDER BY s.created_at DESC`
      )
      .all();
    res.json({ scanners });
  } catch (err) {
    console.error('Get scanners error:', err);
    res.status(500).json({ error: 'Failed to load scanner accounts.' });
  }
});

app.post('/api/scanners', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const { name, username, password, assignedEventId, assignedGateId } = req.body as {
      name?: string;
      username?: string;
      password?: string;
      assignedEventId?: number | null;
      assignedGateId?: number | null;
    };

    if (!name || !username || !password || password.length < 4) {
      res.status(400).json({ error: 'Scanner name, username, and password (min 4 characters) are required.' });
      return;
    }

    const now = new Date().toISOString();
    const ins = db
      .prepare(
        `INSERT INTO scanner_accounts (name, username, password_hash, assigned_event_id, assigned_gate_id, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        name.trim(),
        username.trim().toLowerCase(),
        hashPassword(password),
        assignedEventId ? Number(assignedEventId) : null,
        assignedGateId ? Number(assignedGateId) : null,
        now
      );

    const newId = Number(ins.lastInsertRowid);
    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('ADMIN', ?, ?, 'CREATE_SCANNER', 'SCANNER', ?, ?, ?)`
    ).run(req.session!.sub, req.session!.name, String(newId), `Created scanner "${name.trim()}" (${username.trim()})`, now);

    const created = db
      .prepare(
        `SELECT s.id, s.name, s.username, s.assigned_event_id, s.assigned_gate_id, s.is_active, s.last_active_at, s.created_at,
                e.name as event_name, g.name as gate_name
         FROM scanner_accounts s
         LEFT JOIN events e ON s.assigned_event_id = e.id
         LEFT JOIN gates g ON s.assigned_gate_id = g.id
         WHERE s.id = ?`
      )
      .get(newId);

    res.status(201).json({ scanner: created });
  } catch (err) {
    console.error('Create scanner error:', err);
    res.status(400).json({ error: 'Scanner username already exists or invalid assignment.' });
  }
});

app.patch('/api/scanners/:id', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM scanner_accounts WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Scanner account not found.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const nextEventId =
      body.assignedEventId !== undefined
        ? body.assignedEventId
          ? Number(body.assignedEventId)
          : null
        : existing.assigned_event_id
          ? Number(existing.assigned_event_id)
          : null;
    const nextGateId =
      body.assignedGateId !== undefined
        ? body.assignedGateId
          ? Number(body.assignedGateId)
          : null
        : existing.assigned_gate_id
          ? Number(existing.assigned_gate_id)
          : null;

    db.prepare(
      `UPDATE scanner_accounts SET name = ?, assigned_event_id = ?, assigned_gate_id = ?, is_active = ? WHERE id = ?`
    ).run(
      body.name !== undefined ? String(body.name).trim() : String(existing.name),
      nextEventId,
      nextGateId,
      body.isActive !== undefined ? (body.isActive ? 1 : 0) : Number(existing.is_active),
      id
    );

    const updated = db
      .prepare(
        `SELECT s.id, s.name, s.username, s.assigned_event_id, s.assigned_gate_id, s.is_active, s.last_active_at, s.created_at,
                e.name as event_name, g.name as gate_name
         FROM scanner_accounts s
         LEFT JOIN events e ON s.assigned_event_id = e.id
         LEFT JOIN gates g ON s.assigned_gate_id = g.id
         WHERE s.id = ?`
      )
      .get(id);

    res.json({ scanner: updated });
  } catch (err) {
    console.error('Update scanner error:', err);
    res.status(500).json({ error: 'Failed to update scanner account.' });
  }
});

app.post('/api/scanners/:id/reset-password', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const id = Number(req.params.id);
    const { newPassword } = req.body as { newPassword?: string };
    if (!newPassword || newPassword.length < 4) {
      res.status(400).json({ error: 'New password must be at least 4 characters.' });
      return;
    }
    db.prepare('UPDATE scanner_accounts SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), id);
    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('ADMIN', ?, ?, 'RESET_SCANNER_PASSWORD', 'SCANNER', ?, 'Password reset by administrator.', ?)`
    ).run(req.session!.sub, req.session!.name, String(id), new Date().toISOString());
    res.json({ ok: true });
  } catch (err) {
    console.error('Reset scanner password error:', err);
    res.status(500).json({ error: 'Failed to reset scanner password.' });
  }
});

// ======================= LIVE SITUATION ROOM =======================

app.get('/api/situation-room', requireAuth, requireAdmin, (req, res) => {
  try {
    const eventIdParam = req.query.eventId && req.query.eventId !== 'ALL' ? Number(req.query.eventId) : null;
    const ticketWhere = eventIdParam ? 'WHERE event_id = ?' : '';
    const logWhere = eventIdParam ? 'WHERE l.event_id = ?' : '';
    const params = eventIdParam ? [eventIdParam] : [];

    const summary = db
      .prepare(
        `SELECT
          COUNT(*) as totalGenerated,
          SUM(CASE WHEN status IN ('UNUSED','USED') THEN 1 ELSE 0 END) as totalValid,
          SUM(CASE WHEN status = 'USED' THEN 1 ELSE 0 END) as totalEntries,
          SUM(CASE WHEN status = 'UNUSED' THEN 1 ELSE 0 END) as totalUnused,
          SUM(CASE WHEN status IN ('REVOKED','CANCELLED') THEN 1 ELSE 0 END) as totalCancelled
         FROM tickets ${ticketWhere}`
      )
      .get(...params) as Record<string, number>;

    const scanSummary = db
      .prepare(
        `SELECT
          SUM(CASE WHEN l.outcome IN ('INVALID','REVOKED','EVENT_MISMATCH','EVENT_INACTIVE') THEN 1 ELSE 0 END) as invalidScans,
          SUM(CASE WHEN l.outcome = 'ALREADY_USED' THEN 1 ELSE 0 END) as duplicateScans
         FROM ticket_verification_logs l ${logWhere}`
      )
      .get(...params) as Record<string, number | null>;

    const activeScanners = db
      .prepare(
        `SELECT s.id, s.name, s.username, s.last_active_at, e.name as event_name, g.name as gate_name,
                (SELECT COUNT(*) FROM ticket_verification_logs l WHERE l.scanner_id = s.id AND l.action = 'CONFIRM_ENTRY' AND l.outcome = 'VALID' ${eventIdParam ? 'AND l.event_id = ?' : ''}) as entries_confirmed,
                (SELECT COUNT(*) FROM ticket_verification_logs l WHERE l.scanner_id = s.id AND l.outcome IN ('ALREADY_USED','INVALID','REVOKED') ${eventIdParam ? 'AND l.event_id = ?' : ''}) as alerts_caught
         FROM scanner_accounts s
         LEFT JOIN events e ON s.assigned_event_id = e.id
         LEFT JOIN gates g ON s.assigned_gate_id = g.id
         WHERE s.is_active = 1 ${eventIdParam ? 'AND (s.assigned_event_id = ? OR s.assigned_event_id IS NULL)' : ''}
         ORDER BY entries_confirmed DESC`
      )
      .all(...(eventIdParam ? [eventIdParam, eventIdParam, eventIdParam] : []));

    const gateStats = db
      .prepare(
        `SELECT g.id, g.name, g.code, e.name as event_name,
                COUNT(CASE WHEN l.action = 'CONFIRM_ENTRY' AND l.outcome = 'VALID' THEN 1 END) as entries,
                COUNT(CASE WHEN l.outcome = 'ALREADY_USED' THEN 1 END) as duplicates,
                COUNT(CASE WHEN l.outcome IN ('INVALID','REVOKED') THEN 1 END) as invalid_attempts
         FROM gates g
         LEFT JOIN events e ON g.event_id = e.id
         LEFT JOIN ticket_verification_logs l ON l.gate_id = g.id
         ${eventIdParam ? 'WHERE g.event_id = ?' : ''}
         GROUP BY g.id
         ORDER BY entries DESC`
      )
      .all(...params);

    const recentVerified = db
      .prepare(
        `SELECT l.*, e.name as event_name, c.name as category_name, t.holder_name
         FROM ticket_verification_logs l
         LEFT JOIN events e ON l.event_id = e.id
         LEFT JOIN tickets t ON l.ticket_id = t.id
         LEFT JOIN ticket_categories c ON t.category_id = c.id
         WHERE l.action = 'CONFIRM_ENTRY' AND l.outcome = 'VALID' ${eventIdParam ? 'AND l.event_id = ?' : ''}
         ORDER BY l.created_at DESC
         LIMIT 15`
      )
      .all(...params);

    const duplicateAlerts = db
      .prepare(
        `SELECT l.*, e.name as event_name
         FROM ticket_verification_logs l
         LEFT JOIN events e ON l.event_id = e.id
         WHERE l.outcome = 'ALREADY_USED' ${eventIdParam ? 'AND l.event_id = ?' : ''}
         ORDER BY l.created_at DESC
         LIMIT 12`
      )
      .all(...params);

    const invalidAlerts = db
      .prepare(
        `SELECT l.*, e.name as event_name
         FROM ticket_verification_logs l
         LEFT JOIN events e ON l.event_id = e.id
         WHERE l.outcome IN ('INVALID','REVOKED','EVENT_MISMATCH','EVENT_INACTIVE') ${eventIdParam ? 'AND l.event_id = ?' : ''}
         ORDER BY l.created_at DESC
         LIMIT 12`
      )
      .all(...params);

    res.json({
      stats: {
        totalGenerated: Number(summary.totalGenerated || 0),
        totalValid: Number(summary.totalValid || 0),
        totalEntries: Number(summary.totalEntries || 0),
        totalUnused: Number(summary.totalUnused || 0),
        totalCancelled: Number(summary.totalCancelled || 0),
        invalidScans: Number(scanSummary.invalidScans || 0),
        duplicateScans: Number(scanSummary.duplicateScans || 0),
        activeScannersCount: activeScanners.length,
      },
      activeScanners,
      gateStats,
      recentVerified,
      duplicateAlerts,
      invalidAlerts,
    });
  } catch (err) {
    console.error('Situation room error:', err);
    res.status(500).json({ error: 'Failed to load situation room metrics.' });
  }
});

// ======================= REPORTS & AUDIT =======================

app.get('/api/reports', requireAuth, requireAdmin, (req, res) => {
  try {
    const eventIdParam = req.query.eventId && req.query.eventId !== 'ALL' ? Number(req.query.eventId) : null;
    const params = eventIdParam ? [eventIdParam] : [];

    const byEvent = db
      .prepare(
        `SELECT e.id, e.name, e.event_date, e.venue, e.status,
                COUNT(t.id) as generated,
                SUM(CASE WHEN t.distribution_status IN ('DISTRIBUTED','SOLD') THEN 1 ELSE 0 END) as distributed,
                SUM(CASE WHEN t.distribution_status = 'SOLD' THEN 1 ELSE 0 END) as sold,
                SUM(CASE WHEN t.status = 'USED' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN t.status = 'UNUSED' THEN 1 ELSE 0 END) as unused,
                SUM(CASE WHEN t.status IN ('REVOKED','CANCELLED') THEN 1 ELSE 0 END) as cancelled,
                COALESCE(SUM(CASE WHEN t.distribution_status = 'SOLD' AND t.status NOT IN ('REVOKED','CANCELLED') THEN t.price ELSE 0 END), 0) as revenue
         FROM events e
         LEFT JOIN tickets t ON t.event_id = e.id
         ${eventIdParam ? 'WHERE e.id = ?' : ''}
         GROUP BY e.id
         ORDER BY e.event_date DESC`
      )
      .all(...params);

    const byCategory = db
      .prepare(
        `SELECT c.id, c.name as category_name, e.name as event_name, c.price as unit_price, c.quota,
                COUNT(t.id) as generated,
                SUM(CASE WHEN t.distribution_status = 'SOLD' THEN 1 ELSE 0 END) as sold,
                SUM(CASE WHEN t.status = 'USED' THEN 1 ELSE 0 END) as verified,
                SUM(CASE WHEN t.status = 'UNUSED' THEN 1 ELSE 0 END) as unused,
                SUM(CASE WHEN t.status IN ('REVOKED','CANCELLED') THEN 1 ELSE 0 END) as cancelled,
                COALESCE(SUM(CASE WHEN t.distribution_status = 'SOLD' AND t.status NOT IN ('REVOKED','CANCELLED') THEN t.price ELSE 0 END), 0) as revenue
         FROM ticket_categories c
         JOIN events e ON c.event_id = e.id
         LEFT JOIN tickets t ON t.category_id = c.id
         ${eventIdParam ? 'WHERE c.event_id = ?' : ''}
         GROUP BY c.id
         ORDER BY revenue DESC, generated DESC`
      )
      .all(...params);

    const byGate = db
      .prepare(
        `SELECT g.id, g.name as gate_name, g.code, e.name as event_name,
                COUNT(CASE WHEN l.action = 'CONFIRM_ENTRY' AND l.outcome = 'VALID' THEN 1 END) as confirmed_entries,
                COUNT(CASE WHEN l.outcome = 'ALREADY_USED' THEN 1 END) as duplicate_attempts,
                COUNT(CASE WHEN l.outcome IN ('INVALID','REVOKED') THEN 1 END) as invalid_attempts
         FROM gates g
         JOIN events e ON g.event_id = e.id
         LEFT JOIN ticket_verification_logs l ON l.gate_id = g.id
         ${eventIdParam ? 'WHERE g.event_id = ?' : ''}
         GROUP BY g.id`
      )
      .all(...params);

    const byScanner = db
      .prepare(
        `SELECT s.id, s.name as scanner_name, s.username, e.name as event_name, g.name as gate_name,
                COUNT(CASE WHEN l.action = 'CONFIRM_ENTRY' AND l.outcome = 'VALID' THEN 1 END) as entries_confirmed,
                COUNT(CASE WHEN l.outcome = 'ALREADY_USED' THEN 1 END) as duplicates_caught,
                COUNT(CASE WHEN l.outcome IN ('INVALID','REVOKED') THEN 1 END) as invalid_caught,
                MAX(l.created_at) as last_scan_at
         FROM scanner_accounts s
         LEFT JOIN events e ON s.assigned_event_id = e.id
         LEFT JOIN gates g ON s.assigned_gate_id = g.id
         LEFT JOIN ticket_verification_logs l ON l.scanner_id = s.id
         ${eventIdParam ? 'WHERE s.assigned_event_id = ?' : ''}
         GROUP BY s.id`
      )
      .all(...params);

    const verificationTotals = db
      .prepare(
        `SELECT
          SUM(CASE WHEN action = 'CONFIRM_ENTRY' AND outcome = 'VALID' THEN 1 ELSE 0 END) as confirmed,
          SUM(CASE WHEN outcome = 'ALREADY_USED' THEN 1 ELSE 0 END) as duplicates,
          SUM(CASE WHEN outcome IN ('INVALID','REVOKED','EVENT_MISMATCH','EVENT_INACTIVE') THEN 1 ELSE 0 END) as invalid
         FROM ticket_verification_logs
         ${eventIdParam ? 'WHERE event_id = ?' : ''}`
      )
      .get(...params);

    const auditLogs = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 40')
      .all();

    res.json({ byEvent, byCategory, byGate, byScanner, verificationTotals, auditLogs });
  } catch (err) {
    console.error('Reports error:', err);
    res.status(500).json({ error: 'Failed to generate reports.' });
  }
});

// ======================= SYSTEM SETTINGS =======================

app.get('/api/settings', requireAuth, requireAdmin, (_req, res) => {
  try {
    res.json({
      settings: getSettingsRow(),
      integrations: {
        paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_SECRET_KEY.trim()),
        resendConfigured: Boolean(process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim()),
      },
    });
  } catch (err) {
    console.error('Get settings error:', err);
    res.status(500).json({ error: 'Failed to load settings.' });
  }
});

app.put('/api/settings', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const body = req.body as Record<string, unknown>;
    const current = getSettingsRow();
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE system_settings SET
        platform_name = ?, platform_logo_url = ?, currency = ?, currency_symbol = ?, timezone = ?,
        ticket_prefix = ?, ticket_number_format = ?, default_ticket_design = ?,
        allow_reentry = ?, strict_event_window = ?, require_confirm_entry = ?,
        scanner_allow_manual_id = ?, scanner_allow_image_upload = ?,
        email_enabled = ?, email_sender_name = ?, email_sender_address = ?, smtp_host = ?,
        pdf_paper_size = ?, pdf_include_terms = ?,
        reservation_minutes = ?, service_fee_percent = ?, paystack_enabled = ?,
        updated_at = ?
       WHERE id = 1`
    ).run(
      body.platform_name !== undefined ? String(body.platform_name).trim() || 'TEAM TICKETING' : String(current.platform_name),
      body.platform_logo_url !== undefined ? String(body.platform_logo_url) : String(current.platform_logo_url),
      body.currency !== undefined ? String(body.currency) : String(current.currency),
      body.currency_symbol !== undefined ? String(body.currency_symbol) : String(current.currency_symbol),
      body.timezone !== undefined ? String(body.timezone) : String(current.timezone),
      body.ticket_prefix !== undefined ? String(body.ticket_prefix).toUpperCase().slice(0, 8) : String(current.ticket_prefix),
      body.ticket_number_format !== undefined ? String(body.ticket_number_format) : String(current.ticket_number_format),
      body.default_ticket_design !== undefined ? String(body.default_ticket_design) : String(current.default_ticket_design),
      body.allow_reentry !== undefined ? (body.allow_reentry ? 1 : 0) : Number(current.allow_reentry),
      body.strict_event_window !== undefined ? (body.strict_event_window ? 1 : 0) : Number(current.strict_event_window),
      body.require_confirm_entry !== undefined ? (body.require_confirm_entry ? 1 : 0) : Number(current.require_confirm_entry),
      body.scanner_allow_manual_id !== undefined ? (body.scanner_allow_manual_id ? 1 : 0) : Number(current.scanner_allow_manual_id),
      body.scanner_allow_image_upload !== undefined ? (body.scanner_allow_image_upload ? 1 : 0) : Number(current.scanner_allow_image_upload),
      body.email_enabled !== undefined ? (body.email_enabled ? 1 : 0) : Number(current.email_enabled),
      body.email_sender_name !== undefined ? String(body.email_sender_name) : String(current.email_sender_name),
      body.email_sender_address !== undefined ? String(body.email_sender_address) : String(current.email_sender_address),
      body.smtp_host !== undefined ? String(body.smtp_host) : String(current.smtp_host),
      body.pdf_paper_size !== undefined ? String(body.pdf_paper_size) : String(current.pdf_paper_size),
      body.pdf_include_terms !== undefined ? (body.pdf_include_terms ? 1 : 0) : Number(current.pdf_include_terms),
      body.reservation_minutes !== undefined
        ? Math.max(5, Math.min(60, Number(body.reservation_minutes)))
        : Number(current.reservation_minutes ?? 15),
      body.service_fee_percent !== undefined
        ? Math.max(0, Math.min(25, Number(body.service_fee_percent)))
        : Number(current.service_fee_percent ?? 2.5),
      body.paystack_enabled !== undefined ? (body.paystack_enabled ? 1 : 0) : Number(current.paystack_enabled ?? 1),
      now
    );

    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('ADMIN', ?, ?, 'UPDATE_SETTINGS', 'SETTINGS', '1', 'Updated system settings.', ?)`
    ).run(req.session!.sub, req.session!.name, now);

    res.json({ settings: getSettingsRow() });
  } catch (err) {
    console.error('Update settings error:', err);
    res.status(500).json({ error: 'Failed to save system settings.' });
  }
});

// Send ticket email delivery endpoint (checks configured email settings & logs dispatch)
app.post('/api/tickets/:id/send-email', requireAuth, requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const ticketId = Number(req.params.id);
    const { recipientEmail } = req.body as { recipientEmail?: string };
    const ticket = db.prepare('SELECT ticket_number, holder_email FROM tickets WHERE id = ?').get(ticketId) as
      | { ticket_number: string; holder_email: string }
      | undefined;
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }

    const target = (recipientEmail || ticket.holder_email || '').trim();
    if (!target || !target.includes('@')) {
      res.status(400).json({ error: 'A valid recipient email address is required.' });
      return;
    }

    const settings = getSettingsRow();
    if (Number(settings.email_enabled) !== 1) {
      res.status(400).json({
        error: 'Email delivery is currently disabled. Enable and configure Email Delivery in Settings first.',
      });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(`UPDATE tickets SET holder_email = ?, distribution_status = CASE WHEN distribution_status = 'GENERATED' THEN 'DISTRIBUTED' ELSE distribution_status END, updated_at = ? WHERE id = ?`).run(
      target,
      now,
      ticketId
    );
    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('ADMIN', ?, ?, 'DISPATCH_TICKET_EMAIL', 'TICKET', ?, ?, ?)`
    ).run(
      req.session!.sub,
      req.session!.name,
      String(ticketId),
      `Dispatched pass ${ticket.ticket_number} to ${target} via ${String(settings.email_sender_address)}`,
      now
    );

    res.json({ ok: true, message: `Ticket ${ticket.ticket_number} queued for email delivery to ${target}.` });
  } catch (err) {
    console.error('Send ticket email error:', err);
    res.status(500).json({ error: 'Failed to dispatch ticket email.' });
  }
});

// ======================= PUBLIC SALES, PAYSTACK & ONLINE TICKETING =======================

function releaseExpiredReservations(txDb: ReturnType<typeof getDb>): number {
  const now = new Date().toISOString();
  const expiredOrders = txDb
    .prepare(
      `SELECT id, order_reference FROM ticket_orders
       WHERE payment_status = 'PENDING' AND reserved_until < ?`
    )
    .all(now) as { id: number; order_reference: string }[];

  if (expiredOrders.length === 0) return 0;

  const markExpired = txDb.prepare(
    `UPDATE ticket_orders SET payment_status = 'EXPIRED', updated_at = ? WHERE id = ?`
  );
  const clearTickets = txDb.prepare(
    `UPDATE tickets SET reserved_for_order_id = NULL, reserved_until = NULL, updated_at = ? WHERE reserved_for_order_id = ?`
  );

  for (const ord of expiredOrders) {
    markExpired.run(now, ord.id);
    clearTickets.run(now, ord.id);
  }
  return expiredOrders.length;
}

function fetchOrderTickets(targetDb: ReturnType<typeof getDb>, orderId: number) {
  return targetDb
    .prepare(
      `SELECT t.*, e.name as event_name, e.event_date, e.start_time, e.end_time, e.venue,
              e.banner_url as event_banner, e.organizer,
              c.name as category_name, c.access_permissions, c.design_style
       FROM tickets t
       JOIN events e ON t.event_id = e.id
       JOIN ticket_categories c ON t.category_id = c.id
       WHERE t.order_id = ?
       ORDER BY t.id ASC`
    )
    .all(orderId) as Record<string, unknown>[];
}

function fetchOrderWithItems(
  targetDb: ReturnType<typeof getDb>,
  orderId: number
): (Record<string, unknown> & { items: Record<string, unknown>[] }) | null {
  const order = targetDb
    .prepare(
      `SELECT o.*, e.name as event_name, e.event_date, e.start_time, e.end_time, e.venue, e.organizer
       FROM ticket_orders o
       JOIN events e ON o.event_id = e.id
       WHERE o.id = ?`
    )
    .get(orderId) as Record<string, unknown> | undefined;
  if (!order) return null;
  const items = targetDb
    .prepare('SELECT * FROM ticket_order_items WHERE order_id = ? ORDER BY id ASC')
    .all(orderId) as Record<string, unknown>[];
  return { ...order, items };
}

function fulfillPaidOrder(
  txDb: ReturnType<typeof getDb>,
  orderId: number,
  channel: string,
  gatewayResponse: string
): { alreadyPaid: boolean; insufficient?: boolean; order: Record<string, unknown>; tickets: Record<string, unknown>[] } {
  const order = txDb.prepare('SELECT * FROM ticket_orders WHERE id = ?').get(orderId) as
    | Record<string, unknown>
    | undefined;
  if (!order) {
    throw new Error('Order not found during fulfillment.');
  }
  if (order.payment_status === 'PAID') {
    return {
      alreadyPaid: true,
      order: fetchOrderWithItems(txDb, orderId)!,
      tickets: fetchOrderTickets(txDb, orderId),
    };
  }
  if (order.payment_status === 'REFUNDED') {
    throw new Error('Cannot fulfill a refunded order.');
  }

  const now = new Date().toISOString();
  const items = txDb
    .prepare('SELECT * FROM ticket_order_items WHERE order_id = ? ORDER BY id ASC')
    .all(orderId) as Record<string, unknown>[];

  const selectReserved = txDb.prepare(
    `SELECT id FROM tickets
     WHERE reserved_for_order_id = ? AND category_id = ? AND status = 'UNUSED'
       AND distribution_status = 'GENERATED' AND order_id IS NULL
     ORDER BY id ASC LIMIT ?`
  );
  const selectFallbackUnreserved = txDb.prepare(
    `SELECT id FROM tickets
     WHERE event_id = ? AND category_id = ? AND status = 'UNUSED'
       AND distribution_status = 'GENERATED' AND order_id IS NULL
       AND (reserved_for_order_id IS NULL OR reserved_until < ?)
     ORDER BY id ASC LIMIT ?`
  );
  const claimTicket = txDb.prepare(
    `UPDATE tickets
     SET distribution_status = 'SOLD', order_id = ?, purchase_reference = ?,
         holder_name = ?, holder_email = ?,
         reserved_for_order_id = NULL, reserved_until = NULL, updated_at = ?
     WHERE id = ?`
  );
  const insertTx = txDb.prepare(
    `INSERT INTO ticket_transactions (
      transaction_ref, ticket_id, event_id, category_id, holder_name, holder_email,
      amount, currency, tx_type, payment_status, created_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SALE', 'COMPLETED', 'ONLINE_CHECKOUT', ?)`
  );

  for (const item of items) {
    const qty = Number(item.quantity);
    const catId = Number(item.category_id);
    const unitPrice = Number(item.unit_price || 0);
    let holders: { name?: string; email?: string }[] = [];
    try {
      holders = JSON.parse(String(item.holders_json || '[]')) as { name?: string; email?: string }[];
    } catch {
      holders = [];
    }

    const reservedRows = selectReserved.all(orderId, catId, qty) as { id: number }[];
    const needed = qty - reservedRows.length;
    const extraRows =
      needed > 0
        ? (selectFallbackUnreserved.all(Number(order.event_id), catId, now, needed) as { id: number }[])
        : [];
    const claimedIds = [...reservedRows.map((r) => r.id), ...extraRows.map((r) => r.id)];

    if (claimedIds.length < qty) {
      txDb
        .prepare(
          `UPDATE ticket_orders SET payment_status = 'FAILED', gateway_response = ?, updated_at = ? WHERE id = ?`
        )
        .run('Insufficient remaining ticket inventory upon payment confirmation.', now, orderId);
      txDb
        .prepare(`UPDATE tickets SET reserved_for_order_id = NULL, reserved_until = NULL WHERE reserved_for_order_id = ?`)
        .run(orderId);
      return {
        alreadyPaid: false,
        insufficient: true,
        order: fetchOrderWithItems(txDb, orderId)!,
        tickets: [],
      };
    }

    for (let i = 0; i < claimedIds.length; i++) {
      const ticketId = claimedIds[i];
      const hName = String(holders[i]?.name || '').trim() || String(order.customer_name);
      const hEmail = String(holders[i]?.email || '').trim() || String(order.customer_email);
      claimTicket.run(orderId, String(order.order_reference), hName, hEmail, now, ticketId);
      insertTx.run(
        `TX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
        ticketId,
        Number(order.event_id),
        catId,
        hName,
        hEmail,
        unitPrice,
        String(order.currency || 'NGN'),
        now
      );
    }
  }

  txDb
    .prepare(
      `UPDATE ticket_orders
       SET payment_status = 'PAID', gateway_channel = ?, gateway_response = ?, paid_at = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(channel, gatewayResponse, now, now, orderId);

  txDb
    .prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('SYSTEM', NULL, 'Paystack Checkout', 'ORDER_PAID', 'ORDER', ?, ?, ?)`
    )
    .run(
      String(orderId),
      `Order ${String(order.order_reference)} verified (${channel}) — ${String(order.total_quantity)} ticket(s) assigned to ${String(order.customer_email)}`,
      now
    );

  return {
    alreadyPaid: false,
    order: fetchOrderWithItems(txDb, orderId)!,
    tickets: fetchOrderTickets(txDb, orderId),
  };
}

async function generateOrderTicketsPdfBase64(
  order: Record<string, unknown>,
  tickets: Record<string, unknown>[],
  settings: Record<string, unknown>
): Promise<string> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const platformName = String(settings.platform_name || 'TEAM TICKETING');
  const currencySymbol = String(settings.currency_symbol || '₦');

  for (let idx = 0; idx < tickets.length; idx++) {
    const t = tickets[idx];
    if (idx > 0) doc.addPage();
    const qrUrl = await QRCode.toDataURL(String(t.qr_token), {
      width: 320,
      margin: 1,
      color: { dark: '#171717', light: '#FFFFFF' },
    });

    doc.setDrawColor(245, 130, 32);
    doc.setLineWidth(0.8);
    doc.roundedRect(14, 18, 182, 132, 4, 4, 'S');
    doc.setFillColor(245, 130, 32);
    doc.rect(14, 18, 182, 22, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(platformName.toUpperCase(), 22, 32);
    doc.setFontSize(9.5);
    doc.text(`ORDER ${String(order.order_reference)}`, 188, 32, { align: 'right' });

    doc.setTextColor(23, 23, 23);
    doc.setFontSize(17);
    doc.text(doc.splitTextToSize(String(t.event_name || ''), 110), 22, 54);
    doc.setFontSize(10);
    doc.text(`Category: ${String(t.category_name || '')}`, 22, 72);
    doc.text(`Date: ${String(t.event_date || '')} ${String(t.start_time || '')}`, 22, 82);
    doc.text(`Venue: ${String(t.venue || '')}`, 22, 92);
    doc.text(`Ticket Holder: ${String(t.holder_name || order.customer_name)}`, 22, 102);
    doc.text(`Ticket ID: ${String(t.ticket_number)}`, 22, 114);
    doc.text(`Serial: ${String(t.serial_number)}`, 22, 124);
    doc.text(
      `Price: ${Number(t.price || 0) > 0 ? `${currencySymbol}${Number(t.price).toLocaleString()}` : 'Complimentary'}`,
      22,
      134
    );

    doc.addImage(qrUrl, 'PNG', 142, 50, 46, 46);
    doc.setFont('courier', 'bold');
    doc.setFontSize(8);
    doc.text(String(t.ticket_number), 165, 104, { align: 'center' });
  }

  const arrayBuf = doc.output('arraybuffer');
  return Buffer.from(arrayBuf).toString('base64');
}

async function sendOrderConfirmationEmail(
  order: Record<string, unknown>,
  tickets: Record<string, unknown>[],
  origin: string
): Promise<void> {
  const settings = getSettingsRow();
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  const platformName = String(settings.platform_name || 'TEAM TICKETING');
  const currencySymbol = String(settings.currency_symbol || '₦');
  const now = new Date().toISOString();
  const myTicketsUrl = `${origin}/?view=my-tickets&ref=${encodeURIComponent(String(order.order_reference))}&email=${encodeURIComponent(String(order.customer_email))}`;

  if (!resendKey) {
    db.prepare(`UPDATE ticket_orders SET email_status = 'PREVIEW_LOGGED', updated_at = ? WHERE id = ?`).run(
      now,
      Number(order.id)
    );
    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('SYSTEM', NULL, 'Email Service', 'EMAIL_PREVIEW_LOGGED', 'ORDER', ?, ?, ?)`
    ).run(
      String(order.id),
      `Confirmation email queued in preview mode for ${String(order.customer_email)} (${tickets.length} QR pass(es); set RESEND_API_KEY to send live).`,
      now
    );
    return;
  }

  try {
    const pdfBase64 = await generateOrderTicketsPdfBase64(order, tickets, settings);
    const ticketRowsHtml = tickets
      .map(
        (t) =>
          `<tr>
            <td style="padding:10px;border-bottom:1px solid #E5E5E5;font-family:monospace;font-weight:bold;">${String(t.ticket_number)}</td>
            <td style="padding:10px;border-bottom:1px solid #E5E5E5;">${String(t.category_name)}</td>
            <td style="padding:10px;border-bottom:1px solid #E5E5E5;">${String(t.holder_name || order.customer_name)}</td>
          </tr>`
      )
      .join('');

    const html = `
      <div style="font-family:sans-serif;max-width:600px;margin:0 auto;border:1px solid #E5E5E5;border-radius:16px;overflow:hidden;background:#FFFFFF;">
        <div style="background:#F58220;color:#FFFFFF;padding:24px 28px;">
          <h1 style="margin:0;font-size:20px;">${platformName} — Your Tickets Are Ready</h1>
          <p style="margin:6px 0 0;font-size:13px;opacity:0.95;">Order Reference: ${String(order.order_reference)}</p>
        </div>
        <div style="padding:24px 28px;color:#171717;">
          <p style="margin-top:0;">Hello <strong>${String(order.customer_name)}</strong>,</p>
          <p style="color:#525252;line-height:1.6;">Thank you for your purchase. Your payment of <strong>${currencySymbol}${Number(order.total_amount || 0).toLocaleString()}</strong> for <strong>${String(order.event_name || '')}</strong> has been confirmed.</p>
          <div style="background:#FFF6EE;border:1px solid #F58220;border-radius:12px;padding:16px;margin:18px 0;">
            <div><strong>Event:</strong> ${String(order.event_name || '')}</div>
            <div><strong>Date & Time:</strong> ${String(order.event_date || '')} · ${String(order.start_time || '')}</div>
            <div><strong>Venue:</strong> ${String(order.venue || '')}</div>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:13px;margin:18px 0;">
            <thead>
              <tr style="background:#FFF6EE;text-align:left;">
                <th style="padding:10px;border-bottom:1px solid #E5E5E5;">Ticket ID</th>
                <th style="padding:10px;border-bottom:1px solid #E5E5E5;">Category</th>
                <th style="padding:10px;border-bottom:1px solid #E5E5E5;">Holder</th>
              </tr>
            </thead>
            <tbody>${ticketRowsHtml}</tbody>
          </table>
          <p style="color:#525252;font-size:13px;">Your QR admission passes are attached as a print-ready PDF. You can also view or download them anytime:</p>
          <a href="${myTicketsUrl}" style="display:inline-block;background:#F58220;color:#FFFFFF;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:bold;font-size:14px;">VIEW MY TICKETS</a>
        </div>
      </div>`;

    const fromAddr = String(settings.email_sender_address || '').includes('@') && !String(settings.email_sender_address).endsWith('.local')
      ? `${String(settings.email_sender_name || platformName)} <${String(settings.email_sender_address)}>`
      : `${platformName} <onboarding@resend.dev>`;

    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [String(order.customer_email)],
        subject: `Your ${String(order.event_name || 'Event')} Tickets — ${String(order.order_reference)}`,
        html,
        attachments: [
          {
            filename: `${String(order.order_reference)}-tickets.pdf`,
            content: pdfBase64,
          },
        ],
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Resend API error ${resp.status}: ${errText}`);
    }

    db.prepare(`UPDATE ticket_orders SET email_status = 'SENT', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      Number(order.id)
    );
    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('SYSTEM', NULL, 'Resend Email', 'ORDER_EMAIL_SENT', 'ORDER', ?, ?, ?)`
    ).run(
      String(order.id),
      `Sent QR ticket PDF confirmation to ${String(order.customer_email)}.`,
      new Date().toISOString()
    );
  } catch (err) {
    console.error('Order email delivery error:', err);
    db.prepare(`UPDATE ticket_orders SET email_status = 'FAILED', updated_at = ? WHERE id = ?`).run(
      new Date().toISOString(),
      Number(order.id)
    );
  }
}

function getPublicEventsList(eventIdFilter?: number) {
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const settings = getSettingsRow();
  const defaultFee = Number(settings.service_fee_percent ?? 2.5);

  const whereParts = [
    `e.status = 'PUBLISHED'`,
    `COALESCE(e.public_sales_enabled, 1) = 1`,
    `(e.sales_open_date = '' OR e.sales_open_date <= ?)`,
    `(e.sales_close_date = '' OR e.sales_close_date >= ?)`,
  ];
  const params: (string | number)[] = [today, today];
  if (eventIdFilter) {
    whereParts.push('e.id = ?');
    params.push(eventIdFilter);
  }

  const events = db
    .prepare(
      `SELECT e.* FROM events e
       WHERE ${whereParts.join(' AND ')}
       ORDER BY e.event_date ASC, e.id DESC`
    )
    .all(...params) as Record<string, unknown>[];

  const catStmt = db.prepare(
    `SELECT c.*,
            (SELECT COUNT(*) FROM tickets t
             WHERE t.category_id = c.id AND t.status = 'UNUSED' AND t.distribution_status = 'GENERATED'
               AND t.order_id IS NULL AND (t.reserved_for_order_id IS NULL OR t.reserved_until < ?)) as available_quantity
     FROM ticket_categories c
     WHERE c.event_id = ? AND COALESCE(c.allow_public_sales, 1) = 1
     ORDER BY c.price ASC, c.id ASC`
  );

  return events.map((ev) => {
    const cats = catStmt.all(now, Number(ev.id)) as Record<string, unknown>[];
    const paidPrices = cats.map((c) => Number(c.price || 0));
    const startingPrice = paidPrices.length > 0 ? Math.min(...paidPrices) : 0;
    const totalAvailable = cats.reduce((acc, c) => acc + Number(c.available_quantity || 0), 0);
    const evFee = Number(ev.service_fee_percent || 0);
    return {
      ...ev,
      categories: cats,
      starting_price: startingPrice,
      total_available: totalAvailable,
      effective_fee_percent: evFee > 0 ? evFee : defaultFee,
    };
  });
}

app.get('/api/public/events', (_req, res) => {
  try {
    withTransaction((txDb) => releaseExpiredReservations(txDb));
    const events = getPublicEventsList();
    const settings = getSettingsRow();
    res.json({
      events,
      reservationMinutes: Number(settings.reservation_minutes ?? 15),
      paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_SECRET_KEY.trim()),
    });
  } catch (err) {
    console.error('Public events error:', err);
    res.status(500).json({ error: 'Failed to load published events.' });
  }
});

app.get('/api/public/events/:id', (req, res) => {
  try {
    withTransaction((txDb) => releaseExpiredReservations(txDb));
    const eventId = Number(req.params.id);
    const list = getPublicEventsList(eventId);
    if (list.length === 0) {
      res.status(404).json({ error: 'This event is unavailable or not currently open for ticket sales.' });
      return;
    }
    const settings = getSettingsRow();
    res.json({
      event: list[0],
      reservationMinutes: Number(settings.reservation_minutes ?? 15),
      paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_SECRET_KEY.trim()),
    });
  } catch (err) {
    console.error('Public single event error:', err);
    res.status(500).json({ error: 'Failed to load event details.' });
  }
});

app.post('/api/public/checkout', async (req, res) => {
  try {
    const body = req.body as {
      eventId?: number;
      customerName?: string;
      customerEmail?: string;
      customerPhone?: string;
      items?: { categoryId: number; quantity: number; holders?: { name?: string; email?: string }[] }[];
    };

    const eventId = Number(body.eventId);
    const customerName = String(body.customerName || '').trim();
    const customerEmail = String(body.customerEmail || '').trim().toLowerCase();
    const customerPhone = String(body.customerPhone || '').trim();
    const rawItems = Array.isArray(body.items) ? body.items.filter((i) => Number(i.quantity) > 0) : [];

    if (!eventId || customerName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      res.status(400).json({ error: 'Please provide your full name and a valid email address.' });
      return;
    }
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Select at least one ticket before continuing to payment.' });
      return;
    }

    const settings = getSettingsRow();
    const reservationMins = Math.max(5, Math.min(60, Number(settings.reservation_minutes ?? 15)));
    const currency = String(settings.currency || 'NGN');

    const checkoutResult = withTransaction((txDb) => {
      releaseExpiredReservations(txDb);
      const now = new Date().toISOString();
      const today = now.slice(0, 10);

      const ev = txDb.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as
        | Record<string, unknown>
        | undefined;
      if (!ev || ev.status !== 'PUBLISHED' || Number(ev.public_sales_enabled ?? 1) !== 1) {
        throw Object.assign(new Error('This event is not currently open for online ticket sales.'), { statusCode: 400 });
      }
      if (
        (String(ev.sales_open_date || '') && String(ev.sales_open_date) > today) ||
        (String(ev.sales_close_date || '') && String(ev.sales_close_date) < today)
      ) {
        throw Object.assign(new Error('Online ticket sales window for this event is closed.'), { statusCode: 400 });
      }

      const maxOrderQty = Number(ev.max_tickets_per_order ?? 10);
      const totalQty = rawItems.reduce((sum, item) => sum + Math.floor(Number(item.quantity)), 0);
      if (totalQty < 1 || totalQty > maxOrderQty) {
        throw Object.assign(
          new Error(`You can purchase between 1 and ${maxOrderQty} tickets per order for this event.`),
          { statusCode: 400 }
        );
      }

      let subtotal = 0;
      const resolvedItems: {
        categoryId: number;
        categoryName: string;
        quantity: number;
        unitPrice: number;
        lineTotal: number;
        holdersJson: string;
        reservedIds: number[];
      }[] = [];

      for (const item of rawItems) {
        const catId = Number(item.categoryId);
        const qty = Math.floor(Number(item.quantity));
        const cat = txDb
          .prepare('SELECT * FROM ticket_categories WHERE id = ? AND event_id = ?')
          .get(catId, eventId) as Record<string, unknown> | undefined;

        if (!cat || Number(cat.allow_public_sales ?? 1) !== 1) {
          throw Object.assign(new Error('One of the selected ticket categories is not available for public purchase.'), {
            statusCode: 400,
          });
        }
        const catMax = Number(cat.max_per_order ?? 10);
        if (qty > catMax) {
          throw Object.assign(new Error(`Maximum ${catMax} ticket(s) allowed for ${String(cat.name)}.`), {
            statusCode: 400,
          });
        }

        const availableRows = txDb
          .prepare(
            `SELECT id FROM tickets
             WHERE event_id = ? AND category_id = ? AND status = 'UNUSED' AND distribution_status = 'GENERATED'
               AND order_id IS NULL AND (reserved_for_order_id IS NULL OR reserved_until < ?)
             ORDER BY id ASC LIMIT ?`
          )
          .all(eventId, catId, now, qty) as { id: number }[];

        if (availableRows.length < qty) {
          throw Object.assign(
            new Error(
              `Insufficient ${String(cat.name)} tickets remaining in stock (${availableRows.length} available).`
            ),
            { statusCode: 409 }
          );
        }

        const unitPrice = Number(cat.price || 0);
        const lineTotal = unitPrice * qty;
        subtotal += lineTotal;

        const cleanHolders = Array.from({ length: qty }, (_, idx) => {
          const rawH = item.holders?.[idx];
          return {
            name: String(rawH?.name || '').trim() || customerName,
            email: String(rawH?.email || '').trim().toLowerCase() || customerEmail,
          };
        });

        resolvedItems.push({
          categoryId: catId,
          categoryName: String(cat.name),
          quantity: qty,
          unitPrice,
          lineTotal,
          holdersJson: JSON.stringify(cleanHolders),
          reservedIds: availableRows.map((r) => r.id),
        });
      }

      const feePercent =
        Number(ev.service_fee_percent || 0) > 0
          ? Number(ev.service_fee_percent)
          : Number(settings.service_fee_percent ?? 2.5);
      const feeAmount = subtotal > 0 ? Math.round(subtotal * feePercent) / 100 : 0;
      const totalAmount = Math.round((subtotal + feeAmount) * 100) / 100;

      const year = new Date().getFullYear();
      const orderRef = `ORD-${year}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const paymentRef = `PSK-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      const challengeToken = crypto.randomBytes(16).toString('hex');
      const reservedUntil = new Date(Date.now() + reservationMins * 60_000).toISOString();

      const ordRes = txDb
        .prepare(
          `INSERT INTO ticket_orders (
            order_reference, payment_reference, gateway_challenge_token, event_id,
            customer_name, customer_email, customer_phone, total_quantity,
            subtotal_amount, fee_amount, total_amount, currency, payment_gateway,
            payment_status, reserved_until, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAYSTACK', 'PENDING', ?, ?, ?)`
        )
        .run(
          orderRef,
          paymentRef,
          challengeToken,
          eventId,
          customerName,
          customerEmail,
          customerPhone,
          totalQty,
          subtotal,
          feeAmount,
          totalAmount,
          currency,
          reservedUntil,
          now,
          now
        );
      const orderId = Number(ordRes.lastInsertRowid);

      const insItem = txDb.prepare(
        `INSERT INTO ticket_order_items (order_id, category_id, category_name, quantity, unit_price, line_total, holders_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      const lockTicket = txDb.prepare(
        `UPDATE tickets SET reserved_for_order_id = ?, reserved_until = ?, updated_at = ? WHERE id = ?`
      );

      for (const item of resolvedItems) {
        insItem.run(
          orderId,
          item.categoryId,
          item.categoryName,
          item.quantity,
          item.unitPrice,
          item.lineTotal,
          item.holdersJson
        );
        for (const tid of item.reservedIds) {
          lockTicket.run(orderId, reservedUntil, now, tid);
        }
      }

      if (totalAmount === 0) {
        const fulfilled = fulfillPaidOrder(txDb, orderId, 'COMPLIMENTARY_CLAIM', 'Public complimentary claim verified');
        return {
          mode: 'FREE_CLAIMED' as const,
          orderId,
          paymentRef,
          challengeToken,
          totalAmount,
          fulfilled,
        };
      }

      return {
        mode: 'PENDING_PAYMENT' as const,
        orderId,
        paymentRef,
        challengeToken,
        totalAmount,
        order: fetchOrderWithItems(txDb, orderId)!,
      };
    });

    const origin =
      req.headers.origin ||
      process.env.APP_URL ||
      `${req.protocol}://${req.get('host')}`;

    if (checkoutResult.mode === 'FREE_CLAIMED') {
      void sendOrderConfirmationEmail(checkoutResult.fulfilled.order, checkoutResult.fulfilled.tickets, origin);
      broadcastLive('order:paid', { order: checkoutResult.fulfilled.order });
      res.status(201).json({
        mode: 'FREE_CLAIMED',
        order: checkoutResult.fulfilled.order,
        tickets: checkoutResult.fulfilled.tickets,
      });
      return;
    }

    const paystackKey = (process.env.PAYSTACK_SECRET_KEY || '').trim();
    if (paystackKey) {
      const callbackUrl = `${origin.replace(/\/$/, '')}/?paystack_ref=${encodeURIComponent(checkoutResult.paymentRef)}`;
      const initResp = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${paystackKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: customerEmail,
          amount: Math.round(checkoutResult.totalAmount * 100),
          currency,
          reference: checkoutResult.paymentRef,
          callback_url: callbackUrl,
          metadata: {
            order_id: checkoutResult.orderId,
            order_reference: checkoutResult.order.order_reference,
            event_id: eventId,
            customer_name: customerName,
            customer_phone: customerPhone,
          },
        }),
      });

      const initData = (await initResp.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; access_code?: string; reference?: string };
      };

      if (!initResp.ok || !initData.status || !initData.data?.authorization_url) {
        const now = new Date().toISOString();
        withTransaction((txDb) => {
          txDb
            .prepare(`UPDATE ticket_orders SET payment_status = 'FAILED', gateway_response = ?, updated_at = ? WHERE id = ?`)
            .run(initData.message || 'Paystack initialization failed', now, checkoutResult.orderId);
          txDb
            .prepare(`UPDATE tickets SET reserved_for_order_id = NULL, reserved_until = NULL WHERE reserved_for_order_id = ?`)
            .run(checkoutResult.orderId);
        });
        res.status(502).json({
          error: initData.message || 'Unable to initialize Paystack checkout. Please try again.',
        });
        return;
      }

      res.status(201).json({
        mode: 'PAYSTACK_LIVE',
        authorizationUrl: initData.data.authorization_url,
        reference: checkoutResult.paymentRef,
        order: checkoutResult.order,
      });
      return;
    }

    res.status(201).json({
      mode: 'PAYSTACK_PREVIEW',
      reference: checkoutResult.paymentRef,
      challengeToken: checkoutResult.challengeToken,
      order: checkoutResult.order,
    });
  } catch (err) {
    const statusCode = (err as { statusCode?: number }).statusCode || 500;
    const msg = err instanceof Error ? err.message : 'Checkout initialization failed.';
    if (statusCode >= 500) console.error('Public checkout error:', err);
    res.status(statusCode).json({ error: msg });
  }
});

app.post('/api/public/orders/verify', async (req, res) => {
  try {
    const { reference, challengeToken, action } = req.body as {
      reference?: string;
      challengeToken?: string;
      action?: 'SUCCESS' | 'FAILED';
    };
    const ref = String(reference || '').trim();
    if (!ref) {
      res.status(400).json({ error: 'Payment reference is required.' });
      return;
    }

    const orderRow = db
      .prepare('SELECT * FROM ticket_orders WHERE payment_reference = ? OR order_reference = ?')
      .get(ref, ref) as Record<string, unknown> | undefined;

    if (!orderRow) {
      res.status(404).json({ error: 'Order reference was not found.' });
      return;
    }

    const orderId = Number(orderRow.id);
    if (orderRow.payment_status === 'PAID') {
      res.json({
        status: 'PAID',
        order: fetchOrderWithItems(db, orderId),
        tickets: fetchOrderTickets(db, orderId),
      });
      return;
    }

    const origin =
      req.headers.origin ||
      process.env.APP_URL ||
      `${req.protocol}://${req.get('host')}`;
    const paystackKey = (process.env.PAYSTACK_SECRET_KEY || '').trim();

    if (paystackKey) {
      const verifyResp = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(String(orderRow.payment_reference))}`,
        {
          headers: { Authorization: `Bearer ${paystackKey}` },
        }
      );
      const verifyJson = (await verifyResp.json()) as {
        status?: boolean;
        message?: string;
        data?: {
          status?: string;
          amount?: number;
          channel?: string;
          gateway_response?: string;
        };
      };

      const expectedSubunits = Math.round(Number(orderRow.total_amount || 0) * 100);
      if (
        !verifyResp.ok ||
        !verifyJson.status ||
        verifyJson.data?.status !== 'success' ||
        Number(verifyJson.data?.amount || 0) < expectedSubunits - 1
      ) {
        const payStatus = verifyJson.data?.status || 'failed';
        if (payStatus === 'failed' || payStatus === 'abandoned') {
          const now = new Date().toISOString();
          withTransaction((txDb) => {
            txDb
              .prepare(`UPDATE ticket_orders SET payment_status = 'FAILED', gateway_response = ?, updated_at = ? WHERE id = ?`)
              .run(verifyJson.data?.gateway_response || verifyJson.message || 'Payment not completed', now, orderId);
            txDb
              .prepare(`UPDATE tickets SET reserved_for_order_id = NULL, reserved_until = NULL WHERE reserved_for_order_id = ?`)
              .run(orderId);
          });
        }
        res.json({
          status: 'FAILED',
          error: verifyJson.data?.gateway_response || verifyJson.message || 'Payment verification was not successful.',
          order: fetchOrderWithItems(db, orderId),
        });
        return;
      }

      const fulfilled = withTransaction((txDb) =>
        fulfillPaidOrder(
          txDb,
          orderId,
          String(verifyJson.data?.channel || 'paystack'),
          String(verifyJson.data?.gateway_response || 'Approved')
        )
      );
      if (fulfilled.insufficient) {
        res.status(409).json({
          status: 'FAILED',
          error: 'Ticket inventory was exhausted before payment completed. Please contact support for a refund.',
          order: fulfilled.order,
        });
        return;
      }
      if (!fulfilled.alreadyPaid) {
        void sendOrderConfirmationEmail(fulfilled.order, fulfilled.tickets, origin);
        broadcastLive('order:paid', { order: fulfilled.order });
      }
      res.json({ status: 'PAID', order: fulfilled.order, tickets: fulfilled.tickets });
      return;
    }

    // Test/Preview Gateway verification ONLY when PAYSTACK_SECRET_KEY is not configured in environment
    if (!challengeToken || challengeToken !== String(orderRow.gateway_challenge_token)) {
      res.status(403).json({
        error: 'Live Paystack verification requires PAYSTACK_SECRET_KEY, or a valid checkout session token.',
      });
      return;
    }

    if (action === 'FAILED') {
      const now = new Date().toISOString();
      withTransaction((txDb) => {
        txDb
          .prepare(`UPDATE ticket_orders SET payment_status = 'FAILED', gateway_response = 'Cancelled by customer', updated_at = ? WHERE id = ?`)
          .run(now, orderId);
        txDb
          .prepare(`UPDATE tickets SET reserved_for_order_id = NULL, reserved_until = NULL WHERE reserved_for_order_id = ?`)
          .run(orderId);
      });
      res.json({
        status: 'FAILED',
        error: 'Payment was cancelled and reserved inventory has been released.',
        order: fetchOrderWithItems(db, orderId),
      });
      return;
    }

    const fulfilled = withTransaction((txDb) =>
      fulfillPaidOrder(txDb, orderId, 'paystack_test_card', 'Verified (Paystack Test Gateway)')
    );
    if (fulfilled.insufficient) {
      res.status(409).json({
        status: 'FAILED',
        error: 'Ticket inventory expired and is no longer available.',
        order: fulfilled.order,
      });
      return;
    }
    if (!fulfilled.alreadyPaid) {
      void sendOrderConfirmationEmail(fulfilled.order, fulfilled.tickets, origin);
      broadcastLive('order:paid', { order: fulfilled.order });
    }
    res.json({ status: 'PAID', order: fulfilled.order, tickets: fulfilled.tickets });
  } catch (err) {
    console.error('Verify order error:', err);
    res.status(500).json({ error: 'Failed to verify payment status.' });
  }
});

app.post('/api/webhooks/paystack', (req, res) => {
  try {
    const paystackKey = (process.env.PAYSTACK_SECRET_KEY || '').trim();
    if (!paystackKey) {
      res.status(503).json({ error: 'Paystack webhook secret is not configured.' });
      return;
    }

    const signature = String(req.headers['x-paystack-signature'] || '');
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody || Buffer.from(JSON.stringify(req.body));
    const expectedHash = crypto.createHmac('sha512', paystackKey).update(rawBody).digest('hex');

    if (
      !signature ||
      signature.length !== expectedHash.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedHash))
    ) {
      res.status(401).json({ error: 'Invalid Paystack signature.' });
      return;
    }

    const eventPayload = req.body as {
      event?: string;
      data?: { reference?: string; amount?: number; channel?: string; gateway_response?: string };
    };

    if (eventPayload.event === 'charge.success' && eventPayload.data?.reference) {
      const ref = String(eventPayload.data.reference);
      const orderRow = db
        .prepare('SELECT * FROM ticket_orders WHERE payment_reference = ?')
        .get(ref) as Record<string, unknown> | undefined;

      if (orderRow && Number(eventPayload.data.amount || 0) >= Math.round(Number(orderRow.total_amount || 0) * 100) - 1) {
        const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        const fulfilled = withTransaction((txDb) =>
          fulfillPaidOrder(
            txDb,
            Number(orderRow.id),
            String(eventPayload.data?.channel || 'paystack'),
            String(eventPayload.data?.gateway_response || 'Webhook charge.success')
          )
        );
        if (!fulfilled.alreadyPaid && !fulfilled.insufficient) {
          void sendOrderConfirmationEmail(fulfilled.order, fulfilled.tickets, origin);
          broadcastLive('order:paid', { order: fulfilled.order });
        }
      }
    }

    res.json({ received: true });
  } catch (err) {
    console.error('Paystack webhook error:', err);
    res.status(500).json({ error: 'Webhook processing error.' });
  }
});

app.post('/api/public/my-tickets/lookup', (req, res) => {
  try {
    withTransaction((txDb) => releaseExpiredReservations(txDb));
    const { orderReference, email } = req.body as { orderReference?: string; email?: string };
    const cleanRef = String(orderReference || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();

    if (!cleanRef || !cleanEmail || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Provide both your Order Reference and Email Address.' });
      return;
    }

    const orderRow = db
      .prepare(
        `SELECT id FROM ticket_orders
         WHERE (LOWER(order_reference) = LOWER(?) OR LOWER(payment_reference) = LOWER(?))
           AND LOWER(customer_email) = LOWER(?)`
      )
      .get(cleanRef, cleanRef, cleanEmail) as { id: number } | undefined;

    if (!orderRow) {
      res.status(404).json({ error: 'No matching ticket order found for that Order Reference and Email Address.' });
      return;
    }

    const order = fetchOrderWithItems(db, orderRow.id);
    const tickets = fetchOrderTickets(db, orderRow.id);
    res.json({ order, tickets });
  } catch (err) {
    console.error('My tickets lookup error:', err);
    res.status(500).json({ error: 'Failed to retrieve your tickets.' });
  }
});

// ======================= ADMIN TICKET SALES MANAGEMENT =======================

app.get('/api/admin/sales', requireAuth, requireAdmin, (req, res) => {
  try {
    withTransaction((txDb) => releaseExpiredReservations(txDb));
    const statusFilter = String(req.query.status || 'ALL');
    const eventFilter = String(req.query.eventId || 'ALL');
    const searchFilter = String(req.query.search || '').trim();

    const kpiRow = db
      .prepare(
        `SELECT
          COALESCE(SUM(CASE WHEN payment_status = 'PAID' THEN total_amount ELSE 0 END), 0) as totalOnlineSales,
          SUM(CASE WHEN payment_status = 'PAID' THEN 1 ELSE 0 END) as paidOrders,
          SUM(CASE WHEN payment_status = 'PENDING' THEN 1 ELSE 0 END) as pendingOrders,
          SUM(CASE WHEN payment_status IN ('FAILED','EXPIRED') THEN 1 ELSE 0 END) as failedOrders,
          SUM(CASE WHEN payment_status = 'REFUNDED' THEN 1 ELSE 0 END) as refundedOrders,
          COALESCE(SUM(CASE WHEN payment_status = 'PAID' THEN total_quantity ELSE 0 END), 0) as ticketsSoldOnline
         FROM ticket_orders`
      )
      .get() as Record<string, number>;

    const salesByEvent = db
      .prepare(
        `SELECT e.id as event_id, e.name as event_name,
                COUNT(CASE WHEN o.payment_status = 'PAID' THEN 1 END) as paid_orders,
                COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' THEN o.total_quantity ELSE 0 END), 0) as tickets_sold,
                COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' THEN o.total_amount ELSE 0 END), 0) as revenue
         FROM events e
         LEFT JOIN ticket_orders o ON o.event_id = e.id
         GROUP BY e.id
         ORDER BY revenue DESC, tickets_sold DESC`
      )
      .all();

    const salesByCategory = db
      .prepare(
        `SELECT c.id as category_id, c.name as category_name, e.name as event_name,
                COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' THEN i.quantity ELSE 0 END), 0) as tickets_sold,
                COALESCE(SUM(CASE WHEN o.payment_status = 'PAID' THEN i.line_total ELSE 0 END), 0) as revenue
         FROM ticket_order_items i
         JOIN ticket_orders o ON i.order_id = o.id
         JOIN ticket_categories c ON i.category_id = c.id
         JOIN events e ON c.event_id = e.id
         GROUP BY c.id
         ORDER BY revenue DESC`
      )
      .all();

    const clauses: string[] = ['1=1'];
    const params: (string | number)[] = [];
    if (statusFilter !== 'ALL') {
      clauses.push('o.payment_status = ?');
      params.push(statusFilter);
    }
    if (eventFilter !== 'ALL') {
      clauses.push('o.event_id = ?');
      params.push(Number(eventFilter));
    }
    if (searchFilter) {
      clauses.push(
        '(o.order_reference LIKE ? OR o.payment_reference LIKE ? OR o.customer_name LIKE ? OR o.customer_email LIKE ?)'
      );
      const like = `%${searchFilter}%`;
      params.push(like, like, like, like);
    }

    const orders = db
      .prepare(
        `SELECT o.*, e.name as event_name, e.event_date, e.start_time, e.venue
         FROM ticket_orders o
         JOIN events e ON o.event_id = e.id
         WHERE ${clauses.join(' AND ')}
         ORDER BY o.created_at DESC
         LIMIT 200`
      )
      .all(...params) as Record<string, unknown>[];

    const itemsStmt = db.prepare('SELECT * FROM ticket_order_items WHERE order_id = ? ORDER BY id ASC');
    const ordersWithItems = orders.map((o) => ({
      ...o,
      items: itemsStmt.all(Number(o.id)),
    }));

    res.json({
      kpis: {
        totalOnlineSales: Number(kpiRow.totalOnlineSales || 0),
        paidOrders: Number(kpiRow.paidOrders || 0),
        pendingOrders: Number(kpiRow.pendingOrders || 0),
        failedOrders: Number(kpiRow.failedOrders || 0),
        refundedOrders: Number(kpiRow.refundedOrders || 0),
        ticketsSoldOnline: Number(kpiRow.ticketsSoldOnline || 0),
      },
      integrations: {
        paystackConfigured: Boolean(process.env.PAYSTACK_SECRET_KEY && process.env.PAYSTACK_SECRET_KEY.trim()),
        resendConfigured: Boolean(process.env.RESEND_API_KEY && process.env.RESEND_API_KEY.trim()),
      },
      salesByEvent,
      salesByCategory,
      orders: ordersWithItems,
    });
  } catch (err) {
    console.error('Admin sales error:', err);
    res.status(500).json({ error: 'Failed to load online sales metrics.' });
  }
});

app.get('/api/admin/sales/:id', requireAuth, requireAdmin, (req, res) => {
  try {
    const orderId = Number(req.params.id);
    const order = fetchOrderWithItems(db, orderId);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    const tickets = fetchOrderTickets(db, orderId);
    res.json({ order, tickets });
  } catch (err) {
    console.error('Admin sale detail error:', err);
    res.status(500).json({ error: 'Failed to load order details.' });
  }
});

app.post('/api/admin/sales/:id/verify', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const orderId = Number(req.params.id);
    const orderRow = db.prepare('SELECT * FROM ticket_orders WHERE id = ?').get(orderId) as
      | Record<string, unknown>
      | undefined;
    if (!orderRow) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (orderRow.payment_status === 'PAID') {
      res.json({ order: fetchOrderWithItems(db, orderId), tickets: fetchOrderTickets(db, orderId) });
      return;
    }

    const paystackKey = (process.env.PAYSTACK_SECRET_KEY || '').trim();
    if (!paystackKey) {
      res.status(400).json({
        error: 'Configure PAYSTACK_SECRET_KEY in environment Secrets to verify pending transactions directly with Paystack.',
      });
      return;
    }

    const resp = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(String(orderRow.payment_reference))}`,
      { headers: { Authorization: `Bearer ${paystackKey}` } }
    );
    const data = (await resp.json()) as {
      status?: boolean;
      message?: string;
      data?: { status?: string; amount?: number; channel?: string; gateway_response?: string };
    };

    if (
      !resp.ok ||
      !data.status ||
      data.data?.status !== 'success' ||
      Number(data.data?.amount || 0) < Math.round(Number(orderRow.total_amount || 0) * 100) - 1
    ) {
      res.status(400).json({
        error: data.data?.gateway_response || data.message || `Paystack reports transaction status: ${data.data?.status || 'unpaid'}.`,
      });
      return;
    }

    const origin = req.headers.origin || process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const fulfilled = withTransaction((txDb) =>
      fulfillPaidOrder(
        txDb,
        orderId,
        String(data.data?.channel || 'paystack'),
        String(data.data?.gateway_response || 'Verified by Admin')
      )
    );
    if (!fulfilled.alreadyPaid && !fulfilled.insufficient) {
      void sendOrderConfirmationEmail(fulfilled.order, fulfilled.tickets, origin);
      broadcastLive('order:paid', { order: fulfilled.order });
    }
    res.json({ order: fulfilled.order, tickets: fulfilled.tickets });
  } catch (err) {
    console.error('Admin verify order error:', err);
    res.status(500).json({ error: 'Failed to re-verify order with Paystack.' });
  }
});

app.post('/api/admin/sales/:id/refund', requireAuth, requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const orderId = Number(req.params.id);
    const orderRow = db.prepare('SELECT * FROM ticket_orders WHERE id = ?').get(orderId) as
      | Record<string, unknown>
      | undefined;
    if (!orderRow) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (orderRow.payment_status !== 'PAID') {
      res.status(400).json({ error: 'Only PAID orders can be refunded.' });
      return;
    }

    const paystackKey = (process.env.PAYSTACK_SECRET_KEY || '').trim();
    if (
      paystackKey &&
      Number(orderRow.total_amount || 0) > 0 &&
      String(orderRow.gateway_channel || '') !== 'paystack_test_card'
    ) {
      const refResp = await fetch('https://api.paystack.co/refund', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${paystackKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transaction: String(orderRow.payment_reference),
        }),
      });
      const refData = (await refResp.json()) as { status?: boolean; message?: string };
      if (!refResp.ok || !refData.status) {
        res.status(502).json({ error: refData.message || 'Paystack refund request failed.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const result = withTransaction((txDb) => {
      txDb
        .prepare(
          `UPDATE ticket_orders
           SET payment_status = 'REFUNDED', gateway_response = 'Refunded by administrator', refunded_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(now, now, orderId);

      const orderTickets = txDb
        .prepare('SELECT id, event_id, category_id, holder_name, holder_email, price, status FROM tickets WHERE order_id = ?')
        .all(orderId) as {
        id: number;
        event_id: number;
        category_id: number;
        holder_name: string;
        holder_email: string;
        price: number;
        status: string;
      }[];

      const revokeStmt = txDb.prepare(`UPDATE tickets SET status = 'REVOKED', updated_at = ? WHERE id = ? AND status = 'UNUSED'`);
      const txInsert = txDb.prepare(
        `INSERT INTO ticket_transactions (
          transaction_ref, ticket_id, event_id, category_id, holder_name, holder_email,
          amount, currency, tx_type, payment_status, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'REVOCATION', 'REFUNDED', ?, ?)`
      );

      for (const t of orderTickets) {
        if (t.status === 'UNUSED') {
          revokeStmt.run(now, t.id);
        }
        txInsert.run(
          `TX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
          t.id,
          t.event_id,
          t.category_id,
          t.holder_name,
          t.holder_email,
          -Math.abs(Number(t.price || 0)),
          String(orderRow.currency || 'NGN'),
          req.session!.name,
          now
        );
      }

      txDb
        .prepare(
          `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
           VALUES ('ADMIN', ?, ?, 'ORDER_REFUNDED', 'ORDER', ?, ?, ?)`
        )
        .run(
          req.session!.sub,
          req.session!.name,
          String(orderId),
          `Refunded order ${String(orderRow.order_reference)} and revoked unused passes.`,
          now
        );

      return {
        order: fetchOrderWithItems(txDb, orderId),
        tickets: fetchOrderTickets(txDb, orderId),
      };
    });

    broadcastLive('order:refunded', { order: result.order });
    res.json(result);
  } catch (err) {
    console.error('Admin refund order error:', err);
    res.status(500).json({ error: 'Failed to process order refund.' });
  }
});

// ======================= SERVER & VITE SETUP =======================

async function startServer() {
  const httpServer = http.createServer(app);

  const wss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (request, socket, head) => {
    const pathname = (request.url || '').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    let clientRecord: LiveClient | null = null;

    ws.on('error', () => {
      if (clientRecord) liveClients.delete(clientRecord);
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; token?: string };
        if (msg.type === 'auth' && msg.token) {
          const session = verifySessionToken(msg.token);
          if (session) {
            clientRecord = { ws, session };
            liveClients.add(clientRecord);
            ws.send(JSON.stringify({ type: 'auth:ok', role: session.role }));
          } else {
            ws.send(JSON.stringify({ type: 'auth:error' }));
            ws.close();
          }
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      if (clientRecord) liveClients.delete(clientRecord);
    });
  });

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err) {
      console.error('Express request error:', err);
      if (!res.headersSent) {
        res.status(400).json({ error: 'Invalid request payload or payload too large.' });
      }
      return;
    }
    next();
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`TEAM TICKETING server listening on http://0.0.0.0:${PORT}`);
  });
}

if (process.env.VERCEL) {
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err) {
      console.error('Express request error:', err);
      if (!res.headersSent) {
        res.status(400).json({ error: 'Invalid request payload or payload too large.' });
      }
      return;
    }
    next();
  });
}

export { app };

if (!process.env.VERCEL) {
  startServer();
}


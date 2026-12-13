import { withTransaction } from './db.ts';
import { generateSecureQrToken, hashPassword } from './auth.ts';
import crypto from 'node:crypto';

export function seedInitialWorkspace(adminId: number, adminName: string): { seeded: boolean } {
  return withTransaction((db) => {
    const existingEvents = db.prepare('SELECT COUNT(*) as cnt FROM events').get() as { cnt: number };
    if (existingEvents.cnt > 0) {
      return { seeded: false };
    }

    const now = new Date().toISOString();
    const evResult = db
      .prepare(
        `INSERT INTO events (
          name, description, venue, event_date, start_time, end_time, banner_url,
          organizer, contact_info, sales_open_date, sales_close_date, status,
          verification_rules, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'Annual Conference 2027',
        'Flagship enterprise technology, commerce, and digital infrastructure summit with keynote halls, executive lounges, and partner pavilions.',
        'Eko Convention Centre, Victoria Island, Lagos',
        '2027-03-18',
        '08:30',
        '18:00',
        '',
        'Orbis Events Group',
        'desk@orbisconference.org · +234 800 555 0192',
        '2026-12-01',
        '2027-03-18',
        'PUBLISHED',
        'SINGLE_ENTRY_STRICT',
        adminId,
        now,
        now
      );
    const eventId = Number(evResult.lastInsertRowid);

    const catVip = db
      .prepare(
        `INSERT INTO ticket_categories (
          event_id, name, price, quota, design_style, access_permissions, distribution_mode, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(eventId, 'VIP', 10000, 500, 'ORANGE_EXECUTIVE', 'Main Hall + Executive Lounge + Fast-Track Gate', 'PAID', now);
    const vipCatId = Number(catVip.lastInsertRowid);

    const catRegular = db
      .prepare(
        `INSERT INTO ticket_categories (
          event_id, name, price, quota, design_style, access_permissions, distribution_mode, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(eventId, 'Regular', 3500, 1500, 'WHITE_MINIMAL', 'Main Auditorium & Exhibition Floor', 'PAID', now);
    const regularCatId = Number(catRegular.lastInsertRowid);

    db.prepare(
      `INSERT INTO ticket_categories (
        event_id, name, price, quota, design_style, access_permissions, distribution_mode, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(eventId, 'Complimentary', 0, 100, 'ORANGE_BORDERED', 'Invited Speakers & Press Pass', 'INVITE_ONLY', now);

    // Gates
    const g1 = db
      .prepare('INSERT INTO gates (event_id, name, code, location, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run(eventId, 'Gate A — Main Lobby', 'GATE-A', 'North Entrance Atrium', now);
    const gateAId = Number(g1.lastInsertRowid);

    const g2 = db
      .prepare('INSERT INTO gates (event_id, name, code, location, is_active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
      .run(eventId, 'Gate B — VIP Fast Track', 'GATE-B', 'East Executive Wing', now);
    const gateBId = Number(g2.lastInsertRowid);

    // Sample Batch (12 initial tickets so dashboard & ticket table are immediately inspectable)
    const batchCode = `BATCH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const batchRes = db
      .prepare(
        `INSERT INTO ticket_batches (
          batch_code, event_id, category_id, requested_qty, generated_qty, unit_price, idempotency_key, status, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?)`
      )
      .run(batchCode, eventId, vipCatId, 8, 8, 10000, `seed-vip-${now}`, adminId, now);
    const vipBatchId = Number(batchRes.lastInsertRowid);

    const batchRegRes = db
      .prepare(
        `INSERT INTO ticket_batches (
          batch_code, event_id, category_id, requested_qty, generated_qty, unit_price, idempotency_key, status, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?)`
      )
      .run(`BATCH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`, eventId, regularCatId, 6, 6, 3500, `seed-reg-${now}`, adminId, now);
    const regBatchId = Number(batchRegRes.lastInsertRowid);

    const sampleHolders = [
      { name: 'Chidi Okafor', email: 'chidi.okafor@example.com' },
      { name: 'Amina Bello', email: 'amina.bello@example.com' },
      { name: 'Tunde Adeyemi', email: 'tunde.adeyemi@example.com' },
      { name: 'Ngozi Nwosu', email: 'ngozi.nwosu@example.com' },
      { name: 'Ibrahim Musa', email: 'ibrahim.musa@example.com' },
      { name: 'Folake Balogun', email: 'folake.balogun@example.com' },
      { name: '', email: '' },
      { name: '', email: '' },
    ];

    const insertTicket = db.prepare(
      `INSERT INTO tickets (
        ticket_number, serial_number, qr_token, qr_token_hash, event_id, category_id, batch_id,
        holder_name, holder_email, price, status, distribution_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNUSED', ?, ?, ?)`
    );

    const insertTx = db.prepare(
      `INSERT INTO ticket_transactions (
        transaction_ref, ticket_id, event_id, category_id, holder_name, holder_email,
        amount, currency, tx_type, payment_status, created_by, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'NGN', ?, 'COMPLETED', ?, ?)`
    );

    for (let i = 1; i <= 8; i++) {
      const { token, tokenHash } = generateSecureQrToken();
      const ticketNumber = `OP-2027-${String(i).padStart(6, '0')}`;
      const serial = `SN-${eventId}-${vipCatId}-${String(i).padStart(5, '0')}`;
      const h = sampleHolders[i - 1];
      const dist = h.name ? 'SOLD' : 'GENERATED';
      const tRes = insertTicket.run(
        ticketNumber,
        serial,
        token,
        tokenHash,
        eventId,
        vipCatId,
        vipBatchId,
        h.name,
        h.email,
        10000,
        dist,
        now,
        now
      );
      insertTx.run(
        `TX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        Number(tRes.lastInsertRowid),
        eventId,
        vipCatId,
        h.name || 'Unassigned Stock',
        h.email,
        dist === 'SOLD' ? 10000 : 0,
        dist === 'SOLD' ? 'SALE' : 'ISSUANCE',
        adminName,
        now
      );
    }

    for (let j = 9; j <= 14; j++) {
      const { token, tokenHash } = generateSecureQrToken();
      const ticketNumber = `OP-2027-${String(j).padStart(6, '0')}`;
      const serial = `SN-${eventId}-${regularCatId}-${String(j).padStart(5, '0')}`;
      const tRes = insertTicket.run(
        ticketNumber,
        serial,
        token,
        tokenHash,
        eventId,
        regularCatId,
        regBatchId,
        '',
        '',
        3500,
        'DISTRIBUTED',
        now,
        now
      );
      insertTx.run(
        `TX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        Number(tRes.lastInsertRowid),
        eventId,
        regularCatId,
        'Distribution Batch',
        '',
        3500,
        'SALE',
        adminName,
        now
      );
    }

    // Create 1 sample scanner account only if no scanners exist; password uses a user-visible default only on explicit reset or we skip creating an unknown password.
    // Better: create a Gate Scanner account with a clear initial passcode or let Admin create/reset scanner passwords cleanly.
    // Let's seed gates A & B without an unreachable random password! If needed, admin can create scanners in 1 click in Scanner Management.
    void gateAId;
    void gateBId;
    void hashPassword;

    db.prepare(
      `INSERT INTO audit_logs (actor_type, actor_id, actor_name, action, target_type, target_id, details, created_at)
       VALUES ('ADMIN', ?, ?, 'SEED_WORKSPACE', 'EVENT', ?, 'Initialized Annual Conference 2027 with VIP, Regular, Complimentary categories and Gates A/B.', ?)`
    ).run(adminId, adminName, String(eventId), now);

    return { seeded: true };
  });
}

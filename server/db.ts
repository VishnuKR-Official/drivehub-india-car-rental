import { DatabaseSync } from 'node:sqlite';
import fs from 'fs';
import path from 'path';
import { logEvent } from './security.ts';

export const DEFAULT_SQLITE_PATH = path.resolve(process.cwd(), 'data', 'drivehub.sqlite');

export function openDriveHubDatabase(customPath?: string): {
  db: DatabaseSync;
  dbPath: string;
  uploadsDir: string;
  backupsDir: string;
  withTransaction<T>(fn: () => T): T;
  backupDatabase(): { backupPath: string; sizeBytes: number; createdAt: string };
  checkHealth(): { ok: boolean; schemaVersion: number; uploadsWritable: boolean; error?: string };
  close(): void;
} {
  const dbPath = path.resolve(customPath || process.env.DRIVEHUB_SQLITE_PATH || DEFAULT_SQLITE_PATH);
  const dataDir = path.dirname(dbPath);
  const uploadsDir = path.join(dataDir, 'uploads');
  const backupsDir = path.join(dataDir, 'backups');

  for (const dir of [dataDir, uploadsDir, backupsDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);

  runMigrations(db);

  function withTransaction<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure if connection aborted
      }
      throw err;
    }
  }

  function backupDatabase(): { backupPath: string; sizeBytes: number; createdAt: string } {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeFile = `drivehub-backup-${stamp}.sqlite`;
    const backupPath = path.resolve(backupsDir, safeFile);
    if (!backupPath.startsWith(backupsDir + path.sep)) {
      throw new Error('Invalid backup path.');
    }
    // Checkpoint WAL so the snapshot is consistent before VACUUM INTO / copy
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const escaped = backupPath.replace(/'/g, "''");
    try {
      db.exec(`VACUUM INTO '${escaped}';`);
    } catch {
      fs.copyFileSync(dbPath, backupPath);
    }
    const stat = fs.statSync(backupPath);
    logEvent('info', 'database.backup_created', { file: safeFile, sizeBytes: stat.size });
    return {
      backupPath: safeFile,
      sizeBytes: stat.size,
      createdAt: new Date().toISOString(),
    };
  }

  function checkHealth(): { ok: boolean; schemaVersion: number; uploadsWritable: boolean; error?: string } {
    try {
      db.prepare('SELECT 1 AS ok').get();
      const row = db
        .prepare('SELECT COALESCE(MAX(version), 0) AS max_ver FROM schema_migrations')
        .get() as { max_ver?: number } | undefined;
      let uploadsWritable = false;
      try {
        fs.accessSync(uploadsDir, fs.constants.R_OK | fs.constants.W_OK);
        uploadsWritable = true;
      } catch {
        uploadsWritable = false;
      }
      return {
        ok: true,
        schemaVersion: Number(row?.max_ver || 0),
        uploadsWritable,
      };
    } catch (err) {
      return {
        ok: false,
        schemaVersion: 0,
        uploadsWritable: false,
        error: err instanceof Error ? err.message : 'Database ping failed',
      };
    }
  }

  function close(): void {
    try {
      db.exec('PRAGMA wal_checkpoint(PASSIVE);');
    } catch {
      // Ignore checkpoint error on shutdown
    }
    try {
      db.close();
    } catch {
      // Ignore close error if already closed
    }
  }

  return { db, dbPath, uploadsDir, backupsDir, withTransaction, backupDatabase, checkHealth, close };
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  if (!applied.has(1)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS cities (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        state TEXT NOT NULL,
        state_code TEXT NOT NULL,
        region_tag TEXT,
        country_code TEXT NOT NULL DEFAULT 'IN',
        country TEXT NOT NULL DEFAULT 'India',
        timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
        status TEXT NOT NULL DEFAULT 'active',
        pickup_info TEXT NOT NULL DEFAULT '',
        popular INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dealers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        legal_name TEXT NOT NULL,
        gstin_enc TEXT NOT NULL DEFAULT '',
        pan_enc TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        registered_state TEXT NOT NULL,
        registered_state_code TEXT NOT NULL,
        address TEXT NOT NULL,
        pincode TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending',
        verified INTEGER NOT NULL DEFAULT 0,
        documents_json TEXT NOT NULL DEFAULT '[]',
        commission_rate_bps INTEGER,
        bank_account_summary TEXT NOT NULL DEFAULT '',
        bank_account_enc TEXT NOT NULL DEFAULT '',
        bank_ifsc TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS city_dealer_assignments (
        id TEXT PRIMARY KEY,
        city_id TEXT NOT NULL REFERENCES cities(id),
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        status TEXT NOT NULL CHECK(status IN ('active', 'ended')),
        effective_from TEXT NOT NULL,
        effective_to TEXT,
        assigned_by TEXT NOT NULL,
        assignment_reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- Database-level exclusivity: a city can have AT MOST ONE active dealer at any time
      CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_city_assignment
        ON city_dealer_assignments(city_id)
        WHERE status = 'active';

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        dealer_id TEXT REFERENCES dealers(id),
        permissions_json TEXT NOT NULL DEFAULT '[]',
        suspended INTEGER NOT NULL DEFAULT 0,
        phone TEXT NOT NULL DEFAULT '',
        phone_verified INTEGER NOT NULL DEFAULT 0,
        preferred_city_id TEXT NOT NULL,
        state_code TEXT NOT NULL,
        address TEXT NOT NULL DEFAULT '',
        pincode TEXT NOT NULL DEFAULT '',
        dl_number_enc TEXT NOT NULL DEFAULT '',
        dl_expiry TEXT NOT NULL DEFAULT '',
        kyc_status TEXT NOT NULL DEFAULT 'not_submitted',
        kyc_reviewer_id TEXT,
        kyc_reviewer_name TEXT,
        kyc_reviewed_at TEXT,
        kyc_notes TEXT NOT NULL DEFAULT '',
        preferred_language TEXT NOT NULL DEFAULT 'en',
        notifications_email INTEGER NOT NULL DEFAULT 1,
        notifications_sms INTEGER NOT NULL DEFAULT 1,
        notifications_push INTEGER NOT NULL DEFAULT 0,
        default_insurance INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS refresh_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        session_id TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS otp_verifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        phone TEXT NOT NULL,
        code_hash TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        verified_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vehicles (
        id TEXT PRIMARY KEY,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        city_id TEXT NOT NULL REFERENCES cities(id),
        make TEXT NOT NULL,
        model TEXT NOT NULL,
        year INTEGER NOT NULL,
        category TEXT NOT NULL,
        daily_rate_paise INTEGER NOT NULL,
        security_deposit_paise INTEGER NOT NULL,
        delivery_available INTEGER NOT NULL DEFAULT 1,
        delivery_fee_paise INTEGER NOT NULL DEFAULT 0,
        seats INTEGER NOT NULL,
        bags INTEGER NOT NULL,
        transmission TEXT NOT NULL,
        fuel_type TEXT NOT NULL,
        efficiency_label TEXT NOT NULL,
        registration_number TEXT NOT NULL,
        odometer_km INTEGER NOT NULL DEFAULT 0,
        rating REAL NOT NULL DEFAULT 4.8,
        trip_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'available',
        compliance_suspended INTEGER NOT NULL DEFAULT 0,
        compliance_reason TEXT,
        image_url TEXT NOT NULL DEFAULT '',
        pickup_location TEXT NOT NULL,
        description TEXT NOT NULL,
        features_json TEXT NOT NULL DEFAULT '[]',
        featured INTEGER NOT NULL DEFAULT 0,
        blocked_dates_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vehicle_documents (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        doc_type TEXT NOT NULL,
        document_number_enc TEXT NOT NULL,
        expiry_date TEXT NOT NULL,
        mandatory INTEGER NOT NULL DEFAULT 1,
        storage_key TEXT,
        mime_type TEXT,
        verified_by TEXT,
        verified_at TEXT,
        uploaded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS vehicle_maintenance_logs (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        type TEXT NOT NULL,
        summary TEXT NOT NULL,
        odometer_km INTEGER NOT NULL,
        cost_paise INTEGER NOT NULL DEFAULT 0,
        performed_by TEXT NOT NULL,
        performed_at TEXT NOT NULL,
        next_due_date TEXT
      );

      CREATE TABLE IF NOT EXISTS tax_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        service_classification TEXT NOT NULL,
        state_code TEXT NOT NULL,
        vehicle_category TEXT NOT NULL,
        cgst_bps INTEGER NOT NULL,
        sgst_bps INTEGER NOT NULL,
        igst_bps INTEGER NOT NULL,
        cess_bps INTEGER NOT NULL DEFAULT 0,
        effective_from TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        notes TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS state_policies (
        state_code TEXT PRIMARY KEY,
        state_name TEXT NOT NULL,
        min_driver_age INTEGER NOT NULL DEFAULT 21,
        mandatory_vehicle_docs_json TEXT NOT NULL,
        permit_notes TEXT NOT NULL,
        tax_guidance TEXT NOT NULL,
        legal_review_status TEXT NOT NULL DEFAULT 'requires_professional_review',
        aadhaar_mandatory INTEGER NOT NULL DEFAULT 0,
        retention_days INTEGER NOT NULL DEFAULT 365,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS promos (
        code TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        discount_percent INTEGER NOT NULL,
        max_discount_paise INTEGER NOT NULL,
        min_rental_paise INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS booking_holds (
        id TEXT PRIMARY KEY,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
        user_id TEXT NOT NULL REFERENCES users(id),
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY,
        reference TEXT NOT NULL UNIQUE,
        idempotency_key TEXT NOT NULL,
        customer_id TEXT NOT NULL REFERENCES users(id),
        customer_name TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        customer_phone TEXT NOT NULL,
        vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
        vehicle_title TEXT NOT NULL,
        vehicle_image TEXT NOT NULL,
        vehicle_category TEXT NOT NULL,
        registration_number TEXT NOT NULL,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        dealer_name TEXT NOT NULL,
        city_id TEXT NOT NULL REFERENCES cities(id),
        city_name TEXT NOT NULL,
        state TEXT NOT NULL,
        pickup_location TEXT NOT NULL,
        delivery_requested INTEGER NOT NULL DEFAULT 0,
        delivery_address TEXT NOT NULL DEFAULT '',
        start_date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_date TEXT NOT NULL,
        end_time TEXT NOT NULL,
        days INTEGER NOT NULL,
        addon_ids_json TEXT NOT NULL,
        payment_method TEXT NOT NULL,
        payment_order_id TEXT,
        payment_id TEXT,
        price_snapshot_json TEXT NOT NULL,
        tax_snapshot_json TEXT NOT NULL,
        commission_snapshot_json TEXT NOT NULL,
        cancellation_policy_json TEXT NOT NULL,
        payment_status TEXT NOT NULL,
        status TEXT NOT NULL,
        refund_amount_paise INTEGER NOT NULL DEFAULT 0,
        deposit_status TEXT NOT NULL DEFAULT 'held',
        deposit_deducted_paise INTEGER NOT NULL DEFAULT 0,
        late_return_hours INTEGER NOT NULL DEFAULT 0,
        late_return_fee_paise INTEGER NOT NULL DEFAULT 0,
        damage_fee_paise INTEGER NOT NULL DEFAULT 0,
        extension_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_bookings_vehicle_dates ON bookings(vehicle_id, start_date, end_date);
      CREATE INDEX IF NOT EXISTS idx_bookings_dealer ON bookings(dealer_id);
      CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings(customer_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_customer_idem ON bookings(customer_id, idempotency_key);

      CREATE TABLE IF NOT EXISTS booking_inspections (
        id TEXT PRIMARY KEY,
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        stage TEXT NOT NULL CHECK(stage IN ('pickup', 'return')),
        odometer_km INTEGER NOT NULL,
        fuel_or_battery_percent INTEGER NOT NULL,
        condition_notes TEXT NOT NULL DEFAULT '',
        damage_detected INTEGER NOT NULL DEFAULT 0,
        photo_document_ids_json TEXT NOT NULL DEFAULT '[]',
        recorded_by_id TEXT NOT NULL,
        recorded_by_name TEXT NOT NULL,
        recorded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS booking_incidents (
        id TEXT PRIMARY KEY,
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        booking_reference TEXT NOT NULL,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        reported_by_id TEXT NOT NULL,
        reported_by_name TEXT NOT NULL,
        type TEXT NOT NULL,
        severity TEXT NOT NULL,
        description TEXT NOT NULL,
        location TEXT NOT NULL DEFAULT '',
        estimated_cost_paise INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS booking_events (
        id TEXT PRIMARY KEY,
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        event_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        invoice_number TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL CHECK(type IN ('invoice', 'credit_note')),
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        booking_reference TEXT NOT NULL,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        customer_id TEXT NOT NULL REFERENCES users(id),
        taxable_amount_paise INTEGER NOT NULL,
        cgst_paise INTEGER NOT NULL,
        sgst_paise INTEGER NOT NULL,
        igst_paise INTEGER NOT NULL,
        cess_paise INTEGER NOT NULL DEFAULT 0,
        total_tax_paise INTEGER NOT NULL,
        security_deposit_paise INTEGER NOT NULL DEFAULT 0,
        total_amount_paise INTEGER NOT NULL,
        service_classification TEXT NOT NULL,
        supply_type TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        issued_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS payment_transactions (
        id TEXT PRIMARY KEY,
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        booking_reference TEXT NOT NULL,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        customer_id TEXT NOT NULL REFERENCES users(id),
        provider TEXT NOT NULL,
        provider_order_id TEXT NOT NULL,
        provider_payment_id TEXT,
        method TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'INR',
        status TEXT NOT NULL,
        mode TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS processed_webhook_events (
        event_id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS refunds (
        id TEXT PRIMARY KEY,
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        booking_reference TEXT NOT NULL,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        customer_id TEXT NOT NULL REFERENCES users(id),
        amount_paise INTEGER NOT NULL,
        reason TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'partial',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settlements (
        id TEXT PRIMARY KEY,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        period_label TEXT NOT NULL,
        gross_rental_paise INTEGER NOT NULL,
        commission_paise INTEGER NOT NULL,
        refund_deductions_paise INTEGER NOT NULL,
        net_payable_paise INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        reference_utr TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        paid_at TEXT
      );

      CREATE TABLE IF NOT EXISTS ledger_entries (
        id TEXT PRIMARY KEY,
        booking_id TEXT,
        booking_reference TEXT,
        dealer_id TEXT,
        customer_id TEXT,
        entry_type TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('debit', 'credit')),
        amount_paise INTEGER NOT NULL,
        currency TEXT NOT NULL DEFAULT 'INR',
        description TEXT NOT NULL,
        reference_id TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS disputes (
        id TEXT PRIMARY KEY,
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        booking_reference TEXT NOT NULL,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        customer_id TEXT NOT NULL REFERENCES users(id),
        reason TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        resolution_notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customer_documents (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        doc_type TEXT NOT NULL,
        document_number_enc TEXT NOT NULL DEFAULT '',
        document_number_masked TEXT NOT NULL DEFAULT '',
        expiry_date TEXT,
        storage_key TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        reviewer_id TEXT,
        reviewer_name TEXT,
        review_notes TEXT NOT NULL DEFAULT '',
        reviewed_at TEXT,
        retention_until TEXT NOT NULL,
        uploaded_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS stored_media (
        id TEXT PRIMARY KEY,
        owner_user_id TEXT NOT NULL,
        dealer_id TEXT,
        booking_id TEXT,
        storage_key TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        purpose TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        channel TEXT NOT NULL,
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        delivery_status TEXT NOT NULL,
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS support_tickets (
        id TEXT PRIMARY KEY,
        reference TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL REFERENCES users(id),
        user_name TEXT NOT NULL,
        dealer_id TEXT,
        booking_id TEXT,
        booking_reference TEXT,
        category TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'normal',
        subject TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS support_messages (
        id TEXT PRIMARY KEY,
        ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        sender_role TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        summary TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      1,
      'initial_india_production_schema',
      new Date().toISOString()
    );
  }

  if (!applied.has(2)) {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_users_dealer ON users(dealer_id);
      CREATE INDEX IF NOT EXISTS idx_vehicles_city_status ON vehicles(city_id, status);
      CREATE INDEX IF NOT EXISTS idx_vehicles_dealer ON vehicles(dealer_id);
      CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
      CREATE INDEX IF NOT EXISTS idx_assignments_dealer_status ON city_dealer_assignments(dealer_id, status);
      CREATE INDEX IF NOT EXISTS idx_payments_booking ON payment_transactions(booking_id);
      CREATE INDEX IF NOT EXISTS idx_payments_order ON payment_transactions(provider_order_id);
      CREATE INDEX IF NOT EXISTS idx_ledger_booking ON ledger_entries(booking_id);
      CREATE INDEX IF NOT EXISTS idx_ledger_dealer ON ledger_entries(dealer_id);
      CREATE INDEX IF NOT EXISTS idx_invoices_booking ON invoices(booking_id);
      CREATE INDEX IF NOT EXISTS idx_customer_docs_user_status ON customer_documents(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_vehicle_docs_vehicle_expiry ON vehicle_documents(vehicle_id, expiry_date);
      CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read);
      CREATE INDEX IF NOT EXISTS idx_support_tickets_dealer_status ON support_tickets(dealer_id, status);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
      CREATE INDEX IF NOT EXISTS idx_otp_user ON otp_verifications(user_id);
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      2,
      'production_query_indexes',
      new Date().toISOString()
    );
  }

  if (!applied.has(3)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS manual_upi_submissions (
        id TEXT PRIMARY KEY,
        booking_id TEXT NOT NULL REFERENCES bookings(id),
        booking_reference TEXT NOT NULL,
        dealer_id TEXT NOT NULL REFERENCES dealers(id),
        customer_id TEXT NOT NULL REFERENCES users(id),
        payment_reference TEXT NOT NULL,
        upi_utr TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        proof_media_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('submitted', 'verified', 'rejected')),
        notes TEXT NOT NULL DEFAULT '',
        submitted_at TEXT NOT NULL,
        reviewed_by_id TEXT,
        reviewed_by_name TEXT,
        reviewed_at TEXT,
        rejection_reason TEXT NOT NULL DEFAULT ''
      );

      CREATE INDEX IF NOT EXISTS idx_upi_sub_booking ON manual_upi_submissions(booking_id);
      CREATE INDEX IF NOT EXISTS idx_upi_sub_dealer_status ON manual_upi_submissions(dealer_id, status);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_upi_sub_utr_active
        ON manual_upi_submissions(upi_utr)
        WHERE status IN ('submitted', 'verified');

      CREATE TABLE IF NOT EXISTS push_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL UNIQUE,
        platform TEXT NOT NULL DEFAULT 'web',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      3,
      'manual_upi_and_push_tokens',
      new Date().toISOString()
    );
  }

  if (!applied.has(4)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS contact_messages (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        subject TEXT NOT NULL,
        message TEXT NOT NULL,
        email_status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      4,
      'contact_messages',
      new Date().toISOString()
    );
  }

  if (!applied.has(5)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS dealer_offers (
        id TEXT PRIMARY KEY,
        dealer_id TEXT NOT NULL REFERENCES dealers(id) ON DELETE CASCADE,
        dealer_name TEXT NOT NULL,
        city_id TEXT REFERENCES cities(id) ON DELETE SET NULL,
        city_name TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        badge_text TEXT NOT NULL DEFAULT 'OFFER',
        promo_code TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_dealer_offers_active ON dealer_offers(active, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dealer_offers_dealer ON dealer_offers(dealer_id);
    `);

    db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
      5,
      'dealer_offers',
      new Date().toISOString()
    );
  }
}

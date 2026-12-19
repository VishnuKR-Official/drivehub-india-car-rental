# DriveHub — Production Readiness & Commercial Migration Guide

> **Important:** The current Render Free + SQLite (`node:sqlite`) + `manual_sandbox` / Razorpay Test Mode deployment is designed for **academic demonstration only**. Do **not** use this setup for real customers, real KYC documents, or real money without completing the upgrades below.

---

## 1. Current vs. Commercial Production Architecture

### A. Database: SQLite (`node:sqlite`) → Managed PostgreSQL
- **Current Limitation**: SQLite is single-file, single-writer, and requires a single backend instance. Render Free's filesystem is **ephemeral** (data wipes on sleep/redeploy).
- **Recommended Replacement**: Managed PostgreSQL (**Render PostgreSQL**, **Supabase**, or **Neon**).
  - **Render PostgreSQL**: Tightest integration with Render Web Services, automated daily backups, predictable fixed monthly pricing.
  - **Supabase**: PostgreSQL + built-in Auth/Storage ecosystem, generous free tier for early staging, connection pooling via Supavisor.
  - **Neon**: Serverless branching + autoscaling, good for variable traffic, requires attention to cold-start latency on free tier.
- **Migration Strategy**:
  1. Introduce `pg` / `postgres` driver or Drizzle/Prisma behind the existing `DriveHubStore` interface in `server/store.ts` using `DATABASE_URL`.
  2. Preserve `idx_unique_active_city_assignment` (`UNIQUE(city_id) WHERE status = 'active'`) and `SELECT ... FOR UPDATE` / `SERIALIZABLE` transactions for concurrent booking locks.
  3. Export existing SQLite data via `VACUUM INTO` → transform to PostgreSQL SQL/CSV → verify row counts and foreign keys → cut over with rollback snapshot retained.

### B. File & Document Storage: Local Disk → Private Object Storage
- **Current Limitation**: Customer Driving Licences, PAN/GSTIN proofs, and inspection photos are stored in `uploads/` on local disk (ephemeral on Render Free).
- **Recommended Replacement**: Private Object Storage (**Amazon S3**, **Cloudflare R2**, or **Supabase Storage**).
  - **Cloudflare R2**: S3-compatible API with **zero egress fees** (cost-effective for image-heavy fleet/inspection media).
  - **Amazon S3**: Industry-standard KMS encryption, lifecycle rules, and IAM policies (egress fees apply).
  - **Supabase Storage**: Convenient if already using Supabase PostgreSQL.
- **Security Requirements**:
  - Keep buckets **100% private** (no public URLs for KYC documents).
  - Serve documents via short-lived **pre-signed URLs** (e.g., 60s expiry) or authenticated backend proxy after verifying ownership/dealer-booking relationship.
  - Enable server-side encryption (SSE-KMS/AES-256), malware scanning on upload, and automated retention/deletion policies.

### C. Hosting & Deployment: Render Free → Persistent Multi-Tier Production
- **Render Free Limitations**: Ephemeral disk, 512 MB RAM, 0.1 CPU, 15-minute idle sleep (30–50s cold start).
- **Recommended Production Setup**:
  - **Compute**: Render Standard/Pro (or AWS ECS / Cloud Run / Fly.io) with `minInstances >= 2` across availability zones (once migrated to PostgreSQL + S3/R2).
  - **TLS & Edge**: Cloudflare or platform-managed HTTPS, WAF rate limiting, and DDoS protection.

### D. Payment Gateway & Marketplace Dealer Settlements
- **Standard Razorpay PG Limitation**: Standard Razorpay collects all funds into **one** merchant account and does **not** automatically split funds between independent dealers.
- **Marketplace Settlement Options**:
  1. **Razorpay Route**: Linked accounts per dealer, KYC onboarding, automated transfer/commission split APIs.
  2. **Cashfree Easy Split**: Vendor onboarding + split settlement APIs.
- **Compliance & Accounting**:
  - Neither provider guarantees onboarding approval; both require business registration, GSTIN, bank verification, and compliance review.
  - Keep **payment confirmation** (`paid`) and **dealer settlement** (`pending` → `paid` via `reference_utr`) strictly separated in `ledger_entries`.
  - Implement automated daily payout/webhook reconciliation and chargeback/dispute evidence workflows.

### E. Scalability & Background Processing
- When traffic exceeds a single process, add **Redis + BullMQ** (or managed queues) for:
  - Expiring stale `booking_holds` (`holdExpiryMinutes`).
  - Retrying failed Resend emails, FCM pushes, and Razorpay webhook reconciliations.
  - Scheduled pickup/return reminders and document expiry alerts.

### F. Notifications (Resend, FCM, SMS)
- **Resend**: Verify custom domain SPF/DKIM/DMARC records; upgrade from the 3,000/month free tier before scaling.
- **FCM**: Configure Firebase project service account, handle token refresh (`POST /api/notifications/push-token`), and prune `NotRegistered` tokens.
- **Indian DLT SMS**: Register Principal Entity + Header + Templates on a DLT portal (e.g., Airtel/Jio/Vodafone) before enabling `SMS_PROVIDER_KEY` (MSG91/Gupshup/Kaleyra).

### G. Security, Legal & Compliance Checklist
*(Items marked **[Legal/Tax Review]** require qualified Indian legal, CA/GST, or compliance counsel.)*
- [ ] HTTPS-only + HSTS, `HttpOnly` `SameSite=Lax/Strict` refresh cookies, MFA for `SUPER_ADMIN` and `DEALER_OWNER`.
- [ ] Redis-backed distributed rate limiting & brute-force lockout.
- [ ] Key rotation procedure for `DOCUMENT_ENCRYPTION_KEY` (re-encrypting `dl_number_enc`, `gstin_enc`, `pan_enc`, `bank_account_enc`).
- [ ] **[Legal/Tax Review]** India DPDP Act (Digital Personal Data Protection Act) consent, privacy policy, data retention & deletion workflows.
- [ ] **[Legal/Tax Review]** GST SAC 996601 invoicing, CGST/SGST vs IGST rules, TCS/TDS e-commerce operator obligations.
- [ ] **[Legal/Tax Review]** Commercial self-drive ("Black-on-Yellow" rent-a-cab permit) compliance, dealer contracts, insurance & accident liability terms.

### H. Monitoring & Disaster Recovery
- Connect `ERROR_WEBHOOK_URL` or Sentry for 5xx alerting, external uptime checks (`/api/ready` every 60s), automated PostgreSQL PITR + off-site encrypted backups, and quarterly restore drills.

---

## 2. 5-Phase Commercial Migration Roadmap

1. **Phase 1 — Academic Demo (Current)**: Render Free + SQLite (`/tmp/drivehub.sqlite`) + `manual_sandbox` / Razorpay Test Mode.
2. **Phase 2 — Persistent Infrastructure**: Managed PostgreSQL + S3/R2 private object storage + paid always-on compute.
3. **Phase 3 — Real Payments**: Razorpay Live KYC approval + live keys + production webhook reconciliation.
4. **Phase 4 — Marketplace Settlements**: Razorpay Route / Cashfree Easy Split dealer sub-merchant onboarding + automated commission splits.
5. **Phase 5 — Scale & Operational Maturity**: Redis/BullMQ workers, multi-instance autoscaling, MFA, Sentry, DPDP/GST audit, and automated DR drills.

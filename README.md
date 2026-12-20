# DriveHub India — Multi-City Car Rental Marketplace

DriveHub is a full-stack, India-first multi-city self-drive car rental marketplace built with React 19, Vite 8, Tailwind CSS 4, Express 4, and transactional SQLite (WAL mode via Node's built-in `node:sqlite`).

## Live Deployment (Academic Demo)

- **Live Application:** **https://drivehub-india.onrender.com**
- **Health Check:** `https://drivehub-india.onrender.com/api/health`
- **Readiness Check:** `https://drivehub-india.onrender.com/api/ready`

> **Note:** Hosted on Render Free Tier (ephemeral filesystem). If the app has been idle for 15 minutes, the first request may take ~30–50 seconds to wake up.

## What Needs to Be Updated for Real-World Business Use

This repository is currently configured as an **academic / portfolio demonstration**. The core application, role-based access control, city-exclusive dealer logic, GST billing, and payment/notification abstractions are already built — you **only need to update these specific areas** to operate it as a real-world commercial business:

1. **Database (`SQLite` → `Managed PostgreSQL`)**: Replace single-node `node:sqlite` with managed PostgreSQL (e.g., Render PostgreSQL, Supabase, or Neon) for multi-instance scaling, connection pooling, and automated point-in-time recovery.
2. **KYC & Vehicle Document Storage (`Local Disk` → `Private Object Storage`)**: Move `uploads/` (driving licences, RC, insurance, inspection photos) from local filesystem to private cloud storage (Amazon S3, Cloudflare R2, or Supabase Storage) served via short-lived signed URLs.
3. **Hosting (`Render Free` → `Persistent Production Hosting`)**: Move off Render Free (which sleeps after 15 min and resets ephemeral disk on redeploy) to persistent hosting with custom domain, automated backups, and uptime/error monitoring (`ERROR_WEBHOOK_URL`).
4. **Live Payments & Marketplace Settlements (`Test Mode` → `Live KYC-Approved Gateway + Split Payouts`)**: Replace Razorpay Test Mode / `manual_sandbox` with live merchant credentials and integrate a regulated split-settlement provider (such as **Razorpay Route** or **Cashfree Easy Split**) for automated dealer payouts.
5. **Production Notifications (`Email / SMS / Push`)**: Add a verified domain with `RESEND_API_KEY` (or SMTP), connect an Indian DLT-compliant SMS provider (`SMS_PROVIDER_KEY`), and supply live Firebase credentials (`PUSH_PROVIDER_KEY`).
6. **Security, Legal & Compliance Review**: Enable MFA for Super Admin/Dealer accounts, keep `SUPER_ADMIN_PASSCODE` / demo preview auth disabled in production, and obtain legal/tax review for GST invoices, DPDP privacy compliance, dealer contracts, and rental insurance terms.

For the full migration checklist and provider comparisons, see [DRIVEHUB_PRODUCTION_READINESS_AND_MIGRATION_GUIDE.md](./DRIVEHUB_PRODUCTION_READINESS_AND_MIGRATION_GUIDE.md).

## Architecture Overview

- **Frontend (`src/`)**: React 19 + TypeScript + Vite 8 + Tailwind CSS 4 SPA.
  - Customer booking flow, pan-India city hub selector, GST-compliant pricing breakdown (CGST/SGST vs IGST), KYC document upload, and booking lifecycle management.
  - Dealer Console (fleet, compliance documents, maintenance logs, pickup/return inspections, incidents, KYC review, finance/ledger/settlements, staff RBAC).
  - Super Admin Console (city-exclusive dealer assignments enforced at the DB level, dealer verification, GST tax rules, state policies, disputes, refunds, settlements, audit logs, and database backups).
- **Backend (`server.ts`, `server/`)**: Express 4 API server with:
  - HMAC-signed Bearer access tokens + rotating refresh tokens persisted in SQLite.
  - AES-256-GCM field-level encryption for sensitive PII/financial identifiers (Driving Licence, PAN, GSTIN, bank account numbers) and magic-byte-validated local file uploads.
  - Razorpay order creation, checkout signature verification, raw-body HMAC-SHA256 webhook verification, idempotent webhook deduplication, and refund handling.
  - Sliding-window rate limiting, strict origin-allowlisted CORS, security headers, and structured redacted JSON logging.
- **Database (`server/db.ts`, `server/store.ts`)**: Embedded `node:sqlite` in WAL mode (`DRIVEHUB_SQLITE_PATH`, default `./data/drivehub.sqlite`) with `BEGIN IMMEDIATE` transactions, schema migrations (`schema_migrations` v1 & v2), and `VACUUM INTO` backups.

## Prerequisites

- **Node.js 22.5+** (required for built-in `node:sqlite`; tested on Node 25.x)
- **npm 10+**

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env` (or generate cryptographic secrets for `SESSION_SECRET` and `DOCUMENT_ENCRYPTION_KEY`). Never commit `.env` to Git.
   ```bash
   cp .env.example .env
   ```
   See [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) for the complete variable reference.
3. **Run database migrations (optional, also runs automatically at startup):**
   ```bash
   npm run db:migrate
   ```
4. **Start development server (Express API + Vite middleware on port 3000):**
   ```bash
   npm run dev
   ```

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express + Vite dev server on `http://localhost:3000` |
| `npm run build` | Build React SPA (`dist/`) and bundle backend (`dist/server.mjs`) |
| `npm run build:client` | Build frontend only (`dist/`) |
| `npm run build:server` | Bundle backend only (`dist/server.mjs`) |
| `npm start` | Start compiled production server (`node dist/server.mjs`) |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Alias for `tsc --noEmit` |
| `npm test` | Run automated API, concurrency, security, and webhook test suite |
| `npm run db:migrate` | Apply SQLite schema migrations (`v1` + `v2`) |
| `npm run db:backup` | Create a consistent WAL-checkpointed SQLite backup snapshot |

## Documentation

- [DRIVEHUB_DEPLOYMENT_GUIDE.md](./DRIVEHUB_DEPLOYMENT_GUIDE.md) — Quick-start local & Render deployment guide.
- [RAZORPAY_TEST_MODE_SETUP.md](./RAZORPAY_TEST_MODE_SETUP.md) — Razorpay Test Mode & webhook configuration.
- [ORACLE_CLOUD_DEPLOYMENT.md](./ORACLE_CLOUD_DEPLOYMENT.md) — Zero-cost Oracle Cloud Always Free VM deployment guide.
- [DRIVEHUB_PRODUCTION_READINESS_AND_MIGRATION_GUIDE.md](./DRIVEHUB_PRODUCTION_READINESS_AND_MIGRATION_GUIDE.md) — Commercial migration roadmap (PostgreSQL, S3/R2, Razorpay Route).
- [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) — Complete environment variable specification & validation rules.

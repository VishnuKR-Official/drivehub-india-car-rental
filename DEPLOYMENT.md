# DriveHub Deployment Guide

This guide matches the exact scripts, structure, and database engine in this repository.

## 1. Repository & Database Architecture

- **Frontend**: React 19 + Vite 8 + Tailwind CSS 4 (`src/`, built to `dist/`)
- **Backend**: Express 4 + TypeScript (`server.ts`, `server/`, bundled to `dist/server.mjs`)
- **Database**: **Embedded transactional SQLite in WAL mode (`node:sqlite`, Node 22+)**.
  - **Does this repository use MongoDB?** **No.** There is no `mongodb` or `mongoose` dependency or MongoDB connection anywhere in the codebase. The orphaned `data/drivehub-db.json` artifact has been removed.
  - Default DB file: `data/drivehub.sqlite` (configurable via `DRIVEHUB_SQLITE_PATH`).
  - Uploaded KYC / inspection files are saved under `<dirname(DRIVEHUB_SQLITE_PATH)>/uploads/`.
  - Backups are saved under `<dirname(DRIVEHUB_SQLITE_PATH)>/backups/`.
  - Because SQLite is file-based, run **one backend instance** with a **persistent disk** in production. To scale horizontally across multiple instances later, migrate persistence to a hosted relational database (e.g., PostgreSQL via `DATABASE_URL`).

### Honest External Integration Status

No third-party live services are pre-connected until you provide real credentials and verify them end-to-end:

| Integration | Status Without Credentials | Required Env Vars |
| --- | --- | --- |
| Razorpay payments | Sandbox order flow only | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| Mobile SMS OTP | Sandbox code response (no SMS sent) | `SMS_PROVIDER_KEY` |
| Email (SMTP) | Recorded internally (no email sent) | `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` |
| Push notifications | Recorded internally (no push sent) | `PUSH_PROVIDER_KEY` |
| Error alert webhook | Structured JSON logs only | `ERROR_WEBHOOK_URL` (HTTPS only, private IPs blocked) |

---

## 2. Exact Project Scripts

From `package.json`:

```bash
# Development (Express + Vite middleware on port 3000)
npm run dev

# Build both React SPA (dist/) and bundled Node server (dist/server.mjs)
npm run build

# Build frontend only (e.g. Vercel)
npm run build:client

# Build backend only
npm run build:server

# Start compiled production server
npm start

# Type-check / lint
npm run lint
npm run typecheck

# Run automated API & security test suite
npm test

# Run idempotent SQLite schema migrations (v1 + v2 query indexes)
npm run db:migrate

# Create a consistent WAL-checkpointed SQLite backup snapshot
npm run db:backup
```

> Note: This repository ships `bun.lock` rather than `package-lock.json`. On CI/CD hosts using npm, use `npm install --include=dev` (or generate and commit `package-lock.json` locally if you prefer `npm ci`).

---

## 3. Environment Separation

Copy `.env.example` to `.env` for local development (never commit `.env`).

| Variable | Development | Staging | Production |
| --- | --- | --- | --- |
| `NODE_ENV` | `development` | `production` | `production` |
| `APP_ENV` | `development` | `staging` | `production` |
| `PORT` | `3000` | `3000` (or host-assigned) | Host-assigned |
| `TRUST_PROXY` | `0` | `1` | `1` |
| `DRIVEHUB_SQLITE_PATH` | `./data/drivehub.sqlite` | `/var/data/drivehub-staging.sqlite` | `/var/data/drivehub.sqlite` |
| `APP_URL` | `http://localhost:3000` | `https://staging.example.in` | `https://app.example.in` |
| `CORS_ALLOWED_ORIGINS` | Leave blank (dev only) | `https://staging.example.in` | `https://app.example.in` |
| `VITE_API_BASE_URL` | Leave blank (same-origin) | `https://api-staging.example.in` (if split) | `https://api.example.in` (if split) |
| `SESSION_SECRET` | Random local string | Unique 64-char hex secret | Unique 64-char hex secret |
| `DOCUMENT_ENCRYPTION_KEY` | Random local string | Unique 64-char hex secret | Unique 64-char hex secret |
| `SUPER_ADMIN_PASSCODE` | Set strong passcode | Unique strong passcode | Unique strong passcode |

Generate strong secrets locally:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Important security rule: **never** prefix backend secrets (`SESSION_SECRET`, `DOCUMENT_ENCRYPTION_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SUPER_ADMIN_PASSCODE`, `SMTP_PASS`) with `VITE_`. Only `VITE_API_BASE_URL` is read by frontend code.

---

## 4. GitHub Hygiene Before Pushing

`.gitignore` excludes `.env*` (except `.env.example`), `data/`, `*.sqlite`, `*.sqlite-wal`, `*.sqlite-shm`, `uploads/`, `backups/`, and `dist/`.

Verify before committing:

```bash
git status
git ls-files | grep -E '(\.env$|\.sqlite|data/drivehub|uploads/|backups/)' || echo "OK: no secrets or data files tracked"
```

---

## 5. Deployment Option A — Render Single Service (Recommended for SQLite)

Serves both the React SPA (`dist/`) and the Express API (`dist/server.mjs`) from one Node 22+ web service with a persistent disk at `/var/data`.

1. Push the repository to GitHub.
2. In Render Dashboard, choose **New → Blueprint** and select this repository. Render reads `/render.yaml`.
3. Confirm Node runtime uses Node 22+ (set `NODE_VERSION=22` if your Render account defaults lower, because `node:sqlite` requires Node 22.5+).
4. Fill in every `sync: false` secret variable in Render Environment:
   - `APP_URL` (e.g., `https://drivehub-india.onrender.com`)
   - `CORS_ALLOWED_ORIGINS` (exact origin(s), comma-separated, no trailing slash)
   - `SESSION_SECRET`
   - `DOCUMENT_ENCRYPTION_KEY`
   - `SUPER_ADMIN_PASSCODE`
   - Optional live providers: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SMS_PROVIDER_KEY`, `SMTP_*`, `PUSH_PROVIDER_KEY`, `ERROR_WEBHOOK_URL`
5. Deploy. Render runs:
   - Build: `npm install --include=dev && npm run build`
   - Start: `npm start`
   - Health/Readiness probe: `GET /api/ready`
6. After first boot, verify:
   - `GET https://<your-domain>/api/health` → `200`, `databaseEngine: "sqlite_wal"`
   - `GET https://<your-domain>/api/ready` → `200`, `schemaVersion: 2`, `uploadsWritable: true`
   - Claim Super Admin immediately with `SUPER_ADMIN_PASSCODE` before sharing the public URL.

---

## 6. Deployment Option B — Split Hosting (Render API + Vercel Frontend)

1. Deploy the backend on Render using steps 1–6 above.
   - Set `CORS_ALLOWED_ORIGINS` on Render to your exact Vercel domain (e.g., `https://drivehub.vercel.app`).
2. Import the same GitHub repository into Vercel. Vercel reads `/vercel.json`:
   - Build Command: `npm run build:client`
   - Output Directory: `dist`
3. In Vercel Project Settings → Environment Variables, add:
   - `VITE_API_BASE_URL=https://<your-render-api-domain>` (no trailing slash)
4. Redeploy Vercel so Vite bakes `VITE_API_BASE_URL` into the bundle.
5. Note: When `dist/` is absent on a backend-only deployment, `GET /` on the API server returns a small JSON status payload rather than crashing.

---

## 7. Razorpay Webhook Setup (When Live Keys Are Added)

1. In Razorpay Dashboard → **Settings → Webhooks**, add:
   - URL: `https://<your-api-domain>/api/payments/razorpay/webhook`
   - Secret: exact value of `RAZORPAY_WEBHOOK_SECRET`
   - Events: `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`
2. The endpoint verifies the raw request body HMAC-SHA256 (`x-razorpay-signature`) and deduplicates replays by `x-razorpay-event-id`.

---

## 8. Health Checks, Logging & Diagnostics

- `GET /api/health` — Liveness + SQLite ping (`200` healthy / `503` unhealthy), includes `uptimeSeconds`.
- `GET /api/ready` — Readiness probe checking DB connectivity, `schemaVersion` (`2`), `uploadsWritable`, environment, and honest integration flags.
- Every response includes `X-Request-Id` for correlating structured JSON server logs (bodies, tokens, passwords, and personal IDs are never logged).
- On boot in production (`NODE_ENV=production` or `APP_ENV=production`), `server/config.ts` **fails fast** if mandatory secrets (`SESSION_SECRET` >= 32 chars, `DOCUMENT_ENCRYPTION_KEY` >= 16 chars) or invalid configuration (e.g., wildcard `*` in `CORS_ALLOWED_ORIGINS`, partial Razorpay keys) are detected, and logs warnings for optional integrations (`SUPER_ADMIN_PASSCODE`, `DEALER_ADMIN_PASSCODE`, Razorpay, SMTP, SMS, Push) — without ever logging any secret values.

---

## 9. Backup, Recovery & Rollback

### Creating Backups

Run manually (locally or in Render Shell) or via a Render Cron Job pointing at the same disk/path:

```bash
npm run db:backup
```

This checkpoints the WAL file (`PRAGMA wal_checkpoint(TRUNCATE)`) and writes a consistent snapshot to `<dirname(DRIVEHUB_SQLITE_PATH)>/backups/drivehub-backup-<timestamp>.sqlite`. Super Admins can also trigger a backup via `POST /api/admin/backup`.

Recommended schedule: daily automated snapshots copied off-instance (e.g., encrypted object storage) plus a manual snapshot before every major upgrade. Also back up `<dirname(DRIVEHUB_SQLITE_PATH)>/uploads/` alongside the database.

### Restoring from a Backup

1. Stop the web service (so no process holds locks on the SQLite file).
2. Move the existing files aside:
   ```bash
   mv /var/data/drivehub.sqlite /var/data/drivehub.sqlite.broken
   rm -f /var/data/drivehub.sqlite-wal /var/data/drivehub.sqlite-shm
   ```
3. Copy the verified backup into place:
   ```bash
   cp /var/data/backups/drivehub-backup-<timestamp>.sqlite /var/data/drivehub.sqlite
   ```
4. Start the service and confirm `GET /api/ready` returns `200` with `schemaVersion: 2`.

### Application Rollback

- **Render**: Open the service → **Events / Deploys** → select the last known good deploy → **Rollback to this deploy**.
- **Vercel**: Open **Deployments** → select the previous production deployment → **Promote to Production**.
- **Schema compatibility**: Migrations (`schema_migrations` v1 → v2) are additive only (new indexes in v2). Rolling back application code across v2 requires no destructive DB changes. If restoring an older snapshot before a breaking change, follow the restore procedure above.

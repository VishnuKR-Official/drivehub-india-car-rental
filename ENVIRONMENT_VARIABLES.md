# DriveHub India — Environment Variables Reference

This document catalogs every environment variable referenced by the DriveHub application, its validation rules, and how it differs between local development and production.

> **Security Rule:** Only variables prefixed with `VITE_` are bundled into the browser client. **Never** prefix secrets (`SESSION_SECRET`, `DOCUMENT_ENCRYPTION_KEY`, `RESEND_API_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SUPER_ADMIN_PASSCODE`, `SMTP_PASS`, `SMS_PROVIDER_KEY`, `PUSH_PROVIDER_KEY`) with `VITE_`.

---

## Complete Environment Variable Table

| Variable | Purpose | Required / Optional | Example Format (No Real Secrets) | Where to Obtain | Scope | Dev vs Production |
| --- | --- | --- | --- | --- | --- | --- |
| `NODE_ENV` | Node.js runtime mode (`development` or `production`) | Required | `production` | Set by developer / hosting platform | Backend | `development` locally; `production` in staging/prod |
| `APP_ENV` | Logical deployment tier (`development`, `staging`, `production`) | Required | `production` | Set by developer / hosting platform | Backend | `development` locally; `staging` or `production` on host |
| `PORT` | HTTP port Express listens on | Optional (default `3000`) | `3000` | Injected automatically by Render/Cloud Run | Backend | `3000` locally; platform-assigned in prod |
| `APP_URL` | Public origin URL for CORS and self-referential links | Optional (dev), Recommended (prod) | `https://app.drivehub.in` | Your custom domain or hosting service URL | Backend | `http://localhost:3000` locally; `https://...` in prod |
| `VITE_API_BASE_URL` | Base URL for frontend API requests when split-hosted | Optional | `https://api.drivehub.in` | Your backend service URL (Render/Cloud Run) | Frontend (public) | Blank locally (same-origin); set on Vercel if split-hosted |
| `CORS_ALLOWED_ORIGINS` | Comma-separated allowlist of browser origins (never `*`) | Optional (dev), Required if cross-origin in prod | `https://app.drivehub.in,https://www.drivehub.in` | Your frontend domain(s) | Backend | Blank locally; exact `https://` origin(s) in prod |
| `TRUST_PROXY` | Trusted reverse-proxy hop count (`true`, `false`, or integer) | Optional (defaults to `1` in prod) | `1` | Infrastructure topology (1 hop behind Render/Nginx/Cloudflare) | Backend | `0` locally; `1` behind managed reverse proxy |
| `DRIVEHUB_SQLITE_PATH` | File path for transactional SQLite WAL database | Optional (default `./data/drivehub.sqlite`) | `/var/data/drivehub.sqlite` | Persistent disk mount path on host | Backend | `./data/drivehub.sqlite` locally; persistent disk path in prod |
| `DATABASE_URL` | Reserved for future PostgreSQL horizontal scaling | **Unused** (do not configure) | `postgresql://user:pass@host:5432/drivehub` | Managed PostgreSQL provider (future migration only) | Backend | Leave unset; current runtime uses `node:sqlite` WAL |
| `SESSION_SECRET` | HMAC-SHA256 key signing Bearer access tokens | **Required in prod** (32+ chars) | `<64-char-hex-string>` | Generate locally via `crypto.randomBytes(32).toString('hex')` | Backend | Locally generated in `.env`; unique secret in host secret manager |
| `DOCUMENT_ENCRYPTION_KEY` | Passphrase hashed with SHA-256 for AES-256-GCM field encryption (DL, PAN, GSTIN, bank details) | **Required in prod** (16+ chars) | `<64-char-hex-string>` | Generate locally via `crypto.randomBytes(32).toString('hex')` | Backend | Locally generated in `.env`; unique & backed up in prod |
| `SUPER_ADMIN_PASSCODE` | One-time initial setup passcode for claiming Super Admin (`POST /api/auth/super-admin-claim`) | Optional (recommended for first-run) | `<24-char-random-token>` | Generate locally via `crypto.randomBytes(18).toString('base64url')` | Backend | Set in `.env` locally; set in prod secret manager (disabled automatically once claimed) |
| `PAYMENT_PROVIDER` | Active payment adapter (`manual_sandbox`, `manual_upi`, or `razorpay`) | Optional (default `manual_sandbox`) | `manual_upi` | Application configuration | Backend | `manual_sandbox` locally; `manual_upi` (zero-cost) or `razorpay` in prod |
| `RAZORPAY_KEY_ID` | Razorpay API Key ID (`rzp_test_...` or `rzp_live_...`) | Optional (sandbox if unset), Required for live Razorpay | `rzp_test_1234567890abcd` | Razorpay Dashboard → Account & Settings → API Keys | Backend (public key returned by `/api/auth/state`) | Blank when using `manual_upi`; `rzp_test_...` / `rzp_live_...` for Razorpay |
| `RAZORPAY_KEY_SECRET` | Razorpay API Key Secret for order creation, checkout signature & refunds | Required if `RAZORPAY_KEY_ID` is set | `<razorpay-secret>` | Razorpay Dashboard → Account & Settings → API Keys | Backend | Blank in sandbox/`manual_upi`; secret in prod |
| `RAZORPAY_WEBHOOK_SECRET` | HMAC-SHA256 secret for verifying raw-body Razorpay webhooks | Required for Razorpay webhook processing | `<razorpay-webhook-secret>` | Razorpay Dashboard → Settings → Webhooks | Backend | Blank in sandbox/`manual_upi`; unique webhook secret per env |
| `EMAIL_PROVIDER` | Transactional email transport (`resend` or `smtp`) | Optional (default `resend`) | `resend` | Application configuration | Backend | `resend` (free tier: 3,000/mo, 100/day) |
| `RESEND_API_KEY` | Resend API key for transactional emails (password reset, booking receipts) | Required when `EMAIL_PROVIDER=resend` | `re_xxxxxxxxx` | Resend Dashboard → API Keys | Backend | Blank locally (`configuration_required`); Resend key in prod |
| `EMAIL_FROM` | Verified sender email address for Resend | Required when `EMAIL_PROVIDER=resend` | `DriveHub <noreply@drivehub.in>` | Resend Dashboard → Domains | Backend | Blank locally; verified domain sender in prod |
| `SMTP_HOST` | SMTP server hostname (when `EMAIL_PROVIDER=smtp`) | Optional | `smtp.example.com` | Email provider SMTP settings | Backend | Blank when using Resend |
| `SMTP_USER` | SMTP authentication username | Required if `SMTP_HOST` is set | `apikey` | Email provider SMTP credentials | Backend | Blank when using Resend |
| `SMTP_PASS` | SMTP authentication password / API token | Required if `SMTP_HOST` is set | `<smtp-password-or-token>` | Email provider SMTP credentials | Backend | Blank when using Resend |
| `SMS_PROVIDER_KEY` | DLT-compliant Indian SMS gateway key (disabled during zero-cost launch) | Optional | `<sms-gateway-api-key>` | Indian SMS provider (MSG91, Gupshup, Kaleyra) | Backend | Blank (SMS disabled; use email + in-app notifications) |
| `PUSH_PROVIDER_KEY` | Firebase Cloud Messaging (FCM) server key for customer/dealer push notifications | Optional | `<fcm-server-key>` | Firebase Console → Project Settings → Cloud Messaging | Backend | Blank locally (`configuration_required`); FCM key in prod |
| `ERROR_WEBHOOK_URL` | HTTPS webhook receiving redacted 5xx error payloads (private IPs blocked) | Optional | `https://hooks.slack.com/services/...` | Slack / PagerDuty / monitoring collector | Backend | Blank locally; HTTPS collector URL in prod |

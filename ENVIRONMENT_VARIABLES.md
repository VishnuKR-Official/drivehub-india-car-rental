# DriveHub India — Environment Variables Reference

This document catalogs every environment variable referenced by the DriveHub application, its validation rules, and how it differs between local development and production.

> **Security Rule:** Only variables prefixed with `VITE_` are bundled into the browser client. **Never** prefix secrets (`SESSION_SECRET`, `DOCUMENT_ENCRYPTION_KEY`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `SUPER_ADMIN_PASSCODE`, `DEALER_ADMIN_PASSCODE`, `SMTP_PASS`, `SMS_PROVIDER_KEY`, `PUSH_PROVIDER_KEY`) with `VITE_`.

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
| `DOCUMENT_ENCRYPTION_KEY` | Passphrase hashed with SHA-256 for AES-256-GCM field encryption (DL, PAN, GSTIN, bank details) | **Required in prod** (16+ chars) | `<64-char-hex-string>` | Generate locally via `crypto.randomBytes(32).toString('hex')` | Backend | Locally generated in `.env`; unique & backed up in prod (rotating requires re-encrypting DB fields) |
| `SUPER_ADMIN_PASSCODE` | Initial / override passcode for Super Admin onboarding (`POST /api/auth/super-admin-login`) | Optional (recommended for first-run) | `<24-char-random-token>` | Generate locally via `crypto.randomBytes(18).toString('base64url')` | Backend | Set in `.env` locally; set in prod secret manager (or claim via `/api/auth/super-admin-claim`) |
| `DEALER_ADMIN_PASSCODE` | Emergency passcode for active `DEALER_OWNER` / `DEALER_ADMIN` login (`POST /api/auth/dealer-admin-login`) | Optional | `<24-char-random-token>` | Generate locally via `crypto.randomBytes(18).toString('base64url')` | Backend | Optional locally; set in prod only if emergency dealer access is desired |
| `PAYMENT_PROVIDER` | Active payment adapter (`razorpay` or `manual_sandbox`) | Optional (default `razorpay`) | `razorpay` | Application configuration | Backend | `razorpay` (falls back to sandbox order mode if Razorpay keys are unset) |
| `RAZORPAY_KEY_ID` | Razorpay API Key ID (`rzp_test_...` or `rzp_live_...`) | Optional (sandbox if unset), Required for live payments | `rzp_test_1234567890abcd` | Razorpay Dashboard → Account & Settings → API Keys | Backend (public key returned by `/api/auth/state`) | Blank or `rzp_test_...` in dev/staging; `rzp_live_...` in prod |
| `RAZORPAY_KEY_SECRET` | Razorpay API Key Secret for order creation, checkout signature & refunds | Required if `RAZORPAY_KEY_ID` is set | `<razorpay-secret>` | Razorpay Dashboard → Account & Settings → API Keys | Backend | Blank in sandbox; test secret in staging; live secret in prod |
| `RAZORPAY_WEBHOOK_SECRET` | HMAC-SHA256 secret for verifying raw-body Razorpay webhooks | Required for webhook processing | `<razorpay-webhook-secret>` | Razorpay Dashboard → Settings → Webhooks | Backend | Blank in sandbox; unique webhook secret per environment |
| `SMTP_HOST` | SMTP server hostname for transactional emails | Optional | `smtp.resend.com` | Email provider (Resend, SES, Postmark, Mailgun, etc.) | Backend | Blank locally (`configuration_required`); SMTP host in prod |
| `SMTP_USER` | SMTP authentication username | Required if `SMTP_HOST` is set | `resend` | Email provider SMTP credentials | Backend | Blank locally; SMTP username in prod |
| `SMTP_PASS` | SMTP authentication password / API token | Required if `SMTP_HOST` is set | `<smtp-password-or-token>` | Email provider SMTP credentials | Backend | Blank locally; SMTP secret in prod |
| `SMS_PROVIDER_KEY` | DLT-compliant Indian SMS gateway key for `+91` OTP & booking alerts | Optional | `<sms-gateway-api-key>` | Indian SMS provider (MSG91, Gupshup, Kaleyra, Twilio) | Backend | Blank locally (sandbox OTP mode); live DLT key in prod |
| `PUSH_PROVIDER_KEY` | Push notification server key (e.g., FCM) | Optional | `<fcm-server-key>` | Firebase Console → Cloud Messaging | Backend | Blank locally (`configuration_required`); FCM key in prod |
| `ERROR_WEBHOOK_URL` | HTTPS webhook receiving redacted 5xx error payloads (private IPs blocked) | Optional | `https://hooks.slack.com/services/...` | Slack / PagerDuty / monitoring collector | Backend | Blank locally; HTTPS collector URL in prod |

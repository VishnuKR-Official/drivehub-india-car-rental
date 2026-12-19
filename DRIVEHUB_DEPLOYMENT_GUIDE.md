# DriveHub — Deployment Guide (Academic Demo & Render)

## 1. Local Development Commands

```bash
npm install
npm run typecheck
npm test
npm run db:migrate
npm run dev
```

## 2. Render Free Web Service Configuration

- **Repository**: `VishnuKR-Official/drivehub-india-car-rental` (`main` branch)
- **Instance Type**: `Free` *(Ephemeral filesystem — demo bookings/uploads reset on sleep or redeploy)*
- **Build Command**: `npm install --include=dev && npm run build`
- **Start Command**: `npm start`
- **Health Check Path**: `/api/ready`

## 3. Environment Variables

### A. Local Development (`.env`)
```ini
NODE_ENV=development
APP_ENV=development
PORT=3000
APP_URL=http://localhost:3000
TRUST_PROXY=0
DRIVEHUB_SQLITE_PATH=./data/drivehub.sqlite
SESSION_SECRET=<64-char-hex>
DOCUMENT_ENCRYPTION_KEY=<64-char-hex>
SUPER_ADMIN_PASSCODE=<random-token>
PAYMENT_PROVIDER=manual_sandbox
```

### B. Render Deployment (`manual_sandbox` Demo)
```ini
NODE_ENV=production
APP_ENV=production
TRUST_PROXY=1
DRIVEHUB_SQLITE_PATH=/tmp/drivehub.sqlite
APP_URL=https://drivehub-india.onrender.com
CORS_ALLOWED_ORIGINS=https://drivehub-india.onrender.com
SESSION_SECRET=<unique-64-char-hex>
DOCUMENT_ENCRYPTION_KEY=<unique-64-char-hex>
SUPER_ADMIN_PASSCODE=<unique-setup-passcode>
PAYMENT_PROVIDER=manual_sandbox
```

### C. Render Deployment (`Razorpay Test Mode`)
Keep all variables from **B**, and update/add:
```ini
PAYMENT_PROVIDER=razorpay
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=<your-razorpay-test-secret>
RAZORPAY_WEBHOOK_SECRET=<your-razorpay-webhook-secret>
```
Webhook URL: `https://drivehub-india.onrender.com/api/payments/razorpay/webhook`

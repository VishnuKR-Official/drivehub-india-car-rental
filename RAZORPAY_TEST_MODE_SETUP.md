# DriveHub — Razorpay Test Mode Setup Guide

This guide explains how to enable and verify **Razorpay Test Mode** (`rzp_test_...`) on DriveHub using the official [Razorpay API](https://razorpay.com/docs/) without touching real funds.

---

## 1. Architecture Summary

- **Order Creation (`POST /api/bookings`, `POST /api/bookings/:id/retry-payment`)**: Server computes integer paise amounts from DB rates + GST rules and creates an order via `POST https://api.razorpay.com/v1/orders` using `RAZORPAY_KEY_ID` + `RAZORPAY_KEY_SECRET`.
- **Frontend Checkout (`src/lib/razorpay.ts`)**: Loads `https://checkout.razorpay.com/v1/checkout.js` only when `checkoutReady === true` and `keyId` is present. Displays **"Razorpay Test Mode – No real money is charged."**
- **Server-Side Signature Verification (`POST /api/payments/razorpay/verify`)**: Verifies `HMAC-SHA256(order_id + "|" + payment_id, RAZORPAY_KEY_SECRET)`, checks order ownership, prevents payment ID reuse across bookings (`409`), and transitions booking to `paid` + `confirmed` inside a SQLite `BEGIN IMMEDIATE` transaction.
- **Authoritative Webhook (`POST /api/payments/razorpay/webhook`)**: Verifies raw request body `HMAC-SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)` against `x-razorpay-signature`, validates `entity.amount` matches the server order, deduplicates replays via `processed_webhook_events`, and handles `payment.captured`, `payment.failed`, `refund.processed`, and `refund.failed`.

---

## 2. Razorpay Dashboard Steps (Test Mode)

1. Sign in to `https://dashboard.razorpay.com/`.
2. Switch the top-bar mode toggle to **Test Mode**.
3. Go to **Account & Settings → API Keys → Generate Test Key**.
   - Copy `Key ID` (`rzp_test_...`) and `Key Secret`.
4. Go to **Account & Settings → Webhooks → Add New Webhook**:
   - **Webhook URL**: `https://drivehub-india.onrender.com/api/payments/razorpay/webhook`
   - **Secret**: Choose a strong random secret (never commit to Git).
   - **Active Events**:
     - `payment.captured`
     - `payment.failed`
     - `refund.processed`
     - `refund.failed`

---

## 3. Render Environment Variables

In Render Dashboard (`drivehub-india` → **Environment**), set:

| Variable | Value |
| --- | --- |
| `PAYMENT_PROVIDER` | `razorpay` |
| `RAZORPAY_KEY_ID` | `rzp_test_...` |
| `RAZORPAY_KEY_SECRET` | `<your-test-key-secret>` |
| `RAZORPAY_WEBHOOK_SECRET` | `<your-webhook-secret>` |

Save changes so Render redeploys, then confirm `GET https://drivehub-india.onrender.com/api/ready` returns `"paymentProvider": "razorpay"` and `"paymentLiveConfigured": true`.

---

## 4. Verifying a Test Transaction

1. Open `https://drivehub-india.onrender.com`, register/sign in as a customer, pick a city with an active dealer (e.g., Kochi), select a vehicle, and click **Book**.
2. Confirm the UI shows **"Razorpay Test Mode – No real money is charged."**
3. Complete the Razorpay Test Checkout modal using Razorpay's test UPI (`success@razorpay`) or test card.
4. Verify:
   - Booking status changes to `confirmed` and payment status to `paid`.
   - GST Invoice (`INV-DH-...`) is generated in **My Bookings**.
   - Razorpay Dashboard → **Transactions → Payments** shows the test payment, and **Webhooks** shows `200 OK` delivery.

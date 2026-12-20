import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { createDriveHubStore } from '../server/store.ts';
import { createDriveHubApp } from '../server/app.ts';
import { validateEnvironment } from '../server/config.ts';
import { sendTransactionalEmail, renderDriveHubEmail } from '../server/email.ts';
import { sendFcmPushNotification } from '../server/push.ts';
import type { PaymentOrderResult, PaymentProvider, RefundRequestResult } from '../server/payments.ts';
import { formatINRFromPaise, applyBps, addDaysIST } from '../src/shared/currency.ts';

function createTestPaymentProvider(webhookSecret: string): PaymentProvider {
  return {
    name: 'razorpay',
    isLiveConfigured: () => false,
    getPublicKeyId: () => null,
    async createOrder(input): Promise<PaymentOrderResult> {
      return {
        provider: 'razorpay',
        orderId: `order_test_${crypto.randomBytes(6).toString('hex')}`,
        amountPaise: input.amountPaise,
        currency: 'INR',
        mode: 'sandbox',
        keyId: null,
        checkoutReady: false,
      };
    },
    async createRefund(): Promise<RefundRequestResult> {
      return {
        providerRefundId: `rfnd_test_${crypto.randomBytes(5).toString('hex')}`,
        mode: 'sandbox',
        status: 'pending',
      };
    },
    verifyCheckoutSignature: () => false,
    verifyWebhookSignature(rawBody: string, signature: string): boolean {
      const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
      const a = Buffer.from(signature, 'utf8');
      const b = Buffer.from(expected, 'utf8');
      if (a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    },
  };
}

async function apiJson(
  baseUrl: string,
  route: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const response = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await response.json()) as Record<string, any>;
  return { status: response.status, data };
}

// Valid minimal 1x1 PNG data URL (passes magic-byte validation)
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('DriveHub v3 Production-Readiness Platform (SQLite WAL)', () => {
  const webhookSecret = 'whsec_test_india_drivehub_9f2a';
  let tempDir = '';
  let server: http.Server;
  let baseUrl = '';
  let storeRef: ReturnType<typeof createDriveHubStore>;

  let superAdminToken = '';
  let customerToken = '';
  let customerRefreshToken = '';
  let customerId = '';
  let dealerAToken = '';
  let dealerAId = '';
  let dealerBToken = '';
  let dealerBId = '';

  let kochiBookingId = '';
  let kochiOrderId = '';
  let dealerBVehicleId = '';
  let dealerAVehId = '';
  let dealerABookingId = '';
  let dealerAOrderId = '';
  let kycDocId = '';

  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivehub-v3-test-'));
    const dbPath = path.join(tempDir, 'test-drivehub.sqlite');
    storeRef = createDriveHubStore(dbPath);
    const app = createDriveHubApp(storeRef, createTestPaymentProvider(webhookSecret));
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Claim Super Admin inside isolated test database
    const adminRes = await apiJson(baseUrl, '/api/auth/super-admin-claim', {
      method: 'POST',
      body: {
        name: 'Platform Admin',
        email: 'admin@testdrivehub.in',
        password: 'AdminPassword!123',
      },
    });
    assert.equal(adminRes.status, 201);
    superAdminToken = adminRes.data.token;

    // Register a customer in Kerala
    const custRes = await apiJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Ananya Nair',
        email: 'ananya@example.in',
        password: 'CustomerPass!123',
        phone: '+91 98470 11223',
        preferredCityId: 'city-kochi',
      },
    });
    assert.equal(custRes.status, 201);
    customerToken = custRes.data.token;
    customerRefreshToken = custRes.data.refreshToken;
    customerId = custRes.data.user.id;

    // Apply Dealer A (Kerala)
    const dlrARes = await apiJson(baseUrl, '/api/dealers/apply', {
      method: 'POST',
      body: {
        ownerName: 'Arjun Menon',
        email: 'arjun@dealer-a.in',
        password: 'DealerAPass!123',
        phone: '+91 98470 50101',
        businessName: 'Backwater Mobility',
        registeredState: 'Kerala',
        registeredStateCode: 'KL',
        gstin: '32AAACB1234F1Z5',
        pan: 'AAACB1234F',
        pincode: '682016',
      },
    });
    assert.equal(dlrARes.status, 201);
    dealerAToken = dlrARes.data.token;
    dealerAId = dlrARes.data.dealer.id;

    // Apply Dealer B (Rajasthan)
    const dlrBRes = await apiJson(baseUrl, '/api/dealers/apply', {
      method: 'POST',
      body: {
        ownerName: 'Vikram Rathore',
        email: 'vikram@dealer-b.in',
        password: 'DealerBPass!123',
        phone: '+91 98290 50202',
        businessName: 'Rajputana Rentals',
        registeredState: 'Rajasthan',
        registeredStateCode: 'RJ',
        gstin: '08AAACR5678G1Z9',
        pan: 'AAACR5678G',
        pincode: '302001',
      },
    });
    assert.equal(dlrBRes.status, 201);
    dealerBToken = dlrBRes.data.token;
    dealerBId = dlrBRes.data.dealer.id;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
    if (storeRef) {
      storeRef.close();
    }
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('loads canonical Indian cities, state policies (Aadhaar optional), health/readiness metadata, and request ID', async () => {
    const rawHealth = await fetch(`${baseUrl}/api/health`);
    assert.equal(rawHealth.status, 200);
    assert.ok(rawHealth.headers.get('x-request-id'));
    const healthData = (await rawHealth.json()) as Record<string, any>;
    assert.equal(healthData.databaseEngine, 'sqlite_wal');

    const ready = await apiJson(baseUrl, '/api/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.data.status, 'ready');
    assert.equal(ready.data.database, 'connected');
    assert.equal(ready.data.schemaVersion, 5);
    assert.equal(ready.data.uploadsWritable, true);

    const res = await apiJson(baseUrl, '/api/cities?includeInactive=true');
    assert.equal(res.status, 200);
    const cities: Array<Record<string, any>> = res.data.cities;
    assert.ok(cities.length >= 80);

    const policiesRes = await apiJson(baseUrl, '/api/admin/state-policies', { token: superAdminToken });
    assert.equal(policiesRes.status, 200);
    assert.ok(policiesRes.data.policies.length >= 20);
    for (const p of policiesRes.data.policies) {
      assert.equal(p.aadhaarMandatory, false);
      assert.equal(p.legalReviewStatus, 'requires_professional_review');
    }
  });

  it('formats INR currency using Indian grouping and exact integer paise math', () => {
    assert.equal(formatINRFromPaise(50000), '₹500');
    assert.equal(formatINRFromPaise(150000), '₹1,500');
    assert.equal(formatINRFromPaise(12500000), '₹1,25,000');
    assert.equal(formatINRFromPaise(100000000), '₹10,00,000');
    assert.equal(applyBps(280000, 250), 7000);
  });

  it('enforces configurable Indian GST rules (CGST/SGST vs IGST) and excludes deposit from tax', async () => {
    const start = addDaysIST(5);
    const end = addDaysIST(7);
    const intraRes = await apiJson(baseUrl, '/api/bookings/quote', {
      method: 'POST',
      body: { vehicleId: 'veh-kl-101', startDate: start, endDate: end, customerStateCode: 'KL' },
    });
    assert.equal(intraRes.status, 200);
    assert.equal(intraRes.data.quote.tax.supplyType, 'intra_state');
    assert.equal(intraRes.data.quote.tax.cgstBps, 250);
    assert.equal(intraRes.data.quote.tax.sgstBps, 250);

    const interRes = await apiJson(baseUrl, '/api/bookings/quote', {
      method: 'POST',
      body: { vehicleId: 'veh-mh-401', startDate: start, endDate: end, customerStateCode: 'KL' },
    });
    assert.equal(interRes.status, 200);
    assert.equal(interRes.data.quote.tax.supplyType, 'inter_state');
    assert.equal(interRes.data.quote.tax.igstBps, 1800);
  });

  it('enforces DB-level partial unique index for one active dealer per city & preserves historical booking ownership', async () => {
    // 1. Direct DB uniqueness check: inserting a second active assignment for city-kochi MUST fail!
    const rawDb = new DatabaseSync(storeRef.dbPath);
    try {
      assert.throws(() => {
        rawDb
          .prepare(
            `INSERT INTO city_dealer_assignments (id, city_id, dealer_id, status, effective_from, assigned_by, assignment_reason, created_at, updated_at)
             VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)`
          )
          .run(
            'asgn-dup-test',
            'city-kochi',
            'dlr-deccan',
            new Date().toISOString(),
            'test',
            'Duplicate test',
            new Date().toISOString(),
            new Date().toISOString()
          );
      }, /UNIQUE constraint failed/i);
    } finally {
      rawDb.close();
    }

    // 2. Book Kochi vehicle under Malabar Drive Mobility
    const bookingRes = await apiJson(baseUrl, '/api/bookings', {
      method: 'POST',
      token: customerToken,
      body: {
        vehicleId: 'veh-kl-101',
        startDate: addDaysIST(10),
        endDate: addDaysIST(12),
        paymentMethod: 'upi',
      },
    });
    assert.equal(bookingRes.status, 201);
    assert.equal(bookingRes.data.booking.dealerId, 'dlr-malabar');
    kochiBookingId = bookingRes.data.booking.id;
    kochiOrderId = bookingRes.data.paymentOrder.orderId;

    // 3. Approve Dealer A and reassign Kochi to Dealer A
    await apiJson(baseUrl, `/api/admin/dealers/${dealerAId}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'approved', verified: true },
    });
    const reassign = await apiJson(baseUrl, '/api/admin/assignments', {
      method: 'POST',
      token: superAdminToken,
      body: { cityId: 'city-kochi', dealerId: dealerAId, reason: 'Regional contract switch' },
    });
    assert.equal(reassign.status, 201);
    assert.equal(reassign.data.previousDealerId, 'dlr-malabar');

    // Old booking retains original dealerId
    const custBookings = await apiJson(baseUrl, '/api/bookings', { token: customerToken });
    const oldBooking = custBookings.data.bookings.find((b: any) => b.id === kochiBookingId);
    assert.equal(oldBooking.dealerId, 'dlr-malabar');
  });

  it('prevents concurrent double-booking for the same vehicle atomically', async () => {
    const newVehRes = await apiJson(baseUrl, '/api/dealer/vehicles', {
      method: 'POST',
      token: dealerAToken,
      body: {
        cityId: 'city-kochi',
        make: 'Mahindra',
        model: 'XUV700 AX7L',
        year: 2025,
        category: 'SUV',
        dailyRatePaise: 450000,
        securityDepositPaise: 500000,
        registrationNumber: 'KL-07-XY-9900',
        pickupLocation: 'Kakkanad Hub',
      },
    });
    assert.equal(newVehRes.status, 201);
    dealerAVehId = newVehRes.data.vehicle.id;

    // Fire two concurrent booking requests for identical dates
    const payload = {
      vehicleId: dealerAVehId,
      startDate: addDaysIST(18),
      endDate: addDaysIST(20),
      paymentMethod: 'upi',
    };
    const [r1, r2] = await Promise.all([
      apiJson(baseUrl, '/api/bookings', { method: 'POST', token: customerToken, body: payload }),
      apiJson(baseUrl, '/api/bookings', { method: 'POST', token: customerToken, body: payload }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [201, 409], `Expected exactly one 201 and one 409, got ${statuses}`);
    const winner = r1.status === 201 ? r1 : r2;
    dealerABookingId = winner.data.booking.id;
    dealerAOrderId = winner.data.paymentOrder.orderId;
  });

  it('enforces cross-dealer isolation, granular staff permissions, and staff suspension', async () => {
    await apiJson(baseUrl, `/api/admin/dealers/${dealerBId}`, {
      method: 'PATCH',
      token: superAdminToken,
      body: { status: 'approved', verified: true },
    });
    await apiJson(baseUrl, '/api/admin/assignments', {
      method: 'POST',
      token: superAdminToken,
      body: { cityId: 'city-jaipur', dealerId: dealerBId, reason: 'Jaipur launch partner' },
    });
    const dlrBVeh = await apiJson(baseUrl, '/api/dealer/vehicles', {
      method: 'POST',
      token: dealerBToken,
      body: {
        cityId: 'city-jaipur',
        make: 'Tata',
        model: 'Harrier Fearless',
        year: 2025,
        category: 'SUV',
        dailyRatePaise: 390000,
        securityDepositPaise: 400000,
        registrationNumber: 'RJ-14-CT-2211',
        pickupLocation: 'JAI Airport Hub',
      },
    });
    assert.equal(dlrBVeh.status, 201);
    dealerBVehicleId = dlrBVeh.data.vehicle.id;

    // Cross-dealer 403
    const crossEdit = await apiJson(baseUrl, `/api/dealer/vehicles/${dealerBVehicleId}`, {
      method: 'PUT',
      token: dealerAToken,
      body: { dailyRatePaise: 100000 },
    });
    assert.equal(crossEdit.status, 403);

    // Create restricted staff without view_finance or manage_fleet
    const staffRes = await apiJson(baseUrl, '/api/dealer/staff', {
      method: 'POST',
      token: dealerAToken,
      body: {
        name: 'Bay Staff',
        email: 'baystaff@dealer-a.in',
        password: 'StaffPassword!123',
        role: 'DEALER_STAFF',
        permissions: ['perform_handover'],
      },
    });
    assert.equal(staffRes.status, 201);
    const staffId = staffRes.data.staffMember.id;

    const staffLogin = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'baystaff@dealer-a.in', password: 'StaffPassword!123' },
    });
    assert.equal(staffLogin.status, 200);
    const staffToken = staffLogin.data.token;

    // Finance forbidden for this staff member
    const finDenied = await apiJson(baseUrl, '/api/dealer/finance', { token: staffToken });
    assert.equal(finDenied.status, 403);

    // Suspend staff → immediately revoked
    const susp = await apiJson(baseUrl, `/api/dealer/staff/${staffId}`, {
      method: 'PATCH',
      token: dealerAToken,
      body: { suspended: true },
    });
    assert.equal(susp.status, 200);
    const afterSusp = await apiJson(baseUrl, '/api/dealer/bookings', { token: staffToken });
    assert.equal(afterSusp.status, 401);
  });

  it('auto-suspends vehicles with expired mandatory compliance docs and hides them from search', async () => {
    // Expire Dealer B vehicle PUC doc
    const docRes = await apiJson(baseUrl, `/api/dealer/vehicles/${dealerBVehicleId}/documents`, {
      method: 'POST',
      token: dealerBToken,
      body: {
        docType: 'puc',
        documentNumber: 'PUC-EXPIRED-001',
        expiryDate: '2020-01-01',
      },
    });
    assert.equal(docRes.status, 201);
    assert.equal(docRes.data.vehicle.complianceSuspended, true);

    const searchRes = await apiJson(baseUrl, '/api/vehicles?cityId=city-jaipur');
    assert.equal(searchRes.status, 200);
    assert.equal(
      searchRes.data.vehicles.some((v: any) => v.id === dealerBVehicleId),
      false
    );

    // Restore valid expiry → unsuspended
    const fixRes = await apiJson(baseUrl, `/api/dealer/vehicles/${dealerBVehicleId}/documents`, {
      method: 'POST',
      token: dealerBToken,
      body: {
        docType: 'puc',
        documentNumber: 'PUC-VALID-999',
        expiryDate: addDaysIST(180),
      },
    });
    assert.equal(fixRes.status, 201);
    assert.equal(fixRes.data.vehicle.complianceSuspended, false);
  });

  it('verifies payment webhook HMAC, deduplicates, generates GST invoice & ledger, then blocks handover until KYC approved', async () => {
    // Capture payment for Dealer A's booking
    const payload = JSON.stringify({
      id: 'evt_test_capture_dealerA',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_a_001',
            order_id: dealerAOrderId,
          },
        },
      },
    });
    const badRes = await fetch(`${baseUrl}/api/payments/razorpay/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': 'bad_sig', 'x-razorpay-event-id': 'evt_test_capture_dealerA' },
      body: payload,
    });
    assert.equal(badRes.status, 401);

    const goodSig = crypto.createHmac('sha256', webhookSecret).update(payload).digest('hex');
    const firstRes = await fetch(`${baseUrl}/api/payments/razorpay/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': goodSig, 'x-razorpay-event-id': 'evt_test_capture_dealerA' },
      body: payload,
    });
    assert.equal(firstRes.status, 200);
    const firstData = (await firstRes.json()) as Record<string, any>;
    assert.equal(firstData.duplicate, false);
    assert.equal(firstData.booking.status, 'confirmed');

    // Duplicate replay ignored
    const replayRes = await fetch(`${baseUrl}/api/payments/razorpay/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': goodSig, 'x-razorpay-event-id': 'evt_test_capture_dealerA' },
      body: payload,
    });
    const replayData = (await replayRes.json()) as Record<string, any>;
    assert.equal(replayData.duplicate, true);

    // Pickup handover MUST be blocked before customer KYC / DL approval
    const blockedPickup = await apiJson(baseUrl, `/api/bookings/${dealerABookingId}/inspection`, {
      method: 'POST',
      token: dealerAToken,
      body: { stage: 'pickup', odometerKm: 12000, fuelOrBatteryPercent: 95, conditionNotes: 'Ready', damageDetected: false },
    });
    assert.equal(blockedPickup.status, 409);

    // Customer completes mobile OTP + uploads Driving Licence (NO Aadhaar required!)
    const otpReq = await apiJson(baseUrl, '/api/profile/otp/request', {
      method: 'POST',
      token: customerToken,
      body: { phone: '+91 98470 11223' },
    });
    assert.equal(otpReq.status, 200);
    assert.ok(otpReq.data.sandboxCode);

    const otpVerify = await apiJson(baseUrl, '/api/profile/otp/verify', {
      method: 'POST',
      token: customerToken,
      body: { code: otpReq.data.sandboxCode },
    });
    assert.equal(otpVerify.status, 200);
    assert.equal(otpVerify.data.user.phoneVerified, true);

    const dlUpload = await apiJson(baseUrl, '/api/profile/documents', {
      method: 'POST',
      token: customerToken,
      body: {
        docType: 'driving_licence',
        documentNumber: 'KL0720220012345',
        expiryDate: addDaysIST(365),
        fileDataUrl: VALID_PNG_DATA_URL,
        mimeType: 'image/png',
      },
    });
    assert.equal(dlUpload.status, 201);
    kycDocId = dlUpload.data.document.id;

    // Dealer approves DL
    const kycApprove = await apiJson(baseUrl, `/api/dealer/kyc/${kycDocId}`, {
      method: 'PATCH',
      token: dealerAToken,
      body: { decision: 'approved', notes: 'DL valid and matched' },
    });
    assert.equal(kycApprove.status, 200);

    // Pickup handover NOW succeeds!
    const pickupOk = await apiJson(baseUrl, `/api/bookings/${dealerABookingId}/inspection`, {
      method: 'POST',
      token: dealerAToken,
      body: { stage: 'pickup', odometerKm: 12000, fuelOrBatteryPercent: 95, conditionNotes: 'Clean handover', damageDetected: false },
    });
    assert.equal(pickupOk.status, 201);
    assert.equal(pickupOk.data.booking.status, 'active');

    // Return inspection with late hours & damage fee
    const returnOk = await apiJson(baseUrl, `/api/bookings/${dealerABookingId}/inspection`, {
      method: 'POST',
      token: dealerAToken,
      body: {
        stage: 'return',
        odometerKm: 12350,
        fuelOrBatteryPercent: 80,
        conditionNotes: 'Minor bumper scuff',
        damageDetected: true,
        lateReturnHours: 2,
        damageFeePaise: 50000,
      },
    });
    assert.equal(returnOk.status, 201);
    assert.equal(returnOk.data.booking.status, 'completed');
    assert.ok(returnOk.data.booking.lateReturnFeePaise > 0);
    assert.equal(returnOk.data.booking.damageFeePaise, 50000);

    // Partial refund generates credit note (CN-DH-...)
    const refundRes = await apiJson(baseUrl, `/api/bookings/${dealerABookingId}/refund`, {
      method: 'POST',
      token: dealerAToken,
      body: { amountPaise: 50000, reason: 'Goodwill refund' },
    });
    assert.equal(refundRes.status, 201);
    assert.match(refundRes.data.creditNote.invoiceNumber, /^CN-DH-/);

    // Deposit settlement with deduction
    const depRes = await apiJson(baseUrl, `/api/bookings/${dealerABookingId}/release-deposit`, {
      method: 'POST',
      token: dealerAToken,
      body: { deductAmountPaise: 50000, reason: 'Bumper scuff repair' },
    });
    assert.equal(depRes.status, 200);
    assert.equal(depRes.data.booking.depositStatus, 'partially_deducted');

    // Booking details expose invoice, credit note, inspections, and immutable timeline
    const details = await apiJson(baseUrl, `/api/bookings/${dealerABookingId}/details`, { token: customerToken });
    assert.equal(details.status, 200);
    assert.ok(details.data.invoices.some((i: any) => i.type === 'invoice' && i.invoiceNumber.startsWith('INV-DH-')));
    assert.ok(details.data.invoices.some((i: any) => i.type === 'credit_note' && i.invoiceNumber.startsWith('CN-DH-')));
    assert.equal(details.data.inspections.length, 2);
    assert.ok(details.data.events.length >= 4);

    // Ledger populated
    const fin = await apiJson(baseUrl, '/api/dealer/finance', { token: dealerAToken });
    assert.equal(fin.status, 200);
    assert.ok(fin.data.ledger.length >= 5);
  });

  it('supports support tickets, notifications, emergency incidents, and SQLite backup snapshot', async () => {
    const incRes = await apiJson(baseUrl, `/api/bookings/${dealerABookingId}/incidents`, {
      method: 'POST',
      token: customerToken,
      body: { type: 'breakdown', severity: 'high', description: 'Flat tyre on NH66', location: 'Edappally' },
    });
    assert.equal(incRes.status, 201);

    const ticketRes = await apiJson(baseUrl, '/api/support/tickets', {
      method: 'POST',
      token: customerToken,
      body: { category: 'breakdown', priority: 'emergency', subject: 'Need roadside help', message: 'Near Edappally toll' },
    });
    assert.equal(ticketRes.status, 201);

    const replyRes = await apiJson(baseUrl, `/api/support/tickets/${ticketRes.data.ticket.id}/reply`, {
      method: 'POST',
      token: superAdminToken,
      body: { message: 'RSA dispatched.', status: 'resolved' },
    });
    assert.equal(replyRes.status, 200);
    assert.equal(replyRes.data.ticket.status, 'resolved');

    const notifs = await apiJson(baseUrl, '/api/notifications', { token: customerToken });
    assert.equal(notifs.status, 200);
    assert.ok(notifs.data.notifications.length >= 1);

    const backup = await apiJson(baseUrl, '/api/admin/backup', { method: 'POST', token: superAdminToken });
    assert.equal(backup.status, 201);
    assert.ok(backup.data.backup.sizeBytes > 0);
  });

  it('enforces refresh-token rotation, reuse revocation, logout, and password reset', async () => {
    // 1. Rotate refresh token
    const rot1 = await apiJson(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken: customerRefreshToken },
    });
    assert.equal(rot1.status, 200);
    assert.ok(rot1.data.token);
    assert.ok(rot1.data.refreshToken);
    assert.notEqual(rot1.data.refreshToken, customerRefreshToken);

    // 2. Replaying OLD refresh token MUST fail and invalidate session
    const replay = await apiJson(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      body: { refreshToken: customerRefreshToken },
    });
    assert.equal(replay.status, 401);

    // 3. Password reset flow
    const reqReset = await apiJson(baseUrl, '/api/auth/password-reset/request', {
      method: 'POST',
      body: { email: 'ananya@example.in' },
    });
    assert.equal(reqReset.status, 200);
    assert.ok(reqReset.data.sandboxResetToken);

    const confirmReset = await apiJson(baseUrl, '/api/auth/password-reset/confirm', {
      method: 'POST',
      body: { token: reqReset.data.sandboxResetToken, newPassword: 'NewStrongPassword!99' },
    });
    assert.equal(confirmReset.status, 200);

    // 4. Login with new password & logout revokes access token
    const relogin = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'ananya@example.in', password: 'NewStrongPassword!99' },
    });
    assert.equal(relogin.status, 200);

    const logoutRes = await apiJson(baseUrl, '/api/auth/logout', {
      method: 'POST',
      token: relogin.data.token,
    });
    assert.equal(logoutRes.status, 200);

    const afterLogout = await apiJson(baseUrl, '/api/profile', { token: relogin.data.token });
    assert.equal(afterLogout.status, 401);
  });

  it('enforces strict CORS origin allowlist in production mode', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevCors = process.env.CORS_ALLOWED_ORIGINS;
    process.env.NODE_ENV = 'production';
    process.env.CORS_ALLOWED_ORIGINS = 'https://drivehub.example.in';

    let prodServer: http.Server | undefined;
    try {
      const prodApp = createDriveHubApp(storeRef, createTestPaymentProvider(webhookSecret));
      prodServer = http.createServer(prodApp);
      await new Promise<void>((resolve) => prodServer!.listen(0, '127.0.0.1', resolve));
      const addr = prodServer.address() as AddressInfo;
      const prodUrl = `http://127.0.0.1:${addr.port}`;

      const disallowed = await fetch(`${prodUrl}/api/cities`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.example',
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(disallowed.status, 403);
      assert.equal(disallowed.headers.get('access-control-allow-origin'), null);

      const allowed = await fetch(`${prodUrl}/api/cities`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://drivehub.example.in',
          'Access-Control-Request-Method': 'GET',
        },
      });
      assert.equal(allowed.status, 204);
      assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://drivehub.example.in');
      assert.notEqual(allowed.headers.get('access-control-allow-origin'), '*');
    } finally {
      if (prodServer) {
        await new Promise<void>((resolve, reject) =>
          prodServer!.close((err) => (err ? reject(err) : resolve()))
        );
      }
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
      if (prevCors === undefined) {
        delete process.env.CORS_ALLOWED_ORIGINS;
      } else {
        process.env.CORS_ALLOWED_ORIGINS = prevCors;
      }
    }
  });

  it('enforces production secret validation, disables shared passcode bypasses, requires verified payment before confirmation, and verifies backup integrity', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAppEnv = process.env.APP_ENV;
    const prevSession = process.env.SESSION_SECRET;
    const prevEnc = process.env.DOCUMENT_ENCRYPTION_KEY;
    const prevSuperPass = process.env.SUPER_ADMIN_PASSCODE;

    try {
      // 1. Production without SESSION_SECRET / DOCUMENT_ENCRYPTION_KEY must report errors
      process.env.NODE_ENV = 'production';
      process.env.APP_ENV = 'production';
      delete process.env.SESSION_SECRET;
      delete process.env.DOCUMENT_ENCRYPTION_KEY;
      const badEnv = validateEnvironment();
      assert.ok(badEnv.errors.some((e) => e.includes('SESSION_SECRET')));
      assert.ok(badEnv.errors.some((e) => e.includes('DOCUMENT_ENCRYPTION_KEY')));

      // Valid production secrets pass validation
      process.env.SESSION_SECRET = 'a'.repeat(32);
      process.env.DOCUMENT_ENCRYPTION_KEY = 'b'.repeat(32);
      const goodEnv = validateEnvironment();
      assert.equal(goodEnv.errors.length, 0);

      // Restore SESSION_SECRET before making authenticated requests with existing test tokens
      if (prevSession === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = prevSession;

      // 2. Shared dealer admin passcode endpoint must not exist (returns 404)
      const dealerPassRes = await apiJson(baseUrl, '/api/auth/dealer-admin-login', {
        method: 'POST',
        body: { email: 'arjun@dealer-a.in', passcode: 'anything' },
      });
      assert.equal(dealerPassRes.status, 404);

      // 3. Initial Super Admin setup passcode cannot be reused after onboarding
      process.env.SUPER_ADMIN_PASSCODE = 'SuperSetupPasscode!2026';
      const reClaimRes = await apiJson(baseUrl, '/api/auth/super-admin-claim', {
        method: 'POST',
        body: {
          name: 'Attacker',
          email: 'attacker@example.com',
          password: 'Password!123',
          passcode: 'SuperSetupPasscode!2026',
        },
      });
      assert.equal(reClaimRes.status, 409);

      const passcodeBypassRes = await apiJson(baseUrl, '/api/auth/super-admin-login', {
        method: 'POST',
        body: { passcode: 'SuperSetupPasscode!2026' },
      });
      assert.equal(passcodeBypassRes.status, 400);

      const realAdminLogin = await apiJson(baseUrl, '/api/auth/super-admin-login', {
        method: 'POST',
        body: { email: 'admin@testdrivehub.in', password: 'AdminPassword!123' },
      });
      assert.equal(realAdminLogin.status, 200);
      assert.ok(realAdminLogin.data.token);

      // 4. Booking cannot be confirmed or activated via PATCH without verified server-side payment
      const freshCustRes = await apiJson(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          name: 'Vikram Menon',
          email: 'vikram-audit@example.in',
          password: 'CustomerPass!123',
          phone: '+91 98470 99887',
          preferredCityId: 'city-kochi',
        },
      });
      assert.equal(freshCustRes.status, 201);
      const freshCustToken = freshCustRes.data.token;

      const unpaidBookingRes = await apiJson(baseUrl, '/api/bookings', {
        method: 'POST',
        token: freshCustToken,
        body: {
          vehicleId: dealerAVehId,
          startDate: addDaysIST(35),
          startTime: '09:00',
          endDate: addDaysIST(37),
          endTime: '09:00',
          addonIds: [],
          deliveryRequested: false,
          paymentMethod: 'upi',
          idempotencyKey: 'idem-unpaid-confirm-check',
        },
      });
      assert.equal(unpaidBookingRes.status, 201);
      const unpaidBookingId = unpaidBookingRes.data.booking.id;

      const confirmUnpaidRes = await apiJson(baseUrl, `/api/bookings/${unpaidBookingId}`, {
        method: 'PATCH',
        token: dealerAToken,
        body: { status: 'confirmed' },
      });
      assert.equal(confirmUnpaidRes.status, 409);

      // 5. Refund webhook idempotency
      const refundPayload = JSON.stringify({
        id: 'evt_refund_test_001',
        event: 'refund.processed',
        payload: {
          refund: {
            entity: {
              id: 'rfnd_live_001',
              payment_id: 'pay_test_kochi_001',
              amount: 50000,
            },
          },
        },
      });
      const sig = crypto.createHmac('sha256', webhookSecret).update(refundPayload).digest('hex');
      const r1 = await fetch(`${baseUrl}/api/payments/razorpay/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': sig,
          'x-razorpay-event-id': 'evt_refund_test_001',
        },
        body: refundPayload,
      });
      assert.equal(r1.status, 200);
      const r1Data = (await r1.json()) as { duplicate: boolean };
      assert.equal(r1Data.duplicate, false);

      const r2 = await fetch(`${baseUrl}/api/payments/razorpay/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': sig,
          'x-razorpay-event-id': 'evt_refund_test_001',
        },
        body: refundPayload,
      });
      assert.equal(r2.status, 200);
      const r2Data = (await r2.json()) as { duplicate: boolean };
      assert.equal(r2Data.duplicate, true);

      // 6. Database backup can actually be opened, passes integrity_check, and restores data
      const backupMeta = storeRef.backupDatabase();
      const backupFullPath = path.join(path.dirname(storeRef.uploadsDir), 'backups', backupMeta.backupPath);
      assert.ok(fs.existsSync(backupFullPath));
      const restoredDb = new DatabaseSync(backupFullPath);
      try {
        const integrity = restoredDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string };
        assert.equal(integrity.integrity_check, 'ok');
        const schema = restoredDb.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v?: number };
        assert.equal(Number(schema.v), 5);
        const citiesCount = restoredDb.prepare('SELECT COUNT(*) AS cnt FROM cities').get() as { cnt?: number };
        assert.ok(Number(citiesCount.cnt) > 0);
      } finally {
        restoredDb.close();
      }
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
      if (prevSession === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = prevSession;
      if (prevEnc === undefined) delete process.env.DOCUMENT_ENCRYPTION_KEY;
      else process.env.DOCUMENT_ENCRYPTION_KEY = prevEnc;
      if (prevSuperPass === undefined) delete process.env.SUPER_ADMIN_PASSCODE;
      else process.env.SUPER_ADMIN_PASSCODE = prevSuperPass;
    }
  });

  it('supports manual UPI workflow (submit, duplicate check, role-gated verify/reject, manual refund) and free-tier email/push/SMS fallbacks', async () => {
    // 1. Super Admin configures Manual UPI settings
    const settingsRes = await apiJson(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: superAdminToken,
      body: {
        paymentProvider: 'manual_upi',
        manualUpi: {
          upiId: 'drivehub@icici',
          displayName: 'DriveHub Mobility',
          instructions: 'Pay exact INR amount and enter 12-digit UTR.',
          allowDealerVerification: false,
        },
      },
    });
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.data.settings.manualUpi.upiId, 'drivehub@icici');

    const authState = await apiJson(baseUrl, '/api/auth/state');
    assert.equal(authState.status, 200);
    assert.equal(authState.data.manualUpiConfigured, true);
    assert.equal(authState.data.smsSandbox, true);

    // 2. Customer registers and creates a booking
    const custRes = await apiJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Meera Krishnan',
        email: 'meera-upi@example.in',
        password: 'CustomerPass!123',
        phone: '+91 98470 55443',
        preferredCityId: 'city-kochi',
      },
    });
    assert.equal(custRes.status, 201);
    const upiCustToken = custRes.data.token;

    const bkgRes = await apiJson(baseUrl, '/api/bookings', {
      method: 'POST',
      token: upiCustToken,
      body: {
        vehicleId: dealerAVehId,
        startDate: addDaysIST(45),
        startTime: '09:00',
        endDate: addDaysIST(47),
        endTime: '09:00',
        addonIds: [],
        deliveryRequested: false,
        paymentMethod: 'upi',
        idempotencyKey: 'idem-manual-upi-001',
      },
    });
    assert.equal(bkgRes.status, 201);
    const upiBookingId = bkgRes.data.booking.id;

    // 3. Customer submits UPI UTR + optional proof media (never auto-marks paid)
    const mediaRes = await apiJson(baseUrl, '/api/media', {
      method: 'POST',
      token: upiCustToken,
      body: { bookingId: upiBookingId, purpose: 'upi_proof', fileDataUrl: VALID_PNG_DATA_URL },
    });
    assert.equal(mediaRes.status, 201);

    const submitRes = await apiJson(baseUrl, `/api/bookings/${upiBookingId}/upi-submit`, {
      method: 'POST',
      token: upiCustToken,
      body: {
        upiUtr: '435412987654',
        proofMediaId: mediaRes.data.mediaId,
        notes: 'Paid via GPay',
      },
    });
    assert.equal(submitRes.status, 201);
    assert.equal(submitRes.data.submission.status, 'submitted');
    assert.equal(submitRes.data.booking.paymentStatus, 'submitted');
    assert.equal(submitRes.data.booking.status, 'pending_payment');
    const subId1 = submitRes.data.submission.id;

    // Duplicate UTR must be rejected (409)
    const dupUtrRes = await apiJson(baseUrl, `/api/bookings/${upiBookingId}/upi-submit`, {
      method: 'POST',
      token: upiCustToken,
      body: { upiUtr: '435412987654' },
    });
    assert.equal(dupUtrRes.status, 409);

    // 4. Role-based verification permissions:
    // Customer cannot verify own payment (403)
    const custReview = await apiJson(baseUrl, `/api/payments/upi/${subId1}/review`, {
      method: 'POST',
      token: upiCustToken,
      body: { decision: 'verify' },
    });
    assert.equal(custReview.status, 403);

    // Dealer cannot verify when allowDealerVerification is false (403)
    const dealerBlocked = await apiJson(baseUrl, `/api/payments/upi/${subId1}/review`, {
      method: 'POST',
      token: dealerAToken,
      body: { decision: 'verify' },
    });
    assert.equal(dealerBlocked.status, 403);

    // Other dealer (Dealer B) cannot verify Dealer A's booking even if allowDealerVerification is true
    await apiJson(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: superAdminToken,
      body: { manualUpi: { allowDealerVerification: true } },
    });
    const dealerBBlocked = await apiJson(baseUrl, `/api/payments/upi/${subId1}/review`, {
      method: 'POST',
      token: dealerBToken,
      body: { decision: 'verify' },
    });
    assert.equal(dealerBBlocked.status, 403);

    // Super Admin rejects first submission -> booking becomes rejected, customer can re-submit new UTR
    const rejectRes = await apiJson(baseUrl, `/api/payments/upi/${subId1}/review`, {
      method: 'POST',
      token: superAdminToken,
      body: { decision: 'reject', reason: 'UTR not found in bank statement' },
    });
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectRes.data.submission.status, 'rejected');
    assert.equal(rejectRes.data.booking.paymentStatus, 'rejected');

    // Duplicate review on already-rejected submission is blocked (409)
    const dupReview = await apiJson(baseUrl, `/api/payments/upi/${subId1}/review`, {
      method: 'POST',
      token: superAdminToken,
      body: { decision: 'verify' },
    });
    assert.equal(dupReview.status, 409);

    // Customer re-submits corrected UTR -> Dealer A (now allowed) verifies
    const resubmitRes = await apiJson(baseUrl, `/api/bookings/${upiBookingId}/upi-submit`, {
      method: 'POST',
      token: upiCustToken,
      body: { upiUtr: '435499887766' },
    });
    assert.equal(resubmitRes.status, 201);
    const subId2 = resubmitRes.data.submission.id;

    const verifyRes = await apiJson(baseUrl, `/api/payments/upi/${subId2}/review`, {
      method: 'POST',
      token: dealerAToken,
      body: { decision: 'verify' },
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.data.submission.status, 'verified');
    assert.equal(verifyRes.data.booking.paymentStatus, 'paid');
    assert.equal(verifyRes.data.booking.status, 'confirmed');
    assert.match(verifyRes.data.invoice.invoiceNumber, /^INV-DH-/);

    // Duplicate verification blocked (409)
    const dupVerify = await apiJson(baseUrl, `/api/payments/upi/${subId2}/review`, {
      method: 'POST',
      token: superAdminToken,
      body: { decision: 'verify' },
    });
    assert.equal(dupVerify.status, 409);

    // Manual refund recording works on verified manual UPI booking
    const refundRes = await apiJson(baseUrl, `/api/bookings/${upiBookingId}/refund`, {
      method: 'POST',
      token: superAdminToken,
      body: { amountPaise: 25000, reason: 'Manual UPI partial refund' },
    });
    assert.equal(refundRes.status, 201);
    assert.match(refundRes.data.creditNote.invoiceNumber, /^CN-DH-/);

    // 5. Email & Push provider configuration & failure handling
    const prevEmailProv = process.env.EMAIL_PROVIDER;
    const prevResendKey = process.env.RESEND_API_KEY;
    const prevEmailFrom = process.env.EMAIL_FROM;
    const prevPushKey = process.env.PUSH_PROVIDER_KEY;
    const originalFetch = globalThis.fetch;

    try {
      delete process.env.RESEND_API_KEY;
      delete process.env.EMAIL_FROM;
      delete process.env.PUSH_PROVIDER_KEY;
      process.env.EMAIL_PROVIDER = 'resend';

      const rendered = renderDriveHubEmail({ heading: 'Test', intro: 'Body' });
      const unconfEmail = await sendTransactionalEmail({
        to: 'user@example.in',
        subject: 'Test',
        html: rendered.html,
        text: rendered.text,
        eventType: 'TEST',
      });
      assert.equal(unconfEmail.sent, false);
      assert.equal(unconfEmail.status, 'configuration_required');

      const unconfPush = await sendFcmPushNotification({
        tokens: ['tok_1234567890123456'],
        title: 'Test',
        body: 'Body',
        eventType: 'TEST',
      });
      assert.equal(unconfPush.sent, false);
      assert.equal(unconfPush.status, 'configuration_required');

      // Mock Resend 500 -> returns failed (never claims sent)
      process.env.RESEND_API_KEY = 're_test_key';
      process.env.EMAIL_FROM = 'DriveHub <noreply@drivehub.in>';
      globalThis.fetch = (async () => new Response('Server Error', { status: 500 })) as typeof fetch;
      const failedEmail = await sendTransactionalEmail({
        to: 'user@example.in',
        subject: 'Test',
        html: rendered.html,
        text: rendered.text,
        eventType: 'TEST',
      });
      assert.equal(failedEmail.sent, false);
      assert.equal(failedEmail.status, 'failed');

      // Mock Resend 200 -> returns sent with providerId
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ id: 'email_msg_123' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const okEmail = await sendTransactionalEmail({
        to: 'user@example.in',
        subject: 'Test',
        html: rendered.html,
        text: rendered.text,
        eventType: 'TEST',
      });
      assert.equal(okEmail.sent, true);
      assert.equal(okEmail.status, 'sent');
      assert.equal(okEmail.providerId, 'email_msg_123');

      // Push token registration & FCM failure handling
      globalThis.fetch = originalFetch;
      const regTok = await apiJson(baseUrl, '/api/notifications/push-token', {
        method: 'POST',
        token: upiCustToken,
        body: { token: 'fcm_device_token_example_123456', platform: 'web' },
      });
      assert.equal(regTok.status, 201);

      process.env.PUSH_PROVIDER_KEY = 'fcm_test_server_key';
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ success: 0, results: [{ error: 'NotRegistered' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      const pushRes = await sendFcmPushNotification({
        tokens: ['fcm_device_token_example_123456'],
        title: 'Test',
        body: 'Body',
        eventType: 'TEST',
      });
      assert.equal(pushRes.sent, false);
      assert.equal(pushRes.status, 'failed');
      assert.deepEqual(pushRes.invalidTokens, ['fcm_device_token_example_123456']);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevEmailProv === undefined) delete process.env.EMAIL_PROVIDER;
      else process.env.EMAIL_PROVIDER = prevEmailProv;
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevEmailFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevEmailFrom;
      if (prevPushKey === undefined) delete process.env.PUSH_PROVIDER_KEY;
      else process.env.PUSH_PROVIDER_KEY = prevPushKey;
    }
  });

  it('enforces Razorpay checkout HMAC verification, ownership checks, amount matching, and anti-reuse', async () => {
    const testKeySecret = 'rzp_test_secret_abc123';
    const rzpProvider: PaymentProvider = {
      name: 'razorpay',
      isLiveConfigured: () => true,
      getPublicKeyId: () => 'rzp_test_demo12345',
      async createOrder(input): Promise<PaymentOrderResult> {
        return {
          provider: 'razorpay',
          orderId: `order_rzp_${crypto.randomBytes(5).toString('hex')}`,
          amountPaise: input.amountPaise,
          currency: 'INR',
          mode: 'sandbox',
          keyId: 'rzp_test_demo12345',
          checkoutReady: true,
          message: 'Razorpay Test Mode – No real money is charged.',
        };
      },
      async createRefund(): Promise<RefundRequestResult> {
        return { providerRefundId: 'rfnd_123', mode: 'sandbox', status: 'pending' };
      },
      verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
        const expected = crypto.createHmac('sha256', testKeySecret).update(`${orderId}|${paymentId}`).digest('hex');
        return expected === signature;
      },
      verifyWebhookSignature(rawBody: string, signature: string): boolean {
        const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
        return expected === signature;
      },
    };

    const rzpApp = createDriveHubApp(storeRef, rzpProvider);
    const rzpServer = http.createServer(rzpApp);
    await new Promise<void>((resolve) => rzpServer.listen(0, '127.0.0.1', resolve));
    const addr = rzpServer.address() as AddressInfo;
    const rzpUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const custARes = await apiJson(rzpUrl, '/api/auth/register', {
        method: 'POST',
        body: { name: 'Riya Sharma', email: 'riya-rzp@example.in', password: 'CustomerPass!123', preferredCityId: 'city-kochi' },
      });
      assert.equal(custARes.status, 201);
      const tokenA = custARes.data.token;

      const custBRes = await apiJson(rzpUrl, '/api/auth/register', {
        method: 'POST',
        body: { name: 'Kabir Das', email: 'kabir-rzp@example.in', password: 'CustomerPass!123', preferredCityId: 'city-kochi' },
      });
      assert.equal(custBRes.status, 201);
      const tokenB = custBRes.data.token;

      const b1 = await apiJson(rzpUrl, '/api/bookings', {
        method: 'POST',
        token: tokenA,
        body: {
          vehicleId: dealerAVehId,
          startDate: addDaysIST(60),
          startTime: '09:00',
          endDate: addDaysIST(62),
          endTime: '09:00',
          addonIds: [],
          deliveryRequested: false,
          paymentMethod: 'upi',
          idempotencyKey: 'idem-rzp-test-1',
        },
      });
      assert.equal(b1.status, 201);
      assert.equal(b1.data.paymentOrder.checkoutReady, true);
      const orderId1 = b1.data.paymentOrder.orderId;

      const b2 = await apiJson(rzpUrl, '/api/bookings', {
        method: 'POST',
        token: tokenB,
        body: {
          vehicleId: dealerAVehId,
          startDate: addDaysIST(65),
          startTime: '09:00',
          endDate: addDaysIST(67),
          endTime: '09:00',
          addonIds: [],
          deliveryRequested: false,
          paymentMethod: 'card',
          idempotencyKey: 'idem-rzp-test-2',
        },
      });
      assert.equal(b2.status, 201);
      const orderId2 = b2.data.paymentOrder.orderId;

      // Customer B cannot verify Customer A's order (403)
      const crossUser = await apiJson(rzpUrl, '/api/payments/razorpay/verify', {
        method: 'POST',
        token: tokenB,
        body: { razorpay_order_id: orderId1, razorpay_payment_id: 'pay_rzp_001', razorpay_signature: 'bad' },
      });
      assert.equal(crossUser.status, 403);

      // Invalid signature rejected (400)
      const badSig = await apiJson(rzpUrl, '/api/payments/razorpay/verify', {
        method: 'POST',
        token: tokenA,
        body: { razorpay_order_id: orderId1, razorpay_payment_id: 'pay_rzp_001', razorpay_signature: 'forged_sig' },
      });
      assert.equal(badSig.status, 400);

      // Valid HMAC signature confirms booking 1
      const goodSig1 = crypto.createHmac('sha256', testKeySecret).update(`${orderId1}|pay_rzp_001`).digest('hex');
      const okVerify = await apiJson(rzpUrl, '/api/payments/razorpay/verify', {
        method: 'POST',
        token: tokenA,
        body: { razorpay_order_id: orderId1, razorpay_payment_id: 'pay_rzp_001', razorpay_signature: goodSig1 },
      });
      assert.equal(okVerify.status, 200);
      assert.equal(okVerify.data.verified, true);
      assert.equal(okVerify.data.booking.paymentStatus, 'paid');
      assert.equal(okVerify.data.booking.status, 'confirmed');

      // Payment ID reuse across Booking 2 rejected (409)
      const goodSig2 = crypto.createHmac('sha256', testKeySecret).update(`${orderId2}|pay_rzp_001`).digest('hex');
      const reuseRes = await apiJson(rzpUrl, '/api/payments/razorpay/verify', {
        method: 'POST',
        token: tokenB,
        body: { razorpay_order_id: orderId2, razorpay_payment_id: 'pay_rzp_001', razorpay_signature: goodSig2 },
      });
      assert.equal(reuseRes.status, 409);

      // Webhook amount mismatch rejected (400)
      const mismatchPayload = JSON.stringify({
        id: 'evt_mismatch_001',
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_rzp_002', order_id: orderId2, amount: 100 } } },
      });
      const mismatchSig = crypto.createHmac('sha256', webhookSecret).update(mismatchPayload).digest('hex');
      const mismatchRes = await fetch(`${rzpUrl}/api/payments/razorpay/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': mismatchSig, 'x-razorpay-event-id': 'evt_mismatch_001' },
        body: mismatchPayload,
      });
      assert.equal(mismatchRes.status, 400);
    } finally {
      await new Promise<void>((resolve, reject) => rzpServer.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('supports password-confirmed account deletion with safety guards and session revocation', async () => {
    // 1. Sole Super Admin cannot delete their own account (409)
    const adminDelRes = await apiJson(baseUrl, '/api/profile', {
      method: 'DELETE',
      token: superAdminToken,
      body: { password: 'AdminPassword!123' },
    });
    assert.equal(adminDelRes.status, 409);

    // 2. Register a customer, test wrong password (401), then delete account (200)
    const reg = await apiJson(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: {
        name: 'Delete Me User',
        email: 'deleteme@example.in',
        password: 'DeletePass!123',
        preferredCityId: 'city-kochi',
      },
    });
    assert.equal(reg.status, 201);
    const delToken = reg.data.token;

    const badPwDel = await apiJson(baseUrl, '/api/profile', {
      method: 'DELETE',
      token: delToken,
      body: { password: 'WrongPassword!' },
    });
    assert.equal(badPwDel.status, 401);

    const okDel = await apiJson(baseUrl, '/api/profile', {
      method: 'DELETE',
      token: delToken,
      body: { password: 'DeletePass!123' },
    });
    assert.equal(okDel.status, 200);
    assert.equal(okDel.data.deleted, true);

    // Session is revoked and login fails
    const profileAfter = await apiJson(baseUrl, '/api/profile', { token: delToken });
    assert.equal(profileAfter.status, 401);

    const loginAfter = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'deleteme@example.in', password: 'DeletePass!123' },
    });
    assert.equal(loginAfter.status, 401);
  });

  it('supports Super Admin toggleable read-only public preview and Contact form email dispatch', async () => {
    // 1. Public admin preview is disabled by default (403)
    const blockedPreview = await apiJson(baseUrl, '/api/public/admin-preview');
    assert.equal(blockedPreview.status, 403);

    // 2. Super Admin enables publicAdminPreview
    const enableRes = await apiJson(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: superAdminToken,
      body: { publicAdminPreview: true },
    });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.data.settings.publicAdminPreview, true);

    const previewRes = await apiJson(baseUrl, '/api/public/admin-preview');
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.data.readOnly, true);
    assert.ok(previewRes.data.overview.totalCities > 0);
    assert.ok(Array.isArray(previewRes.data.dealers));
    // Sanitized dealer entries must not leak email/phone/gstin/pan
    assert.equal(previewRes.data.dealers[0].email, undefined);
    assert.equal(previewRes.data.dealers[0].gstin, undefined);

    // Admin write endpoints remain strictly protected even when preview is enabled
    const unauthWrite = await apiJson(baseUrl, '/api/admin/backup', { method: 'POST' });
    assert.equal(unauthWrite.status, 401);

    // Disable public preview back
    await apiJson(baseUrl, '/api/admin/settings', {
      method: 'PUT',
      token: superAdminToken,
      body: { publicAdminPreview: false },
    });

    // 3. Contact page validation & email dispatch via Resend
    const badContact = await apiJson(baseUrl, '/api/contact', {
      method: 'POST',
      body: { name: 'V', email: 'not-an-email', subject: 'Hi', message: 'short' },
    });
    assert.equal(badContact.status, 400);

    const prevEmailProv = process.env.EMAIL_PROVIDER;
    const prevResendKey = process.env.RESEND_API_KEY;
    const prevEmailFrom = process.env.EMAIL_FROM;
    const originalFetch = globalThis.fetch;

    try {
      process.env.EMAIL_PROVIDER = 'resend';
      process.env.RESEND_API_KEY = 're_test_contact_key';
      process.env.EMAIL_FROM = 'DriveHub <noreply@drivehub.in>';
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('api.resend.com')) {
          return new Response(JSON.stringify({ id: 'contact_email_001' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      }) as typeof fetch;

      const okContact = await apiJson(baseUrl, '/api/contact', {
        method: 'POST',
        body: {
          name: 'Vishnu',
          email: 'vkr70628@gmail.com',
          subject: 'Fleet partnership inquiry',
          message: 'Hello DriveHub team, I would like to inquire about Kochi bookings.',
        },
      });
      assert.equal(okContact.status, 201);
      assert.equal(okContact.data.submitted, true);
      assert.equal(okContact.data.emailSent, true);
      assert.equal(okContact.data.deliveryStatus, 'sent');
    } finally {
      globalThis.fetch = originalFetch;
      if (prevEmailProv === undefined) delete process.env.EMAIL_PROVIDER;
      else process.env.EMAIL_PROVIDER = prevEmailProv;
      if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevResendKey;
      if (prevEmailFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevEmailFrom;
    }
  });

  it('allows dealers to publish, toggle, and delete offer announcements while enforcing dealer isolation', async () => {
    const pubBefore = await apiJson(baseUrl, '/api/offers');
    assert.equal(pubBefore.status, 200);
    assert.ok(Array.isArray(pubBefore.data.offers));
    assert.ok(pubBefore.data.offers.length >= 1);

    // Dealer A publishes an offer
    const created = await apiJson(baseUrl, '/api/dealer/offers', {
      method: 'POST',
      token: dealerAToken,
      body: {
        title: 'Monsoon Drive Offer: 15% OFF on SUVs in Kochi',
        badgeText: 'MONSOON',
        promoCode: 'INDIA500',
        cityId: 'city-kochi',
      },
    });
    assert.equal(created.status, 201);
    const offerId = created.data.offer.id;
    assert.equal(created.data.offer.badgeText, 'MONSOON');
    assert.equal(created.data.offer.cityName, 'Kochi');

    // Public offers endpoint reflects the new active offer
    const pubAfter = await apiJson(baseUrl, '/api/offers?cityId=city-kochi');
    assert.equal(pubAfter.status, 200);
    assert.ok(pubAfter.data.offers.some((o: any) => o.id === offerId));

    // Dealer B cannot update or delete Dealer A's offer
    const crossPatch = await apiJson(baseUrl, `/api/dealer/offers/${offerId}`, {
      method: 'PATCH',
      token: dealerBToken,
      body: { active: false },
    });
    assert.equal(crossPatch.status, 404);

    const crossDelete = await apiJson(baseUrl, `/api/dealer/offers/${offerId}`, {
      method: 'DELETE',
      token: dealerBToken,
    });
    assert.equal(crossDelete.status, 404);

    // Dealer A pauses and deletes its own offer
    const paused = await apiJson(baseUrl, `/api/dealer/offers/${offerId}`, {
      method: 'PATCH',
      token: dealerAToken,
      body: { active: false },
    });
    assert.equal(paused.status, 200);
    assert.equal(paused.data.offer.active, false);

    const pubPaused = await apiJson(baseUrl, '/api/offers');
    assert.ok(!pubPaused.data.offers.some((o: any) => o.id === offerId));

    const deleted = await apiJson(baseUrl, `/api/dealer/offers/${offerId}`, {
      method: 'DELETE',
      token: dealerAToken,
    });
    assert.equal(deleted.status, 200);
  });
});

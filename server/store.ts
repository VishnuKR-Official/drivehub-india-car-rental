import crypto from 'crypto';
import type {
  AuditLogEntry,
  Booking,
  BookingEvent,
  BookingIncident,
  BookingInspection,
  BookingQuote,
  BookingStatus,
  CancellationTier,
  CityAnalyticsRow,
  CityDealerAssignment,
  CityHub,
  CustomerDocType,
  CustomerDocument,
  Dealer,
  DealerOffer,
  DealerOverviewMetrics,
  DealerPermission,
  DealerStatus,
  DisputeRecord,
  IndianPaymentMethod,
  InvoiceRecord,
  LedgerEntry,
  NotificationRecord,
  PaymentStatus,
  PaymentTransaction,
  PlatformSettings,
  PromoCode,
  RefundRecord,
  SettlementRecord,
  StatePolicy,
  SuperAdminOverview,
  SupportMessage,
  SupportTicket,
  TaxRule,
  UserProfile,
  UserRole,
  Vehicle,
  VehicleCategory,
  VehicleComplianceDoc,
  VehicleDocType,
  VehicleMaintenanceLog,
  VehicleStatus,
  VerificationStatus,
} from '../src/shared/types.ts';
import {
  BOOKING_ADDONS,
  DEFAULT_ROLE_PERMISSIONS,
  INDIAN_STATES,
} from '../src/shared/types.ts';
import { addDaysIST, applyBps } from '../src/shared/currency.ts';
import { buildIndianCitySeeds } from './indianCities.ts';
import { openDriveHubDatabase } from './db.ts';
import {
  decryptSensitive,
  deleteSecureUpload,
  encryptSensitive,
  logEvent,
  maskSecret,
} from './security.ts';
import { generateOtpCode, generateOpaqueToken, hashToken, isSmsConfigured } from './auth.ts';
import { isEmailConfigured, isPushConfigured } from './config.ts';
import { renderDriveHubEmail, sendTransactionalEmail } from './email.ts';
import { sendFcmPushNotification } from './push.ts';
import type { ManualUpiSubmission } from '../src/shared/types.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
}

const IMAGE_URLS = {
  sedan: '/src/assets/images/car_sedan_studio_1797663820310.jpg',
  suv: '/src/assets/images/car_suv_urban_1797663821664.jpg',
  heroSuv: '/src/assets/images/hero_suv_coastal_1797663822418.jpg',
  convertible: '/src/assets/images/car_convertible_road_1797663820972.jpg',
  compact: '/src/assets/images/car_hatchback_city_1797663818948.jpg',
  van: '/src/assets/images/car_van_travel_1797663822417.jpg',
};

function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function diffDaysInclusiveMin1(startDate: string, endDate: string): number {
  const s = Date.parse(`${startDate}T00:00:00Z`);
  const e = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(s) || Number.isNaN(e) || e <= s) return 0;
  return Math.max(1, Math.round((e - s) / 86400000));
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function docStatusFromExpiry(expiryDate: string): 'valid' | 'expiring_soon' | 'expired' {
  const today = addDaysIST(0);
  if (!expiryDate || expiryDate < today) return 'expired';
  const soon = addDaysIST(30);
  if (expiryDate <= soon) return 'expiring_soon';
  return 'valid';
}

export function createDriveHubStore(customDbPath?: string) {
  const { db, dbPath, uploadsDir, backupsDir, withTransaction, backupDatabase, checkHealth, close } =
    openDriveHubDatabase(customDbPath);

  seedIfEmpty();
  refreshAllVehicleCompliance();

  function addAudit(entry: Omit<AuditLogEntry, 'id' | 'createdAt'>): void {
    const id = `aud-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, entry.actorId, entry.actorName, entry.actorRole, entry.action, entry.entityType, entry.entityId, entry.summary, now);
    logEvent('info', `audit.${entry.action}`, {
      entityType: entry.entityType,
      entityId: entry.entityId,
      actorRole: entry.actorRole,
    });
  }

  function addBookingEvent(input: {
    bookingId: string;
    eventType: string;
    summary: string;
    actorId: string;
    actorName: string;
    actorRole: UserRole;
  }): void {
    db.prepare(
      `INSERT INTO booking_events (id, booking_id, event_type, summary, actor_id, actor_name, actor_role, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `evt-${crypto.randomUUID().slice(0, 8)}`,
      input.bookingId,
      input.eventType,
      input.summary,
      input.actorId,
      input.actorName,
      input.actorRole,
      new Date().toISOString()
    );
  }

  function addLedgerEntry(entry: Omit<LedgerEntry, 'id' | 'currency' | 'createdAt'>): void {
    db.prepare(
      `INSERT INTO ledger_entries (id, booking_id, booking_reference, dealer_id, customer_id, entry_type, direction, amount_paise, currency, description, reference_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'INR', ?, ?, ?)`
    ).run(
      `ldg-${crypto.randomUUID().slice(0, 8)}`,
      entry.bookingId,
      entry.bookingReference,
      entry.dealerId,
      entry.customerId,
      entry.entryType,
      entry.direction,
      Math.max(0, Math.round(entry.amountPaise)),
      entry.description,
      entry.referenceId,
      new Date().toISOString()
    );
  }

  function queueNotification(input: {
    userId: string;
    eventType: string;
    title: string;
    body: string;
    channels?: Array<'in_app' | 'email' | 'sms' | 'push'>;
  }): void {
    const channels = input.channels || ['in_app'];
    const now = new Date().toISOString();
    const userRow = db.prepare('SELECT email, name, notifications_email, notifications_push FROM users WHERE id = ?').get(input.userId) as
      | { email?: string; name?: string; notifications_email?: number; notifications_push?: number }
      | undefined;

    const hasEmail = isEmailConfigured();
    const hasSms = isSmsConfigured();
    const hasPush = isPushConfigured();

    for (const channel of channels) {
      if (channel === 'email' && userRow && Number(userRow.notifications_email) === 0) continue;
      if (channel === 'push' && userRow && Number(userRow.notifications_push) === 0) continue;

      const configured =
        channel === 'in_app' ||
        (channel === 'email' && hasEmail) ||
        (channel === 'sms' && hasSms) ||
        (channel === 'push' && hasPush);
      const deliveryStatus =
        channel === 'in_app'
          ? 'delivered_in_app'
          : configured
          ? 'queued_provider'
          : 'configuration_required';
      const ntfId = `ntf-${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO notifications (id, user_id, channel, event_type, title, body, delivery_status, read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(
        ntfId,
        input.userId,
        channel,
        input.eventType,
        input.title,
        input.body,
        deliveryStatus,
        now
      );

      if (channel === 'email' && hasEmail && userRow?.email) {
        const rendered = renderDriveHubEmail({
          heading: input.title,
          intro: input.body,
        });
        sendTransactionalEmail({
          to: String(userRow.email),
          subject: `[DriveHub] ${input.title}`,
          html: rendered.html,
          text: rendered.text,
          eventType: input.eventType,
        })
          .then((res) => {
            try {
              db.prepare('UPDATE notifications SET delivery_status = ? WHERE id = ?').run(res.status, ntfId);
            } catch {
              // Ignore if DB already closed during shutdown/test teardown
            }
          })
          .catch(() => {});
      }

      if (channel === 'push' && hasPush) {
        const tokenRows = db
          .prepare('SELECT token FROM push_tokens WHERE user_id = ?')
          .all(input.userId) as Array<{ token: string }>;
        const tokens = tokenRows.map((r) => String(r.token));
        sendFcmPushNotification({
          tokens,
          title: input.title,
          body: input.body,
          eventType: input.eventType,
        })
          .then((res) => {
            try {
              db.prepare('UPDATE notifications SET delivery_status = ? WHERE id = ?').run(res.status, ntfId);
              if (res.invalidTokens.length > 0) {
                const del = db.prepare('DELETE FROM push_tokens WHERE token = ?');
                for (const bad of res.invalidTokens) {
                  del.run(bad);
                }
              }
            } catch {
              // Ignore if DB already closed during shutdown/test teardown
            }
          })
          .catch(() => {});
      }
    }
  }

  function seedIfEmpty(): void {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM cities').get() as { cnt: number };
    if (countRow && Number(countRow.cnt) > 0) return;

    withTransaction(() => {
      const now = new Date().toISOString();
      const cities = buildIndianCitySeeds();
      const insertCity = db.prepare(
        `INSERT INTO cities (id, name, state, state_code, region_tag, country_code, country, timezone, status, pickup_info, popular, created_at)
         VALUES (?, ?, ?, ?, ?, 'IN', 'India', 'Asia/Kolkata', ?, ?, ?, ?)`
      );
      for (const c of cities) {
        insertCity.run(
          c.id,
          c.name,
          c.state,
          c.stateCode,
          c.regionTag || null,
          c.status,
          c.pickupInfo,
          c.popular ? 1 : 0,
          now
        );
      }

      const dealersSeed = [
        {
          id: 'dlr-malabar',
          name: 'Malabar Drive Mobility',
          legalName: 'Malabar Drive Mobility Pvt. Ltd.',
          gstin: '32AABCM4821F1Z5',
          pan: 'AABCM4821F',
          email: 'ops@malabardrive.in',
          phone: '+91 484 402 1800',
          state: 'Kerala',
          stateCode: 'KL',
          address: 'NH 66 Bypass, Edappally, Kochi, Kerala',
          pincode: '682024',
          status: 'approved' as DealerStatus,
          verified: true,
          docs: [
            { id: 'doc-1', label: 'GST Registration Certificate', reference: '32AABCM4821F1Z5', verified: true, uploadedAt: now },
            { id: 'doc-2', label: 'Rent-a-Cab Licence (KL MVD)', reference: 'KL-RAC-07-2024', verified: true, uploadedAt: now },
          ],
          commissionBps: 1200,
          bankSummary: 'HDFC Bank •••• 4821 (Kochi)',
          bankAccount: '50200019284821',
          bankIfsc: 'HDFC0000123',
        },
        {
          id: 'dlr-deccan',
          name: 'Deccan Fleet Works',
          legalName: 'Deccan Fleet Works LLP',
          gstin: '29AABCD7719K1Z2',
          pan: 'AABCD7719K',
          email: 'fleet@deccanworks.in',
          phone: '+91 80 4123 9900',
          state: 'Karnataka',
          stateCode: 'KA',
          address: '100 Feet Road, Indiranagar, Bengaluru, Karnataka',
          pincode: '560038',
          status: 'approved' as DealerStatus,
          verified: true,
          docs: [
            { id: 'doc-3', label: 'GST Registration Certificate', reference: '29AABCD7719K1Z2', verified: true, uploadedAt: now },
          ],
          commissionBps: 1100,
          bankSummary: 'ICICI Bank •••• 7719 (Bengaluru)',
          bankAccount: '000205017719',
          bankIfsc: 'ICIC0000002',
        },
        {
          id: 'dlr-coastal',
          name: 'Coastal Motors Chennai',
          legalName: 'Coastal Motors Mobility Pvt. Ltd.',
          gstin: '33AAACC3091M1Z8',
          pan: 'AAACC3091M',
          email: 'desk@coastalmotors.in',
          phone: '+91 44 2250 3100',
          state: 'Tamil Nadu',
          stateCode: 'TN',
          address: 'GST Road, Guindy, Chennai, Tamil Nadu',
          pincode: '600032',
          status: 'approved' as DealerStatus,
          verified: true,
          docs: [
            { id: 'doc-5', label: 'GST Registration Certificate', reference: '33AAACC3091M1Z8', verified: true, uploadedAt: now },
          ],
          commissionBps: 1200,
          bankSummary: 'Axis Bank •••• 3091 (Chennai)',
          bankAccount: '918020033091',
          bankIfsc: 'UTIB0000006',
        },
        {
          id: 'dlr-westgate',
          name: 'WestGate Rentals',
          legalName: 'WestGate Auto Rentals Pvt. Ltd.',
          gstin: '27AAACW9102D1Z1',
          pan: 'AAACW9102D',
          email: 'support@westgaterentals.in',
          phone: '+91 22 6140 8822',
          state: 'Maharashtra',
          stateCode: 'MH',
          address: 'Andheri-Kurla Road, Chakala, Mumbai, Maharashtra',
          pincode: '400093',
          status: 'approved' as DealerStatus,
          verified: true,
          docs: [
            { id: 'doc-6', label: 'GST Registration Certificate', reference: '27AAACW9102D1Z1', verified: true, uploadedAt: now },
          ],
          commissionBps: 1300,
          bankSummary: 'Kotak Mahindra Bank •••• 9102 (Mumbai)',
          bankAccount: '4412009102',
          bankIfsc: 'KKBK0000631',
        },
        {
          id: 'dlr-capital',
          name: 'Capital Auto NCR',
          legalName: 'Capital Auto Mobility Pvt. Ltd.',
          gstin: '07AAACC5194R1Z4',
          pan: 'AAACC5194R',
          email: 'bookings@capitalautoncr.in',
          phone: '+91 11 4560 7200',
          state: 'Delhi',
          stateCode: 'DL',
          address: 'Aerocity Hospitality District, New Delhi',
          pincode: '110037',
          status: 'approved' as DealerStatus,
          verified: true,
          docs: [
            { id: 'doc-7', label: 'GST Registration Certificate', reference: '07AAACC5194R1Z4', verified: true, uploadedAt: now },
          ],
          commissionBps: 1200,
          bankSummary: 'State Bank of India •••• 5194 (New Delhi)',
          bankAccount: '38291005194',
          bankIfsc: 'SBIN0000691',
        },
        {
          id: 'dlr-pinkcity',
          name: 'PinkCity Fleet',
          legalName: 'PinkCity Self Drive LLP',
          gstin: '08AAECP1180Q1Z6',
          pan: 'AAECP1180Q',
          email: 'apply@pinkcityfleet.in',
          phone: '+91 141 270 4490',
          state: 'Rajasthan',
          stateCode: 'RJ',
          address: 'Tonk Road, Malviya Nagar, Jaipur, Rajasthan',
          pincode: '302017',
          status: 'pending' as DealerStatus,
          verified: false,
          docs: [
            { id: 'doc-8', label: 'GST Registration Certificate', reference: '08AAECP1180Q1Z6', verified: false, uploadedAt: now },
          ],
          commissionBps: null,
          bankSummary: 'HDFC Bank •••• 1180 (Jaipur)',
          bankAccount: '50200011801180',
          bankIfsc: 'HDFC0000054',
        },
      ];

      const insertDealer = db.prepare(
        `INSERT INTO dealers (id, name, legal_name, gstin_enc, pan_enc, email, phone, registered_state, registered_state_code, address, pincode, status, verified, documents_json, commission_rate_bps, bank_account_summary, bank_account_enc, bank_ifsc, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const d of dealersSeed) {
        insertDealer.run(
          d.id,
          d.name,
          d.legalName,
          encryptSensitive(d.gstin),
          encryptSensitive(d.pan),
          d.email,
          d.phone,
          d.state,
          d.stateCode,
          d.address,
          d.pincode,
          d.status,
          d.verified ? 1 : 0,
          JSON.stringify(d.docs),
          d.commissionBps,
          d.bankSummary,
          encryptSensitive(d.bankAccount),
          d.bankIfsc,
          now,
          now
        );
      }

      const assignmentsSeed = [
        ['asg-kochi', 'city-kochi', 'dlr-malabar', 'Initial Ernakulam / Kochi regional partner'],
        ['asg-thrissur', 'city-thrissur', 'dlr-malabar', 'Multi-city expansion under approved Kerala operator'],
        ['asg-bengaluru', 'city-bengaluru', 'dlr-deccan', 'Initial Bengaluru launch partner'],
        ['asg-hyderabad', 'city-hyderabad', 'dlr-deccan', 'Multi-city Deccan corridor assignment'],
        ['asg-chennai', 'city-chennai', 'dlr-coastal', 'Initial Chennai airport & city hub partner'],
        ['asg-mumbai', 'city-mumbai', 'dlr-westgate', 'Initial Mumbai MMR partner'],
        ['asg-pune', 'city-pune', 'dlr-westgate', 'Multi-city Maharashtra corridor assignment'],
        ['asg-new-delhi', 'city-new-delhi', 'dlr-capital', 'Initial Delhi IGI T3 launch operator'],
      ];
      const insertAsg = db.prepare(
        `INSERT INTO city_dealer_assignments (id, city_id, dealer_id, status, effective_from, effective_to, assigned_by, assignment_reason, created_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, NULL, 'system-seed', ?, ?, ?)`
      );
      for (const [id, cityId, dealerId, reason] of assignmentsSeed) {
        insertAsg.run(id, cityId, dealerId, now, reason, now, now);
      }

      const vehiclesSeed = [
        {
          id: 'veh-kl-101',
          dealerId: 'dlr-malabar',
          cityId: 'city-kochi',
          make: 'Tata',
          model: 'Nexon EV Empowered+',
          year: 2025,
          category: 'EV',
          dailyRatePaise: 280000,
          depositPaise: 300000,
          deliveryFeePaise: 35000,
          seats: 5,
          bags: 3,
          transmission: 'Automatic',
          fuelType: 'Electric',
          efficiency: '465 km range',
          reg: 'KL-07-CZ-4421',
          odo: 11240,
          rating: 4.9,
          trips: 46,
          image: IMAGE_URLS.compact,
          pickup: 'COK Airport T3 · Bay B4',
          desc: 'Silent electric compact SUV ideal for Kochi city drives, Fort Kochi errands, and Munnar highway climbs with fast DC charging cable included.',
          features: ['360° camera', 'Ventilated front seats', 'Wireless Android Auto', 'Cruise control', 'Fast charging'],
          featured: true,
        },
        {
          id: 'veh-kl-102',
          dealerId: 'dlr-malabar',
          cityId: 'city-kochi',
          make: 'Toyota',
          model: 'Innova Hycross VX Hybrid',
          year: 2025,
          category: 'MUV',
          dailyRatePaise: 460000,
          depositPaise: 500000,
          deliveryFeePaise: 40000,
          seats: 7,
          bags: 5,
          transmission: 'Automatic',
          fuelType: 'Hybrid',
          efficiency: '23.2 km/l',
          reg: 'KL-07-DA-8910',
          odo: 18450,
          rating: 4.9,
          trips: 61,
          image: IMAGE_URLS.van,
          pickup: 'Edappally Hub · Lane 2',
          desc: 'Spacious seven-seat family hybrid built for Kerala backwater circuits, group airport transfers, and effortless highway fuel economy.',
          features: ['Captain seats', 'Rear AC vents', 'Panoramic sunroof', 'Hybrid efficiency', 'Large luggage bay'],
          featured: true,
        },
        {
          id: 'veh-kl-103',
          dealerId: 'dlr-malabar',
          cityId: 'city-thrissur',
          make: 'Maruti Suzuki',
          model: 'Grand Vitara Alpha',
          year: 2024,
          category: 'SUV',
          dailyRatePaise: 320000,
          depositPaise: 350000,
          deliveryFeePaise: 30000,
          seats: 5,
          bags: 4,
          transmission: 'Automatic',
          fuelType: 'Hybrid',
          efficiency: '27.9 km/l',
          reg: 'KL-08-BZ-2104',
          odo: 15800,
          rating: 4.8,
          trips: 34,
          image: IMAGE_URLS.suv,
          pickup: 'Swaraj Round Hub · Slot 6',
          desc: 'Reliable mid-size hybrid SUV suited for Thrissur, Athirappilly, and Palakkad highway journeys.',
          features: ['Heads-up display', 'Panoramic sunroof', 'Rear camera', 'Keyless entry'],
          featured: false,
        },
        {
          id: 'veh-ka-201',
          dealerId: 'dlr-deccan',
          cityId: 'city-bengaluru',
          make: 'Hyundai',
          model: 'Ioniq 5 Long Range',
          year: 2025,
          category: 'EV',
          dailyRatePaise: 590000,
          depositPaise: 750000,
          deliveryFeePaise: 50000,
          seats: 5,
          bags: 4,
          transmission: 'Automatic',
          fuelType: 'Electric',
          efficiency: '631 km range',
          reg: 'KA-01-EV-9022',
          odo: 9400,
          rating: 4.9,
          trips: 28,
          image: IMAGE_URLS.heroSuv,
          pickup: 'Indiranagar 100ft Rd · Bay 1',
          desc: 'Ultra-fast charging flagship electric crossover tuned for Bengaluru executive travel and Mysuru Expressway runs.',
          features: ['Fast charging', 'ADAS Level 2', 'Vision roof', 'Ventilated seats', 'Bose audio'],
          featured: true,
        },
        {
          id: 'veh-ts-202',
          dealerId: 'dlr-deccan',
          cityId: 'city-hyderabad',
          make: 'Mahindra',
          model: 'XUV700 AX7L',
          year: 2024,
          category: 'SUV',
          dailyRatePaise: 420000,
          depositPaise: 500000,
          deliveryFeePaise: 40000,
          seats: 7,
          bags: 4,
          transmission: 'Automatic',
          fuelType: 'Diesel',
          efficiency: '16.5 km/l',
          reg: 'TS-09-FX-3310',
          odo: 21300,
          rating: 4.8,
          trips: 42,
          image: IMAGE_URLS.suv,
          pickup: 'HITEC City Hub · Level P1',
          desc: 'High-output seven-seat highway SUV equipped with ADAS safety suite for Hyderabad ORR and weekend road trips.',
          features: ['ADAS Level 2', 'Sony 3D audio', 'Panoramic sunroof', 'Rear camera'],
          featured: true,
        },
        {
          id: 'veh-tn-301',
          dealerId: 'dlr-coastal',
          cityId: 'city-chennai',
          make: 'Honda',
          model: 'City ZX e:HEV',
          year: 2024,
          category: 'Sedan',
          dailyRatePaise: 310000,
          depositPaise: 350000,
          deliveryFeePaise: 35000,
          seats: 5,
          bags: 3,
          transmission: 'Automatic',
          fuelType: 'Hybrid',
          efficiency: '27.1 km/l',
          reg: 'TN-01-CV-7745',
          odo: 14120,
          rating: 4.8,
          trips: 39,
          image: IMAGE_URLS.sedan,
          pickup: 'MAA Airport · AeroHub Bay 3',
          desc: 'Refined hybrid executive sedan ideal for Chennai business trips and East Coast Road drives to Puducherry.',
          features: ['LaneWatch camera', 'Cruise control', 'Wireless CarPlay', 'Sunroof'],
          featured: true,
        },
        {
          id: 'veh-mh-401',
          dealerId: 'dlr-westgate',
          cityId: 'city-mumbai',
          make: 'BMW',
          model: '330Li M Sport',
          year: 2025,
          category: 'Luxury',
          dailyRatePaise: 980000,
          depositPaise: 1500000,
          deliveryFeePaise: 65000,
          seats: 5,
          bags: 3,
          transmission: 'Automatic',
          fuelType: 'Petrol',
          efficiency: '15.3 km/l',
          reg: 'MH-02-FZ-0088',
          odo: 6200,
          rating: 5.0,
          trips: 19,
          image: IMAGE_URLS.convertible,
          pickup: 'BKC Executive Desk · Valet 2',
          desc: 'Long-wheelbase luxury sport sedan tailored for Mumbai executive travel and Expressway drives.',
          features: ['Long wheelbase', 'Harman Kardon audio', 'Panoramic roof', 'Parking assistant'],
          featured: true,
        },
        {
          id: 'veh-mh-402',
          dealerId: 'dlr-westgate',
          cityId: 'city-pune',
          make: 'Volkswagen',
          model: 'Virtus GT Plus',
          year: 2024,
          category: 'Sedan',
          dailyRatePaise: 360000,
          depositPaise: 400000,
          deliveryFeePaise: 35000,
          seats: 5,
          bags: 3,
          transmission: 'Automatic',
          fuelType: 'Petrol',
          efficiency: '18.1 km/l',
          reg: 'MH-12-TR-5182',
          odo: 13540,
          rating: 4.8,
          trips: 33,
          image: IMAGE_URLS.sedan,
          pickup: 'PNQ Airport · Koregaon Park',
          desc: 'Crisp German-engineered touring sedan ideal for Pune city commutes and Lonavala weekend escapes.',
          features: ['DSG automatic', 'Ventilated seats', 'Digital cockpit', 'Sunroof'],
          featured: false,
        },
        {
          id: 'veh-dl-501',
          dealerId: 'dlr-capital',
          cityId: 'city-new-delhi',
          make: 'Hyundai',
          model: 'i20 Asta (O)',
          year: 2025,
          category: 'Hatchback',
          dailyRatePaise: 195000,
          depositPaise: 250000,
          deliveryFeePaise: 25000,
          seats: 5,
          bags: 2,
          transmission: 'Manual',
          fuelType: 'Petrol',
          efficiency: '20.4 km/l',
          reg: 'DL-03-CK-8824',
          odo: 7650,
          rating: 4.7,
          trips: 55,
          image: IMAGE_URLS.compact,
          pickup: 'IGI T3 Aerocity · Bay 9',
          desc: 'Nimble city hatchback built for smooth urban navigation across New Delhi and quick NCR business errands.',
          features: ['Bose speakers', 'Electric sunroof', 'Rear camera', 'Wireless charger'],
          featured: false,
        },
      ];

      const insertVeh = db.prepare(
        `INSERT INTO vehicles (id, dealer_id, city_id, make, model, year, category, daily_rate_paise, security_deposit_paise, delivery_available, delivery_fee_paise, seats, bags, transmission, fuel_type, efficiency_label, registration_number, odometer_km, rating, trip_count, status, compliance_suspended, compliance_reason, image_url, pickup_location, description, features_json, featured, blocked_dates_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available', 0, NULL, ?, ?, ?, ?, ?, '[]', ?)`
      );
      const insertVehDoc = db.prepare(
        `INSERT INTO vehicle_documents (id, vehicle_id, dealer_id, doc_type, document_number_enc, expiry_date, mandatory, storage_key, mime_type, verified_by, verified_at, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, NULL, NULL, 'system-seed', ?, ?)`
      );
      const docTypes: VehicleDocType[] = ['rc', 'insurance', 'puc', 'fitness', 'permit'];
      for (const v of vehiclesSeed) {
        insertVeh.run(
          v.id,
          v.dealerId,
          v.cityId,
          v.make,
          v.model,
          v.year,
          v.category,
          v.dailyRatePaise,
          v.depositPaise,
          v.deliveryFeePaise,
          v.seats,
          v.bags,
          v.transmission,
          v.fuelType,
          v.efficiency,
          v.reg,
          v.odo,
          v.rating,
          v.trips,
          v.image,
          v.pickup,
          v.desc,
          JSON.stringify(v.features),
          v.featured ? 1 : 0,
          now
        );
        for (const dt of docTypes) {
          // Make one PUC doc on veh-dl-501 expiring in 12 days to surface expiry reminder UX honestly
          const expiry =
            v.id === 'veh-dl-501' && dt === 'puc'
              ? addDaysIST(12)
              : dt === 'puc'
              ? addDaysIST(180)
              : dt === 'insurance'
              ? addDaysIST(260)
              : addDaysIST(480);
          insertVehDoc.run(
            `vdoc-${v.id}-${dt}`,
            v.id,
            v.dealerId,
            dt,
            encryptSensitive(`${v.reg}-${dt.toUpperCase()}`),
            expiry,
            now,
            now
          );
        }
      }

      const taxRulesSeed: TaxRule[] = [
        {
          id: 'tax-standard-rental',
          name: 'Standard Self-Drive / Rental (5% GST)',
          serviceClassification: 'SAC 996601 - Motor vehicle rental without ITC',
          stateCode: 'ALL',
          vehicleCategory: 'ALL',
          cgstBps: 250,
          sgstBps: 250,
          igstBps: 500,
          cessBps: 0,
          effectiveFrom: '2024-04-01',
          active: true,
          notes: 'Default intra-state CGST 2.5% + SGST 2.5%, or IGST 5% for inter-state billing.',
        },
        {
          id: 'tax-ev-rental',
          name: 'Electric Vehicle Mobility (5% GST)',
          serviceClassification: 'SAC 996601 - Electric passenger vehicle rental',
          stateCode: 'ALL',
          vehicleCategory: 'EV',
          cgstBps: 250,
          sgstBps: 250,
          igstBps: 500,
          cessBps: 0,
          effectiveFrom: '2024-04-01',
          active: true,
          notes: 'Configurable template for EV rentals. Confirm ITC eligibility with CA.',
        },
        {
          id: 'tax-luxury-rental',
          name: 'Luxury & Premium Rental (18% GST)',
          serviceClassification: 'SAC 996601 - Motor vehicle rental with full ITC',
          stateCode: 'ALL',
          vehicleCategory: 'Luxury',
          cgstBps: 900,
          sgstBps: 900,
          igstBps: 1800,
          cessBps: 0,
          effectiveFrom: '2024-04-01',
          active: true,
          notes: 'Configurable 18% GST rule (9% CGST + 9% SGST or 18% IGST).',
        },
      ];
      const insertTax = db.prepare(
        `INSERT INTO tax_rules (id, name, service_classification, state_code, vehicle_category, cgst_bps, sgst_bps, igst_bps, cess_bps, effective_from, active, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const r of taxRulesSeed) {
        insertTax.run(
          r.id,
          r.name,
          r.serviceClassification,
          r.stateCode,
          r.vehicleCategory,
          r.cgstBps,
          r.sgstBps,
          r.igstBps,
          r.cessBps,
          r.effectiveFrom,
          r.active ? 1 : 0,
          r.notes
        );
      }

      const insertPolicy = db.prepare(
        `INSERT INTO state_policies (state_code, state_name, min_driver_age, mandatory_vehicle_docs_json, permit_notes, tax_guidance, legal_review_status, aadhaar_mandatory, retention_days, updated_at)
         VALUES (?, ?, 21, ?, ?, ?, 'requires_professional_review', 0, 365, ?)`
      );
      for (const st of INDIAN_STATES) {
        insertPolicy.run(
          st.code,
          st.name,
          JSON.stringify(['rc', 'insurance', 'puc', 'fitness', 'permit']),
          `Verify ${st.name} Motor Vehicles Department Rent-a-Cab / black-on-yellow commercial permit rules before go-live.`,
          `Confirm place-of-supply GST classification (SAC 996601) and state registration requirements in ${st.name}.`,
          now
        );
      }

      const promosSeed: PromoCode[] = [
        { code: 'INDIA500', label: '₹500 off rentals ₹4,000+', discountPercent: 10, maxDiscountPaise: 50000, minRentalPaise: 400000, active: true },
        { code: 'FIRSTDRIVE', label: '10% off first trip (up to ₹750)', discountPercent: 10, maxDiscountPaise: 75000, minRentalPaise: 250000, active: true },
      ];
      const insertPromo = db.prepare(
        `INSERT INTO promos (code, label, discount_percent, max_discount_paise, min_rental_paise, active)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const p of promosSeed) {
        insertPromo.run(p.code, p.label, p.discountPercent, p.maxDiscountPaise, p.minRentalPaise, p.active ? 1 : 0);
      }

      const offersSeed = [
        {
          id: 'ofr-malabar-1',
          dealerId: 'dlr-malabar',
          dealerName: 'Malabar Drive Fleet',
          cityId: 'city-kochi',
          cityName: 'Kochi',
          title: 'Weekend Kerala Coastal Offer: ₹500 OFF on rentals ₹4,000+ · Free Kochi Airport Pickup',
          badgeText: 'KOCHI OFFER',
          promoCode: 'INDIA500',
        },
        {
          id: 'ofr-deccan-1',
          dealerId: 'dlr-deccan',
          dealerName: 'Deccan Mobility Partners',
          cityId: 'city-bengaluru',
          cityName: 'Bengaluru',
          title: 'First Drive in Bengaluru & Hyderabad: 10% OFF up to ₹750 with code FIRSTDRIVE',
          badgeText: 'HOT DEAL',
          promoCode: 'FIRSTDRIVE',
        },
      ];
      const insertOffer = db.prepare(
        `INSERT INTO dealer_offers (id, dealer_id, dealer_name, city_id, city_name, title, badge_text, promo_code, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      );
      for (const o of offersSeed) {
        insertOffer.run(o.id, o.dealerId, o.dealerName, o.cityId, o.cityName, o.title, o.badgeText, o.promoCode, now, now);
      }

      const defaultSettings: PlatformSettings = {
        defaultCommissionBps: 1200,
        defaultSecurityDepositPaise: 300000,
        defaultDeliveryFeePaise: 35000,
        lateReturnHourlyFeePaise: 30000, // ₹300/hr default
        cancellationTiers: [
          { minHoursBeforePickup: 48, refundPercent: 100, label: '100% rental refund 48+ hours before pickup' },
          { minHoursBeforePickup: 24, refundPercent: 50, label: '50% rental refund 24–48 hours before pickup' },
          { minHoursBeforePickup: 0, refundPercent: 0, label: 'No rental refund within 24 hours; security deposit always refunded' },
        ],
        holdExpiryMinutes: 15,
        paymentProvider: (process.env.PAYMENT_PROVIDER as PlatformSettings['paymentProvider']) || 'manual_sandbox',
        sandboxMode: !Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
        manualUpi: {
          upiId: '',
          displayName: 'DriveHub India',
          instructions: 'Transfer the exact total via any UPI app using the booking payment reference, then submit your 12-digit UTR for verification.',
          allowDealerVerification: false,
        },
        updatedAt: now,
      };
      db.prepare('INSERT INTO settings (id, data_json) VALUES (1, ?)').run(JSON.stringify(defaultSettings));

      addAudit({
        actorId: 'system-seed',
        actorName: 'DriveHub Bootstrap',
        actorRole: 'SUPER_ADMIN',
        action: 'SYSTEM_SEEDED_SQLITE_INDIA',
        entityType: 'city',
        entityId: 'india-root',
        summary: `Initialized transactional SQLite database with ${cities.length} canonical Indian cities, 6 dealers, and 9 compliance-tracked vehicles.`,
      });
    });
  }

  // ---- Row mappers ----
  function mapUser(row: Record<string, unknown> | undefined, revealSensitive = false): StoredUser | undefined {
    if (!row) return undefined;
    const rawDl = decryptSensitive(String(row.dl_number_enc || ''));
    const role = row.role as UserRole;
    const storedPerms = safeJsonParse<DealerPermission[]>(row.permissions_json, []);
    const permissions =
      storedPerms.length > 0
        ? storedPerms
        : role === 'DEALER_OWNER' || role === 'DEALER_ADMIN' || role === 'DEALER_STAFF'
        ? DEFAULT_ROLE_PERMISSIONS[role]
        : [];
    return {
      id: String(row.id),
      name: String(row.name),
      email: String(row.email),
      passwordHash: String(row.password_hash),
      role,
      dealerId: row.dealer_id ? String(row.dealer_id) : null,
      permissions,
      suspended: Boolean(row.suspended),
      phone: String(row.phone || ''),
      phoneVerified: Boolean(row.phone_verified),
      preferredCityId: String(row.preferred_city_id),
      stateCode: String(row.state_code),
      address: String(row.address || ''),
      pincode: String(row.pincode || ''),
      drivingLicenceNumber: revealSensitive ? rawDl : maskSecret(rawDl),
      drivingLicenceExpiry: String(row.dl_expiry || ''),
      kycStatus: (row.kyc_status as VerificationStatus) || 'not_submitted',
      kycReviewerName: row.kyc_reviewer_name ? String(row.kyc_reviewer_name) : null,
      kycReviewedAt: row.kyc_reviewed_at ? String(row.kyc_reviewed_at) : null,
      kycNotes: String(row.kyc_notes || ''),
      preferredLanguage: (row.preferred_language as UserProfile['preferredLanguage']) || 'en',
      notificationsEmail: Boolean(row.notifications_email),
      notificationsSms: Boolean(row.notifications_sms),
      notificationsPush: Boolean(row.notifications_push),
      defaultInsurance: Boolean(row.default_insurance),
      createdAt: String(row.created_at),
    };
  }

  function stripUserSecrets(user: StoredUser): UserProfile {
    const { passwordHash: _ignored, ...safe } = user;
    return safe;
  }

  function mapDealer(row: Record<string, unknown>, includeSensitive = false): Dealer {
    const id = String(row.id);
    const assignedRows = db
      .prepare(
        `SELECT a.city_id, c.name AS city_name
         FROM city_dealer_assignments a
         JOIN cities c ON c.id = a.city_id
         WHERE a.dealer_id = ? AND a.status = 'active'`
      )
      .all(id) as Array<{ city_id: string; city_name: string }>;
    const vCount = (db.prepare("SELECT COUNT(*) AS cnt FROM vehicles WHERE dealer_id = ? AND status != 'retired'").get(id) as { cnt: number }).cnt;
    const bCount = (db.prepare('SELECT COUNT(*) AS cnt FROM bookings WHERE dealer_id = ?').get(id) as { cnt: number }).cnt;

    const gstinRaw = decryptSensitive(String(row.gstin_enc || ''));
    const panRaw = decryptSensitive(String(row.pan_enc || ''));
    const bankRaw = decryptSensitive(String(row.bank_account_enc || ''));

    return {
      id,
      name: String(row.name),
      legalName: String(row.legal_name),
      gstin: includeSensitive ? gstinRaw : maskSecret(gstinRaw, 4),
      pan: includeSensitive ? panRaw : maskSecret(panRaw, 3),
      email: String(row.email),
      phone: String(row.phone),
      registeredState: String(row.registered_state),
      registeredStateCode: String(row.registered_state_code),
      address: String(row.address),
      pincode: String(row.pincode || ''),
      status: row.status as DealerStatus,
      verified: Boolean(row.verified),
      documents: safeJsonParse(row.documents_json, []),
      commissionRateBps: row.commission_rate_bps === null || row.commission_rate_bps === undefined ? null : Number(row.commission_rate_bps),
      bankAccountSummary: String(row.bank_account_summary || ''),
      bankAccountNumberMasked: maskSecret(bankRaw, 4),
      bankIfsc: includeSensitive ? String(row.bank_ifsc || '') : undefined,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      assignedCityIds: assignedRows.map((r) => r.city_id),
      assignedCityNames: assignedRows.map((r) => r.city_name),
      vehicleCount: Number(vCount),
      bookingCount: Number(bCount),
    };
  }

  function mapCity(row: Record<string, unknown>): CityHub {
    const id = String(row.id);
    const status = row.status as CityHub['status'];
    const activeAsg = db
      .prepare(
        `SELECT a.dealer_id, d.name AS dealer_name, d.status AS dealer_status
         FROM city_dealer_assignments a
         JOIN dealers d ON d.id = a.dealer_id
         WHERE a.city_id = ? AND a.status = 'active'
         LIMIT 1`
      )
      .get(id) as { dealer_id: string; dealer_name: string; dealer_status: DealerStatus } | undefined;
    const isOperable = Boolean(status === 'active' && activeAsg && activeAsg.dealer_status === 'approved');
    let vehicleCount = 0;
    let availableCount = 0;
    if (isOperable && activeAsg) {
      const counts = db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(CASE WHEN status = 'available' AND compliance_suspended = 0 THEN 1 ELSE 0 END) AS avail
           FROM vehicles
           WHERE city_id = ? AND dealer_id = ? AND status != 'retired'`
        )
        .get(id, activeAsg.dealer_id) as { total: number; avail: number | null };
      vehicleCount = Number(counts.total || 0);
      availableCount = Number(counts.avail || 0);
    }
    const activeBookingsCount = Number(
      (db.prepare("SELECT COUNT(*) AS cnt FROM bookings WHERE city_id = ? AND status IN ('confirmed', 'active')").get(id) as { cnt: number }).cnt
    );

    return {
      id,
      name: String(row.name),
      state: String(row.state),
      stateCode: String(row.state_code),
      regionTag: row.region_tag ? String(row.region_tag) : undefined,
      countryCode: 'IN',
      country: 'India',
      timezone: 'Asia/Kolkata',
      status,
      pickupInfo: String(row.pickup_info || ''),
      popular: Boolean(row.popular),
      serviceAvailability: status !== 'active' ? 'inactive' : isOperable ? 'available' : 'coming_soon',
      activeDealerId: isOperable && activeAsg ? activeAsg.dealer_id : null,
      activeDealerName: isOperable && activeAsg ? activeAsg.dealer_name : null,
      vehicleCount,
      availableCount,
      activeBookingsCount,
    };
  }

  function mapVehicleDoc(row: Record<string, unknown>, revealNumber = false): VehicleComplianceDoc {
    const expiryDate = String(row.expiry_date || '');
    const rawNum = decryptSensitive(String(row.document_number_enc || ''));
    return {
      id: String(row.id),
      vehicleId: String(row.vehicle_id),
      dealerId: String(row.dealer_id),
      docType: row.doc_type as VehicleDocType,
      documentNumber: revealNumber ? rawNum : maskSecret(rawNum, 4),
      expiryDate,
      mandatory: Boolean(row.mandatory),
      status: docStatusFromExpiry(expiryDate),
      storageKey: row.storage_key ? String(row.storage_key) : null,
      mimeType: row.mime_type ? String(row.mime_type) : null,
      verifiedBy: row.verified_by ? String(row.verified_by) : null,
      verifiedAt: row.verified_at ? String(row.verified_at) : null,
      uploadedAt: String(row.uploaded_at),
    };
  }

  function mapVehicle(row: Record<string, unknown>, includeDocs = false): Vehicle {
    const id = String(row.id);
    const cityRow = db.prepare('SELECT name, state FROM cities WHERE id = ?').get(String(row.city_id)) as { name: string; state: string } | undefined;
    const dealerRow = db.prepare('SELECT name FROM dealers WHERE id = ?').get(String(row.dealer_id)) as { name: string } | undefined;
    let documents: VehicleComplianceDoc[] | undefined;
    let expiringDocsCount = 0;
    let expiredDocsCount = 0;
    if (includeDocs) {
      const docRows = db.prepare('SELECT * FROM vehicle_documents WHERE vehicle_id = ? ORDER BY doc_type ASC').all(id);
      documents = docRows.map((r) => mapVehicleDoc(r, true));
      expiringDocsCount = documents.filter((d) => d.status === 'expiring_soon').length;
      expiredDocsCount = documents.filter((d) => d.status === 'expired').length;
    }
    return {
      id,
      dealerId: String(row.dealer_id),
      cityId: String(row.city_id),
      make: String(row.make),
      model: String(row.model),
      year: Number(row.year),
      category: row.category as VehicleCategory,
      dailyRatePaise: Number(row.daily_rate_paise),
      securityDepositPaise: Number(row.security_deposit_paise),
      deliveryAvailable: Boolean(row.delivery_available),
      deliveryFeePaise: Number(row.delivery_fee_paise),
      seats: Number(row.seats),
      bags: Number(row.bags),
      transmission: row.transmission as Vehicle['transmission'],
      fuelType: row.fuel_type as Vehicle['fuelType'],
      efficiencyLabel: String(row.efficiency_label),
      registrationNumber: String(row.registration_number),
      odometerKm: Number(row.odometer_km),
      rating: Number(row.rating),
      tripCount: Number(row.trip_count),
      status: row.status as VehicleStatus,
      complianceSuspended: Boolean(row.compliance_suspended),
      complianceReason: row.compliance_reason ? String(row.compliance_reason) : null,
      imageUrl: String(row.image_url || ''),
      pickupLocation: String(row.pickup_location),
      description: String(row.description),
      features: safeJsonParse<string[]>(row.features_json, []),
      featured: Boolean(row.featured),
      blockedDates: safeJsonParse(row.blocked_dates_json, []),
      cityName: cityRow?.name || 'Unknown city',
      state: cityRow?.state || '',
      dealerName: dealerRow?.name || 'Unassigned dealer',
      documents,
      expiringDocsCount,
      expiredDocsCount,
    };
  }

  function mapBooking(row: Record<string, unknown>): Booking {
    return {
      id: String(row.id),
      reference: String(row.reference),
      idempotencyKey: String(row.idempotency_key),
      customerId: String(row.customer_id),
      customerName: String(row.customer_name),
      customerEmail: String(row.customer_email),
      customerPhone: String(row.customer_phone),
      vehicleId: String(row.vehicle_id),
      vehicleTitle: String(row.vehicle_title),
      vehicleImage: String(row.vehicle_image),
      vehicleCategory: row.vehicle_category as VehicleCategory,
      registrationNumber: String(row.registration_number),
      dealerId: String(row.dealer_id),
      dealerName: String(row.dealer_name),
      cityId: String(row.city_id),
      cityName: String(row.city_name),
      state: String(row.state),
      pickupLocation: String(row.pickup_location),
      deliveryRequested: Boolean(row.delivery_requested),
      deliveryAddress: String(row.delivery_address || ''),
      startDate: String(row.start_date),
      startTime: String(row.start_time),
      endDate: String(row.end_date),
      endTime: String(row.end_time),
      days: Number(row.days),
      addonIds: safeJsonParse(row.addon_ids_json, []),
      paymentMethod: row.payment_method as IndianPaymentMethod,
      paymentOrderId: row.payment_order_id ? String(row.payment_order_id) : null,
      paymentId: row.payment_id ? String(row.payment_id) : null,
      priceSnapshot: safeJsonParse(row.price_snapshot_json, {} as Booking['priceSnapshot']),
      taxSnapshot: safeJsonParse(row.tax_snapshot_json, {} as Booking['taxSnapshot']),
      commissionSnapshot: safeJsonParse(row.commission_snapshot_json, {} as Booking['commissionSnapshot']),
      cancellationPolicySnapshot: safeJsonParse<CancellationTier[]>(row.cancellation_policy_json, []),
      paymentStatus: row.payment_status as PaymentStatus,
      status: row.status as BookingStatus,
      refundAmountPaise: Number(row.refund_amount_paise || 0),
      depositStatus: (row.deposit_status as Booking['depositStatus']) || 'held',
      depositDeductedPaise: Number(row.deposit_deducted_paise || 0),
      lateReturnHours: Number(row.late_return_hours || 0),
      lateReturnFeePaise: Number(row.late_return_fee_paise || 0),
      damageFeePaise: Number(row.damage_fee_paise || 0),
      extensionCount: Number(row.extension_count || 0),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  function mapTaxRule(row: Record<string, unknown>): TaxRule {
    return {
      id: String(row.id),
      name: String(row.name),
      serviceClassification: String(row.service_classification),
      stateCode: String(row.state_code),
      vehicleCategory: row.vehicle_category as TaxRule['vehicleCategory'],
      cgstBps: Number(row.cgst_bps),
      sgstBps: Number(row.sgst_bps),
      igstBps: Number(row.igst_bps),
      cessBps: Number(row.cess_bps || 0),
      effectiveFrom: String(row.effective_from),
      active: Boolean(row.active),
      notes: String(row.notes || ''),
    };
  }

  function getSettings(): PlatformSettings {
    const row = db.prepare('SELECT data_json FROM settings WHERE id = 1').get() as { data_json: string };
    const parsed = safeJsonParse<PlatformSettings>(row?.data_json, {
      defaultCommissionBps: 1200,
      defaultSecurityDepositPaise: 300000,
      defaultDeliveryFeePaise: 35000,
      lateReturnHourlyFeePaise: 30000,
      cancellationTiers: [],
      holdExpiryMinutes: 15,
      paymentProvider: 'manual_sandbox',
      sandboxMode: true,
      manualUpi: {
        upiId: '',
        displayName: 'DriveHub India',
        instructions: 'Transfer the exact total via any UPI app using the booking payment reference, then submit your 12-digit UTR for verification.',
        allowDealerVerification: false,
      },
      updatedAt: new Date().toISOString(),
    });
    if (!parsed.manualUpi) {
      parsed.manualUpi = {
        upiId: '',
        displayName: 'DriveHub India',
        instructions: 'Transfer the exact total via any UPI app using the booking payment reference, then submit your 12-digit UTR for verification.',
        allowDealerVerification: false,
      };
    }
    return parsed;
  }

  function getActiveAssignmentForCity(cityId: string): CityDealerAssignment | undefined {
    const row = db
      .prepare("SELECT * FROM city_dealer_assignments WHERE city_id = ? AND status = 'active' LIMIT 1")
      .get(cityId);
    if (!row) return undefined;
    return {
      id: String(row.id),
      cityId: String(row.city_id),
      dealerId: String(row.dealer_id),
      status: row.status as 'active' | 'ended',
      effectiveFrom: String(row.effective_from),
      effectiveTo: row.effective_to ? String(row.effective_to) : null,
      assignedBy: String(row.assigned_by),
      assignmentReason: String(row.assignment_reason),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  function getAssignedCityIdsForDealer(dealerId: string): string[] {
    const rows = db
      .prepare("SELECT city_id FROM city_dealer_assignments WHERE dealer_id = ? AND status = 'active'")
      .all(dealerId) as Array<{ city_id: string }>;
    return rows.map((r) => r.city_id);
  }

  function refreshVehicleCompliance(vehicleId: string): { suspended: boolean; reason: string | null } {
    const docs = db
      .prepare('SELECT doc_type, expiry_date, mandatory FROM vehicle_documents WHERE vehicle_id = ?')
      .all(vehicleId) as Array<{ doc_type: string; expiry_date: string; mandatory: number }>;
    const today = addDaysIST(0);
    const expiredMandatory = docs.filter((d) => d.mandatory && (!d.expiry_date || d.expiry_date < today));
    if (expiredMandatory.length > 0) {
      const reason = `Auto-suspended: expired mandatory document(s): ${expiredMandatory.map((d) => d.doc_type.toUpperCase()).join(', ')}`;
      db.prepare('UPDATE vehicles SET compliance_suspended = 1, compliance_reason = ? WHERE id = ?').run(reason, vehicleId);
      return { suspended: true, reason };
    }
    db.prepare('UPDATE vehicles SET compliance_suspended = 0, compliance_reason = NULL WHERE id = ?').run(vehicleId);
    return { suspended: false, reason: null };
  }

  function refreshAllVehicleCompliance(): void {
    const rows = db.prepare('SELECT id FROM vehicles').all() as Array<{ id: string }>;
    for (const r of rows) {
      refreshVehicleCompliance(r.id);
    }
  }

  function pruneExpiredHolds(): void {
    db.prepare('DELETE FROM booking_holds WHERE expires_at <= ?').run(new Date().toISOString());
  }

  function selectTaxRule(stateCode: string, category: VehicleCategory): TaxRule {
    const rows = db.prepare('SELECT * FROM tax_rules WHERE active = 1').all().map(mapTaxRule);
    return (
      rows.find((r) => r.stateCode === stateCode && r.vehicleCategory === category) ||
      rows.find((r) => r.stateCode === 'ALL' && r.vehicleCategory === category) ||
      rows.find((r) => r.stateCode === stateCode && r.vehicleCategory === 'ALL') ||
      rows.find((r) => r.stateCode === 'ALL' && r.vehicleCategory === 'ALL') || {
        id: 'tax-fallback',
        name: 'Standard Rental GST (5%)',
        serviceClassification: 'SAC 996601',
        stateCode: 'ALL',
        vehicleCategory: 'ALL',
        cgstBps: 250,
        sgstBps: 250,
        igstBps: 500,
        cessBps: 0,
        effectiveFrom: '2024-04-01',
        active: true,
        notes: 'Fallback rule',
      }
    );
  }

  function isVehicleAvailableForDates(
    vehicleId: string,
    startDate: string,
    endDate: string,
    excludeBookingId?: string,
    excludeHoldUserId?: string
  ): { available: boolean; reason?: string } {
    pruneExpiredHolds();
    const row = db.prepare('SELECT blocked_dates_json, status, compliance_suspended, compliance_reason FROM vehicles WHERE id = ?').get(vehicleId);
    if (!row) return { available: false, reason: 'Vehicle not found.' };
    if (Boolean(row.compliance_suspended)) {
      return { available: false, reason: String(row.compliance_reason || 'Suspended due to expired compliance document.') };
    }
    if (row.status === 'maintenance' || row.status === 'retired') {
      return { available: false, reason: 'Vehicle is currently unavailable for maintenance.' };
    }
    const blockedDates = safeJsonParse<Array<{ startDate: string; endDate: string; reason: string }>>(row.blocked_dates_json, []);
    const blocked = blockedDates.find((b) => rangesOverlap(startDate, endDate, b.startDate, b.endDate));
    if (blocked) {
      return { available: false, reason: `Blocked (${blocked.reason}) from ${blocked.startDate} to ${blocked.endDate}.` };
    }
    const bConflict = db
      .prepare(
        `SELECT start_date, end_date FROM bookings
         WHERE vehicle_id = ?
           AND id != ?
           AND status IN ('pending_payment', 'confirmed', 'active')
           AND start_date < ? AND ? < end_date
         LIMIT 1`
      )
      .get(vehicleId, excludeBookingId || '', endDate, startDate) as { start_date: string; end_date: string } | undefined;
    if (bConflict) {
      return { available: false, reason: `Already reserved from ${bConflict.start_date} to ${bConflict.end_date}.` };
    }
    const hConflict = db
      .prepare(
        `SELECT id FROM booking_holds
         WHERE vehicle_id = ?
           AND user_id != ?
           AND start_date < ? AND ? < end_date
           AND expires_at > ?
         LIMIT 1`
      )
      .get(vehicleId, excludeHoldUserId || '', endDate, startDate, new Date().toISOString());
    if (hConflict) {
      return { available: false, reason: 'Temporarily held by another customer checkout. Please try again shortly.' };
    }
    return { available: true };
  }

  function issueInvoice(booking: Booking, type: 'invoice' | 'credit_note', taxablePaise: number, taxTotalPaise: number, notes: string): InvoiceRecord {
    const prefix = type === 'invoice' ? 'INV-DH' : 'CN-DH';
    const invNum = `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const id = `inv-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const ratio = booking.priceSnapshot.taxableRentalPaise > 0 ? taxablePaise / booking.priceSnapshot.taxableRentalPaise : 0;
    const cgst = type === 'invoice' ? booking.taxSnapshot.cgstPaise : Math.round(booking.taxSnapshot.cgstPaise * ratio);
    const sgst = type === 'invoice' ? booking.taxSnapshot.sgstPaise : Math.round(booking.taxSnapshot.sgstPaise * ratio);
    const igst = type === 'invoice' ? booking.taxSnapshot.igstPaise : Math.round(booking.taxSnapshot.igstPaise * ratio);
    const cess = type === 'invoice' ? booking.taxSnapshot.cessPaise : Math.round(booking.taxSnapshot.cessPaise * ratio);
    const deposit = type === 'invoice' ? booking.priceSnapshot.securityDepositPaise : 0;
    const total = taxablePaise + (taxTotalPaise || cgst + sgst + igst + cess) + deposit;

    db.prepare(
      `INSERT INTO invoices (id, invoice_number, type, booking_id, booking_reference, dealer_id, customer_id, taxable_amount_paise, cgst_paise, sgst_paise, igst_paise, cess_paise, total_tax_paise, security_deposit_paise, total_amount_paise, service_classification, supply_type, notes, issued_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      invNum,
      type,
      booking.id,
      booking.reference,
      booking.dealerId,
      booking.customerId,
      taxablePaise,
      cgst,
      sgst,
      igst,
      cess,
      cgst + sgst + igst + cess,
      deposit,
      total,
      booking.taxSnapshot.serviceClassification,
      booking.taxSnapshot.supplyType,
      notes,
      now
    );
    return {
      id,
      invoiceNumber: invNum,
      type,
      bookingId: booking.id,
      bookingReference: booking.reference,
      dealerId: booking.dealerId,
      customerId: booking.customerId,
      taxableAmountPaise: taxablePaise,
      cgstPaise: cgst,
      sgstPaise: sgst,
      igstPaise: igst,
      cessPaise: cess,
      totalTaxPaise: cgst + sgst + igst + cess,
      securityDepositPaise: deposit,
      totalAmountPaise: total,
      serviceClassification: booking.taxSnapshot.serviceClassification,
      supplyType: booking.taxSnapshot.supplyType,
      notes,
      issuedAt: now,
    };
  }

  return {
    dbPath,
    uploadsDir,
    backupsDir,
    backupDatabase,
    checkHealth,
    close,
    stripUserSecrets,
    getSettings,
    refreshVehicleCompliance,
    refreshAllVehicleCompliance,
    getActiveAssignmentForCity,
    getAssignedCityIdsForDealer,

    // ---- Users, Refresh Tokens, Password Reset & OTP ----
    hasSuperAdmin(): boolean {
      const row = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'SUPER_ADMIN'").get() as { cnt: number };
      return Number(row.cnt) > 0;
    },
    findUserByEmail(email: string, revealSensitive = false): StoredUser | undefined {
      const row = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?) LIMIT 1').get(email.trim());
      return mapUser(row, revealSensitive);
    },
    findUserById(id: string, revealSensitive = false): StoredUser | undefined {
      const row = db.prepare('SELECT * FROM users WHERE id = ? LIMIT 1').get(id);
      return mapUser(row, revealSensitive);
    },
    listUsersByDealer(dealerId: string): UserProfile[] {
      const rows = db.prepare('SELECT * FROM users WHERE dealer_id = ? ORDER BY created_at ASC').all(dealerId);
      return rows.map((r) => stripUserSecrets(mapUser(r, false)!));
    },
    createUser(input: {
      name: string;
      email: string;
      passwordHash: string;
      role: UserRole;
      dealerId?: string | null;
      permissions?: DealerPermission[];
      phone?: string;
      preferredCityId?: string;
      stateCode?: string;
    }): StoredUser {
      const cityRow =
        (input.preferredCityId ? db.prepare('SELECT id, state_code FROM cities WHERE id = ?').get(input.preferredCityId) : undefined) ||
        db.prepare("SELECT id, state_code FROM cities WHERE id = 'city-kochi'").get() ||
        db.prepare('SELECT id, state_code FROM cities LIMIT 1').get();
      const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const perms =
        input.permissions && input.permissions.length > 0
          ? input.permissions
          : input.role === 'DEALER_OWNER' || input.role === 'DEALER_ADMIN' || input.role === 'DEALER_STAFF'
          ? DEFAULT_ROLE_PERMISSIONS[input.role]
          : [];
      db.prepare(
        `INSERT INTO users (id, name, email, password_hash, role, dealer_id, permissions_json, suspended, phone, phone_verified, preferred_city_id, state_code, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?)`
      ).run(
        id,
        input.name.trim(),
        input.email.trim().toLowerCase(),
        input.passwordHash,
        input.role,
        input.dealerId ?? null,
        JSON.stringify(perms),
        input.phone?.trim() || '',
        String(cityRow?.id || 'city-kochi'),
        input.stateCode || String(cityRow?.state_code || 'KL'),
        now
      );
      return this.findUserById(id, true)!;
    },
    ensureEnvSuperAdmin(email: string, name: string): StoredUser {
      const existing = db.prepare("SELECT * FROM users WHERE role = 'SUPER_ADMIN' LIMIT 1").get();
      if (existing) return mapUser(existing, true)!;
      return this.createUser({ name, email, passwordHash: '', role: 'SUPER_ADMIN' });
    },
    updateUser(
      userId: string,
      patch: Partial<{
        name: string;
        phone: string;
        phoneVerified: boolean;
        preferredCityId: string;
        stateCode: string;
        address: string;
        pincode: string;
        drivingLicenceNumber: string;
        drivingLicenceExpiry: string;
        preferredLanguage: UserProfile['preferredLanguage'];
        notificationsEmail: boolean;
        notificationsSms: boolean;
        notificationsPush: boolean;
        defaultInsurance: boolean;
        passwordHash: string;
        permissions: DealerPermission[];
        suspended: boolean;
        kycStatus: VerificationStatus;
      }>
    ): StoredUser | null {
      const existing = this.findUserById(userId, true);
      if (!existing) return null;
      const fields: string[] = [];
      const values: Array<string | number | bigint | Uint8Array | null> = [];
      if (patch.name !== undefined) { fields.push('name = ?'); values.push(patch.name.trim()); }
      if (patch.phone !== undefined) {
        fields.push('phone = ?');
        values.push(patch.phone.trim());
        if (patch.phone.trim() !== existing.phone) {
          fields.push('phone_verified = 0');
        }
      }
      if (patch.phoneVerified !== undefined) { fields.push('phone_verified = ?'); values.push(patch.phoneVerified ? 1 : 0); }
      if (patch.preferredCityId !== undefined) { fields.push('preferred_city_id = ?'); values.push(patch.preferredCityId); }
      if (patch.stateCode !== undefined) { fields.push('state_code = ?'); values.push(patch.stateCode); }
      if (patch.address !== undefined) { fields.push('address = ?'); values.push(patch.address.trim()); }
      if (patch.pincode !== undefined) { fields.push('pincode = ?'); values.push(patch.pincode.trim()); }
      if (patch.drivingLicenceNumber !== undefined) {
        fields.push('dl_number_enc = ?');
        values.push(encryptSensitive(patch.drivingLicenceNumber.trim().toUpperCase()));
      }
      if (patch.drivingLicenceExpiry !== undefined) { fields.push('dl_expiry = ?'); values.push(patch.drivingLicenceExpiry); }
      if (patch.preferredLanguage !== undefined) { fields.push('preferred_language = ?'); values.push(patch.preferredLanguage); }
      if (patch.notificationsEmail !== undefined) { fields.push('notifications_email = ?'); values.push(patch.notificationsEmail ? 1 : 0); }
      if (patch.notificationsSms !== undefined) { fields.push('notifications_sms = ?'); values.push(patch.notificationsSms ? 1 : 0); }
      if (patch.notificationsPush !== undefined) { fields.push('notifications_push = ?'); values.push(patch.notificationsPush ? 1 : 0); }
      if (patch.defaultInsurance !== undefined) { fields.push('default_insurance = ?'); values.push(patch.defaultInsurance ? 1 : 0); }
      if (patch.passwordHash !== undefined) { fields.push('password_hash = ?'); values.push(patch.passwordHash); }
      if (patch.permissions !== undefined) { fields.push('permissions_json = ?'); values.push(JSON.stringify(patch.permissions)); }
      if (patch.suspended !== undefined) {
        fields.push('suspended = ?');
        values.push(patch.suspended ? 1 : 0);
        if (patch.suspended) this.revokeUserSessions(userId);
      }
      if (patch.kycStatus !== undefined) { fields.push('kyc_status = ?'); values.push(patch.kycStatus); }

      if (fields.length > 0) {
        values.push(userId);
        db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      }
      return this.findUserById(userId, true) || null;
    },

    issueRefreshToken(userId: string, sessionId: string, ttlMs: number): string {
      const raw = generateOpaqueToken(32);
      const tokenHash = hashToken(raw);
      db.prepare(
        `INSERT INTO refresh_tokens (id, user_id, session_id, token_hash, expires_at, revoked_at, created_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      ).run(`rtk-${crypto.randomUUID().slice(0, 8)}`, userId, sessionId, tokenHash, Date.now() + ttlMs, new Date().toISOString());
      return raw;
    },
    rotateRefreshToken(rawToken: string, ttlMs: number): { user: StoredUser; sessionId: string; newRefreshToken: string } | null {
      const tokenHash = hashToken(rawToken);
      return withTransaction(() => {
        const row = db
          .prepare('SELECT * FROM refresh_tokens WHERE token_hash = ? LIMIT 1')
          .get(tokenHash) as { id: string; user_id: string; session_id: string; expires_at: number; revoked_at: string | null } | undefined;
        if (!row) return null;
        if (row.revoked_at) {
          // Reuse detection: revoke all tokens in this session
          db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE session_id = ? AND revoked_at IS NULL').run(
            new Date().toISOString(),
            row.session_id
          );
          return null;
        }
        if (Number(row.expires_at) < Date.now()) return null;
        const user = this.findUserById(row.user_id, true);
        if (!user || user.suspended) return null;
        db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
        const newRefreshToken = this.issueRefreshToken(user.id, row.session_id, ttlMs);
        return { user, sessionId: row.session_id, newRefreshToken };
      });
    },
    revokeUserSessions(userId: string): void {
      db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
        new Date().toISOString(),
        userId
      );
    },
    isSessionRevoked(sessionId: string): boolean {
      if (!sessionId) return false;
      const row = db
        .prepare('SELECT COUNT(*) AS active_cnt FROM refresh_tokens WHERE session_id = ? AND revoked_at IS NULL AND expires_at > ?')
        .get(sessionId, Date.now()) as { active_cnt: number };
      const everHad = db.prepare('SELECT COUNT(*) AS total FROM refresh_tokens WHERE session_id = ?').get(sessionId) as { total: number };
      return Number(everHad.total) > 0 && Number(row.active_cnt) === 0;
    },
    createPasswordResetToken(email: string): { rawToken: string; userId: string } | null {
      const user = this.findUserByEmail(email, false);
      if (!user) return null;
      const rawToken = generateOpaqueToken(24);
      db.prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?)`
      ).run(`rst-${crypto.randomUUID().slice(0, 8)}`, user.id, hashToken(rawToken), Date.now() + 30 * 60 * 1000, new Date().toISOString());
      return { rawToken, userId: user.id };
    },
    consumePasswordResetToken(rawToken: string, newPasswordHash: string): boolean {
      const tokenHash = hashToken(rawToken);
      return withTransaction(() => {
        const row = db
          .prepare('SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ? LIMIT 1')
          .get(tokenHash) as { id: string; user_id: string; expires_at: number; used_at: string | null } | undefined;
        if (!row || row.used_at || Number(row.expires_at) < Date.now()) return false;
        db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newPasswordHash, row.user_id);
        this.revokeUserSessions(row.user_id);
        return true;
      });
    },
    requestPhoneOtp(userId: string, phone: string): { otpId: string; expiresAt: string; sandboxCode?: string; smsSandbox: boolean } {
      const code = generateOtpCode();
      const otpId = `otp-${crypto.randomUUID().slice(0, 8)}`;
      const expMs = Date.now() + 10 * 60 * 1000;
      db.prepare(
        `INSERT INTO otp_verifications (id, user_id, phone, code_hash, attempts, expires_at, verified_at, created_at)
         VALUES (?, ?, ?, ?, 0, ?, NULL, ?)`
      ).run(otpId, userId, phone, hashToken(code), expMs, new Date().toISOString());
      const smsSandbox = !isSmsConfigured();
      queueNotification({
        userId,
        eventType: 'PHONE_OTP',
        title: 'Mobile OTP verification requested',
        body: smsSandbox
          ? `Sandbox mode: SMS provider key is unset. Use verification code generated in the app response for ${phone}.`
          : `An OTP has been dispatched to ${phone}.`,
        channels: ['in_app', 'sms'],
      });
      return {
        otpId,
        expiresAt: new Date(expMs).toISOString(),
        smsSandbox,
        sandboxCode: smsSandbox && process.env.NODE_ENV !== 'production' ? code : undefined,
      };
    },
    verifyPhoneOtp(userId: string, code: string): { verified: boolean; error?: string } {
      return withTransaction(() => {
        const row = db
          .prepare(
            `SELECT * FROM otp_verifications
             WHERE user_id = ? AND verified_at IS NULL
             ORDER BY created_at DESC LIMIT 1`
          )
          .get(userId) as { id: string; phone: string; code_hash: string; attempts: number; expires_at: number } | undefined;
        if (!row) return { verified: false, error: 'No pending OTP found. Please request a new code.' };
        if (Number(row.expires_at) < Date.now()) return { verified: false, error: 'OTP expired. Please request a new code.' };
        if (Number(row.attempts) >= 5) return { verified: false, error: 'Too many incorrect attempts. Request a new OTP.' };
        if (hashToken(code.trim()) !== row.code_hash) {
          db.prepare('UPDATE otp_verifications SET attempts = attempts + 1 WHERE id = ?').run(row.id);
          return { verified: false, error: 'Incorrect OTP code.' };
        }
        db.prepare('UPDATE otp_verifications SET verified_at = ? WHERE id = ?').run(new Date().toISOString(), row.id);
        db.prepare('UPDATE users SET phone = ?, phone_verified = 1 WHERE id = ?').run(row.phone, userId);
        return { verified: true };
      });
    },

    // ---- Customer KYC Documents ----
    addCustomerDocument(input: {
      userId: string;
      docType: CustomerDocType;
      documentNumber: string;
      expiryDate?: string;
      storageKey: string;
      mimeType: string;
      sizeBytes: number;
    }): CustomerDocument {
      const id = `cdoc-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const retentionUntil = addDaysIST(365);
      const masked = maskSecret(input.documentNumber, 4);
      withTransaction(() => {
        db.prepare(
          `INSERT INTO customer_documents (id, user_id, doc_type, document_number_enc, document_number_masked, expiry_date, storage_key, mime_type, size_bytes, status, review_notes, retention_until, uploaded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)`
        ).run(
          id,
          input.userId,
          input.docType,
          encryptSensitive(input.documentNumber),
          masked,
          input.expiryDate || null,
          input.storageKey,
          input.mimeType,
          input.sizeBytes,
          retentionUntil,
          now
        );
        if (input.docType === 'driving_licence') {
          db.prepare("UPDATE users SET kyc_status = 'pending', dl_number_enc = ?, dl_expiry = COALESCE(NULLIF(?, ''), dl_expiry) WHERE id = ?").run(
            encryptSensitive(input.documentNumber.toUpperCase()),
            input.expiryDate || '',
            input.userId
          );
        }
      });
      return this.getCustomerDocumentById(id)!;
    },
    getCustomerDocumentById(id: string): (CustomerDocument & { storageKey: string }) | undefined {
      const row = db
        .prepare(
          `SELECT d.*, u.name AS user_name
           FROM customer_documents d
           JOIN users u ON u.id = d.user_id
           WHERE d.id = ?`
        )
        .get(id);
      if (!row) return undefined;
      return {
        id: String(row.id),
        userId: String(row.user_id),
        userName: String(row.user_name || ''),
        docType: row.doc_type as CustomerDocType,
        documentNumberMasked: String(row.document_number_masked || ''),
        expiryDate: row.expiry_date ? String(row.expiry_date) : null,
        mimeType: String(row.mime_type),
        sizeBytes: Number(row.size_bytes),
        status: row.status as VerificationStatus,
        reviewerId: row.reviewer_id ? String(row.reviewer_id) : null,
        reviewerName: row.reviewer_name ? String(row.reviewer_name) : null,
        reviewNotes: String(row.review_notes || ''),
        reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
        retentionUntil: String(row.retention_until),
        uploadedAt: String(row.uploaded_at),
        storageKey: String(row.storage_key),
      };
    },
    listCustomerDocuments(filters?: { userId?: string; status?: VerificationStatus; dealerId?: string }): CustomerDocument[] {
      let sql = `SELECT d.*, u.name AS user_name FROM customer_documents d JOIN users u ON u.id = d.user_id WHERE 1=1`;
      const params: Array<string | number | bigint | Uint8Array | null> = [];
      if (filters?.userId) { sql += ' AND d.user_id = ?'; params.push(filters.userId); }
      if (filters?.status) { sql += ' AND d.status = ?'; params.push(filters.status); }
      if (filters?.dealerId) {
        sql += ' AND EXISTS (SELECT 1 FROM bookings b WHERE b.customer_id = d.user_id AND b.dealer_id = ?)';
        params.push(filters.dealerId);
      }
      sql += ' ORDER BY d.uploaded_at DESC';
      return db.prepare(sql).all(...params).map((row) => ({
        id: String(row.id),
        userId: String(row.user_id),
        userName: String(row.user_name || ''),
        docType: row.doc_type as CustomerDocType,
        documentNumberMasked: String(row.document_number_masked || ''),
        expiryDate: row.expiry_date ? String(row.expiry_date) : null,
        mimeType: String(row.mime_type),
        sizeBytes: Number(row.size_bytes),
        status: row.status as VerificationStatus,
        reviewerId: row.reviewer_id ? String(row.reviewer_id) : null,
        reviewerName: row.reviewer_name ? String(row.reviewer_name) : null,
        reviewNotes: String(row.review_notes || ''),
        reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
        retentionUntil: String(row.retention_until),
        uploadedAt: String(row.uploaded_at),
      }));
    },
    reviewCustomerDocument(
      docId: string,
      decision: 'approved' | 'rejected',
      notes: string,
      actor: { id: string; name: string; role: UserRole }
    ): CustomerDocument | null {
      const existing = this.getCustomerDocumentById(docId);
      if (!existing) return null;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `UPDATE customer_documents SET status = ?, reviewer_id = ?, reviewer_name = ?, review_notes = ?, reviewed_at = ?
           WHERE id = ?`
        ).run(decision, actor.id, actor.name, notes.trim(), now, docId);
        if (existing.docType === 'driving_licence') {
          db.prepare(
            `UPDATE users SET kyc_status = ?, kyc_reviewer_id = ?, kyc_reviewer_name = ?, kyc_reviewed_at = ?, kyc_notes = ?
             WHERE id = ?`
          ).run(decision, actor.id, actor.name, now, notes.trim(), existing.userId);
        }
        queueNotification({
          userId: existing.userId,
          eventType: `KYC_${decision.toUpperCase()}`,
          title: decision === 'approved' ? 'Driving licence verified' : 'Document verification needs update',
          body:
            decision === 'approved'
              ? 'Your driving licence has been approved. You are cleared for vehicle pickup.'
              : `Your ${existing.docType.replace('_', ' ')} was rejected: ${notes || 'Please upload a clearer copy.'}`,
          channels: ['in_app', 'email'],
        });
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: `KYC_DOC_${decision.toUpperCase()}`,
          entityType: 'kyc',
          entityId: docId,
          summary: `${actor.name} marked ${existing.docType} for ${existing.userName} as ${decision}.`,
        });
      });
      return this.getCustomerDocumentById(docId) || null;
    },

    saveStoredMedia(input: {
      ownerUserId: string;
      dealerId?: string | null;
      bookingId?: string | null;
      storageKey: string;
      mimeType: string;
      sizeBytes: number;
      purpose: string;
    }): string {
      const id = `med-${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO stored_media (id, owner_user_id, dealer_id, booking_id, storage_key, mime_type, size_bytes, purpose, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        input.ownerUserId,
        input.dealerId || null,
        input.bookingId || null,
        input.storageKey,
        input.mimeType,
        input.sizeBytes,
        input.purpose,
        new Date().toISOString()
      );
      return id;
    },
    getStoredMediaById(id: string): { id: string; ownerUserId: string; dealerId: string | null; bookingId: string | null; storageKey: string; mimeType: string } | undefined {
      const row = db.prepare('SELECT * FROM stored_media WHERE id = ?').get(id);
      if (!row) return undefined;
      return {
        id: String(row.id),
        ownerUserId: String(row.owner_user_id),
        dealerId: row.dealer_id ? String(row.dealer_id) : null,
        bookingId: row.booking_id ? String(row.booking_id) : null,
        storageKey: String(row.storage_key),
        mimeType: String(row.mime_type),
      };
    },

    // ---- Cities ----
    listCities(options?: { state?: string; search?: string; onlyAvailable?: boolean; includeInactive?: boolean }): CityHub[] {
      let sql = 'SELECT * FROM cities WHERE 1=1';
      const params: Array<string | number | bigint | Uint8Array | null> = [];
      if (!options?.includeInactive) sql += " AND status = 'active'";
      if (options?.state && options.state !== 'ALL') {
        sql += ' AND (lower(state) = lower(?) OR lower(state_code) = lower(?) OR lower(COALESCE(region_tag, "")) = lower(?))';
        params.push(options.state, options.state, options.state);
      }
      if (options?.search && options.search.trim()) {
        const q = `%${options.search.trim().toLowerCase()}%`;
        sql += " AND lower(name || ' ' || state || ' ' || state_code || ' ' || COALESCE(region_tag, '') || ' ' || pickup_info) LIKE ?";
        params.push(q);
      }
      const hydrated = db.prepare(sql).all(...params).map(mapCity);
      const filtered = options?.onlyAvailable ? hydrated.filter((c) => c.serviceAvailability === 'available') : hydrated;
      return filtered.sort((a, b) => {
        const av = (a.serviceAvailability === 'available' ? 0 : 1) - (b.serviceAvailability === 'available' ? 0 : 1);
        if (av !== 0) return av;
        if (a.popular !== b.popular) return Number(b.popular) - Number(a.popular);
        return a.name.localeCompare(b.name);
      });
    },
    getCityById(id: string): CityHub | undefined {
      const row = db.prepare('SELECT * FROM cities WHERE id = ?').get(id);
      return row ? mapCity(row) : undefined;
    },
    createCity(input: {
      name: string;
      state: string;
      stateCode: string;
      regionTag?: string;
      pickupInfo: string;
      popular?: boolean;
      status?: CityHub['status'];
      actor: { id: string; name: string; role: UserRole };
    }): CityHub | { error: string } {
      const dup = db.prepare('SELECT id FROM cities WHERE lower(name) = lower(?) AND lower(state_code) = lower(?)').get(input.name.trim(), input.stateCode.trim());
      if (dup) return { error: `${input.name} already exists in ${input.state}.` };
      const slug = input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const id = `city-${slug}-${crypto.randomBytes(2).toString('hex')}`;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `INSERT INTO cities (id, name, state, state_code, region_tag, country_code, country, timezone, status, pickup_info, popular, created_at)
           VALUES (?, ?, ?, ?, ?, 'IN', 'India', 'Asia/Kolkata', ?, ?, ?, ?)`
        ).run(
          id,
          input.name.trim(),
          input.state.trim(),
          input.stateCode.trim().toUpperCase(),
          input.regionTag?.trim() || null,
          input.status || 'active',
          input.pickupInfo.trim() || `${input.name.trim()} hub`,
          input.popular ? 1 : 0,
          now
        );
        addAudit({
          actorId: input.actor.id,
          actorName: input.actor.name,
          actorRole: input.actor.role,
          action: 'CITY_CREATED',
          entityType: 'city',
          entityId: id,
          summary: `Added Indian city ${input.name.trim()}, ${input.state.trim()}.`,
        });
      });
      return this.getCityById(id)!;
    },
    updateCity(
      id: string,
      patch: Partial<Pick<CityHub, 'name' | 'state' | 'stateCode' | 'regionTag' | 'pickupInfo' | 'status' | 'popular'>>,
      actor: { id: string; name: string; role: UserRole }
    ): CityHub | null {
      const existing = this.getCityById(id);
      if (!existing) return null;
      const fields: string[] = [];
      const values: Array<string | number | bigint | Uint8Array | null> = [];
      if (patch.name !== undefined) { fields.push('name = ?'); values.push(patch.name.trim()); }
      if (patch.state !== undefined) { fields.push('state = ?'); values.push(patch.state.trim()); }
      if (patch.stateCode !== undefined) { fields.push('state_code = ?'); values.push(patch.stateCode.trim().toUpperCase()); }
      if (patch.regionTag !== undefined) { fields.push('region_tag = ?'); values.push(patch.regionTag || null); }
      if (patch.pickupInfo !== undefined) { fields.push('pickup_info = ?'); values.push(patch.pickupInfo.trim()); }
      if (patch.status !== undefined) { fields.push('status = ?'); values.push(patch.status); }
      if (patch.popular !== undefined) { fields.push('popular = ?'); values.push(patch.popular ? 1 : 0); }
      if (fields.length > 0) {
        withTransaction(() => {
          values.push(id);
          db.prepare(`UPDATE cities SET ${fields.join(', ')} WHERE id = ?`).run(...values);
          addAudit({
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            action: 'CITY_UPDATED',
            entityType: 'city',
            entityId: id,
            summary: `Updated city ${existing.name}.`,
          });
        });
      }
      return this.getCityById(id)!;
    },

    // ---- Dealers & Assignments ----
    listDealers(includeSensitive = false): Dealer[] {
      return db.prepare('SELECT * FROM dealers ORDER BY created_at DESC').all().map((r) => mapDealer(r, includeSensitive));
    },
    getDealerById(id: string, includeSensitive = false): Dealer | undefined {
      const row = db.prepare('SELECT * FROM dealers WHERE id = ?').get(id);
      return row ? mapDealer(row, includeSensitive) : undefined;
    },
    createDealerApplication(input: {
      name: string;
      legalName: string;
      gstin: string;
      pan: string;
      email: string;
      phone: string;
      registeredState: string;
      registeredStateCode: string;
      address: string;
      pincode?: string;
      bankAccountSummary?: string;
      bankAccountNumber?: string;
      bankIfsc?: string;
    }): Dealer {
      const id = `dlr-${crypto.randomUUID().slice(0, 6)}`;
      const now = new Date().toISOString();
      const docs = input.gstin
        ? [{ id: `doc-${crypto.randomUUID().slice(0, 6)}`, label: 'GST Registration Certificate', reference: input.gstin.toUpperCase(), verified: false, uploadedAt: now }]
        : [];
      withTransaction(() => {
        db.prepare(
          `INSERT INTO dealers (id, name, legal_name, gstin_enc, pan_enc, email, phone, registered_state, registered_state_code, address, pincode, status, verified, documents_json, commission_rate_bps, bank_account_summary, bank_account_enc, bank_ifsc, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?, ?, ?, ?)`
        ).run(
          id,
          input.name.trim(),
          input.legalName.trim() || input.name.trim(),
          encryptSensitive(input.gstin.trim().toUpperCase()),
          encryptSensitive(input.pan.trim().toUpperCase()),
          input.email.trim().toLowerCase(),
          input.phone.trim(),
          input.registeredState.trim(),
          input.registeredStateCode.trim().toUpperCase(),
          input.address.trim(),
          input.pincode?.trim() || '',
          JSON.stringify(docs),
          input.bankAccountSummary?.trim() || 'Pending bank verification',
          encryptSensitive(input.bankAccountNumber?.trim() || ''),
          input.bankIfsc?.trim().toUpperCase() || '',
          now,
          now
        );
        addAudit({
          actorId: id,
          actorName: input.name.trim(),
          actorRole: 'DEALER_OWNER',
          action: 'DEALER_APPLIED',
          entityType: 'dealer',
          entityId: id,
          summary: `New dealer application submitted by ${input.name.trim()} (${input.registeredState}).`,
        });
      });
      return this.getDealerById(id, true)!;
    },
    updateDealer(
      id: string,
      patch: Partial<{
        phone: string;
        address: string;
        pincode: string;
        bankAccountSummary: string;
        bankAccountNumber: string;
        bankIfsc: string;
        status: DealerStatus;
        verified: boolean;
        commissionRateBps: number | null;
      }>,
      actor: { id: string; name: string; role: UserRole }
    ): Dealer | null {
      const existing = this.getDealerById(id, true);
      if (!existing) return null;
      const fields: string[] = [];
      const values: Array<string | number | bigint | Uint8Array | null> = [];
      if (patch.phone !== undefined) { fields.push('phone = ?'); values.push(patch.phone.trim()); }
      if (patch.address !== undefined) { fields.push('address = ?'); values.push(patch.address.trim()); }
      if (patch.pincode !== undefined) { fields.push('pincode = ?'); values.push(patch.pincode.trim()); }
      if (patch.bankAccountSummary !== undefined) { fields.push('bank_account_summary = ?'); values.push(patch.bankAccountSummary.trim()); }
      if (patch.bankAccountNumber !== undefined) { fields.push('bank_account_enc = ?'); values.push(encryptSensitive(patch.bankAccountNumber.trim())); }
      if (patch.bankIfsc !== undefined) { fields.push('bank_ifsc = ?'); values.push(patch.bankIfsc.trim().toUpperCase()); }
      if (patch.status !== undefined) { fields.push('status = ?'); values.push(patch.status); }
      if (patch.verified !== undefined) { fields.push('verified = ?'); values.push(patch.verified ? 1 : 0); }
      if (patch.commissionRateBps !== undefined) { fields.push('commission_rate_bps = ?'); values.push(patch.commissionRateBps); }
      fields.push('updated_at = ?');
      values.push(new Date().toISOString());
      values.push(id);

      withTransaction(() => {
        db.prepare(`UPDATE dealers SET ${fields.join(', ')} WHERE id = ?`).run(...values);
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: patch.status ? `DEALER_STATUS_${patch.status.toUpperCase()}` : 'DEALER_UPDATED',
          entityType: 'dealer',
          entityId: id,
          summary: `Updated dealer ${existing.name}.`,
        });
      });
      return this.getDealerById(id, true)!;
    },
    verifyDealerDocument(dealerId: string, docId: string, verified: boolean, actor: { id: string; name: string; role: UserRole }): Dealer | null {
      const dealer = this.getDealerById(dealerId, true);
      if (!dealer) return null;
      const doc = dealer.documents.find((d) => d.id === docId);
      if (!doc) return null;
      doc.verified = verified;
      withTransaction(() => {
        db.prepare('UPDATE dealers SET documents_json = ?, updated_at = ? WHERE id = ?').run(
          JSON.stringify(dealer.documents),
          new Date().toISOString(),
          dealerId
        );
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: verified ? 'DEALER_DOC_VERIFIED' : 'DEALER_DOC_UNVERIFIED',
          entityType: 'dealer',
          entityId: dealerId,
          summary: `${verified ? 'Verified' : 'Flagged'} document "${doc.label}" for ${dealer.name}.`,
        });
      });
      return this.getDealerById(dealerId, true)!;
    },

    listCityAssignments(filters?: { cityId?: string; dealerId?: string; includeEnded?: boolean }): CityDealerAssignment[] {
      let sql = `SELECT a.*, c.name AS city_name, c.state AS state, d.name AS dealer_name
                 FROM city_dealer_assignments a
                 JOIN cities c ON c.id = a.city_id
                 JOIN dealers d ON d.id = a.dealer_id
                 WHERE 1=1`;
      const params: Array<string | number | bigint | Uint8Array | null> = [];
      if (!filters?.includeEnded) sql += " AND a.status = 'active'";
      if (filters?.cityId) { sql += ' AND a.city_id = ?'; params.push(filters.cityId); }
      if (filters?.dealerId) { sql += ' AND a.dealer_id = ?'; params.push(filters.dealerId); }
      sql += ' ORDER BY a.created_at DESC';
      return db.prepare(sql).all(...params).map((row) => ({
        id: String(row.id),
        cityId: String(row.city_id),
        dealerId: String(row.dealer_id),
        status: row.status as 'active' | 'ended',
        effectiveFrom: String(row.effective_from),
        effectiveTo: row.effective_to ? String(row.effective_to) : null,
        assignedBy: String(row.assigned_by),
        assignmentReason: String(row.assignment_reason),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        cityName: String(row.city_name || ''),
        state: String(row.state || ''),
        dealerName: String(row.dealer_name || ''),
      }));
    },
    assignDealerToCity(input: {
      cityId: string;
      dealerId: string;
      reason: string;
      actor: { id: string; name: string; role: UserRole };
    }): { assignment: CityDealerAssignment; previousDealerId: string | null } | { error: string; status?: number } {
      const city = this.getCityById(input.cityId);
      if (!city) return { error: 'City not found.', status: 404 };
      const dealer = this.getDealerById(input.dealerId);
      if (!dealer) return { error: 'Dealer not found.', status: 404 };
      if (dealer.status !== 'approved') {
        return {
          error: `Only approved active dealers can be assigned to a city. "${dealer.name}" is currently ${dealer.status}.`,
          status: 400,
        };
      }
      return withTransaction(() => {
        const now = new Date().toISOString();
        const prev = getActiveAssignmentForCity(input.cityId);
        let previousDealerId: string | null = null;
        if (prev) {
          previousDealerId = prev.dealerId;
          db.prepare(
            "UPDATE city_dealer_assignments SET status = 'ended', effective_to = ?, updated_at = ? WHERE id = ?"
          ).run(now, now, prev.id);
        }
        const id = `asg-${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(
          `INSERT INTO city_dealer_assignments (id, city_id, dealer_id, status, effective_from, effective_to, assigned_by, assignment_reason, created_at, updated_at)
           VALUES (?, ?, ?, 'active', ?, NULL, ?, ?, ?, ?)`
        ).run(id, input.cityId, input.dealerId, now, input.actor.name, input.reason.trim() || 'Assigned by Super Admin', now, now);
        addAudit({
          actorId: input.actor.id,
          actorName: input.actor.name,
          actorRole: input.actor.role,
          action: prev ? 'CITY_DEALER_REASSIGNED' : 'CITY_DEALER_ASSIGNED',
          entityType: 'assignment',
          entityId: id,
          summary: prev
            ? `Reassigned ${city.name} to ${dealer.name} (previous dealer ended). Reason: ${input.reason}`
            : `Assigned ${dealer.name} to ${city.name}. Reason: ${input.reason}`,
        });
        const assignment = this.listCityAssignments({ cityId: input.cityId, includeEnded: false })[0];
        return { assignment, previousDealerId };
      });
    },
    endCityAssignment(cityId: string, reason: string, actor: { id: string; name: string; role: UserRole }): CityDealerAssignment | null {
      return withTransaction(() => {
        const prev = getActiveAssignmentForCity(cityId);
        if (!prev) return null;
        const now = new Date().toISOString();
        db.prepare(
          "UPDATE city_dealer_assignments SET status = 'ended', effective_to = ?, assignment_reason = ?, updated_at = ? WHERE id = ?"
        ).run(now, reason || prev.assignmentReason, now, prev.id);
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'CITY_DEALER_UNASSIGNED',
          entityType: 'assignment',
          entityId: prev.id,
          summary: `Ended active dealer assignment for ${cityId}. Reason: ${reason}`,
        });
        return { ...prev, status: 'ended', effectiveTo: now, updatedAt: now };
      });
    },

    // ---- Vehicles, Compliance Documents & Maintenance ----
    listCustomerVehicles(filters: {
      cityId?: string;
      category?: string;
      transmission?: string;
      fuelType?: string;
      minSeats?: number;
      maxPricePaise?: number;
      feature?: string;
      startDate?: string;
      endDate?: string;
      search?: string;
      sort?: string;
    }): Vehicle[] {
      const sql = `
        SELECT v.*
        FROM vehicles v
        JOIN cities c ON c.id = v.city_id
        JOIN city_dealer_assignments a ON a.city_id = v.city_id AND a.status = 'active' AND a.dealer_id = v.dealer_id
        JOIN dealers d ON d.id = v.dealer_id
        WHERE c.status = 'active'
          AND d.status = 'approved'
          AND v.status != 'retired'
          AND v.compliance_suspended = 0
      `;
      let list = db.prepare(sql).all().map((r) => mapVehicle(r, false));
      if (filters.cityId && filters.cityId !== 'all') list = list.filter((v) => v.cityId === filters.cityId);
      if (filters.category && filters.category !== 'all') list = list.filter((v) => v.category === filters.category);
      if (filters.transmission && filters.transmission !== 'all') list = list.filter((v) => v.transmission === filters.transmission);
      if (filters.fuelType && filters.fuelType !== 'all') list = list.filter((v) => v.fuelType === filters.fuelType);
      if (filters.minSeats) list = list.filter((v) => v.seats >= filters.minSeats!);
      if (filters.maxPricePaise) list = list.filter((v) => v.dailyRatePaise <= filters.maxPricePaise!);
      if (filters.feature && filters.feature !== 'all') {
        const f = filters.feature.toLowerCase();
        list = list.filter((v) => v.features.some((x) => x.toLowerCase().includes(f)));
      }
      if (filters.startDate && filters.endDate && filters.endDate > filters.startDate) {
        list = list.filter((v) => isVehicleAvailableForDates(v.id, filters.startDate!, filters.endDate!).available);
      }
      if (filters.search && filters.search.trim()) {
        const q = filters.search.trim().toLowerCase();
        list = list.filter((v) =>
          `${v.make} ${v.model} ${v.category} ${v.cityName} ${v.state} ${v.dealerName} ${v.registrationNumber} ${v.features.join(' ')}`.toLowerCase().includes(q)
        );
      }
      if (filters.sort === 'price_asc') list.sort((a, b) => a.dailyRatePaise - b.dailyRatePaise);
      else if (filters.sort === 'price_desc') list.sort((a, b) => b.dailyRatePaise - a.dailyRatePaise);
      else if (filters.sort === 'rating') list.sort((a, b) => b.rating - a.rating);
      else if (filters.sort === 'year') list.sort((a, b) => b.year - a.year);
      else list.sort((a, b) => Number(b.featured) - Number(a.featured) || b.rating - a.rating);
      return list;
    },
    listVehiclesForDealer(dealerId: string, cityId?: string): Vehicle[] {
      const assigned = new Set(getAssignedCityIdsForDealer(dealerId));
      let sql = 'SELECT * FROM vehicles WHERE dealer_id = ?';
      const params: Array<string | number | bigint | Uint8Array | null> = [dealerId];
      if (cityId && cityId !== 'all') { sql += ' AND city_id = ?'; params.push(cityId); }
      return db
        .prepare(sql)
        .all(...params)
        .map((r) => mapVehicle(r, true))
        .filter((v) => !cityId || cityId === 'all' || assigned.has(v.cityId));
    },
    getVehicleById(id: string, includeDocs = false): Vehicle | undefined {
      const row = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(id);
      return row ? mapVehicle(row, includeDocs) : undefined;
    },
    createVehicle(
      dealerId: string,
      input: Omit<Vehicle, 'id' | 'dealerId' | 'cityName' | 'state' | 'dealerName' | 'blockedDates'>,
      actor: { id: string; name: string; role: UserRole }
    ): Vehicle | { error: string; status?: number } {
      const dealer = this.getDealerById(dealerId);
      if (!dealer || dealer.status !== 'approved') return { error: 'Your dealer account must be approved before adding vehicles.', status: 403 };
      const assigned = getAssignedCityIdsForDealer(dealerId);
      if (!assigned.includes(input.cityId)) return { error: 'You can only list vehicles in cities actively assigned to your dealership.', status: 403 };
      const id = `veh-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `INSERT INTO vehicles (id, dealer_id, city_id, make, model, year, category, daily_rate_paise, security_deposit_paise, delivery_available, delivery_fee_paise, seats, bags, transmission, fuel_type, efficiency_label, registration_number, odometer_km, rating, trip_count, status, compliance_suspended, compliance_reason, image_url, pickup_location, description, features_json, featured, blocked_dates_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?, ?, '[]', ?)`
        ).run(
          id,
          dealerId,
          input.cityId,
          input.make,
          input.model,
          input.year,
          input.category,
          input.dailyRatePaise,
          input.securityDepositPaise,
          input.deliveryAvailable ? 1 : 0,
          input.deliveryFeePaise,
          input.seats,
          input.bags,
          input.transmission,
          input.fuelType,
          input.efficiencyLabel,
          input.registrationNumber,
          input.odometerKm,
          input.rating,
          input.tripCount,
          input.status,
          input.imageUrl,
          input.pickupLocation,
          input.description,
          JSON.stringify(input.features),
          input.featured ? 1 : 0,
          now
        );
        // Seed mandatory compliance document placeholders flagged as expiring/pending until dealer updates them
        const insDoc = db.prepare(
          `INSERT INTO vehicle_documents (id, vehicle_id, dealer_id, doc_type, document_number_enc, expiry_date, mandatory, storage_key, mime_type, verified_by, verified_at, uploaded_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, NULL, NULL, NULL, NULL, ?)`
        );
        for (const dt of ['rc', 'insurance', 'puc', 'fitness', 'permit'] as VehicleDocType[]) {
          insDoc.run(`vdoc-${id}-${dt}`, id, dealerId, dt, encryptSensitive(`${input.registrationNumber}-${dt.toUpperCase()}`), addDaysIST(365), now);
        }
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'VEHICLE_CREATED',
          entityType: 'vehicle',
          entityId: id,
          summary: `Added ${input.year} ${input.make} ${input.model} (${input.registrationNumber}).`,
        });
      });
      return this.getVehicleById(id, true)!;
    },
    updateVehicle(id: string, patch: Record<string, unknown>, actor: { id: string; name: string; role: UserRole }): Vehicle | null {
      const existing = this.getVehicleById(id);
      if (!existing) return null;
      const fields: string[] = [];
      const values: Array<string | number | bigint | Uint8Array | null> = [];
      const map: Record<string, string> = {
        status: 'status',
        dailyRatePaise: 'daily_rate_paise',
        securityDepositPaise: 'security_deposit_paise',
        pickupLocation: 'pickup_location',
        description: 'description',
        cityId: 'city_id',
        odometerKm: 'odometer_km',
      };
      for (const [k, col] of Object.entries(map)) {
        if (patch[k] !== undefined) {
          fields.push(`${col} = ?`);
          values.push(patch[k] as string | number | null);
        }
      }
      if (patch.featured !== undefined) { fields.push('featured = ?'); values.push(patch.featured ? 1 : 0); }
      if (fields.length > 0) {
        withTransaction(() => {
          values.push(id);
          db.prepare(`UPDATE vehicles SET ${fields.join(', ')} WHERE id = ?`).run(...values);
          addAudit({
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
            action: 'VEHICLE_UPDATED',
            entityType: 'vehicle',
            entityId: id,
            summary: `Updated ${existing.year} ${existing.make} ${existing.model}.`,
          });
        });
      }
      return this.getVehicleById(id, true)!;
    },
    blockVehicleDates(id: string, startDate: string, endDate: string, reason: string): Vehicle | null {
      const existing = this.getVehicleById(id);
      if (!existing) return null;
      const updated = [...existing.blockedDates, { startDate, endDate, reason: reason.trim() || 'Maintenance' }];
      db.prepare('UPDATE vehicles SET blocked_dates_json = ? WHERE id = ?').run(JSON.stringify(updated), id);
      return this.getVehicleById(id, true)!;
    },
    deleteVehicle(id: string, actor: { id: string; name: string; role: UserRole }): { deleted: boolean; reason?: string } {
      const activeCnt = Number(
        (db.prepare("SELECT COUNT(*) AS cnt FROM bookings WHERE vehicle_id = ? AND status IN ('pending_payment', 'confirmed', 'active')").get(id) as { cnt: number }).cnt
      );
      if (activeCnt > 0) return { deleted: false, reason: 'Cannot delete a vehicle with active or pending bookings.' };
      withTransaction(() => {
        db.prepare('DELETE FROM booking_holds WHERE vehicle_id = ?').run(id);
        db.prepare("UPDATE vehicles SET status = 'retired' WHERE id = ?").run(id);
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'VEHICLE_RETIRED',
          entityType: 'vehicle',
          entityId: id,
          summary: `Retired vehicle ${id} (soft delete preserves booking history).`,
        });
      });
      return { deleted: true };
    },
    upsertVehicleDocument(input: {
      vehicleId: string;
      dealerId: string;
      docType: VehicleDocType;
      documentNumber: string;
      expiryDate: string;
      storageKey?: string | null;
      mimeType?: string | null;
      actor: { id: string; name: string; role: UserRole };
    }): VehicleComplianceDoc {
      const existing = db
        .prepare('SELECT id FROM vehicle_documents WHERE vehicle_id = ? AND doc_type = ?')
        .get(input.vehicleId, input.docType) as { id: string } | undefined;
      const id = existing?.id || `vdoc-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      withTransaction(() => {
        if (existing) {
          db.prepare(
            `UPDATE vehicle_documents SET document_number_enc = ?, expiry_date = ?, storage_key = COALESCE(?, storage_key), mime_type = COALESCE(?, mime_type), uploaded_at = ?
             WHERE id = ?`
          ).run(encryptSensitive(input.documentNumber.toUpperCase()), input.expiryDate, input.storageKey || null, input.mimeType || null, now, id);
        } else {
          db.prepare(
            `INSERT INTO vehicle_documents (id, vehicle_id, dealer_id, doc_type, document_number_enc, expiry_date, mandatory, storage_key, mime_type, verified_by, verified_at, uploaded_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, NULL, NULL, ?)`
          ).run(id, input.vehicleId, input.dealerId, input.docType, encryptSensitive(input.documentNumber.toUpperCase()), input.expiryDate, input.storageKey || null, input.mimeType || null, now);
        }
        const compliance = refreshVehicleCompliance(input.vehicleId);
        addAudit({
          actorId: input.actor.id,
          actorName: input.actor.name,
          actorRole: input.actor.role,
          action: compliance.suspended ? 'VEHICLE_AUTO_SUSPENDED_EXPIRED_DOC' : 'VEHICLE_DOC_UPDATED',
          entityType: 'vehicle',
          entityId: input.vehicleId,
          summary: `Updated ${input.docType.toUpperCase()} expiry to ${input.expiryDate}${compliance.suspended ? ' (listing auto-suspended)' : ''}.`,
        });
      });
      const row = db.prepare('SELECT * FROM vehicle_documents WHERE id = ?').get(id)!;
      return mapVehicleDoc(row, true);
    },
    listVehicleMaintenance(vehicleId: string): VehicleMaintenanceLog[] {
      return db
        .prepare('SELECT * FROM vehicle_maintenance_logs WHERE vehicle_id = ? ORDER BY performed_at DESC')
        .all(vehicleId)
        .map((r) => ({
          id: String(r.id),
          vehicleId: String(r.vehicle_id),
          dealerId: String(r.dealer_id),
          type: r.type as VehicleMaintenanceLog['type'],
          summary: String(r.summary),
          odometerKm: Number(r.odometer_km),
          costPaise: Number(r.cost_paise),
          performedBy: String(r.performed_by),
          performedAt: String(r.performed_at),
          nextDueDate: r.next_due_date ? String(r.next_due_date) : null,
        }));
    },
    addVehicleMaintenance(input: {
      vehicleId: string;
      dealerId: string;
      type: VehicleMaintenanceLog['type'];
      summary: string;
      odometerKm: number;
      costPaise: number;
      performedBy: string;
      nextDueDate?: string | null;
    }): VehicleMaintenanceLog {
      const id = `mnt-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `INSERT INTO vehicle_maintenance_logs (id, vehicle_id, dealer_id, type, summary, odometer_km, cost_paise, performed_by, performed_at, next_due_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(id, input.vehicleId, input.dealerId, input.type, input.summary.trim(), input.odometerKm, input.costPaise, input.performedBy, now, input.nextDueDate || null);
        db.prepare('UPDATE vehicles SET odometer_km = MAX(odometer_km, ?) WHERE id = ?').run(input.odometerKm, input.vehicleId);
      });
      return this.listVehicleMaintenance(input.vehicleId)[0];
    },

    // ---- Quotes, Bookings, Lifecycle & Inspections ----
    listPromos(): PromoCode[] {
      return db.prepare('SELECT * FROM promos WHERE active = 1').all().map((r) => ({
        code: String(r.code),
        label: String(r.label),
        discountPercent: Number(r.discount_percent),
        maxDiscountPaise: Number(r.max_discount_paise),
        minRentalPaise: Number(r.min_rental_paise),
        active: Boolean(r.active),
      }));
    },
    listPublicOffers(cityId?: string): DealerOffer[] {
      const mapOffer = (r: Record<string, unknown>): DealerOffer => ({
        id: String(r.id),
        dealerId: String(r.dealer_id),
        dealerName: String(r.dealer_name),
        cityId: r.city_id ? String(r.city_id) : null,
        cityName: String(r.city_name || ''),
        title: String(r.title),
        badgeText: String(r.badge_text || 'OFFER'),
        promoCode: String(r.promo_code || ''),
        active: Boolean(r.active),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      });
      const rows = db
        .prepare(
          `SELECT o.* FROM dealer_offers o
           JOIN dealers d ON d.id = o.dealer_id
           WHERE o.active = 1 AND d.status = 'approved'
           ORDER BY o.updated_at DESC`
        )
        .all() as Array<Record<string, unknown>>;
      const all = rows.map(mapOffer);
      if (cityId && cityId !== 'all') {
        const filtered = all.filter((o) => o.cityId === cityId || o.cityId === null);
        if (filtered.length > 0) return filtered;
      }
      return all;
    },
    listDealerOffers(dealerId: string): DealerOffer[] {
      const rows = db
        .prepare('SELECT * FROM dealer_offers WHERE dealer_id = ? ORDER BY updated_at DESC')
        .all(dealerId) as Array<Record<string, unknown>>;
      return rows.map((r) => ({
        id: String(r.id),
        dealerId: String(r.dealer_id),
        dealerName: String(r.dealer_name),
        cityId: r.city_id ? String(r.city_id) : null,
        cityName: String(r.city_name || ''),
        title: String(r.title),
        badgeText: String(r.badge_text || 'OFFER'),
        promoCode: String(r.promo_code || ''),
        active: Boolean(r.active),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
    },
    createDealerOffer(
      input: { dealerId: string; cityId?: string | null; title: string; badgeText?: string; promoCode?: string; active?: boolean },
      actor: { id: string; name: string; role: UserRole }
    ): DealerOffer {
      const dealer = db.prepare('SELECT id, name FROM dealers WHERE id = ?').get(input.dealerId) as { id: string; name: string } | undefined;
      if (!dealer) throw new Error('Dealer not found.');
      const title = input.title.trim();
      if (title.length < 4 || title.length > 160) {
        throw new Error('Offer announcement text must be between 4 and 160 characters.');
      }
      const badgeText = (input.badgeText || 'OFFER').trim().toUpperCase().slice(0, 20) || 'OFFER';
      const promoCode = (input.promoCode || '').trim().toUpperCase().slice(0, 24);
      let cityId: string | null = input.cityId && input.cityId !== 'all' ? input.cityId.trim() : null;
      let cityName = '';
      if (cityId) {
        const assigned = db
          .prepare(
            `SELECT c.id, c.name FROM city_dealer_assignments a
             JOIN cities c ON c.id = a.city_id
             WHERE a.dealer_id = ? AND a.city_id = ? AND a.status = 'active'`
          )
          .get(input.dealerId, cityId) as { id: string; name: string } | undefined;
        if (!assigned) {
          throw new Error('Selected city is not actively assigned to your dealership.');
        }
        cityName = assigned.name;
      }
      const id = `ofr-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      const active = input.active === false ? 0 : 1;
      withTransaction(() => {
        db.prepare(
          `INSERT INTO dealer_offers (id, dealer_id, dealer_name, city_id, city_name, title, badge_text, promo_code, active, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(id, dealer.id, dealer.name, cityId, cityName, title, badgeText, promoCode, active, now, now);
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'DEALER_OFFER_CREATED',
          entityType: 'dealer',
          entityId: id,
          summary: `Published offer announcement "${title}"${cityName ? ` for ${cityName}` : ''}.`,
        });
      });
      return this.listDealerOffers(input.dealerId).find((o) => o.id === id)!;
    },
    updateDealerOffer(
      dealerId: string,
      offerId: string,
      patch: { cityId?: string | null; title?: string; badgeText?: string; promoCode?: string; active?: boolean },
      actor: { id: string; name: string; role: UserRole }
    ): DealerOffer | undefined {
      const existing = db.prepare('SELECT * FROM dealer_offers WHERE id = ? AND dealer_id = ?').get(offerId, dealerId) as Record<string, unknown> | undefined;
      if (!existing) return undefined;
      const title = patch.title !== undefined ? patch.title.trim() : String(existing.title);
      if (title.length < 4 || title.length > 160) {
        throw new Error('Offer announcement text must be between 4 and 160 characters.');
      }
      const badgeText = patch.badgeText !== undefined ? patch.badgeText.trim().toUpperCase().slice(0, 20) || 'OFFER' : String(existing.badge_text);
      const promoCode = patch.promoCode !== undefined ? patch.promoCode.trim().toUpperCase().slice(0, 24) : String(existing.promo_code);
      const active = patch.active !== undefined ? (patch.active ? 1 : 0) : Number(existing.active);
      let cityId: string | null = existing.city_id ? String(existing.city_id) : null;
      let cityName = String(existing.city_name || '');
      if (patch.cityId !== undefined) {
        cityId = patch.cityId && patch.cityId !== 'all' ? patch.cityId.trim() : null;
        if (cityId) {
          const assigned = db
            .prepare(
              `SELECT c.id, c.name FROM city_dealer_assignments a
               JOIN cities c ON c.id = a.city_id
               WHERE a.dealer_id = ? AND a.city_id = ? AND a.status = 'active'`
            )
            .get(dealerId, cityId) as { id: string; name: string } | undefined;
          if (!assigned) {
            throw new Error('Selected city is not actively assigned to your dealership.');
          }
          cityName = assigned.name;
        } else {
          cityName = '';
        }
      }
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `UPDATE dealer_offers
           SET city_id = ?, city_name = ?, title = ?, badge_text = ?, promo_code = ?, active = ?, updated_at = ?
           WHERE id = ? AND dealer_id = ?`
        ).run(cityId, cityName, title, badgeText, promoCode, active, now, offerId, dealerId);
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'DEALER_OFFER_UPDATED',
          entityType: 'dealer',
          entityId: offerId,
          summary: `Updated offer announcement "${title}" (${active ? 'active' : 'paused'}).`,
        });
      });
      return this.listDealerOffers(dealerId).find((o) => o.id === offerId);
    },
    deleteDealerOffer(
      dealerId: string,
      offerId: string,
      actor: { id: string; name: string; role: UserRole }
    ): boolean {
      const existing = db.prepare('SELECT id, title FROM dealer_offers WHERE id = ? AND dealer_id = ?').get(offerId, dealerId) as { id: string; title: string } | undefined;
      if (!existing) return false;
      withTransaction(() => {
        db.prepare('DELETE FROM dealer_offers WHERE id = ? AND dealer_id = ?').run(offerId, dealerId);
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'DEALER_OFFER_DELETED',
          entityType: 'dealer',
          entityId: offerId,
          summary: `Deleted offer announcement "${existing.title}".`,
        });
      });
      return true;
    },
    computeBookingQuote(input: {
      vehicleId: string;
      startDate: string;
      endDate: string;
      startTime?: string;
      endTime?: string;
      addonIds?: string[];
      deliveryRequested?: boolean;
      promoCode?: string;
      customerStateCode?: string;
      excludeBookingId?: string;
      excludeHoldUserId?: string;
    }): BookingQuote | { error: string } {
      const vehicle = this.getVehicleById(input.vehicleId);
      if (!vehicle) return { error: 'Vehicle not found.' };
      const city = this.getCityById(vehicle.cityId);
      if (!city) return { error: 'City not found.' };
      const days = diffDaysInclusiveMin1(input.startDate, input.endDate);
      if (days <= 0) return { error: 'Return date must be after pickup date.' };

      const activeAsg = getActiveAssignmentForCity(city.id);
      const activeDealer = activeAsg ? this.getDealerById(activeAsg.dealerId) : undefined;
      let available = true;
      let conflictReason: string | undefined;

      if (city.status !== 'active' || !activeDealer || activeDealer.status !== 'approved') {
        available = false;
        conflictReason = `${city.name} does not currently have an active approved dealer.`;
      } else if (vehicle.dealerId !== activeDealer.id) {
        available = false;
        conflictReason = 'This vehicle is not offered by the current active dealer for this city.';
      } else {
        const av = isVehicleAvailableForDates(vehicle.id, input.startDate, input.endDate, input.excludeBookingId, input.excludeHoldUserId);
        if (!av.available) {
          available = false;
          conflictReason = av.reason;
        }
      }

      const settings = getSettings();
      const baseRentalPaise = vehicle.dailyRatePaise * days;
      const validAddons = BOOKING_ADDONS.filter((a) => (input.addonIds || []).includes(a.id));
      const addonsList = validAddons.map((a) => ({
        id: a.id,
        label: a.label,
        amountPaise: a.flat ? a.pricePaise : a.pricePaise * days,
      }));
      const addonsPaise = addonsList.reduce((s, x) => s + x.amountPaise, 0);
      const deliveryFeePaise = input.deliveryRequested && vehicle.deliveryAvailable ? vehicle.deliveryFeePaise || settings.defaultDeliveryFeePaise : 0;
      const subtotal = baseRentalPaise + addonsPaise + deliveryFeePaise;
      let discountCode: string | null = null;
      let discountPaise = 0;
      if (input.promoCode?.trim()) {
        const promo = db.prepare('SELECT * FROM promos WHERE active = 1 AND upper(code) = upper(?)').get(input.promoCode.trim());
        if (promo && subtotal >= Number(promo.min_rental_paise)) {
          discountCode = String(promo.code);
          discountPaise = Math.min(Number(promo.max_discount_paise), Math.round((subtotal * Number(promo.discount_percent)) / 100));
        }
      }
      const taxableRentalPaise = Math.max(0, subtotal - discountPaise);
      const rule = selectTaxRule(city.stateCode, vehicle.category);
      const dealerStateCode = activeDealer?.registeredStateCode || city.stateCode;
      const custState = input.customerStateCode?.toUpperCase() || dealerStateCode;
      const supplyType = custState === dealerStateCode ? 'intra_state' : 'inter_state';

      const cgstPaise = supplyType === 'intra_state' ? applyBps(taxableRentalPaise, rule.cgstBps) : 0;
      const sgstPaise = supplyType === 'intra_state' ? applyBps(taxableRentalPaise, rule.sgstBps) : 0;
      const igstPaise = supplyType === 'inter_state' ? applyBps(taxableRentalPaise, rule.igstBps) : 0;
      const cessPaise = applyBps(taxableRentalPaise, rule.cessBps || 0);
      const taxTotalPaise = cgstPaise + sgstPaise + igstPaise + cessPaise;
      const securityDepositPaise = vehicle.securityDepositPaise ?? settings.defaultSecurityDepositPaise;
      const totalPayablePaise = taxableRentalPaise + taxTotalPaise + securityDepositPaise;
      const commissionRateBps = activeDealer?.commissionRateBps ?? settings.defaultCommissionBps;
      const commissionPaise = applyBps(taxableRentalPaise, commissionRateBps);
      const dealerNetRentalPaise = Math.max(0, taxableRentalPaise - commissionPaise);

      const dealerDisp = activeDealer || this.getDealerById(vehicle.dealerId);
      return {
        vehicleId: vehicle.id,
        dealerId: dealerDisp?.id || vehicle.dealerId,
        dealerName: dealerDisp?.name || 'Unassigned',
        cityId: city.id,
        cityName: city.name,
        startDate: input.startDate,
        startTime: input.startTime || '09:00',
        endDate: input.endDate,
        endTime: input.endTime || '09:00',
        price: {
          days,
          dailyRatePaise: vehicle.dailyRatePaise,
          baseRentalPaise,
          addons: addonsList,
          addonsPaise,
          deliveryFeePaise,
          discountCode,
          discountPaise,
          taxableRentalPaise,
          taxTotalPaise,
          securityDepositPaise,
          totalPayablePaise,
        },
        tax: {
          ruleId: rule.id,
          ruleName: rule.name,
          serviceClassification: rule.serviceClassification,
          supplyType,
          cgstBps: supplyType === 'intra_state' ? rule.cgstBps : 0,
          sgstBps: supplyType === 'intra_state' ? rule.sgstBps : 0,
          igstBps: supplyType === 'inter_state' ? rule.igstBps : 0,
          cessBps: rule.cessBps || 0,
          cgstPaise,
          sgstPaise,
          igstPaise,
          cessPaise,
          totalTaxPaise: taxTotalPaise,
        },
        commission: { commissionRateBps, commissionPaise, dealerNetRentalPaise },
        available,
        conflictReason,
      };
    },
    createBookingWithOrder(input: {
      user: UserProfile;
      vehicleId: string;
      startDate: string;
      startTime?: string;
      endDate: string;
      endTime?: string;
      addonIds: string[];
      deliveryRequested: boolean;
      deliveryAddress?: string;
      promoCode?: string;
      paymentMethod: IndianPaymentMethod;
      idempotencyKey?: string;
      provider: string;
      providerOrderId: string;
      paymentMode: 'sandbox' | 'live';
    }): { booking: Booking; transaction: PaymentTransaction; reused?: boolean } | { error: string; status?: number } {
      const idemKey = input.idempotencyKey?.trim() || `idem-${crypto.randomUUID()}`;
      return withTransaction(() => {
        const existingRow = db
          .prepare('SELECT * FROM bookings WHERE customer_id = ? AND idempotency_key = ? LIMIT 1')
          .get(input.user.id, idemKey);
        if (existingRow) {
          const booking = mapBooking(existingRow);
          const txRow = db.prepare('SELECT * FROM payment_transactions WHERE booking_id = ? LIMIT 1').get(booking.id)!;
          return { booking, transaction: this.mapTx(txRow), reused: true };
        }
        const quote = this.computeBookingQuote({
          vehicleId: input.vehicleId,
          startDate: input.startDate,
          endDate: input.endDate,
          startTime: input.startTime,
          endTime: input.endTime,
          addonIds: input.addonIds,
          deliveryRequested: input.deliveryRequested,
          promoCode: input.promoCode,
          customerStateCode: input.user.stateCode,
          excludeHoldUserId: input.user.id,
        });
        if ('error' in quote) return { error: quote.error, status: 400 };
        if (!quote.available) return { error: quote.conflictReason || 'Vehicle unavailable.', status: 409 };

        const vehicle = this.getVehicleById(input.vehicleId)!;
        const city = this.getCityById(quote.cityId)!;
        const settings = getSettings();
        const now = new Date().toISOString();
        const bookingId = `bkg-${crypto.randomUUID().slice(0, 8)}`;
        const reference = `DH-IN-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

        db.prepare(
          `INSERT INTO bookings (id, reference, idempotency_key, customer_id, customer_name, customer_email, customer_phone, vehicle_id, vehicle_title, vehicle_image, vehicle_category, registration_number, dealer_id, dealer_name, city_id, city_name, state, pickup_location, delivery_requested, delivery_address, start_date, start_time, end_date, end_time, days, addon_ids_json, payment_method, payment_order_id, payment_id, price_snapshot_json, tax_snapshot_json, commission_snapshot_json, cancellation_policy_json, payment_status, status, refund_amount_paise, deposit_status, deposit_deducted_paise, late_return_hours, late_return_fee_paise, damage_fee_paise, extension_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'order_created', 'pending_payment', 0, 'held', 0, 0, 0, 0, 0, ?, ?)`
        ).run(
          bookingId,
          reference,
          idemKey,
          input.user.id,
          input.user.name,
          input.user.email,
          input.user.phone,
          vehicle.id,
          `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
          vehicle.imageUrl,
          vehicle.category,
          vehicle.registrationNumber,
          quote.dealerId,
          quote.dealerName,
          quote.cityId,
          quote.cityName,
          city.state,
          vehicle.pickupLocation,
          input.deliveryRequested && vehicle.deliveryAvailable ? 1 : 0,
          input.deliveryAddress?.trim() || '',
          quote.startDate,
          quote.startTime,
          quote.endDate,
          quote.endTime,
          quote.price.days,
          JSON.stringify(quote.price.addons.map((a) => a.id)),
          input.paymentMethod,
          input.providerOrderId,
          JSON.stringify(quote.price),
          JSON.stringify(quote.tax),
          JSON.stringify(quote.commission),
          JSON.stringify(settings.cancellationTiers),
          now,
          now
        );

        const txId = `pay-${crypto.randomUUID().slice(0, 8)}`;
        db.prepare(
          `INSERT INTO payment_transactions (id, booking_id, booking_reference, dealer_id, customer_id, provider, provider_order_id, provider_payment_id, method, amount_paise, currency, status, mode, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'INR', 'created', ?, ?, ?)`
        ).run(txId, bookingId, reference, quote.dealerId, input.user.id, input.provider, input.providerOrderId, input.paymentMethod, quote.price.totalPayablePaise, input.paymentMode, now, now);

        const holdExpiry = new Date(Date.now() + settings.holdExpiryMinutes * 60 * 1000).toISOString();
        db.prepare(
          `INSERT INTO booking_holds (id, vehicle_id, user_id, start_date, end_date, expires_at, idempotency_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(`hld-${crypto.randomUUID().slice(0, 8)}`, vehicle.id, input.user.id, quote.startDate, quote.endDate, holdExpiry, idemKey, now);

        addBookingEvent({
          bookingId,
          eventType: 'ORDER_CREATED',
          summary: `Created reservation ${reference} (${input.paymentMode} mode) for ₹${quote.price.totalPayablePaise / 100}. Temporary hold expires in ${settings.holdExpiryMinutes}m.`,
          actorId: input.user.id,
          actorName: input.user.name,
          actorRole: input.user.role,
        });
        queueNotification({
          userId: input.user.id,
          eventType: 'BOOKING_CREATED',
          title: `Booking ${reference} created`,
          body: `Complete payment to confirm your ${vehicle.make} ${vehicle.model} pickup in ${city.name}.`,
          channels: ['in_app', 'email'],
        });
        addAudit({
          actorId: input.user.id,
          actorName: input.user.name,
          actorRole: input.user.role,
          action: 'BOOKING_ORDER_CREATED',
          entityType: 'booking',
          entityId: bookingId,
          summary: `Created ${reference} in ${city.name} (dealer: ${quote.dealerName}).`,
        });

        const booking = this.getBookingById(bookingId)!;
        const tx = this.mapTx(db.prepare('SELECT * FROM payment_transactions WHERE id = ?').get(txId)!);
        return { booking, transaction: tx };
      });
    },
    reissuePaymentOrder(bookingId: string, provider: string, orderId: string, mode: 'sandbox' | 'live'): Booking | null {
      return withTransaction(() => {
        const booking = this.getBookingById(bookingId);
        if (!booking || (booking.paymentStatus !== 'failed' && booking.paymentStatus !== 'order_created')) return null;
        const now = new Date().toISOString();
        db.prepare("UPDATE bookings SET payment_order_id = ?, payment_status = 'order_created', updated_at = ? WHERE id = ?").run(orderId, now, bookingId);
        db.prepare(
          `INSERT INTO payment_transactions (id, booking_id, booking_reference, dealer_id, customer_id, provider, provider_order_id, provider_payment_id, method, amount_paise, currency, status, mode, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'INR', 'created', ?, ?, ?)`
        ).run(`pay-${crypto.randomUUID().slice(0, 8)}`, booking.id, booking.reference, booking.dealerId, booking.customerId, provider, orderId, booking.paymentMethod, booking.priceSnapshot.totalPayablePaise, mode, now, now);
        addBookingEvent({
          bookingId: booking.id,
          eventType: 'PAYMENT_RETRY',
          summary: `New payment order ${orderId} generated for retry.`,
          actorId: booking.customerId,
          actorName: booking.customerName,
          actorRole: 'CUSTOMER',
        });
        return this.getBookingById(bookingId)!;
      });
    },
    getPaymentTransactionByOrderId(orderId: string): PaymentTransaction | undefined {
      const row = db.prepare('SELECT * FROM payment_transactions WHERE provider_order_id = ? LIMIT 1').get(orderId);
      return row ? this.mapTx(row) : undefined;
    },
    isPaymentIdUsedElsewhere(paymentId: string, bookingId: string): boolean {
      const row = db
        .prepare("SELECT booking_id FROM payment_transactions WHERE provider_payment_id = ? AND status = 'captured' LIMIT 1")
        .get(paymentId) as { booking_id?: string } | undefined;
      return Boolean(row?.booking_id && String(row.booking_id) !== bookingId);
    },
    processPaymentWebhookEvent(input: {
      eventId: string;
      eventType: 'payment.captured' | 'payment.failed';
      orderId: string;
      paymentId: string;
      amountPaise?: number;
    }): { duplicate: boolean; booking?: Booking; transaction?: PaymentTransaction; invoice?: InvoiceRecord; error?: string } {
      return withTransaction(() => {
        const txRow = db.prepare('SELECT * FROM payment_transactions WHERE provider_order_id = ? LIMIT 1').get(input.orderId);
        if (!txRow) return { duplicate: false };
        const booking = this.getBookingById(String(txRow.booking_id));
        if (!booking) return { duplicate: false };

        // Prevent payment ID reuse across different bookings
        if (input.eventType === 'payment.captured' && this.isPaymentIdUsedElsewhere(input.paymentId, booking.id)) {
          return { duplicate: false, error: 'Payment ID is already associated with another booking.' };
        }
        // Validate expected integer paise amount when provided by Razorpay
        if (
          input.eventType === 'payment.captured' &&
          typeof input.amountPaise === 'number' &&
          input.amountPaise !== Number(txRow.amount_paise)
        ) {
          return { duplicate: false, error: 'Payment amount mismatch against server order.' };
        }

        const ins = db
          .prepare('INSERT OR IGNORE INTO processed_webhook_events (event_id, event_type, processed_at) VALUES (?, ?, ?)')
          .run(input.eventId, input.eventType, new Date().toISOString());
        if (Number(ins.changes) === 0) {
          return { duplicate: true, booking };
        }

        // Idempotency guard if booking was already confirmed by /verify or another webhook event
        if (input.eventType === 'payment.captured' && booking.paymentStatus === 'paid') {
          return { duplicate: true, booking };
        }

        const now = new Date().toISOString();
        let invoice: InvoiceRecord | undefined;

        if (input.eventType === 'payment.captured') {
          db.prepare("UPDATE payment_transactions SET provider_payment_id = ?, status = 'captured', updated_at = ? WHERE id = ?").run(
            input.paymentId,
            now,
            String(txRow.id)
          );
          db.prepare("UPDATE bookings SET payment_id = ?, payment_status = 'paid', status = CASE WHEN status = 'pending_payment' THEN 'confirmed' ELSE status END, updated_at = ? WHERE id = ?").run(
            input.paymentId,
            now,
            booking.id
          );
          db.prepare('DELETE FROM booking_holds WHERE idempotency_key = ?').run(booking.idempotencyKey);

          const updatedBooking = this.getBookingById(booking.id)!;
          // Immutable financial ledger entries
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'rental_charge',
            direction: 'credit',
            amountPaise: booking.priceSnapshot.taxableRentalPaise,
            description: `Rental charge captured (${booking.reference})`,
            referenceId: input.paymentId,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'tax_collected',
            direction: 'credit',
            amountPaise: booking.taxSnapshot.totalTaxPaise,
            description: `GST collected (${booking.taxSnapshot.supplyType})`,
            referenceId: input.paymentId,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'deposit_collected',
            direction: 'credit',
            amountPaise: booking.priceSnapshot.securityDepositPaise,
            description: 'Refundable security deposit held',
            referenceId: input.paymentId,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: null,
            entryType: 'platform_commission',
            direction: 'credit',
            amountPaise: booking.commissionSnapshot.commissionPaise,
            description: `Platform commission (${booking.commissionSnapshot.commissionRateBps / 100}%)`,
            referenceId: input.paymentId,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: null,
            entryType: 'dealer_earning',
            direction: 'credit',
            amountPaise: booking.commissionSnapshot.dealerNetRentalPaise,
            description: 'Dealer net rental earning accrual',
            referenceId: input.paymentId,
          });
          invoice = issueInvoice(
            updatedBooking,
            'invoice',
            booking.priceSnapshot.taxableRentalPaise,
            booking.taxSnapshot.totalTaxPaise,
            'Issued upon server-verified payment capture'
          );
          addBookingEvent({
            bookingId: booking.id,
            eventType: 'PAYMENT_CAPTURED',
            summary: `Payment ${input.paymentId} verified via webhook. Booking confirmed & invoice ${invoice.invoiceNumber} issued.`,
            actorId: 'webhook',
            actorName: 'Payment Webhook',
            actorRole: 'SUPER_ADMIN',
          });
          queueNotification({
            userId: booking.customerId,
            eventType: 'PAYMENT_RECEIPT',
            title: `Booking ${booking.reference} confirmed`,
            body: `Payment received. GST Invoice ${invoice.invoiceNumber} is ready in My Bookings.`,
            channels: ['in_app', 'email', 'sms'],
          });
          // Notify dealer staff
          const dealerUsers = this.listUsersByDealer(booking.dealerId);
          for (const du of dealerUsers) {
            queueNotification({
              userId: du.id,
              eventType: 'DEALER_NEW_BOOKING',
              title: `Confirmed booking: ${booking.reference}`,
              body: `${booking.customerName} booked ${booking.vehicleTitle} in ${booking.cityName} (${booking.startDate}).`,
              channels: ['in_app', 'email'],
            });
          }
        } else {
          db.prepare("UPDATE payment_transactions SET provider_payment_id = ?, status = 'failed', updated_at = ? WHERE id = ?").run(
            input.paymentId,
            now,
            String(txRow.id)
          );
          db.prepare("UPDATE bookings SET payment_id = ?, payment_status = 'failed', updated_at = ? WHERE id = ?").run(
            input.paymentId,
            now,
            booking.id
          );
          addBookingEvent({
            bookingId: booking.id,
            eventType: 'PAYMENT_FAILED',
            summary: `Payment attempt ${input.paymentId} failed. Customer may retry payment.`,
            actorId: 'webhook',
            actorName: 'Payment Webhook',
            actorRole: 'SUPER_ADMIN',
          });
          queueNotification({
            userId: booking.customerId,
            eventType: 'PAYMENT_FAILED',
            title: `Payment failed for ${booking.reference}`,
            body: 'Open My Bookings to retry payment before your hold expires.',
            channels: ['in_app', 'email'],
          });
        }

        addAudit({
          actorId: 'webhook',
          actorName: 'Payment Webhook',
          actorRole: 'SUPER_ADMIN',
          action: input.eventType === 'payment.captured' ? 'PAYMENT_CAPTURED' : 'PAYMENT_FAILED',
          entityType: 'payment',
          entityId: String(txRow.id),
          summary: `Processed webhook ${input.eventId} for ${booking.reference}.`,
        });

        const updated = this.getBookingById(booking.id)!;
        const tx = this.mapTx(db.prepare('SELECT * FROM payment_transactions WHERE id = ?').get(String(txRow.id))!);
        return { duplicate: false, booking: updated, transaction: tx, invoice };
      });
    },
    processRefundWebhookEvent(input: {
      eventId: string;
      eventType: 'refund.processed' | 'refund.failed';
      paymentId: string;
      refundId: string;
      amountPaise?: number;
    }): { duplicate: boolean; updated: boolean } {
      return withTransaction(() => {
        const ins = db
          .prepare('INSERT OR IGNORE INTO processed_webhook_events (event_id, event_type, processed_at) VALUES (?, ?, ?)')
          .run(input.eventId, input.eventType, new Date().toISOString());
        if (Number(ins.changes) === 0) {
          return { duplicate: true, updated: false };
        }
        const txRow = db
          .prepare('SELECT booking_id FROM payment_transactions WHERE provider_payment_id = ? LIMIT 1')
          .get(input.paymentId) as { booking_id?: string } | undefined;
        if (!txRow?.booking_id) {
          return { duplicate: false, updated: false };
        }
        const bookingId = String(txRow.booking_id);
        const targetStatus = input.eventType === 'refund.processed' ? 'processed' : 'failed';
        const res = db
          .prepare(
            "UPDATE refunds SET status = ? WHERE booking_id = ? AND status = 'pending'"
          )
          .run(targetStatus, bookingId);
        const booking = this.getBookingById(bookingId);
        if (booking) {
          addBookingEvent({
            bookingId,
            eventType: input.eventType === 'refund.processed' ? 'REFUND_PROCESSED' : 'REFUND_FAILED',
            summary: `Provider refund ${input.refundId} ${targetStatus}.`,
            actorId: 'webhook',
            actorName: 'Payment Webhook',
            actorRole: 'SUPER_ADMIN',
          });
          queueNotification({
            userId: booking.customerId,
            eventType: 'REFUND_UPDATE',
            title: `Refund ${targetStatus} for ${booking.reference}`,
            body:
              targetStatus === 'processed'
                ? 'Your refund has been processed by the payment gateway and will reflect in your account per bank timelines.'
                : 'Your refund attempt failed at the payment gateway. Our support team has been alerted.',
            channels: ['in_app', 'email', 'sms'],
          });
        }
        return { duplicate: false, updated: Number(res.changes) > 0 };
      });
    },
    getBookingById(id: string): Booking | undefined {
      const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
      return row ? mapBooking(row) : undefined;
    },
    listBookingsForCustomer(customerId: string): Booking[] {
      return db.prepare('SELECT * FROM bookings WHERE customer_id = ? ORDER BY created_at DESC').all(customerId).map(mapBooking);
    },
    listBookingsForDealer(dealerId: string, cityId?: string): Booking[] {
      let sql = 'SELECT * FROM bookings WHERE dealer_id = ?';
      const params: Array<string | number | bigint | Uint8Array | null> = [dealerId];
      if (cityId && cityId !== 'all') { sql += ' AND city_id = ?'; params.push(cityId); }
      sql += ' ORDER BY created_at DESC';
      return db.prepare(sql).all(...params).map(mapBooking);
    },
    listAllBookings(): Booking[] {
      return db.prepare('SELECT * FROM bookings ORDER BY created_at DESC').all().map(mapBooking);
    },
    listCustomersForDealer(dealerId: string) {
      return db
        .prepare(
          `SELECT u.id, u.name, u.email, u.phone, u.phone_verified, u.kyc_status,
                  COUNT(b.id) AS bookings_count,
                  SUM(CASE WHEN b.status != 'cancelled' THEN CAST(json_extract(b.price_snapshot_json, '$.taxableRentalPaise') AS INTEGER) ELSE 0 END) AS total_spent_paise
           FROM bookings b
           JOIN users u ON u.id = b.customer_id
           WHERE b.dealer_id = ?
           GROUP BY u.id`
        )
        .all(dealerId)
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          email: String(r.email),
          phone: String(r.phone || ''),
          phoneVerified: Boolean(r.phone_verified),
          kycStatus: r.kyc_status as VerificationStatus,
          bookingsCount: Number(r.bookings_count || 0),
          totalSpentPaise: Number(r.total_spent_paise || 0),
        }));
    },
    listBookingEvents(bookingId: string): BookingEvent[] {
      return db
        .prepare('SELECT * FROM booking_events WHERE booking_id = ? ORDER BY created_at DESC')
        .all(bookingId)
        .map((r) => ({
          id: String(r.id),
          bookingId: String(r.booking_id),
          eventType: String(r.event_type),
          summary: String(r.summary),
          actorId: String(r.actor_id),
          actorName: String(r.actor_name),
          actorRole: r.actor_role as UserRole,
          createdAt: String(r.created_at),
        }));
    },
    listBookingInspections(bookingId: string): BookingInspection[] {
      return db
        .prepare('SELECT * FROM booking_inspections WHERE booking_id = ? ORDER BY recorded_at ASC')
        .all(bookingId)
        .map((r) => ({
          id: String(r.id),
          bookingId: String(r.booking_id),
          stage: r.stage as 'pickup' | 'return',
          odometerKm: Number(r.odometer_km),
          fuelOrBatteryPercent: Number(r.fuel_or_battery_percent),
          conditionNotes: String(r.condition_notes || ''),
          damageDetected: Boolean(r.damage_detected),
          photoDocumentIds: safeJsonParse(r.photo_document_ids_json, []),
          recordedById: String(r.recorded_by_id),
          recordedByName: String(r.recorded_by_name),
          recordedAt: String(r.recorded_at),
        }));
    },
    listBookingIncidents(bookingId?: string, dealerId?: string): BookingIncident[] {
      let sql = 'SELECT * FROM booking_incidents WHERE 1=1';
      const params: Array<string | number | bigint | Uint8Array | null> = [];
      if (bookingId) { sql += ' AND booking_id = ?'; params.push(bookingId); }
      if (dealerId) { sql += ' AND dealer_id = ?'; params.push(dealerId); }
      sql += ' ORDER BY created_at DESC';
      return db.prepare(sql).all(...params).map((r) => ({
        id: String(r.id),
        bookingId: String(r.booking_id),
        bookingReference: String(r.booking_reference),
        dealerId: String(r.dealer_id),
        reportedById: String(r.reported_by_id),
        reportedByName: String(r.reported_by_name),
        type: r.type as BookingIncident['type'],
        severity: r.severity as BookingIncident['severity'],
        description: String(r.description),
        location: String(r.location || ''),
        estimatedCostPaise: Number(r.estimated_cost_paise || 0),
        status: r.status as BookingIncident['status'],
        createdAt: String(r.created_at),
      }));
    },
    recordBookingInspection(input: {
      bookingId: string;
      stage: 'pickup' | 'return';
      odometerKm: number;
      fuelOrBatteryPercent: number;
      conditionNotes: string;
      damageDetected: boolean;
      photoDocumentIds?: string[];
      lateReturnHours?: number;
      damageFeePaise?: number;
      actor: { id: string; name: string; role: UserRole };
    }): { booking: Booking; inspection: BookingInspection } | { error: string; status?: number } {
      return withTransaction(() => {
        const booking = this.getBookingById(input.bookingId);
        if (!booking) return { error: 'Booking not found.', status: 404 };
        const customer = this.findUserById(booking.customerId, true);

        if (input.stage === 'pickup') {
          if (booking.paymentStatus !== 'paid') {
            return { error: 'Pickup handover is blocked until server-verified payment is complete.', status: 409 };
          }
          if (booking.status !== 'confirmed') {
            return { error: `Cannot complete pickup for a booking in status "${booking.status}".`, status: 409 };
          }
          if (!customer || customer.kycStatus !== 'approved') {
            return { error: 'Pickup handover blocked: customer driving licence KYC must be approved first.', status: 409 };
          }
          if (customer.drivingLicenceExpiry && customer.drivingLicenceExpiry < addDaysIST(0)) {
            return { error: 'Pickup handover blocked: customer driving licence has expired.', status: 409 };
          }
        } else {
          if (booking.status !== 'active') {
            return { error: 'Return inspection requires an active trip.', status: 409 };
          }
        }

        const id = `insp-${crypto.randomUUID().slice(0, 8)}`;
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO booking_inspections (id, booking_id, stage, odometer_km, fuel_or_battery_percent, condition_notes, damage_detected, photo_document_ids_json, recorded_by_id, recorded_by_name, recorded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          id,
          booking.id,
          input.stage,
          Math.max(0, Math.round(input.odometerKm)),
          Math.min(100, Math.max(0, Math.round(input.fuelOrBatteryPercent))),
          input.conditionNotes.trim(),
          input.damageDetected ? 1 : 0,
          JSON.stringify(input.photoDocumentIds || []),
          input.actor.id,
          input.actor.name,
          now
        );

        if (input.stage === 'pickup') {
          db.prepare("UPDATE bookings SET status = 'active', updated_at = ? WHERE id = ?").run(now, booking.id);
          db.prepare("UPDATE vehicles SET status = 'rented', odometer_km = MAX(odometer_km, ?) WHERE id = ?").run(input.odometerKm, booking.vehicleId);
          addBookingEvent({
            bookingId: booking.id,
            eventType: 'PICKUP_CONFIRMED',
            summary: `Handover completed at ${input.odometerKm} km, ${input.fuelOrBatteryPercent}% fuel/charge.`,
            actorId: input.actor.id,
            actorName: input.actor.name,
            actorRole: input.actor.role,
          });
        } else {
          const settings = getSettings();
          const lateHours = Math.max(0, Math.round(input.lateReturnHours || 0));
          const lateFeePaise = lateHours * settings.lateReturnHourlyFeePaise;
          const damageFeePaise = Math.max(0, Math.round(input.damageFeePaise || 0));
          db.prepare(
            `UPDATE bookings SET status = 'completed', late_return_hours = ?, late_return_fee_paise = ?, damage_fee_paise = ?, updated_at = ? WHERE id = ?`
          ).run(lateHours, lateFeePaise, damageFeePaise, now, booking.id);
          db.prepare("UPDATE vehicles SET status = 'available', odometer_km = MAX(odometer_km, ?), trip_count = trip_count + 1 WHERE id = ?").run(
            input.odometerKm,
            booking.vehicleId
          );
          if (lateFeePaise > 0) {
            addLedgerEntry({
              bookingId: booking.id,
              bookingReference: booking.reference,
              dealerId: booking.dealerId,
              customerId: booking.customerId,
              entryType: 'late_fee',
              direction: 'debit',
              amountPaise: lateFeePaise,
              description: `Late return charge (${lateHours} hr)`,
              referenceId: id,
            });
          }
          if (damageFeePaise > 0) {
            addLedgerEntry({
              bookingId: booking.id,
              bookingReference: booking.reference,
              dealerId: booking.dealerId,
              customerId: booking.customerId,
              entryType: 'damage_fee',
              direction: 'debit',
              amountPaise: damageFeePaise,
              description: `Damage assessment fee`,
              referenceId: id,
            });
          }
          addBookingEvent({
            bookingId: booking.id,
            eventType: 'RETURN_CONFIRMED',
            summary: `Vehicle returned at ${input.odometerKm} km, ${input.fuelOrBatteryPercent}%. Late fee ₹${lateFeePaise / 100}, damage fee ₹${damageFeePaise / 100}.`,
            actorId: input.actor.id,
            actorName: input.actor.name,
            actorRole: input.actor.role,
          });
          queueNotification({
            userId: booking.customerId,
            eventType: 'RETURN_COMPLETED',
            title: `Trip ${booking.reference} completed`,
            body: 'Return inspection recorded. Your refundable security deposit is queued for release.',
            channels: ['in_app', 'email'],
          });
        }

        const updated = this.getBookingById(booking.id)!;
        const inspection = this.listBookingInspections(booking.id).find((x) => x.id === id)!;
        return { booking: updated, inspection };
      });
    },
    reportBookingIncident(input: {
      bookingId: string;
      type: BookingIncident['type'];
      severity: BookingIncident['severity'];
      description: string;
      location?: string;
      estimatedCostPaise?: number;
      actor: { id: string; name: string; role: UserRole };
    }): BookingIncident | null {
      const booking = this.getBookingById(input.bookingId);
      if (!booking) return null;
      const id = `inc-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `INSERT INTO booking_incidents (id, booking_id, booking_reference, dealer_id, reported_by_id, reported_by_name, type, severity, description, location, estimated_cost_paise, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
        ).run(
          id,
          booking.id,
          booking.reference,
          booking.dealerId,
          input.actor.id,
          input.actor.name,
          input.type,
          input.severity,
          input.description.trim(),
          input.location?.trim() || '',
          Math.max(0, Math.round(input.estimatedCostPaise || 0)),
          now
        );
        addBookingEvent({
          bookingId: booking.id,
          eventType: `INCIDENT_${input.type.toUpperCase()}`,
          summary: `${input.type.toUpperCase()} (${input.severity}) reported by ${input.actor.name}: ${input.description.trim()}`,
          actorId: input.actor.id,
          actorName: input.actor.name,
          actorRole: input.actor.role,
        });
        for (const du of this.listUsersByDealer(booking.dealerId)) {
          queueNotification({
            userId: du.id,
            eventType: 'EMERGENCY_INCIDENT',
            title: `${input.type.toUpperCase()} reported: ${booking.reference}`,
            body: input.description.trim(),
            channels: ['in_app', 'sms'],
          });
        }
      });
      return this.listBookingIncidents(booking.id).find((x) => x.id === id) || null;
    },
    extendBooking(bookingId: string, newEndDate: string, actor: { id: string; name: string; role: UserRole }): { booking: Booking; extraTotalPaise: number } | { error: string; status?: number } {
      return withTransaction(() => {
        const booking = this.getBookingById(bookingId);
        if (!booking) return { error: 'Booking not found.', status: 404 };
        if (booking.status !== 'confirmed' && booking.status !== 'active') {
          return { error: 'Only confirmed or active trips can be extended.', status: 409 };
        }
        if (newEndDate <= booking.endDate) {
          return { error: 'New return date must be after the current return date.', status: 400 };
        }
        const conflict = isVehicleAvailableForDates(booking.vehicleId, booking.endDate, newEndDate, booking.id);
        if (!conflict.available) {
          return { error: conflict.reason || 'Vehicle is not available for those extension dates.', status: 409 };
        }
        const extraDays = diffDaysInclusiveMin1(booking.endDate, newEndDate);
        const extraBase = booking.priceSnapshot.dailyRatePaise * extraDays;
        const rule = selectTaxRule(this.getCityById(booking.cityId)?.stateCode || 'KL', booking.vehicleCategory);
        const extraTax =
          booking.taxSnapshot.supplyType === 'intra_state'
            ? applyBps(extraBase, rule.cgstBps) + applyBps(extraBase, rule.sgstBps)
            : applyBps(extraBase, rule.igstBps);
        const extraTotalPaise = extraBase + extraTax;
        const updatedPrice = {
          ...booking.priceSnapshot,
          days: booking.days + extraDays,
          baseRentalPaise: booking.priceSnapshot.baseRentalPaise + extraBase,
          taxableRentalPaise: booking.priceSnapshot.taxableRentalPaise + extraBase,
          taxTotalPaise: booking.priceSnapshot.taxTotalPaise + extraTax,
          totalPayablePaise: booking.priceSnapshot.totalPayablePaise + extraTotalPaise,
        };
        const updatedTax = {
          ...booking.taxSnapshot,
          cgstPaise: booking.taxSnapshot.supplyType === 'intra_state' ? booking.taxSnapshot.cgstPaise + applyBps(extraBase, rule.cgstBps) : 0,
          sgstPaise: booking.taxSnapshot.supplyType === 'intra_state' ? booking.taxSnapshot.sgstPaise + applyBps(extraBase, rule.sgstBps) : 0,
          igstPaise: booking.taxSnapshot.supplyType === 'inter_state' ? booking.taxSnapshot.igstPaise + applyBps(extraBase, rule.igstBps) : 0,
          totalTaxPaise: booking.taxSnapshot.totalTaxPaise + extraTax,
        };
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE bookings SET end_date = ?, days = ?, price_snapshot_json = ?, tax_snapshot_json = ?, extension_count = extension_count + 1, updated_at = ?
           WHERE id = ?`
        ).run(newEndDate, updatedPrice.days, JSON.stringify(updatedPrice), JSON.stringify(updatedTax), now, booking.id);
        addBookingEvent({
          bookingId: booking.id,
          eventType: 'BOOKING_EXTENDED',
          summary: `Extended return date to ${newEndDate} (+${extraDays}d, ₹${extraTotalPaise / 100} incl. GST).`,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
        });
        return { booking: this.getBookingById(booking.id)!, extraTotalPaise };
      });
    },
    rescheduleBooking(id: string, startDate: string, endDate: string, actor?: { id: string; name: string; role: UserRole }): Booking | { error: string; status?: number } {
      return withTransaction(() => {
        const booking = this.getBookingById(id);
        if (!booking) return { error: 'Booking not found.', status: 404 };
        const days = diffDaysInclusiveMin1(startDate, endDate);
        if (days <= 0) return { error: 'Return date must be after pickup date.', status: 400 };
        const av = isVehicleAvailableForDates(booking.vehicleId, startDate, endDate, booking.id);
        if (!av.available) return { error: av.reason || 'Vehicle unavailable for those dates.', status: 409 };
        db.prepare('UPDATE bookings SET start_date = ?, end_date = ?, days = ?, updated_at = ? WHERE id = ?').run(
          startDate,
          endDate,
          days,
          new Date().toISOString(),
          id
        );
        if (actor) {
          addBookingEvent({
            bookingId: id,
            eventType: 'BOOKING_RESCHEDULED',
            summary: `Trip dates updated to ${startDate} – ${endDate} (${days}d).`,
            actorId: actor.id,
            actorName: actor.name,
            actorRole: actor.role,
          });
        }
        return this.getBookingById(id)!;
      });
    },
    updateBookingStatus(
      id: string,
      status: BookingStatus,
      actor: { id: string; name: string; role: UserRole },
      cancellationReason?: string
    ): Booking | { error: string; status: number } | null {
      return withTransaction(() => {
        const booking = this.getBookingById(id);
        if (!booking) return null;
        if (
          (status === 'confirmed' || status === 'active' || status === 'completed') &&
          booking.priceSnapshot.totalPayablePaise > 0 &&
          booking.paymentStatus !== 'paid'
        ) {
          return {
            error: 'Booking cannot be confirmed, activated, or completed without verified server-side payment.',
            status: 409,
          };
        }
        const now = new Date().toISOString();
        let refundPaise = booking.refundAmountPaise;
        let paymentStatus = booking.paymentStatus;

        if ((status === 'cancelled' || status === 'no_show') && booking.status !== status) {
          db.prepare('DELETE FROM booking_holds WHERE idempotency_key = ?').run(booking.idempotencyKey);
          if (booking.paymentStatus === 'paid') {
            let refundPct = 0;
            if (status === 'cancelled') {
              const hoursUntil = Math.max(0, (Date.parse(`${booking.startDate}T09:00:00+05:30`) - Date.now()) / 3600000);
              const tier = booking.cancellationPolicySnapshot
                .slice()
                .sort((a, b) => b.minHoursBeforePickup - a.minHoursBeforePickup)
                .find((t) => hoursUntil >= t.minHoursBeforePickup);
              refundPct = tier ? tier.refundPercent : 0;
            }
            const rentalRefund = Math.round((booking.priceSnapshot.taxableRentalPaise * refundPct) / 100);
            const taxRefund = Math.round((booking.taxSnapshot.totalTaxPaise * refundPct) / 100);
            refundPaise = rentalRefund + taxRefund + booking.priceSnapshot.securityDepositPaise;
            paymentStatus = refundPct === 100 ? 'refund_pending' : 'partially_refunded';

            const rfndId = `rfnd-${crypto.randomUUID().slice(0, 8)}`;
            db.prepare(
              `INSERT INTO refunds (id, booking_id, booking_reference, dealer_id, customer_id, amount_paise, reason, type, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
            ).run(
              rfndId,
              booking.id,
              booking.reference,
              booking.dealerId,
              booking.customerId,
              refundPaise,
              cancellationReason || (status === 'no_show' ? 'No-show deposit refund' : `Cancelled (${refundPct}% rental refund + full deposit)`),
              refundPct === 100 ? 'full' : 'partial',
              now
            );
            addLedgerEntry({
              bookingId: booking.id,
              bookingReference: booking.reference,
              dealerId: booking.dealerId,
              customerId: booking.customerId,
              entryType: 'refund',
              direction: 'debit',
              amountPaise: refundPaise,
              description: `${status === 'no_show' ? 'No-show' : 'Cancellation'} refund queued`,
              referenceId: rfndId,
            });
            if (rentalRefund > 0) {
              issueInvoice(booking, 'credit_note', rentalRefund, taxRefund, `Credit note for ${booking.reference} (${status})`);
            }
          }
        }

        db.prepare('UPDATE bookings SET status = ?, payment_status = ?, refund_amount_paise = ?, updated_at = ? WHERE id = ?').run(
          status,
          paymentStatus,
          refundPaise,
          now,
          id
        );
        addBookingEvent({
          bookingId: id,
          eventType: `STATUS_${status.toUpperCase()}`,
          summary: `Status changed to ${status}.${cancellationReason ? ` Reason: ${cancellationReason}` : ''}`,
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
        });
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: `BOOKING_${status.toUpperCase()}`,
          entityType: 'booking',
          entityId: id,
          summary: `Booking ${booking.reference} set to ${status}.`,
        });
        queueNotification({
          userId: booking.customerId,
          eventType: `BOOKING_${status.toUpperCase()}`,
          title: `Booking ${booking.reference} ${status.replace('_', ' ')}`,
          body: refundPaise > 0 ? `Refund of ₹${refundPaise / 100} has been initiated.` : `Your booking status is now ${status}.`,
          channels: ['in_app', 'email'],
        });
        return this.getBookingById(id)!;
      });
    },
    issuePartialRefund(input: {
      bookingId: string;
      amountPaise: number;
      reason: string;
      actor: { id: string; name: string; role: UserRole };
    }): { refund: RefundRecord; creditNote: InvoiceRecord } | { error: string; status?: number } {
      return withTransaction(() => {
        const booking = this.getBookingById(input.bookingId);
        if (!booking) return { error: 'Booking not found.', status: 404 };
        if (input.amountPaise <= 0 || booking.refundAmountPaise + input.amountPaise > booking.priceSnapshot.totalPayablePaise) {
          return { error: 'Refund amount exceeds remaining refundable balance.', status: 400 };
        }
        const rfndId = `rfnd-${crypto.randomUUID().slice(0, 8)}`;
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO refunds (id, booking_id, booking_reference, dealer_id, customer_id, amount_paise, reason, type, status, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'partial', 'pending', ?)`
        ).run(rfndId, booking.id, booking.reference, booking.dealerId, booking.customerId, input.amountPaise, input.reason.trim(), now);
        db.prepare("UPDATE bookings SET refund_amount_paise = refund_amount_paise + ?, payment_status = 'partially_refunded', updated_at = ? WHERE id = ?").run(
          input.amountPaise,
          now,
          booking.id
        );
        addLedgerEntry({
          bookingId: booking.id,
          bookingReference: booking.reference,
          dealerId: booking.dealerId,
          customerId: booking.customerId,
          entryType: 'refund',
          direction: 'debit',
          amountPaise: input.amountPaise,
          description: `Partial refund: ${input.reason}`,
          referenceId: rfndId,
        });
        const creditNote = issueInvoice(booking, 'credit_note', input.amountPaise, 0, input.reason);
        addBookingEvent({
          bookingId: booking.id,
          eventType: 'PARTIAL_REFUND_ISSUED',
          summary: `Partial refund ₹${input.amountPaise / 100} queued (${creditNote.invoiceNumber}).`,
          actorId: input.actor.id,
          actorName: input.actor.name,
          actorRole: input.actor.role,
        });
        return {
          refund: this.listRefunds().find((r) => r.id === rfndId)!,
          creditNote,
        };
      });
    },
    releaseDeposit(input: {
      bookingId: string;
      deductAmountPaise: number;
      reason: string;
      actor: { id: string; name: string; role: UserRole };
    }): Booking | { error: string; status?: number } {
      return withTransaction(() => {
        const booking = this.getBookingById(input.bookingId);
        if (!booking) return { error: 'Booking not found.', status: 404 };
        if (booking.depositStatus !== 'held') {
          return { error: 'Security deposit has already been settled.', status: 409 };
        }
        const deposit = booking.priceSnapshot.securityDepositPaise;
        const deduct = Math.min(deposit, Math.max(0, Math.round(input.deductAmountPaise || 0)));
        const release = deposit - deduct;
        const status = deduct === 0 ? 'released' : deduct === deposit ? 'forfeited' : 'partially_deducted';
        const now = new Date().toISOString();

        db.prepare('UPDATE bookings SET deposit_status = ?, deposit_deducted_paise = ?, updated_at = ? WHERE id = ?').run(
          status,
          deduct,
          now,
          booking.id
        );
        if (deduct > 0) {
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'deposit_deducted',
            direction: 'debit',
            amountPaise: deduct,
            description: `Deposit deduction: ${input.reason || 'Trip charges'}`,
            referenceId: booking.id,
          });
        }
        if (release > 0) {
          const rfndId = `rfnd-dep-${crypto.randomUUID().slice(0, 6)}`;
          db.prepare(
            `INSERT INTO refunds (id, booking_id, booking_reference, dealer_id, customer_id, amount_paise, reason, type, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'deposit_release', 'pending', ?)`
          ).run(rfndId, booking.id, booking.reference, booking.dealerId, booking.customerId, release, 'Security deposit release', now);
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'deposit_released',
            direction: 'debit',
            amountPaise: release,
            description: 'Security deposit released back to customer',
            referenceId: rfndId,
          });
        }
        addBookingEvent({
          bookingId: booking.id,
          eventType: 'DEPOSIT_SETTLED',
          summary: `Deposit settled: ₹${release / 100} released, ₹${deduct / 100} deducted (${input.reason || 'clean return'}).`,
          actorId: input.actor.id,
          actorName: input.actor.name,
          actorRole: input.actor.role,
        });
        return this.getBookingById(booking.id)!;
      });
    },

    // ---- Finance, Invoices, Ledger, Disputes, Refunds & Settlements ----
    mapTx(row: Record<string, unknown>): PaymentTransaction {
      return {
        id: String(row.id),
        bookingId: String(row.booking_id),
        bookingReference: String(row.booking_reference),
        dealerId: String(row.dealer_id),
        customerId: String(row.customer_id),
        provider: String(row.provider),
        providerOrderId: String(row.provider_order_id),
        providerPaymentId: row.provider_payment_id ? String(row.provider_payment_id) : null,
        method: row.method as IndianPaymentMethod,
        amountPaise: Number(row.amount_paise),
        currency: 'INR',
        status: row.status as PaymentTransaction['status'],
        mode: row.mode as 'sandbox' | 'live',
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
    },
    listTransactions(dealerId?: string): PaymentTransaction[] {
      const sql = dealerId
        ? 'SELECT * FROM payment_transactions WHERE dealer_id = ? ORDER BY created_at DESC'
        : 'SELECT * FROM payment_transactions ORDER BY created_at DESC';
      return (dealerId ? db.prepare(sql).all(dealerId) : db.prepare(sql).all()).map((r) => this.mapTx(r));
    },
    listInvoices(filters?: { bookingId?: string; customerId?: string; dealerId?: string }): InvoiceRecord[] {
      let sql = 'SELECT * FROM invoices WHERE 1=1';
      const params: Array<string | number | bigint | Uint8Array | null> = [];
      if (filters?.bookingId) { sql += ' AND booking_id = ?'; params.push(filters.bookingId); }
      if (filters?.customerId) { sql += ' AND customer_id = ?'; params.push(filters.customerId); }
      if (filters?.dealerId) { sql += ' AND dealer_id = ?'; params.push(filters.dealerId); }
      sql += ' ORDER BY issued_at DESC';
      return db.prepare(sql).all(...params).map((r) => ({
        id: String(r.id),
        invoiceNumber: String(r.invoice_number),
        type: r.type as 'invoice' | 'credit_note',
        bookingId: String(r.booking_id),
        bookingReference: String(r.booking_reference),
        dealerId: String(r.dealer_id),
        customerId: String(r.customer_id),
        taxableAmountPaise: Number(r.taxable_amount_paise),
        cgstPaise: Number(r.cgst_paise),
        sgstPaise: Number(r.sgst_paise),
        igstPaise: Number(r.igst_paise),
        cessPaise: Number(r.cess_paise),
        totalTaxPaise: Number(r.total_tax_paise),
        securityDepositPaise: Number(r.security_deposit_paise),
        totalAmountPaise: Number(r.total_amount_paise),
        serviceClassification: String(r.service_classification),
        supplyType: r.supply_type as 'intra_state' | 'inter_state',
        notes: String(r.notes || ''),
        issuedAt: String(r.issued_at),
      }));
    },
    listLedgerEntries(dealerId?: string): LedgerEntry[] {
      const sql = dealerId
        ? 'SELECT * FROM ledger_entries WHERE dealer_id = ? ORDER BY created_at DESC LIMIT 200'
        : 'SELECT * FROM ledger_entries ORDER BY created_at DESC LIMIT 300';
      return (dealerId ? db.prepare(sql).all(dealerId) : db.prepare(sql).all()).map((r) => ({
        id: String(r.id),
        bookingId: r.booking_id ? String(r.booking_id) : null,
        bookingReference: r.booking_reference ? String(r.booking_reference) : null,
        dealerId: r.dealer_id ? String(r.dealer_id) : null,
        customerId: r.customer_id ? String(r.customer_id) : null,
        entryType: r.entry_type as LedgerEntry['entryType'],
        direction: r.direction as 'debit' | 'credit',
        amountPaise: Number(r.amount_paise),
        currency: 'INR',
        description: String(r.description),
        referenceId: String(r.reference_id),
        createdAt: String(r.created_at),
      }));
    },
    listRefunds(dealerId?: string): RefundRecord[] {
      const sql = dealerId
        ? 'SELECT * FROM refunds WHERE dealer_id = ? ORDER BY created_at DESC'
        : 'SELECT * FROM refunds ORDER BY created_at DESC';
      return (dealerId ? db.prepare(sql).all(dealerId) : db.prepare(sql).all()).map((r) => ({
        id: String(r.id),
        bookingId: String(r.booking_id),
        bookingReference: String(r.booking_reference),
        dealerId: String(r.dealer_id),
        customerId: String(r.customer_id),
        amountPaise: Number(r.amount_paise),
        reason: String(r.reason),
        type: (r.type as RefundRecord['type']) || 'partial',
        status: r.status as RefundRecord['status'],
        createdAt: String(r.created_at),
      }));
    },
    processRefundStatus(id: string, status: RefundRecord['status'], actor: { id: string; name: string; role: UserRole }): RefundRecord | null {
      const row = db.prepare('SELECT * FROM refunds WHERE id = ?').get(id);
      if (!row) return null;
      db.prepare('UPDATE refunds SET status = ? WHERE id = ?').run(status, id);
      addAudit({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: `REFUND_${status.toUpperCase()}`,
        entityType: 'payment',
        entityId: id,
        summary: `Updated refund ${id} to ${status}.`,
      });
      return this.listRefunds().find((r) => r.id === id) || null;
    },
    createDispute(input: { bookingId: string; reason: string; amountPaise: number; actor: { id: string; name: string; role: UserRole } }): DisputeRecord | null {
      const booking = this.getBookingById(input.bookingId);
      if (!booking) return null;
      const id = `dsp-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `INSERT INTO disputes (id, booking_id, booking_reference, dealer_id, customer_id, reason, amount_paise, status, resolution_notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`
        ).run(id, booking.id, booking.reference, booking.dealerId, booking.customerId, input.reason.trim(), Math.max(0, Math.round(input.amountPaise)), now, now);
        db.prepare("UPDATE bookings SET payment_status = 'disputed', updated_at = ? WHERE id = ?").run(now, booking.id);
        addLedgerEntry({
          bookingId: booking.id,
          bookingReference: booking.reference,
          dealerId: booking.dealerId,
          customerId: booking.customerId,
          entryType: 'dispute_hold',
          direction: 'debit',
          amountPaise: Math.max(0, Math.round(input.amountPaise)),
          description: `Dispute hold: ${input.reason}`,
          referenceId: id,
        });
        addAudit({
          actorId: input.actor.id,
          actorName: input.actor.name,
          actorRole: input.actor.role,
          action: 'DISPUTE_OPENED',
          entityType: 'dispute',
          entityId: id,
          summary: `Opened dispute on ${booking.reference} (₹${input.amountPaise / 100}).`,
        });
      });
      return this.listDisputes().find((d) => d.id === id) || null;
    },
    listDisputes(dealerId?: string): DisputeRecord[] {
      const sql = dealerId
        ? 'SELECT * FROM disputes WHERE dealer_id = ? ORDER BY created_at DESC'
        : 'SELECT * FROM disputes ORDER BY created_at DESC';
      return (dealerId ? db.prepare(sql).all(dealerId) : db.prepare(sql).all()).map((r) => ({
        id: String(r.id),
        bookingId: String(r.booking_id),
        bookingReference: String(r.booking_reference),
        dealerId: String(r.dealer_id),
        customerId: String(r.customer_id),
        reason: String(r.reason),
        amountPaise: Number(r.amount_paise),
        status: r.status as DisputeRecord['status'],
        resolutionNotes: String(r.resolution_notes || ''),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
    },
    resolveDispute(id: string, status: DisputeRecord['status'], notes: string, actor: { id: string; name: string; role: UserRole }): DisputeRecord | null {
      const existing = this.listDisputes().find((d) => d.id === id);
      if (!existing) return null;
      db.prepare('UPDATE disputes SET status = ?, resolution_notes = ?, updated_at = ? WHERE id = ?').run(status, notes.trim(), new Date().toISOString(), id);
      addAudit({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: `DISPUTE_${status.toUpperCase()}`,
        entityType: 'dispute',
        entityId: id,
        summary: `Dispute ${id} marked ${status}.`,
      });
      return this.listDisputes().find((d) => d.id === id) || null;
    },
    listSettlements(dealerId?: string): SettlementRecord[] {
      const sql = dealerId
        ? 'SELECT s.*, d.name AS dealer_name FROM settlements s JOIN dealers d ON d.id = s.dealer_id WHERE s.dealer_id = ? ORDER BY s.created_at DESC'
        : 'SELECT s.*, d.name AS dealer_name FROM settlements s JOIN dealers d ON d.id = s.dealer_id ORDER BY s.created_at DESC';
      return (dealerId ? db.prepare(sql).all(dealerId) : db.prepare(sql).all()).map((r) => ({
        id: String(r.id),
        dealerId: String(r.dealer_id),
        dealerName: String(r.dealer_name || ''),
        periodLabel: String(r.period_label),
        grossRentalPaise: Number(r.gross_rental_paise),
        commissionPaise: Number(r.commission_paise),
        refundDeductionsPaise: Number(r.refund_deductions_paise),
        netPayablePaise: Number(r.net_payable_paise),
        status: r.status as SettlementRecord['status'],
        referenceUtr: String(r.reference_utr || ''),
        notes: String(r.notes || ''),
        createdAt: String(r.created_at),
        paidAt: r.paid_at ? String(r.paid_at) : null,
      }));
    },
    createSettlement(input: { dealerId: string; periodLabel: string; notes?: string }, actor: { id: string; name: string; role: UserRole }): SettlementRecord | { error: string } {
      const dealer = this.getDealerById(input.dealerId);
      if (!dealer) return { error: 'Dealer not found.' };
      const bookings = this.listBookingsForDealer(input.dealerId).filter((b) => b.paymentStatus === 'paid' && b.status !== 'cancelled');
      const grossRentalPaise = bookings.reduce((s, b) => s + b.priceSnapshot.taxableRentalPaise, 0);
      const commissionPaise = bookings.reduce((s, b) => s + b.commissionSnapshot.commissionPaise, 0);
      const refundDeductionsPaise = this.listRefunds(input.dealerId)
        .filter((r) => r.type !== 'deposit_release')
        .reduce((s, r) => s + r.amountPaise, 0);
      const netPayablePaise = Math.max(0, grossRentalPaise - commissionPaise - refundDeductionsPaise);
      const id = `stl-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO settlements (id, dealer_id, period_label, gross_rental_paise, commission_paise, refund_deductions_paise, net_payable_paise, status, reference_utr, notes, created_at, paid_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?, NULL)`
      ).run(id, input.dealerId, input.periodLabel, grossRentalPaise, commissionPaise, refundDeductionsPaise, netPayablePaise, input.notes || '', now);
      addAudit({
        actorId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: 'SETTLEMENT_CREATED',
        entityType: 'settlement',
        entityId: id,
        summary: `Created settlement for ${dealer.name} (net ₹${netPayablePaise / 100}).`,
      });
      return this.listSettlements().find((s) => s.id === id)!;
    },
    markSettlementPaid(id: string, referenceUtr: string, actor: { id: string; name: string; role: UserRole }): SettlementRecord | null {
      const existing = this.listSettlements().find((s) => s.id === id);
      if (!existing) return null;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare("UPDATE settlements SET status = 'paid', reference_utr = ?, paid_at = ? WHERE id = ?").run(
          referenceUtr.trim() || `UTR-${Date.now()}`,
          now,
          id
        );
        addLedgerEntry({
          bookingId: null,
          bookingReference: null,
          dealerId: existing.dealerId,
          customerId: null,
          entryType: 'dealer_payout',
          direction: 'debit',
          amountPaise: existing.netPayablePaise,
          description: `Dealer payout settled (${existing.periodLabel})`,
          referenceId: referenceUtr.trim() || id,
        });
        addAudit({
          actorId: actor.id,
          actorName: actor.name,
          actorRole: actor.role,
          action: 'SETTLEMENT_PAID',
          entityType: 'settlement',
          entityId: id,
          summary: `Marked settlement ${id} paid (UTR: ${referenceUtr || 'manual'}).`,
        });
      });
      return this.listSettlements().find((s) => s.id === id)!;
    },

    // ---- Notifications & Support Tickets ----
    listNotifications(userId: string): NotificationRecord[] {
      return db
        .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 60')
        .all(userId)
        .map((r) => ({
          id: String(r.id),
          userId: String(r.user_id),
          channel: r.channel as NotificationRecord['channel'],
          eventType: String(r.event_type),
          title: String(r.title),
          body: String(r.body),
          deliveryStatus: r.delivery_status as NotificationRecord['deliveryStatus'],
          read: Boolean(r.read),
          createdAt: String(r.created_at),
        }));
    },
    markNotificationRead(userId: string, notifId: string): boolean {
      const res = db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').run(notifId, userId);
      return Number(res.changes) > 0;
    },
    createSupportTicket(input: {
      user: UserProfile;
      dealerId?: string | null;
      bookingId?: string | null;
      category: SupportTicket['category'];
      priority: SupportTicket['priority'];
      subject: string;
      message: string;
    }): SupportTicket {
      const id = `tkt-${crypto.randomUUID().slice(0, 8)}`;
      const reference = `SUP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const now = new Date().toISOString();
      const booking = input.bookingId ? this.getBookingById(input.bookingId) : undefined;
      const dealerId = input.dealerId || booking?.dealerId || null;
      withTransaction(() => {
        db.prepare(
          `INSERT INTO support_tickets (id, reference, user_id, user_name, dealer_id, booking_id, booking_reference, category, priority, subject, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
        ).run(id, reference, input.user.id, input.user.name, dealerId, booking?.id || null, booking?.reference || null, input.category, input.priority, input.subject.trim(), now, now);
        db.prepare(
          `INSERT INTO support_messages (id, ticket_id, sender_id, sender_name, sender_role, message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(`msg-${crypto.randomUUID().slice(0, 8)}`, id, input.user.id, input.user.name, input.user.role, input.message.trim(), now);
        addAudit({
          actorId: input.user.id,
          actorName: input.user.name,
          actorRole: input.user.role,
          action: 'SUPPORT_TICKET_CREATED',
          entityType: 'support',
          entityId: id,
          summary: `Opened ${input.priority} ticket ${reference}: ${input.subject.trim()}`,
        });
      });
      return this.getSupportTicketById(id)!;
    },
    getSupportTicketById(id: string): SupportTicket | undefined {
      const r = db.prepare('SELECT * FROM support_tickets WHERE id = ?').get(id);
      if (!r) return undefined;
      const msgs = db.prepare('SELECT * FROM support_messages WHERE ticket_id = ? ORDER BY created_at ASC').all(id).map((m): SupportMessage => ({
        id: String(m.id),
        ticketId: String(m.ticket_id),
        senderId: String(m.sender_id),
        senderName: String(m.sender_name),
        senderRole: m.sender_role as UserRole,
        message: String(m.message),
        createdAt: String(m.created_at),
      }));
      return {
        id: String(r.id),
        reference: String(r.reference),
        userId: String(r.user_id),
        userName: String(r.user_name),
        dealerId: r.dealer_id ? String(r.dealer_id) : null,
        bookingId: r.booking_id ? String(r.booking_id) : null,
        bookingReference: r.booking_reference ? String(r.booking_reference) : null,
        category: r.category as SupportTicket['category'],
        priority: r.priority as SupportTicket['priority'],
        subject: String(r.subject),
        status: r.status as SupportTicket['status'],
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        messages: msgs,
      };
    },
    listSupportTickets(filters?: { userId?: string; dealerId?: string }): SupportTicket[] {
      let sql = 'SELECT id FROM support_tickets WHERE 1=1';
      const params: Array<string | number | bigint | Uint8Array | null> = [];
      if (filters?.userId) { sql += ' AND user_id = ?'; params.push(filters.userId); }
      if (filters?.dealerId) { sql += ' AND dealer_id = ?'; params.push(filters.dealerId); }
      sql += ' ORDER BY updated_at DESC';
      return db.prepare(sql).all(...params).map((r) => this.getSupportTicketById(String(r.id))!);
    },
    replySupportTicket(ticketId: string, message: string, actor: { id: string; name: string; role: UserRole }, nextStatus?: SupportTicket['status']): SupportTicket | null {
      const existing = this.getSupportTicketById(ticketId);
      if (!existing) return null;
      const now = new Date().toISOString();
      withTransaction(() => {
        db.prepare(
          `INSERT INTO support_messages (id, ticket_id, sender_id, sender_name, sender_role, message, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(`msg-${crypto.randomUUID().slice(0, 8)}`, ticketId, actor.id, actor.name, actor.role, message.trim(), now);
        db.prepare('UPDATE support_tickets SET status = COALESCE(?, status), updated_at = ? WHERE id = ?').run(nextStatus || null, now, ticketId);
      });
      return this.getSupportTicketById(ticketId)!;
    },

    // ---- Tax Rules, State Policies, Settings, Analytics & Audit ----
    listTaxRules(): TaxRule[] {
      return db.prepare('SELECT * FROM tax_rules ORDER BY id ASC').all().map(mapTaxRule);
    },
    upsertTaxRule(input: Omit<TaxRule, 'id'> & { id?: string }, actor: { id: string; name: string; role: UserRole }): TaxRule {
      const id = input.id || `tax-${crypto.randomUUID().slice(0, 6)}`;
      db.prepare(
        `INSERT INTO tax_rules (id, name, service_classification, state_code, vehicle_category, cgst_bps, sgst_bps, igst_bps, cess_bps, effective_from, active, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, service_classification=excluded.service_classification, state_code=excluded.state_code, vehicle_category=excluded.vehicle_category, cgst_bps=excluded.cgst_bps, sgst_bps=excluded.sgst_bps, igst_bps=excluded.igst_bps, cess_bps=excluded.cess_bps, effective_from=excluded.effective_from, active=excluded.active, notes=excluded.notes`
      ).run(id, input.name, input.serviceClassification, input.stateCode, input.vehicleCategory, input.cgstBps, input.sgstBps, input.igstBps, input.cessBps, input.effectiveFrom, input.active ? 1 : 0, input.notes);
      addAudit({ actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: 'TAX_RULE_UPSERTED', entityType: 'tax_rule', entityId: id, summary: `Saved GST rule "${input.name}".` });
      return this.listTaxRules().find((r) => r.id === id)!;
    },
    listStatePolicies(): StatePolicy[] {
      return db.prepare('SELECT * FROM state_policies ORDER BY state_name ASC').all().map((r) => ({
        stateCode: String(r.state_code),
        stateName: String(r.state_name),
        minDriverAge: Number(r.min_driver_age),
        mandatoryVehicleDocs: safeJsonParse<VehicleDocType[]>(r.mandatory_vehicle_docs_json, ['rc', 'insurance', 'puc', 'fitness', 'permit']),
        permitNotes: String(r.permit_notes),
        taxGuidance: String(r.tax_guidance),
        legalReviewStatus: r.legal_review_status as StatePolicy['legalReviewStatus'],
        aadhaarMandatory: Boolean(r.aadhaar_mandatory),
        retentionDays: Number(r.retention_days),
        updatedAt: String(r.updated_at),
      }));
    },
    updateStatePolicy(stateCode: string, patch: Partial<StatePolicy>, actor: { id: string; name: string; role: UserRole }): StatePolicy | null {
      const existing = this.listStatePolicies().find((p) => p.stateCode === stateCode.toUpperCase());
      if (!existing) return null;
      const updated = { ...existing, ...patch, updatedAt: new Date().toISOString() };
      db.prepare(
        `UPDATE state_policies SET min_driver_age = ?, permit_notes = ?, tax_guidance = ?, legal_review_status = ?, aadhaar_mandatory = ?, retention_days = ?, updated_at = ? WHERE state_code = ?`
      ).run(
        updated.minDriverAge,
        updated.permitNotes,
        updated.taxGuidance,
        updated.legalReviewStatus,
        updated.aadhaarMandatory ? 1 : 0,
        updated.retentionDays,
        updated.updatedAt,
        existing.stateCode
      );
      addAudit({ actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: 'STATE_POLICY_UPDATED', entityType: 'policy', entityId: existing.stateCode, summary: `Updated state compliance policy for ${existing.stateName}.` });
      return updated;
    },
    updateSettings(patch: Partial<PlatformSettings>, actor: { id: string; name: string; role: UserRole }): PlatformSettings {
      const updated: PlatformSettings = { ...getSettings(), ...patch, updatedAt: new Date().toISOString() };
      db.prepare('UPDATE settings SET data_json = ? WHERE id = 1').run(JSON.stringify(updated));
      addAudit({ actorId: actor.id, actorName: actor.name, actorRole: actor.role, action: 'SETTINGS_UPDATED', entityType: 'settings', entityId: 'platform', summary: 'Updated platform commission/booking policies.' });
      return updated;
    },
    listAuditLogs(): AuditLogEntry[] {
      return db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all().map((r) => ({
        id: String(r.id),
        actorId: String(r.actor_id),
        actorName: String(r.actor_name),
        actorRole: r.actor_role as UserRole,
        action: String(r.action),
        entityType: r.entity_type as AuditLogEntry['entityType'],
        entityId: String(r.entity_id),
        summary: String(r.summary),
        createdAt: String(r.created_at),
      }));
    },
    getSuperAdminOverview(): SuperAdminOverview {
      const cities = this.listCities({ includeInactive: true });
      const dealers = this.listDealers();
      const allBookings = this.listAllBookings();
      const paidBookings = allBookings.filter((b) => b.paymentStatus === 'paid' && b.status !== 'cancelled');
      const totalVehicles = Number((db.prepare("SELECT COUNT(*) AS cnt FROM vehicles WHERE status != 'retired'").get() as { cnt: number }).cnt);
      const compSusp = Number((db.prepare("SELECT COUNT(*) AS cnt FROM vehicles WHERE status != 'retired' AND compliance_suspended = 1").get() as { cnt: number }).cnt);
      const totalCustomers = Number((db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'CUSTOMER'").get() as { cnt: number }).cnt);
      const pendingKycCount = Number((db.prepare("SELECT COUNT(*) AS cnt FROM customer_documents WHERE status = 'pending'").get() as { cnt: number }).cnt);
      const openTicketsCount = Number((db.prepare("SELECT COUNT(*) AS cnt FROM support_tickets WHERE status != 'resolved'").get() as { cnt: number }).cnt);
      const openDisputesCount = Number((db.prepare("SELECT COUNT(*) AS cnt FROM disputes WHERE status IN ('open', 'under_review')").get() as { cnt: number }).cnt);
      const settlements = this.listSettlements();

      const cityAnalytics: CityAnalyticsRow[] = cities
        .filter((c) => c.serviceAvailability === 'available' || (c.activeBookingsCount || 0) > 0)
        .map((c) => {
          const cb = allBookings.filter((b) => b.cityId === c.id && b.status !== 'cancelled');
          const activeDays = cb.reduce((s, b) => s + b.days, 0);
          const capacityDays = Math.max(1, (c.vehicleCount || 0) * 30);
          return {
            cityId: c.id,
            cityName: c.name,
            state: c.state,
            activeDealerName: c.activeDealerName || null,
            vehiclesCount: c.vehicleCount || 0,
            bookingsCount: cb.length,
            revenuePaise: cb.reduce((s, b) => s + b.priceSnapshot.taxableRentalPaise, 0),
            commissionPaise: cb.reduce((s, b) => s + b.commissionSnapshot.commissionPaise, 0),
            utilizationPercent: Math.min(100, Math.round((activeDays / capacityDays) * 100)),
          };
        })
        .sort((a, b) => b.revenuePaise - a.revenuePaise || b.vehiclesCount - a.vehiclesCount);

      return {
        totalCities: cities.length,
        activeCities: cities.filter((c) => c.serviceAvailability === 'available').length,
        citiesWithoutDealers: cities.filter((c) => c.serviceAvailability === 'coming_soon').length,
        totalDealers: dealers.length,
        approvedDealers: dealers.filter((d) => d.status === 'approved').length,
        pendingDealers: dealers.filter((d) => d.status === 'pending').length,
        suspendedDealers: dealers.filter((d) => d.status === 'suspended').length,
        totalVehicles,
        complianceSuspendedVehicles: compSusp,
        totalBookings: allBookings.length,
        totalCustomers,
        pendingKycCount,
        openTicketsCount,
        openDisputesCount,
        grossBookingValuePaise: paidBookings.reduce((s, b) => s + b.priceSnapshot.taxableRentalPaise, 0),
        totalTaxCollectedPaise: paidBookings.reduce((s, b) => s + b.taxSnapshot.totalTaxPaise, 0),
        refundableDepositsHeldPaise: paidBookings.filter((b) => b.depositStatus === 'held').reduce((s, b) => s + b.priceSnapshot.securityDepositPaise, 0),
        platformCommissionPaise: paidBookings.reduce((s, b) => s + b.commissionSnapshot.commissionPaise, 0),
        pendingSettlementsPaise: settlements.filter((x) => x.status !== 'paid').reduce((s, x) => s + x.netPayablePaise, 0),
        cityAnalytics,
      };
    },
    getDealerOverview(dealerId: string): DealerOverviewMetrics | null {
      const dealer = this.getDealerById(dealerId);
      if (!dealer) return null;
      const assignedIds = getAssignedCityIdsForDealer(dealerId);
      const vehicles = this.listVehiclesForDealer(dealerId);
      const bookings = this.listBookingsForDealer(dealerId);
      const validBookings = bookings.filter((b) => b.status !== 'cancelled');
      const refunds = this.listRefunds(dealerId);
      const settlements = this.listSettlements(dealerId);
      return {
        dealerId: dealer.id,
        dealerName: dealer.name,
        dealerStatus: dealer.status,
        verified: dealer.verified,
        assignedCitiesCount: assignedIds.length,
        totalVehicles: vehicles.length,
        availableVehicles: vehicles.filter((v) => v.status === 'available' && !v.complianceSuspended).length,
        rentedVehicles: vehicles.filter((v) => v.status === 'rented').length,
        maintenanceVehicles: vehicles.filter((v) => v.status === 'maintenance').length,
        complianceSuspendedVehicles: vehicles.filter((v) => v.complianceSuspended).length,
        expiringDocsCount: vehicles.reduce((s, v) => s + (v.expiringDocsCount || 0), 0),
        totalBookings: bookings.length,
        activeBookings: bookings.filter((b) => b.status === 'confirmed' || b.status === 'active').length,
        grossRentalPaise: validBookings.reduce((s, b) => s + b.priceSnapshot.taxableRentalPaise, 0),
        commissionPaise: validBookings.reduce((s, b) => s + b.commissionSnapshot.commissionPaise, 0),
        netEarningsPaise: validBookings.reduce((s, b) => s + b.commissionSnapshot.dealerNetRentalPaise, 0),
        depositsHeldPaise: validBookings.filter((b) => b.depositStatus === 'held').reduce((s, b) => s + b.priceSnapshot.securityDepositPaise, 0),
        refundsTotalPaise: refunds.reduce((s, r) => s + r.amountPaise, 0),
        pendingSettlementPaise: settlements.filter((s) => s.status !== 'paid').reduce((s, s2) => s + s2.netPayablePaise, 0),
        cityBreakdown: assignedIds.map((cityId) => {
          const city = this.getCityById(cityId);
          const cv = vehicles.filter((v) => v.cityId === cityId);
          const cb = validBookings.filter((b) => b.cityId === cityId);
          return {
            cityId,
            cityName: city?.name || cityId,
            state: city?.state || '',
            vehicleCount: cv.length,
            availableCount: cv.filter((v) => v.status === 'available' && !v.complianceSuspended).length,
            bookingCount: cb.length,
            netEarningsPaise: cb.reduce((s, b) => s + b.commissionSnapshot.dealerNetRentalPaise, 0),
          };
        }),
      };
    },
    submitManualUpiPayment(input: {
      bookingId: string;
      customerId: string;
      upiUtr: string;
      proofMediaId?: string | null;
      notes?: string;
    }): { submission: ManualUpiSubmission; booking: Booking } | { error: string; status: number } {
      return withTransaction(() => {
        const booking = this.getBookingById(input.bookingId);
        if (!booking) return { error: 'Booking not found.', status: 404 };
        if (booking.customerId !== input.customerId) {
          return { error: 'Only the booking owner can submit UPI payment proof.', status: 403 };
        }
        if (booking.status === 'cancelled' || booking.status === 'completed' || booking.status === 'no_show') {
          return { error: 'This booking is closed and cannot accept payment.', status: 409 };
        }
        if (booking.paymentStatus === 'paid') {
          return { error: 'This booking is already paid and verified.', status: 409 };
        }
        const cleanUtr = input.upiUtr.trim().toUpperCase();
        if (!/^[A-Z0-9_-]{6,40}$/.test(cleanUtr)) {
          return { error: 'Please enter a valid UPI UTR / transaction reference (6-40 alphanumeric characters).', status: 400 };
        }
        const dupUtr = db
          .prepare("SELECT id, booking_id FROM manual_upi_submissions WHERE upi_utr = ? AND status IN ('submitted', 'verified') LIMIT 1")
          .get(cleanUtr) as { id?: string; booking_id?: string } | undefined;
        if (dupUtr) {
          return { error: 'This UPI UTR reference has already been submitted or verified.', status: 409 };
        }

        const now = new Date().toISOString();
        const subId = `upi-sub-${crypto.randomUUID().slice(0, 8)}`;
        const payRef = booking.paymentOrderId || `DHUPI-${booking.reference}`;
        db.prepare(
          `INSERT INTO manual_upi_submissions (
            id, booking_id, booking_reference, dealer_id, customer_id, payment_reference,
            upi_utr, amount_paise, proof_media_id, status, notes, submitted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?)`
        ).run(
          subId,
          booking.id,
          booking.reference,
          booking.dealerId,
          booking.customerId,
          payRef,
          cleanUtr,
          booking.priceSnapshot.totalPayablePaise,
          input.proofMediaId || null,
          (input.notes || '').trim().slice(0, 240),
          now
        );

        db.prepare("UPDATE bookings SET payment_status = 'submitted', updated_at = ? WHERE id = ?").run(now, booking.id);
        addBookingEvent({
          bookingId: booking.id,
          eventType: 'UPI_PAYMENT_SUBMITTED',
          summary: `Customer submitted UPI UTR ${cleanUtr} for manual verification.`,
          actorId: booking.customerId,
          actorName: booking.customerName,
          actorRole: 'CUSTOMER',
        });
        addAudit({
          actorId: booking.customerId,
          actorName: booking.customerName,
          actorRole: 'CUSTOMER',
          action: 'UPI_PAYMENT_SUBMITTED',
          entityType: 'payment',
          entityId: subId,
          summary: `Submitted UPI UTR ${cleanUtr} for ${booking.reference}.`,
        });

        const dealerUsers = this.listUsersByDealer(booking.dealerId);
        for (const du of dealerUsers) {
          queueNotification({
            userId: du.id,
            eventType: 'UPI_VERIFICATION_PENDING',
            title: `UPI payment submitted: ${booking.reference}`,
            body: `${booking.customerName} submitted UTR ${cleanUtr}. Awaiting verification.`,
            channels: ['in_app', 'push'],
          });
        }

        const subRow = db.prepare('SELECT * FROM manual_upi_submissions WHERE id = ?').get(subId)!;
        return {
          submission: {
            id: String(subRow.id),
            bookingId: String(subRow.booking_id),
            bookingReference: String(subRow.booking_reference),
            dealerId: String(subRow.dealer_id),
            customerId: String(subRow.customer_id),
            paymentReference: String(subRow.payment_reference),
            upiUtr: String(subRow.upi_utr),
            amountPaise: Number(subRow.amount_paise),
            proofMediaId: subRow.proof_media_id ? String(subRow.proof_media_id) : null,
            status: subRow.status as ManualUpiSubmission['status'],
            notes: String(subRow.notes || ''),
            submittedAt: String(subRow.submitted_at),
            reviewedById: subRow.reviewed_by_id ? String(subRow.reviewed_by_id) : null,
            reviewedByName: subRow.reviewed_by_name ? String(subRow.reviewed_by_name) : null,
            reviewedAt: subRow.reviewed_at ? String(subRow.reviewed_at) : null,
            rejectionReason: String(subRow.rejection_reason || ''),
          },
          booking: this.getBookingById(booking.id)!,
        };
      });
    },
    listManualUpiSubmissions(filter?: { dealerId?: string; customerId?: string; bookingId?: string }): ManualUpiSubmission[] {
      let sql = 'SELECT * FROM manual_upi_submissions WHERE 1=1';
      const params: string[] = [];
      if (filter?.dealerId) {
        sql += ' AND dealer_id = ?';
        params.push(filter.dealerId);
      }
      if (filter?.customerId) {
        sql += ' AND customer_id = ?';
        params.push(filter.customerId);
      }
      if (filter?.bookingId) {
        sql += ' AND booking_id = ?';
        params.push(filter.bookingId);
      }
      sql += ' ORDER BY submitted_at DESC';
      return db.prepare(sql).all(...params).map((r) => ({
        id: String(r.id),
        bookingId: String(r.booking_id),
        bookingReference: String(r.booking_reference),
        dealerId: String(r.dealer_id),
        customerId: String(r.customer_id),
        paymentReference: String(r.payment_reference),
        upiUtr: String(r.upi_utr),
        amountPaise: Number(r.amount_paise),
        proofMediaId: r.proof_media_id ? String(r.proof_media_id) : null,
        status: r.status as ManualUpiSubmission['status'],
        notes: String(r.notes || ''),
        submittedAt: String(r.submitted_at),
        reviewedById: r.reviewed_by_id ? String(r.reviewed_by_id) : null,
        reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
        rejectionReason: String(r.rejection_reason || ''),
      }));
    },
    reviewManualUpiPayment(input: {
      submissionId: string;
      decision: 'verify' | 'reject';
      reason?: string;
      actor: { id: string; name: string; role: UserRole };
    }): { submission: ManualUpiSubmission; booking: Booking; invoice?: InvoiceRecord } | { error: string; status: number } {
      return withTransaction(() => {
        const sub = db.prepare('SELECT * FROM manual_upi_submissions WHERE id = ?').get(input.submissionId);
        if (!sub) return { error: 'UPI payment submission not found.', status: 404 };
        if (String(sub.status) !== 'submitted') {
          return { error: `Payment submission already ${String(sub.status)}. Duplicate review is blocked.`, status: 409 };
        }
        const booking = this.getBookingById(String(sub.booking_id));
        if (!booking) return { error: 'Associated booking not found.', status: 404 };

        const now = new Date().toISOString();
        let invoice: InvoiceRecord | undefined;

        if (input.decision === 'verify') {
          if (booking.paymentStatus === 'paid') {
            return { error: 'Booking payment is already verified.', status: 409 };
          }
          const utr = String(sub.upi_utr);
          const eventKey = `upi_verify_${String(sub.id)}`;
          const insEvt = db
            .prepare('INSERT OR IGNORE INTO processed_webhook_events (event_id, event_type, processed_at) VALUES (?, ?, ?)')
            .run(eventKey, 'manual_upi.verified', now);
          if (Number(insEvt.changes) === 0) {
            return { error: 'Payment confirmation already processed.', status: 409 };
          }

          db.prepare(
            "UPDATE manual_upi_submissions SET status = 'verified', reviewed_by_id = ?, reviewed_by_name = ?, reviewed_at = ? WHERE id = ?"
          ).run(input.actor.id, input.actor.name, now, String(sub.id));

          db.prepare(
            "UPDATE payment_transactions SET provider_payment_id = ?, status = 'captured', updated_at = ? WHERE booking_id = ?"
          ).run(utr, now, booking.id);

          db.prepare(
            "UPDATE bookings SET payment_id = ?, payment_status = 'paid', status = CASE WHEN status = 'pending_payment' THEN 'confirmed' ELSE status END, updated_at = ? WHERE id = ?"
          ).run(utr, now, booking.id);

          db.prepare('DELETE FROM booking_holds WHERE idempotency_key = ?').run(booking.idempotencyKey);

          const updatedBooking = this.getBookingById(booking.id)!;
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'rental_charge',
            direction: 'credit',
            amountPaise: booking.priceSnapshot.taxableRentalPaise,
            description: `Manual UPI rental charge verified (${booking.reference})`,
            referenceId: utr,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'tax_collected',
            direction: 'credit',
            amountPaise: booking.taxSnapshot.totalTaxPaise,
            description: `GST collected (${booking.taxSnapshot.supplyType})`,
            referenceId: utr,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: booking.customerId,
            entryType: 'deposit_collected',
            direction: 'credit',
            amountPaise: booking.priceSnapshot.securityDepositPaise,
            description: 'Refundable security deposit held (Manual UPI)',
            referenceId: utr,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: null,
            entryType: 'platform_commission',
            direction: 'credit',
            amountPaise: booking.commissionSnapshot.commissionPaise,
            description: `Platform commission (${booking.commissionSnapshot.commissionRateBps / 100}%)`,
            referenceId: utr,
          });
          addLedgerEntry({
            bookingId: booking.id,
            bookingReference: booking.reference,
            dealerId: booking.dealerId,
            customerId: null,
            entryType: 'dealer_earning',
            direction: 'credit',
            amountPaise: booking.commissionSnapshot.dealerNetRentalPaise,
            description: 'Dealer net rental earning accrual',
            referenceId: utr,
          });

          invoice = issueInvoice(
            updatedBooking,
            'invoice',
            booking.priceSnapshot.taxableRentalPaise,
            booking.taxSnapshot.totalTaxPaise,
            `Issued upon manual UPI verification (UTR: ${utr})`
          );

          addBookingEvent({
            bookingId: booking.id,
            eventType: 'UPI_PAYMENT_VERIFIED',
            summary: `Manual UPI UTR ${utr} verified by ${input.actor.name}. Booking confirmed & invoice ${invoice.invoiceNumber} issued.`,
            actorId: input.actor.id,
            actorName: input.actor.name,
            actorRole: input.actor.role,
          });
          addAudit({
            actorId: input.actor.id,
            actorName: input.actor.name,
            actorRole: input.actor.role,
            action: 'UPI_PAYMENT_VERIFIED',
            entityType: 'payment',
            entityId: String(sub.id),
            summary: `Verified manual UPI UTR ${utr} for ${booking.reference}.`,
          });
          queueNotification({
            userId: booking.customerId,
            eventType: 'PAYMENT_RECEIPT',
            title: `Booking ${booking.reference} confirmed`,
            body: `Your UPI payment (UTR ${utr}) is verified. GST Invoice ${invoice.invoiceNumber} is ready.`,
            channels: ['in_app', 'email', 'push'],
          });
        } else {
          const reason = (input.reason || 'UPI reference could not be matched to bank statement.').trim().slice(0, 240);
          db.prepare(
            "UPDATE manual_upi_submissions SET status = 'rejected', rejection_reason = ?, reviewed_by_id = ?, reviewed_by_name = ?, reviewed_at = ? WHERE id = ?"
          ).run(reason, input.actor.id, input.actor.name, now, String(sub.id));

          db.prepare("UPDATE bookings SET payment_status = 'rejected', updated_at = ? WHERE id = ?").run(now, booking.id);
          addBookingEvent({
            bookingId: booking.id,
            eventType: 'UPI_PAYMENT_REJECTED',
            summary: `Manual UPI UTR ${String(sub.upi_utr)} rejected by ${input.actor.name}: ${reason}`,
            actorId: input.actor.id,
            actorName: input.actor.name,
            actorRole: input.actor.role,
          });
          addAudit({
            actorId: input.actor.id,
            actorName: input.actor.name,
            actorRole: input.actor.role,
            action: 'UPI_PAYMENT_REJECTED',
            entityType: 'payment',
            entityId: String(sub.id),
            summary: `Rejected manual UPI UTR ${String(sub.upi_utr)} for ${booking.reference}.`,
          });
          queueNotification({
            userId: booking.customerId,
            eventType: 'PAYMENT_REJECTED',
            title: `UPI verification rejected for ${booking.reference}`,
            body: `${reason} Please re-submit a valid UPI UTR in My Bookings.`,
            channels: ['in_app', 'email', 'push'],
          });
        }

        const refreshed = this.listManualUpiSubmissions({ bookingId: booking.id }).find((s) => s.id === String(sub.id))!;
        return {
          submission: refreshed,
          booking: this.getBookingById(booking.id)!,
          invoice,
        };
      });
    },
    upsertPushToken(userId: string, token: string, platform = 'web'): { id: string } {
      const clean = token.trim();
      const now = new Date().toISOString();
      const existing = db.prepare('SELECT id FROM push_tokens WHERE token = ?').get(clean) as { id?: string } | undefined;
      if (existing?.id) {
        db.prepare('UPDATE push_tokens SET user_id = ?, platform = ?, updated_at = ? WHERE id = ?').run(
          userId,
          platform,
          now,
          String(existing.id)
        );
        return { id: String(existing.id) };
      }
      const id = `ptok-${crypto.randomUUID().slice(0, 8)}`;
      db.prepare('INSERT INTO push_tokens (id, user_id, token, platform, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        id,
        userId,
        clean,
        platform,
        now,
        now
      );
      return { id };
    },
    deletePushToken(userId: string, token: string): boolean {
      const res = db.prepare('DELETE FROM push_tokens WHERE user_id = ? AND token = ?').run(userId, token.trim());
      return Number(res.changes) > 0;
    },
    listPushTokensForUser(userId: string): string[] {
      return db
        .prepare('SELECT token FROM push_tokens WHERE user_id = ?')
        .all(userId)
        .map((r) => String(r.token));
    },
    deleteUserAccount(userId: string): { deleted: boolean } | { error: string; status: number } {
      return withTransaction(() => {
        const user = this.findUserById(userId, true);
        if (!user) return { error: 'Account not found.', status: 404 };

        // 1. Block deletion if customer has confirmed or active bookings
        const activeCustomerBookings = db
          .prepare("SELECT COUNT(*) AS cnt FROM bookings WHERE customer_id = ? AND status IN ('confirmed', 'active')")
          .get(userId) as { cnt?: number };
        if (Number(activeCustomerBookings?.cnt || 0) > 0) {
          return {
            error: 'Cannot delete account while you have confirmed or active bookings. Please complete or cancel them first.',
            status: 409,
          };
        }

        // 2. Block deletion if user is the last active Super Admin
        if (user.role === 'SUPER_ADMIN') {
          const otherAdmins = db
            .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'SUPER_ADMIN' AND suspended = 0 AND id != ?")
            .get(userId) as { cnt?: number };
          if (Number(otherAdmins?.cnt || 0) === 0) {
            return {
              error: 'Cannot delete the only active Super Admin account.',
              status: 409,
            };
          }
        }

        // 3. Block deletion if Dealer Owner has active bookings or active city assignments
        if (user.role === 'DEALER_OWNER' && user.dealerId) {
          const activeDealerBookings = db
            .prepare("SELECT COUNT(*) AS cnt FROM bookings WHERE dealer_id = ? AND status IN ('confirmed', 'active')")
            .get(user.dealerId) as { cnt?: number };
          if (Number(activeDealerBookings?.cnt || 0) > 0) {
            return {
              error: 'Cannot delete Dealer Owner account while the dealership has confirmed or active bookings.',
              status: 409,
            };
          }
          const activeCities = db
            .prepare("SELECT COUNT(*) AS cnt FROM city_dealer_assignments WHERE dealer_id = ? AND status = 'active'")
            .get(user.dealerId) as { cnt?: number };
          if (Number(activeCities?.cnt || 0) > 0) {
            return {
              error: 'Unassign active city hubs before deleting a Dealer Owner account.',
              status: 409,
            };
          }
        }

        // 4. Revoke sessions, tokens, and push registrations
        const now = new Date().toISOString();
        db.prepare('UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?').run(now, userId);
        db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM otp_verifications WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM push_tokens WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM booking_holds WHERE user_id = ?').run(userId);

        // 5. Remove uploaded KYC files and records
        const docs = db.prepare('SELECT storage_key FROM customer_documents WHERE user_id = ?').all(userId) as Array<{
          storage_key: string;
        }>;
        for (const d of docs) {
          if (d.storage_key) deleteSecureUpload(uploadsDir, String(d.storage_key));
        }
        db.prepare('DELETE FROM customer_documents WHERE user_id = ?').run(userId);

        // 6. Anonymize user PII & disable account (preserves FK integrity for historical GST invoices/ledger)
        const anonymizedEmail = `deleted_${crypto.randomUUID()}@deleted.local`;
        db.prepare(
          `UPDATE users
           SET name = 'Deleted User',
               email = ?,
               password_hash = '',
               suspended = 1,
               phone = '',
               phone_verified = 0,
               address = '',
               pincode = '',
               dl_number_enc = '',
               dl_expiry = '',
               kyc_status = 'not_submitted',
               kyc_notes = ''
           WHERE id = ?`
        ).run(anonymizedEmail, userId);

        addAudit({
          actorId: userId,
          actorName: user.name,
          actorRole: user.role,
          action: 'ACCOUNT_DELETED',
          entityType: 'user',
          entityId: userId,
          summary: `Account (${user.role}) deleted and PII anonymized by user request.`,
        });

        return { deleted: true };
      });
    },
    getSuperAdminContactEmail(): string | null {
      const row = db
        .prepare("SELECT email FROM users WHERE role = 'SUPER_ADMIN' AND suspended = 0 ORDER BY created_at ASC LIMIT 1")
        .get() as { email?: string } | undefined;
      return row?.email ? String(row.email) : null;
    },
    saveContactMessage(input: {
      name: string;
      email: string;
      subject: string;
      message: string;
      emailStatus: string;
    }): { id: string } {
      const id = `cnt-${crypto.randomUUID().slice(0, 8)}`;
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO contact_messages (id, name, email, subject, message, email_status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, input.name.trim(), input.email.trim().toLowerCase(), input.subject.trim(), input.message.trim(), input.emailStatus, now);

      const admins = db
        .prepare("SELECT id FROM users WHERE role = 'SUPER_ADMIN' AND suspended = 0")
        .all() as Array<{ id: string }>;
      for (const admin of admins) {
        queueNotification({
          userId: String(admin.id),
          eventType: 'CONTACT_INQUIRY',
          title: `Contact inquiry: ${input.subject.trim().slice(0, 60)}`,
          body: `From ${input.name.trim()} (${input.email.trim()}): ${input.message.trim().slice(0, 180)}`,
          channels: ['in_app'],
        });
      }
      return { id };
    },
    updateContactMessageStatus(id: string, emailStatus: string): void {
      db.prepare('UPDATE contact_messages SET email_status = ? WHERE id = ?').run(emailStatus, id);
    },
    addAudit,
  };
}

export type DriveHubStore = ReturnType<typeof createDriveHubStore>;

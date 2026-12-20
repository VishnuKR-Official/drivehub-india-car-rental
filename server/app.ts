import crypto from 'crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  REFRESH_TOKEN_TTL_MS,
  hashPassword,
  isDealerEnvConfigured,
  isSmsConfigured,
  isSuperAdminEnvConfigured,
  safeCompareStrings,
  signToken,
  verifyPassword,
  verifyToken,
  type TokenPayload,
} from './auth.ts';
import { defaultPaymentProvider, type PaymentProvider } from './payments.ts';
import type { DriveHubStore } from './store.ts';
import {
  createRateLimiter,
  isEncryptionKeyConfigured,
  isValidGSTIN,
  isValidIndianPhone,
  isValidIndianPincode,
  isValidPAN,
  logEvent,
  normalizeIndianPhone,
  readSecureUpload,
  saveSecureUpload,
} from './security.ts';
import {
  getConfiguredEmailProvider,
  isEmailConfigured,
  isPushConfigured,
} from './config.ts';
import { renderDriveHubEmail, sendTransactionalEmail } from './email.ts';
import {
  ALL_DEALER_PERMISSIONS,
  DEALER_ROLES,
  DEFAULT_ROLE_PERMISSIONS,
  type BookingIncident,
  type BookingStatus,
  type CustomerDocType,
  type DealerPermission,
  type DealerStatus,
  type DisputeRecord,
  type FuelType,
  type IndianPaymentMethod,
  type SupportedLanguage,
  type SupportTicket,
  type TransmissionType,
  type UserRole,
  type VehicleCategory,
  type VehicleDocType,
  type VehicleMaintenanceLog,
  type VehicleStatus,
} from '../src/shared/types.ts';

interface AuthedRequest extends Request {
  auth?: TokenPayload;
  rawBody?: string;
}

const VALID_CATEGORIES: VehicleCategory[] = ['Hatchback', 'Sedan', 'SUV', 'MUV', 'Luxury', 'EV'];
const VALID_TRANSMISSIONS: TransmissionType[] = ['Automatic', 'Manual'];
const VALID_FUELS: FuelType[] = ['Petrol', 'Diesel', 'Electric', 'CNG', 'Hybrid'];
const VALID_VEHICLE_STATUSES: VehicleStatus[] = ['available', 'rented', 'maintenance', 'retired'];
const VALID_BOOKING_STATUSES: BookingStatus[] = ['pending_payment', 'confirmed', 'active', 'completed', 'cancelled', 'no_show'];
const VALID_PAYMENT_METHODS: IndianPaymentMethod[] = ['upi', 'card', 'netbanking', 'wallet'];
const VALID_DEALER_STATUSES: DealerStatus[] = ['pending', 'approved', 'rejected', 'suspended'];
const VALID_LANGUAGES: SupportedLanguage[] = ['en', 'ml', 'hi', 'ta', 'kn', 'te'];
const VALID_VEHICLE_DOC_TYPES: VehicleDocType[] = ['rc', 'insurance', 'puc', 'fitness', 'permit'];
const VALID_CUSTOMER_DOC_TYPES: CustomerDocType[] = ['driving_licence', 'secondary_id', 'aadhaar_optional'];
const VALID_INCIDENT_TYPES: BookingIncident['type'][] = ['damage', 'breakdown', 'accident', 'emergency'];
const VALID_MAINTENANCE_TYPES: VehicleMaintenanceLog['type'][] = ['inspection', 'service', 'repair', 'cleaning', 'tyre_brake'];

function isValidEmail(email: unknown): email is string {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function isSafeImageUrl(url: unknown): boolean {
  if (typeof url !== 'string' || url.trim() === '') return true;
  const trimmed = url.trim();
  if (trimmed.startsWith('/src/assets/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function createDriveHubApp(
  store: DriveHubStore,
  paymentProvider: PaymentProvider = defaultPaymentProvider
) {
  const app = express();
  app.disable('x-powered-by');

  const isProd = process.env.NODE_ENV === 'production';
  const trustProxyRaw = process.env.TRUST_PROXY?.trim();
  if (trustProxyRaw === 'true') {
    app.set('trust proxy', 1);
  } else if (trustProxyRaw === 'false') {
    app.set('trust proxy', false);
  } else if (trustProxyRaw && /^\d+$/.test(trustProxyRaw)) {
    app.set('trust proxy', Number(trustProxyRaw));
  } else if (isProd) {
    app.set('trust proxy', 1);
  }

  const allowedOrigins = new Set(
    [
      ...(process.env.CORS_ALLOWED_ORIGINS || '').split(','),
      process.env.APP_URL || '',
    ]
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => s && s !== '*')
  );

  const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 60, keyPrefix: 'auth' });
  const otpLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, maxRequests: 10, keyPrefix: 'otp' });
  const uploadLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, maxRequests: 40, keyPrefix: 'upload' });
  const apiLimiter = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 240, keyPrefix: 'api' });

  app.use((req, res, next) => {
    const incomingId = req.headers['x-request-id'];
    const requestId =
      typeof incomingId === 'string' && /^[a-zA-Z0-9._-]{4,64}$/.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    res.setHeader('X-Request-Id', requestId);
    const start = Date.now();
    if (req.path.startsWith('/api/') && req.path !== '/api/health' && req.path !== '/api/ready') {
      res.on('finish', () => {
        logEvent('info', 'http.request', {
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - start,
        });
      });
    }
    next();
  });

  // Strict origin-allowlisted CORS (no wildcard '*' on authenticated endpoints)
  app.use('/api/', (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    const hostHeader = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.headers.host || '';
    const isSameHost = origin && hostHeader && (() => {
      try {
        return new URL(origin).host === hostHeader;
      } catch {
        return false;
      }
    })();

    if (origin && (isSameHost || allowedOrigins.has(origin) || (!isProd && allowedOrigins.size === 0))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, X-Request-Id, x-razorpay-signature, x-razorpay-event-id'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');
    }

    if (req.method === 'OPTIONS') {
      if (origin && !(isSameHost || allowedOrigins.has(origin) || (!isProd && allowedOrigins.size === 0))) {
        res.status(403).json({ error: 'CORS origin not allowed.' });
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        (req as AuthedRequest).rawBody = buf.toString('utf8');
      },
    })
  );

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (isProd || req.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use('/api/', apiLimiter);

  function issueSession(user: {
    id: string;
    email: string;
    role: UserRole;
    dealerId: string | null;
    permissions: DealerPermission[];
  }) {
    const sessionId = crypto.randomUUID();
    const token = signToken(user.id, user.email, user.role, user.dealerId, user.permissions, sessionId);
    const refreshToken = store.issueRefreshToken(user.id, sessionId, REFRESH_TOKEN_TTL_MS);
    return { token, refreshToken };
  }

  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const payload = verifyToken(header.slice('Bearer '.length).trim());
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session. Please sign in again.' });
      return;
    }
    if (payload.sid && store.isSessionRevoked(payload.sid)) {
      res.status(401).json({ error: 'Session has been revoked. Please sign in again.' });
      return;
    }
    const user = store.findUserById(payload.sub);
    if (!user || user.suspended) {
      res.status(403).json({ error: 'This account is inactive or suspended.' });
      return;
    }
    req.auth = { ...payload, permissions: user.permissions, role: user.role, dealerId: user.dealerId };
    next();
  }

  function requireRoles(roles: UserRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction): void => {
      requireAuth(req, res, () => {
        if (!req.auth || !roles.includes(req.auth.role)) {
          res.status(403).json({ error: 'You do not have permission to access this resource.' });
          return;
        }
        next();
      });
    };
  }

  const requireDealer = (req: AuthedRequest, res: Response, next: NextFunction) => {
    requireRoles(DEALER_ROLES)(req, res, () => {
      if (!req.auth?.dealerId) {
        res.status(403).json({ error: 'No dealer organization linked to this account.' });
        return;
      }
      next();
    });
  };

  function requireDealerPerm(perm: DealerPermission) {
    return (req: AuthedRequest, res: Response, next: NextFunction): void => {
      requireDealer(req, res, () => {
        if (req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes(perm)) {
          next();
          return;
        }
        res.status(403).json({ error: `Missing required dealer permission: ${perm}.` });
      });
    };
  }

  const requireSuperAdmin = requireRoles(['SUPER_ADMIN']);

  function actorFromReq(req: AuthedRequest) {
    const user = req.auth ? store.findUserById(req.auth.sub) : undefined;
    return {
      id: req.auth?.sub || 'unknown',
      name: user?.name || req.auth?.email || 'User',
      role: req.auth?.role || ('CUSTOMER' as UserRole),
    };
  }

  // ---- Health & Readiness Checks ----
  app.get('/api/health', (_req, res) => {
    const dbHealth = store.checkHealth();
    res.status(dbHealth.ok ? 200 : 503).json({
      status: dbHealth.ok ? 'ok' : 'degraded',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      databaseEngine: 'sqlite_wal',
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  app.get('/api/ready', (_req, res) => {
    const dbHealth = store.checkHealth();
    const ready = dbHealth.ok && dbHealth.uploadsWritable;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'not_ready',
      database: dbHealth.ok ? 'connected' : 'unavailable',
      databaseEngine: 'sqlite_wal',
      schemaVersion: dbHealth.schemaVersion,
      uploadsWritable: dbHealth.uploadsWritable,
      environment: process.env.APP_ENV || process.env.NODE_ENV || 'development',
      integrations: {
        paymentProvider: paymentProvider.name,
        paymentLiveConfigured: paymentProvider.isLiveConfigured(),
        manualUpiConfigured: Boolean(store.getSettings().manualUpi?.upiId),
        smsConfigured: isSmsConfigured(),
        emailConfigured: isEmailConfigured(),
        emailProvider: getConfiguredEmailProvider(),
        pushConfigured: isPushConfigured(),
        encryptionKeyConfigured: isEncryptionKeyConfigured(),
        superAdminPasscodeConfigured: isSuperAdminEnvConfigured(),
        dealerAdminPasscodeConfigured: false,
      },
    });
  });

  app.get('/api/auth/state', (_req, res) => {
    const settings = store.getSettings();
    const manualUpiConfigured = Boolean(settings.manualUpi?.upiId?.trim());
    res.json({
      superAdminClaimed: store.hasSuperAdmin(),
      superAdminEnvConfigured: isSuperAdminEnvConfigured(),
      dealerEnvConfigured: false,
      paymentProvider: paymentProvider.name,
      paymentSandbox: !paymentProvider.isLiveConfigured(),
      razorpayKeyId: paymentProvider.getPublicKeyId(),
      smsSandbox: !isSmsConfigured(),
      emailConfigured: isEmailConfigured(),
      pushConfigured: isPushConfigured(),
      manualUpiConfigured,
      manualUpi: manualUpiConfigured
        ? {
            upiId: settings.manualUpi.upiId,
            displayName: settings.manualUpi.displayName,
            instructions: settings.manualUpi.instructions,
          }
        : null,
      publicAdminPreview: Boolean(settings.publicAdminPreview),
      encryptionConfigured: isEncryptionKeyConfigured(),
      databaseEngine: 'sqlite_wal',
    });
  });

  // ---- Public Read-Only Admin Preview (only when enabled by Super Admin) ----
  app.get('/api/public/admin-preview', (_req, res) => {
    const settings = store.getSettings();
    if (!settings.publicAdminPreview) {
      res.status(403).json({ error: 'Public Admin Dashboard preview is disabled by the Super Admin.' });
      return;
    }
    res.json({
      readOnly: true,
      notice:
        'Authentication for this Admin Dashboard has been temporarily disabled by the Super Admin for public read-only inspection.',
      overview: store.getSuperAdminOverview(),
      cities: store.listCities({ includeInactive: true }),
      dealers: store.listDealers().map((d) => ({
        id: d.id,
        name: d.name,
        registeredState: d.registeredState,
        registeredStateCode: d.registeredStateCode,
        status: d.status,
        verified: d.verified,
        commissionRateBps: d.commissionRateBps,
      })),
      assignments: store.listCityAssignments(),
      taxRules: store.listTaxRules(),
    });
  });

  // ---- Public Contact Form (saves inquiry & sends email when Resend/email is configured) ----
  app.post('/api/contact', otpLimiter, async (req, res) => {
    const { name, email, subject, message } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'Please enter your name (at least 2 characters).' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (typeof subject !== 'string' || subject.trim().length < 3) {
      res.status(400).json({ error: 'Please enter a subject (at least 3 characters).' });
      return;
    }
    if (typeof message !== 'string' || message.trim().length < 10) {
      res.status(400).json({ error: 'Please enter a message (at least 10 characters).' });
      return;
    }

    const mailConfigured = isEmailConfigured();
    const saved = store.saveContactMessage({
      name,
      email,
      subject,
      message,
      emailStatus: mailConfigured ? 'queued_provider' : 'configuration_required',
    });

    let emailSent = false;
    let deliveryStatus: 'sent' | 'failed' | 'configuration_required' = 'configuration_required';

    const recipient =
      process.env.CONTACT_RECEIVER_EMAIL?.trim() ||
      store.getSuperAdminContactEmail() ||
      process.env.EMAIL_FROM?.trim() ||
      '';

    if (mailConfigured && recipient) {
      const rendered = renderDriveHubEmail({
        heading: `New Contact Inquiry: ${subject.trim()}`,
        intro: message.trim(),
        details: [
          { label: 'Sender Name', value: name.trim() },
          { label: 'Sender Email', value: email.trim().toLowerCase() },
          { label: 'Reference ID', value: saved.id },
        ],
        footerNote: 'Submitted via the DriveHub public Contact page.',
      });
      const result = await sendTransactionalEmail({
        to: recipient,
        subject: `[DriveHub Contact] ${subject.trim().slice(0, 80)}`,
        html: rendered.html,
        text: rendered.text,
        eventType: 'CONTACT_INQUIRY',
      });
      emailSent = result.sent;
      deliveryStatus = result.status;
      store.updateContactMessageStatus(saved.id, result.status);
    }

    res.status(201).json({
      submitted: true,
      id: saved.id,
      emailSent,
      deliveryStatus,
      message: emailSent
        ? 'Your message has been sent to our team via email.'
        : 'Your inquiry has been saved for the Super Admin (email delivery is not configured on this server yet).',
    });
  });

  // ---- Auth: Register, Login, Refresh Rotation, Logout, Password Reset ----
  app.post('/api/auth/register', authLimiter, (req, res) => {
    const { name, email, password, phone, preferredCityId } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'Please enter your full name.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (phone && !isValidIndianPhone(String(phone))) {
      res.status(400).json({ error: 'Please enter a valid 10-digit Indian mobile number (+91).' });
      return;
    }
    if (store.findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const city = typeof preferredCityId === 'string' ? store.getCityById(preferredCityId) : undefined;
    const user = store.createUser({
      name,
      email,
      passwordHash: hashPassword(password),
      role: 'CUSTOMER',
      phone: phone ? normalizeIndianPhone(String(phone)) : '',
      preferredCityId: city?.id,
      stateCode: city?.stateCode,
    });
    const session = issueSession(user);
    res.status(201).json({ ...session, user: store.stripUserSecrets(user) });
  });

  app.post('/api/auth/login', authLimiter, (req, res) => {
    const { email, password } = req.body ?? {};
    if (!isValidEmail(email) || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const user = store.findUserByEmail(email, true);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Incorrect email or password.' });
      return;
    }
    if (user.suspended) {
      res.status(403).json({ error: 'This account has been suspended.' });
      return;
    }
    const session = issueSession(user);
    res.json({ ...session, user: store.stripUserSecrets(user) });
  });

  app.post('/api/auth/refresh', authLimiter, (req, res) => {
    const { refreshToken } = req.body ?? {};
    if (typeof refreshToken !== 'string' || refreshToken.length < 16) {
      res.status(400).json({ error: 'Refresh token is required.' });
      return;
    }
    const rotated = store.rotateRefreshToken(refreshToken, REFRESH_TOKEN_TTL_MS);
    if (!rotated) {
      res.status(401).json({ error: 'Invalid, reused, or expired refresh token. Please sign in again.' });
      return;
    }
    const token = signToken(
      rotated.user.id,
      rotated.user.email,
      rotated.user.role,
      rotated.user.dealerId,
      rotated.user.permissions,
      rotated.sessionId
    );
    res.json({ token, refreshToken: rotated.newRefreshToken, user: store.stripUserSecrets(rotated.user) });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    store.revokeUserSessions(req.auth!.sub);
    res.json({ loggedOut: true });
  });

  app.post('/api/auth/password-reset/request', authLimiter, async (req, res) => {
    const { email } = req.body ?? {};
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Valid email is required.' });
      return;
    }
    const created = store.createPasswordResetToken(email);
    const mailConfigured = isEmailConfigured();
    let emailSent = false;
    if (created && mailConfigured) {
      const rendered = renderDriveHubEmail({
        heading: 'Reset your DriveHub password',
        intro: 'Use the one-time reset token below to set a new password. This token expires in 30 minutes.',
        details: [{ label: 'Reset Token', value: created.rawToken }],
        footerNote: 'If you did not request a password reset, you can safely ignore this email.',
      });
      const result = await sendTransactionalEmail({
        to: email.trim().toLowerCase(),
        subject: '[DriveHub] Password Reset Request',
        html: rendered.html,
        text: rendered.text,
        eventType: 'PASSWORD_RESET',
      });
      emailSent = result.sent;
    }
    logEvent('info', 'auth.password_reset_requested', { found: Boolean(created), mailConfigured, emailSent });
    res.json({
      requested: true,
      message: mailConfigured
        ? 'If an account matches that email, a password reset email has been sent.'
        : 'If an account matches that email, a password reset link has been queued (email provider unconfigured).',
      // Expose preview token only in non-production when email provider is unconfigured
      sandboxResetToken:
        created && !mailConfigured && process.env.NODE_ENV !== 'production' ? created.rawToken : undefined,
    });
  });

  app.post('/api/auth/password-reset/confirm', authLimiter, (req, res) => {
    const { token, newPassword } = req.body ?? {};
    if (typeof token !== 'string' || token.length < 12) {
      res.status(400).json({ error: 'Valid reset token is required.' });
      return;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const ok = store.consumePasswordResetToken(token, hashPassword(newPassword));
    if (!ok) {
      res.status(400).json({ error: 'Reset token is invalid or expired.' });
      return;
    }
    res.json({ reset: true });
  });

  // ---- Dealer Application ----
  app.post('/api/dealers/apply', authLimiter, (req, res) => {
    const {
      ownerName,
      email,
      password,
      phone,
      businessName,
      legalName,
      gstin,
      pan,
      registeredState,
      registeredStateCode,
      address,
      pincode,
      bankAccountSummary,
      bankAccountNumber,
      bankIfsc,
    } = req.body ?? {};

    if (typeof ownerName !== 'string' || ownerName.trim().length < 2) {
      res.status(400).json({ error: 'Owner full name is required.' });
      return;
    }
    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'A valid business email is required.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }
    if (typeof businessName !== 'string' || businessName.trim().length < 2) {
      res.status(400).json({ error: 'Dealer business name is required.' });
      return;
    }
    if (gstin && !isValidGSTIN(String(gstin))) {
      res.status(400).json({ error: 'Invalid Indian GSTIN format.' });
      return;
    }
    if (pan && !isValidPAN(String(pan))) {
      res.status(400).json({ error: 'Invalid Indian PAN format.' });
      return;
    }
    if (pincode && !isValidIndianPincode(String(pincode))) {
      res.status(400).json({ error: 'Invalid 6-digit Indian PIN code.' });
      return;
    }
    if (store.findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const dealer = store.createDealerApplication({
      name: businessName,
      legalName: typeof legalName === 'string' ? legalName : businessName,
      gstin: typeof gstin === 'string' ? gstin : '',
      pan: typeof pan === 'string' ? pan : '',
      email,
      phone: phone ? normalizeIndianPhone(String(phone)) : '',
      registeredState: typeof registeredState === 'string' && registeredState ? registeredState : 'Kerala',
      registeredStateCode: typeof registeredStateCode === 'string' && registeredStateCode ? registeredStateCode : 'KL',
      address: typeof address === 'string' ? address : '',
      pincode: typeof pincode === 'string' ? pincode : '',
      bankAccountSummary: typeof bankAccountSummary === 'string' ? bankAccountSummary : '',
      bankAccountNumber: typeof bankAccountNumber === 'string' ? bankAccountNumber : '',
      bankIfsc: typeof bankIfsc === 'string' ? bankIfsc : '',
    });

    const user = store.createUser({
      name: ownerName,
      email,
      passwordHash: hashPassword(password),
      role: 'DEALER_OWNER',
      dealerId: dealer.id,
      permissions: DEFAULT_ROLE_PERMISSIONS.DEALER_OWNER,
      phone: phone ? normalizeIndianPhone(String(phone)) : '',
      stateCode: dealer.registeredStateCode,
    });

    const session = issueSession(user);
    res.status(201).json({ ...session, user: store.stripUserSecrets(user), dealer });
  });

  // ---- Super Admin Auth ----
  // Initial onboarding only: requires SUPER_ADMIN_PASSCODE if configured; permanently disabled once claimed.
  app.post('/api/auth/super-admin-claim', authLimiter, (req, res) => {
    if (store.hasSuperAdmin()) {
      res.status(409).json({ error: 'Super Admin account already exists. Initial setup passcode can no longer be used.' });
      return;
    }
    const envPasscode = process.env.SUPER_ADMIN_PASSCODE?.trim();
    const { name, email, password, passcode } = req.body ?? {};
    if (envPasscode) {
      if (typeof passcode !== 'string' || !safeCompareStrings(passcode, envPasscode)) {
        res.status(401).json({ error: 'Valid initial setup passcode is required to claim Super Admin.' });
        return;
      }
    }
    if (typeof name !== 'string' || name.trim().length < 2 || !isValidEmail(email) || typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Name, valid email, and password (8+ chars) are required.' });
      return;
    }
    if (store.findUserByEmail(email)) {
      res.status(409).json({ error: 'That email is already registered.' });
      return;
    }
    const admin = store.createUser({ name, email, passwordHash: hashPassword(password), role: 'SUPER_ADMIN' });
    logEvent('info', 'auth.super_admin_claimed', { userId: admin.id });
    const session = issueSession(admin);
    res.status(201).json({ ...session, user: store.stripUserSecrets(admin) });
  });

  // Normal Super Admin authentication always requires email + scrypt-verified password (no passcode bypass).
  app.post('/api/auth/super-admin-login', authLimiter, (req, res) => {
    const { email, password } = req.body ?? {};
    if (!isValidEmail(email) || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const user = store.findUserByEmail(email, true);
    if (!user || user.role !== 'SUPER_ADMIN' || user.suspended || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid Super Admin credentials.' });
      return;
    }
    const session = issueSession(user);
    res.json({ ...session, user: store.stripUserSecrets(user) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = store.findUserById(req.auth!.sub, true);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user: store.stripUserSecrets(user) });
  });

  // ---- Profile, OTP & Customer KYC Documents ----
  app.get('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const user = store.findUserById(req.auth!.sub, true);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user: store.stripUserSecrets(user) });
  });

  app.put('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const patch: Parameters<DriveHubStore['updateUser']>[1] = {};
    if (body.name !== undefined) {
      if (typeof body.name !== 'string' || body.name.trim().length < 2) {
        res.status(400).json({ error: 'Name must be at least 2 characters.' });
        return;
      }
      patch.name = body.name.trim();
    }
    if (typeof body.phone === 'string') {
      if (body.phone.trim() && !isValidIndianPhone(body.phone)) {
        res.status(400).json({ error: 'Please enter a valid Indian mobile number (+91).' });
        return;
      }
      patch.phone = body.phone.trim() ? normalizeIndianPhone(body.phone) : '';
    }
    if (typeof body.address === 'string') patch.address = body.address.trim().slice(0, 240);
    if (typeof body.pincode === 'string') {
      if (body.pincode.trim() && !isValidIndianPincode(body.pincode)) {
        res.status(400).json({ error: 'PIN code must be 6 digits.' });
        return;
      }
      patch.pincode = body.pincode.trim();
    }
    if (typeof body.preferredCityId === 'string') {
      const city = store.getCityById(body.preferredCityId);
      if (city) {
        patch.preferredCityId = city.id;
        patch.stateCode = city.stateCode;
      }
    }
    if (typeof body.drivingLicenceNumber === 'string') {
      patch.drivingLicenceNumber = body.drivingLicenceNumber.trim().toUpperCase().slice(0, 32);
    }
    if (typeof body.drivingLicenceExpiry === 'string') {
      patch.drivingLicenceExpiry =
        body.drivingLicenceExpiry === '' || /^\d{4}-\d{2}-\d{2}$/.test(body.drivingLicenceExpiry)
          ? body.drivingLicenceExpiry
          : '';
    }
    if (VALID_LANGUAGES.includes(body.preferredLanguage)) patch.preferredLanguage = body.preferredLanguage;
    if (typeof body.notificationsEmail === 'boolean') patch.notificationsEmail = body.notificationsEmail;
    if (typeof body.notificationsSms === 'boolean') patch.notificationsSms = body.notificationsSms;
    if (typeof body.notificationsPush === 'boolean') patch.notificationsPush = body.notificationsPush;
    if (typeof body.defaultInsurance === 'boolean') patch.defaultInsurance = body.defaultInsurance;

    const updated = store.updateUser(req.auth!.sub, patch);
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ user: store.stripUserSecrets(updated) });
  });

  app.put('/api/profile/password', requireAuth, (req: AuthedRequest, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    const user = store.findUserById(req.auth!.sub, true);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    if (newPassword === currentPassword) {
      res.status(400).json({ error: 'New password must be different from your current password.' });
      return;
    }
    if (!verifyPassword(String(currentPassword || ''), user.passwordHash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    store.updateUser(user.id, { passwordHash: hashPassword(newPassword) });
    res.json({ updated: true });
  });

  app.delete('/api/profile', requireAuth, (req: AuthedRequest, res) => {
    const { password } = req.body ?? {};
    const user = store.findUserById(req.auth!.sub, true);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (typeof password !== 'string' || !password || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Please enter your current password to confirm account deletion.' });
      return;
    }
    const out = store.deleteUserAccount(user.id);
    if ('error' in out) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json({ deleted: true });
  });

  app.post('/api/profile/otp/request', requireAuth, otpLimiter, (req: AuthedRequest, res) => {
    const user = store.findUserById(req.auth!.sub, true);
    const rawPhone = String(req.body?.phone || user?.phone || '');
    if (!isValidIndianPhone(rawPhone)) {
      res.status(400).json({ error: 'Valid 10-digit Indian mobile number (+91) is required.' });
      return;
    }
    const result = store.requestPhoneOtp(req.auth!.sub, normalizeIndianPhone(rawPhone));
    res.json(result);
  });

  app.post('/api/profile/otp/verify', requireAuth, otpLimiter, (req: AuthedRequest, res) => {
    const { code } = req.body ?? {};
    if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
      res.status(400).json({ error: 'Enter the 6-digit OTP code.' });
      return;
    }
    const out = store.verifyPhoneOtp(req.auth!.sub, code);
    if (!out.verified) {
      res.status(400).json({ error: out.error || 'OTP verification failed.' });
      return;
    }
    const updated = store.findUserById(req.auth!.sub, true)!;
    res.json({ verified: true, user: store.stripUserSecrets(updated) });
  });

  app.get('/api/profile/documents', requireAuth, (req: AuthedRequest, res) => {
    res.json({ documents: store.listCustomerDocuments({ userId: req.auth!.sub }) });
  });

  app.post('/api/profile/documents', requireAuth, uploadLimiter, (req: AuthedRequest, res) => {
    const { docType, documentNumber, expiryDate, fileDataUrl, mimeType } = req.body ?? {};
    if (!VALID_CUSTOMER_DOC_TYPES.includes(docType)) {
      res.status(400).json({ error: 'Invalid document type.' });
      return;
    }
    if (typeof documentNumber !== 'string' || documentNumber.trim().length < 4) {
      res.status(400).json({ error: 'Document reference number is required.' });
      return;
    }
    if (typeof fileDataUrl !== 'string' || fileDataUrl.length < 20) {
      res.status(400).json({ error: 'Document file upload is required.' });
      return;
    }
    const saved = saveSecureUpload(store.uploadsDir, fileDataUrl, typeof mimeType === 'string' ? mimeType : undefined);
    if ('error' in saved) {
      res.status(400).json({ error: saved.error });
      return;
    }
    const doc = store.addCustomerDocument({
      userId: req.auth!.sub,
      docType,
      documentNumber: documentNumber.trim(),
      expiryDate: typeof expiryDate === 'string' ? expiryDate : undefined,
      storageKey: saved.storageKey,
      mimeType: saved.mimeType,
      sizeBytes: saved.sizeBytes,
    });
    res.status(201).json({ document: doc });
  });

  app.get('/api/documents/:id/content', requireAuth, (req: AuthedRequest, res) => {
    const doc = store.getCustomerDocumentById(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const isOwner = doc.userId === req.auth!.sub;
    const isAdmin = req.auth!.role === 'SUPER_ADMIN';
    const isPermittedDealer =
      DEALER_ROLES.includes(req.auth!.role) &&
      (req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes('verify_customers')) &&
      store.listBookingsForDealer(req.auth!.dealerId!).some((b) => b.customerId === doc.userId);
    if (!isOwner && !isAdmin && !isPermittedDealer) {
      res.status(403).json({ error: 'Access denied to this personal document.' });
      return;
    }
    const buf = readSecureUpload(store.uploadsDir, doc.storageKey);
    if (!buf) {
      res.status(404).json({ error: 'Document file missing.' });
      return;
    }
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.send(buf);
  });

  app.post('/api/media', requireAuth, uploadLimiter, (req: AuthedRequest, res) => {
    const { bookingId, purpose, fileDataUrl, mimeType } = req.body ?? {};
    if (typeof fileDataUrl !== 'string' || fileDataUrl.length < 20) {
      res.status(400).json({ error: 'File payload required.' });
      return;
    }
    const saved = saveSecureUpload(store.uploadsDir, fileDataUrl, typeof mimeType === 'string' ? mimeType : undefined);
    if ('error' in saved) {
      res.status(400).json({ error: saved.error });
      return;
    }
    const mediaId = store.saveStoredMedia({
      ownerUserId: req.auth!.sub,
      dealerId: req.auth!.dealerId,
      bookingId: typeof bookingId === 'string' ? bookingId : null,
      storageKey: saved.storageKey,
      mimeType: saved.mimeType,
      sizeBytes: saved.sizeBytes,
      purpose: typeof purpose === 'string' ? purpose : 'inspection_photo',
    });
    res.status(201).json({ mediaId, mimeType: saved.mimeType, sizeBytes: saved.sizeBytes });
  });

  app.get('/api/media/:id/content', requireAuth, (req: AuthedRequest, res) => {
    const media = store.getStoredMediaById(req.params.id);
    if (!media) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const isAdmin = req.auth!.role === 'SUPER_ADMIN';
    const isOwner = media.ownerUserId === req.auth!.sub;
    const isSameDealer = Boolean(req.auth!.dealerId && media.dealerId === req.auth!.dealerId);
    const isBookingCustomer = Boolean(
      media.bookingId && store.getBookingById(media.bookingId)?.customerId === req.auth!.sub
    );
    if (!isAdmin && !isOwner && !isSameDealer && !isBookingCustomer) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const buf = readSecureUpload(store.uploadsDir, media.storageKey);
    if (!buf) {
      res.status(404).json({ error: 'File content missing.' });
      return;
    }
    res.setHeader('Content-Type', media.mimeType);
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.send(buf);
  });

  // ---- Notifications & Support Tickets ----
  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    res.json({ notifications: store.listNotifications(req.auth!.sub) });
  });

  app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const ok = store.markNotificationRead(req.auth!.sub, req.params.id);
    res.json({ updated: ok });
  });

  app.post('/api/notifications/push-token', requireAuth, (req: AuthedRequest, res) => {
    const { token, platform } = req.body ?? {};
    if (typeof token !== 'string' || token.trim().length < 16 || token.trim().length > 512) {
      res.status(400).json({ error: 'Valid FCM device registration token is required.' });
      return;
    }
    const cleanPlatform = platform === 'android' || platform === 'ios' || platform === 'web' ? platform : 'web';
    const saved = store.upsertPushToken(req.auth!.sub, token, cleanPlatform);
    res.status(201).json({ registered: true, id: saved.id, pushConfigured: isPushConfigured() });
  });

  app.delete('/api/notifications/push-token', requireAuth, (req: AuthedRequest, res) => {
    const { token } = req.body ?? {};
    if (typeof token !== 'string' || !token.trim()) {
      res.status(400).json({ error: 'Token is required.' });
      return;
    }
    const removed = store.deletePushToken(req.auth!.sub, token);
    res.json({ removed });
  });

  app.get('/api/support/tickets', requireAuth, (req: AuthedRequest, res) => {
    res.json({ tickets: store.listSupportTickets({ userId: req.auth!.sub }) });
  });

  app.post('/api/support/tickets', requireAuth, (req: AuthedRequest, res) => {
    const { bookingId, category, priority, subject, message } = req.body ?? {};
    if (typeof subject !== 'string' || subject.trim().length < 3 || typeof message !== 'string' || message.trim().length < 5) {
      res.status(400).json({ error: 'Subject and message are required.' });
      return;
    }
    const user = store.findUserById(req.auth!.sub);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const validCat: SupportTicket['category'] = ['booking', 'payment', 'vehicle', 'breakdown', 'accident', 'kyc', 'other'].includes(category)
      ? category
      : 'other';
    const validPrio: SupportTicket['priority'] = ['normal', 'high', 'emergency'].includes(priority) ? priority : 'normal';
    const ticket = store.createSupportTicket({
      user: store.stripUserSecrets(user),
      bookingId: typeof bookingId === 'string' && bookingId ? bookingId : null,
      category: validCat,
      priority: validPrio,
      subject,
      message,
    });
    res.status(201).json({ ticket });
  });

  app.post('/api/support/tickets/:id/reply', requireAuth, (req: AuthedRequest, res) => {
    const ticket = store.getSupportTicketById(req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found.' });
      return;
    }
    const isOwner = ticket.userId === req.auth!.sub;
    const isAdmin = req.auth!.role === 'SUPER_ADMIN';
    const isDealerAllowed =
      DEALER_ROLES.includes(req.auth!.role) &&
      ticket.dealerId === req.auth!.dealerId &&
      (req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes('handle_support'));
    if (!isOwner && !isAdmin && !isDealerAllowed) {
      res.status(403).json({ error: 'You cannot reply to this ticket.' });
      return;
    }
    const { message, status } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Reply message is required.' });
      return;
    }
    const validStatus =
      (isAdmin || isDealerAllowed) && ['open', 'in_progress', 'escalated', 'resolved'].includes(status)
        ? (status as SupportTicket['status'])
        : undefined;
    const updated = store.replySupportTicket(ticket.id, message, actorFromReq(req), validStatus);
    res.json({ ticket: updated });
  });

  // ---- Public Cities, Promos & Vehicles ----
  app.get('/api/cities', (req, res) => {
    const cities = store.listCities({
      state: typeof req.query.state === 'string' ? req.query.state : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      onlyAvailable: req.query.onlyAvailable === 'true',
      includeInactive: req.query.includeInactive === 'true',
    });
    res.json({ cities });
  });

  app.get('/api/promos', (_req, res) => {
    res.json({ promos: store.listPromos() });
  });

  app.get('/api/offers', (req, res) => {
    const cityId = typeof req.query.cityId === 'string' ? req.query.cityId : undefined;
    res.json({ offers: store.listPublicOffers(cityId) });
  });

  app.get('/api/vehicles', (req, res) => {
    const maxPricePaise = req.query.maxPricePaise ? Number(req.query.maxPricePaise) : undefined;
    const minSeats = req.query.minSeats ? Number(req.query.minSeats) : undefined;
    const vehicles = store.listCustomerVehicles({
      cityId: typeof req.query.cityId === 'string' ? req.query.cityId : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      transmission: typeof req.query.transmission === 'string' ? req.query.transmission : undefined,
      fuelType: typeof req.query.fuelType === 'string' ? req.query.fuelType : undefined,
      minSeats: Number.isFinite(minSeats) ? minSeats : undefined,
      maxPricePaise: Number.isFinite(maxPricePaise) ? maxPricePaise : undefined,
      feature: typeof req.query.feature === 'string' ? req.query.feature : undefined,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
    });
    res.json({ vehicles });
  });

  app.get('/api/vehicles/:id', (req, res) => {
    const vehicle = store.getVehicleById(req.params.id, false);
    if (!vehicle) {
      res.status(404).json({ error: 'Vehicle not found.' });
      return;
    }
    res.json({ vehicle });
  });

  // ---- Quotes & Booking Lifecycle ----
  app.post('/api/bookings/quote', (req, res) => {
    const body = req.body ?? {};
    if (typeof body.vehicleId !== 'string' || typeof body.startDate !== 'string' || typeof body.endDate !== 'string') {
      res.status(400).json({ error: 'Vehicle, pickup date, and return date are required.' });
      return;
    }
    const quote = store.computeBookingQuote({
      vehicleId: body.vehicleId,
      startDate: body.startDate,
      endDate: body.endDate,
      startTime: typeof body.startTime === 'string' ? body.startTime : undefined,
      endTime: typeof body.endTime === 'string' ? body.endTime : undefined,
      addonIds: Array.isArray(body.addonIds) ? body.addonIds.filter((x: unknown): x is string => typeof x === 'string') : [],
      deliveryRequested: Boolean(body.deliveryRequested),
      promoCode: typeof body.promoCode === 'string' ? body.promoCode : undefined,
      customerStateCode: typeof body.customerStateCode === 'string' ? body.customerStateCode : undefined,
    });
    if ('error' in quote) {
      res.status(400).json({ error: quote.error });
      return;
    }
    res.json({ quote });
  });

  app.get('/api/bookings', requireAuth, (req: AuthedRequest, res) => {
    res.json({ bookings: store.listBookingsForCustomer(req.auth!.sub) });
  });

  app.get('/api/bookings/:id/details', requireAuth, (req: AuthedRequest, res) => {
    const booking = store.getBookingById(req.params.id);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const isOwner = booking.customerId === req.auth!.sub;
    const isDealer = DEALER_ROLES.includes(req.auth!.role) && req.auth!.dealerId === booking.dealerId;
    const isAdmin = req.auth!.role === 'SUPER_ADMIN';
    if (!isOwner && !isDealer && !isAdmin) {
      res.status(403).json({ error: 'Access denied to this booking.' });
      return;
    }
    res.json({
      booking,
      events: store.listBookingEvents(booking.id),
      inspections: store.listBookingInspections(booking.id),
      incidents: store.listBookingIncidents(booking.id),
      invoices: store.listInvoices({ bookingId: booking.id }),
    });
  });

  app.post('/api/bookings', requireAuth, async (req: AuthedRequest, res) => {
    const user = store.findUserById(req.auth!.sub, true);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const body = req.body ?? {};
    if (typeof body.vehicleId !== 'string' || typeof body.startDate !== 'string' || typeof body.endDate !== 'string') {
      res.status(400).json({ error: 'Vehicle, pickup date, and return date are required.' });
      return;
    }
    const paymentMethod: IndianPaymentMethod = VALID_PAYMENT_METHODS.includes(body.paymentMethod) ? body.paymentMethod : 'upi';

    const preQuote = store.computeBookingQuote({
      vehicleId: body.vehicleId,
      startDate: body.startDate,
      endDate: body.endDate,
      startTime: typeof body.startTime === 'string' ? body.startTime : '09:00',
      endTime: typeof body.endTime === 'string' ? body.endTime : '09:00',
      addonIds: Array.isArray(body.addonIds) ? body.addonIds.filter((x: unknown): x is string => typeof x === 'string') : [],
      deliveryRequested: Boolean(body.deliveryRequested),
      promoCode: typeof body.promoCode === 'string' ? body.promoCode : undefined,
      customerStateCode: user.stateCode,
      excludeHoldUserId: user.id,
    });
    if ('error' in preQuote) {
      res.status(400).json({ error: preQuote.error });
      return;
    }
    if (!preQuote.available) {
      res.status(409).json({ error: preQuote.conflictReason || 'Vehicle unavailable for those dates.' });
      return;
    }

    try {
      const order = await paymentProvider.createOrder({
        amountPaise: preQuote.price.totalPayablePaise,
        currency: 'INR',
        receipt: `dh_${Date.now()}`,
        notes: { vehicleId: preQuote.vehicleId, cityId: preQuote.cityId, dealerId: preQuote.dealerId },
      });
      const created = store.createBookingWithOrder({
        user: store.stripUserSecrets(user),
        vehicleId: body.vehicleId,
        startDate: body.startDate,
        startTime: typeof body.startTime === 'string' ? body.startTime : '09:00',
        endDate: body.endDate,
        endTime: typeof body.endTime === 'string' ? body.endTime : '09:00',
        addonIds: Array.isArray(body.addonIds) ? body.addonIds.filter((x: unknown): x is string => typeof x === 'string') : [],
        deliveryRequested: Boolean(body.deliveryRequested),
        deliveryAddress: typeof body.deliveryAddress === 'string' ? body.deliveryAddress : '',
        promoCode: typeof body.promoCode === 'string' ? body.promoCode : undefined,
        paymentMethod,
        idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
        provider: order.provider,
        providerOrderId: order.orderId,
        paymentMode: order.mode,
      });
      if ('error' in created) {
        res.status(created.status || 400).json({ error: created.error });
        return;
      }
      res.status(created.reused ? 200 : 201).json({
        booking: created.booking,
        transaction: created.transaction,
        paymentOrder: order,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to initiate payment order.' });
    }
  });

  app.post('/api/bookings/:id/retry-payment', requireAuth, async (req: AuthedRequest, res) => {
    const existing = store.getBookingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (existing.customerId !== req.auth!.sub) {
      res.status(403).json({ error: 'Only the booking owner can retry payment.' });
      return;
    }
    try {
      const order = await paymentProvider.createOrder({
        amountPaise: existing.priceSnapshot.totalPayablePaise,
        currency: 'INR',
        receipt: `dh_retry_${Date.now()}`,
        notes: { bookingId: existing.id },
      });
      const updated = store.reissuePaymentOrder(existing.id, order.provider, order.orderId, order.mode);
      if (!updated) {
        res.status(409).json({ error: 'This booking is not eligible for payment retry.' });
        return;
      }
      res.json({ booking: updated, paymentOrder: order });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to create retry order.' });
    }
  });

  app.post('/api/bookings/:id/extend', requireAuth, (req: AuthedRequest, res) => {
    const existing = store.getBookingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const isAllowed =
      existing.customerId === req.auth!.sub ||
      req.auth!.role === 'SUPER_ADMIN' ||
      (DEALER_ROLES.includes(req.auth!.role) && req.auth!.dealerId === existing.dealerId);
    if (!isAllowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const { newEndDate } = req.body ?? {};
    if (typeof newEndDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(newEndDate)) {
      res.status(400).json({ error: 'Valid return date (YYYY-MM-DD) is required.' });
      return;
    }
    const out = store.extendBooking(existing.id, newEndDate, actorFromReq(req));
    if ('error' in out) {
      res.status(out.status || 400).json({ error: out.error });
      return;
    }
    res.json(out);
  });

  app.patch('/api/bookings/:id', requireAuth, (req: AuthedRequest, res) => {
    const existing = store.getBookingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const isOwner = existing.customerId === req.auth!.sub;
    const isDealerAllowed =
      DEALER_ROLES.includes(req.auth!.role) &&
      req.auth!.dealerId === existing.dealerId &&
      (req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes('manage_bookings'));
    const isSuperAdmin = req.auth!.role === 'SUPER_ADMIN';
    if (!isOwner && !isDealerAllowed && !isSuperAdmin) {
      res.status(403).json({ error: 'You do not have permission to modify this booking.' });
      return;
    }

    const { status, startDate, endDate, reason } = req.body ?? {};
    if (typeof startDate === 'string' && typeof endDate === 'string') {
      const updated = store.rescheduleBooking(existing.id, startDate, endDate, actorFromReq(req));
      if ('error' in updated) {
        res.status(updated.status || 400).json({ error: updated.error });
        return;
      }
      res.json({ booking: updated });
      return;
    }
    if (typeof status === 'string') {
      if (!VALID_BOOKING_STATUSES.includes(status as BookingStatus)) {
        res.status(400).json({ error: 'Invalid booking status.' });
        return;
      }
      if (!isDealerAllowed && !isSuperAdmin && status !== 'cancelled') {
        res.status(403).json({ error: 'Customers may only cancel their own bookings.' });
        return;
      }
      const updated = store.updateBookingStatus(existing.id, status as BookingStatus, actorFromReq(req), typeof reason === 'string' ? reason : undefined);
      if (!updated) {
        res.status(404).json({ error: 'Booking not found.' });
        return;
      }
      if ('error' in updated) {
        res.status(updated.status || 409).json({ error: updated.error });
        return;
      }
      res.json({ booking: updated });
      return;
    }
    res.status(400).json({ error: 'No valid update fields provided.' });
  });

  app.post('/api/bookings/:id/inspection', requireDealerPerm('perform_handover'), (req: AuthedRequest, res) => {
    const existing = store.getBookingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (existing.dealerId !== req.auth!.dealerId) {
      res.status(403).json({ error: 'Cannot perform handover for another dealer booking.' });
      return;
    }
    const { stage, odometerKm, fuelOrBatteryPercent, conditionNotes, damageDetected, photoDocumentIds, lateReturnHours, damageFeePaise } = req.body ?? {};
    if (stage !== 'pickup' && stage !== 'return') {
      res.status(400).json({ error: 'Stage must be pickup or return.' });
      return;
    }
    const out = store.recordBookingInspection({
      bookingId: existing.id,
      stage,
      odometerKm: Number(odometerKm) || 0,
      fuelOrBatteryPercent: Number(fuelOrBatteryPercent) || 0,
      conditionNotes: String(conditionNotes || ''),
      damageDetected: Boolean(damageDetected),
      photoDocumentIds: Array.isArray(photoDocumentIds) ? photoDocumentIds.filter((x: unknown): x is string => typeof x === 'string') : [],
      lateReturnHours: Number(lateReturnHours) || 0,
      damageFeePaise: Number(damageFeePaise) || 0,
      actor: actorFromReq(req),
    });
    if ('error' in out) {
      res.status(out.status || 400).json({ error: out.error });
      return;
    }
    res.status(201).json(out);
  });

  app.post('/api/bookings/:id/incidents', requireAuth, (req: AuthedRequest, res) => {
    const existing = store.getBookingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const allowed =
      existing.customerId === req.auth!.sub ||
      req.auth!.role === 'SUPER_ADMIN' ||
      (DEALER_ROLES.includes(req.auth!.role) && req.auth!.dealerId === existing.dealerId);
    if (!allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const { type, severity, description, location, estimatedCostPaise } = req.body ?? {};
    if (!VALID_INCIDENT_TYPES.includes(type)) {
      res.status(400).json({ error: 'Invalid incident type.' });
      return;
    }
    if (typeof description !== 'string' || description.trim().length < 5) {
      res.status(400).json({ error: 'Incident description is required.' });
      return;
    }
    const inc = store.reportBookingIncident({
      bookingId: existing.id,
      type,
      severity: ['low', 'medium', 'high', 'critical'].includes(severity) ? severity : 'medium',
      description,
      location: typeof location === 'string' ? location : '',
      estimatedCostPaise: Number(estimatedCostPaise) || 0,
      actor: actorFromReq(req),
    });
    res.status(201).json({ incident: inc });
  });

  app.post('/api/bookings/:id/refund', requireAuth, (req: AuthedRequest, res) => {
    const existing = store.getBookingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const isAdmin = req.auth!.role === 'SUPER_ADMIN';
    const isDealerFinance =
      DEALER_ROLES.includes(req.auth!.role) &&
      req.auth!.dealerId === existing.dealerId &&
      (req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes('view_finance'));
    if (!isAdmin && !isDealerFinance) {
      res.status(403).json({ error: 'Insufficient permission to issue refunds.' });
      return;
    }
    const { amountPaise, reason } = req.body ?? {};
    const out = store.issuePartialRefund({
      bookingId: existing.id,
      amountPaise: Math.round(Number(amountPaise) || 0),
      reason: String(reason || 'Manual partial refund'),
      actor: actorFromReq(req),
    });
    if ('error' in out) {
      res.status(out.status || 400).json({ error: out.error });
      return;
    }
    res.status(201).json(out);
  });

  app.post('/api/bookings/:id/release-deposit', requireAuth, (req: AuthedRequest, res) => {
    const existing = store.getBookingById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const isAdmin = req.auth!.role === 'SUPER_ADMIN';
    const isDealerHandover =
      DEALER_ROLES.includes(req.auth!.role) &&
      req.auth!.dealerId === existing.dealerId &&
      (req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes('perform_handover') || req.auth!.permissions.includes('view_finance'));
    if (!isAdmin && !isDealerHandover) {
      res.status(403).json({ error: 'Insufficient permission to settle security deposit.' });
      return;
    }
    const out = store.releaseDeposit({
      bookingId: existing.id,
      deductAmountPaise: Math.round(Number(req.body?.deductAmountPaise) || 0),
      reason: String(req.body?.reason || ''),
      actor: actorFromReq(req),
    });
    if ('error' in out) {
      res.status(out.status || 400).json({ error: out.error });
      return;
    }
    res.json({ booking: out });
  });

  // ---- Payment Verification & Webhook ----
  app.post('/api/payments/razorpay/verify', requireAuth, (req: AuthedRequest, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body ?? {};
    if (typeof razorpay_order_id !== 'string' || typeof razorpay_payment_id !== 'string' || typeof razorpay_signature !== 'string') {
      res.status(400).json({ error: 'Missing verification fields.' });
      return;
    }
    if (!paymentProvider.isLiveConfigured()) {
      res.status(400).json({ error: 'Live payment verification is not configured in sandbox mode.' });
      return;
    }
    const tx = store.getPaymentTransactionByOrderId(razorpay_order_id);
    if (!tx) {
      res.status(404).json({ error: 'Payment order not found.' });
      return;
    }
    if (tx.customerId !== req.auth!.sub && req.auth!.role !== 'SUPER_ADMIN') {
      res.status(403).json({ error: 'You do not have permission to verify this payment order.' });
      return;
    }
    if (store.isPaymentIdUsedElsewhere(razorpay_payment_id, tx.bookingId)) {
      res.status(409).json({ error: 'This payment ID is already associated with another booking.' });
      return;
    }
    if (!paymentProvider.verifyCheckoutSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature)) {
      res.status(400).json({ error: 'Payment signature verification failed.' });
      return;
    }
    const outcome = store.processPaymentWebhookEvent({
      eventId: `verify_${razorpay_payment_id}`,
      eventType: 'payment.captured',
      orderId: razorpay_order_id,
      paymentId: razorpay_payment_id,
      amountPaise: tx.amountPaise,
    });
    if (outcome.error) {
      res.status(409).json({ error: outcome.error });
      return;
    }
    res.json({ verified: true, ...outcome });
  });

  app.post('/api/payments/razorpay/webhook', (req: AuthedRequest, res) => {
    const signature = req.headers['x-razorpay-signature'];
    const rawBody = req.rawBody || JSON.stringify(req.body ?? {});
    if (typeof signature !== 'string' || !paymentProvider.verifyWebhookSignature(rawBody, signature)) {
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }
    const eventId =
      (typeof req.headers['x-razorpay-event-id'] === 'string' && req.headers['x-razorpay-event-id']) ||
      (typeof req.body?.id === 'string' && req.body.id) ||
      '';
    const eventName = req.body?.event;
    if (eventName === 'refund.processed' || eventName === 'refund.failed') {
      const refundEntity = req.body?.payload?.refund?.entity;
      if (!eventId || !refundEntity?.id || !refundEntity?.payment_id) {
        res.status(400).json({ error: 'Malformed refund webhook payload.' });
        return;
      }
      const result = store.processRefundWebhookEvent({
        eventId,
        eventType: eventName,
        paymentId: refundEntity.payment_id,
        refundId: refundEntity.id,
        amountPaise: typeof refundEntity.amount === 'number' ? refundEntity.amount : undefined,
      });
      res.json({ received: true, ...result });
      return;
    }
    const entity = req.body?.payload?.payment?.entity;
    if (!eventId || !entity?.order_id || !entity?.id) {
      res.status(400).json({ error: 'Malformed webhook payload.' });
      return;
    }
    if (eventName !== 'payment.captured' && eventName !== 'payment.failed') {
      res.json({ ignored: true, event: eventName });
      return;
    }
    const result = store.processPaymentWebhookEvent({
      eventId,
      eventType: eventName,
      orderId: entity.order_id,
      paymentId: entity.id,
      amountPaise: typeof entity.amount === 'number' ? entity.amount : undefined,
    });
    if (result.error) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ received: true, ...result });
  });

  // ---- Manual UPI Payment Workflow ----
  app.post('/api/bookings/:id/upi-submit', requireAuth, (req: AuthedRequest, res) => {
    const { upiUtr, proofMediaId, notes } = req.body ?? {};
    if (typeof upiUtr !== 'string' || !upiUtr.trim()) {
      res.status(400).json({ error: 'UPI UTR / transaction reference is required.' });
      return;
    }
    if (proofMediaId !== undefined && proofMediaId !== null) {
      if (typeof proofMediaId !== 'string' || !store.getStoredMediaById(proofMediaId)) {
        res.status(400).json({ error: 'Referenced payment proof media not found.' });
        return;
      }
    }
    const out = store.submitManualUpiPayment({
      bookingId: req.params.id,
      customerId: req.auth!.sub,
      upiUtr,
      proofMediaId: typeof proofMediaId === 'string' ? proofMediaId : null,
      notes: typeof notes === 'string' ? notes : undefined,
    });
    if ('error' in out) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.status(201).json(out);
  });

  app.get('/api/payments/upi/submissions', requireAuth, (req: AuthedRequest, res) => {
    if (req.auth!.role === 'SUPER_ADMIN') {
      res.json({ submissions: store.listManualUpiSubmissions() });
      return;
    }
    if (DEALER_ROLES.includes(req.auth!.role)) {
      if (req.auth!.role !== 'DEALER_OWNER' && !req.auth!.permissions.includes('view_finance')) {
        res.status(403).json({ error: 'Missing required permission: view_finance.' });
        return;
      }
      res.json({ submissions: store.listManualUpiSubmissions({ dealerId: req.auth!.dealerId! }) });
      return;
    }
    res.json({ submissions: store.listManualUpiSubmissions({ customerId: req.auth!.sub }) });
  });

  app.post('/api/payments/upi/:submissionId/review', requireAuth, (req: AuthedRequest, res) => {
    const sub = store.listManualUpiSubmissions().find((s) => s.id === req.params.submissionId);
    if (!sub) {
      res.status(404).json({ error: 'UPI payment submission not found.' });
      return;
    }
    const isAdmin = req.auth!.role === 'SUPER_ADMIN';
    const settings = store.getSettings();
    const isDealerAllowed =
      settings.manualUpi?.allowDealerVerification &&
      DEALER_ROLES.includes(req.auth!.role) &&
      req.auth!.dealerId === sub.dealerId &&
      (req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes('view_finance'));
    if (!isAdmin && !isDealerAllowed) {
      res.status(403).json({ error: 'You do not have permission to verify or reject manual UPI payments.' });
      return;
    }
    const { decision, reason } = req.body ?? {};
    if (decision !== 'verify' && decision !== 'reject') {
      res.status(400).json({ error: 'Decision must be "verify" or "reject".' });
      return;
    }
    const out = store.reviewManualUpiPayment({
      submissionId: sub.id,
      decision,
      reason: typeof reason === 'string' ? reason : undefined,
      actor: actorFromReq(req),
    });
    if ('error' in out) {
      res.status(out.status).json({ error: out.error });
      return;
    }
    res.json(out);
  });

  // ---- Dealer Scoped API ----
  app.get('/api/dealer/overview', requireDealer, (req: AuthedRequest, res) => {
    const dealerId = req.auth!.dealerId!;
    const revealFinance = req.auth!.role === 'DEALER_OWNER' || req.auth!.permissions.includes('view_finance');
    const dealer = store.getDealerById(dealerId, revealFinance);
    const overview = store.getDealerOverview(dealerId);
    if (!dealer || !overview) {
      res.status(404).json({ error: 'Dealer not found.' });
      return;
    }
    const assignedCities = store.getAssignedCityIdsForDealer(dealerId).map((id) => store.getCityById(id)).filter((x): x is NonNullable<typeof x> => Boolean(x));
    res.json({ dealer, overview, assignedCities });
  });

  app.get('/api/dealer/vehicles', requireDealer, (req: AuthedRequest, res) => {
    res.json({ vehicles: store.listVehiclesForDealer(req.auth!.dealerId!, typeof req.query.cityId === 'string' ? req.query.cityId : undefined) });
  });

  app.post('/api/dealer/vehicles', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    if (typeof body.make !== 'string' || body.make.trim().length < 2 || typeof body.model !== 'string' || !body.model.trim()) {
      res.status(400).json({ error: 'Vehicle make and model are required.' });
      return;
    }
    if (!VALID_CATEGORIES.includes(body.category)) {
      res.status(400).json({ error: 'Invalid vehicle category.' });
      return;
    }
    const dailyRatePaise = Number(body.dailyRatePaise);
    if (!Number.isInteger(dailyRatePaise) || dailyRatePaise < 50000 || dailyRatePaise > 10000000) {
      res.status(400).json({ error: 'Daily rate must be between ₹500 and ₹1,00,000.' });
      return;
    }
    if (!isSafeImageUrl(body.imageUrl)) {
      res.status(400).json({ error: 'Invalid image URL.' });
      return;
    }
    const out = store.createVehicle(
      req.auth!.dealerId!,
      {
        cityId: String(body.cityId || ''),
        make: body.make.trim(),
        model: body.model.trim(),
        year: Math.min(2027, Math.max(2015, Number(body.year) || 2025)),
        category: body.category,
        dailyRatePaise,
        securityDepositPaise: Number.isInteger(Number(body.securityDepositPaise)) ? Number(body.securityDepositPaise) : store.getSettings().defaultSecurityDepositPaise,
        deliveryAvailable: Boolean(body.deliveryAvailable),
        deliveryFeePaise: Number.isInteger(Number(body.deliveryFeePaise)) ? Number(body.deliveryFeePaise) : store.getSettings().defaultDeliveryFeePaise,
        seats: Math.min(12, Math.max(2, Number(body.seats) || 5)),
        bags: Math.min(10, Math.max(1, Number(body.bags) || 3)),
        transmission: VALID_TRANSMISSIONS.includes(body.transmission) ? body.transmission : 'Automatic',
        fuelType: VALID_FUELS.includes(body.fuelType) ? body.fuelType : 'Petrol',
        efficiencyLabel: typeof body.efficiencyLabel === 'string' && body.efficiencyLabel.trim() ? body.efficiencyLabel.trim() : '18.5 km/l',
        registrationNumber: typeof body.registrationNumber === 'string' && body.registrationNumber.trim() ? body.registrationNumber.trim().toUpperCase() : 'KL-07-DH-0001',
        odometerKm: Math.max(0, Number(body.odometerKm) || 1000),
        rating: 4.8,
        tripCount: 0,
        status: VALID_VEHICLE_STATUSES.includes(body.status) ? body.status : 'available',
        imageUrl: typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '',
        pickupLocation: typeof body.pickupLocation === 'string' && body.pickupLocation.trim() ? body.pickupLocation.trim() : 'Main City Hub',
        description: typeof body.description === 'string' && body.description.trim() ? body.description.trim() : 'Dealer-maintained vehicle.',
        features: Array.isArray(body.features) && body.features.length > 0 ? body.features.slice(0, 8) : ['FASTag ready', 'Air conditioning', 'Rear camera'],
        featured: Boolean(body.featured),
      },
      actorFromReq(req)
    );
    if ('error' in out) {
      res.status(out.status || 400).json({ error: out.error });
      return;
    }
    res.status(201).json({ vehicle: out });
  });

  app.put('/api/dealer/vehicles/:id', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const existing = store.getVehicleById(req.params.id);
    if (!existing) { res.status(404).json({ error: 'Vehicle not found.' }); return; }
    if (existing.dealerId !== req.auth!.dealerId) { res.status(403).json({ error: 'Cannot modify another dealer vehicle.' }); return; }
    const body = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (VALID_VEHICLE_STATUSES.includes(body.status)) patch.status = body.status;
    if (Number.isInteger(Number(body.dailyRatePaise)) && Number(body.dailyRatePaise) >= 50000) patch.dailyRatePaise = Number(body.dailyRatePaise);
    if (Number.isInteger(Number(body.securityDepositPaise)) && Number(body.securityDepositPaise) >= 0) patch.securityDepositPaise = Number(body.securityDepositPaise);
    if (typeof body.pickupLocation === 'string' && body.pickupLocation.trim()) patch.pickupLocation = body.pickupLocation.trim();
    if (typeof body.featured === 'boolean') patch.featured = body.featured;
    if (typeof body.cityId === 'string') {
      if (!store.getAssignedCityIdsForDealer(req.auth!.dealerId!).includes(body.cityId)) {
        res.status(403).json({ error: 'Target city is not assigned to your dealer account.' });
        return;
      }
      patch.cityId = body.cityId;
    }
    res.json({ vehicle: store.updateVehicle(existing.id, patch, actorFromReq(req)) });
  });

  app.post('/api/dealer/vehicles/:id/block-dates', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const existing = store.getVehicleById(req.params.id);
    if (!existing) { res.status(404).json({ error: 'Vehicle not found.' }); return; }
    if (existing.dealerId !== req.auth!.dealerId) { res.status(403).json({ error: 'Access denied.' }); return; }
    const { startDate, endDate, reason } = req.body ?? {};
    if (typeof startDate !== 'string' || typeof endDate !== 'string' || endDate < startDate) {
      res.status(400).json({ error: 'Valid start and end dates are required.' });
      return;
    }
    res.json({ vehicle: store.blockVehicleDates(existing.id, startDate, endDate, String(reason || 'Maintenance')) });
  });

  app.post('/api/dealer/vehicles/:id/documents', requireDealerPerm('manage_fleet'), uploadLimiter, (req: AuthedRequest, res) => {
    const existing = store.getVehicleById(req.params.id);
    if (!existing) { res.status(404).json({ error: 'Vehicle not found.' }); return; }
    if (existing.dealerId !== req.auth!.dealerId) { res.status(403).json({ error: 'Access denied.' }); return; }
    const { docType, documentNumber, expiryDate, fileDataUrl, mimeType } = req.body ?? {};
    if (!VALID_VEHICLE_DOC_TYPES.includes(docType)) {
      res.status(400).json({ error: 'Invalid vehicle document type.' });
      return;
    }
    if (typeof expiryDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
      res.status(400).json({ error: 'Valid expiry date (YYYY-MM-DD) is required.' });
      return;
    }
    let storageKey: string | null = null;
    let savedMime: string | null = null;
    if (typeof fileDataUrl === 'string' && fileDataUrl.length > 20) {
      const saved = saveSecureUpload(store.uploadsDir, fileDataUrl, typeof mimeType === 'string' ? mimeType : undefined);
      if ('error' in saved) {
        res.status(400).json({ error: saved.error });
        return;
      }
      storageKey = saved.storageKey;
      savedMime = saved.mimeType;
    }
    const doc = store.upsertVehicleDocument({
      vehicleId: existing.id,
      dealerId: existing.dealerId,
      docType,
      documentNumber: String(documentNumber || `${existing.registrationNumber}-${docType.toUpperCase()}`),
      expiryDate,
      storageKey,
      mimeType: savedMime,
      actor: actorFromReq(req),
    });
    res.status(201).json({ document: doc, vehicle: store.getVehicleById(existing.id, true) });
  });

  app.get('/api/dealer/vehicles/:id/maintenance', requireDealer, (req: AuthedRequest, res) => {
    const existing = store.getVehicleById(req.params.id);
    if (!existing) { res.status(404).json({ error: 'Vehicle not found.' }); return; }
    if (existing.dealerId !== req.auth!.dealerId) { res.status(403).json({ error: 'Access denied.' }); return; }
    res.json({ logs: store.listVehicleMaintenance(existing.id) });
  });

  app.post('/api/dealer/vehicles/:id/maintenance', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const existing = store.getVehicleById(req.params.id);
    if (!existing) { res.status(404).json({ error: 'Vehicle not found.' }); return; }
    if (existing.dealerId !== req.auth!.dealerId) { res.status(403).json({ error: 'Access denied.' }); return; }
    const { type, summary, odometerKm, costPaise, nextDueDate } = req.body ?? {};
    if (!VALID_MAINTENANCE_TYPES.includes(type) || typeof summary !== 'string' || !summary.trim()) {
      res.status(400).json({ error: 'Valid type and summary required.' });
      return;
    }
    const log = store.addVehicleMaintenance({
      vehicleId: existing.id,
      dealerId: existing.dealerId,
      type,
      summary,
      odometerKm: Math.max(0, Number(odometerKm) || existing.odometerKm),
      costPaise: Math.max(0, Math.round(Number(costPaise) || 0)),
      performedBy: actorFromReq(req).name,
      nextDueDate: typeof nextDueDate === 'string' && nextDueDate ? nextDueDate : null,
    });
    res.status(201).json({ log });
  });

  app.delete('/api/dealer/vehicles/:id', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const existing = store.getVehicleById(req.params.id);
    if (!existing) { res.status(404).json({ error: 'Vehicle not found.' }); return; }
    if (existing.dealerId !== req.auth!.dealerId) { res.status(403).json({ error: 'Access denied.' }); return; }
    const out = store.deleteVehicle(existing.id, actorFromReq(req));
    if (!out.deleted) { res.status(400).json({ error: out.reason || 'Unable to delete vehicle.' }); return; }
    res.json({ deleted: true });
  });

  app.get('/api/dealer/bookings', requireDealer, (req: AuthedRequest, res) => {
    res.json({ bookings: store.listBookingsForDealer(req.auth!.dealerId!, typeof req.query.cityId === 'string' ? req.query.cityId : undefined) });
  });

  app.get('/api/dealer/customers', requireDealer, (req: AuthedRequest, res) => {
    res.json({ customers: store.listCustomersForDealer(req.auth!.dealerId!) });
  });

  app.get('/api/dealer/kyc', requireDealerPerm('verify_customers'), (req: AuthedRequest, res) => {
    res.json({ documents: store.listCustomerDocuments({ dealerId: req.auth!.dealerId! }) });
  });

  app.patch('/api/dealer/kyc/:docId', requireDealerPerm('verify_customers'), (req: AuthedRequest, res) => {
    const doc = store.getCustomerDocumentById(req.params.docId);
    if (!doc) { res.status(404).json({ error: 'Document not found.' }); return; }
    const linked = store.listBookingsForDealer(req.auth!.dealerId!).some((b) => b.customerId === doc.userId);
    if (!linked) { res.status(403).json({ error: 'Customer does not belong to your dealership bookings.' }); return; }
    const decision = req.body?.decision;
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be approved or rejected.' });
      return;
    }
    const updated = store.reviewCustomerDocument(doc.id, decision, String(req.body?.notes || ''), actorFromReq(req));
    res.json({ document: updated });
  });

  app.get('/api/dealer/finance', requireDealerPerm('view_finance'), (req: AuthedRequest, res) => {
    const dealerId = req.auth!.dealerId!;
    res.json({
      transactions: store.listTransactions(dealerId),
      refunds: store.listRefunds(dealerId),
      settlements: store.listSettlements(dealerId),
      ledger: store.listLedgerEntries(dealerId),
      invoices: store.listInvoices({ dealerId }),
      disputes: store.listDisputes(dealerId),
    });
  });

  app.get('/api/dealer/support/tickets', requireDealerPerm('handle_support'), (req: AuthedRequest, res) => {
    res.json({ tickets: store.listSupportTickets({ dealerId: req.auth!.dealerId! }) });
  });

  app.get('/api/dealer/staff', requireDealer, (req: AuthedRequest, res) => {
    res.json({ staff: store.listUsersByDealer(req.auth!.dealerId!) });
  });

  app.post('/api/dealer/staff', requireDealerPerm('manage_staff'), (req: AuthedRequest, res) => {
    const { name, email, password, role, phone, permissions } = req.body ?? {};
    if (role !== 'DEALER_ADMIN' && role !== 'DEALER_STAFF') {
      res.status(400).json({ error: 'Staff role must be DEALER_ADMIN or DEALER_STAFF.' });
      return;
    }
    if (typeof name !== 'string' || name.trim().length < 2 || !isValidEmail(email) || typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Name, valid email, and password (8+ chars) are required.' });
      return;
    }
    if (store.findUserByEmail(email)) {
      res.status(409).json({ error: 'Email is already registered.' });
      return;
    }
    const cleanPerms = Array.isArray(permissions)
      ? permissions.filter((p: unknown): p is DealerPermission => ALL_DEALER_PERMISSIONS.includes(p as DealerPermission))
      : DEFAULT_ROLE_PERMISSIONS[role as 'DEALER_ADMIN' | 'DEALER_STAFF'];
    const staffMember = store.createUser({
      name,
      email,
      passwordHash: hashPassword(password),
      role,
      dealerId: req.auth!.dealerId!,
      permissions: cleanPerms,
      phone: phone ? normalizeIndianPhone(String(phone)) : '',
    });
    store.addAudit({
      actorId: req.auth!.sub,
      actorName: actorFromReq(req).name,
      actorRole: req.auth!.role,
      action: 'STAFF_CREATED',
      entityType: 'staff',
      entityId: staffMember.id,
      summary: `Created ${role} account for ${staffMember.name}.`,
    });
    res.status(201).json({ staffMember: store.stripUserSecrets(staffMember) });
  });

  app.patch('/api/dealer/staff/:id', requireDealerPerm('manage_staff'), (req: AuthedRequest, res) => {
    const target = store.findUserById(req.params.id);
    if (!target || target.dealerId !== req.auth!.dealerId) {
      res.status(404).json({ error: 'Staff member not found.' });
      return;
    }
    if (target.role === 'DEALER_OWNER') {
      res.status(400).json({ error: 'Cannot suspend or modify dealer owner permissions.' });
      return;
    }
    const patch: Parameters<DriveHubStore['updateUser']>[1] = {};
    if (Array.isArray(req.body?.permissions)) {
      patch.permissions = req.body.permissions.filter((p: unknown): p is DealerPermission => ALL_DEALER_PERMISSIONS.includes(p as DealerPermission));
    }
    if (typeof req.body?.suspended === 'boolean') patch.suspended = req.body.suspended;
    const updated = store.updateUser(target.id, patch)!;
    store.addAudit({
      actorId: req.auth!.sub,
      actorName: actorFromReq(req).name,
      actorRole: req.auth!.role,
      action: patch.suspended ? 'STAFF_SUSPENDED' : 'STAFF_UPDATED',
      entityType: 'staff',
      entityId: target.id,
      summary: `Updated staff account ${target.name}.`,
    });
    res.json({ staffMember: store.stripUserSecrets(updated) });
  });

  app.put('/api/dealer/profile', requireDealerPerm('manage_staff'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const updated = store.updateDealer(
      req.auth!.dealerId!,
      {
        phone: typeof body.phone === 'string' ? normalizeIndianPhone(body.phone) : undefined,
        address: typeof body.address === 'string' ? body.address.trim() : undefined,
        pincode: typeof body.pincode === 'string' ? body.pincode.trim() : undefined,
        bankAccountSummary: typeof body.bankAccountSummary === 'string' ? body.bankAccountSummary.trim() : undefined,
        bankAccountNumber: typeof body.bankAccountNumber === 'string' && body.bankAccountNumber.trim() ? body.bankAccountNumber.trim() : undefined,
        bankIfsc: typeof body.bankIfsc === 'string' ? body.bankIfsc.trim().toUpperCase() : undefined,
      },
      actorFromReq(req)
    );
    res.json({ dealer: updated });
  });

  app.get('/api/dealer/offers', requireDealer, (req: AuthedRequest, res) => {
    res.json({ offers: store.listDealerOffers(req.auth!.dealerId!) });
  });

  app.post('/api/dealer/offers', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 4 || title.length > 160) {
      res.status(400).json({ error: 'Offer announcement text must be between 4 and 160 characters.' });
      return;
    }
    try {
      const offer = store.createDealerOffer(
        {
          dealerId: req.auth!.dealerId!,
          cityId: typeof body.cityId === 'string' ? body.cityId : null,
          title,
          badgeText: typeof body.badgeText === 'string' ? body.badgeText : 'OFFER',
          promoCode: typeof body.promoCode === 'string' ? body.promoCode : '',
          active: body.active !== false,
        },
        actorFromReq(req)
      );
      res.status(201).json({ offer });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create offer.' });
    }
  });

  app.patch('/api/dealer/offers/:id', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    try {
      const updated = store.updateDealerOffer(
        req.auth!.dealerId!,
        req.params.id,
        {
          cityId: typeof body.cityId === 'string' || body.cityId === null ? body.cityId : undefined,
          title: typeof body.title === 'string' ? body.title : undefined,
          badgeText: typeof body.badgeText === 'string' ? body.badgeText : undefined,
          promoCode: typeof body.promoCode === 'string' ? body.promoCode : undefined,
          active: typeof body.active === 'boolean' ? body.active : undefined,
        },
        actorFromReq(req)
      );
      if (!updated) {
        res.status(404).json({ error: 'Offer not found for your dealership.' });
        return;
      }
      res.json({ offer: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update offer.' });
    }
  });

  app.delete('/api/dealer/offers/:id', requireDealerPerm('manage_fleet'), (req: AuthedRequest, res) => {
    const ok = store.deleteDealerOffer(req.auth!.dealerId!, req.params.id, actorFromReq(req));
    if (!ok) {
      res.status(404).json({ error: 'Offer not found for your dealership.' });
      return;
    }
    res.json({ ok: true });
  });

  // ---- Super Admin Central API ----
  app.get('/api/admin/overview', requireSuperAdmin, (_req, res) => {
    res.json({ overview: store.getSuperAdminOverview() });
  });

  app.get('/api/admin/cities', requireSuperAdmin, (req, res) => {
    res.json({
      cities: store.listCities({
        state: typeof req.query.state === 'string' ? req.query.state : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        includeInactive: true,
      }),
    });
  });

  app.post('/api/admin/cities', requireSuperAdmin, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    if (typeof body.name !== 'string' || body.name.trim().length < 2 || typeof body.state !== 'string' || typeof body.stateCode !== 'string') {
      res.status(400).json({ error: 'City name, state, and state code are required.' });
      return;
    }
    const created = store.createCity({
      name: body.name,
      state: body.state,
      stateCode: body.stateCode,
      regionTag: typeof body.regionTag === 'string' ? body.regionTag : undefined,
      pickupInfo: typeof body.pickupInfo === 'string' ? body.pickupInfo : '',
      popular: Boolean(body.popular),
      status: body.status === 'inactive' ? 'inactive' : 'active',
      actor: actorFromReq(req),
    });
    if ('error' in created) { res.status(409).json({ error: created.error }); return; }
    res.status(201).json({ city: created });
  });

  app.put('/api/admin/cities/:id', requireSuperAdmin, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const updated = store.updateCity(
      req.params.id,
      {
        name: typeof body.name === 'string' ? body.name : undefined,
        state: typeof body.state === 'string' ? body.state : undefined,
        stateCode: typeof body.stateCode === 'string' ? body.stateCode : undefined,
        regionTag: typeof body.regionTag === 'string' ? body.regionTag : undefined,
        pickupInfo: typeof body.pickupInfo === 'string' ? body.pickupInfo : undefined,
        status: body.status === 'active' || body.status === 'inactive' ? body.status : undefined,
        popular: typeof body.popular === 'boolean' ? body.popular : undefined,
      },
      actorFromReq(req)
    );
    if (!updated) { res.status(404).json({ error: 'City not found.' }); return; }
    res.json({ city: updated });
  });

  app.get('/api/admin/dealers', requireSuperAdmin, (_req, res) => {
    res.json({ dealers: store.listDealers(true) });
  });

  app.patch('/api/admin/dealers/:id', requireSuperAdmin, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const patch: Parameters<DriveHubStore['updateDealer']>[1] = {};
    if (VALID_DEALER_STATUSES.includes(body.status)) patch.status = body.status;
    if (typeof body.verified === 'boolean') patch.verified = body.verified;
    if (body.commissionRateBps === null || (Number.isInteger(Number(body.commissionRateBps)) && Number(body.commissionRateBps) >= 0 && Number(body.commissionRateBps) <= 5000)) {
      patch.commissionRateBps = body.commissionRateBps === null ? null : Number(body.commissionRateBps);
    }
    const updated = store.updateDealer(req.params.id, patch, actorFromReq(req));
    if (!updated) { res.status(404).json({ error: 'Dealer not found.' }); return; }
    res.json({ dealer: updated });
  });

  app.patch('/api/admin/dealers/:id/documents/:docId', requireSuperAdmin, (req: AuthedRequest, res) => {
    const updated = store.verifyDealerDocument(req.params.id, req.params.docId, Boolean(req.body?.verified), actorFromReq(req));
    if (!updated) { res.status(404).json({ error: 'Dealer or document not found.' }); return; }
    res.json({ dealer: updated });
  });

  app.get('/api/admin/assignments', requireSuperAdmin, (req, res) => {
    res.json({
      assignments: store.listCityAssignments({
        cityId: typeof req.query.cityId === 'string' ? req.query.cityId : undefined,
        dealerId: typeof req.query.dealerId === 'string' ? req.query.dealerId : undefined,
        includeEnded: req.query.includeEnded !== 'false',
      }),
    });
  });

  app.post('/api/admin/assignments', requireSuperAdmin, (req: AuthedRequest, res) => {
    const { cityId, dealerId, reason } = req.body ?? {};
    if (typeof cityId !== 'string' || typeof dealerId !== 'string') {
      res.status(400).json({ error: 'cityId and dealerId are required.' });
      return;
    }
    const result = store.assignDealerToCity({ cityId, dealerId, reason: typeof reason === 'string' ? reason : 'Assigned by Super Admin', actor: actorFromReq(req) });
    if ('error' in result) { res.status(result.status || 400).json({ error: result.error }); return; }
    res.status(201).json(result);
  });

  app.delete('/api/admin/assignments/:cityId', requireSuperAdmin, (req: AuthedRequest, res) => {
    const ended = store.endCityAssignment(req.params.cityId, typeof req.body?.reason === 'string' ? req.body.reason : 'Paused by Super Admin', actorFromReq(req));
    if (!ended) { res.status(404).json({ error: 'No active dealer assignment found.' }); return; }
    res.json({ ended });
  });

  app.get('/api/admin/bookings', requireSuperAdmin, (_req, res) => {
    res.json({ bookings: store.listAllBookings() });
  });

  app.get('/api/admin/kyc', requireSuperAdmin, (_req, res) => {
    res.json({ documents: store.listCustomerDocuments() });
  });

  app.patch('/api/admin/kyc/:docId', requireSuperAdmin, (req: AuthedRequest, res) => {
    const decision = req.body?.decision;
    if (decision !== 'approved' && decision !== 'rejected') {
      res.status(400).json({ error: 'Decision must be approved or rejected.' });
      return;
    }
    const updated = store.reviewCustomerDocument(req.params.docId, decision, String(req.body?.notes || ''), actorFromReq(req));
    if (!updated) { res.status(404).json({ error: 'Document not found.' }); return; }
    res.json({ document: updated });
  });

  app.get('/api/admin/compliance', requireSuperAdmin, (_req, res) => {
    store.refreshAllVehicleCompliance();
    const dealers = store.listDealers();
    const vehicles = dealers.flatMap((d) => store.listVehiclesForDealer(d.id));
    res.json({
      vehicles,
      incidents: store.listBookingIncidents(),
    });
  });

  app.get('/api/admin/support/tickets', requireSuperAdmin, (_req, res) => {
    res.json({ tickets: store.listSupportTickets() });
  });

  app.get('/api/admin/state-policies', requireSuperAdmin, (_req, res) => {
    res.json({ policies: store.listStatePolicies() });
  });

  app.put('/api/admin/state-policies/:code', requireSuperAdmin, (req: AuthedRequest, res) => {
    const updated = store.updateStatePolicy(req.params.code, req.body ?? {}, actorFromReq(req));
    if (!updated) { res.status(404).json({ error: 'State policy not found.' }); return; }
    res.json({ policy: updated });
  });

  app.get('/api/admin/finance', requireSuperAdmin, (_req, res) => {
    res.json({
      taxRules: store.listTaxRules(),
      settings: store.getSettings(),
      transactions: store.listTransactions(),
      refunds: store.listRefunds(),
      settlements: store.listSettlements(),
      ledger: store.listLedgerEntries(),
      invoices: store.listInvoices(),
      disputes: store.listDisputes(),
    });
  });

  app.post('/api/admin/disputes', requireSuperAdmin, (req: AuthedRequest, res) => {
    const { bookingId, reason, amountPaise } = req.body ?? {};
    const dispute = store.createDispute({ bookingId: String(bookingId || ''), reason: String(reason || 'Chargeback'), amountPaise: Number(amountPaise) || 0, actor: actorFromReq(req) });
    if (!dispute) { res.status(404).json({ error: 'Booking not found.' }); return; }
    res.status(201).json({ dispute });
  });

  app.patch('/api/admin/disputes/:id', requireSuperAdmin, (req: AuthedRequest, res) => {
    const status = req.body?.status as DisputeRecord['status'];
    if (!['open', 'under_review', 'won', 'lost', 'resolved'].includes(status)) {
      res.status(400).json({ error: 'Invalid dispute status.' });
      return;
    }
    const updated = store.resolveDispute(req.params.id, status, String(req.body?.notes || ''), actorFromReq(req));
    if (!updated) { res.status(404).json({ error: 'Dispute not found.' }); return; }
    res.json({ dispute: updated });
  });

  app.post('/api/admin/tax-rules', requireSuperAdmin, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    if (typeof body.name !== 'string' || !body.name.trim()) {
      res.status(400).json({ error: 'Tax rule name is required.' });
      return;
    }
    const rule = store.upsertTaxRule(
      {
        id: typeof body.id === 'string' ? body.id : undefined,
        name: body.name.trim(),
        serviceClassification: String(body.serviceClassification || 'SAC 996601'),
        stateCode: String(body.stateCode || 'ALL').toUpperCase(),
        vehicleCategory: body.vehicleCategory === 'ALL' || VALID_CATEGORIES.includes(body.vehicleCategory) ? body.vehicleCategory : 'ALL',
        cgstBps: Math.max(0, Math.min(2800, Number(body.cgstBps) || 0)),
        sgstBps: Math.max(0, Math.min(2800, Number(body.sgstBps) || 0)),
        igstBps: Math.max(0, Math.min(2800, Number(body.igstBps) || 0)),
        cessBps: Math.max(0, Math.min(2500, Number(body.cessBps) || 0)),
        effectiveFrom: typeof body.effectiveFrom === 'string' ? body.effectiveFrom : '2024-04-01',
        active: body.active !== false,
        notes: typeof body.notes === 'string' ? body.notes : '',
      },
      actorFromReq(req)
    );
    res.status(201).json({ rule });
  });

  app.put('/api/admin/settings', requireSuperAdmin, (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (Number.isInteger(Number(body.defaultCommissionBps)) && Number(body.defaultCommissionBps) >= 0 && Number(body.defaultCommissionBps) <= 5000) patch.defaultCommissionBps = Number(body.defaultCommissionBps);
    if (Number.isInteger(Number(body.defaultSecurityDepositPaise)) && Number(body.defaultSecurityDepositPaise) >= 0) patch.defaultSecurityDepositPaise = Number(body.defaultSecurityDepositPaise);
    if (Number.isInteger(Number(body.defaultDeliveryFeePaise)) && Number(body.defaultDeliveryFeePaise) >= 0) patch.defaultDeliveryFeePaise = Number(body.defaultDeliveryFeePaise);
    if (Number.isInteger(Number(body.lateReturnHourlyFeePaise)) && Number(body.lateReturnHourlyFeePaise) >= 0) patch.lateReturnHourlyFeePaise = Number(body.lateReturnHourlyFeePaise);
    if (Number.isInteger(Number(body.holdExpiryMinutes)) && Number(body.holdExpiryMinutes) >= 5 && Number(body.holdExpiryMinutes) <= 60) patch.holdExpiryMinutes = Number(body.holdExpiryMinutes);
    if (body.paymentProvider === 'razorpay' || body.paymentProvider === 'manual_upi' || body.paymentProvider === 'manual_sandbox') {
      patch.paymentProvider = body.paymentProvider;
    }
    if (typeof body.publicAdminPreview === 'boolean') {
      patch.publicAdminPreview = body.publicAdminPreview;
    }
    if (body.manualUpi && typeof body.manualUpi === 'object') {
      const currentUpi = store.getSettings().manualUpi;
      const upiId = typeof body.manualUpi.upiId === 'string' ? body.manualUpi.upiId.trim() : currentUpi.upiId;
      if (upiId && !/^[a-zA-Z0-9._-]{2,}@[a-zA-Z0-9.-]{2,}$/.test(upiId)) {
        res.status(400).json({ error: 'Invalid UPI ID format (expected handle@bank).' });
        return;
      }
      patch.manualUpi = {
        upiId,
        displayName:
          typeof body.manualUpi.displayName === 'string' && body.manualUpi.displayName.trim()
            ? body.manualUpi.displayName.trim().slice(0, 80)
            : currentUpi.displayName,
        instructions:
          typeof body.manualUpi.instructions === 'string'
            ? body.manualUpi.instructions.trim().slice(0, 300)
            : currentUpi.instructions,
        allowDealerVerification:
          typeof body.manualUpi.allowDealerVerification === 'boolean'
            ? body.manualUpi.allowDealerVerification
            : currentUpi.allowDealerVerification,
      };
    }
    res.json({ settings: store.updateSettings(patch, actorFromReq(req)) });
  });

  app.post('/api/admin/settlements', requireSuperAdmin, (req: AuthedRequest, res) => {
    const { dealerId, periodLabel, notes } = req.body ?? {};
    if (typeof dealerId !== 'string') { res.status(400).json({ error: 'dealerId is required.' }); return; }
    const out = store.createSettlement({ dealerId, periodLabel: String(periodLabel || 'Current Cycle'), notes: typeof notes === 'string' ? notes : '' }, actorFromReq(req));
    if ('error' in out) { res.status(404).json({ error: out.error }); return; }
    res.status(201).json({ settlement: out });
  });

  app.patch('/api/admin/settlements/:id', requireSuperAdmin, (req: AuthedRequest, res) => {
    const updated = store.markSettlementPaid(req.params.id, String(req.body?.referenceUtr || ''), actorFromReq(req));
    if (!updated) { res.status(404).json({ error: 'Settlement not found.' }); return; }
    res.json({ settlement: updated });
  });

  app.patch('/api/admin/refunds/:id', requireSuperAdmin, (req: AuthedRequest, res) => {
    const status = req.body?.status;
    if (status !== 'pending' && status !== 'processed' && status !== 'failed') {
      res.status(400).json({ error: 'Invalid refund status.' });
      return;
    }
    const updated = store.processRefundStatus(req.params.id, status, actorFromReq(req));
    if (!updated) { res.status(404).json({ error: 'Refund record not found.' }); return; }
    res.json({ refund: updated });
  });

  app.post('/api/admin/backup', requireSuperAdmin, (req: AuthedRequest, res) => {
    const snapshot = store.backupDatabase();
    store.addAudit({
      actorId: req.auth!.sub,
      actorName: actorFromReq(req).name,
      actorRole: req.auth!.role,
      action: 'DATABASE_BACKUP_CREATED',
      entityType: 'backup',
      entityId: snapshot.backupPath,
      summary: `Created SQLite backup snapshot (${snapshot.sizeBytes} bytes).`,
    });
    res.status(201).json({ backup: snapshot });
  });

  app.get('/api/admin/audit-logs', requireSuperAdmin, (_req, res) => {
    res.json({ logs: store.listAuditLogs() });
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Global error handler — logs redacted details and avoids leaking stack traces
  app.use((err: Error & { status?: number }, req: Request, res: Response, _next: NextFunction) => {
    const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
    const requestId = res.getHeader('X-Request-Id');
    logEvent('error', 'http.unhandled_error', {
      requestId,
      method: req.method,
      path: req.path,
      status,
      message: err?.message || 'Unexpected server error',
    });

    const webhookUrl = process.env.ERROR_WEBHOOK_URL?.trim();
    if (status >= 500 && webhookUrl) {
      try {
        const parsed = new URL(webhookUrl);
        const host = parsed.hostname.toLowerCase();
        const isPrivate =
          host === 'localhost' ||
          host === '0.0.0.0' ||
          host === '127.0.0.1' ||
          host === '::1' ||
          host === '169.254.169.254' ||
          host.startsWith('10.') ||
          host.startsWith('192.168.') ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
        if (parsed.protocol === 'https:' && !isPrivate) {
          fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              service: 'drivehub-api',
              environment: process.env.APP_ENV || process.env.NODE_ENV || 'production',
              requestId,
              method: req.method,
              path: req.path,
              status,
              error: err?.message || 'Unexpected server error',
              ts: new Date().toISOString(),
            }),
          }).catch(() => {});
        }
      } catch {
        // Ignore malformed monitoring webhook URL
      }
    }

    res.status(status).json({
      error: status >= 500 && isProd ? 'An unexpected server error occurred.' : err?.message || 'Request failed.',
      requestId,
    });
  });

  return app;
}

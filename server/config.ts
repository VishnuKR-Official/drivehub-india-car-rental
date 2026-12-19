import { isEncryptionKeyConfigured } from './security.ts';
import { isDealerEnvConfigured, isSmsConfigured, isSuperAdminEnvConfigured } from './auth.ts';

export type AppEnvironment = 'development' | 'staging' | 'production';

export interface ConfigValidationResult {
  appEnv: AppEnvironment;
  isProd: boolean;
  warnings: string[];
  errors: string[];
}

function isValidUrl(raw: string, requireHttps: boolean): boolean {
  try {
    const parsed = new URL(raw);
    if (requireHttps && parsed.protocol !== 'https:') return false;
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '169.254.169.254' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  );
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

export function isPushConfigured(): boolean {
  return Boolean(process.env.PUSH_PROVIDER_KEY?.trim());
}

export function validateEnvironment(): ConfigValidationResult {
  const rawAppEnv = (process.env.APP_ENV || process.env.NODE_ENV || 'development').trim().toLowerCase();
  const appEnv: AppEnvironment =
    rawAppEnv === 'production' || rawAppEnv === 'staging' || rawAppEnv === 'development'
      ? rawAppEnv
      : 'development';
  const isProd = process.env.NODE_ENV === 'production' || appEnv === 'production';

  const warnings: string[] = [];
  const errors: string[] = [];

  if (!['development', 'staging', 'production'].includes(rawAppEnv)) {
    warnings.push(`APP_ENV="${rawAppEnv}" is non-standard; defaulting to "development".`);
  }

  // Database configuration check: runtime uses node:sqlite WAL (DRIVEHUB_SQLITE_PATH)
  if (process.env.DATABASE_URL?.trim()) {
    warnings.push(
      'DATABASE_URL is set, but the active runtime uses embedded SQLite WAL (DRIVEHUB_SQLITE_PATH). DATABASE_URL is currently unused.'
    );
  }

  // TRUST_PROXY validation
  const trustProxy = process.env.TRUST_PROXY?.trim();
  if (trustProxy && !['true', 'false'].includes(trustProxy) && !/^\d+$/.test(trustProxy)) {
    errors.push('TRUST_PROXY must be "true", "false", or a non-negative integer hop count.');
  }

  // CORS allowlist validation
  const corsRaw = process.env.CORS_ALLOWED_ORIGINS?.trim();
  if (corsRaw) {
    const origins = corsRaw.split(',').map((s) => s.trim()).filter(Boolean);
    if (origins.includes('*')) {
      errors.push('CORS_ALLOWED_ORIGINS must never contain wildcard "*". Specify exact origins.');
    }
    for (const origin of origins) {
      if (origin !== '*' && !isValidUrl(origin, false)) {
        errors.push(`CORS_ALLOWED_ORIGINS contains an invalid origin URL: ${origin}`);
      }
    }
  }

  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && !isValidUrl(appUrl, isProd)) {
    warnings.push(
      isProd
        ? 'APP_URL should be a valid https:// origin in production.'
        : 'APP_URL is not a valid http(s):// URL.'
    );
  }

  // Payment provider validation
  const paymentProvider = (process.env.PAYMENT_PROVIDER || 'razorpay').trim().toLowerCase();
  if (paymentProvider !== 'razorpay' && paymentProvider !== 'manual_sandbox') {
    errors.push('PAYMENT_PROVIDER must be either "razorpay" or "manual_sandbox".');
  }
  if (paymentProvider === 'razorpay') {
    const rzpId = process.env.RAZORPAY_KEY_ID?.trim() || '';
    const rzpSecret = process.env.RAZORPAY_KEY_SECRET?.trim() || '';
    const rzpWebhook = process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || '';
    if ((rzpId && !rzpSecret) || (!rzpId && rzpSecret)) {
      errors.push('Both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET must be set together.');
    }
    if (rzpId && !/^rzp_(test|live)_[A-Za-z0-9]+$/.test(rzpId)) {
      warnings.push('RAZORPAY_KEY_ID does not match standard rzp_test_... or rzp_live_... format.');
    }
    if (rzpId && rzpSecret && !rzpWebhook) {
      warnings.push('RAZORPAY_WEBHOOK_SECRET is unset; Razorpay webhook signature verification will reject requests.');
    }
  }

  // SMTP partial configuration check
  const smtpHost = process.env.SMTP_HOST?.trim() || '';
  const smtpUser = process.env.SMTP_USER?.trim() || '';
  const smtpPass = process.env.SMTP_PASS?.trim() || '';
  if ((smtpHost || smtpUser || smtpPass) && !(smtpHost && smtpUser && smtpPass)) {
    warnings.push('Partial SMTP configuration detected; SMTP_HOST, SMTP_USER, and SMTP_PASS must all be set to enable email delivery.');
  }

  // ERROR_WEBHOOK_URL validation
  const errorWebhook = process.env.ERROR_WEBHOOK_URL?.trim();
  if (errorWebhook) {
    if (!isValidUrl(errorWebhook, true)) {
      warnings.push('ERROR_WEBHOOK_URL must be an https:// URL; monitoring webhook will be ignored.');
    } else if (isPrivateHost(new URL(errorWebhook).hostname)) {
      warnings.push('ERROR_WEBHOOK_URL points to a private/local host and will be blocked by SSRF protection.');
    }
  }

  // Mandatory production secrets (fail-fast so sessions/encryption never silently use ephemeral keys)
  const sessionSecret = process.env.SESSION_SECRET?.trim() || '';
  if (isProd) {
    if (sessionSecret.length < 32) {
      errors.push('SESSION_SECRET must be set and at least 32 characters in production.');
    }
    if (!isEncryptionKeyConfigured()) {
      errors.push('DOCUMENT_ENCRYPTION_KEY must be set and at least 16 characters in production.');
    }
    if (!corsRaw && !appUrl) {
      warnings.push('CORS_ALLOWED_ORIGINS and APP_URL are unset (cross-origin browser requests will be blocked).');
    }
    if (!isSuperAdminEnvConfigured()) {
      warnings.push('SUPER_ADMIN_PASSCODE is unset; Super Admin access relies on first-run claimed credentials.');
    }
    if (!isDealerEnvConfigured()) {
      warnings.push('DEALER_ADMIN_PASSCODE is unset; emergency dealer admin passcode login is disabled.');
    }
    if (!isSmsConfigured()) {
      warnings.push('SMS_PROVIDER_KEY is unset; mobile OTP and SMS alerts are running in sandbox/disabled mode.');
    }
    if (!isPushConfigured()) {
      warnings.push('PUSH_PROVIDER_KEY is unset; push notifications are in configuration-required mode.');
    }
  }

  return { appEnv, isProd, warnings, errors };
}

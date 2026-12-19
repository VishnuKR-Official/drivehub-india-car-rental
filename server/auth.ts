import crypto from 'crypto';
import type { DealerPermission, UserRole } from '../src/shared/types.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

const VALID_ROLES: UserRole[] = [
  'CUSTOMER',
  'DEALER_OWNER',
  'DEALER_ADMIN',
  'DEALER_STAFF',
  'SUPER_ADMIN',
];

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SECRET;
}

export const ACCESS_TOKEN_TTL_MS = 1000 * 60 * 30; // 30 minutes
export const REFRESH_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface TokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  dealerId: string | null;
  permissions: DealerPermission[];
  sid: string;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !password) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexKey, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function safeCompareStrings(input: string, expected: string): boolean {
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signToken(
  userId: string,
  email: string,
  role: UserRole,
  dealerId: string | null = null,
  permissions: DealerPermission[] = [],
  sessionId?: string
): string {
  const payload: TokenPayload = {
    sub: userId,
    email,
    role,
    dealerId,
    permissions,
    sid: sessionId || crypto.randomUUID(),
    exp: Date.now() + ACCESS_TOKEN_TTL_MS,
  };
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSigningSecret())
      .update(data)
      .digest('base64url');
    if (!safeCompareStrings(sig, expectedSig)) return null;

    const decoded = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as TokenPayload;
    if (!decoded.sub || !decoded.email || !decoded.role || typeof decoded.exp !== 'number') {
      return null;
    }
    if (decoded.exp < Date.now()) return null;
    if (!VALID_ROLES.includes(decoded.role)) return null;
    return {
      sub: decoded.sub,
      email: decoded.email,
      role: decoded.role,
      dealerId: typeof decoded.dealerId === 'string' ? decoded.dealerId : null,
      permissions: Array.isArray(decoded.permissions) ? decoded.permissions : [],
      sid: typeof decoded.sid === 'string' ? decoded.sid : '',
      exp: decoded.exp,
    };
  } catch {
    return null;
  }
}

export function isSuperAdminEnvConfigured(): boolean {
  return Boolean(process.env.SUPER_ADMIN_PASSCODE && process.env.SUPER_ADMIN_PASSCODE.trim().length > 0);
}

export function isDealerEnvConfigured(): boolean {
  return Boolean(process.env.DEALER_ADMIN_PASSCODE && process.env.DEALER_ADMIN_PASSCODE.trim().length > 0);
}

export function isSmsConfigured(): boolean {
  return Boolean(process.env.SMS_PROVIDER_KEY && process.env.SMS_PROVIDER_KEY.trim().length > 0);
}

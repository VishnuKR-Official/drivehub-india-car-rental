import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Request, Response, NextFunction } from 'express';

const EPHEMERAL_ENC_KEY = crypto.randomBytes(32);

function getEncryptionKey(): Buffer {
  const configured = process.env.DOCUMENT_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured, 'utf8').digest();
  }
  return EPHEMERAL_ENC_KEY;
}

export function isEncryptionKeyConfigured(): boolean {
  return Boolean(process.env.DOCUMENT_ENCRYPTION_KEY && process.env.DOCUMENT_ENCRYPTION_KEY.trim().length >= 16);
}

/**
 * Encrypts sensitive strings (DL number, document references, bank account numbers)
 * using AES-256-GCM. Output format: enc:v1:<iv>:<tag>:<ciphertext>
 */
export function encryptSensitive(plaintext: string): string {
  if (!plaintext) return '';
  if (plaintext.startsWith('enc:v1:')) return plaintext;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptSensitive(ciphertext: string): string {
  if (!ciphertext) return '';
  if (!ciphertext.startsWith('enc:v1:')) return ciphertext;
  try {
    const parts = ciphertext.split(':');
    if (parts.length !== 5) return '';
    const [, , ivB64, tagB64, dataB64] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(ivB64, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    return '[ENCRYPTED_UNREADABLE]';
  }
}

export function maskSecret(value: string, visibleEnd = 4): string {
  if (!value) return '';
  const clean = value.trim();
  if (clean.length <= visibleEnd) return '•'.repeat(clean.length);
  return `${'•'.repeat(Math.min(8, clean.length - visibleEnd))}${clean.slice(-visibleEnd)}`;
}

// ---- Indian format validation helpers ----
export function normalizeIndianPhone(input: string): string {
  const digits = input.replace(/[^\d]/g, '');
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    const d = digits.slice(2);
    return `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
  }
  return input.trim();
}

export function isValidIndianPhone(input: string): boolean {
  const digits = input.replace(/[^\d]/g, '');
  if (digits.length === 10) return /^[6-9]\d{9}$/.test(digits);
  if (digits.length === 12 && digits.startsWith('91')) return /^[6-9]\d{9}$/.test(digits.slice(2));
  return false;
}

export function isValidIndianPincode(pin: string): boolean {
  return /^[1-9]\d{5}$/.test(pin.trim());
}

export function isValidGSTIN(gstin: string): boolean {
  return !gstin || /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(gstin.trim().toUpperCase());
}

export function isValidPAN(pan: string): boolean {
  return !pan || /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan.trim().toUpperCase());
}

// ---- Secure file upload validation & confined storage ----
const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function matchesMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 4) return false;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'application/pdf') return buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46;
  if (mime === 'image/webp') {
    return buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export interface SaveUploadResult {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

export function saveSecureUpload(
  baseDir: string,
  dataUrlOrBase64: string,
  declaredMime?: string
): SaveUploadResult | { error: string } {
  let mime = declaredMime?.toLowerCase().trim() || '';
  let b64 = dataUrlOrBase64.trim();

  const dataUrlMatch = /^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/.exec(b64);
  if (dataUrlMatch) {
    mime = dataUrlMatch[1].toLowerCase();
    b64 = dataUrlMatch[2];
  }

  const ext = ALLOWED_MIME_EXT[mime];
  if (!ext) {
    return { error: 'Only JPEG, PNG, WebP, or PDF documents are allowed.' };
  }

  let buffer: Buffer;
  try {
    buffer = Buffer.from(b64, 'base64');
  } catch {
    return { error: 'Invalid base64 document payload.' };
  }

  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    return { error: 'File must be between 1 byte and 5 MB.' };
  }

  if (!matchesMagicBytes(buffer, mime)) {
    return { error: 'File contents do not match the declared file type.' };
  }

  const resolvedBase = path.resolve(baseDir);
  if (!fs.existsSync(resolvedBase)) {
    fs.mkdirSync(resolvedBase, { recursive: true });
  }

  const fileName = `${crypto.randomUUID()}${ext}`;
  const fullPath = path.resolve(resolvedBase, fileName);
  if (!fullPath.startsWith(resolvedBase + path.sep)) {
    return { error: 'Invalid storage path.' };
  }

  fs.writeFileSync(fullPath, buffer);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    storageKey: fileName,
    mimeType: mime,
    sizeBytes: buffer.length,
    sha256,
  };
}

export function readSecureUpload(baseDir: string, storageKey: string): Buffer | null {
  const safeName = path.basename(storageKey);
  if (!safeName || safeName !== storageKey) return null;
  const resolvedBase = path.resolve(baseDir);
  const fullPath = path.resolve(resolvedBase, safeName);
  if (!fullPath.startsWith(resolvedBase + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath);
}

export function deleteSecureUpload(baseDir: string, storageKey: string): void {
  const safeName = path.basename(storageKey);
  if (!safeName || safeName !== storageKey) return;
  const resolvedBase = path.resolve(baseDir);
  const fullPath = path.resolve(resolvedBase, safeName);
  if (!fullPath.startsWith(resolvedBase + path.sep)) return;
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}

// ---- Sliding-window in-memory rate limiter ----
export function createRateLimiter(options: { windowMs: number; maxRequests: number; keyPrefix: string }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'local';
    const key = `${options.keyPrefix}:${ip}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      if (buckets.size > 2000) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retrySec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({ error: `Too many requests. Please try again in ${retrySec}s.` });
      return;
    }

    existing.count += 1;
    next();
  };
}

// ---- Structured JSON logger (redacts sensitive keys) ----
const REDACT_KEYS = /password|passcode|token|secret|authorization|cookie|otp|aadhaar|licence|bank|pan|gstin|encryption|database_url|connectionString/i;

export function logEvent(level: 'info' | 'warn' | 'error', event: string, meta?: Record<string, unknown>): void {
  const safeMeta: Record<string, unknown> = {};
  if (meta) {
    for (const [k, v] of Object.entries(meta)) {
      safeMeta[k] = REDACT_KEYS.test(k) ? '[REDACTED]' : v;
    }
  }
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...safeMeta,
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

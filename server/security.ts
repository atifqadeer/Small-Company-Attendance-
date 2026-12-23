import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type {Request, Response} from 'express';
import ipaddr from 'ipaddr.js';

const BCRYPT_ROUNDS = 10;

// Ephemeral fallback key only when env var is not configured
const EPHEMERAL_KEY = crypto.randomBytes(32);

function getEncryptionKey(): Buffer {
  const configured =
    process.env.CREDENTIALS_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim();
  if (!configured) {
    return EPHEMERAL_KEY;
  }
  return crypto.createHash('sha256').update(configured).digest();
}

export function isEncryptionKeyConfigured(): boolean {
  return Boolean(
    process.env.CREDENTIALS_ENCRYPTION_KEY?.trim() ||
      process.env.SESSION_SECRET?.trim(),
  );
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(payload: string): string {
  if (!payload) return '';
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Stored credential format is invalid.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export interface SignedSessionPayload {
  sid: string;
  uid: string;
  role: 'admin' | 'employee';
  email: string;
  iat: number;
  exp: number;
}

function getSessionSigningKey(): Buffer {
  const configured =
    process.env.SESSION_SECRET?.trim() ||
    process.env.CREDENTIALS_ENCRYPTION_KEY?.trim();
  if (!configured) {
    return EPHEMERAL_KEY;
  }
  return crypto.createHash('sha256').update(`session:${configured}`).digest();
}

export function generateSessionToken(): {token: string; tokenHash: string} {
  const token = crypto.randomBytes(32).toString('base64url');
  return {token, tokenHash: hashToken(token)};
}

export function signSessionToken(payload: SignedSessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(`s1.${encoded}`)
    .digest('base64url');
  return `s1.${encoded}.${sig}`;
}

export function verifySignedSessionToken(token: string): SignedSessionPayload | null {
  if (!token.startsWith('s1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningKey())
    .update(`s1.${encoded}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SignedSessionPayload;
    if (
      !parsed ||
      typeof parsed.sid !== 'string' ||
      typeof parsed.uid !== 'string' ||
      (parsed.role !== 'admin' && parsed.role !== 'employee') ||
      typeof parsed.email !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export const SESSION_COOKIE_NAME = 'tm_session';
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  // Emit HttpOnly; Secure; SameSite=None; Partitioned directly so cookies work inside HTTPS iframe previews and browsers.
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export function normalizeIp(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '0.0.0.0';
  try {
    const parsed = ipaddr.parse(trimmed);
    if (parsed.kind() === 'ipv6' && (parsed as ipaddr.IPv6).isIPv4MappedAddress()) {
      return (parsed as ipaddr.IPv6).toIPv4Address().toString();
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

/**
 * Extract client IP securely based on TRUSTED_PROXY_COUNT.
 * Never blindly trusts the leftmost (client-spoofable) X-Forwarded-For entry.
 */
export function extractClientIp(req: Request): string {
  const proxyCountRaw = process.env.TRUSTED_PROXY_COUNT;
  const trustedProxyCount =
    proxyCountRaw !== undefined && /^\d+$/.test(proxyCountRaw)
      ? parseInt(proxyCountRaw, 10)
      : 1; // Default 1 for standard Cloud Run / Vercel reverse proxy

  const socketIp = req.socket?.remoteAddress || '127.0.0.1';
  if (trustedProxyCount === 0) {
    return normalizeIp(socketIp);
  }

  const xff = req.headers['x-forwarded-for'];
  if (!xff) {
    return normalizeIp(socketIp);
  }

  const xffValue = Array.isArray(xff) ? xff.join(',') : xff;
  const parts = xffValue
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return normalizeIp(socketIp);
  }

  // Pick from the right based on trusted proxy hops
  const idx = Math.max(0, parts.length - trustedProxyCount);
  return normalizeIp(parts[idx]);
}

export function isValidIpOrCidr(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    if (trimmed.includes('/')) {
      ipaddr.parseCIDR(trimmed);
    } else {
      ipaddr.parse(trimmed);
    }
    return true;
  } catch {
    return false;
  }
}

export function ipMatchesRule(clientIp: string, rule: string): boolean {
  try {
    const addr = ipaddr.parse(normalizeIp(clientIp));
    const trimmed = rule.trim();
    if (!trimmed) return false;
    if (trimmed.includes('/')) {
      const [network, prefix] = ipaddr.parseCIDR(trimmed);
      if (addr.kind() !== network.kind()) return false;
      return addr.match(network, prefix);
    }
    const target = ipaddr.parse(normalizeIp(trimmed));
    return addr.kind() === target.kind() && addr.toString() === target.toString();
  } catch {
    return false;
  }
}

export function isIpAuthorized(
  clientIp: string,
  allowedIps: string[],
  allowedCidrs: string[],
  officeLocationIps: string[],
): boolean {
  const rules = [...allowedIps, ...allowedCidrs, ...officeLocationIps]
    .map((r) => r.trim())
    .filter(Boolean);
  if (rules.length === 0) {
    return false;
  }
  return rules.some((rule) => ipMatchesRule(clientIp, rule));
}

export function isValidImageDataUrl(value: string): boolean {
  if (!value) return true;
  if (value.length > 2_200_000) return false; // ~1.6MB binary cap
  // Strictly allow raster image formats only (block SVG/HTML data URIs to avoid XSS)
  return /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(value);
}

export function sanitizeText(value: string, maxLength = 500): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}

export function csvEscape(value: string | number | boolean | null | undefined): string {
  const str = String(value ?? '');
  // Neutralize spreadsheet formula injection
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

// Verify CSRF origin / custom header on cookie-authenticated mutations
export function verifyCsrfForCookieAuth(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.headers.authorization?.startsWith('Bearer ')) return true; // bearer token auth isn't CSRF-prone
  if (req.headers['x-requested-with'] === 'TimeMark') return true;

  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(
      req.headers['x-forwarded-host'] || req.headers.host || '',
    )
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

// In-memory rate limiter + login lockout
interface RateBucket {
  count: number;
  resetAt: number;
}

const apiBuckets = new Map<string, RateBucket>();
const loginFailures = new Map<string, {count: number; lockedUntil: number; firstAttempt: number}>();

export function checkApiRateLimit(key: string, maxPerMinute = 240): boolean {
  const now = Date.now();
  const bucket = apiBuckets.get(key);
  if (!bucket || now > bucket.resetAt) {
    apiBuckets.set(key, {count: 1, resetAt: now + 60_000});
    return true;
  }
  if (bucket.count >= maxPerMinute) {
    return false;
  }
  bucket.count += 1;
  return true;
}

const MAX_LOGIN_FAILURES = 6;
const LOCKOUT_DURATION_MS = 10 * 60 * 1000;

export function isLoginLocked(key: string): {locked: boolean; remainingSeconds: number} {
  const record = loginFailures.get(key);
  if (!record) return {locked: false, remainingSeconds: 0};
  const now = Date.now();
  if (record.lockedUntil > now) {
    return {locked: true, remainingSeconds: Math.ceil((record.lockedUntil - now) / 1000)};
  }
  if (now - record.firstAttempt > LOCKOUT_DURATION_MS) {
    loginFailures.delete(key);
  }
  return {locked: false, remainingSeconds: 0};
}

export function recordLoginFailure(key: string): void {
  const now = Date.now();
  const record = loginFailures.get(key);
  if (!record || now - record.firstAttempt > LOCKOUT_DURATION_MS) {
    loginFailures.set(key, {count: 1, lockedUntil: 0, firstAttempt: now});
    return;
  }
  record.count += 1;
  if (record.count >= MAX_LOGIN_FAILURES) {
    record.lockedUntil = now + LOCKOUT_DURATION_MS;
  }
}

export function clearLoginFailures(key: string): void {
  loginFailures.delete(key);
}

// Per-employee punch lock to eliminate double-submission races
const activePunchLocks = new Set<string>();

export async function withPunchLock<T>(employeeId: string, fn: () => Promise<T>): Promise<T> {
  if (activePunchLocks.has(employeeId)) {
    throw new Error('Attendance request already in progress. Please wait.');
  }
  activePunchLocks.add(employeeId);
  try {
    return await fn();
  } finally {
    activePunchLocks.delete(employeeId);
  }
}

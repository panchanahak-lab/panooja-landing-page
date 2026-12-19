// api/_lib/totp.js - Zero-Dependency RFC 6238 TOTP (Google Authenticator / Authy) Helpers
import crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const usedTotpSteps = new Map();

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input) {
  const cleaned = String(input || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  if (!cleaned) return Buffer.alloc(0);

  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 character in TOTP secret.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(byteLength = 20) {
  return base32Encode(crypto.randomBytes(byteLength));
}

export function generateHotpCode(keyBuffer, counter, digits = 6) {
  const counterBuf = Buffer.alloc(8);
  const bigCounter = BigInt(counter);
  counterBuf.writeBigUInt64BE(bigCounter);

  const hmac = crypto.createHmac('sha1', keyBuffer).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export function generateTotpCode(base32Secret, { timeMs = Date.now(), stepSeconds = 30, digits = 6 } = {}) {
  const key = base32Decode(base32Secret);
  if (key.length === 0) {
    throw new Error('TOTP secret is empty.');
  }
  const counter = Math.floor(timeMs / 1000 / stepSeconds);
  return generateHotpCode(key, counter, digits);
}

export function verifyTotpCode(
  base32Secret,
  submittedCode,
  { timeMs = Date.now(), stepSeconds = 30, digits = 6, window = 1 } = {}
) {
  const normalizedCode = String(submittedCode || '').replace(/\s+/g, '');
  if (!new RegExp(`^\\d{${digits}}$`).test(normalizedCode)) {
    return { ok: false, step: null };
  }

  let key;
  try {
    key = base32Decode(base32Secret);
  } catch (e) {
    return { ok: false, step: null };
  }
  if (key.length === 0) {
    return { ok: false, step: null };
  }

  const currentStep = Math.floor(timeMs / 1000 / stepSeconds);
  const candidateBuf = Buffer.from(normalizedCode);

  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = generateHotpCode(key, step, digits);
    const expectedBuf = Buffer.from(expected);
    if (expectedBuf.length === candidateBuf.length && crypto.timingSafeEqual(expectedBuf, candidateBuf)) {
      return { ok: true, step };
    }
  }

  return { ok: false, step: null };
}

export function buildOtpAuthUri({ secret, accountName = 'owner@panooja.com', issuer = 'PANOOJA Admin' }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  const params = new URLSearchParams({
    secret: String(secret || '').replace(/[\s=-]+/g, '').toUpperCase(),
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30'
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function consumeTotpStep(step, { scope = 'admin', ttlMs = 120000 } = {}) {
  const now = Date.now();
  for (const [key, expiresAt] of usedTotpSteps.entries()) {
    if (expiresAt <= now) usedTotpSteps.delete(key);
  }
  const cacheKey = `${scope}:${step}`;
  if (usedTotpSteps.has(cacheKey)) {
    return false;
  }
  usedTotpSteps.set(cacheKey, now + ttlMs);
  return true;
}

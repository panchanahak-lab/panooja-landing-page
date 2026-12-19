// api/_lib/security.js - Shared CORS, Rate Limiting, Input Sanitization & Security Headers
import crypto from 'crypto';

export const ALLOWED_ORIGINS = new Set([
  'https://www.panooja.com',
  'https://panooja.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001'
]);

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com https://checkout.razorpay.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: https: http://localhost:3000 http://127.0.0.1:3000",
  "connect-src 'self' https://docs.google.com https://*.googleusercontent.com https://accounts.google.com https://oauth2.googleapis.com https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com",
  "frame-src 'self' https://accounts.google.com https://api.razorpay.com https://checkout.razorpay.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://wa.me",
  "frame-ancestors 'self'"
].join('; ');

export const STATIC_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com" "https://api.razorpay.com")',
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Content-Security-Policy': CONTENT_SECURITY_POLICY
};

export function applyStaticSecurityHeaders(res) {
  Object.entries(STATIC_SECURITY_HEADERS).forEach(([key, val]) => {
    res.setHeader(key, val);
  });
}

export function isAllowedOrigin(origin, req = null) {
  if (!origin || typeof origin !== 'string') return false;
  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  if (!normalizedOrigin) return false;
  if (ALLOWED_ORIGINS.has(normalizedOrigin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin)) {
    return true;
  }
  const reqHost = req && req.headers ? String(req.headers.host || '').trim() : '';
  if (reqHost && (normalizedOrigin === `http://${reqHost}` || normalizedOrigin === `https://${reqHost}`)) {
    return true;
  }
  if (process.env.VERCEL_URL && normalizedOrigin === `https://${process.env.VERCEL_URL}`) {
    return true;
  }
  return false;
}

/**
 * Enforces strict Origin allowlist instead of wildcard CORS.
 * Requests without an Origin header (e.g., same-origin SSR or server-side calls) pass normally.
 * Cross-origin requests from untrusted domains receive 403.
 */
export function applyApiCorsAndHeaders(req, res, allowedMethods = 'POST, OPTIONS') {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');

  const origin = req && req.headers ? req.headers.origin : '';
  if (origin) {
    if (!isAllowedOrigin(origin, req)) {
      res.status(403).json({ ok: false, error: 'Cross-origin request forbidden.' });
      return false;
    }
    res.setHeader('Access-Control-Allow-Origin', origin.trim().replace(/\/+$/, ''));
    res.setHeader('Access-Control-Allow-Methods', allowedMethods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Key');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }

  return true;
}

export function getClientIp(req) {
  const xff = req && req.headers ? req.headers['x-forwarded-for'] : '';
  if (typeof xff === 'string' && xff.trim()) {
    const firstHop = xff.split(',')[0].trim();
    if (firstHop) return firstHop.slice(0, 64);
  }
  const realIp = req && req.headers ? req.headers['x-real-ip'] : '';
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim().slice(0, 64);
  }
  const remote = req && req.socket ? req.socket.remoteAddress : '';
  return String(remote || 'unknown').slice(0, 64);
}

/**
 * Bounded per-IP sliding window rate limiter.
 */
export function createRateLimiter({ windowMs, maxRequests, maxBuckets = 5000 }) {
  const buckets = new Map();

  return function checkRateLimit(ip) {
    const key = String(ip || 'unknown').slice(0, 64);
    const now = Date.now();
    const prev = buckets.get(key) || [];
    const recent = prev.filter(ts => now - ts < windowMs);

    if (recent.length >= maxRequests) {
      buckets.set(key, recent);
      return false;
    }

    if (!buckets.has(key) && buckets.size >= maxBuckets) {
      // Evict stale entries first to prevent unbounded Map memory growth
      for (const [k, list] of buckets.entries()) {
        if (!list.some(ts => now - ts < windowMs)) {
          buckets.delete(k);
        }
        if (buckets.size < maxBuckets) break;
      }
      if (buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
    }

    recent.push(now);
    buckets.set(key, recent);
    return true;
  };
}

export function sanitizePlainText(val, maxLen = 200) {
  return String(val || '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export function getSessionSecret() {
  return (
    String(process.env.SESSION_SECRET || '').trim() ||
    String(process.env.FORM_SECRET || '').trim() ||
    String(process.env.ORDER_ADMIN_SECRET || '').trim() ||
    String(process.env.RAZORPAY_KEY_SECRET || '').trim() ||
    EPHEMERAL_SESSION_SECRET
  );
}

export function getConfiguredAdminSecret() {
  return (
    String(process.env.ORDER_ADMIN_SECRET || '').trim() ||
    String(process.env.ADMIN_PASSCODE || '').trim() ||
    String(process.env.FORM_SECRET || '').trim()
  );
}

export function safeCompareSecrets(provided, expected) {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

export function signToken(payload, ttlSeconds = 60 * 60 * 24 * 7) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const body = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!sig) return null;

  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.exp && Math.floor(Date.now() / 1000) > Number(parsed.exp)) {
      return null;
    }
    return parsed;
  } catch (e) {
    return null;
  }
}

export function parseCookies(req) {
  const header = req && req.headers ? req.headers.cookie : '';
  if (!header || typeof header !== 'string') return {};
  const cookies = {};
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch (e) {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

export function isHttpsRequest(req) {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') return true;
  const proto = req && req.headers ? req.headers['x-forwarded-proto'] : '';
  return String(proto || '').toLowerCase() === 'https';
}

export function buildSetCookie(name, value, { maxAge = 60 * 60 * 24 * 7, httpOnly = true, sameSite = 'Lax', path = '/', secure = false } = {}) {
  const parts = [`${name}=${encodeURIComponent(String(value || ''))}`, `Path=${path}`, `Max-Age=${Math.max(0, Math.floor(maxAge))}`, `SameSite=${sameSite}`];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function appendSetCookieHeader(res, cookieStr) {
  if (!res || !cookieStr) return;
  const existing = typeof res.getHeader === 'function' ? res.getHeader('Set-Cookie') : undefined;
  if (!existing) {
    res.setHeader('Set-Cookie', cookieStr);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [existing, cookieStr]);
  }
}

export function normalizeIndianPhoneDigits(val) {
  const digits = String(val || '').replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    const trimmed = digits.slice(2);
    return /^[6-9]\d{9}$/.test(trimmed) ? trimmed : '';
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    const trimmed = digits.slice(1);
    return /^[6-9]\d{9}$/.test(trimmed) ? trimmed : '';
  }
  return /^[6-9]\d{9}$/.test(digits) ? digits : '';
}

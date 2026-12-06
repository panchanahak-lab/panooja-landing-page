// api/_lib/security.js - Shared CORS, Rate Limiting, Input Sanitization & Security Headers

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

export function isAllowedOrigin(origin) {
  if (!origin || typeof origin !== 'string') return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (process.env.VERCEL_URL && origin === `https://${process.env.VERCEL_URL}`) {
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
    if (!isAllowedOrigin(origin)) {
      res.status(403).json({ ok: false, error: 'Cross-origin request forbidden.' });
      return false;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', allowedMethods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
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

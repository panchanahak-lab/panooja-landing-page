// api/orders.js - Customer Order Retrieval & Tracking Endpoint
import {
  applyApiCorsAndHeaders,
  appendSetCookieHeader,
  buildSetCookie,
  createRateLimiter,
  getClientIp,
  isHttpsRequest,
  normalizeIndianPhoneDigits,
  parseCookies,
  sanitizePlainText,
  signToken,
  verifyToken
} from './_lib/security.js';
import {
  findMatchingCustomerOrders,
  getOrderStorageDiagnostics,
  syncOrdersFromGoogleSheet
} from './_lib/order-tracking.js';

const checkOrdersRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 60
});

const CLIENT_SESSION_COOKIE = 'panooja_client_session';
const ORDER_TOKENS_COOKIE = 'panooja_order_tokens';
const LOOKUP_SESSION_COOKIE = 'panooja_lookup_session';

function readAuthorizedContext(req, bodyTokens = []) {
  const cookies = parseCookies(req);

  const clientSession = verifyToken(cookies[CLIENT_SESSION_COOKIE] || '');
  const verifiedSessionEmail =
    clientSession && clientSession.typ === 'client_session' && clientSession.verified && clientSession.email
      ? String(clientSession.email).toLowerCase()
      : '';

  let cookieOrderTokens = [];
  if (cookies[ORDER_TOKENS_COOKIE]) {
    try {
      const parsed = JSON.parse(cookies[ORDER_TOKENS_COOKIE]);
      if (Array.isArray(parsed)) cookieOrderTokens = parsed;
    } catch (e) {
      cookieOrderTokens = [];
    }
  }

  let lookupEmail = '';
  let lookupPhone = '';
  let lookupOrderId = '';
  const lookupSession = verifyToken(cookies[LOOKUP_SESSION_COOKIE] || '');
  if (lookupSession && lookupSession.typ === 'guest_lookup') {
    lookupEmail = String(lookupSession.email || '');
    lookupPhone = String(lookupSession.phone || '');
    lookupOrderId = String(lookupSession.order_id || '');
  }

  const combinedTokens = [
    ...cookieOrderTokens,
    ...(Array.isArray(bodyTokens) ? bodyTokens : [])
  ].slice(0, 40);

  return {
    verifiedSessionEmail,
    orderTokens: combinedTokens,
    lookupEmail,
    lookupPhone,
    lookupOrderId
  };
}

export default async function handler(req, res) {
  if (!applyApiCorsAndHeaders(req, res, 'GET, POST, OPTIONS')) {
    return;
  }

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  const clientIp = getClientIp(req);
  if (!checkOrdersRateLimit(clientIp)) {
    return res.status(429).json({
      ok: false,
      error: 'Too many order lookup attempts. Please wait a few minutes and try again.'
    });
  }

  try {
    let body = {};
    if (req.method === 'POST') {
      body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch (e) {
          return res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
        }
      }
      body = (body && typeof body === 'object' && !Array.isArray(body)) ? body : {};
    }

    const ctx = readAuthorizedContext(req, body.order_tokens);
    const bodyEmail = sanitizePlainText(body.email, 254).toLowerCase();
    const bodyPhone = normalizeIndianPhoneDigits(body.phone);
    const bodyOrderId = sanitizePlainText(body.order_id, 80);

    // If caller submitted lookup credentials (email + phone OR order_id + phone), validate clearly
    const hasExplicitLookupInput = Boolean(bodyEmail || body.phone || bodyOrderId);
    if (req.method === 'POST' && hasExplicitLookupInput && !ctx.verifiedSessionEmail) {
      if (!bodyPhone || (!bodyEmail && !bodyOrderId)) {
        return res.status(400).json({
          ok: false,
          error: 'Please enter a valid 10-digit mobile number along with your Email or Order ID.'
        });
      }
    }

    const activeLookupEmail = bodyEmail || ctx.lookupEmail;
    const activeLookupPhone = bodyPhone || ctx.lookupPhone;
    const activeLookupOrderId = bodyOrderId || ctx.lookupOrderId;

    await syncOrdersFromGoogleSheet({ force: false });

    const orders = findMatchingCustomerOrders({
      verifiedSessionEmail: ctx.verifiedSessionEmail,
      orderTokens: ctx.orderTokens,
      lookupEmail: activeLookupEmail,
      lookupPhone: activeLookupPhone,
      lookupOrderId: activeLookupOrderId
    });

    // If explicit phone-verified lookup matched at least one order, issue short-lived lookup session cookie
    if (req.method === 'POST' && bodyPhone && (bodyEmail || bodyOrderId) && orders.length > 0) {
      const lookupToken = signToken({
        typ: 'guest_lookup',
        email: bodyEmail,
        phone: bodyPhone,
        order_id: bodyOrderId
      }, 60 * 60 * 24);
      appendSetCookieHeader(
        res,
        buildSetCookie(LOOKUP_SESSION_COOKIE, lookupToken, {
          maxAge: 60 * 60 * 24,
          httpOnly: true,
          sameSite: 'Lax',
          path: '/',
          secure: isHttpsRequest(req)
        })
      );
    }

    const storage = getOrderStorageDiagnostics();
    const authorized = Boolean(
      ctx.verifiedSessionEmail ||
      (activeLookupPhone && (activeLookupEmail || activeLookupOrderId)) ||
      ctx.orderTokens.some(tok => verifyToken(tok))
    );

    return res.status(200).json({
      ok: true,
      authorized,
      verified_session: Boolean(ctx.verifiedSessionEmail),
      orders,
      storage_durable: storage.durable_disk || storage.sheet_sync_status === 'ok',
      sheet_sync_status: storage.sheet_sync_status
    });
  } catch (error) {
    console.error('Customer Orders API Error:', error);
    return res.status(500).json({
      ok: false,
      error: 'Unable to load orders right now. Please try again.'
    });
  }
}

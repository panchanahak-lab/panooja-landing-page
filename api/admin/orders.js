// api/admin/orders.js - Store Owner Order Tracking & Fulfillment Portal API
import {
  applyApiCorsAndHeaders,
  appendSetCookieHeader,
  buildSetCookie,
  createRateLimiter,
  getClientIp,
  getConfiguredAdminSecret,
  isHttpsRequest,
  parseCookies,
  safeCompareSecrets,
  sanitizePlainText,
  signToken,
  verifyToken
} from '../_lib/security.js';
import {
  ALL_FULFILLMENT_STATUSES,
  createManualOrderRecord,
  forwardOrderEventToWebhook,
  getAllOrdersSorted,
  getOrderStorageDiagnostics,
  syncOrdersFromGoogleSheet,
  updateOrderTracking
} from '../_lib/order-tracking.js';
import {
  buildOtpAuthUri,
  consumeTotpStep,
  generateTotpSecret,
  verifyTotpCode
} from '../_lib/totp.js';

const ADMIN_SESSION_COOKIE = 'panooja_admin_session';

const checkAdminRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 80
});

const checkAdminLoginRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 15
});

function parseJsonBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (e) {
      return { ok: false, error: 'Invalid JSON request body.' };
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: true, data: {} };
  }
  return { ok: true, data: body };
}

function isAdminAuthenticated(req, configuredSecret, { twoFactorEnabled = false } = {}) {
  if (!configuredSecret) return false;
  if (!twoFactorEnabled) {
    const headerKey = req && req.headers ? String(req.headers['x-admin-key'] || '').trim() : '';
    if (headerKey && safeCompareSecrets(headerKey, configuredSecret)) {
      return true;
    }
  }
  const cookies = parseCookies(req);
  const token = cookies[ADMIN_SESSION_COOKIE] || '';
  const payload = verifyToken(token);
  return Boolean(payload && payload.typ === 'admin_session');
}

export default async function handler(req, res) {
  if (!applyApiCorsAndHeaders(req, res, 'GET, POST, PATCH, OPTIONS')) {
    return;
  }

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const clientIp = getClientIp(req);
  if (!checkAdminRateLimit(clientIp)) {
    return res.status(429).json({
      ok: false,
      error: 'Too many requests. Please wait a few minutes and try again.'
    });
  }

  const configuredSecret = getConfiguredAdminSecret();
  const configuredTotpSecret = String(process.env.ORDER_ADMIN_TOTP_SECRET || '').trim();
  const twoFactorEnabled = Boolean(configuredTotpSecret);

  try {
    if (req.method === 'POST') {
      const parsed = parseJsonBody(req);
      if (!parsed.ok) {
        return res.status(400).json({ ok: false, error: parsed.error });
      }
      const body = parsed.data;
      const action = sanitizePlainText(body.action, 40).toLowerCase();

      if (action === 'logout') {
        appendSetCookieHeader(
          res,
          buildSetCookie(ADMIN_SESSION_COOKIE, '', {
            maxAge: 0,
            httpOnly: true,
            sameSite: 'Lax',
            path: '/',
            secure: isHttpsRequest(req)
          })
        );
        return res.status(200).json({ ok: true, authenticated: false });
      }

      if (!configuredSecret) {
        return res.status(503).json({
          ok: false,
          code: 'ADMIN_NOT_CONFIGURED',
          error: 'Owner passcode is not configured yet. Add ORDER_ADMIN_SECRET (or FORM_SECRET) in your environment variables.'
        });
      }

      if (action === 'login') {
        if (!checkAdminLoginRateLimit(clientIp)) {
          return res.status(429).json({
            ok: false,
            error: 'Too many sign-in attempts. Please wait 15 minutes and try again.'
          });
        }
        const provided = String(body.passcode || '').trim();
        if (!safeCompareSecrets(provided, configuredSecret)) {
          return res.status(401).json({
            ok: false,
            two_factor_required: twoFactorEnabled,
            error: 'Incorrect owner passcode. Please try again.'
          });
        }

        if (twoFactorEnabled) {
          const totpCode = String(body.totp_code || '').trim();
          if (!totpCode) {
            return res.status(401).json({
              ok: false,
              two_factor_required: true,
              error: 'Enter the 6-digit code from Google Authenticator.'
            });
          }
          const totpCheck = verifyTotpCode(configuredTotpSecret, totpCode, { window: 1 });
          if (!totpCheck.ok) {
            return res.status(401).json({
              ok: false,
              two_factor_required: true,
              error: 'Invalid or expired 6-digit authenticator code.'
            });
          }
          if (!consumeTotpStep(totpCheck.step, { scope: 'admin_login' })) {
            return res.status(401).json({
              ok: false,
              two_factor_required: true,
              error: 'That 6-digit code was already used. Wait for the next code and try again.'
            });
          }
        }

        const sessionToken = signToken({ typ: 'admin_session' }, 60 * 60 * 12);
        appendSetCookieHeader(
          res,
          buildSetCookie(ADMIN_SESSION_COOKIE, sessionToken, {
            maxAge: 60 * 60 * 12,
            httpOnly: true,
            sameSite: 'Lax',
            path: '/',
            secure: isHttpsRequest(req)
          })
        );

        return res.status(200).json({
          ok: true,
          authenticated: true,
          two_factor_enabled: twoFactorEnabled,
          storage: getOrderStorageDiagnostics(),
          allowed_statuses: ALL_FULFILLMENT_STATUSES
        });
      }

      if (!isAdminAuthenticated(req, configuredSecret, { twoFactorEnabled })) {
        return res.status(401).json({
          ok: false,
          two_factor_required: twoFactorEnabled,
          error: 'Owner authentication required.'
        });
      }

      if (action === 'generate_2fa_setup') {
        const secret = generateTotpSecret(20);
        const otpauthUri = buildOtpAuthUri({
          secret,
          accountName: 'owner@panooja.com',
          issuer: 'PANOOJA Admin'
        });
        const setupToken = signToken({ typ: 'totp_setup', sec: secret }, 600);
        return res.status(200).json({
          ok: true,
          secret,
          otpauth_uri: otpauthUri,
          setup_token: setupToken
        });
      }

      if (action === 'verify_2fa_setup') {
        const setupToken = String(body.setup_token || '').trim();
        const totpCode = String(body.totp_code || '').trim();
        const parsedSetup = verifyToken(setupToken);
        if (!parsedSetup || parsedSetup.typ !== 'totp_setup' || !parsedSetup.sec) {
          return res.status(400).json({
            ok: false,
            error: 'Setup session expired. Click Generate Authenticator Key again.'
          });
        }
        const check = verifyTotpCode(parsedSetup.sec, totpCode, { window: 1 });
        if (!check.ok) {
          return res.status(400).json({
            ok: false,
            error: 'Code did not match yet. Check the latest 6-digit code in Google Authenticator and try again.'
          });
        }
        return res.status(200).json({
          ok: true,
          verified: true,
          secret_env_name: 'ORDER_ADMIN_TOTP_SECRET'
        });
      }

      if (action === 'create_manual_order') {
        const created = createManualOrderRecord(body);
        if (!created.ok) {
          return res.status(400).json({ ok: false, error: created.error });
        }
        const webhookSynced = await forwardOrderEventToWebhook('order_confirmed', created.order);
        return res.status(201).json({
          ok: true,
          order: created.order,
          webhook_synced: webhookSynced
        });
      }

      return res.status(400).json({ ok: false, error: 'Unsupported action.' });
    }

    if (!configuredSecret) {
      return res.status(503).json({
        ok: false,
        code: 'ADMIN_NOT_CONFIGURED',
        error: 'Owner passcode is not configured yet. Add ORDER_ADMIN_SECRET (or FORM_SECRET) in your environment variables.'
      });
    }

    if (!isAdminAuthenticated(req, configuredSecret, { twoFactorEnabled })) {
      return res.status(401).json({
        ok: false,
        two_factor_required: twoFactorEnabled,
        error: 'Owner authentication required.'
      });
    }

    if (req.method === 'GET') {
      await syncOrdersFromGoogleSheet({ force: true });
      const includeUnpaid = req.query && String(req.query.include_unpaid || '') === '1';
      const orders = getAllOrdersSorted({ includeUnpaid, includeAdminFields: true });
      return res.status(200).json({
        ok: true,
        authenticated: true,
        two_factor_enabled: twoFactorEnabled,
        orders,
        allowed_statuses: ALL_FULFILLMENT_STATUSES,
        storage: getOrderStorageDiagnostics()
      });
    }

    if (req.method === 'PATCH') {
      const parsed = parseJsonBody(req);
      if (!parsed.ok) {
        return res.status(400).json({ ok: false, error: parsed.error });
      }
      const body = parsed.data;
      const orderId = sanitizePlainText(body.order_id, 80);
      if (!orderId) {
        return res.status(400).json({ ok: false, error: 'Order ID is required.' });
      }

      let result = updateOrderTracking(orderId, {
        fulfillment_status: body.fulfillment_status,
        tracking_number: body.tracking_number,
        courier_name: body.courier_name,
        expected_delivery_date: body.expected_delivery_date,
        note: body.note
      });

      if (!result.ok && result.error === 'Order not found.') {
        await syncOrdersFromGoogleSheet({ force: true });
        result = updateOrderTracking(orderId, {
          fulfillment_status: body.fulfillment_status,
          tracking_number: body.tracking_number,
          courier_name: body.courier_name,
          expected_delivery_date: body.expected_delivery_date,
          note: body.note
        });
      }

      if (!result.ok) {
        const status = result.error === 'Order not found.' ? 404 : 400;
        return res.status(status).json({ ok: false, error: result.error });
      }

      const webhookSynced = await forwardOrderEventToWebhook('tracking_updated', result.order);
      return res.status(200).json({
        ok: true,
        order: result.order,
        webhook_synced: webhookSynced
      });
    }

    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  } catch (error) {
    console.error('Admin Orders API Error:', error);
    return res.status(500).json({
      ok: false,
      error: 'Internal server error while managing orders.'
    });
  }
}

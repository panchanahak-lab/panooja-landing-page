// api/verify-payment.js - Razorpay Payment Signature Verification & Order Reconciliation Endpoint
import crypto from 'crypto';
import Razorpay from 'razorpay';
import dotenv from 'dotenv';
import { findOrder, saveOrder, updateOrderStatus } from './_lib/order-store.js';
import {
  DELIVERY_ETA_DAYS,
  calculateExpectedDeliveryDate,
  ensureConfirmedOrderDefaults,
  forwardOrderEventToWebhook
} from './_lib/order-tracking.js';
import {
  appendSetCookieHeader,
  buildSetCookie,
  isHttpsRequest,
  parseCookies,
  signToken,
  verifyToken
} from './_lib/security.js';

const ORDER_TOKENS_COOKIE = 'panooja_order_tokens';

function attachOrderAccessTokenCookie(req, res, orderId) {
  const token = signToken({ typ: 'order_access', oid: orderId }, 60 * 60 * 24 * 60);
  const cookies = parseCookies(req);
  let existingTokens = [];
  if (cookies[ORDER_TOKENS_COOKIE]) {
    try {
      const parsed = JSON.parse(cookies[ORDER_TOKENS_COOKIE]);
      if (Array.isArray(parsed)) {
        existingTokens = parsed.filter(tok => {
          const decoded = verifyToken(tok);
          return decoded && decoded.typ === 'order_access' && String(decoded.oid) !== String(orderId);
        });
      }
    } catch (e) {
      existingTokens = [];
    }
  }
  const nextTokens = [token, ...existingTokens].slice(0, 20);
  appendSetCookieHeader(
    res,
    buildSetCookie(ORDER_TOKENS_COOKIE, JSON.stringify(nextTokens), {
      maxAge: 60 * 60 * 24 * 60,
      httpOnly: true,
      sameSite: 'Lax',
      path: '/',
      secure: isHttpsRequest(req)
    })
  );
  return token;
}
import {
  applyApiCorsAndHeaders,
  createRateLimiter,
  getClientIp
} from './_lib/security.js';

dotenv.config();

const checkVerifyRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 25
});

export default async function handler(req, res) {
  if (!applyApiCorsAndHeaders(req, res, 'POST, OPTIONS')) {
    return;
  }

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  if (!checkVerifyRateLimit(getClientIp(req))) {
    return res.status(429).json({
      ok: false,
      error: 'Too many verification attempts. Please wait a moment and try again.'
    });
  }

  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;

  if (!key_secret) {
    console.error('Razorpay key secret missing from environment variables');
    return res.status(401).json({
      ok: false,
      error: 'Authentication failed: Razorpay credentials missing on server.'
    });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (e) {
        return res.status(400).json({ ok: false, error: 'Invalid JSON request body' });
      }
    }
    body = (body && typeof body === 'object' && !Array.isArray(body)) ? body : {};

    const razorpay_order_id = typeof body.razorpay_order_id === 'string' ? body.razorpay_order_id.trim() : '';
    const razorpay_payment_id = typeof body.razorpay_payment_id === 'string' ? body.razorpay_payment_id.trim() : '';
    const razorpay_signature = typeof body.razorpay_signature === 'string' ? body.razorpay_signature.trim() : '';

    // Validate required fields & ID formats
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        ok: false,
        error: 'Missing required payment verification fields (razorpay_order_id, razorpay_payment_id, razorpay_signature).'
      });
    }
    if (
      razorpay_order_id.length > 80 ||
      razorpay_payment_id.length > 80 ||
      !/^[a-f0-9]{64}$/i.test(razorpay_signature)
    ) {
      return res.status(400).json({
        ok: false,
        error: 'Payment verification failed: Invalid payment signature format.'
      });
    }

    // Step 3 Algorithm: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
    const payload = `${razorpay_order_id}|${razorpay_payment_id}`;
    const generatedSignature = crypto
      .createHmac('sha256', key_secret)
      .update(payload)
      .digest('hex');

    const generatedBuf = Buffer.from(generatedSignature.toLowerCase(), 'utf-8');
    const signatureBuf = Buffer.from(razorpay_signature.toLowerCase(), 'utf-8');

    // Return 400 on signature length mismatch
    if (generatedBuf.length !== signatureBuf.length) {
      console.warn(`Signature length mismatch for Order ID: ${razorpay_order_id}`);
      updateOrderStatus(razorpay_order_id, 'Payment Failed', { reason: 'Signature length mismatch' });
      return res.status(400).json({
        ok: false,
        error: 'Payment verification failed: Invalid payment signature.'
      });
    }

    // Compare signatures securely using timingSafeEqual
    const isMatch = crypto.timingSafeEqual(generatedBuf, signatureBuf);

    if (!isMatch) {
      console.warn(`Signature mismatch for Order ID: ${razorpay_order_id}, Payment ID: ${razorpay_payment_id}`);
      updateOrderStatus(razorpay_order_id, 'Payment Failed', { reason: 'Signature mismatch' });
      return res.status(400).json({
        ok: false,
        error: 'Payment verification failed: Invalid payment signature.'
      });
    }

    // Check existing order idempotency & prevent conflicting payment replay
    const existingOrder = findOrder(razorpay_order_id);
    if (existingOrder && existingOrder.status === 'Payment Verified') {
      if (existingOrder.razorpay_payment_id && existingOrder.razorpay_payment_id !== razorpay_payment_id) {
        return res.status(409).json({
          ok: false,
          error: 'Order is already verified with a different payment reference.'
        });
      }
      const confirmedOrder = ensureConfirmedOrderDefaults(razorpay_order_id);
      const fallbackEta = calculateExpectedDeliveryDate(existingOrder.verified_at || existingOrder.created_at, DELIVERY_ETA_DAYS);
      const orderToken = attachOrderAccessTokenCookie(req, res, razorpay_order_id);
      return res.status(200).json({
        ok: true,
        message: 'Payment already verified.',
        payment_id: existingOrder.razorpay_payment_id || razorpay_payment_id,
        order_id: razorpay_order_id,
        order_status: 'Payment Verified',
        fulfillment_status: confirmedOrder ? confirmedOrder.fulfillment_status : 'Order Confirmed',
        purchased_at: confirmedOrder ? confirmedOrder.purchased_at : (existingOrder.verified_at || new Date().toISOString()),
        expected_delivery_date: confirmedOrder ? confirmedOrder.expected_delivery_date : fallbackEta.isoDate,
        expected_delivery_label: confirmedOrder ? confirmedOrder.expected_delivery_label : fallbackEta.displayDate,
        tracking_number: confirmedOrder ? confirmedOrder.tracking_number : '',
        courier_name: confirmedOrder ? confirmedOrder.courier_name : '',
        tracking_history: confirmedOrder ? confirmedOrder.tracking_history : [],
        receipt: existingOrder.receipt || null,
        order: confirmedOrder,
        order_token: orderToken
      });
    }

    // Reconcile directly with Razorpay Orders & Payments API when key_id is configured
    let fetchedRzpOrder = null;
    if (key_id) {
      const razorpay = new Razorpay({ key_id, key_secret });
      const [payment, rzpOrder] = await Promise.all([
        razorpay.payments.fetch(razorpay_payment_id),
        razorpay.orders.fetch(razorpay_order_id)
      ]);
      fetchedRzpOrder = rzpOrder;

      const paymentStatus = String((payment && payment.status) || '').toLowerCase();
      if (
        !payment ||
        !rzpOrder ||
        payment.order_id !== razorpay_order_id ||
        payment.currency !== 'INR' ||
        rzpOrder.currency !== 'INR' ||
        Number(payment.amount) !== Number(rzpOrder.amount) ||
        !['captured', 'authorized'].includes(paymentStatus) ||
        (existingOrder && Number(existingOrder.amount) > 0 && Number(payment.amount) !== Number(existingOrder.amount))
      ) {
        updateOrderStatus(razorpay_order_id, 'Payment Failed', { reason: 'Payment reconciliation mismatch' });
        return res.status(400).json({
          ok: false,
          error: 'Payment verification failed during gateway reconciliation.'
        });
      }
    }

    // Hydrate order record on cold serverless containers using verified Razorpay order notes
    if (!findOrder(razorpay_order_id) && fetchedRzpOrder) {
      const notes = (fetchedRzpOrder.notes && typeof fetchedRzpOrder.notes === 'object') ? fetchedRzpOrder.notes : {};
      const amountPaise = Number(fetchedRzpOrder.amount || 0);
      saveOrder({
        order_id: razorpay_order_id,
        receipt: fetchedRzpOrder.receipt || razorpay_order_id,
        amount: amountPaise,
        amount_paise: amountPaise,
        grand_total_rupees: Math.round(amountPaise / 100),
        currency: fetchedRzpOrder.currency || 'INR',
        status: 'Payment Initiated',
        source: 'online_razorpay',
        promo_code: notes.promo_code || '',
        customer: {
          name: notes.customer_name || '',
          phone: notes.customer_phone || '',
          email: String(notes.customer_email || '').toLowerCase(),
          address: notes.delivery_address || ''
        }
      });
    }

    // Update local persistent order record (without storing raw signature secret string)
    const updatedOrder = updateOrderStatus(razorpay_order_id, 'Payment Verified', {
      payment_id: razorpay_payment_id
    });
    const confirmedOrder = ensureConfirmedOrderDefaults(razorpay_order_id);
    const purchasedAt = confirmedOrder
      ? confirmedOrder.purchased_at
      : ((updatedOrder && updatedOrder.verified_at) || new Date().toISOString());
    const fallbackEta = calculateExpectedDeliveryDate(purchasedAt, DELIVERY_ETA_DAYS);
    const orderToken = attachOrderAccessTokenCookie(req, res, razorpay_order_id);

    if (confirmedOrder) {
      await forwardOrderEventToWebhook('order_confirmed', confirmedOrder);
    }

    return res.status(200).json({
      ok: true,
      message: 'Payment verified successfully.',
      payment_id: razorpay_payment_id,
      order_id: razorpay_order_id,
      order_status: 'Payment Verified',
      fulfillment_status: confirmedOrder ? confirmedOrder.fulfillment_status : 'Order Confirmed',
      purchased_at: purchasedAt,
      expected_delivery_date: confirmedOrder ? confirmedOrder.expected_delivery_date : fallbackEta.isoDate,
      expected_delivery_label: confirmedOrder ? confirmedOrder.expected_delivery_label : fallbackEta.displayDate,
      tracking_number: confirmedOrder ? confirmedOrder.tracking_number : '',
      courier_name: confirmedOrder ? confirmedOrder.courier_name : '',
      tracking_history: confirmedOrder ? confirmedOrder.tracking_history : [],
      receipt: confirmedOrder ? confirmedOrder.receipt : (updatedOrder ? updatedOrder.receipt : null),
      order: confirmedOrder,
      order_token: orderToken
    });

  } catch (error) {
    console.error('Payment Verification Server Error:', error);
    return res.status(500).json({
      ok: false,
      error: 'Internal server error while verifying payment.'
    });
  }
}

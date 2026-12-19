// api/create-order.js - Razorpay Order Creation Endpoint with Strict Server-Side Price & Stock Validation
import Razorpay from 'razorpay';
import dotenv from 'dotenv';
import { calculateOrderTotal } from './_lib/catalog-service.js';
import { saveOrder } from './_lib/order-store.js';
import {
  applyApiCorsAndHeaders,
  createRateLimiter,
  getClientIp,
  sanitizePlainText
} from './_lib/security.js';

dotenv.config();

const checkOrderRateLimit = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: 15
});

const RAZORPAY_NOTE_MAX_LEN = 256;

export function buildRazorpayOrderOptions({
  amountInPaise,
  currency = 'INR',
  receipt,
  customerName = '',
  customerPhone = '',
  customerEmail = '',
  deliveryAddress = '',
  promoCode = ''
}) {
  const rawNotes = {
    customer_name: customerName,
    customer_phone: customerPhone,
    customer_email: customerEmail,
    delivery_address: deliveryAddress,
    promo_code: promoCode
  };
  const notes = Object.fromEntries(
    Object.entries(rawNotes).map(([key, value]) => [key, String(value || '').slice(0, RAZORPAY_NOTE_MAX_LEN)])
  );
  return {
    amount: amountInPaise,
    currency,
    receipt,
    notes
  };
}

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

  const clientIp = getClientIp(req);
  if (!checkOrderRateLimit(clientIp)) {
    return res.status(429).json({
      ok: false,
      error: 'Too many order requests. Please wait a few minutes and try again.'
    });
  }

  try {
    // Parse body safely (supports parsed req.body or stringified JSON)
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (e) {
        return res.status(400).json({ ok: false, error: 'Invalid JSON request body' });
      }
    }
    body = (body && typeof body === 'object' && !Array.isArray(body)) ? body : {};

    const isWhatsappInquiry = body.order_channel === 'whatsapp' || body.inquiry_only === true;
    const key_id = process.env.RAZORPAY_KEY_ID;
    const key_secret = process.env.RAZORPAY_KEY_SECRET;

    if (!isWhatsappInquiry && (!key_id || !key_secret)) {
      console.error('Razorpay credentials missing from environment variables');
      return res.status(401).json({
        ok: false,
        error: 'Authentication failed: Razorpay credentials missing on server.'
      });
    }

    // Strict Server-Side Calculation Only: Never allow raw client-supplied amount bypasses
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 50) {
      return res.status(400).json({
        ok: false,
        error: 'Valid shopping bag items are required to create an order.'
      });
    }

    const promoInput = sanitizePlainText(body.promo_code, 40);
    const calculation = await calculateOrderTotal(body.items, promoInput);
    if (!calculation.ok) {
      return res.status(400).json({
        ok: false,
        error: calculation.error || 'Failed to calculate order total from trusted catalogue.'
      });
    }

    const amountInPaise = calculation.amountInPaise;

    // Minimum order amount requirement: 100 paise (₹1)
    if (!amountInPaise || isNaN(amountInPaise) || amountInPaise < 100) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid order amount. Minimum amount is 100 paise.'
      });
    }

    const currency = 'INR';
    const rawReceipt = sanitizePlainText(body.receipt, 40).replace(/[^a-zA-Z0-9_-]/g, '');
    const receipt = rawReceipt || `rcpt_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const customerName = sanitizePlainText(body.customer_name, 120);
    const customerPhone = sanitizePlainText(body.customer_phone, 20);
    const customerEmail = sanitizePlainText(body.customer_email, 254).toLowerCase();
    const deliveryAddress = sanitizePlainText(body.delivery_address, 500);

    // Save WhatsApp inquiry cleanly without requiring Razorpay keys or API call
    if (isWhatsappInquiry) {
      const itemsList = calculation.items;
      const subtotalVal = calculation.subtotal;
      const discountVal = calculation.discount;
      const shippingVal = calculation.shippingFee;
      const promoVal = calculation.promoCode || '';

      try {
        saveOrder({
          order_id: receipt,
          receipt,
          amount: amountInPaise,
          currency,
          status: 'WhatsApp Inquiry',
          customer: {
            name: customerName,
            phone: customerPhone,
            email: customerEmail,
            address: deliveryAddress
          },
          items: itemsList,
          subtotal: subtotalVal,
          discount: discountVal,
          promo_code: promoVal
        });
      } catch (saveErr) {
        console.warn('Local order store save note:', saveErr.message);
      }

      // Optional Google Sheet / Email notification via Google Apps Script webhook
      let forwardedToSheet = false;
      const webhookUrl = String(process.env.GOOGLE_ORDERS_SCRIPT_URL || process.env.GOOGLE_APPS_SCRIPT_URL || '').trim();
      const formSecret = String(process.env.ORDERS_SCRIPT_SECRET || process.env.FORM_SECRET || '').trim();
      if (webhookUrl && formSecret) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        try {
          const itemsSummary = itemsList.map(i => `${i.name} (${i.sku}) x ${i.quantity} = ₹${i.itemTotal}`).join(' | ');
          const hookRes = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              record_type: 'whatsapp_inquiry',
              secret: formSecret,
              order_id: receipt,
              created_at: new Date().toISOString(),
              status: 'WhatsApp Inquiry',
              customer_name: customerName,
              customer_phone: customerPhone,
              customer_email: customerEmail,
              delivery_address: deliveryAddress,
              items_summary: itemsSummary,
              items: itemsList,
              subtotal: subtotalVal,
              discount: discountVal,
              promo_code: promoVal,
              shipping_fee: shippingVal,
              total: Math.round(amountInPaise / 100)
            }),
            signal: controller.signal
          });
          if (hookRes.ok) {
            const hookData = await hookRes.json().catch(() => ({}));
            forwardedToSheet = hookData.ok !== false && hookData.status !== 'error';
          }
        } catch (hookErr) {
          console.warn('Order webhook note:', hookErr.message);
        } finally {
          clearTimeout(timeoutId);
        }
      }

      return res.status(200).json({
        ok: true,
        mode: 'whatsapp_inquiry',
        order_id: receipt,
        amount: amountInPaise,
        currency,
        forwarded_to_sheet: forwardedToSheet,
        calculation: {
          subtotal: calculation.subtotal,
          discount: calculation.discount,
          shippingFee: calculation.shippingFee,
          grandTotal: calculation.grandTotal
        }
      });
    }

    const razorpay = new Razorpay({
      key_id,
      key_secret
    });

    const options = buildRazorpayOrderOptions({
      amountInPaise,
      currency,
      receipt,
      customerName,
      customerPhone,
      customerEmail,
      deliveryAddress,
      promoCode: calculation.promoCode || ''
    });

    const order = await razorpay.orders.create(options);

    // Save order record persistently
    saveOrder({
      order_id: order.id,
      receipt,
      amount: order.amount,
      amount_paise: order.amount,
      currency: order.currency,
      status: 'Payment Initiated',
      customer: {
        name: customerName,
        phone: customerPhone,
        email: customerEmail,
        address: deliveryAddress
      },
      items: calculation.items,
      subtotal: calculation.subtotal,
      discount: calculation.discount,
      shipping_fee: calculation.shippingFee,
      grand_total_rupees: calculation.grandTotal,
      promo_code: calculation.promoCode || ''
    });

    return res.status(200).json({
      ok: true,
      order_id: order.id,
      amount: order.amount,
      currency: order.currency,
      key_id: key_id,
      calculation: {
        subtotal: calculation.subtotal,
        discount: calculation.discount,
        shippingFee: calculation.shippingFee,
        grandTotal: calculation.grandTotal
      }
    });

  } catch (error) {
    console.error('Razorpay Order Creation Error:', error);
    if (error.statusCode === 401 || (error.error && error.error.code === 'BAD_REQUEST_ERROR' && error.statusCode === 401)) {
      return res.status(401).json({
        ok: false,
        error: 'Authentication failed with payment gateway.'
      });
    }
    const statusCode = (error.statusCode >= 400 && error.statusCode < 500) ? error.statusCode : 500;
    return res.status(statusCode).json({
      ok: false,
      error: statusCode < 500
        ? 'Unable to create order with the provided details.'
        : 'Unable to initialize order right now. Please try again.'
    });
  }
}

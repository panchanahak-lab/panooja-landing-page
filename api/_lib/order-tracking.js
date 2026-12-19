// api/_lib/order-tracking.js - Shared Fulfillment Status, +7 Day ETA, Tracking Updates & Safe Customer Views
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getAllOrders, saveOrder, findOrder } from './order-store.js';
import { normalizeIndianPhoneDigits, sanitizePlainText, verifyToken } from './security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PRIMARY_DATA_DIR = path.resolve(__dirname, '../../data');

export const DELIVERY_ETA_DAYS = 7;

export const ORDER_STAGES = [
  'Order Confirmed',
  'Order Packed',
  'Order Shipped',
  'Order In Transit',
  'Out for Delivery',
  'Delivered'
];

export const ALL_FULFILLMENT_STATUSES = [...ORDER_STAGES, 'Cancelled'];

const STATUS_LOOKUP = new Map(
  ALL_FULFILLMENT_STATUSES.map(status => [status.toLowerCase(), status])
);

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function normalizeFulfillmentStatus(input) {
  const cleaned = sanitizePlainText(input, 60).replace(/\s+/g, ' ').toLowerCase();
  if (!cleaned) return '';
  return STATUS_LOOKUP.get(cleaned) || '';
}

export function isValidIsoDateOnly(val) {
  if (!val || typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return false;
  }
  const [y, m, d] = val.trim().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function formatDeliveryDisplayDate(isoDate) {
  if (!isValidIsoDateOnly(isoDate)) return '';
  const dt = new Date(`${isoDate}T12:00:00+05:30`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata'
  }).format(dt);
}

/**
 * Calculates purchase calendar date in IST and adds `days` (default 7 days).
 */
export function calculateExpectedDeliveryDate(purchaseDateInput, days = DELIVERY_ETA_DAYS) {
  const parsed = purchaseDateInput ? new Date(purchaseDateInput) : new Date();
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const istNow = new Date(safeDate.getTime() + IST_OFFSET_MS);

  const purchaseUtcMidday = Date.UTC(
    istNow.getUTCFullYear(),
    istNow.getUTCMonth(),
    istNow.getUTCDate(),
    6,
    30,
    0
  );
  const purchaseIsoDate = new Date(purchaseUtcMidday).toISOString().slice(0, 10);

  const etaDate = new Date(purchaseUtcMidday + Number(days || DELIVERY_ETA_DAYS) * 86400000);
  const isoDate = etaDate.toISOString().slice(0, 10);

  return {
    purchaseIsoDate,
    isoDate,
    displayDate: formatDeliveryDisplayDate(isoDate)
  };
}

export function computeOrderRupees(order) {
  if (!order || typeof order !== 'object') return 0;
  if (Number.isFinite(Number(order.grand_total_rupees)) && Number(order.grand_total_rupees) > 0) {
    return Math.round(Number(order.grand_total_rupees));
  }
  const amount = Number(order.amount || 0);
  const amountPaise = Number(order.amount_paise || 0);
  if (amountPaise > 0 && amount > 0 && Math.round(amountPaise) === Math.round(amount * 100)) {
    return Math.round(amount);
  }
  if (amountPaise > 0) {
    return Math.round(amountPaise / 100);
  }
  if (amount > 0) {
    return Math.round(amount / 100);
  }
  const subtotal = Number(order.subtotal || 0);
  const discount = Number(order.discount || 0);
  const shipping = Number(order.shipping_fee || 0);
  return Math.max(0, Math.round(subtotal - discount + shipping));
}

export function isCustomerVisibleOrder(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.status === 'Payment Verified' || Boolean(order.verified_at)) return true;
  if (order.fulfillment_status && normalizeFulfillmentStatus(order.fulfillment_status)) return true;
  return false;
}

export function sanitizeOrderForCustomer(order, { includeAdminFields = false } = {}) {
  if (!order || typeof order !== 'object') return null;

  const purchasedAt = order.purchased_at || order.verified_at || order.created_at || new Date().toISOString();
  const autoEta = calculateExpectedDeliveryDate(purchasedAt, DELIVERY_ETA_DAYS);
  const expectedDeliveryDate = isValidIsoDateOnly(order.expected_delivery_date)
    ? order.expected_delivery_date
    : autoEta.isoDate;

  const rawStatus = normalizeFulfillmentStatus(order.fulfillment_status);
  const fulfillmentStatus = rawStatus || (order.status === 'Payment Verified' || order.verified_at ? 'Order Confirmed' : sanitizePlainText(order.status || 'Payment Initiated', 60));

  const items = Array.isArray(order.items)
    ? order.items.map(item => ({
        sku: sanitizePlainText(item.sku || item.id || '', 40),
        name: sanitizePlainText(item.name || 'Jewellery Item', 120),
        quantity: Math.max(1, Number(item.quantity || 1)),
        price: Number(item.price || 0),
        itemTotal: Number(item.itemTotal || Number(item.price || 0) * Math.max(1, Number(item.quantity || 1)))
      }))
    : [];

  const history = Array.isArray(order.tracking_history) && order.tracking_history.length > 0
    ? order.tracking_history.map(entry => ({
        status: sanitizePlainText(entry.status || '', 60),
        timestamp: sanitizePlainText(entry.timestamp || '', 40),
        note: sanitizePlainText(entry.note || '', 240),
        courier_name: sanitizePlainText(entry.courier_name || '', 80),
        tracking_number: sanitizePlainText(entry.tracking_number || '', 80)
      }))
    : (isCustomerVisibleOrder(order)
        ? [{
            status: fulfillmentStatus,
            timestamp: purchasedAt,
            note: 'Payment verified. Expected arrival: 7 days from purchase date.',
            courier_name: sanitizePlainText(order.courier_name || '', 80),
            tracking_number: sanitizePlainText(order.tracking_number || '', 80)
          }]
        : []);

  const customerRaw = (order.customer && typeof order.customer === 'object') ? order.customer : {};

  const result = {
    order_id: sanitizePlainText(order.order_id || order.id || '', 80),
    receipt: sanitizePlainText(order.receipt || '', 80),
    payment_id: sanitizePlainText(order.razorpay_payment_id || '', 80),
    payment_status: sanitizePlainText(order.status || 'Payment Initiated', 60),
    fulfillment_status: fulfillmentStatus,
    purchased_at: purchasedAt,
    created_at: order.created_at || purchasedAt,
    expected_delivery_date: expectedDeliveryDate,
    expected_delivery_label: formatDeliveryDisplayDate(expectedDeliveryDate),
    tracking_number: sanitizePlainText(order.tracking_number || '', 80),
    courier_name: sanitizePlainText(order.courier_name || '', 80),
    tracking_note: sanitizePlainText(order.tracking_note || '', 240),
    tracking_updated_at: order.tracking_updated_at || order.updated_at || purchasedAt,
    tracking_history: history,
    amount_rupees: computeOrderRupees(order),
    currency: sanitizePlainText(order.currency || 'INR', 10),
    subtotal: Number(order.subtotal || 0),
    discount: Number(order.discount || 0),
    shipping_fee: Number(order.shipping_fee || 0),
    promo_code: sanitizePlainText(order.promo_code || '', 40),
    items,
    customer: {
      name: sanitizePlainText(customerRaw.name || '', 120),
      phone: sanitizePlainText(customerRaw.phone || '', 20),
      email: sanitizePlainText(customerRaw.email || '', 254).toLowerCase(),
      address: sanitizePlainText(customerRaw.address || '', 500)
    }
  };

  if (includeAdminFields) {
    result.source = sanitizePlainText(order.source || (order.status === 'WhatsApp Inquiry' ? 'whatsapp_inquiry' : 'online_razorpay'), 40);
  }

  return result;
}

/**
 * Ensures confirmed online orders get an immediate +7 day expected delivery date and initial fulfillment status.
 */
export function ensureConfirmedOrderDefaults(orderId) {
  const existing = findOrder(orderId);
  if (!existing) return null;

  const purchasedAt = existing.purchased_at || existing.verified_at || existing.created_at || new Date().toISOString();
  const autoEta = calculateExpectedDeliveryDate(purchasedAt, DELIVERY_ETA_DAYS);
  const existingStatus = normalizeFulfillmentStatus(existing.fulfillment_status);
  const initialStatus = existingStatus || 'Order Confirmed';

  const existingHistory = Array.isArray(existing.tracking_history) ? existing.tracking_history.slice() : [];
  if (existingHistory.length === 0) {
    existingHistory.push({
      status: initialStatus,
      timestamp: purchasedAt,
      note: `Order confirmed. Expected arrival: ${DELIVERY_ETA_DAYS} days from purchase (${autoEta.displayDate}).`,
      courier_name: sanitizePlainText(existing.courier_name || '', 80),
      tracking_number: sanitizePlainText(existing.tracking_number || '', 80)
    });
  }

  const saved = saveOrder({
    ...existing,
    status: existing.status || 'Payment Verified',
    purchased_at: purchasedAt,
    fulfillment_status: initialStatus,
    expected_delivery_date: isValidIsoDateOnly(existing.expected_delivery_date)
      ? existing.expected_delivery_date
      : autoEta.isoDate,
    tracking_number: sanitizePlainText(existing.tracking_number || '', 80),
    courier_name: sanitizePlainText(existing.courier_name || '', 80),
    tracking_updated_at: existing.tracking_updated_at || purchasedAt,
    tracking_history: existingHistory
  });

  return sanitizeOrderForCustomer(saved);
}

/**
 * Updates tracking number, courier name, fulfillment status, and expected delivery date for an order.
 */
export function updateOrderTracking(orderId, updates = {}) {
  const existing = findOrder(orderId);
  if (!existing) {
    return { ok: false, error: 'Order not found.' };
  }

  const nowIso = new Date().toISOString();
  const purchasedAt = existing.purchased_at || existing.verified_at || existing.created_at || nowIso;
  const autoEta = calculateExpectedDeliveryDate(purchasedAt, DELIVERY_ETA_DAYS);

  let nextStatus = normalizeFulfillmentStatus(existing.fulfillment_status) || 'Order Confirmed';
  if (updates.fulfillment_status !== undefined && String(updates.fulfillment_status).trim() !== '') {
    const normalized = normalizeFulfillmentStatus(updates.fulfillment_status);
    if (!normalized) {
      return {
        ok: false,
        error: `Invalid order status. Allowed: ${ALL_FULFILLMENT_STATUSES.join(', ')}.`
      };
    }
    nextStatus = normalized;
  }

  const nextCourier = updates.courier_name !== undefined
    ? sanitizePlainText(updates.courier_name, 80)
    : sanitizePlainText(existing.courier_name || '', 80);

  const nextTrackingNumber = updates.tracking_number !== undefined
    ? sanitizePlainText(updates.tracking_number, 80)
    : sanitizePlainText(existing.tracking_number || '', 80);

  let nextExpectedDate = isValidIsoDateOnly(existing.expected_delivery_date)
    ? existing.expected_delivery_date
    : autoEta.isoDate;

  if (updates.expected_delivery_date !== undefined) {
    const trimmedDate = String(updates.expected_delivery_date || '').trim();
    if (trimmedDate === '') {
      nextExpectedDate = autoEta.isoDate;
    } else if (!isValidIsoDateOnly(trimmedDate)) {
      return {
        ok: false,
        error: 'Expected delivery date must be a valid YYYY-MM-DD date.'
      };
    } else {
      nextExpectedDate = trimmedDate;
    }
  }

  const nextNote = updates.note !== undefined
    ? sanitizePlainText(updates.note, 240)
    : sanitizePlainText(existing.tracking_note || '', 240);

  const history = Array.isArray(existing.tracking_history) ? existing.tracking_history.slice() : [];
  const lastEntry = history[history.length - 1];
  const changed =
    !lastEntry ||
    lastEntry.status !== nextStatus ||
    lastEntry.courier_name !== nextCourier ||
    lastEntry.tracking_number !== nextTrackingNumber ||
    (nextNote && lastEntry.note !== nextNote);

  if (changed) {
    history.push({
      status: nextStatus,
      timestamp: nowIso,
      note: nextNote,
      courier_name: nextCourier,
      tracking_number: nextTrackingNumber
    });
  }

  const saved = saveOrder({
    ...existing,
    status: existing.status === 'WhatsApp Inquiry' && nextStatus !== 'Cancelled'
      ? 'Payment Verified'
      : (existing.status || 'Payment Verified'),
    verified_at: existing.verified_at || purchasedAt,
    purchased_at: purchasedAt,
    fulfillment_status: nextStatus,
    courier_name: nextCourier,
    tracking_number: nextTrackingNumber,
    expected_delivery_date: nextExpectedDate,
    tracking_note: nextNote,
    tracking_updated_at: nowIso,
    tracking_history: history
  });

  return {
    ok: true,
    order: sanitizeOrderForCustomer(saved, { includeAdminFields: true }),
    raw: saved
  };
}

/**
 * Creates a manual confirmed order (e.g. entered from /manage-orders) with automatic +7 day ETA.
 */
export function createManualOrderRecord(input = {}) {
  const customerName = sanitizePlainText(input.customer_name, 120);
  const cleanPhone = normalizeIndianPhoneDigits(input.customer_phone);
  const cleanEmail = sanitizePlainText(input.customer_email, 254).toLowerCase();
  const deliveryAddress = sanitizePlainText(input.delivery_address, 500);
  const amountRupees = Math.round(Number(input.amount_rupees || 0));

  if (!customerName || !cleanPhone || !Number.isFinite(amountRupees) || amountRupees < 1) {
    return {
      ok: false,
      error: 'Customer name, valid 10-digit mobile number, and positive order amount are required.'
    };
  }

  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { ok: false, error: 'Please enter a valid customer email address.' };
  }

  const rawOrderId = sanitizePlainText(input.order_id, 60).replace(/[^a-zA-Z0-9_-]/g, '');
  const orderId = rawOrderId || `PNJ_${Date.now()}_${Math.floor(Math.random() * 900 + 100)}`;
  if (findOrder(orderId)) {
    return { ok: false, error: `Order ID "${orderId}" already exists.` };
  }

  const nowIso = new Date().toISOString();
  const purchaseIso = input.purchase_date && isValidIsoDateOnly(String(input.purchase_date).trim())
    ? `${String(input.purchase_date).trim()}T12:00:00+05:30`
    : nowIso;
  const purchasedAt = new Date(purchaseIso).toISOString();
  const autoEta = calculateExpectedDeliveryDate(purchasedAt, DELIVERY_ETA_DAYS);

  const rawStatus = input.fulfillment_status ? normalizeFulfillmentStatus(input.fulfillment_status) : 'Order Confirmed';
  if (input.fulfillment_status && !rawStatus) {
    return { ok: false, error: `Invalid order status. Allowed: ${ALL_FULFILLMENT_STATUSES.join(', ')}.` };
  }

  let expectedDate = autoEta.isoDate;
  if (input.expected_delivery_date && String(input.expected_delivery_date).trim()) {
    const trimmed = String(input.expected_delivery_date).trim();
    if (!isValidIsoDateOnly(trimmed)) {
      return { ok: false, error: 'Expected delivery date must be in YYYY-MM-DD format.' };
    }
    expectedDate = trimmed;
  }

  const courierName = sanitizePlainText(input.courier_name || '', 80);
  const trackingNumber = sanitizePlainText(input.tracking_number || '', 80);
  const itemSummary = sanitizePlainText(input.items_summary || 'PANOOJA Jewellery Order', 200);
  const note = sanitizePlainText(input.note || 'Manually recorded by store owner.', 240);

  const saved = saveOrder({
    order_id: orderId,
    receipt: orderId,
    amount: amountRupees * 100,
    amount_paise: amountRupees * 100,
    grand_total_rupees: amountRupees,
    currency: 'INR',
    status: 'Payment Verified',
    source: 'manual_entry',
    verified_at: purchasedAt,
    purchased_at: purchasedAt,
    fulfillment_status: rawStatus || 'Order Confirmed',
    expected_delivery_date: expectedDate,
    courier_name: courierName,
    tracking_number: trackingNumber,
    tracking_note: note,
    tracking_updated_at: nowIso,
    tracking_history: [
      {
        status: rawStatus || 'Order Confirmed',
        timestamp: nowIso,
        note,
        courier_name: courierName,
        tracking_number: trackingNumber
      }
    ],
    items: [
      {
        sku: 'MANUAL',
        name: itemSummary,
        quantity: 1,
        price: amountRupees,
        itemTotal: amountRupees
      }
    ],
    subtotal: amountRupees,
    discount: 0,
    shipping_fee: 0,
    customer: {
      name: customerName,
      phone: cleanPhone,
      email: cleanEmail,
      address: deliveryAddress
    }
  });

  return {
    ok: true,
    order: sanitizeOrderForCustomer(saved, { includeAdminFields: true }),
    raw: saved
  };
}

export function getAllOrdersSorted({ includeUnpaid = false, includeAdminFields = false } = {}) {
  const all = getAllOrders() || [];
  return all
    .filter(o => o && typeof o === 'object' && (includeUnpaid || isCustomerVisibleOrder(o)))
    .sort((a, b) => {
      const tsA = Date.parse(a.purchased_at || a.verified_at || a.created_at || 0) || 0;
      const tsB = Date.parse(b.purchased_at || b.verified_at || b.created_at || 0) || 0;
      return tsB - tsA;
    })
    .map(o => sanitizeOrderForCustomer(o, { includeAdminFields }));
}

export function findMatchingCustomerOrders({
  verifiedSessionEmail = '',
  orderTokens = [],
  lookupEmail = '',
  lookupPhone = '',
  lookupOrderId = ''
} = {}) {
  const cleanSessionEmail = sanitizePlainText(verifiedSessionEmail, 254).toLowerCase();
  const cleanLookupEmail = sanitizePlainText(lookupEmail, 254).toLowerCase();
  const cleanLookupPhone = normalizeIndianPhoneDigits(lookupPhone);
  const cleanLookupOrderId = sanitizePlainText(lookupOrderId, 80);

  const authorizedOrderIds = new Set();
  for (const rawTok of Array.isArray(orderTokens) ? orderTokens : []) {
    const parsed = verifyToken(rawTok);
    if (parsed && parsed.typ === 'order_access' && parsed.oid) {
      authorizedOrderIds.add(String(parsed.oid));
    }
  }

  const all = getAllOrders() || [];
  const matched = [];

  for (const order of all) {
    if (!isCustomerVisibleOrder(order)) continue;
    const orderId = String(order.order_id || order.id || '');
    const receipt = String(order.receipt || '');
    const cust = (order.customer && typeof order.customer === 'object') ? order.customer : {};
    const custEmail = String(cust.email || '').trim().toLowerCase();
    const custPhone = normalizeIndianPhoneDigits(cust.phone || '');

    let isAuthorized = false;

    if (cleanSessionEmail && custEmail && custEmail === cleanSessionEmail) {
      isAuthorized = true;
    } else if (orderId && authorizedOrderIds.has(orderId)) {
      isAuthorized = true;
    } else if (cleanLookupPhone && custPhone && custPhone === cleanLookupPhone) {
      if (cleanLookupOrderId && (orderId === cleanLookupOrderId || receipt === cleanLookupOrderId)) {
        isAuthorized = true;
      } else if (cleanLookupEmail && custEmail && custEmail === cleanLookupEmail) {
        isAuthorized = true;
      }
    }

    if (isAuthorized) {
      matched.push(order);
    }
  }

  return matched
    .sort((a, b) => {
      const tsA = Date.parse(a.purchased_at || a.verified_at || a.created_at || 0) || 0;
      const tsB = Date.parse(b.purchased_at || b.verified_at || b.created_at || 0) || 0;
      return tsB - tsA;
    })
    .map(o => sanitizeOrderForCustomer(o));
}

let lastSheetSyncAt = 0;
let lastSheetSyncStatus = 'idle'; // 'idle' | 'ok' | 'unsupported' | 'error' | 'not_configured'
let lastSheetSyncError = '';

export function getOrdersWebhookConfig() {
  const url = String(process.env.GOOGLE_ORDERS_SCRIPT_URL || process.env.GOOGLE_APPS_SCRIPT_URL || '').trim();
  const secret = String(process.env.ORDERS_SCRIPT_SECRET || process.env.FORM_SECRET || '').trim();
  return { url, secret, configured: Boolean(url && secret) };
}

export function invalidateSheetSyncCache() {
  lastSheetSyncAt = 0;
}

function safeParseJsonArray(val) {
  if (Array.isArray(val)) return val;
  if (typeof val !== 'string' || !val.trim()) return [];
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function mergeRemoteOrderIntoStore(remote) {
  if (!remote || typeof remote !== 'object') return false;
  const orderId = sanitizePlainText(remote.order_id || remote.id || '', 80);
  if (!orderId) return false;

  const existing = findOrder(orderId);
  const remoteUpdatedTs = Date.parse(remote.tracking_updated_at || remote.updated_at || remote.purchased_at || remote.created_at || 0) || 0;
  const localUpdatedTs = existing
    ? (Date.parse(existing.tracking_updated_at || existing.updated_at || existing.purchased_at || existing.created_at || 0) || 0)
    : -1;

  if (existing && localUpdatedTs > remoteUpdatedTs) {
    return false;
  }

  const totalRupees = Number(remote.total || remote.grand_total_rupees || remote.amount_rupees || 0);
  const remoteItems = safeParseJsonArray(remote.items_json || remote.items);
  const remoteHistory = safeParseJsonArray(remote.tracking_history_json || remote.tracking_history);
  const customerObj = (remote.customer && typeof remote.customer === 'object') ? remote.customer : {};
  const purchasedAt = sanitizePlainText(remote.purchased_at || remote.created_at || (existing && existing.purchased_at) || new Date().toISOString(), 40);
  const trackingUpdatedAt = sanitizePlainText(remote.tracking_updated_at || remote.updated_at || purchasedAt, 40);

  const normalizedRecord = {
    ...(existing || {}),
    order_id: orderId,
    receipt: sanitizePlainText(remote.receipt || (existing && existing.receipt) || orderId, 80),
    razorpay_payment_id: sanitizePlainText(remote.payment_id || remote.razorpay_payment_id || (existing && existing.razorpay_payment_id) || '', 80),
    status: sanitizePlainText(remote.status || remote.payment_status || (existing && existing.status) || 'Payment Verified', 60),
    fulfillment_status: normalizeFulfillmentStatus(remote.fulfillment_status) || (existing && existing.fulfillment_status) || 'Order Confirmed',
    purchased_at: purchasedAt,
    verified_at: (existing && existing.verified_at) || purchasedAt,
    created_at: sanitizePlainText(remote.created_at || (existing && existing.created_at) || purchasedAt, 40),
    expected_delivery_date: isValidIsoDateOnly(String(remote.expected_delivery_date || '').trim())
      ? String(remote.expected_delivery_date).trim()
      : ((existing && existing.expected_delivery_date) || calculateExpectedDeliveryDate(purchasedAt, DELIVERY_ETA_DAYS).isoDate),
    courier_name: sanitizePlainText(remote.courier_name !== undefined ? remote.courier_name : (existing && existing.courier_name) || '', 80),
    tracking_number: sanitizePlainText(remote.tracking_number !== undefined ? remote.tracking_number : (existing && existing.tracking_number) || '', 80),
    tracking_note: sanitizePlainText(remote.tracking_note !== undefined ? remote.tracking_note : (existing && existing.tracking_note) || '', 240),
    tracking_updated_at: trackingUpdatedAt,
    tracking_history: remoteHistory.length > 0 ? remoteHistory : ((existing && existing.tracking_history) || []),
    items: remoteItems.length > 0 ? remoteItems : ((existing && existing.items) || []),
    subtotal: Number(remote.subtotal !== undefined ? remote.subtotal : ((existing && existing.subtotal) || 0)),
    discount: Number(remote.discount !== undefined ? remote.discount : ((existing && existing.discount) || 0)),
    shipping_fee: Number(remote.shipping_fee !== undefined ? remote.shipping_fee : ((existing && existing.shipping_fee) || 0)),
    promo_code: sanitizePlainText(remote.promo_code || (existing && existing.promo_code) || '', 40),
    grand_total_rupees: totalRupees > 0 ? Math.round(totalRupees) : ((existing && existing.grand_total_rupees) || 0),
    amount: totalRupees > 0 ? Math.round(totalRupees * 100) : ((existing && existing.amount) || 0),
    amount_paise: totalRupees > 0 ? Math.round(totalRupees * 100) : ((existing && existing.amount_paise) || 0),
    currency: sanitizePlainText(remote.currency || (existing && existing.currency) || 'INR', 10),
    source: sanitizePlainText(remote.source || (existing && existing.source) || 'google_sheet_sync', 40),
    customer: {
      name: sanitizePlainText(remote.customer_name || customerObj.name || (existing && existing.customer && existing.customer.name) || '', 120),
      phone: sanitizePlainText(remote.customer_phone || customerObj.phone || (existing && existing.customer && existing.customer.phone) || '', 20),
      email: sanitizePlainText(remote.customer_email || customerObj.email || (existing && existing.customer && existing.customer.email) || '', 254).toLowerCase(),
      address: sanitizePlainText(remote.delivery_address || customerObj.address || (existing && existing.customer && existing.customer.address) || '', 500)
    }
  };

  saveOrder(normalizedRecord);
  return true;
}

/**
 * Pulls durable orders from Google Orders Apps Script (two-way sync) and merges newest updates locally.
 * Safe and non-fatal: falls back to local/tmp order store if not configured or unreachable.
 */
export async function syncOrdersFromGoogleSheet({ force = false, maxAgeMs = 15000 } = {}) {
  const { url, secret, configured } = getOrdersWebhookConfig();
  if (!configured) {
    lastSheetSyncStatus = 'not_configured';
    lastSheetSyncError = '';
    return { ok: false, skipped: true, status: 'not_configured', mergedCount: 0 };
  }

  if (!force && lastSheetSyncAt > 0 && (Date.now() - lastSheetSyncAt) < maxAgeMs) {
    return {
      ok: lastSheetSyncStatus === 'ok',
      cached: true,
      status: lastSheetSyncStatus,
      mergedCount: 0
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'list_orders',
        secret
      }),
      signal: controller.signal
    });

    if (!res || !res.ok) {
      lastSheetSyncStatus = 'error';
      lastSheetSyncError = `HTTP ${res ? res.status : 'network'}`;
      lastSheetSyncAt = Date.now();
      return { ok: false, status: 'error', error: lastSheetSyncError, mergedCount: 0 };
    }

    const data = await res.json().catch(() => null);
    if (!data || data.ok === false || data.status === 'error') {
      lastSheetSyncStatus = 'unsupported';
      lastSheetSyncError = (data && (data.error || data.message)) || 'Script did not return orders list.';
      lastSheetSyncAt = Date.now();
      return { ok: false, status: 'unsupported', error: lastSheetSyncError, mergedCount: 0 };
    }

    if (!Array.isArray(data.orders)) {
      lastSheetSyncStatus = 'unsupported';
      lastSheetSyncError = 'Apps Script response missing orders array.';
      lastSheetSyncAt = Date.now();
      return { ok: false, status: 'unsupported', error: lastSheetSyncError, mergedCount: 0 };
    }

    let mergedCount = 0;
    for (const row of data.orders) {
      if (mergeRemoteOrderIntoStore(row)) mergedCount += 1;
    }

    lastSheetSyncStatus = 'ok';
    lastSheetSyncError = '';
    lastSheetSyncAt = Date.now();
    return { ok: true, status: 'ok', mergedCount, totalRemote: data.orders.length };
  } catch (err) {
    lastSheetSyncStatus = 'error';
    lastSheetSyncError = err && err.message ? String(err.message) : 'Network timeout';
    lastSheetSyncAt = Date.now();
    console.warn('Google Orders Sheet read sync note:', lastSheetSyncError);
    return { ok: false, status: 'error', error: lastSheetSyncError, mergedCount: 0 };
  } finally {
    clearTimeout(timeoutId);
  }
}

export function getOrderStorageDiagnostics() {
  let primaryWritable = false;
  try {
    if (!fs.existsSync(PRIMARY_DATA_DIR)) {
      fs.mkdirSync(PRIMARY_DATA_DIR, { recursive: true });
    }
    fs.accessSync(PRIMARY_DATA_DIR, fs.constants.W_OK);
    primaryWritable = true;
  } catch (e) {
    primaryWritable = false;
  }

  const { configured: webhookConfigured } = getOrdersWebhookConfig();
  const mode = lastSheetSyncStatus === 'ok'
    ? 'google_sheets_sync'
    : (primaryWritable ? 'persistent_disk' : (webhookConfigured ? 'ephemeral_with_webhook' : 'ephemeral_tmp'));

  return {
    durable_disk: primaryWritable,
    webhook_configured: webhookConfigured,
    sheet_sync_status: webhookConfigured ? lastSheetSyncStatus : 'not_configured',
    sheet_sync_error: webhookConfigured ? lastSheetSyncError : '',
    last_synced_at: lastSheetSyncAt ? new Date(lastSheetSyncAt).toISOString() : '',
    mode
  };
}

export async function forwardOrderEventToWebhook(recordType, order) {
  const { url: webhookUrl, secret: formSecret, configured } = getOrdersWebhookConfig();
  if (!configured || !order) return false;

  const safeOrder = order.expected_delivery_label ? order : sanitizeOrderForCustomer(order);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4500);

  try {
    const itemsSummary = (safeOrder.items || [])
      .map(i => (i.sku === 'MANUAL' && Number(i.quantity || 1) === 1)
        ? `${i.name} = ₹${i.itemTotal}`
        : `${i.name} (${i.sku}) x ${i.quantity} = ₹${i.itemTotal}`)
      .join(' | ');

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        record_type: recordType,
        secret: formSecret,
        order_id: safeOrder.order_id,
        receipt: safeOrder.receipt,
        payment_id: safeOrder.payment_id,
        purchased_at: safeOrder.purchased_at,
        status: safeOrder.payment_status,
        fulfillment_status: safeOrder.fulfillment_status,
        expected_delivery_date: safeOrder.expected_delivery_date,
        tracking_number: safeOrder.tracking_number,
        courier_name: safeOrder.courier_name,
        tracking_note: safeOrder.tracking_note,
        tracking_updated_at: safeOrder.tracking_updated_at || new Date().toISOString(),
        tracking_history_json: JSON.stringify(safeOrder.tracking_history || []),
        customer_name: safeOrder.customer.name,
        customer_phone: safeOrder.customer.phone,
        customer_email: safeOrder.customer.email,
        delivery_address: safeOrder.customer.address,
        items_summary: itemsSummary,
        items_json: JSON.stringify(safeOrder.items || []),
        items: safeOrder.items,
        subtotal: safeOrder.subtotal,
        discount: safeOrder.discount,
        promo_code: safeOrder.promo_code,
        shipping_fee: safeOrder.shipping_fee,
        total: safeOrder.amount_rupees,
        currency: safeOrder.currency || 'INR',
        source: safeOrder.source || 'online_razorpay'
      }),
      signal: controller.signal
    });

    if (!res || !res.ok) return false;
    const data = await res.json().catch(() => ({}));
    const ok = data.ok !== false && data.status !== 'error';
    if (ok) invalidateSheetSyncCache();
    return ok;
  } catch (err) {
    console.warn(`Order event webhook (${recordType}) note:`, err.message);
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { saveOrder } from '../api/_lib/order-store.js';
import {
  calculateExpectedDeliveryDate,
  DELIVERY_ETA_DAYS,
  formatDeliveryDisplayDate,
  updateOrderTracking
} from '../api/_lib/order-tracking.js';
import { signToken } from '../api/_lib/security.js';
import { createAppServer } from '../server.js';

let server;
let baseUrl = '';
const CREATED_TEST_IDS = new Set();

function registerTestOrder(orderData) {
  CREATED_TEST_IDS.add(orderData.order_id);
  return saveOrder(orderData);
}

test.before(async () => {
  server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  const ordersPath = path.resolve('data/orders.json');
  if (fs.existsSync(ordersPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(ordersPath, 'utf8'));
      if (Array.isArray(existing)) {
        const cleaned = existing.filter(o => !o || !CREATED_TEST_IDS.has(o.order_id));
        fs.writeFileSync(ordersPath, JSON.stringify(cleaned, null, 2), 'utf8');
      }
    } catch (e) {}
  }
});

test('Order Tracking - calculates expected delivery date exactly 7 days from purchase date in IST', () => {
  assert.equal(DELIVERY_ETA_DAYS, 7);

  // Late night IST (2026-12-19 23:30 IST === 2026-12-19 18:00:00Z) -> Dec 19 + 7 = Dec 26
  const lateIst = calculateExpectedDeliveryDate('2026-12-19T18:00:00.000Z');
  assert.equal(lateIst.purchaseIsoDate, '2026-12-19');
  assert.equal(lateIst.isoDate, '2026-12-26');
  assert.match(lateIst.displayDate, /26\s+Dec,?\s+2026/);

  // Year boundary rollover: 2026-12-28 IST -> 2027-01-04
  const yearRollover = calculateExpectedDeliveryDate('2026-12-28T06:30:00.000Z');
  assert.equal(yearRollover.purchaseIsoDate, '2026-12-28');
  assert.equal(yearRollover.isoDate, '2027-01-04');
  assert.match(formatDeliveryDisplayDate('2027-01-04'), /04\s+Jan,?\s+2027/);
});

test('Order Tracking - full flow: payment sets 7-day ETA, owner enters courier tracking, customer views after login', async () => {
  const prevRzpSecret = process.env.RAZORPAY_KEY_SECRET;
  const prevRzpId = process.env.RAZORPAY_KEY_ID;
  const prevAdminSecret = process.env.ORDER_ADMIN_SECRET;

  const rzpSecret = prevRzpSecret || 'test_rzp_secret_tracking';
  const adminSecret = 'owner_test_pass_12345';
  process.env.RAZORPAY_KEY_SECRET = rzpSecret;
  delete process.env.RAZORPAY_KEY_ID;
  process.env.ORDER_ADMIN_SECRET = adminSecret;

  try {
    const orderId = `order_track_${Date.now()}`;
    const paymentId = `pay_track_${Date.now()}`;
    const customerEmail = `ananya.${Date.now()}@gmail.com`;
    const customerPhone = '9876501234';

    registerTestOrder({
      order_id: orderId,
      receipt: `rcpt_${Date.now()}`,
      amount: 79900,
      amount_paise: 79900,
      grand_total_rupees: 799,
      currency: 'INR',
      status: 'Payment Initiated',
      items: [{ sku: 'PNJ-001', name: 'Sea Shell Pearl Pendant', quantity: 1, price: 799, itemTotal: 799 }],
      customer: {
        name: 'Ananya Verma',
        phone: customerPhone,
        email: customerEmail,
        address: '42 Ring Road, Surat, Gujarat - 395002'
      }
    });

    // Also add an unpaid initiated order for a stranger to guarantee isolation
    const unpaidOrderId = `order_unpaid_${Date.now()}`;
    registerTestOrder({
      order_id: unpaidOrderId,
      receipt: `rcpt_unpaid_${Date.now()}`,
      amount: 49900,
      amount_paise: 49900,
      currency: 'INR',
      status: 'Payment Initiated',
      customer: {
        name: 'Unpaid Visitor',
        phone: '9999988888',
        email: customerEmail,
        address: 'Test'
      }
    });

    // 1. Customer verifies payment -> expects immediate +7 days expected delivery date & Order Confirmed status
    const signature = crypto
      .createHmac('sha256', rzpSecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    const verifyRes = await fetch(`${baseUrl}/api/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature
      })
    });
    assert.equal(verifyRes.status, 200);
    const verifyData = await verifyRes.json();
    assert.equal(verifyData.ok, true);
    assert.equal(verifyData.fulfillment_status, 'Order Confirmed');
    assert.match(verifyData.expected_delivery_date, /^\d{4}-\d{2}-\d{2}$/);
    const expectedEta = calculateExpectedDeliveryDate(verifyData.purchased_at, 7);
    assert.equal(verifyData.expected_delivery_date, expectedEta.isoDate);
    assert.ok(verifyData.order_token, 'verify-payment must return signed order_token');

    // 2. Unauthenticated email-only request must NOT leak orders (anti-IDOR protection)
    const idorRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail })
    });
    assert.equal(idorRes.status, 400);

    // 3. Unauthenticated admin access must fail with 401
    const unauthAdminRes = await fetch(`${baseUrl}/api/admin/orders`);
    assert.equal(unauthAdminRes.status, 401);

    // 3b. Loopback origin with custom port & trailing slash (http://127.0.0.1:3010/) must be allowed while external origin is blocked
    const loopbackRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://127.0.0.1:3010/'
      },
      body: JSON.stringify({ email: customerEmail, phone: customerPhone })
    });
    assert.equal(loopbackRes.status, 200);
    assert.equal(loopbackRes.headers.get('access-control-allow-origin'), 'http://127.0.0.1:3010');

    const evilCorsRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://untrusted-site.example'
      },
      body: JSON.stringify({ email: customerEmail, phone: customerPhone })
    });
    assert.equal(evilCorsRes.status, 403);

    // 4. Owner signs in to /api/admin/orders with passcode -> updates status & enters courier tracking manually
    const loginRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', passcode: adminSecret })
    });
    assert.equal(loginRes.status, 200);
    const loginCookie = loginRes.headers.get('set-cookie');
    assert.ok(loginCookie && loginCookie.includes('panooja_admin_session='), 'Login must set HttpOnly admin cookie');
    const cookieHeader = loginCookie.split(';')[0];

    // Step through stages: Order Packed -> Order Shipped -> Order In Transit
    const packedRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        order_id: orderId,
        fulfillment_status: 'Order Packed',
        note: 'Gift boxed in waterproof pouch.'
      })
    });
    assert.equal(packedRes.status, 200);
    const packedJson = await packedRes.json();
    assert.equal(packedJson.order.fulfillment_status, 'Order Packed');

    const transitRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        order_id: orderId,
        fulfillment_status: 'Order In Transit',
        courier_name: 'Delhivery',
        tracking_number: 'DLV778899001'
      })
    });
    assert.equal(transitRes.status, 200);
    const transitJson = await transitRes.json();
    assert.equal(transitJson.order.fulfillment_status, 'Order In Transit');
    assert.equal(transitJson.order.courier_name, 'Delhivery');
    assert.equal(transitJson.order.tracking_number, 'DLV778899001');
    assert.equal(transitJson.order.expected_delivery_date, expectedEta.isoDate);

    // 5. Logged-in Customer views orders via verified Google session cookie -> sees updated status, courier, tracking #, ETA
    const verifiedClientCookie = `panooja_client_session=${encodeURIComponent(
      signToken({ typ: 'client_session', email: customerEmail, verified: true })
    )}`;
    const custRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'GET',
      headers: { Cookie: verifiedClientCookie }
    });
    assert.equal(custRes.status, 200);
    const custData = await custRes.json();
    assert.equal(custData.ok, true);
    assert.equal(custData.verified_session, true);
    assert.equal(custData.orders.length, 1, 'Must return paid order and exclude unpaid initiated order');
    assert.equal(custData.orders[0].order_id, orderId);
    assert.equal(custData.orders[0].fulfillment_status, 'Order In Transit');
    assert.equal(custData.orders[0].courier_name, 'Delhivery');
    assert.equal(custData.orders[0].tracking_number, 'DLV778899001');
    assert.equal(custData.orders[0].expected_delivery_date, expectedEta.isoDate);

    // 6. Guest lookup with email + matching phone also retrieves updated tracking
    const guestLookupRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: customerEmail, phone: customerPhone })
    });
    assert.equal(guestLookupRes.status, 200);
    const guestLookupJson = await guestLookupRes.json();
    assert.equal(guestLookupJson.orders.length, 1);
    assert.equal(guestLookupJson.orders[0].tracking_number, 'DLV778899001');
  } finally {
    if (prevRzpSecret !== undefined) process.env.RAZORPAY_KEY_SECRET = prevRzpSecret;
    else delete process.env.RAZORPAY_KEY_SECRET;
    if (prevRzpId !== undefined) process.env.RAZORPAY_KEY_ID = prevRzpId;
    if (prevAdminSecret !== undefined) process.env.ORDER_ADMIN_SECRET = prevAdminSecret;
    else delete process.env.ORDER_ADMIN_SECRET;
  }
});

test('Order Tracking - owner manual order entry auto-calculates +7 days ETA and /manage-orders has noindex header', async () => {
  const prevAdminSecret = process.env.ORDER_ADMIN_SECRET;
  process.env.ORDER_ADMIN_SECRET = 'manual_admin_secret_99';

  try {
    const pageRes = await fetch(`${baseUrl}/manage-orders`);
    assert.equal(pageRes.status, 200);
    assert.match(pageRes.headers.get('x-robots-tag') || '', /noindex/i);
    const html = await pageRes.text();
    assert.ok(html.includes('manage-orders.js'), 'manage-orders page must load manage-orders.js');

    const manualOrderId = `PNJ_MAN_${Date.now()}`;
    CREATED_TEST_IDS.add(manualOrderId);

    const createRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Admin-Key': 'manual_admin_secret_99'
      },
      body: JSON.stringify({
        action: 'create_manual_order',
        order_id: manualOrderId,
        customer_name: 'Meera Patel',
        customer_phone: '9825011223',
        customer_email: 'meera@example.com',
        amount_rupees: 999,
        items_summary: 'Cat Eye Earring x 2',
        purchase_date: '2026-12-19',
        fulfillment_status: 'Order Shipped',
        courier_name: 'DTDC',
        tracking_number: 'DTDC554433'
      })
    });
    assert.equal(createRes.status, 201);
    const createdJson = await createRes.json();
    assert.equal(createdJson.ok, true);
    assert.equal(createdJson.order.expected_delivery_date, '2026-12-26');
    assert.equal(createdJson.order.fulfillment_status, 'Order Shipped');
    assert.equal(createdJson.order.courier_name, 'DTDC');
    assert.equal(createdJson.order.tracking_number, 'DTDC554433');

    // Invalid status validation must return 400
    const badUpdate = updateOrderTracking(manualOrderId, { fulfillment_status: 'Unknown Stage' });
    assert.equal(badUpdate.ok, false);
  } finally {
    if (prevAdminSecret !== undefined) process.env.ORDER_ADMIN_SECRET = prevAdminSecret;
    else delete process.env.ORDER_ADMIN_SECRET;
  }
});

test('Order Tracking - two-way Google Orders Script sync hydrates orders on cold instances and upserts tracking', async (t) => {
  const prevOrdersUrl = process.env.GOOGLE_ORDERS_SCRIPT_URL;
  const prevSecret = process.env.FORM_SECRET;
  const prevAdminSecret = process.env.ORDER_ADMIN_SECRET;

  const mockScriptUrl = 'https://script.google.com/macros/s/mock-panooja-orders/exec';
  process.env.GOOGLE_ORDERS_SCRIPT_URL = mockScriptUrl;
  process.env.FORM_SECRET = 'mock_sheet_secret_42';
  process.env.ORDER_ADMIN_SECRET = 'mock_admin_secret_42';

  const remoteOrderId = `PNJ_SHEET_${Date.now()}`;
  CREATED_TEST_IDS.add(remoteOrderId);
  const recordedPayloads = [];
  const remoteRows = new Map([
    [
      remoteOrderId,
      {
        order_id: remoteOrderId,
        receipt: remoteOrderId,
        payment_id: 'pay_sheet_001',
        purchased_at: '2026-12-19T06:00:00.000Z',
        status: 'Payment Verified',
        fulfillment_status: 'Order Packed',
        expected_delivery_date: '2026-12-26',
        courier_name: '',
        tracking_number: '',
        tracking_note: 'Packed in Surat',
        tracking_updated_at: '2026-12-19T06:10:00.000Z',
        customer_name: 'Kavya Rao',
        customer_phone: '9825098765',
        customer_email: 'kavya.sheet@example.com',
        delivery_address: '15 Adajan, Surat - 395009',
        items_json: JSON.stringify([{ sku: 'PNJ-002', name: 'Cat Eye Earring', quantity: 1, price: 259, itemTotal: 259 }]),
        tracking_history_json: JSON.stringify([{ status: 'Order Packed', timestamp: '2026-12-19T06:10:00.000Z', note: 'Packed in Surat' }]),
        total: 259,
        currency: 'INR'
      }
    ]
  ]);

  const origFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    if (String(url) === mockScriptUrl) {
      const body = JSON.parse(options.body || '{}');
      recordedPayloads.push(body);
      if (body.secret !== 'mock_sheet_secret_42') {
        return { ok: false, status: 401, json: async () => ({ ok: false }) };
      }
      if (body.action === 'list_orders') {
        return { ok: true, status: 200, json: async () => ({ ok: true, orders: Array.from(remoteRows.values()) }) };
      }
      if (body.record_type === 'tracking_updated' && body.order_id) {
        remoteRows.set(body.order_id, { ...(remoteRows.get(body.order_id) || {}), ...body });
        return { ok: true, status: 200, json: async () => ({ ok: true, status: 'updated', order_id: body.order_id }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return origFetch(url, options);
  });

  try {
    // 1. Admin GET triggers list_orders read-sync and hydrates remoteOrderId even though it is not on local disk
    const adminListRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'GET',
      headers: { 'X-Admin-Key': 'mock_admin_secret_42' }
    });
    assert.equal(adminListRes.status, 200);
    const adminListJson = await adminListRes.json();
    assert.equal(adminListJson.storage.sheet_sync_status, 'ok');
    assert.equal(adminListJson.storage.mode, 'google_sheets_sync');
    const syncedOrder = adminListJson.orders.find(o => o.order_id === remoteOrderId);
    assert.ok(syncedOrder, 'Admin dashboard must hydrate order from Google Orders Script');
    assert.equal(syncedOrder.fulfillment_status, 'Order Packed');
    assert.equal(syncedOrder.expected_delivery_date, '2026-12-26');

    // 2. Admin PATCH writes tracking update back to Google Orders Script
    const patchRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Key': 'mock_admin_secret_42' },
      body: JSON.stringify({
        order_id: remoteOrderId,
        fulfillment_status: 'Order Shipped',
        courier_name: 'BlueDart',
        tracking_number: 'BD11223344',
        note: 'Handed to BlueDart Surat.'
      })
    });
    assert.equal(patchRes.status, 200);
    const patchJson = await patchRes.json();
    assert.equal(patchJson.webhook_synced, true);
    assert.equal(remoteRows.get(remoteOrderId).tracking_number, 'BD11223344');
    assert.equal(remoteRows.get(remoteOrderId).courier_name, 'BlueDart');

    // 3. Remove local copy to simulate fresh cold Vercel instance, then verify customer /api/orders hydrates from Sheet
    const ordersPath = path.resolve('data/orders.json');
    const savedLocal = JSON.parse(fs.readFileSync(ordersPath, 'utf8'));
    fs.writeFileSync(ordersPath, JSON.stringify(savedLocal.filter(o => o.order_id !== remoteOrderId), null, 2), 'utf8');

    const custRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'kavya.sheet@example.com', phone: '9825098765' })
    });
    assert.equal(custRes.status, 200);
    const custJson = await custRes.json();
    assert.equal(custJson.storage_durable, true);
    assert.equal(custJson.sheet_sync_status, 'ok');
    assert.equal(custJson.orders.length, 1);
    assert.equal(custJson.orders[0].fulfillment_status, 'Order Shipped');
    assert.equal(custJson.orders[0].courier_name, 'BlueDart');
    assert.equal(custJson.orders[0].tracking_number, 'BD11223344');
    assert.equal(custJson.orders[0].expected_delivery_date, '2026-12-26');
    assert.ok(recordedPayloads.some(p => p.action === 'list_orders'));
    assert.ok(recordedPayloads.some(p => p.record_type === 'tracking_updated'));
  } finally {
    if (prevOrdersUrl !== undefined) process.env.GOOGLE_ORDERS_SCRIPT_URL = prevOrdersUrl;
    else delete process.env.GOOGLE_ORDERS_SCRIPT_URL;
    if (prevSecret !== undefined) process.env.FORM_SECRET = prevSecret;
    else delete process.env.FORM_SECRET;
    if (prevAdminSecret !== undefined) process.env.ORDER_ADMIN_SECRET = prevAdminSecret;
    else delete process.env.ORDER_ADMIN_SECRET;
  }
});

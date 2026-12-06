import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import createOrderHandler, { buildRazorpayOrderOptions } from '../api/create-order.js';
import verifyPaymentHandler from '../api/verify-payment.js';
import earlyAccessHandler, { saveLeadLocally } from '../api/early-access.js';
import { calculateOrderTotal, getCatalog } from '../api/_lib/catalog-service.js';
import { saveOrder } from '../api/_lib/order-store.js';
import { createAppServer } from '../server.js';

let server;
let baseUrl = '';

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
});

function createMockReqRes({ method = 'POST', body = {}, origin = '', ip = '203.0.113.10' } = {}) {
  const headersMap = {};
  if (origin) headersMap.origin = origin;
  headersMap['x-forwarded-for'] = ip;

  let statusCode = 200;
  let jsonBody = null;
  let ended = false;
  const responseHeaders = {};

  const req = {
    method,
    headers: headersMap,
    socket: { remoteAddress: ip },
    body
  };

  const res = {
    setHeader(k, v) { responseHeaders[k.toLowerCase()] = v; },
    getHeader(k) { return responseHeaders[k.toLowerCase()]; },
    status(code) { statusCode = code; return this; },
    json(data) { jsonBody = data; ended = true; return this; },
    end() { ended = true; return this; }
  };

  return {
    req,
    res,
    getState: () => ({ statusCode, jsonBody, responseHeaders, ended })
  };
}

test('Security Hardening - server enforces CSP without script unsafe-inline and blocks internal files', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  const csp = res.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("default-src 'self'"), 'CSP must set default-src self');
  const scriptSrcMatch = csp.match(/script-src\s+([^;]+)/);
  assert.ok(scriptSrcMatch && !scriptSrcMatch[1].includes('unsafe-inline'), 'script-src must not allow unsafe-inline');
  assert.ok(csp.includes("frame-ancestors 'self'"), 'CSP must include frame-ancestors');
  assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  assert.ok(res.headers.get('permissions-policy'));

  const blockedPaths = [
    '/lib',
    '/lib/security.js',
    '/api',
    '/api/_lib/security.js',
    '/api/_lib/catalog-service.js',
    '/api/_lib/order-store.js',
    '/api/_lib/catalog-service',
    '/api/_lib/order-store',
    '/api/catalog-service.js',
    '/api/order-store.js',
    '/api/catalog-service',
    '/api/order-store',
    '/server.js',
    '/package.json',
    '/package-lock.json',
    '/vercel.json',
    '/test/server-security.test.js',
    '/ECOM_UPGRADE_REPORT.md',
    '/README.txt'
  ];
  for (const blockedPath of blockedPaths) {
    const blockedRes = await fetch(`${baseUrl}${blockedPath}`);
    assert.equal(blockedRes.status, 403, `${blockedPath} must return 403 Forbidden`);
  }
});

test('Security Hardening - HTML files contain zero executable inline script tags or inline event handlers', () => {
  const htmlFiles = fs.readdirSync('.').filter(f => f.endsWith('.html'));
  assert.ok(htmlFiles.length >= 9);

  for (const file of htmlFiles) {
    const content = fs.readFileSync(file, 'utf8');
    // Match <script> tags without src attribute that are not type="application/ld+json"
    const scriptTags = content.match(/<script\b[^>]*>/gi) || [];
    for (const tag of scriptTags) {
      const hasSrc = /\bsrc\s*=/i.test(tag);
      const isJsonLd = /type\s*=\s*["']application\/ld\+json["']/i.test(tag);
      assert.ok(hasSrc || isJsonLd, `${file} must not contain inline executable script tags: ${tag}`);
    }
    const inlineEventMatch = content.match(/\bon(?:click|error|load|submit|change|input|focus|blur|keyup|keydown)\s*=/i);
    assert.equal(inlineEventMatch, null, `${file} must not contain inline event attributes`);
  }
});

test('Security Hardening - create-order rejects cross-origin browser requests and raw amount bypass', async () => {
  const corsCtx = createMockReqRes({
    origin: 'https://untrusted-site.example',
    body: { order_channel: 'whatsapp', items: [{ sku: 'PNJ-001', quantity: 1 }] }
  });
  await createOrderHandler(corsCtx.req, corsCtx.res);
  assert.equal(corsCtx.getState().statusCode, 403);

  const amountBypassCtx = createMockReqRes({
    ip: '198.51.100.21',
    body: { order_channel: 'whatsapp', amount_in_rupees: 1, amount: 100 }
  });
  await createOrderHandler(amountBypassCtx.req, amountBypassCtx.res);
  assert.equal(amountBypassCtx.getState().statusCode, 400);
  assert.equal(amountBypassCtx.getState().jsonBody.ok, false);
});

test('Security Hardening - catalog enforces quantity <= currentStock when stock is set', async () => {
  const catalog = await getCatalog();
  const limitedProduct = Array.from(catalog.values()).find(p => p.isActive && !p.isOutOfStock && p.currentStock > 0 && p.currentStock < 20);
  if (limitedProduct) {
    const res = await calculateOrderTotal([{ sku: limitedProduct.sku, quantity: limitedProduct.currentStock + 1 }]);
    assert.equal(res.ok, false);
    assert.match(res.error, /left in stock/);
  }
});

test('Security Hardening - verify-payment validates signature format and rejects payment ID replay', async () => {
  const orderId = `order_replay_${Date.now()}`;
  saveOrder({
    order_id: orderId,
    receipt: `rcpt_${Date.now()}`,
    amount: 53900,
    currency: 'INR',
    status: 'Payment Verified',
    razorpay_payment_id: 'pay_original_123'
  });

  const secret = process.env.RAZORPAY_KEY_SECRET || 'test_secret_fallback';
  const prevSecret = process.env.RAZORPAY_KEY_SECRET;
  const prevKeyId = process.env.RAZORPAY_KEY_ID;
  process.env.RAZORPAY_KEY_SECRET = secret;
  delete process.env.RAZORPAY_KEY_ID;

  try {
    // Bad signature format -> 400
    const badSigCtx = createMockReqRes({
      ip: '198.51.100.31',
      body: {
        razorpay_order_id: orderId,
        razorpay_payment_id: 'pay_other_456',
        razorpay_signature: 'not-a-hex-sha256'
      }
    });
    await verifyPaymentHandler(badSigCtx.req, badSigCtx.res);
    assert.equal(badSigCtx.getState().statusCode, 400);

    // Valid HMAC for DIFFERENT payment ID on already-verified order -> 409 Conflict
    const replaySig = crypto.createHmac('sha256', secret).update(`${orderId}|pay_other_456`).digest('hex');
    const replayCtx = createMockReqRes({
      ip: '198.51.100.32',
      body: {
        razorpay_order_id: orderId,
        razorpay_payment_id: 'pay_other_456',
        razorpay_signature: replaySig
      }
    });
    await verifyPaymentHandler(replayCtx.req, replayCtx.res);
    assert.equal(replayCtx.getState().statusCode, 409);

    // Same verified payment ID -> idempotent 200 OK
    const sameSig = crypto.createHmac('sha256', secret).update(`${orderId}|pay_original_123`).digest('hex');
    const sameCtx = createMockReqRes({
      ip: '198.51.100.33',
      body: {
        razorpay_order_id: orderId,
        razorpay_payment_id: 'pay_original_123',
        razorpay_signature: sameSig
      }
    });
    await verifyPaymentHandler(sameCtx.req, sameCtx.res);
    assert.equal(sameCtx.getState().statusCode, 200);
    assert.equal(sameCtx.getState().jsonBody.ok, true);
  } finally {
    if (prevSecret !== undefined) process.env.RAZORPAY_KEY_SECRET = prevSecret;
    else delete process.env.RAZORPAY_KEY_SECRET;
    if (prevKeyId !== undefined) process.env.RAZORPAY_KEY_ID = prevKeyId;
  }
});

test('Security Hardening - Razorpay order notes values are truncated to max 256 chars', () => {
  const longAddress = 'A'.repeat(420);
  const longPromo = 'P'.repeat(300);
  const options = buildRazorpayOrderOptions({
    amountInPaise: 53900,
    receipt: 'rcpt_test_1',
    customerName: 'N'.repeat(280),
    customerPhone: '9876543210',
    customerEmail: 'user@example.com',
    deliveryAddress: longAddress,
    promoCode: longPromo
  });

  assert.equal(options.notes.delivery_address.length, 256);
  assert.equal(options.notes.customer_name.length, 256);
  assert.equal(options.notes.promo_code.length, 256);
});

test('Security Hardening - early-access returns 503/502 on read-only FS unless webhook succeeds', async (t) => {
  const primaryDataDir = path.resolve('data');
  const origMkdirSync = fs.mkdirSync;
  const origAccessSync = fs.accessSync;
  const origWriteFileSync = fs.writeFileSync;

  const isPrimaryDataPath = (target) => {
    const resolved = path.resolve(String(target));
    return resolved === primaryDataDir || resolved.startsWith(primaryDataDir + path.sep);
  };
  const makeErofs = () => Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' });

  t.mock.method(fs, 'mkdirSync', (target, ...args) => {
    if (isPrimaryDataPath(target)) throw makeErofs();
    return origMkdirSync.call(fs, target, ...args);
  });
  t.mock.method(fs, 'accessSync', (target, ...args) => {
    if (isPrimaryDataPath(target)) throw makeErofs();
    return origAccessSync.call(fs, target, ...args);
  });
  t.mock.method(fs, 'writeFileSync', (target, ...args) => {
    if (isPrimaryDataPath(target)) throw makeErofs();
    return origWriteFileSync.call(fs, target, ...args);
  });

  const uniqueEmail = `readonly-${Date.now()}@example.com`;
  const localSave = saveLeadLocally({ email: uniqueEmail, name: 'Read Only Test' });
  assert.equal(localSave.ok, true, 'os.tmpdir() fallback should write when primary data dir is read-only');
  assert.equal(localSave.durable, false, 'os.tmpdir() fallback must be marked non-durable');

  const prevUrl = process.env.GOOGLE_APPS_SCRIPT_URL;
  const prevSecret = process.env.FORM_SECRET;

  try {
    // 1. Read-only FS without webhook configured -> 503 (never silently return 200)
    delete process.env.GOOGLE_APPS_SCRIPT_URL;
    delete process.env.FORM_SECRET;

    const noWebhookCtx = createMockReqRes({
      ip: '198.51.100.81',
      body: { email: `nohook-${Date.now()}@example.com`, name: 'Test User' }
    });
    await earlyAccessHandler(noWebhookCtx.req, noWebhookCtx.res);
    assert.equal(noWebhookCtx.getState().statusCode, 503);
    assert.equal(noWebhookCtx.getState().jsonBody.ok, false);
    assert.equal(noWebhookCtx.getState().jsonBody.status, 'error');
    assert.match(noWebhookCtx.getState().jsonBody.message, /temporarily unavailable/i);

    // 2. Read-only FS with configured webhook that fails -> 502
    process.env.GOOGLE_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/test-webhook/exec';
    process.env.FORM_SECRET = 'test_form_secret';
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: false,
      status: 500,
      json: async () => ({ ok: false })
    }));

    const failedWebhookCtx = createMockReqRes({
      ip: '198.51.100.82',
      body: { email: `badhook-${Date.now()}@example.com`, name: 'Test User' }
    });
    await earlyAccessHandler(failedWebhookCtx.req, failedWebhookCtx.res);
    assert.equal(failedWebhookCtx.getState().statusCode, 502);
    assert.equal(failedWebhookCtx.getState().jsonBody.ok, false);
    assert.equal(failedWebhookCtx.getState().jsonBody.status, 'error');

    // 3. Read-only FS with configured webhook that succeeds -> 200
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: true, status: 'created' })
    }));

    const okWebhookCtx = createMockReqRes({
      ip: '198.51.100.83',
      body: { email: `okhook-${Date.now()}@example.com`, name: 'Test User' }
    });
    await earlyAccessHandler(okWebhookCtx.req, okWebhookCtx.res);
    assert.equal(okWebhookCtx.getState().statusCode, 200);
    assert.equal(okWebhookCtx.getState().jsonBody.ok, true);
  } finally {
    if (prevUrl !== undefined) process.env.GOOGLE_APPS_SCRIPT_URL = prevUrl;
    else delete process.env.GOOGLE_APPS_SCRIPT_URL;
    if (prevSecret !== undefined) process.env.FORM_SECRET = prevSecret;
    else delete process.env.FORM_SECRET;
  }
});

test('Security Hardening - early-access returns 200 when durable local data/leads.json write succeeds without webhook', async () => {
  const prevUrl = process.env.GOOGLE_APPS_SCRIPT_URL;
  const prevSecret = process.env.FORM_SECRET;
  delete process.env.GOOGLE_APPS_SCRIPT_URL;
  delete process.env.FORM_SECRET;

  try {
    const ctx = createMockReqRes({
      ip: '198.51.100.84',
      body: { email: `durable-${Date.now()}@example.com`, name: 'Durable Test User' }
    });
    await earlyAccessHandler(ctx.req, ctx.res);
    assert.equal(ctx.getState().statusCode, 200);
    assert.equal(ctx.getState().jsonBody.ok, true);
  } finally {
    if (prevUrl !== undefined) process.env.GOOGLE_APPS_SCRIPT_URL = prevUrl;
    if (prevSecret !== undefined) process.env.FORM_SECRET = prevSecret;
  }
});

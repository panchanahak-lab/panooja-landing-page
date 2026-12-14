import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import createOrderHandler from '../api/create-order.js';

const ACTIVE_HTML_PAGES = [
  'index.html',
  'cart.html',
  'checkout.html',
  'contact.html',
  'shipping.html',
  'returns.html',
  'privacy.html',
  'terms.html',
  '404.html'
];

test('Storefront - WhatsApp is strictly support/inquiry (no ordering buttons or copy)', () => {
  const forbiddenPhrases = [
    /Order via WhatsApp/i,
    /Buy via WhatsApp/i,
    /Easy WhatsApp ordering/i,
    /Pay by UPI after we confirm your order on WhatsApp/i,
    /Orders are confirmed on WhatsApp/i,
    /WhatsApp Orders/i
  ];

  for (const file of [...ACTIVE_HTML_PAGES, 'cart.js', 'script.js']) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of forbiddenPhrases) {
      assert.doesNotMatch(content, pattern, `${file} must not contain ${pattern}`);
    }
  }
});

test('Storefront - all active HTML pages include quick WhatsApp support link and synced asset versions', () => {
  for (const file of ACTIVE_HTML_PAGES) {
    const html = fs.readFileSync(file, 'utf8');
    assert.ok(html.includes('id="floatingWhatsApp"'), `${file} must include floating WhatsApp support button`);
    assert.ok(html.includes('styles.css?v=24'), `${file} must reference styles.css?v=24`);
    assert.ok(html.includes('cart.js?v=16'), `${file} must reference cart.js?v=16`);
    assert.ok(html.includes('script.js?v=18'), `${file} must reference script.js?v=18`);
  }

  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.ok(indexHtml.includes('Ask on WhatsApp'), 'Quick View must label WhatsApp action as Ask on WhatsApp');
  assert.ok(!indexHtml.includes('id="checkoutWhatsappBtn"'), 'Checkout modal must not include WhatsApp order button');

  const checkoutHtml = fs.readFileSync('checkout.html', 'utf8');
  assert.ok(!checkoutHtml.includes('id="pageCheckoutWhatsappBtn"'), 'Checkout page must not include WhatsApp order button');
  assert.ok(checkoutHtml.includes('id="pageCheckoutWhatsappHelpLink"'), 'Checkout page must include WhatsApp support link');
});

test('Storefront - mobile product grid configures 4 columns to fit 8 products on screen', () => {
  const css = fs.readFileSync('styles.css', 'utf8');
  const mobileMediaMatch = css.match(/@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*$/);
  assert.ok(mobileMediaMatch, 'Mobile breakpoint <= 767px must exist');
  assert.match(mobileMediaMatch[0], /\.product-grid\s*\{[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(mobileMediaMatch[0], /\.signature-grid[\s\S]*?grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(mobileMediaMatch[0], /\.product-card\s+\.carousel-arrow\s*\{\s*display:\s*none;\s*\}/);
});

test('Storefront - preserved payment flag and legal SLA constraints remain intact', () => {
  const cfg = fs.readFileSync('config.js', 'utf8');
  assert.match(cfg, /ONLINE_PAYMENTS_ENABLED:\s*false/);
  assert.match(cfg, /GRIEVANCE_NAME:\s*'Panooja Jweles'/);

  const returnsHtml = fs.readFileSync('returns.html', 'utf8');
  assert.ok(returnsHtml.includes('5–7 working days'), 'returns.html SLA must remain 5-7 working days');

  const termsHtml = fs.readFileSync('terms.html', 'utf8');
  assert.ok(termsHtml.includes('3–5 working days'), 'terms.html SLA must remain 3-5 working days');
});

test('Create Order API - checks Apps Script JSON body ok/status when webhook returns HTTP 200', async (t) => {
  const prevOrdersUrl = process.env.GOOGLE_ORDERS_SCRIPT_URL;
  const prevAppsUrl = process.env.GOOGLE_APPS_SCRIPT_URL;
  const prevSecret = process.env.FORM_SECRET;

  process.env.GOOGLE_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/test-webhook/exec';
  delete process.env.GOOGLE_ORDERS_SCRIPT_URL;
  process.env.FORM_SECRET = 'test_secret';

  try {
    t.mock.method(globalThis, 'fetch', async () => ({
      ok: true,
      status: 200,
      json: async () => ({ ok: false, status: 'error', message: 'Rejected' })
    }));

    let statusCode = 0;
    let jsonBody = null;
    await createOrderHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.91' },
      socket: { remoteAddress: '198.51.100.91' },
      body: {
        order_channel: 'whatsapp',
        receipt: `INQ-HOOK-${Date.now()}`,
        items: [{ sku: 'PNJ-001', quantity: 1 }],
        customer_name: 'Tester',
        customer_phone: '9876543210',
        delivery_address: '101 Surat Road, Surat - 395007'
      }
    }, {
      setHeader() {},
      status(code) { statusCode = code; return this; },
      json(data) { jsonBody = data; return this; },
      end() { return this; }
    });

    assert.equal(statusCode, 200);
    assert.equal(jsonBody.forwarded_to_sheet, false, 'Must treat JSON { ok: false } webhook body as not forwarded');
  } finally {
    if (prevOrdersUrl !== undefined) process.env.GOOGLE_ORDERS_SCRIPT_URL = prevOrdersUrl;
    else delete process.env.GOOGLE_ORDERS_SCRIPT_URL;
    if (prevAppsUrl !== undefined) process.env.GOOGLE_APPS_SCRIPT_URL = prevAppsUrl;
    else delete process.env.GOOGLE_APPS_SCRIPT_URL;
    if (prevSecret !== undefined) process.env.FORM_SECRET = prevSecret;
    else delete process.env.FORM_SECRET;
  }
});

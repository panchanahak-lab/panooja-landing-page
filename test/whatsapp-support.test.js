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
    assert.ok(html.includes('styles.css?v=30'), `${file} must reference styles.css?v=30`);
    assert.ok(html.includes('auth.js?v=8'), `${file} must reference auth.js?v=8`);
    assert.ok(html.includes('cart.js?v=19'), `${file} must reference cart.js?v=19`);
    assert.ok(html.includes('script.js?v=21'), `${file} must reference script.js?v=21`);
  }

  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.ok(indexHtml.includes('Ask on WhatsApp'), 'Quick View must label WhatsApp action as Ask on WhatsApp');
  assert.ok(!indexHtml.includes('id="checkoutWhatsappBtn"'), 'Checkout modal must not include WhatsApp order button');

  const checkoutHtml = fs.readFileSync('checkout.html', 'utf8');
  assert.ok(!checkoutHtml.includes('id="pageCheckoutWhatsappBtn"'), 'Checkout page must not include WhatsApp order button');
  assert.ok(checkoutHtml.includes('id="pageCheckoutWhatsappHelpLink"'), 'Checkout page must include WhatsApp support link');
});

test('Storefront - mobile product grid configures 2 columns (left and right pairs)', () => {
  const css = fs.readFileSync('styles.css', 'utf8');
  const mobileMediaMatch = css.match(/@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*$/);
  assert.ok(mobileMediaMatch, 'Mobile breakpoint <= 767px must exist');
  assert.match(mobileMediaMatch[0], /\.product-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(mobileMediaMatch[0], /\.signature-grid[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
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
  assert.ok(termsHtml.includes('304/316 L stainless steel'), 'terms.html general material copy must use 304/316 L');
});

test('Storefront - non-product 304L copy replaced with 304/316 L while keeping per-product steel spec support', () => {
  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.ok(indexHtml.includes('304/316 L STAINLESS STEEL'), 'Hero eyebrow must reference 304/316 L');
  assert.ok(indexHtml.includes('Skin-friendly 304/316 L steel'), 'Trust strip heading must reference 304/316 L');
  assert.ok(indexHtml.includes('304/316 L stainless steel'), 'Site sections and FAQ must reference 304/316 L');
  assert.ok(indexHtml.includes('id="qvHighlightSteel">304L Stainless Steel</span>'), 'Product Quick View badge preserves per-product default');

  const outsideProductHtml = indexHtml.replace(/id="qvHighlightSteel"[\s\S]*?id="qvHighlightSkin"[^<]*<\/span>/, '');
  assert.doesNotMatch(outsideProductHtml, /\b304L\b/, 'Website copy outside per-product highlights must not contain 304L');

  const termsHtml = fs.readFileSync('terms.html', 'utf8');
  assert.doesNotMatch(termsHtml, /\b304L\b/, 'terms.html must not contain 304L');

  const scriptJs = fs.readFileSync('script.js', 'utf8');
  assert.ok(scriptJs.includes('304/316 L stainless steel'), 'Homepage DEFAULT_SEO must reference 304/316 L');
});

test('Storefront - shipping delivery timelines updated to 5-7 business days across pages and JSON-LD', () => {
  for (const file of ['index.html', 'cart.html', 'checkout.html', 'shipping.html']) {
    const html = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(html, /2\s*[–-]\s*5\s*business days/i, `${file} must not contain old 2-5 business days`);
    assert.ok(html.includes('5–7 business days'), `${file} must display 5-7 business days`);
  }

  const shippingHtml = fs.readFileSync('shipping.html', 'utf8');
  assert.doesNotMatch(shippingHtml, /2 to 4 business days|3 to 5 business days/i, 'shipping.html regional timelines must reflect 5-7 days');

  const scriptJs = fs.readFileSync('script.js', 'utf8');
  const productSeoJs = fs.readFileSync('api/product-seo.js', 'utf8');
  for (const [label, src] of [['script.js', scriptJs], ['api/product-seo.js', productSeoJs]]) {
    assert.match(src, /'transitTime':\s*\{\s*'@type':\s*'QuantitativeValue',\s*'minValue':\s*5,\s*'maxValue':\s*7/, `${label} transitTime schema must use 5-7 days`);
  }
});

test('Storefront - hero section uses responsive multi-category product slider', () => {
  const indexHtml = fs.readFileSync('index.html', 'utf8');
  assert.ok(indexHtml.includes('id="heroHeadline"'), 'Hero must preserve #heroHeadline for H1/H2 SEO swap');
  assert.ok(indexHtml.includes('id="heroSliderStage"'), 'Hero must render #heroSliderStage');
  assert.ok(indexHtml.includes('id="heroSliderTrack"'), 'Hero must render #heroSliderTrack');
  assert.ok(indexHtml.includes('id="heroSliderTabs"'), 'Hero must render category #heroSliderTabs');

  const css = fs.readFileSync('styles.css', 'utf8');
  assert.ok(css.includes('.hero-slider-stage'), 'styles.css must define .hero-slider-stage');
  const mobileMediaMatch = css.match(/@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*$/);
  assert.ok(mobileMediaMatch[0].includes('.hero-slider-viewport'), 'Mobile CSS <= 767px must optimize hero slider viewport');
});

test('Storefront - Everstylish and Eternz UX upgrades exist cleanly without fake reviews', () => {
  const indexHtml = fs.readFileSync('index.html', 'utf8');
  for (const idAttr of [
    'id="navSearchBtn"',
    'id="navWishlistBtn"',
    'id="mobileMenuWishlistBtn"',
    'id="wishlistDrawer"',
    'id="headerSearchDrawer"',
    'id="quickDiscovery"',
    'id="catalogSearchInput"',
    'id="catalogSortSelect"',
    'id="savedFilterBtn"',
    'id="shopShippingNudge"',
    'id="stylingGuide"',
    'id="quickViewPromoNudge"',
    'id="quickViewWishlistBtn"'
  ]) {
    assert.ok(indexHtml.includes(idAttr), `index.html must include ${idAttr}`);
  }

  for (const subPage of ['cart.html', 'checkout.html', 'contact.html', 'shipping.html', 'returns.html', 'privacy.html', 'terms.html', '404.html']) {
    const html = fs.readFileSync(subPage, 'utf8');
    assert.ok(html.includes('id="navWishlistLink"'), `${subPage} must include header wishlist link`);
  }

  // Must not contain duplicate HTML id attributes across index.html
  const idMatches = Array.from(indexHtml.matchAll(/\bid="([^"]+)"/g), m => m[1]);
  const seenIds = new Set();
  for (const id of idMatches) {
    assert.ok(!seenIds.has(id), `index.html must not contain duplicate id="${id}"`);
    seenIds.add(id);
  }

  // Must not inject fake customer ratings/stars or inline event handlers
  assert.doesNotMatch(indexHtml, /Verified Buyer|Instagram Famous|★/, 'Must not contain fabricated ratings/reviews or emoji badge spam');

  const scriptJs = fs.readFileSync('script.js', 'utf8');
  assert.ok(scriptJs.includes('panooja_wishlist'), 'script.js must persist wishlist items in localStorage');
  assert.ok(scriptJs.includes('renderQuickDiscovery'), 'script.js must hydrate circular discovery strip');
  assert.ok(scriptJs.includes('syncQuickViewPromoNudge'), 'script.js must surface active public coupon in Quick View');
  assert.ok(scriptJs.includes('product-save-pill'), 'script.js must render restrained MRP % savings pill');

  const css = fs.readFileSync('styles.css', 'utf8');
  assert.ok(css.includes('.quick-discovery'), 'styles.css must define .quick-discovery');
  assert.ok(css.includes('.styling-grid'), 'styles.css must define .styling-grid');
  assert.ok(css.includes('.wishlist-heart-btn'), 'styles.css must define .wishlist-heart-btn');
});

test('Storefront - replacement policy requires reporting within 12 hours and removes 7-day claims', () => {
  const forbidden7Day = /7\s*[–-]?\s*day\s+replacement|within\s+7\s+(?:calendar\s+)?days/i;
  for (const file of [...ACTIVE_HTML_PAGES, 'cart.js', 'script.js', 'api/product-seo.js']) {
    const content = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(content, forbidden7Day, `${file} must not claim 7-day replacement`);
  }

  for (const file of ['index.html', 'returns.html', 'checkout.html', 'cart.js', 'script.js', 'api/product-seo.js']) {
    const content = fs.readFileSync(file, 'utf8');
    assert.match(content, /within 12\s*(?:<\/strong>)?\s*hours/i, `${file} must specify reporting within 12 hours`);
  }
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

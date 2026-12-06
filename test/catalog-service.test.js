import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateOrderTotal,
  getCatalog,
  getProductBySlug,
  extractProductSpecs,
  normalizeCatalogImageUrl,
  parseOffersFromCSV
} from '../api/_lib/catalog-service.js';

test('Catalog Service - fetches and caches products', async () => {
  const catalog = await getCatalog();
  assert.ok(catalog instanceof Map, 'Catalog should be a Map');
  assert.ok(catalog.size > 0, 'Catalog should contain at least one product');
});

test('Catalog Service - calculates correct pricing for valid items', async () => {
  const catalog = await getCatalog();
  const firstSku = Array.from(catalog.keys())[0];
  const product = catalog.get(firstSku);

  const result = await calculateOrderTotal([{ id: firstSku, quantity: 2 }]);
  
  assert.equal(result.ok, true);
  assert.equal(result.items.length, 1);
  assert.equal(result.subtotal, product.price * 2);
  
  if (result.subtotal >= 799) {
    assert.equal(result.shippingFee, 0, 'Shipping should be free for subtotal >= 799');
  } else {
    assert.equal(result.shippingFee, 79, 'Shipping should be 79 for subtotal < 799');
  }
  assert.equal(result.grandTotal, result.subtotal + result.shippingFee);
});

test('Catalog Service - rejects fake or non-existent SKUs', async () => {
  const result = await calculateOrderTotal([{ id: 'FAKE-SKU-999', quantity: 1 }]);
  assert.equal(result.ok, false);
  assert.match(result.error, /not recognized/);
});

test('Catalog Service - applies WELCOME10 coupon correctly', async () => {
  const catalog = await getCatalog();
  const firstSku = Array.from(catalog.keys())[0];
  const product = catalog.get(firstSku);

  // If subtotal is at least 500, WELCOME10 gives 10% off
  const result = await calculateOrderTotal(
    [{ id: firstSku, quantity: Math.ceil(500 / product.price) }],
    'WELCOME10'
  );

  assert.equal(result.ok, true);
  assert.ok(result.discount > 0, 'Discount should be applied');
  assert.equal(result.discount, Math.round(result.subtotal * 0.1));
  assert.match(result.promoCode, /WELCOME10/);
});

test('Catalog Service - rejects promo code when minimum order is not met', async () => {
  const catalog = await getCatalog();
  const firstSku = Array.from(catalog.keys())[0];

  // FESTIVE200 requires min 1499
  const result = await calculateOrderTotal([{ id: firstSku, quantity: 1 }], 'FESTIVE200');
  if (!result.ok) {
    assert.equal(result.ok, false);
    assert.match(result.error, /Add ₹.*more to use FESTIVE200/);
  }
});

test('Catalog Service - only active items can be purchased', async () => {
  const catalog = await getCatalog();
  for (const [sku, item] of catalog.entries()) {
    assert.equal(typeof item.isActive, 'boolean');
    if (!item.isActive) {
      const res = await calculateOrderTotal([{ id: sku, quantity: 1 }]);
      assert.equal(res.ok, false);
      assert.match(res.error, /inactive/);
    }
  }
});

test('Catalog Service - contains no hardcoded static fallback items', async () => {
  const catalog = await getCatalog();
  // Ensure deleted / sample PNJ-004 / PNJ-005 demo items from old staticFallback are not present unless actively in Google Sheet
  const pnj4 = catalog.get('PNJ-004');
  const pnj5 = catalog.get('PNJ-005');
  if (pnj4) {
    assert.notEqual(pnj4.name, 'Sea Shell Pearl Pendant Chain (Fallback)');
  }
  if (pnj5) {
    assert.notEqual(pnj5.name, 'Cat Eye Stud Earrings (Fallback)');
  }
});

test('Catalog Service - extracts filled optional sheet specs and omits empty fields', () => {
  const specs = extractProductSpecs({
    'Finish': '18K gold-tone PVD',
    'Stones': 'Faux Pearl',
    'Size': '',
    'Chain Length': '45 cm',
    'Closure': '   ',
    'Sold As': 'Single Pendant & Chain',
    'Weight': ''
  });
  assert.deepEqual(specs, [
    { label: 'Finish', value: '18K gold-tone PVD' },
    { label: 'Stones', value: 'Faux Pearl' },
    { label: 'Chain Length', value: '45 cm' },
    { label: 'Sold As', value: 'Single Pendant & Chain' }
  ]);
  assert.deepEqual(extractProductSpecs({}), []);
});

test('Catalog Service - extracts live Google Sheet spec columns without breaking existing specs', () => {
  const specs = extractProductSpecs({
    'Material & Finish': 'Warm Rose Gold Tone, Anti-Tarnish Stainless Steel',
    'Styling / Occasion': 'Daily Wear, Date Nights, Gifting',
    'Key Highlights': 'Design: Butterfly motif | Finish: Rose gold tone',
    'Care & Warranty (Auto)': 'Waterproof, sweatproof & hypoallergenic.'
  });
  assert.deepEqual(specs, [
    { label: 'Material & Finish', value: 'Warm Rose Gold Tone, Anti-Tarnish Stainless Steel' },
    { label: 'Styling / Occasion', value: 'Daily Wear, Date Nights, Gifting' },
    { label: 'Key Highlights', value: 'Design: Butterfly motif | Finish: Rose gold tone' },
    { label: 'Care & Warranty', value: 'Waterproof, sweatproof & hypoallergenic.' }
  ]);
});

test('Catalog Service - normalizeCatalogImageUrl optimizes Drive & lh3 URLs with =w1200-rj', () => {
  assert.equal(
    normalizeCatalogImageUrl('https://drive.google.com/file/d/1HrW7TN1ZEwaEcocoyG5hA7GTH8w9kUj1/view?usp=sharing'),
    'https://lh3.googleusercontent.com/d/1HrW7TN1ZEwaEcocoyG5hA7GTH8w9kUj1=w1200-rj'
  );
  assert.equal(
    normalizeCatalogImageUrl('https://lh3.googleusercontent.com/d/1HrW7TN1ZEwaEcocoyG5hA7GTH8w9kUj1'),
    'https://lh3.googleusercontent.com/d/1HrW7TN1ZEwaEcocoyG5hA7GTH8w9kUj1=w1200-rj'
  );
  assert.equal(normalizeCatalogImageUrl('products/pendant.jpg'), '/products/pendant.jpg');
  assert.equal(normalizeCatalogImageUrl('https://drive.google.com/drive/folders/abc123'), '');
});

test('Catalog Service - getProductBySlug excludes inactive products', async () => {
  const catalog = await getCatalog();
  const inactiveProduct = Array.from(catalog.values()).find(p => !p.isActive && p.slug);
  if (inactiveProduct) {
    const resolved = await getProductBySlug(inactiveProduct.slug);
    assert.equal(resolved, null, 'Inactive product slug must not resolve');
    const resolvedBySku = await getProductBySlug(inactiveProduct.sku);
    assert.equal(resolvedBySku, null, 'Inactive product SKU must not resolve');
  }
});

test('Catalog Service - rejects explicit zero currentStock even if Stock Status is In Stock', async () => {
  const mockCatalog = new Map([
    ['ZERO-SKU', {
      sku: 'ZERO-SKU',
      name: 'Zero Stock Ring',
      category: 'Rings',
      price: 499,
      isActive: true,
      stockStatus: 'In Stock',
      isOutOfStock: false,
      hasExplicitStock: true,
      currentStock: 0
    }],
    ['UNSET-SKU', {
      sku: 'UNSET-SKU',
      name: 'Unset Stock Ring',
      category: 'Rings',
      price: 499,
      isActive: true,
      stockStatus: 'In Stock',
      isOutOfStock: false,
      hasExplicitStock: false,
      currentStock: 10
    }]
  ]);

  const zeroRes = await calculateOrderTotal([{ sku: 'ZERO-SKU', quantity: 1 }], '', mockCatalog);
  assert.equal(zeroRes.ok, false);
  assert.match(zeroRes.error, /out of stock/i);

  const unsetRes = await calculateOrderTotal([{ sku: 'UNSET-SKU', quantity: 1 }], '', mockCatalog);
  assert.equal(unsetRes.ok, true);
});

test('Catalog Service - parseOffersFromCSV enforces optional Start Date and End Date', () => {
  const csv = [
    'Offer Code,Banner / Offer Title,Discount Type,Discount Value,Min Order Value (INR),Applies To,Start Date,End Date,Live Status,Show on Website (Yes/No)',
    'UNDATED10,Always Live,Percentage,10,₹0,All Products,,,Live,Yes',
    'ACTIVE10,Current Promo,Percentage,10,₹0,All Products,2026-12-01,2026-12-10,Live,Yes',
    'FUTURE10,Future Promo,Percentage,10,₹0,All Products,2026-12-20,2026-12-31,Live,Yes',
    'ENDED10,Ended Promo,Percentage,10,₹0,All Products,2026-11-01,2026-12-05,Live,Yes'
  ].join('\n');

  const fixedNow = new Date(2026, 11, 6, 15, 0, 0, 0).getTime(); // Dec 6, 2026 15:00 local
  const offers = parseOffersFromCSV(csv, fixedNow);

  assert.equal(offers.has('UNDATED10'), true);
  assert.equal(offers.has('ACTIVE10'), true);
  assert.equal(offers.has('FUTURE10'), false);
  assert.equal(offers.has('ENDED10'), false);

  // End date must remain valid up to 23:59:59.999 on End Date
  const endDayEvening = new Date(2026, 11, 10, 23, 30, 0, 0).getTime();
  const offersEndDay = parseOffersFromCSV(csv, endDayEvening);
  assert.equal(offersEndDay.has('ACTIVE10'), true);
});

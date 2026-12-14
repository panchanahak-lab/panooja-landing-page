import test from 'node:test';
import assert from 'node:assert/strict';
import { getProductBySlug, getCatalog } from '../api/_lib/catalog-service.js';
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

test('Product SEO - getProductBySlug returns product with SEO metadata', async () => {
  const catalog = await getCatalog();
  const firstProduct = Array.from(catalog.values()).find(p => p.isActive);
  assert.ok(firstProduct, 'At least one active product should exist in catalog');
  assert.ok(firstProduct.slug, 'Product must have a slug');
  assert.ok(firstProduct.seoTitle, 'Product must have an SEO Title');
  assert.ok(firstProduct.seoDescription, 'Product must have an SEO Meta Description');
  assert.ok(firstProduct.imageAlt, 'Product must have Image Alt Text');

  const fetched = await getProductBySlug(firstProduct.slug);
  assert.ok(fetched, 'getProductBySlug should find active product by slug');
  assert.equal(fetched.sku, firstProduct.sku);
  assert.equal(fetched.name, firstProduct.name);
  assert.equal(fetched.slug, firstProduct.slug);
});

test('Product SEO - server renders unique SEO tags, visible QuickView H1, and Open Graph tags for /product/:slug', async () => {
  const catalog = await getCatalog();
  const firstProduct = Array.from(catalog.values()).find(p => p.isActive);
  assert.ok(firstProduct, 'At least one active product should exist in catalog');

  const res = await fetch(`${baseUrl}/product/${firstProduct.slug}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');

  const html = await res.text();

  // Verify unique per-product title
  const expectedTitle = firstProduct.seoTitle.replace(/&/g, '&amp;');
  assert.ok(html.includes(`<title>${expectedTitle}</title>`), 'HTML must include unique SEO Title');

  // Verify unique per-product description
  const expectedDesc = firstProduct.seoDescription.replace(/&/g, '&amp;');
  assert.ok(html.includes(expectedDesc), 'HTML must include unique Meta Description');

  // Verify unique canonical URL
  assert.ok(html.includes(`rel="canonical" href="https://www.panooja.com/product/${firstProduct.slug}"`), 'HTML must include canonical link to unique product URL');

  // Verify Open Graph tags
  assert.ok(html.includes(`property="og:title" content="${expectedTitle}"`), 'HTML must include og:title');
  assert.ok(html.includes(expectedDesc), 'HTML must include og:description');
  assert.ok(html.includes(`property="og:url" content="https://www.panooja.com/product/${firstProduct.slug}"`), 'HTML must include og:url');
  assert.ok(html.includes('property="og:type" content="product"'), 'HTML must set og:type to product');

  // Verify SSR QuickView visibility so product H1 and primary image are visible
  assert.match(html, /<body[^>]*\bquick-view-open\b/i, 'Body must have quick-view-open class on /product/:slug');
  assert.match(html, /<div[^>]*\bid="quickViewModal"[^>]*\baria-hidden="false"/i, '#quickViewModal must have aria-hidden="false" on /product/:slug');
  assert.match(html, /<h2[^>]*\bid="heroHeadline"/i, '#heroHeadline must be demoted to H2 on /product/:slug');
  if (firstProduct.image) {
    assert.ok(html.includes(firstProduct.image.replace(/&/g, '&amp;')), 'SSR #quickViewImg must include normalized product image URL');
  }

  // Verify Individual Product Schema JSON-LD (with material, shipping & return policy)
  assert.ok(html.includes('id="serverProductSchema"'), 'HTML must include individual Product Schema script');
  assert.ok(html.includes('"@type": "Product"'), 'Schema must declare @type Product');
  assert.ok(html.includes(`"sku": "${firstProduct.sku}"`), 'Schema must include product SKU');
  assert.ok(html.includes(`"price": ${firstProduct.price}`), 'Schema must include INR price');
  assert.ok(html.includes(`"category": "${firstProduct.category}"`), 'Schema must use normalized display category name');
  assert.ok(!html.includes('"category": "Necklaces"'), 'Schema must not use old Necklaces label');
  assert.ok(!html.includes('Anti-Tarnish Necklaces'), 'HTML SEO metadata must use Pendants & Chains instead of Necklaces');
  assert.ok(html.includes('id="quickViewBreadcrumb"'), 'Product page must render breadcrumb navigation');
  assert.match(html, /"material":\s*"(?:304L|316L) Stainless Steel"/, 'Schema must include product stainless steel material');
  assert.ok(html.includes('"shippingDetails"'), 'Schema must include shippingDetails');
  assert.ok(html.includes('"hasMerchantReturnPolicy"'), 'Schema must include hasMerchantReturnPolicy');
  assert.ok(html.includes(`<h1 id="quickViewTitle" class="quick-view-title">${firstProduct.name}</h1>`), 'Product page must render product name as H1');
  assert.ok(!html.includes('name="keywords"'), 'Homepage/product HTML must not include meta keywords tag');

  if (Array.isArray(firstProduct.specs) && firstProduct.specs.length > 0) {
    assert.match(html, /<div[^>]*\bclass="[^"]*\bis-visible\b[^"]*"[^>]*\bid="quickViewDetailsList"/i, 'SSR #quickViewDetailsList must use is-visible class when specs exist');
    assert.doesNotMatch(html, /<div[^>]*\bid="quickViewDetailsList"[^>]*\bstyle=/i, 'SSR #quickViewDetailsList must not inject inline style attribute');
  }
});

test('Product SEO - handles unknown or inactive product slugs with HTTP 404', async () => {
  const res = await fetch(`${baseUrl}/product/unknown-slug-xyz-999`);
  assert.equal(res.status, 404);
  assert.match(res.headers.get('x-robots-tag') || '', /noindex/i);
  const html = await res.text();
  assert.ok(html.includes('<meta name="robots" content="noindex, nofollow"'), '404 product response must include robots noindex, nofollow');
  assert.ok(html.includes('<meta name="googlebot" content="noindex, nofollow"'), '404 product response must include googlebot noindex, nofollow');
  assert.ok(!html.includes('id="serverProductSchema"'), '404 product response must not include Product JSON-LD schema');
  assert.ok(html.includes('PANOOJA'), 'Should serve branded PANOOJA 404 page');

  const catalog = await getCatalog();
  const inactiveProduct = Array.from(catalog.values()).find(p => !p.isActive && p.slug);
  if (inactiveProduct) {
    const inactiveRes = await fetch(`${baseUrl}/product/${inactiveProduct.slug}`);
    assert.equal(inactiveRes.status, 404, 'Inactive product slug must return HTTP 404');
    const inactiveHtml = await inactiveRes.text();
    assert.ok(inactiveHtml.includes('<meta name="robots" content="noindex, nofollow"'));
    assert.ok(!inactiveHtml.includes('id="serverProductSchema"'));
  }
});

test('Sitemap XML - returns dynamic XML with homepage, active products, and policy pages', async () => {
  const catalog = await getCatalog();
  const activeProducts = Array.from(catalog.values()).filter(p => p.isActive);
  assert.ok(activeProducts.length > 0, 'Catalog must contain active products');
  const today = new Date().toISOString().split('T')[0];

  const res = await fetch(`${baseUrl}/sitemap.xml`);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('content-type').includes('xml'));

  const xml = await res.text();
  assert.ok(xml.includes('<loc>https://www.panooja.com/</loc>'));
  assert.ok(xml.includes(`<lastmod>${today}</lastmod>`));
  for (const p of ['/shipping', '/returns', '/privacy', '/terms', '/contact']) {
    assert.ok(xml.includes(`<loc>https://www.panooja.com${p}</loc>`), `Sitemap must include ${p}`);
  }
  for (const prod of activeProducts) {
    assert.ok(xml.includes(`/product/${encodeURIComponent(prod.slug)}`), `Sitemap must include ${prod.slug}`);
  }
});

test('Branded 404 Page - returns HTTP 404 with branded HTML for unknown routes and /404', async () => {
  for (const missingRoute of ['/this-page-does-not-exist-xyz', '/404', '/404.html']) {
    const res = await fetch(`${baseUrl}${missingRoute}`);
    assert.equal(res.status, 404, `${missingRoute} must return HTTP 404`);
    const html = await res.text();
    assert.ok(html.includes('logo.png'));
    assert.ok(html.includes('This page doesn'));
    assert.ok(html.includes('Shop all jewellery'));
  }
});

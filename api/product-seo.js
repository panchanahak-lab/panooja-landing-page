// api/product-seo.js - Server-Side SEO & Open Graph Metadata Injector for /product/:slug
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getProductBySlug } from './_lib/catalog-service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function escapeXml(unsafe) {
  return String(unsafe || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function serializeJsonLd(obj) {
  return JSON.stringify(obj, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function resolveTemplatePath(filename) {
  const rootCandidate = path.join(ROOT_DIR, filename);
  if (fs.existsSync(rootCandidate)) return rootCandidate;
  const cwdCandidate = path.join(process.cwd(), filename);
  if (fs.existsSync(cwdCandidate)) return cwdCandidate;
  return null;
}

function addClassToAttrs(attrs, className) {
  if (/\bclass\s*=\s*(["'])([^"']*)\1/i.test(attrs)) {
    return attrs.replace(/\bclass\s*=\s*(["'])([^"']*)\1/i, (m, quote, cls) => {
      const classes = cls.split(/\s+/).filter(Boolean);
      if (!classes.includes(className)) classes.push(className);
      return `class=${quote}${classes.join(' ')}${quote}`;
    });
  }
  return `${attrs} class="${className}"`;
}

function injectBodyQuickViewClass(html) {
  return html.replace(/<body([^>]*)>/i, (_, attrs) => `<body${addClassToAttrs(attrs, 'quick-view-open')}>`);
}

function setQuickViewModalVisible(html) {
  return html.replace(/<div([^>]*\bid=["']quickViewModal["'][^>]*)>/i, (match, attrs) => {
    if (/\baria-hidden\s*=\s*(["'])[^"']*\1/i.test(attrs)) {
      const updatedAttrs = attrs.replace(/\baria-hidden\s*=\s*(["'])[^"']*\1/i, 'aria-hidden="false"');
      return `<div${updatedAttrs}>`;
    }
    return `<div${attrs} aria-hidden="false">`;
  });
}

function setOrInjectMetaTag(html, name, content) {
  const tag = `<meta name="${name}" content="${content}" />`;
  const regex = new RegExp(`<meta\\s+name=["']${name}["'][^>]*>`, 'i');
  if (regex.test(html)) {
    return html.replace(regex, () => tag);
  }
  return html.replace('</head>', () => `  ${tag}\n</head>`);
}

function buildNotFoundProductHtml() {
  const notFoundPath = resolveTemplatePath('404.html');
  let html = '';
  if (notFoundPath) {
    try {
      html = fs.readFileSync(notFoundPath, 'utf-8');
    } catch (err) {
      console.error('Error reading 404.html for unavailable product:', err);
    }
  }

  if (!html) {
    html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Product Unavailable — PANOOJA</title>
  <link rel="stylesheet" href="/styles.css" />
</head>
<body>
  <main>
    <section class="section">
      <img src="/logo.png" alt="PANOOJA" />
      <h1>This piece is unavailable</h1>
      <p>This product is no longer available or does not exist.</p>
      <a href="/#shop" class="button button-primary">Shop all jewellery</a>
    </section>
  </main>
</body>
</html>`;
  }

  html = setOrInjectMetaTag(html, 'robots', 'noindex, nofollow');
  html = setOrInjectMetaTag(html, 'googlebot', 'noindex, nofollow');

  return html;
}

export default async function handler(req, res) {
  // Extract slug from query or URL pathname
  let slug = '';
  if (req.query && req.query.slug) {
    slug = req.query.slug;
  } else {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    slug = urlObj.searchParams.get('slug') || '';
    if (!slug) {
      const match = urlObj.pathname.match(/\/product\/([^/?#]+)/);
      if (match) slug = match[1];
    }
  }
  slug = decodeURIComponent(slug || '').trim().toLowerCase();

  const product = await getProductBySlug(slug);

  // If no active product matches slug, return branded HTTP 404 with noindex/nofollow
  if (!product) {
    const notFoundHtml = buildNotFoundProductHtml();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (typeof res.status === 'function') res.status(404);
    else res.statusCode = 404;
    if (typeof res.send === 'function') {
      return res.send(notFoundHtml);
    }
    return res.end(notFoundHtml);
  }

  const indexPath = resolveTemplatePath('index.html');
  let html = '';
  try {
    if (!indexPath) throw new Error('index.html missing');
    html = fs.readFileSync(indexPath, 'utf-8');
  } catch (err) {
    console.error('Error reading index.html for product SEO:', err);
    res.statusCode = 500;
    return res.end('500 Server Error: index.html not found');
  }

  const productUrl = `https://www.panooja.com/product/${product.slug}`;
  const toAbsoluteImgUrl = (u) => {
    if (!u) return 'https://www.panooja.com/logo.png';
    return /^https?:\/\//i.test(u) ? u : `https://www.panooja.com/${u.replace(/^\//, '')}`;
  };
  const absoluteImages = (product.images && product.images.length > 0)
    ? product.images.map(toAbsoluteImgUrl)
    : [toAbsoluteImgUrl(product.image)];
  const firstImage = absoluteImages[0] || 'https://www.panooja.com/og-image.jpg';
  const seoTitle = product.seoTitle || `${product.name} | Anti-Tarnish Jewellery — PANOOJA`;
  const seoDesc = product.seoDescription || product.description || 'Shop waterproof, anti-tarnish everyday jewellery made with 304L stainless steel by PANOOJA.';
  // Steel grade for structured data: read from the sheet's "Material & Finish" text, default 304L
  const materialText = ((product.specs || []).find(s => s.label === 'Material & Finish') || {}).value || '';
  const productMaterial = /316\s*L/i.test(materialText) ? '316L Stainless Steel' : '304L Stainless Steel';
  const numericPrice = Number(product.price) || 0;
  const shippingFee = numericPrice >= 799 ? 0 : 79;

  const productSchema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${productUrl}#product`,
    'url': productUrl,
    'name': product.name,
    'sku': product.sku,
    'description': seoDesc,
    'image': absoluteImages,
    'category': product.category,
    'material': productMaterial,
    'brand': {
      '@type': 'Brand',
      'name': 'PANOOJA'
    },
    'offers': {
      '@type': 'Offer',
      'url': productUrl,
      'priceCurrency': 'INR',
      'price': numericPrice,
      'priceValidUntil': '2027-12-31',
      'itemCondition': 'https://schema.org/NewCondition',
      'availability': product.isOutOfStock ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
      'seller': {
        '@type': 'Organization',
        'name': 'PANOOJA'
      },
      'shippingDetails': {
        '@type': 'OfferShippingDetails',
        'shippingRate': {
          '@type': 'MonetaryAmount',
          'value': shippingFee,
          'currency': 'INR'
        },
        'shippingDestination': {
          '@type': 'DefinedRegion',
          'addressCountry': 'IN'
        },
        'deliveryTime': {
          '@type': 'ShippingDeliveryTime',
          'handlingTime': {
            '@type': 'QuantitativeValue',
            'minValue': 0,
            'maxValue': 1,
            'unitCode': 'DAY'
          },
          'transitTime': {
            '@type': 'QuantitativeValue',
            'minValue': 5,
            'maxValue': 7,
            'unitCode': 'DAY'
          }
        }
      },
      'hasMerchantReturnPolicy': {
        '@type': 'MerchantReturnPolicy',
        'applicableCountry': 'IN',
        'returnPolicyCategory': 'https://schema.org/MerchantReturnFiniteReturnWindow',
        'merchantReturnDays': 1,
        'returnMethod': 'https://schema.org/ReturnByMail',
        'returnFees': 'https://schema.org/FreeReturn',
        'description': 'Damaged, defective or wrong items must be reported within 12 hours of delivery (uncut unboxing video required).'
      }
    }
  };

  // Replace Title (function replacers prevent special $ pattern substitution)
  html = html.replace(/<title>.*?<\/title>/i, () => `<title>${escapeXml(seoTitle)}</title>`);

  // Replace Meta Description
  html = html.replace(/<meta\s+name=["']description["']\s+content=["'][^"']*["']/i, () => `<meta name="description" content="${escapeXml(seoDesc)}"`);

  // Ensure product page opens QuickView SSR with visible <h1>, breadcrumb, image, specs & price matching structured data
  html = injectBodyQuickViewClass(html);
  html = setQuickViewModalVisible(html);
  const catSlugParam = product.categoryKey && product.categoryKey !== 'all' ? `/?category=${encodeURIComponent(product.categoryKey)}#shop` : '/#shop';
  const breadcrumbHtml = `<a href="/">Home</a> <span aria-hidden="true">/</span> <a href="${escapeXml(catSlugParam)}">${escapeXml(product.category)}</a> <span aria-hidden="true">/</span> <span>${escapeXml(product.name)}</span>`;
  html = html.replace(/<nav\s+class=["']qv-breadcrumb["']\s+id=["']quickViewBreadcrumb["'][^>]*>[\s\S]*?<\/nav>/i, () => `<nav class="qv-breadcrumb" id="quickViewBreadcrumb" aria-label="Breadcrumb">${breadcrumbHtml}</nav>`);
  html = html.replace(/<span\s+class=["']product-category-tag["']\s+id=["']quickViewCategory["'][^>]*>[\s\S]*?<\/span>/i, () => `<span class="product-category-tag" id="quickViewCategory">${escapeXml(product.category)}</span>`);
  html = html.replace(/<h1(\s+[^>]*\bid=["']heroHeadline["'][^>]*)>([\s\S]*?)<\/h1>/i, (_, attrs, inner) => `<h2${attrs}>${inner}</h2>`);
  html = html.replace(/<h2\s+id=["']quickViewTitle["']\s+class=["']quick-view-title["'][^>]*>[\s\S]*?<\/h2>/i, () => `<h1 id="quickViewTitle" class="quick-view-title">${escapeXml(product.name)}</h1>`);
  html = html.replace(/<span\s+class=["']product-final-price["']\s+id=["']quickViewPrice["'][^>]*>[\s\S]*?<\/span>/i, () => `<span class="product-final-price" id="quickViewPrice">₹${numericPrice.toLocaleString('en-IN')}</span>`);
  html = html.replace(/<img([^>]*\bid=["']quickViewImg["'][^>]*)>/i, (_, attrs) => {
    let nextAttrs = attrs.replace(/\bsrc\s*=\s*(["'])[^"']*\1/i, () => `src="${escapeXml(firstImage)}"`);
    if (!/\bsrc\s*=/i.test(nextAttrs)) nextAttrs += ` src="${escapeXml(firstImage)}"`;
    nextAttrs = nextAttrs.replace(/\balt\s*=\s*(["'])[^"']*\1/i, () => `alt="${escapeXml(product.imageAlt || product.name)}"`);
    return `<img${nextAttrs}>`;
  });
  if (Number(product.mrp) > numericPrice) {
    html = html.replace(/<span([^>]*\bid=["']quickViewMRP["'][^>]*)>[\s\S]*?<\/span>/i, (_, attrs) => {
      const cleanedAttrs = attrs
        .replace(/\s*\bhidden\b/gi, '')
        .replace(/\s*\bstyle\s*=\s*(["'])[^"']*\1/gi, '');
      return `<span${cleanedAttrs}>MRP ₹${Number(product.mrp).toLocaleString('en-IN')}</span>`;
    });
  }
  html = html.replace(/<p\s+class=["']quick-view-desc["']\s+id=["']quickViewDesc["'][^>]*>[\s\S]*?<\/p>/i, () => `<p class="quick-view-desc" id="quickViewDesc">${escapeXml(product.popupDesc || '')}</p>`);

  if (Array.isArray(product.specs) && product.specs.length > 0) {
    const specsRowsHtml = product.specs
      .map(s => `<div class="qv-detail-row"><dt>${escapeXml(s.label)}</dt><dd>${escapeXml(s.value)}</dd></div>`)
      .join('');
    html = html.replace(
      /<div([^>]*\bid=["']quickViewDetailsList["'][^>]*)>/i,
      (_, attrs) => {
        const cleanedAttrs = attrs
          .replace(/\s*\bhidden\b/gi, '')
          .replace(/\s*\bstyle\s*=\s*(["'])[^"']*\1/gi, '');
        return `<div${addClassToAttrs(cleanedAttrs, 'is-visible')}>`;
      }
    );
    html = html.replace(
      /<dl\s+class=["']qv-details-grid["']\s+id=["']quickViewDetailsGrid["'][^>]*>[\s\S]*?<\/dl>/i,
      () => `<dl class="qv-details-grid" id="quickViewDetailsGrid">${specsRowsHtml}</dl>`
    );
  }

  // Replace Canonical Link
  html = html.replace(/<link\s+rel=["']canonical["']\s+href=["'][^"']*["']/i, () => `<link rel="canonical" href="${escapeXml(productUrl)}"`);

  // Replace Open Graph Tags
  html = html.replace(/<meta\s+property=["']og:title["']\s+content=["'][^"']*["']/i, () => `<meta property="og:title" content="${escapeXml(seoTitle)}"`);
  html = html.replace(/<meta\s+property=["']og:description["']\s+content=["'][^"']*["']/i, () => `<meta property="og:description" content="${escapeXml(seoDesc)}"`);
  html = html.replace(/<meta\s+property=["']og:image["']\s+content=["'][^"']*["']/i, () => `<meta property="og:image" content="${escapeXml(firstImage)}"`);
  html = html.replace(/<meta\s+property=["']og:url["']\s+content=["'][^"']*["']/i, () => `<meta property="og:url" content="${escapeXml(productUrl)}"`);
  html = html.replace(/<meta\s+property=["']og:type["']\s+content=["'][^"']*["']/i, () => `<meta property="og:type" content="product"`);

  // Replace Twitter Cards
  html = html.replace(/<meta\s+name=["']twitter:title["']\s+content=["'][^"']*["']/i, () => `<meta name="twitter:title" content="${escapeXml(seoTitle)}"`);
  html = html.replace(/<meta\s+name=["']twitter:description["']\s+content=["'][^"']*["']/i, () => `<meta name="twitter:description" content="${escapeXml(seoDesc)}"`);
  html = html.replace(/<meta\s+name=["']twitter:image["']\s+content=["'][^"']*["']/i, () => `<meta name="twitter:image" content="${escapeXml(firstImage)}"`);

  // Inject individual Product Schema into <head>
  const schemaScript = `\n  <!-- Server-Rendered Individual Product Schema -->\n  <script type="application/ld+json" id="serverProductSchema">\n  ${serializeJsonLd(productSchema)}\n  </script>`;
  html = html.replace('</head>', () => `${schemaScript}\n</head>`);

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
  if (typeof res.status === 'function') res.status(200);
  else res.statusCode = 200;

  if (typeof res.send === 'function') {
    return res.send(html);
  }
  return res.end(html);
}

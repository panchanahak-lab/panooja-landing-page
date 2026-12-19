// server.js - Local Development & Production Node.js Server
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

import createOrderHandler from './api/create-order.js';
import verifyPaymentHandler from './api/verify-payment.js';
import earlyAccessHandler from './api/early-access.js';
import googleAuthHandler from './api/auth/google.js';
import ordersHandler from './api/orders.js';
import adminOrdersHandler from './api/admin/orders.js';
import productSeoHandler from './api/product-seo.js';
import sitemapHandler from './api/sitemap.js';
import { applyStaticSecurityHeaders } from './api/_lib/security.js';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain',
  '.xml': 'application/xml'
};

const MAX_BODY_SIZE = 1 * 1024 * 1024; // 1MB payload limit

// Helper to adapt Node http request & response to Vercel/Express-like handler
function adaptReqRes(req, res, handler) {
  // Set standard security headers on all responses
  applyStaticSecurityHeaders(res);

  let bodyData = '';
  let bodyLength = 0;

  req.on('data', chunk => {
    bodyLength += chunk.length;
    if (bodyLength > MAX_BODY_SIZE) {
      res.statusCode = 413;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: false, error: 'Payload Too Large' }));
      req.destroy();
      return;
    }
    bodyData += chunk;
  });

  req.on('end', async () => {
    if (bodyLength > MAX_BODY_SIZE) return;

    if (bodyData) {
      try {
        req.body = JSON.parse(bodyData);
      } catch (e) {
        req.body = bodyData;
      }
    } else {
      req.body = {};
    }

    // Attach res.status().json()
    res.status = function(code) {
      this.statusCode = code;
      return this;
    };

    res.json = function(data) {
      this.setHeader('Content-Type', 'application/json');
      this.end(JSON.stringify(data));
      return this;
    };

    res.send = function(data) {
      if (!this.getHeader('Content-Type')) {
        this.setHeader('Content-Type', 'text/html; charset=utf-8');
      }
      this.end(data);
      return this;
    };

    try {
      await handler(req, res);
    } catch (err) {
      console.error('API Handler Error:', err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: false, error: 'Internal Server Error' }));
      }
    }
  });
}

const PERMANENT_REDIRECTS = {
  '/about': '/#story',
  '/about.html': '/#story',
  '/shop': '/#shop',
  '/shop.html': '/#shop'
};

function sendRedirect(res, statusCode, location) {
  res.writeHead(statusCode, {
    'Location': location,
    'Cache-Control': 'no-cache, no-store, must-revalidate'
  });
  res.end();
}

function serve404Page(res) {
  const notFoundPath = path.join(__dirname, '404.html');
  fs.readFile(notFoundPath, (err404, html404) => {
    if (!err404 && html404) {
      res.writeHead(404, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate'
      });
      res.end(html404);
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('404 Not Found');
    }
  });
}

export function handleRequest(req, res) {
  // Global security headers
  applyStaticSecurityHeaders(res);

  const [rawPathname, rawQuery = ''] = String(req.url || '/').split('?');
  const querySuffix = rawQuery ? `?${rawQuery}` : '';

  let pathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    res.end('400 Bad Request');
    return;
  }

  // Security Check: Block sensitive, source, config, and internal files
  const slashPath = pathname.replace(/\\/g, '/');
  const collapsedPath = '/' + slashPath.replace(/^\/+/, '');
  const normalizedPath = path.posix.normalize(collapsedPath);
  const lowerPath = normalizedPath.toLowerCase();
  const lowerRaw = rawPathname.replace(/\\/g, '/').toLowerCase();

  if (
    pathname.includes('\0') ||
    rawPathname.includes('..') ||
    pathname.includes('..') ||
    normalizedPath.includes('..') ||
    /(^|\/)\./.test(slashPath) ||
    /(^|\/)\./.test(normalizedPath) ||
    lowerPath.includes('.env') ||
    lowerRaw.includes('.env') ||
    lowerPath === '/server.js' ||
    lowerPath === '/package.json' ||
    lowerPath === '/package-lock.json' ||
    lowerPath === '/vercel.json' ||
    /^\/(data|lib|test|docs|node_modules)(\/|$)/.test(lowerPath) ||
    lowerPath.endsWith('.md') ||
    lowerPath === '/readme.txt' ||
    lowerPath === '/products/readme.txt' ||
    lowerPath === '/api' ||
    lowerPath === '/api/' ||
    /^\/api\/.*\.js$/i.test(lowerPath) ||
    lowerPath.startsWith('/api/_') ||
    lowerPath === '/api/catalog-service' ||
    lowerPath === '/api/order-store'
  ) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403 Forbidden: Access Denied');
    return;
  }

  // Trailing-slash normalization for clean URLs (matches Vercel trailingSlash: false)
  if ((req.method === 'GET' || req.method === 'HEAD') && collapsedPath.length > 1 && collapsedPath.endsWith('/')) {
    const noTrailing = '/' + collapsedPath.replace(/^\/+/, '').replace(/\/+$/, '');
    return sendRedirect(res, 308, `${noTrailing}${querySuffix}`);
  }

  // Permanent clean URL redirects (matching vercel.json)
  if (lowerPath === '/index.html') {
    return sendRedirect(res, 301, `/${querySuffix}`);
  }
  if (Object.prototype.hasOwnProperty.call(PERMANENT_REDIRECTS, lowerPath)) {
    return sendRedirect(res, 301, PERMANENT_REDIRECTS[lowerPath]);
  }

  // Product SEO Deep Links (/product/:slug)
  if (collapsedPath.startsWith('/product/')) {
    const slug = collapsedPath.slice('/product/'.length);
    req.query = { slug };
    return adaptReqRes(req, res, productSeoHandler);
  }

  // API Routes
  if (collapsedPath === '/api/create-order') {
    return adaptReqRes(req, res, createOrderHandler);
  }
  if (collapsedPath === '/api/verify-payment') {
    return adaptReqRes(req, res, verifyPaymentHandler);
  }
  if (collapsedPath === '/api/early-access') {
    return adaptReqRes(req, res, earlyAccessHandler);
  }
  if (collapsedPath === '/api/auth/google') {
    return adaptReqRes(req, res, googleAuthHandler);
  }
  if (collapsedPath === '/api/orders') {
    return adaptReqRes(req, res, ordersHandler);
  }
  if (collapsedPath === '/api/admin/orders') {
    return adaptReqRes(req, res, adminOrdersHandler);
  }
  if (collapsedPath === '/api/product-seo') {
    return adaptReqRes(req, res, productSeoHandler);
  }
  if (collapsedPath === '/sitemap.xml' || collapsedPath === '/api/sitemap') {
    return adaptReqRes(req, res, sitemapHandler);
  }
  if (lowerPath.startsWith('/api/')) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'API endpoint not found' }));
    return;
  }

  // Serve /404 and /404.html with true HTTP 404 status (avoid Soft-404)
  if (lowerPath === '/404' || lowerPath === '/404.html') {
    return serve404Page(res);
  }

  // Prevent search indexing of private owner order portal
  if (lowerPath === '/manage-orders' || lowerPath === '/manage-orders.html') {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }

  // Static File Serving
  let reqPath = collapsedPath;
  if (reqPath === '/' || reqPath === '') reqPath = '/index.html';

  let filePath = path.resolve(__dirname, '.' + reqPath);

  // Clean URL support (matches Vercel cleanUrls: true): /shipping -> shipping.html
  if (!path.extname(filePath)) {
    const htmlCandidate = filePath + '.html';
    if (fs.existsSync(htmlCandidate) && fs.statSync(htmlCandidate).isFile()) {
      filePath = htmlCandidate;
    }
  }

  // Path Traversal containment check
  if (!filePath.startsWith(__dirname + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('403 Forbidden');
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    return serve404Page(res);
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        serve404Page(res);
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('500 Server Error: ' + err.code);
      }
    } else {
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache, no-store, must-revalidate'
      });
      res.end(content);
    }
  });
}

export function createAppServer() {
  return http.createServer(handleRequest);
}

const isMainEntry = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMainEntry) {
  const server = createAppServer();
  server.listen(PORT, () => {
    console.log(`PANOOJA server running at http://localhost:${PORT}/`);
    console.log(`Razorpay API Ready with Key ID: ${process.env.RAZORPAY_KEY_ID ? 'Configured (Active)' : 'Missing'}`);
  });
}

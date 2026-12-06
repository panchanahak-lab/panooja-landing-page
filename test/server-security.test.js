import test from 'node:test';
import assert from 'node:assert/strict';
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

test('Server Security - blocks .env and sensitive file access', async () => {
  for (const sensitivePath of ['/.env', '/server.js', '/package.json', '/package-lock.json', '/vercel.json', '/api/catalog-service', '/api/order-store', '/api/catalog-service.js', '/api/order-store.js', '/api/_lib/catalog-service.js', '/api/_lib/order-store.js', '/lib/security.js', '/api/_lib/security.js']) {
    const res = await fetch(`${baseUrl}${sensitivePath}`);
    assert.equal(res.status, 403, `Access to ${sensitivePath} must return 403 Forbidden`);
  }
});

test('Server Security - blocks directory traversal attacks', async () => {
  const res = await fetch(`${baseUrl}/..%2f..%2fpackage.json`);
  assert.equal(res.status, 403, 'Path traversal must return 403 Forbidden');
});

test('Server Security - serves proper security headers', async () => {
  const res = await fetch(`${baseUrl}/`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
});

test('Server Security - redirects /index.html, /about, /shop, and trailing slashes cleanly', async () => {
  const res = await fetch(`${baseUrl}/index.html`, { redirect: 'manual' });
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), '/');

  for (const [fromPath, expectedLoc] of [
    ['/about', '/#story'],
    ['/about.html', '/#story'],
    ['/shop', '/#shop'],
    ['/shop.html', '/#shop']
  ]) {
    const redirRes = await fetch(`${baseUrl}${fromPath}`, { redirect: 'manual' });
    assert.equal(redirRes.status, 301, `${fromPath} must return 301 redirect`);
    assert.equal(redirRes.headers.get('location'), expectedLoc);
  }

  const slashRes = await fetch(`${baseUrl}/cart/`, { redirect: 'manual' });
  assert.equal(slashRes.status, 308);
  assert.equal(slashRes.headers.get('location'), '/cart');

  const querySlashRes = await fetch(`${baseUrl}/shipping/?src=nav`, { redirect: 'manual' });
  assert.equal(querySlashRes.status, 308);
  assert.equal(querySlashRes.headers.get('location'), '/shipping?src=nav');
});

test('Server Security - early access rate limits spam attempts', async () => {
  const payload = JSON.stringify({ email: `test_ratelimit_${Date.now()}@example.com` });

  // Make multiple requests from the same IP
  const responses = [];
  for (let i = 0; i < 7; i++) {
    const res = await fetch(`${baseUrl}/api/early-access`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload
    });
    responses.push(res.status);
  }

  // At least one of the requests beyond limit (5/hr) should return 429
  assert.ok(responses.includes(429), 'Spamming early-access should return 429 Too Many Requests');
});

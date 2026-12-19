import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  generateTotpCode,
  generateTotpSecret,
  verifyTotpCode
} from '../api/_lib/totp.js';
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

test('TOTP 2FA - matches official RFC 6238 SHA-1 test vector and Base32 round-trip', () => {
  // RFC 6238 ASCII secret: "12345678901234567890"
  const secret = base32Encode(Buffer.from('12345678901234567890', 'ascii'));
  assert.deepEqual(base32Decode(secret), Buffer.from('12345678901234567890', 'ascii'));

  // RFC 6238 Table 1, T = 59s -> 94287082 (6 digits -> 287082)
  assert.equal(generateTotpCode(secret, { timeMs: 59 * 1000, digits: 6 }), '287082');
  // T = 1111111109s -> 07081804 (6 digits -> 081804)
  assert.equal(generateTotpCode(secret, { timeMs: 1111111109 * 1000, digits: 6 }), '081804');

  const nowMs = Date.now();
  const prevCode = generateTotpCode(secret, { timeMs: nowMs - 30000 });
  assert.equal(verifyTotpCode(secret, prevCode, { timeMs: nowMs, window: 1 }).ok, true);
  assert.equal(verifyTotpCode(secret, '000000', { timeMs: 59 * 1000, window: 0 }).ok, false);

  const uri = buildOtpAuthUri({ secret, accountName: 'owner@panooja.com', issuer: 'PANOOJA Admin' });
  assert.ok(uri.startsWith('otpauth://totp/PANOOJA%20Admin:owner%40panooja.com?'));
  assert.ok(uri.includes(`secret=${secret}`));
});

test('TOTP 2FA - /api/admin/orders enforces 6-digit code when ORDER_ADMIN_TOTP_SECRET is set and blocks replay', async () => {
  const prevAdminSecret = process.env.ORDER_ADMIN_SECRET;
  const prevTotpSecret = process.env.ORDER_ADMIN_TOTP_SECRET;

  const totpSecret = generateTotpSecret(20);
  process.env.ORDER_ADMIN_SECRET = 'totp_test_pass_123';
  process.env.ORDER_ADMIN_TOTP_SECRET = totpSecret;

  try {
    // Unauthenticated GET signals two_factor_required: true
    const checkRes = await fetch(`${baseUrl}/api/admin/orders`);
    assert.equal(checkRes.status, 401);
    const checkJson = await checkRes.json();
    assert.equal(checkJson.two_factor_required, true);

    // Correct passcode WITHOUT 6-digit code must fail with 401
    const noCodeRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', passcode: 'totp_test_pass_123' })
    });
    assert.equal(noCodeRes.status, 401);
    assert.equal((await noCodeRes.json()).two_factor_required, true);

    // Correct passcode + valid 6-digit code succeeds
    const validCode = generateTotpCode(totpSecret);
    const okRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', passcode: 'totp_test_pass_123', totp_code: validCode })
    });
    assert.equal(okRes.status, 200);
    const adminCookie = (okRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(adminCookie.startsWith('panooja_admin_session='));
    const okJson = await okRes.json();
    assert.equal(okJson.authenticated, true);
    assert.equal(okJson.two_factor_enabled, true);

    // Raw X-Admin-Key header must NOT bypass 2FA when ORDER_ADMIN_TOTP_SECRET is configured
    const bypassRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'GET',
      headers: { 'X-Admin-Key': 'totp_test_pass_123' }
    });
    assert.equal(bypassRes.status, 401);

    // Replaying the exact same 6-digit code must be rejected
    const replayRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', passcode: 'totp_test_pass_123', totp_code: validCode })
    });
    assert.equal(replayRes.status, 401);

    // Setup helper verification flow works while authenticated via 2FA session cookie
    const setupRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ action: 'generate_2fa_setup' })
    });
    assert.equal(setupRes.status, 200);
    const setupJson = await setupRes.json();
    assert.ok(setupJson.secret && setupJson.setup_token && setupJson.otpauth_uri.startsWith('otpauth://totp/'));

    const verifySetupRes = await fetch(`${baseUrl}/api/admin/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({
        action: 'verify_2fa_setup',
        setup_token: setupJson.setup_token,
        totp_code: generateTotpCode(setupJson.secret)
      })
    });
    assert.equal(verifySetupRes.status, 200);
    assert.equal((await verifySetupRes.json()).verified, true);
  } finally {
    if (prevAdminSecret !== undefined) process.env.ORDER_ADMIN_SECRET = prevAdminSecret;
    else delete process.env.ORDER_ADMIN_SECRET;
    if (prevTotpSecret !== undefined) process.env.ORDER_ADMIN_TOTP_SECRET = prevTotpSecret;
    else delete process.env.ORDER_ADMIN_TOTP_SECRET;
  }
});

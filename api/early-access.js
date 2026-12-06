// api/early-access.js - Secure Newsletter & Lead Registration Endpoint
import os from 'os';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  applyApiCorsAndHeaders,
  createRateLimiter,
  getClientIp,
  sanitizePlainText
} from './_lib/security.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PRIMARY_DATA_DIR = path.resolve(__dirname, '../data');
const FALLBACK_DATA_DIR = path.join(os.tmpdir(), 'panooja-data');

// Bounded per-IP rate limiting (5 registrations / hour per instance)
const checkRateLimit = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  maxRequests: 5
});

function writeLeadToDir(dir, leadData) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.accessSync(dir, fs.constants.W_OK);
  const leadsFile = path.join(dir, 'leads.json');
  let leads = [];
  if (fs.existsSync(leadsFile)) {
    const raw = fs.readFileSync(leadsFile, 'utf-8').trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) leads = parsed;
    }
  }
  const exists = leads.some(l => l && l.email === leadData.email);
  if (!exists) {
    leads.push({
      ...leadData,
      created_at: new Date().toISOString()
    });
    fs.writeFileSync(leadsFile, JSON.stringify(leads, null, 2), 'utf-8');
    return { status: 'created' };
  }
  return { status: 'duplicate' };
}

/**
 * Persist lead to durable local data dir when writable, falling back to os.tmpdir() on read-only FS.
 * Distinguishes durable persistence from ephemeral /tmp fallback so callers never silently lose leads.
 */
export function saveLeadLocally(leadData, { primaryDir = PRIMARY_DATA_DIR, fallbackDir = FALLBACK_DATA_DIR } = {}) {
  try {
    const res = writeLeadToDir(primaryDir, leadData);
    return { ok: true, durable: true, status: res.status, storage: 'primary' };
  } catch (primaryErr) {
    console.warn('Primary lead store unavailable, trying temporary fallback:', primaryErr.message);
    try {
      const fallbackRes = writeLeadToDir(fallbackDir, leadData);
      return { ok: true, durable: false, status: fallbackRes.status, storage: 'tmp' };
    } catch (fallbackErr) {
      console.error('Error saving lead locally:', fallbackErr.message);
      return { ok: false, durable: false, status: 'error', storage: 'none' };
    }
  }
}

export default async function handler(req, res) {
  if (!applyApiCorsAndHeaders(req, res, 'POST, OPTIONS')) {
    return;
  }

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // Only accept POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, status: 'error', message: 'Method Not Allowed' });
  }

  // Rate limit by normalized client IP
  const clientIp = getClientIp(req);
  if (!checkRateLimit(clientIp)) {
    return res.status(429).json({
      ok: false,
      status: 'error',
      message: 'Too many registration attempts. Please try again later.'
    });
  }

  try {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch (e) {
        return res.status(400).json({ ok: false, status: 'invalid', message: 'Invalid JSON request' });
      }
    }
    body = (body && typeof body === 'object' && !Array.isArray(body)) ? body : {};

    // Check honeypot
    if (body.companyWebsite && String(body.companyWebsite).length > 0) {
      // Silently ignore spam by returning a fake success response
      return res.status(200).json({ ok: true, status: 'created', message: 'You’re on the list.' });
    }

    // Validate email
    let email = typeof body.email === 'string' ? body.email.trim() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ ok: false, status: 'invalid', message: 'Please enter a valid email address.' });
    }

    email = email.toLowerCase();

    // Sanitize fields
    const name = sanitizePlainText(body.name, 100);
    const source = sanitizePlainText(body.source || '10_OFF_NEWSLETTER', 100);
    const utm_source = sanitizePlainText(body.utm_source, 100);
    const utm_medium = sanitizePlainText(body.utm_medium, 100);
    const utm_campaign = sanitizePlainText(body.utm_campaign, 100);
    const referrer = sanitizePlainText(body.referrer, 500);
    const page_url = sanitizePlainText(body.page_url, 500);

    const leadRecord = {
      email,
      name,
      source,
      utm_source,
      utm_medium,
      utm_campaign,
      referrer,
      page_url
    };

    // Save locally (primary durable disk, or ephemeral os.tmpdir() fallback on read-only serverless FS)
    const localResult = saveLeadLocally(leadRecord);

    // If Google Apps Script is configured, forward to Apps Script for durable Sheet storage
    const scriptUrl = String(process.env.GOOGLE_APPS_SCRIPT_URL || '').trim();
    const formSecret = String(process.env.FORM_SECRET || '').trim();
    const webhookConfigured = Boolean(scriptUrl && formSecret);
    let webhookSucceeded = false;
    let webhookStatus = '';

    if (webhookConfigured) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);
      try {
        const appsScriptPayload = {
          ...leadRecord,
          secret: formSecret
        };

        const scriptResponse = await fetch(scriptUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(appsScriptPayload),
          signal: controller.signal
        });

        if (scriptResponse.ok) {
          const scriptData = await scriptResponse.json().catch(() => ({}));
          if (scriptData.ok !== false && scriptData.status !== 'error') {
            webhookSucceeded = true;
            webhookStatus = scriptData.status || '';
          } else {
            console.warn('Apps Script rejected lead payload:', scriptData.error || scriptData.message || 'unknown error');
          }
        } else {
          console.warn(`Apps Script forward failed with HTTP ${scriptResponse.status}`);
        }
      } catch (scriptErr) {
        console.warn('Apps Script forward note:', scriptErr.message);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    if (webhookSucceeded) {
      return res.status(200).json({
        ok: true,
        status: webhookStatus || (localResult.ok ? localResult.status : 'created'),
        message: 'You’re on the list! Welcome to PANOOJA VIP.'
      });
    }

    if (localResult.ok && localResult.durable) {
      return res.status(200).json({
        ok: true,
        status: localResult.status,
        message: 'You’re on the list! Welcome to PANOOJA VIP.'
      });
    }

    const failureStatusCode = webhookConfigured ? 502 : 503;
    return res.status(failureStatusCode).json({
      ok: false,
      status: 'error',
      message: 'Newsletter signup is temporarily unavailable. Please message us on WhatsApp or try again shortly.'
    });

  } catch (error) {
    console.error('Server error processing newsletter signup:', error);
    return res.status(500).json({
      ok: false,
      status: 'error',
      message: 'We couldn’t save your details right now. Please try again.'
    });
  }
}

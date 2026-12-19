/**
 * PANOOJA Google Orders & Tracking Sync Script (FREE — Google Sheets + Apps Script)
 *
 * One-time setup:
 * 1. Create a new Google Sheet (e.g. "PANOOJA Orders").
 * 2. Click Extensions -> Apps Script.
 * 3. Delete any sample code in Code.gs and paste this entire file.
 * 4. Click Project Settings (gear icon) -> Script Properties -> Add script property:
 *      Property: ORDERS_SCRIPT_SECRET
 *      Value:    (a strong secret password you choose — use the SAME value as ORDERS_SCRIPT_SECRET in Vercel)
 *    (Do NOT change your existing FORM_SECRET on Vercel so your old VIP/leads form keeps working!)
 * 5. Click Deploy -> New deployment -> Select type: Web app
 *      - Execute as: Me
 *      - Who has access: Anyone
 *    Click Deploy, authorize, and copy the Web app URL (ends with /exec).
 * 6. Add these Environment Variables in Vercel (Project -> Settings -> Environment Variables):
 *      - GOOGLE_ORDERS_SCRIPT_URL = <your copied /exec Web app URL>
 *      - ORDERS_SCRIPT_SECRET     = <same secret from Step 4>
 *      - ORDER_ADMIN_SECRET       = <password for logging into panooja.com/manage-orders>
 * 7. Redeploy Vercel so the new variables take effect.
 */

var ORDERS_SHEET_NAME = 'Orders';

var ORDER_HEADERS = [
  'order_id',
  'receipt',
  'payment_id',
  'purchased_at',
  'status',
  'fulfillment_status',
  'expected_delivery_date',
  'courier_name',
  'tracking_number',
  'tracking_note',
  'tracking_updated_at',
  'customer_name',
  'customer_phone',
  'customer_email',
  'delivery_address',
  'items_summary',
  'items_json',
  'tracking_history_json',
  'subtotal',
  'discount',
  'promo_code',
  'shipping_fee',
  'total',
  'currency',
  'source',
  'record_type'
];

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function safeEqual(a, b) {
  var sa = String(a || '');
  var sb = String(b || '');
  if (!sa || !sb || sa.length !== sb.length) return false;
  var diff = 0;
  for (var i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

// Prevent spreadsheet formula injection (=, +, -, @)
function safeCell(val) {
  if (val === null || val === undefined) return '';
  var s = String(val);
  if (/^[=+\-@\t\r]/.test(s)) {
    return "'" + s;
  }
  return s;
}

function getOrCreateOrdersSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(ORDERS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(ORDERS_SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(ORDER_HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, ORDER_HEADERS.length).setFontWeight('bold');
  } else {
    // Ensure any new header columns are appended cleanly
    var existingHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var missing = ORDER_HEADERS.filter(function(h) { return existingHeaders.indexOf(h) === -1; });
    if (missing.length > 0) {
      sheet.getRange(1, existingHeaders.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
    }
  }
  return sheet;
}

function getHeaderIndexMap(sheet) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var map = {};
  for (var i = 0; i < headers.length; i++) {
    map[String(headers[i]).trim()] = i;
  }
  return { headers: headers, map: map };
}

function testSetup() {
  var sheet = getOrCreateOrdersSheet();
  Logger.log('Orders sheet ready with ' + sheet.getLastColumn() + ' columns.');
}

function listAllOrders() {
  var sheet = getOrCreateOrdersSheet();
  var lastRow = sheet.getLastRow();
  if (lastRow <= 1) {
    return [];
  }
  var info = getHeaderIndexMap(sheet);
  var rows = sheet.getRange(2, 1, lastRow - 1, info.headers.length).getValues();
  var orders = [];

  for (var r = 0; r < rows.length; r++) {
    var row = rows[r];
    var obj = {};
    for (var c = 0; c < info.headers.length; c++) {
      var key = String(info.headers[c]).trim();
      if (!key) continue;
      var val = row[c];
      if (val instanceof Date) {
        obj[key] = (key === 'expected_delivery_date')
          ? Utilities.formatDate(val, 'Asia/Kolkata', 'yyyy-MM-dd')
          : val.toISOString();
      } else {
        obj[key] = (val === null || val === undefined) ? '' : String(val);
      }
    }
    if (obj.order_id) {
      orders.push(obj);
    }
  }
  return orders;
}

function upsertOrderRow(payload) {
  var sheet = getOrCreateOrdersSheet();
  var info = getHeaderIndexMap(sheet);
  var headers = info.headers;
  var idxMap = info.map;
  var orderId = String(payload.order_id || '').trim();
  if (!orderId) {
    return { ok: false, error: 'Missing order_id' };
  }

  var lastRow = sheet.getLastRow();
  var existingRowNumber = -1;
  if (lastRow > 1 && idxMap.order_id !== undefined) {
    var idValues = sheet.getRange(2, idxMap.order_id + 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < idValues.length; i++) {
      if (String(idValues[i][0]).trim() === orderId) {
        existingRowNumber = i + 2;
        break;
      }
    }
  }

  var rowData = existingRowNumber > 0
    ? sheet.getRange(existingRowNumber, 1, 1, headers.length).getValues()[0]
    : new Array(headers.length).fill('');

  var fields = {
    order_id: orderId,
    receipt: payload.receipt,
    payment_id: payload.payment_id,
    purchased_at: payload.purchased_at || payload.created_at || new Date().toISOString(),
    status: payload.status,
    fulfillment_status: payload.fulfillment_status,
    expected_delivery_date: payload.expected_delivery_date,
    courier_name: payload.courier_name,
    tracking_number: payload.tracking_number,
    tracking_note: payload.tracking_note,
    tracking_updated_at: payload.tracking_updated_at || new Date().toISOString(),
    customer_name: payload.customer_name,
    customer_phone: payload.customer_phone,
    customer_email: payload.customer_email,
    delivery_address: payload.delivery_address,
    items_summary: payload.items_summary,
    items_json: payload.items_json || (Array.isArray(payload.items) ? JSON.stringify(payload.items) : undefined),
    tracking_history_json: payload.tracking_history_json,
    subtotal: payload.subtotal,
    discount: payload.discount,
    promo_code: payload.promo_code,
    shipping_fee: payload.shipping_fee,
    total: payload.total,
    currency: payload.currency || 'INR',
    source: payload.source,
    record_type: payload.record_type
  };

  Object.keys(fields).forEach(function(key) {
    var colIdx = idxMap[key];
    if (colIdx === undefined) return;
    if (fields[key] === undefined) return;
    // Keep existing value if an update leaves a non-tracking field blank
    if (existingRowNumber > 0 && fields[key] === '' && ['courier_name', 'tracking_number', 'tracking_note'].indexOf(key) === -1) {
      return;
    }
    rowData[colIdx] = safeCell(fields[key]);
  });

  if (existingRowNumber > 0) {
    sheet.getRange(existingRowNumber, 1, 1, headers.length).setValues([rowData]);
    return { ok: true, status: 'updated', order_id: orderId };
  } else {
    sheet.appendRow(rowData);
    return { ok: true, status: 'created', order_id: orderId };
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var rawBody = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);

    var props = PropertiesService.getScriptProperties();
    var configuredSecret = props.getProperty('ORDERS_SCRIPT_SECRET') || props.getProperty('FORM_SECRET') || '';
    if (!configuredSecret) {
      return jsonResponse({ ok: false, error: 'ORDERS_SCRIPT_SECRET is not set in Apps Script Properties.' });
    }
    if (!safeEqual(payload.secret, configuredSecret)) {
      return jsonResponse({ ok: false, error: 'Unauthorized request.' });
    }

    var action = String(payload.action || '').toLowerCase();
    if (action === 'list_orders') {
      return jsonResponse({ ok: true, orders: listAllOrders() });
    }

    // Lock only during writes so concurrent orders never overwrite each other
    lock.waitLock(10000);
    if (payload.record_type === 'order_confirmed' || payload.record_type === 'tracking_updated' || payload.record_type === 'whatsapp_inquiry' || payload.order_id) {
      var result = upsertOrderRow(payload);
      return jsonResponse(result);
    }

    // Fallback: newsletter/early-access lead rows go to "Leads" tab cleanly if sent to same script
    if (payload.email) {
      var ss = SpreadsheetApp.getActiveSpreadsheet();
      var leadsSheet = ss.getSheetByName('Leads') || ss.insertSheet('Leads');
      if (leadsSheet.getLastRow() === 0) {
        leadsSheet.appendRow(['created_at', 'email', 'name', 'source']);
      }
      leadsSheet.appendRow([new Date().toISOString(), safeCell(payload.email), safeCell(payload.name || ''), safeCell(payload.source || 'website')]);
      return jsonResponse({ ok: true, status: 'created' });
    }

    return jsonResponse({ ok: false, error: 'Unsupported payload.' });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function doGet() {
  return jsonResponse({ ok: true, service: 'PANOOJA Google Orders Sync' });
}

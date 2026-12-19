// manage-orders.js - Store Owner Portal for Updating Tracking Numbers, Courier Name & Delivery Dates
(() => {
  const DEFAULT_STATUSES = [
    'Order Confirmed',
    'Order Packed',
    'Order Shipped',
    'Order In Transit',
    'Out for Delivery',
    'Delivered',
    'Cancelled'
  ];

  let allOrders = [];
  let allowedStatuses = DEFAULT_STATUSES.slice();
  let pending2faSetupToken = '';
  let pending2faSecret = '';

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizePhoneDigits(val) {
    const digits = String(val || '').replace(/[^0-9]/g, '');
    if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
    if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
    return /^[6-9]\d{9}$/.test(digits) ? digits : '';
  }

  function formatIstDate(iso) {
    if (!iso) return '—';
    const dt = /^\d{4}-\d{2}-\d{2}$/.test(String(iso).trim())
      ? new Date(`${String(iso).trim()}T12:00:00+05:30`)
      : new Date(iso);
    if (Number.isNaN(dt.getTime())) return String(iso);
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata'
    }).format(dt);
  }

  function getStatusClass(status) {
    const s = String(status || '').toLowerCase();
    if (s === 'delivered') return 'is-delivered';
    if (s === 'cancelled') return 'is-cancelled';
    if (s === 'order shipped' || s === 'order in transit' || s === 'out for delivery') return 'is-shipped';
    if (s === 'order packed') return 'is-packed';
    return 'is-confirmed';
  }

  function showAuthView({ notConfigured = false, twoFactorRequired = false, errorMsg = '' } = {}) {
    const authSection = document.getElementById('adminAuthSection');
    const dashSection = document.getElementById('adminDashboardSection');
    const headerControls = document.getElementById('adminHeaderControls');
    const setupHelp = document.getElementById('adminSetupHelp');
    const loginForm = document.getElementById('adminLoginForm');
    const totpGroup = document.getElementById('adminTotpGroup');
    const totpInput = document.getElementById('adminTotpInput');
    const errEl = document.getElementById('adminAuthError');

    if (authSection) authSection.hidden = false;
    if (dashSection) dashSection.hidden = true;
    if (headerControls) headerControls.hidden = true;
    if (setupHelp) setupHelp.hidden = !notConfigured;
    if (loginForm) loginForm.hidden = Boolean(notConfigured);
    if (totpGroup) totpGroup.hidden = !twoFactorRequired;
    if (totpInput) totpInput.required = Boolean(twoFactorRequired);
    if (errEl) {
      errEl.textContent = errorMsg;
      errEl.style.display = errorMsg ? 'block' : 'none';
    }
  }

  function showDashboardView(storageInfo, twoFactorEnabled = false) {
    const authSection = document.getElementById('adminAuthSection');
    const dashSection = document.getElementById('adminDashboardSection');
    const headerControls = document.getElementById('adminHeaderControls');
    const banner = document.getElementById('adminStorageBanner');
    const setupDetails = document.getElementById('adminTwoFactorSetupDetails');
    const activeBadge = document.getElementById('admin2faActiveBadge');

    if (authSection) authSection.hidden = true;
    if (dashSection) dashSection.hidden = false;
    if (headerControls) headerControls.hidden = false;
    if (setupDetails) setupDetails.hidden = Boolean(twoFactorEnabled);
    if (activeBadge) activeBadge.hidden = !twoFactorEnabled;

    if (banner && storageInfo) {
      if (storageInfo.sheet_sync_status === 'ok') {
        banner.className = 'admin-storage-banner is-ok';
        banner.textContent = 'Google Sheets Cloud Sync active (free & durable). Every order and tracking update saved here is stored in your Google Sheet and shown live in Customer My Orders.';
      } else if (storageInfo.durable_disk && storageInfo.webhook_configured && storageInfo.sheet_sync_status === 'unsupported') {
        banner.className = 'admin-storage-banner is-warn';
        banner.textContent = 'Local disk is active, and your webhook URL is set — update your Google Apps Script with docs/google-orders-apps-script.gs to enable full two-way sync across Vercel.';
      } else if (storageInfo.durable_disk) {
        banner.className = 'admin-storage-banner is-ok';
        banner.textContent = storageInfo.webhook_configured
          ? 'Order database active (persistent disk + Google Sheet webhook configured). Tracking updates appear immediately in Customer My Orders.'
          : 'Order database active (persistent local disk). Add GOOGLE_ORDERS_SCRIPT_URL and ORDERS_SCRIPT_SECRET in Vercel for free Google Sheets cloud sync.';
      } else {
        banner.className = 'admin-storage-banner is-warn';
        banner.textContent = storageInfo.webhook_configured
          ? `Google Sheet webhook configured, but read-sync returned "${storageInfo.sheet_sync_status}". Paste the latest script from docs/google-orders-apps-script.gs so orders persist across Vercel cold starts.`
          : 'Serverless temporary storage detected. Connect the free Google Orders Apps Script (GOOGLE_ORDERS_SCRIPT_URL + ORDERS_SCRIPT_SECRET) in Vercel Environment Variables for permanent cloud order tracking.';
      }
    }
  }

  function updateStats() {
    const total = allOrders.length;
    const needsTracking = allOrders.filter(o =>
      !String(o.tracking_number || '').trim() &&
      !['Delivered', 'Cancelled'].includes(o.fulfillment_status)
    ).length;
    const inTransit = allOrders.filter(o =>
      ['Order Shipped', 'Order In Transit', 'Out for Delivery'].includes(o.fulfillment_status)
    ).length;
    const delivered = allOrders.filter(o => o.fulfillment_status === 'Delivered').length;

    const setEl = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setEl('statTotalOrders', total);
    setEl('statNeedsTracking', needsTracking);
    setEl('statInTransit', inTransit);
    setEl('statDelivered', delivered);
  }

  function buildWhatsAppShareUrl(order, { status, courier, trackingNum, expectedDate }) {
    const phoneDigits = normalizePhoneDigits(order.customer && order.customer.phone);
    if (!phoneDigits) return '#';
    const customerName = (order.customer && order.customer.name) || 'Customer';
    const etaPretty = formatIstDate(expectedDate || order.expected_delivery_date);
    const lines = [
      `Hi ${customerName}, here is your PANOOJA order update:`,
      `Order ID: ${order.order_id}`,
      `Status: ${status || order.fulfillment_status}`
    ];
    if (courier) lines.push(`Courier: ${courier}`);
    if (trackingNum) lines.push(`Tracking Number: ${trackingNum}`);
    if (etaPretty && etaPretty !== '—') lines.push(`Expected Delivery: ${etaPretty}`);
    lines.push('You can also track this anytime by signing into Client Portal -> My Orders on www.panooja.com.');
    return `https://wa.me/91${phoneDigits}?text=${encodeURIComponent(lines.join('\n'))}`;
  }

  function renderOrdersList() {
    const listEl = document.getElementById('adminOrdersList');
    if (!listEl) return;

    const query = String((document.getElementById('adminSearchInput') || {}).value || '').trim().toLowerCase();
    const statusFilter = String((document.getElementById('adminStatusFilter') || {}).value || 'all');

    const filtered = allOrders.filter(order => {
      if (statusFilter === 'needs_tracking') {
        if (String(order.tracking_number || '').trim() || ['Delivered', 'Cancelled'].includes(order.fulfillment_status)) {
          return false;
        }
      } else if (statusFilter !== 'all' && order.fulfillment_status !== statusFilter) {
        return false;
      }

      if (!query) return true;
      const haystack = [
        order.order_id,
        order.receipt,
        order.tracking_number,
        order.courier_name,
        order.customer && order.customer.name,
        order.customer && order.customer.phone,
        order.customer && order.customer.email
      ].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(query);
    });

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="client-orders-empty"><strong>No matching confirmed orders found.</strong><span>Confirmed customer purchases (or manual orders recorded above) will appear here.</span></div>';
      return;
    }

    listEl.innerHTML = filtered.map((order, idx) => {
      const cust = order.customer || {};
      const itemsSummary = Array.isArray(order.items) && order.items.length > 0
        ? order.items.map(i => (i.sku === 'MANUAL' && Number(i.quantity || 1) === 1) ? escapeHtml(i.name) : `${escapeHtml(i.name)} × ${Number(i.quantity || 1)}`).join(', ')
        : 'Jewellery Order';
      const statusOptions = allowedStatuses.map(st =>
        `<option value="${escapeHtml(st)}" ${st === order.fulfillment_status ? 'selected' : ''}>${escapeHtml(st)}</option>`
      ).join('');
      const waHref = buildWhatsAppShareUrl(order, {
        status: order.fulfillment_status,
        courier: order.courier_name,
        trackingNum: order.tracking_number,
        expectedDate: order.expected_delivery_date
      });
      const phoneDigits = normalizePhoneDigits(cust.phone);

      return `
        <article class="admin-order-card" data-order-id="${escapeHtml(order.order_id)}">
          <div class="admin-order-header">
            <div>
              <strong>Order ${escapeHtml(order.order_id)}</strong>
              <div class="client-order-date">
                Purchased: ${escapeHtml(formatIstDate(order.purchased_at))} · Paid: ₹${Number(order.amount_rupees || 0).toLocaleString('en-IN')}
                ${order.payment_id ? ` · Pay ID: ${escapeHtml(order.payment_id)}` : ''}
              </div>
              <div class="client-order-meta">
                <div><strong>Customer:</strong> ${escapeHtml(cust.name || 'Customer')} · ${escapeHtml(cust.phone || 'No phone')} ${cust.email ? `· ${escapeHtml(cust.email)}` : ''}</div>
                <div><strong>Items:</strong> ${itemsSummary}</div>
                ${cust.address ? `<div><strong>Address:</strong> ${escapeHtml(cust.address)}</div>` : ''}
              </div>
            </div>
            <span class="order-status-pill ${getStatusClass(order.fulfillment_status)} js-card-status-pill">${escapeHtml(order.fulfillment_status)}</span>
          </div>

          <form class="admin-order-edit-form" data-order-id="${escapeHtml(order.order_id)}" data-idx="${idx}" novalidate>
            <div class="admin-order-form-grid">
              <div class="admin-order-field">
                <label for="status_${idx}">Order Status</label>
                <select id="status_${idx}" name="fulfillment_status">${statusOptions}</select>
              </div>
              <div class="admin-order-field">
                <label for="courier_${idx}">Courier Name</label>
                <input type="text" id="courier_${idx}" name="courier_name" list="panoojaCourierSuggestions" placeholder="e.g. Delhivery, DTDC" value="${escapeHtml(order.courier_name || '')}" />
              </div>
              <div class="admin-order-field">
                <label for="tracking_${idx}">Tracking Number</label>
                <input type="text" id="tracking_${idx}" name="tracking_number" placeholder="Enter courier AWB / tracking #" value="${escapeHtml(order.tracking_number || '')}" />
              </div>
              <div class="admin-order-field">
                <label for="eta_${idx}">Expected Delivery Date</label>
                <input type="date" id="eta_${idx}" name="expected_delivery_date" value="${escapeHtml(order.expected_delivery_date || '')}" />
              </div>
              <div class="admin-order-field is-span-2">
                <label for="note_${idx}">Customer Update Note (Optional)</label>
                <input type="text" id="note_${idx}" name="note" placeholder="e.g. Dispatched from Surat hub" value="${escapeHtml(order.tracking_note || '')}" />
              </div>
            </div>

            <div class="admin-order-actions">
              <span class="admin-save-status-msg js-save-msg" aria-live="polite"></span>
              <div class="admin-order-action-btns">
                ${phoneDigits
                  ? `<a href="${escapeHtml(waHref)}" target="_blank" rel="noopener noreferrer" class="admin-wa-share-btn js-wa-share-link">Send Tracking via WhatsApp</a>`
                  : ''}
                <button type="submit" class="button button-primary js-save-order-btn">Save Tracking &amp; Status</button>
              </div>
            </div>
          </form>
        </article>
      `;
    }).join('');

    listEl.querySelectorAll('.admin-order-edit-form').forEach((form) => {
      const orderId = form.getAttribute('data-order-id');
      const order = allOrders.find(o => o.order_id === orderId);
      const waLink = form.querySelector('.js-wa-share-link');

      const syncWaHref = () => {
        if (!waLink || !order) return;
        const formData = new FormData(form);
        waLink.setAttribute('href', buildWhatsAppShareUrl(order, {
          status: String(formData.get('fulfillment_status') || ''),
          courier: String(formData.get('courier_name') || '').trim(),
          trackingNum: String(formData.get('tracking_number') || '').trim(),
          expectedDate: String(formData.get('expected_delivery_date') || '').trim()
        }));
      };
      form.addEventListener('input', syncWaHref);
      form.addEventListener('change', syncWaHref);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const msgEl = form.querySelector('.js-save-msg');
        const btnEl = form.querySelector('.js-save-order-btn');
        const cardEl = form.closest('.admin-order-card');
        const pillEl = cardEl ? cardEl.querySelector('.js-card-status-pill') : null;

        const formData = new FormData(form);
        const payload = {
          order_id: orderId,
          fulfillment_status: String(formData.get('fulfillment_status') || ''),
          courier_name: String(formData.get('courier_name') || '').trim(),
          tracking_number: String(formData.get('tracking_number') || '').trim(),
          expected_delivery_date: String(formData.get('expected_delivery_date') || '').trim(),
          note: String(formData.get('note') || '').trim()
        };

        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = 'Saving...';
        }
        if (msgEl) {
          msgEl.className = 'admin-save-status-msg js-save-msg';
          msgEl.textContent = '';
        }

        try {
          const res = await fetch('/api/admin/orders', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok || !data.order) {
            if (res.status === 401) {
              showAuthView({ errorMsg: 'Session expired. Please sign in again.' });
              return;
            }
            if (msgEl) {
              msgEl.className = 'admin-save-status-msg is-err js-save-msg';
              msgEl.textContent = data.error || 'Could not save tracking update.';
            }
            return;
          }

          const idx = allOrders.findIndex(o => o.order_id === orderId);
          if (idx >= 0) allOrders[idx] = data.order;
          updateStats();
          if (pillEl) {
            pillEl.className = `order-status-pill ${getStatusClass(data.order.fulfillment_status)} js-card-status-pill`;
            pillEl.textContent = data.order.fulfillment_status;
          }
          if (msgEl) {
            msgEl.className = 'admin-save-status-msg is-ok js-save-msg';
            msgEl.textContent = data.webhook_synced
              ? `Saved & synced to Google Sheet (${data.order.fulfillment_status})`
              : `Saved (${data.order.fulfillment_status})`;
          }
        } catch (err) {
          if (msgEl) {
            msgEl.className = 'admin-save-status-msg is-err js-save-msg';
            msgEl.textContent = 'Network error saving update.';
          }
        } finally {
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.textContent = 'Save Tracking & Status';
          }
        }
      });
    });
  }

  async function loadAdminOrders() {
    const errEl = document.getElementById('adminGlobalError');
    if (errEl) {
      errEl.textContent = '';
      errEl.style.display = 'none';
    }

    try {
      const res = await fetch('/api/admin/orders');
      const data = await res.json().catch(() => ({}));
      if (res.status === 503 && data.code === 'ADMIN_NOT_CONFIGURED') {
        showAuthView({ notConfigured: true, errorMsg: data.error || '' });
        return;
      }
      if (res.status === 401) {
        showAuthView({ twoFactorRequired: Boolean(data.two_factor_required) });
        return;
      }
      if (!res.ok || !data.ok) {
        showDashboardView(data.storage, Boolean(data.two_factor_enabled));
        if (errEl) {
          errEl.textContent = data.error || 'Failed to load orders.';
          errEl.style.display = 'block';
        }
        return;
      }

      allOrders = Array.isArray(data.orders) ? data.orders : [];
      if (Array.isArray(data.allowed_statuses) && data.allowed_statuses.length > 0) {
        allowedStatuses = data.allowed_statuses;
      }
      showDashboardView(data.storage, Boolean(data.two_factor_enabled));
      updateStats();
      renderOrdersList();
    } catch (err) {
      showAuthView({ errorMsg: 'Unable to reach orders API. Please refresh.' });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('img[data-fallback-src]').forEach(img => {
      img.addEventListener('error', () => {
        const fb = img.getAttribute('data-fallback-src');
        if (fb && img.getAttribute('src') !== fb) img.setAttribute('src', fb);
      }, { once: true });
    });

    const loginForm = document.getElementById('adminLoginForm');
    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const passcodeInput = document.getElementById('adminPasscodeInput');
        const totpInput = document.getElementById('adminTotpInput');
        const submitBtn = document.getElementById('adminLoginSubmitBtn');
        const errEl = document.getElementById('adminAuthError');
        const passcode = passcodeInput ? passcodeInput.value : '';
        const totpCode = totpInput ? totpInput.value.trim() : '';

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Verifying...';
        }
        if (errEl) {
          errEl.textContent = '';
          errEl.style.display = 'none';
        }

        try {
          const res = await fetch('/api/admin/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'login', passcode, totp_code: totpCode })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            if (res.status === 503) {
              showAuthView({ notConfigured: true, errorMsg: data.error || '' });
            } else {
              showAuthView({
                twoFactorRequired: Boolean(data.two_factor_required),
                errorMsg: data.error || 'Authentication failed.'
              });
            }
            return;
          }
          if (passcodeInput) passcodeInput.value = '';
          if (totpInput) totpInput.value = '';
          await loadAdminOrders();
        } catch (err) {
          if (errEl) {
            errEl.textContent = 'Connection error signing in.';
            errEl.style.display = 'block';
          }
        } finally {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Unlock Orders Dashboard';
          }
        }
      });
    }

    const signOutBtn = document.getElementById('adminSignOutBtn');
    if (signOutBtn) {
      signOutBtn.addEventListener('click', async () => {
        await fetch('/api/admin/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'logout' })
        }).catch(() => {});
        allOrders = [];
        showAuthView();
      });
    }

    const createForm = document.getElementById('adminCreateOrderForm');
    if (createForm) {
      createForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const errEl = document.getElementById('adminCreateError');
        const okEl = document.getElementById('adminCreateSuccess');
        if (errEl) {
          errEl.textContent = '';
          errEl.style.display = 'none';
        }
        if (okEl) okEl.textContent = '';

        const payload = {
          action: 'create_manual_order',
          customer_name: (document.getElementById('manualCustName') || {}).value || '',
          customer_phone: (document.getElementById('manualCustPhone') || {}).value || '',
          customer_email: (document.getElementById('manualCustEmail') || {}).value || '',
          order_id: (document.getElementById('manualOrderId') || {}).value || '',
          amount_rupees: Number((document.getElementById('manualAmount') || {}).value || 0),
          items_summary: (document.getElementById('manualItemsSummary') || {}).value || '',
          purchase_date: (document.getElementById('manualPurchaseDate') || {}).value || '',
          expected_delivery_date: (document.getElementById('manualExpectedDate') || {}).value || '',
          fulfillment_status: (document.getElementById('manualStatus') || {}).value || 'Order Confirmed',
          courier_name: (document.getElementById('manualCourier') || {}).value || '',
          tracking_number: (document.getElementById('manualTrackingNum') || {}).value || '',
          delivery_address: (document.getElementById('manualAddress') || {}).value || ''
        };

        try {
          const res = await fetch('/api/admin/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok || !data.order) {
            if (errEl) {
              errEl.textContent = data.error || 'Unable to save manual order.';
              errEl.style.display = 'block';
            }
            return;
          }
          createForm.reset();
          allOrders = [data.order, ...allOrders.filter(o => o.order_id !== data.order.order_id)];
          updateStats();
          renderOrdersList();
          if (okEl) {
            okEl.className = 'admin-save-status-msg is-ok';
            okEl.textContent = data.webhook_synced
              ? `Added Order ${data.order.order_id} & synced to Google Sheet (ETA: ${data.order.expected_delivery_label})`
              : `Added Order ${data.order.order_id} (ETA: ${data.order.expected_delivery_label})`;
          }
        } catch (err) {
          if (errEl) {
            errEl.textContent = 'Connection error saving manual order.';
            errEl.style.display = 'block';
          }
        }
      });
    }

    const gen2faBtn = document.getElementById('adminGenerate2faBtn');
    const copy2faBtn = document.getElementById('adminCopy2faKeyBtn');
    const verify2faForm = document.getElementById('adminVerify2faSetupForm');

    if (gen2faBtn) {
      gen2faBtn.addEventListener('click', async () => {
        const keyPanel = document.getElementById('admin2faKeyPanel');
        const secretEl = document.getElementById('admin2faSecretDisplay');
        const appLink = document.getElementById('admin2faAppLink');
        const feedbackEl = document.getElementById('admin2faSetupFeedback');
        if (feedbackEl) {
          feedbackEl.textContent = '';
          feedbackEl.className = 'admin-save-status-msg';
        }
        gen2faBtn.disabled = true;
        try {
          const res = await fetch('/api/admin/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'generate_2fa_setup' })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok || !data.secret) {
            if (feedbackEl) {
              feedbackEl.className = 'admin-save-status-msg is-err';
              feedbackEl.textContent = data.error || 'Could not generate authenticator key.';
            }
            return;
          }
          pending2faSecret = data.secret;
          pending2faSetupToken = data.setup_token || '';
          if (secretEl) secretEl.textContent = data.secret;
          if (appLink && data.otpauth_uri) appLink.setAttribute('href', data.otpauth_uri);
          if (keyPanel) keyPanel.hidden = false;
        } finally {
          gen2faBtn.disabled = false;
        }
      });
    }

    if (copy2faBtn) {
      copy2faBtn.addEventListener('click', async () => {
        if (!pending2faSecret) return;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(pending2faSecret);
            copy2faBtn.textContent = 'Copied!';
            setTimeout(() => { copy2faBtn.textContent = 'Copy Key'; }, 1800);
          }
        } catch (e) {}
      });
    }

    if (verify2faForm) {
      verify2faForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const inputEl = document.getElementById('adminSetupTotpInput');
        const feedbackEl = document.getElementById('admin2faSetupFeedback');
        const code = inputEl ? inputEl.value.trim() : '';
        try {
          const res = await fetch('/api/admin/orders', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'verify_2fa_setup',
              setup_token: pending2faSetupToken,
              totp_code: code
            })
          });
          const data = await res.json().catch(() => ({}));
          if (feedbackEl) {
            if (res.ok && data.ok) {
              feedbackEl.className = 'admin-save-status-msg is-ok';
              feedbackEl.textContent = 'Verified! Your app matches. Now paste that setup key into Vercel as ORDER_ADMIN_TOTP_SECRET and redeploy.';
            } else {
              feedbackEl.className = 'admin-save-status-msg is-err';
              feedbackEl.textContent = data.error || 'Verification failed.';
            }
          }
        } catch (err) {
          if (feedbackEl) {
            feedbackEl.className = 'admin-save-status-msg is-err';
            feedbackEl.textContent = 'Network error verifying code.';
          }
        }
      });
    }

    const searchEl = document.getElementById('adminSearchInput');
    const filterEl = document.getElementById('adminStatusFilter');
    const refreshBtn = document.getElementById('adminRefreshBtn');
    if (searchEl) searchEl.addEventListener('input', renderOrdersList);
    if (filterEl) filterEl.addEventListener('change', renderOrdersList);
    if (refreshBtn) refreshBtn.addEventListener('click', loadAdminOrders);

    loadAdminOrders();
  });
})();

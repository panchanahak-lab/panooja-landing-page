// auth.js - PANOOJA Luxury Client Authentication via Google / Gmail
// Supports Google Identity Services (GSI) OAuth 2.0 & Instant Gmail Login

(function() {
  'use strict';

  // Configurable Google Client ID (from environment or global config)
  const DEFAULT_GOOGLE_CLIENT_ID = window.PANOOJA_GOOGLE_CLIENT_ID || '63300831514-5qg0db4qmdnfa5g4vkfqh339e3asriv2.apps.googleusercontent.com';
  const STORAGE_KEY = 'panooja_client_user';

  const INDIAN_STATES = [
    'Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar',
    'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa',
    'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka',
    'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya',
    'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim',
    'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal'
  ];

  // State
  let currentUser = null;

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function sanitizeAvatarUrl(url) {
    const val = String(url || '').trim();
    if (!val) return '';
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'https:') return parsed.toString();
    } catch (e) {}
    return '';
  }

  function normalizePhoneDigits(rawPhone) {
    let digits = String(rawPhone || '').replace(/[^0-9]/g, '');
    if (digits.length === 12 && digits.startsWith('91')) {
      digits = digits.slice(2);
    } else if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    }
    return digits;
  }

  function parseAddressComponents(user) {
    if (!user) return { street: '', city: '', state: '', pincode: '' };
    const storedStreet = String(user.street || '').trim();
    const storedCity = String(user.city || '').trim();
    const storedState = String(user.state || '').trim();
    let storedPincode = String(user.pincode || '').trim();

    if (storedStreet || storedCity || storedState) {
      return {
        street: storedStreet,
        city: storedCity,
        state: storedState,
        pincode: storedPincode
      };
    }

    let rawAddress = String(user.address || '').trim();
    if (!rawAddress) {
      return { street: '', city: '', state: '', pincode: storedPincode };
    }

    const pinMatch = rawAddress.match(/[-\s]+([1-9]\d{5})$/);
    if (pinMatch) {
      if (!storedPincode) storedPincode = pinMatch[1];
      rawAddress = rawAddress.slice(0, pinMatch.index).trim();
    }

    const parts = rawAddress.split(',').map(p => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const lastLower = parts[parts.length - 1].toLowerCase();
      const matchedState = INDIAN_STATES.find(st => st.toLowerCase() === lastLower);
      if (matchedState) {
        const extractedState = matchedState;
        const extractedCity = parts.length >= 3 ? parts[parts.length - 2] : '';
        const remainingParts = parts.length >= 3 ? parts.slice(0, -2) : parts.slice(0, -1);
        return {
          street: remainingParts.join(', '),
          city: extractedCity,
          state: extractedState,
          pincode: storedPincode
        };
      }
    }

    return {
      street: rawAddress,
      city: '',
      state: '',
      pincode: storedPincode
    };
  }

  function setAuthInlineMessage(message, type = 'error') {
    const modalBody = document.getElementById('authModalDynamicContent') || document.getElementById('authModal');
    let msgEl = document.getElementById('authInlineMessage');
    if (!msgEl && modalBody) {
      msgEl = document.createElement('p');
      msgEl.id = 'authInlineMessage';
      msgEl.className = 'checkout-inline-error auth-inline-error';
      msgEl.setAttribute('role', 'alert');
      msgEl.setAttribute('aria-live', 'polite');
      modalBody.insertBefore(msgEl, modalBody.firstChild);
    }
    if (!msgEl) return;

    if (!message) {
      msgEl.textContent = '';
      msgEl.classList.remove('is-error', 'is-success');
      return;
    }
    msgEl.setAttribute('role', type === 'error' ? 'alert' : 'status');
    msgEl.setAttribute('aria-live', 'polite');
    msgEl.classList.remove('is-error', 'is-success');
    msgEl.classList.add(type === 'success' ? 'is-success' : 'is-error');
    msgEl.textContent = message;
  }

  // =============================================================
  // USER STORAGE, ORDER RECEIPTS & SESSION MANAGEMENT
  // =============================================================
  const ORDER_STORAGE_KEY = 'panooja_client_orders';
  const ORDER_TOKENS_KEY = 'panooja_order_tokens';
  const ORDER_MILESTONES = [
    { key: 'Order Confirmed', label: 'Confirmed' },
    { key: 'Order Packed', label: 'Packed' },
    { key: 'Order Shipped', label: 'Shipped' },
    { key: 'Order In Transit', label: 'In Transit' },
    { key: 'Delivered', label: 'Delivered' }
  ];

  let activeProfileTab = 'orders';
  let closeAuthAfterLogin = false;
  let clientOrdersState = {
    loading: false,
    loaded: false,
    error: '',
    orders: [],
    authorized: false,
    verifiedSession: false
  };

  function calculateExpectedDeliveryDate(purchaseDateInput, days = 7) {
    const parsed = purchaseDateInput ? new Date(purchaseDateInput) : new Date();
    const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
    const istNow = new Date(safeDate.getTime() + 5.5 * 60 * 60 * 1000);
    const utcMidday = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), 6, 30, 0);
    const etaDate = new Date(utcMidday + Number(days || 7) * 86400000);
    const isoDate = etaDate.toISOString().slice(0, 10);
    return {
      isoDate,
      displayDate: formatDeliveryDisplayDate(isoDate)
    };
  }

  function formatDeliveryDisplayDate(isoDateOrTimestamp) {
    if (!isoDateOrTimestamp) return '';
    const str = String(isoDateOrTimestamp).trim();
    const dt = /^\d{4}-\d{2}-\d{2}$/.test(str) ? new Date(`${str}T12:00:00+05:30`) : new Date(str);
    if (Number.isNaN(dt.getTime())) return str;
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata'
    }).format(dt);
  }

  function formatOrderPurchaseDate(isoTimestamp) {
    if (!isoTimestamp) return '';
    const dt = new Date(isoTimestamp);
    if (Number.isNaN(dt.getTime())) return '';
    return new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata'
    }).format(dt);
  }

  function resolveMilestoneIndex(fulfillmentStatus) {
    const s = String(fulfillmentStatus || '').trim().toLowerCase();
    if (s === 'cancelled') return -1;
    if (s === 'delivered') return 4;
    if (s === 'out for delivery' || s === 'order in transit') return 3;
    if (s === 'order shipped') return 2;
    if (s === 'order packed') return 1;
    return 0;
  }

  function buildOrderProgressHtml(fulfillmentStatus) {
    const activeIdx = resolveMilestoneIndex(fulfillmentStatus);
    if (activeIdx === -1) {
      return '<div class="order-cancelled-banner">Order Cancelled</div>';
    }
    const stepsHtml = ORDER_MILESTONES.map((step, idx) => {
      const stateClass = idx < activeIdx ? 'is-done' : (idx === activeIdx ? 'is-current' : '');
      return `
        <div class="order-step ${stateClass}">
          <span class="order-step-dot" aria-hidden="true"></span>
          <span class="order-step-label">${escapeHtml(step.label)}</span>
        </div>
      `;
    }).join('');
    return `<div class="order-stepper" aria-label="Order delivery progress">${stepsHtml}</div>`;
  }

  function getStatusPillClass(fulfillmentStatus) {
    const s = String(fulfillmentStatus || '').trim().toLowerCase();
    if (s === 'delivered') return 'is-delivered';
    if (s === 'cancelled') return 'is-cancelled';
    if (s === 'order shipped' || s === 'order in transit' || s === 'out for delivery') return 'is-shipped';
    if (s === 'order packed') return 'is-packed';
    return 'is-confirmed';
  }

  function getStoredOrderTokens() {
    try {
      const raw = localStorage.getItem(ORDER_TOKENS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(t => typeof t === 'string' && t) : [];
    } catch (e) {
      return [];
    }
  }

  function getLocalCachedOrders() {
    try {
      const raw = localStorage.getItem(ORDER_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function recordOrderReceipt(orderRecord, orderToken = '') {
    if (!orderRecord || typeof orderRecord !== 'object') return;
    try {
      if (orderToken && typeof orderToken === 'string') {
        const prevTokens = getStoredOrderTokens();
        const nextTokens = [orderToken, ...prevTokens].slice(0, 25);
        localStorage.setItem(ORDER_TOKENS_KEY, JSON.stringify(Array.from(new Set(nextTokens))));
      }
      const orderId = String(orderRecord.order_id || '');
      if (orderId) {
        const prevOrders = getLocalCachedOrders().filter(o => o && o.order_id !== orderId);
        localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify([orderRecord, ...prevOrders].slice(0, 25)));
      }
    } catch (e) {
      console.warn('Unable to cache order receipt locally:', e);
    }
  }

  function mergeCustomerOrders(serverOrders, localOrders, activeUser) {
    const merged = new Map();
    for (const ord of Array.isArray(serverOrders) ? serverOrders : []) {
      if (ord && ord.order_id) merged.set(ord.order_id, ord);
    }
    const activeEmail = activeUser && activeUser.email ? String(activeUser.email).trim().toLowerCase() : '';
    const activePhone = activeUser && activeUser.phone ? normalizePhoneDigits(activeUser.phone) : '';
    for (const localOrd of Array.isArray(localOrders) ? localOrders : []) {
      if (!localOrd || !localOrd.order_id || merged.has(localOrd.order_id)) continue;
      const ordEmail = localOrd.customer && localOrd.customer.email ? String(localOrd.customer.email).trim().toLowerCase() : '';
      const ordPhone = localOrd.customer && localOrd.customer.phone ? normalizePhoneDigits(localOrd.customer.phone) : '';
      if (
        (activeEmail && ordEmail && ordEmail === activeEmail) ||
        (activePhone && ordPhone && ordPhone === activePhone) ||
        (!ordEmail && !ordPhone)
      ) {
        merged.set(localOrd.order_id, localOrd);
      }
    }
    return Array.from(merged.values()).sort((a, b) => {
      const tsA = Date.parse(a.purchased_at || a.created_at || 0) || 0;
      const tsB = Date.parse(b.purchased_at || b.created_at || 0) || 0;
      return tsB - tsA;
    });
  }

  async function fetchCustomerOrders(lookupParams = null) {
    if (!currentUser && !lookupParams) return;
    clientOrdersState.loading = true;
    clientOrdersState.error = '';
    renderOrdersListIntoDom();

    try {
      const payload = {
        order_tokens: getStoredOrderTokens()
      };
      if (lookupParams) {
        if (lookupParams.email) payload.email = lookupParams.email;
        if (lookupParams.phone) payload.phone = lookupParams.phone;
        if (lookupParams.order_id) payload.order_id = lookupParams.order_id;
      } else if (currentUser) {
        if (currentUser.email) payload.email = currentUser.email;
        if (currentUser.phone) payload.phone = currentUser.phone;
      }

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data.ok) {
        clientOrdersState.loading = false;
        clientOrdersState.loaded = true;
        clientOrdersState.error = data.error || 'Could not load orders from server.';
        clientOrdersState.orders = mergeCustomerOrders([], getLocalCachedOrders(), currentUser);
        renderOrdersListIntoDom();
        return;
      }

      clientOrdersState.loading = false;
      clientOrdersState.loaded = true;
      clientOrdersState.error = '';
      clientOrdersState.authorized = Boolean(data.authorized);
      clientOrdersState.verifiedSession = Boolean(data.verified_session);
      clientOrdersState.orders = mergeCustomerOrders(data.orders || [], getLocalCachedOrders(), currentUser);
      renderOrdersListIntoDom();
    } catch (err) {
      clientOrdersState.loading = false;
      clientOrdersState.loaded = true;
      clientOrdersState.error = 'Unable to connect right now. Showing any orders saved on this device.';
      clientOrdersState.orders = mergeCustomerOrders([], getLocalCachedOrders(), currentUser);
      renderOrdersListIntoDom();
    }
  }

  function renderOrderCardHtml(order) {
    const purchasedAt = order.purchased_at || order.created_at || '';
    const purchaseLabel = formatOrderPurchaseDate(purchasedAt) || 'Recent';
    const autoEta = calculateExpectedDeliveryDate(purchasedAt, 7);
    const etaLabel = order.expected_delivery_label || formatDeliveryDisplayDate(order.expected_delivery_date) || autoEta.displayDate;
    const status = order.fulfillment_status || 'Order Confirmed';
    const statusClass = getStatusPillClass(status);
    const trackingNumber = String(order.tracking_number || '').trim();
    const courierName = String(order.courier_name || '').trim();
    const itemsText = Array.isArray(order.items) && order.items.length > 0
      ? order.items.map(i => (i.sku === 'MANUAL' && Number(i.quantity || 1) === 1) ? escapeHtml(i.name) : `${escapeHtml(i.name)} × ${Number(i.quantity || 1)}`).join(', ')
      : 'PANOOJA Jewellery';
    const amountPaid = Number(order.amount_rupees || 0);
    const custAddress = order.customer && order.customer.address ? String(order.customer.address) : '';
    const waNumber = (window.PANOOJA_CONFIG && window.PANOOJA_CONFIG.WHATSAPP_NUMBER) || '917984528870';
    const waHelpUrl = `https://wa.me/${encodeURIComponent(waNumber)}?text=${encodeURIComponent(`Hi PANOOJA! I need an update on Order ${order.order_id}.`)}`;

    return `
      <article class="client-order-card">
        <div class="client-order-top">
          <div>
            <span class="client-order-id">Order ${escapeHtml(order.order_id)}</span>
            <span class="client-order-date">Ordered ${escapeHtml(purchaseLabel)} · ₹${amountPaid.toLocaleString('en-IN')}</span>
          </div>
          <span class="order-status-pill ${statusClass}">${escapeHtml(status)}</span>
        </div>

        ${buildOrderProgressHtml(status)}

        <div class="client-order-tracking-grid">
          <div class="client-tracking-cell is-eta">
            <span class="client-tracking-label">Expected Delivery</span>
            <strong class="client-tracking-value">${escapeHtml(etaLabel)}</strong>
          </div>
          <div class="client-tracking-cell">
            <span class="client-tracking-label">Courier Name</span>
            <strong class="client-tracking-value">${courierName ? escapeHtml(courierName) : '<span class="is-pending-text">Awaiting courier</span>'}</strong>
          </div>
          <div class="client-tracking-cell is-full">
            <span class="client-tracking-label">Tracking Number</span>
            <div class="client-tracking-num-row">
              ${trackingNumber
                ? `<code class="client-tracking-code">${escapeHtml(trackingNumber)}</code><button type="button" class="btn-copy-tracking js-copy-tracking" data-tracking="${escapeHtml(trackingNumber)}">Copy</button>`
                : '<span class="is-pending-text">Will update once dispatched &amp; shared on WhatsApp</span>'}
            </div>
          </div>
        </div>

        ${order.tracking_note ? `<p class="client-order-note">${escapeHtml(order.tracking_note)}</p>` : ''}

        <div class="client-order-meta">
          <div class="client-order-items"><strong>Items:</strong> ${itemsText}</div>
          ${custAddress ? `<div class="client-order-addr"><strong>Ship to:</strong> ${escapeHtml(custAddress)}</div>` : ''}
        </div>

        <div class="client-order-footer">
          <a href="${waHelpUrl}" target="_blank" rel="noopener noreferrer" class="client-order-wa-link">Ask about this order on WhatsApp →</a>
        </div>
      </article>
    `;
  }

  function renderOrdersListIntoDom() {
    const container = document.getElementById('clientOrdersContainer');
    const countBadge = document.getElementById('ordersTabCount');
    if (countBadge) {
      countBadge.textContent = clientOrdersState.orders.length > 0 ? `(${clientOrdersState.orders.length})` : '';
    }
    if (!container) return;

    if (clientOrdersState.loading) {
      container.innerHTML = '<div class="client-orders-empty">Loading your orders and tracking status...</div>';
      return;
    }

    const showLookupForm = !clientOrdersState.verifiedSession && !normalizePhoneDigits(currentUser && currentUser.phone);
    const lookupHtml = `
      <form id="clientOrderLookupForm" class="client-order-lookup-form" method="post" novalidate>
        <p class="client-lookup-hint">
          ${clientOrdersState.verifiedSession
            ? 'Missing a past guest order placed with a different email? Find it using your Order ID &amp; 10-digit mobile number.'
            : 'Enter the 10-digit mobile number used at checkout to sync your server orders &amp; live courier tracking.'}
        </p>
        <div class="profile-row-2">
          <div class="form-group">
            <label for="lookupOrderPhone">Mobile Number *</label>
            <input type="tel" id="lookupOrderPhone" placeholder="10-digit number" value="${escapeHtml(currentUser ? (currentUser.phone || '') : '')}" autocomplete="tel" />
          </div>
          <div class="form-group">
            <label for="lookupOrderId">Order ID (Optional)</label>
            <input type="text" id="lookupOrderId" placeholder="e.g. order_..." />
          </div>
        </div>
        <button type="submit" class="button button-secondary client-lookup-submit">Find &amp; Refresh Orders</button>
      </form>
    `;

    let ordersHtml = '';
    if (clientOrdersState.orders.length > 0) {
      ordersHtml = `<div class="client-orders-list">${clientOrdersState.orders.map(renderOrderCardHtml).join('')}</div>`;
    } else {
      ordersHtml = `
        <div class="client-orders-empty">
          <strong>No confirmed orders found for this account yet.</strong>
          <span>Once you place an order, its 7-day estimated delivery date, status updates (Packed, Shipped, In Transit), courier name, and tracking number will appear right here.</span>
        </div>
      `;
    }

    const errBanner = clientOrdersState.error
      ? `<p class="client-orders-note-err" role="status">${escapeHtml(clientOrdersState.error)}</p>`
      : '';

    const lookupSection = showLookupForm
      ? lookupHtml
      : `<details class="client-order-lookup-details"><summary>Find another order by Order ID &amp; Phone</summary>${lookupHtml}</details>`;

    container.innerHTML = `
      <div class="client-orders-toolbar">
        <span class="client-orders-heading">Order History &amp; Live Tracking</span>
        <button type="button" class="btn-text-link" id="refreshClientOrdersBtn">Refresh</button>
      </div>
      ${errBanner}
      ${ordersHtml}
      ${lookupSection}
    `;

    const refreshBtn = document.getElementById('refreshClientOrdersBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => fetchCustomerOrders());
    }

    const lookupForm = document.getElementById('clientOrderLookupForm');
    if (lookupForm) {
      lookupForm.addEventListener('submit', (e) => {
        e.preventDefault();
        setAuthInlineMessage('');
        const phoneVal = (document.getElementById('lookupOrderPhone') || {}).value || '';
        const orderIdVal = (document.getElementById('lookupOrderId') || {}).value || '';
        const cleanPhone = normalizePhoneDigits(phoneVal);
        if (!cleanPhone) {
          setAuthInlineMessage('Please enter a valid 10-digit Indian mobile number to load your orders.', 'error');
          return;
        }
        if (currentUser && !currentUser.phone) {
          currentUser = { ...currentUser, phone: cleanPhone };
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(currentUser));
          } catch (err) {}
          syncCheckoutAutoFill();
        }
        fetchCustomerOrders({
          email: currentUser ? currentUser.email : '',
          phone: cleanPhone,
          order_id: String(orderIdVal || '').trim()
        });
      });
    }

    container.querySelectorAll('.js-copy-tracking').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const trackingVal = btn.getAttribute('data-tracking') || '';
        if (!trackingVal) return;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(trackingVal);
            btn.textContent = 'Copied!';
            setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
          }
        } catch (err) {
          showAuthToast(`Tracking number: ${trackingVal}`);
        }
      });
    });
  }

  function getStoredUser() {
    try {
      const data = localStorage.getItem(STORAGE_KEY);
      if (!data) return null;
      const parsed = JSON.parse(data);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      return {
        ...parsed,
        name: String(parsed.name || 'Client').slice(0, 120),
        givenName: String(parsed.givenName || parsed.name || 'Client').slice(0, 60),
        email: String(parsed.email || '').slice(0, 254),
        initials: String(parsed.initials || '').slice(0, 4),
        picture: sanitizeAvatarUrl(parsed.picture),
        phone: String(parsed.phone || '').slice(0, 20),
        street: String(parsed.street || '').slice(0, 300),
        city: String(parsed.city || '').slice(0, 80),
        state: String(parsed.state || '').slice(0, 80),
        address: String(parsed.address || '').slice(0, 500),
        pincode: String(parsed.pincode || '').slice(0, 12),
        verified: Boolean(parsed.verified)
      };
    } catch (e) {
      console.warn('Unable to access localStorage for user session:', e);
      return null;
    }
  }

  function saveUser(user) {
    currentUser = user;
    let persisted = true;
    try {
      if (user) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(user));
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
    } catch (e) {
      persisted = false;
      console.warn('Unable to save user session to localStorage:', e);
    }
    updateUI({ preserveInMemory: true });
    return persisted;
  }

  let gsiInitialized = false;

  // =============================================================
  // GOOGLE IDENTITY SERVICES (GSI) INITIALIZATION
  // Initialized only when the user opens Sign-In (never triggers auto One Tap / FedCM prompts)
  // =============================================================
  function initGoogleIdentity() {
    if (typeof window.google === 'undefined' || !window.google.accounts || !window.google.accounts.id) {
      return false;
    }

    if (!gsiInitialized) {
      try {
        window.google.accounts.id.initialize({
          client_id: DEFAULT_GOOGLE_CLIENT_ID,
          callback: handleGoogleCredentialResponse,
          auto_select: false,
          cancel_on_tap_outside: true
        });
        gsiInitialized = true;
      } catch (err) {
        console.debug('Google Identity Services init note:', err.message);
        return false;
      }
    }
    return true;
  }

  function renderGsiFallbackNote(gsiContainer) {
    if (!gsiContainer) return;
    gsiContainer.innerHTML = '<p id="googleGsiFallbackNote" class="auth-helper-note auth-gsi-fallback" role="status">Google Sign-In is unavailable right now (blocked by browser privacy settings or offline). You can save your guest details below instead.</p>';
  }

  function renderGsiButton(retryCount = 0) {
    const gsiContainer = document.getElementById('googleGsiBtnContainer');
    const modal = document.getElementById('authModal');
    if (!gsiContainer || !modal || !modal.classList.contains('open')) return;

    if (!initGoogleIdentity()) {
      if (retryCount < 10) {
        setTimeout(() => renderGsiButton(retryCount + 1), 300);
      } else {
        renderGsiFallbackNote(gsiContainer);
      }
      return;
    }

    try {
      gsiContainer.innerHTML = '';
      window.google.accounts.id.renderButton(gsiContainer, {
        theme: 'outline',
        size: 'large',
        type: 'standard',
        shape: 'rectangular',
        text: 'signin_with',
        logo_alignment: 'left',
        width: 300
      });
      setTimeout(() => {
        if (gsiContainer.isConnected && gsiContainer.children.length === 0) {
          renderGsiFallbackNote(gsiContainer);
        }
      }, 800);
    } catch (err) {
      console.debug('Google button rendering note:', err);
      renderGsiFallbackNote(gsiContainer);
    }
  }

  // Handle Google OAuth Credential (from GSI iframe / OneTap)
  async function handleGoogleCredentialResponse(response) {
    if (!response || !response.credential) {
      setAuthInlineMessage('Google Sign-In was cancelled or encountered an error. Please try again.', 'error');
      return;
    }

    setAuthInlineMessage('');
    showAuthToast('Verifying with Google server...');

    try {
      // Server-side token validation before authenticating
      const verifyRes = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential })
      });

      const verifyData = await verifyRes.json().catch(() => ({}));

      if (!verifyRes.ok || !verifyData.ok || !verifyData.user) {
        setAuthInlineMessage('Google verification failed: ' + (verifyData.error || 'Invalid Google account'), 'error');
        return;
      }

      const verifiedUser = {
        ...verifyData.user,
        signedInAt: new Date().toISOString(),
        phone: currentUser ? (currentUser.phone || '') : '',
        street: currentUser ? (currentUser.street || '') : '',
        city: currentUser ? (currentUser.city || '') : '',
        state: currentUser ? (currentUser.state || '') : '',
        address: currentUser ? (currentUser.address || '') : '',
        pincode: currentUser ? (currentUser.pincode || '') : ''
      };

      const saved = saveUser(verifiedUser);
      if (!saved) {
        setAuthInlineMessage('Could not save your session to browser storage (private browsing or storage full). Your profile is active for this session only.', 'error');
        return;
      }
      activeProfileTab = 'orders';
      if (closeAuthAfterLogin) {
        closeAuthAfterLogin = false;
        closeAuthModal();
      } else {
        const modal = document.getElementById('authModal');
        if (modal && modal.classList.contains('open')) {
          renderModalContent();
        }
      }
      showAuthToast(`Welcome back, ${verifiedUser.givenName}! Verified with Google.`);
    } catch (err) {
      console.error('Server Google auth error:', err);
      setAuthInlineMessage('Could not verify Google credentials with the server. Please check your internet connection.', 'error');
    }
  }

  // Direct Email / Guest Profile for local device convenience
  function handleDirectGmailLogin(email, name = '', phone = '') {
    email = (email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAuthInlineMessage('Please enter a valid email address.', 'error');
      const emailInput = document.getElementById('directGmailInput');
      if (emailInput) emailInput.focus();
      return false;
    }

    const rawPhone = String(phone || '').trim();
    const cleanPhone = rawPhone ? normalizePhoneDigits(rawPhone) : '';
    if (rawPhone && (!cleanPhone || !/^[6-9]\d{9}$/.test(cleanPhone))) {
      setAuthInlineMessage('Please enter a valid 10-digit Indian mobile number (or leave blank).', 'error');
      const phoneInput = document.getElementById('directPhoneInput');
      if (phoneInput) phoneInput.focus();
      return false;
    }

    setAuthInlineMessage('');
    const extractedName = name.trim() || email.split('@')[0].replace(/[._-]/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    const initials = extractedName.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase();

    // Stored as unverified guest profile for local device convenience only
    const guestUser = {
      id: 'guest_' + Date.now(),
      name: extractedName,
      givenName: extractedName.split(' ')[0],
      email: email,
      initials: initials,
      picture: '',
      verified: false, // NOT a verified Google account
      authMethod: 'guest_device_profile',
      signedInAt: new Date().toISOString(),
      phone: cleanPhone || (currentUser ? (currentUser.phone || '') : ''),
      street: currentUser ? (currentUser.street || '') : '',
      city: currentUser ? (currentUser.city || '') : '',
      state: currentUser ? (currentUser.state || '') : '',
      address: currentUser ? (currentUser.address || '') : '',
      pincode: currentUser ? (currentUser.pincode || '') : ''
    };

    const saved = saveUser(guestUser);
    if (!saved) {
      setAuthInlineMessage('Unable to save guest details to browser storage. Please check storage permissions or private browsing mode.', 'error');
      return false;
    }
    activeProfileTab = 'orders';
    if (closeAuthAfterLogin) {
      closeAuthAfterLogin = false;
      closeAuthModal();
    } else {
      const modal = document.getElementById('authModal');
      if (modal && modal.classList.contains('open')) {
        renderModalContent();
      }
    }
    showAuthToast(`Saved guest details for ${guestUser.name} on this device`);
    return true;
  }

  // Sign out
  function handleSignOut(options = {}) {
    const closeAfter = options.closeModal !== false;
    const showToast = options.showToast !== false;
    clientOrdersState = {
      loading: false,
      loaded: false,
      error: '',
      orders: [],
      authorized: false,
      verifiedSession: false
    };
    closeAuthAfterLogin = false;
    fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout' })
    }).catch(() => {});
    saveUser(null);
    if (typeof window.google !== 'undefined' && window.google.accounts && window.google.accounts.id) {
      try {
        window.google.accounts.id.disableAutoSelect();
      } catch (e) {}
    }
    if (closeAfter) {
      closeAuthModal();
    }
    if (showToast) {
      showAuthToast('You have been signed out.');
    }
  }

  function clearCheckoutFields(isPageCheckout) {
    const prefix = isPageCheckout ? 'pageCheckout' : 'checkout';
    ['Name', 'Phone', 'Email', 'Street', 'Address', 'Landmark', 'City', 'State', 'Pincode'].forEach(suffix => {
      const el = document.getElementById(`${prefix}${suffix}`);
      if (el) el.value = '';
    });
  }

  function handleChangeAccount(isPageCheckout = false, triggerEl = null) {
    clearCheckoutFields(isPageCheckout);
    handleSignOut({ closeModal: false, showToast: false });
    openAuthModal(triggerEl);
  }

  // Save updated client shipping profile (supports both legacy 3-arg and structured 5-arg signatures)
  function saveClientShippingDetails(phone, streetOrAddress, pincode, city = '', state = '') {
    if (!currentUser) return false;
    setAuthInlineMessage('');

    const rawPhone = String(phone || '').trim();
    const cleanPhone = rawPhone ? normalizePhoneDigits(rawPhone) : '';
    if (rawPhone && (!cleanPhone || !/^[6-9]\d{9}$/.test(cleanPhone))) {
      setAuthInlineMessage('Please enter a valid 10-digit Indian mobile / WhatsApp number (starting with 6, 7, 8, or 9).', 'error');
      const phoneInput = document.getElementById('profilePhone');
      if (phoneInput) phoneInput.focus();
      return false;
    }

    const rawPincode = String(pincode || '').trim();
    const cleanPincode = rawPincode ? rawPincode.replace(/[^0-9]/g, '') : '';
    if (rawPincode && (!cleanPincode || !/^[1-9]\d{5}$/.test(cleanPincode))) {
      setAuthInlineMessage('Please enter a valid 6-digit Indian PIN code.', 'error');
      const pinInput = document.getElementById('profilePincode');
      if (pinInput) pinInput.focus();
      return false;
    }

    const cleanStreet = String(streetOrAddress || '').trim();
    const cleanCity = String(city || '').trim();
    const cleanState = String(state || '').trim();

    currentUser.phone = cleanPhone;
    currentUser.street = cleanStreet;
    currentUser.city = cleanCity;
    currentUser.state = cleanState;
    currentUser.address = [cleanStreet, cleanCity, cleanState].filter(Boolean).join(', ');
    currentUser.pincode = cleanPincode;

    const saved = saveUser(currentUser);
    if (!saved) {
      setAuthInlineMessage('Unable to save your delivery details in browser storage. Please check storage permissions or private browsing mode.', 'error');
      return false;
    }

    showAuthToast('Shipping preferences saved to your account!');
    if (cleanPhone) {
      fetchCustomerOrders({ email: currentUser.email, phone: cleanPhone });
    }
    return true;
  }

  // =============================================================
  // UI UPDATES & DOM SYNC
  // =============================================================
  function updateUI(options = {}) {
    if (!options.preserveInMemory) {
      currentUser = getStoredUser();
    }

    // 1. Header Account Button (Desktop + Mobile Menu)
    const navAccountBtn = document.getElementById('navAccountBtn');
    const navAccountLabel = document.getElementById('navAccountLabel');
    const navAccountAvatar = document.getElementById('navAccountAvatar');
    const navAccountIcon = document.getElementById('navAccountIcon');
    const mobileAccountAvatarSlot = document.getElementById('mobileAccountAvatarSlot');
    const mobileAccountLabel = document.getElementById('mobileAccountLabel');

    if (navAccountBtn) {
      if (currentUser) {
        navAccountBtn.classList.add('logged-in');
        navAccountBtn.setAttribute('aria-label', `Account (${currentUser.name})`);
        navAccountBtn.setAttribute('title', `Signed in as ${currentUser.name}`);
        if (navAccountLabel) {
          navAccountLabel.textContent = currentUser.givenName || currentUser.name.split(' ')[0];
        }
        if (navAccountAvatar) {
          const safePic = sanitizeAvatarUrl(currentUser.picture);
          const safeAlt = escapeHtml(currentUser.name);
          if (safePic) {
            navAccountAvatar.innerHTML = `<img src="${escapeHtml(safePic)}" alt="${safeAlt}" class="nav-avatar-img" referrerPolicy="no-referrer" />`;
          } else {
            const initial = escapeHtml((currentUser.initials || currentUser.name[0] || 'P').toUpperCase());
            navAccountAvatar.innerHTML = `<span class="nav-avatar-initial">${initial}</span>`;
          }
          navAccountAvatar.style.display = 'inline-flex';
        }
        if (navAccountIcon) navAccountIcon.style.display = 'none';
      } else {
        navAccountBtn.classList.remove('logged-in');
        navAccountBtn.setAttribute('aria-label', 'Sign in');
        navAccountBtn.setAttribute('title', 'Sign in with Gmail');
        if (navAccountLabel) navAccountLabel.textContent = 'Sign In';
        if (navAccountAvatar) navAccountAvatar.style.display = 'none';
        if (navAccountIcon) navAccountIcon.style.display = 'inline-block';
      }
    }

    if (mobileAccountLabel) {
      mobileAccountLabel.textContent = currentUser
        ? (currentUser.givenName || currentUser.name.split(' ')[0])
        : 'Sign in';
    }
    if (mobileAccountAvatarSlot) {
      if (currentUser) {
        const safePic = sanitizeAvatarUrl(currentUser.picture);
        const safeAlt = escapeHtml(currentUser.name);
        if (safePic) {
          mobileAccountAvatarSlot.innerHTML = `<img src="${escapeHtml(safePic)}" alt="${safeAlt}" class="nav-avatar-img" referrerPolicy="no-referrer" />`;
        } else {
          const initial = escapeHtml((currentUser.initials || currentUser.name[0] || 'P').toUpperCase());
          mobileAccountAvatarSlot.innerHTML = `<span class="nav-avatar-initial">${initial}</span>`;
        }
      } else {
        mobileAccountAvatarSlot.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>`;
      }
    }

    // 2. Auth Modal Content (Logged-in profile vs Sign-in form)
    renderModalContent();

    // 3. Checkout Form Autofill & Status Banner
    syncCheckoutAutoFill();
  }

  function renderModalContent() {
    const modalBody = document.getElementById('authModalDynamicContent');
    const authModalEl = document.getElementById('authModal');
    if (!modalBody) return;
    if (authModalEl) {
      authModalEl.classList.toggle('is-wide', Boolean(currentUser));
    }

    if (currentUser) {
      // Profile View (all dynamic fields HTML-escaped; no inline styles or inline onsubmit attributes)
      const safePic = sanitizeAvatarUrl(currentUser.picture);
      const safeName = escapeHtml(currentUser.name);
      const safeEmail = escapeHtml(currentUser.email);
      const safePhone = escapeHtml(currentUser.phone || '');
      const addrParts = parseAddressComponents(currentUser);
      const safeStreet = escapeHtml(addrParts.street);
      const safeCity = escapeHtml(addrParts.city);
      const safeState = escapeHtml(addrParts.state);
      const safePincode = escapeHtml(addrParts.pincode);
      const safeInitial = escapeHtml((currentUser.initials || currentUser.name[0] || 'P').toUpperCase());

      const avatarHtml = safePic
        ? `<img src="${escapeHtml(safePic)}" alt="${safeName}" class="profile-avatar-img" referrerPolicy="no-referrer" />`
        : `<div class="profile-avatar-circle">${safeInitial}</div>`;

      const stateOptionsHtml = INDIAN_STATES.map(s => `<option value="${escapeHtml(s)}"></option>`).join('');
      const isOrdersTab = activeProfileTab !== 'profile';
      const orderCountText = clientOrdersState.orders.length > 0 ? `(${clientOrdersState.orders.length})` : '';

      modalBody.innerHTML = `
        <div class="client-profile-card">
          <p id="authInlineMessage" class="checkout-inline-error auth-inline-error" role="alert" aria-live="polite"></p>
          <div class="profile-header">
            ${avatarHtml}
            <div class="profile-info">
              <h4 class="profile-name">${safeName}</h4>
              <p class="profile-email">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>
                ${safeEmail}
              </p>
              <div class="profile-badge">
                <span class="badge-dot ${currentUser.verified ? 'is-verified' : 'is-guest'}"></span>
                <span>${currentUser.verified ? 'VERIFIED GOOGLE ACCOUNT' : 'GUEST PROFILE (THIS DEVICE)'}</span>
              </div>
            </div>
          </div>

          <!-- Client Portal Tabs -->
          <div class="auth-profile-tabs" role="tablist" aria-label="Account sections">
            <button type="button" role="tab" id="profileTabOrders" class="auth-profile-tab ${isOrdersTab ? 'active' : ''}" aria-selected="${isOrdersTab ? 'true' : 'false'}">
              My Orders <span id="ordersTabCount">${orderCountText}</span>
            </button>
            <button type="button" role="tab" id="profileTabDetails" class="auth-profile-tab ${!isOrdersTab ? 'active' : ''}" aria-selected="${!isOrdersTab ? 'true' : 'false'}">
              Delivery Profile
            </button>
          </div>

          <!-- My Orders & Tracking Panel -->
          <div id="profileOrdersPanel" class="profile-orders-section ${isOrdersTab ? '' : 'is-hidden'}" ${isOrdersTab ? '' : 'hidden'}>
            <div id="clientOrdersContainer"></div>
          </div>

          <!-- Saved Shipping Preferences -->
          <div id="profileDetailsPanel" class="profile-shipping-section ${!isOrdersTab ? '' : 'is-hidden'}" ${!isOrdersTab ? '' : 'hidden'}>
            <h5 class="profile-section-title">Saved Delivery Details (This Device)</h5>
            <form id="saveProfileShippingForm" class="profile-shipping-form" method="post" novalidate>
              <div class="profile-row-2">
                <div class="form-group">
                  <label for="profilePhone">Phone / WhatsApp</label>
                  <input type="tel" id="profilePhone" placeholder="10-digit number" value="${safePhone}" autocomplete="tel" />
                </div>
                <div class="form-group">
                  <label for="profilePincode">Pincode</label>
                  <input type="text" id="profilePincode" placeholder="6-digit pincode" value="${safePincode}" autocomplete="postal-code" />
                </div>
              </div>
              <div class="form-group">
                <label for="profileStreet">House/Flat &amp; Street</label>
                <input type="text" id="profileStreet" placeholder="House/Flat No., Building, Street, Area" value="${safeStreet}" autocomplete="street-address" />
              </div>
              <div class="profile-row-2">
                <div class="form-group">
                  <label for="profileCity">City</label>
                  <input type="text" id="profileCity" placeholder="e.g. Surat" value="${safeCity}" autocomplete="address-level2" />
                </div>
                <div class="form-group">
                  <label for="profileState">State</label>
                  <input type="text" id="profileState" list="panoojaProfileStateList" placeholder="e.g. Gujarat" value="${safeState}" autocomplete="address-level1" />
                  <datalist id="panoojaProfileStateList">${stateOptionsHtml}</datalist>
                </div>
              </div>
              <button type="submit" class="button button-secondary auth-profile-save-btn">
                Save Delivery Details
              </button>
            </form>
          </div>

          <!-- Profile Actions -->
          <div class="profile-actions">
            <button type="button" class="button button-primary auth-profile-bag-btn" id="profileViewBagBtn">
              View Shopping Bag
            </button>
            <button type="button" class="button-signout auth-profile-signout-btn" id="profileSignOutBtn">
              Sign Out
            </button>
          </div>
        </div>
      `;

      renderOrdersListIntoDom();
      const modalEl = document.getElementById('authModal');
      if (isOrdersTab && modalEl && modalEl.classList.contains('open') && !clientOrdersState.loading) {
        fetchCustomerOrders();
      }

      const ordersTabBtn = document.getElementById('profileTabOrders');
      const detailsTabBtn = document.getElementById('profileTabDetails');
      const ordersPanel = document.getElementById('profileOrdersPanel');
      const detailsPanel = document.getElementById('profileDetailsPanel');

      const switchTab = (tabName) => {
        activeProfileTab = tabName;
        const showOrders = tabName === 'orders';
        if (ordersTabBtn) {
          ordersTabBtn.classList.toggle('active', showOrders);
          ordersTabBtn.setAttribute('aria-selected', showOrders ? 'true' : 'false');
        }
        if (detailsTabBtn) {
          detailsTabBtn.classList.toggle('active', !showOrders);
          detailsTabBtn.setAttribute('aria-selected', !showOrders ? 'true' : 'false');
        }
        if (ordersPanel) {
          ordersPanel.hidden = !showOrders;
          ordersPanel.classList.toggle('is-hidden', !showOrders);
        }
        if (detailsPanel) {
          detailsPanel.hidden = showOrders;
          detailsPanel.classList.toggle('is-hidden', showOrders);
        }
        if (showOrders && !clientOrdersState.loaded && !clientOrdersState.loading) {
          fetchCustomerOrders();
        }
      };

      if (ordersTabBtn) ordersTabBtn.addEventListener('click', () => switchTab('orders'));
      if (detailsTabBtn) detailsTabBtn.addEventListener('click', () => switchTab('profile'));

      // Event listeners for profile view
      const saveForm = document.getElementById('saveProfileShippingForm');
      if (saveForm) {
        saveForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const phone = document.getElementById('profilePhone').value;
          const street = document.getElementById('profileStreet').value;
          const city = document.getElementById('profileCity').value;
          const state = document.getElementById('profileState').value;
          const pincode = document.getElementById('profilePincode').value;
          saveClientShippingDetails(phone, street, pincode, city, state);
        });
        saveForm.addEventListener('input', () => setAuthInlineMessage(''));
      }

      const viewBagBtn = document.getElementById('profileViewBagBtn');
      if (viewBagBtn) {
        viewBagBtn.addEventListener('click', () => {
          if (document.getElementById('cartDrawer') && typeof window.openCartDrawer === 'function') {
            closeAuthModal({ restoreFocus: false });
            window.openCartDrawer(document.getElementById('navCart'));
          } else {
            closeAuthModal({ restoreFocus: false });
            window.location.href = '/cart';
          }
        });
      }

      const signOutBtn = document.getElementById('profileSignOutBtn');
      if (signOutBtn) {
        signOutBtn.addEventListener('click', () => handleSignOut());
      }
    } else {
      // Sign-In View (Compact, Scroll-Free)
      modalBody.innerHTML = `
        <div class="auth-signin-box">
          <p id="authInlineMessage" class="checkout-inline-error auth-inline-error" role="alert" aria-live="polite"></p>
          <div class="auth-intro">
            <p class="auth-eyebrow">PANOOJA CLIENT ACCESS</p>
            <h3 class="auth-title">Sign In for Orders &amp; Fast Checkout</h3>
            <p class="auth-desc">
              View order status, courier tracking numbers, expected delivery dates, and saved checkout details.
            </p>
          </div>

          <!-- Official Google Identity Services Container -->
          <div class="google-btn-wrapper">
            <div id="googleGsiBtnContainer" class="google-gsi-btn-slot"></div>
          </div>

          <!-- Quick Device Profile Form -->
          <div class="auth-divider">
            <span>OR SAVE DETAILS ON THIS DEVICE</span>
          </div>

          <form id="directGmailLoginForm" class="direct-gmail-form" method="post" novalidate>
            <div class="form-group">
              <label for="directGmailInput">Email Address</label>
              <div class="input-with-icon">
                <svg class="input-icon" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"></path><polyline points="22,6 12,13 2,6"></polyline></svg>
                <input 
                  type="email" 
                  id="directGmailInput" 
                  placeholder="e.g. yourname@gmail.com" 
                  required 
                  autocomplete="email"
                />
              </div>
            </div>

            <div class="profile-row-2">
              <div class="form-group">
                <label for="directNameInput">Your Name (Optional)</label>
                <input 
                  type="text" 
                  id="directNameInput" 
                  placeholder="e.g. Priya Sharma" 
                  autocomplete="name"
                />
              </div>
              <div class="form-group">
                <label for="directPhoneInput">Mobile (For Orders)</label>
                <input 
                  type="tel" 
                  id="directPhoneInput" 
                  placeholder="10-digit optional" 
                  autocomplete="tel"
                />
              </div>
            </div>

            <button type="submit" class="button button-primary auth-submit-btn">
              Continue &amp; View Orders
            </button>
            <p class="auth-helper-note">Device convenience autofill only — not verified Google authentication.</p>
          </form>

          <!-- Concise Benefits -->
          <div class="auth-perks-list">
            <div class="perk-tag">Live Order Tracking</div>
            <div class="perk-tag">7-Day Delivery Estimates</div>
            <div class="perk-tag">1-Click Checkout Autofill</div>
          </div>
        </div>
      `;

      // Trigger GSI button rendering
      setTimeout(renderGsiButton, 50);

      const directForm = document.getElementById('directGmailLoginForm');
      if (directForm) {
        directForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const email = document.getElementById('directGmailInput').value;
          const name = document.getElementById('directNameInput').value;
          const phone = (document.getElementById('directPhoneInput') || {}).value || '';
          handleDirectGmailLogin(email, name, phone);
        });
        directForm.addEventListener('input', () => setAuthInlineMessage(''));
      }
    }
  }

  function applyStateSelectValue(selectEl, savedState) {
    if (!selectEl || !savedState || selectEl.value) return;
    const targetLower = String(savedState).trim().toLowerCase();
    const matched = Array.from(selectEl.options || []).find(opt => opt.value.toLowerCase() === targetLower);
    if (matched) {
      selectEl.value = matched.value;
    }
  }

  function syncCheckoutTarget(prefix, isPageCheckout) {
    const nameEl = document.getElementById(`${prefix}Name`);
    const phoneEl = document.getElementById(`${prefix}Phone`);
    const emailEl = document.getElementById(`${prefix}Email`);
    const streetEl = document.getElementById(`${prefix}Street`) || document.getElementById(`${prefix}Address`);
    const cityEl = document.getElementById(`${prefix}City`);
    const stateEl = document.getElementById(`${prefix}State`);
    const pincodeEl = document.getElementById(`${prefix}Pincode`);
    const statusEl = document.getElementById(`${prefix}ClientStatus`);

    if (currentUser) {
      const addr = parseAddressComponents(currentUser);
      if (nameEl && !nameEl.value) nameEl.value = currentUser.name || '';
      if (phoneEl && !phoneEl.value && currentUser.phone) phoneEl.value = currentUser.phone;
      if (emailEl && !emailEl.value && currentUser.email) emailEl.value = currentUser.email;
      if (streetEl && !streetEl.value && addr.street) streetEl.value = addr.street;
      if (cityEl && !cityEl.value && addr.city) cityEl.value = addr.city;
      if (stateEl && addr.state) applyStateSelectValue(stateEl, addr.state);
      if (pincodeEl && !pincodeEl.value && addr.pincode) pincodeEl.value = addr.pincode;

      if (statusEl) {
        const isVerified = currentUser.verified;
        const btnId = isPageCheckout ? 'pageCheckoutSignOutLink' : 'checkoutSignOutLink';
        statusEl.innerHTML = `
          <div class="checkout-client-pill">
            <span class="dot-online ${isVerified ? 'is-verified' : 'is-guest'}"></span>
            <span>${isVerified ? '✓ Verified Google Account:' : 'Saved Guest Details:'} <strong>${escapeHtml(currentUser.name)}</strong> (${escapeHtml(currentUser.email)})</span>
            <button type="button" class="btn-text-link" id="${btnId}">Change</button>
          </div>
        `;
        const link = document.getElementById(btnId);
        if (link) {
          link.addEventListener('click', () => handleChangeAccount(isPageCheckout, link));
        }
      }
    } else if (statusEl) {
      const btnId = isPageCheckout ? 'pageCheckoutSignInLink' : 'checkoutSignInLink';
      statusEl.innerHTML = `
        <div class="checkout-guest-pill">
          <span>Have a Gmail account?</span>
          <button type="button" class="btn-text-link" id="${btnId}">Sign in with Gmail for 1-click details</button>
        </div>
      `;
      const link = document.getElementById(btnId);
      if (link) {
        link.addEventListener('click', () => openAuthModal(link, { closeAfterLogin: true }));
      }
    }
  }

  // Autofill checkout details when user is signed in
  function syncCheckoutAutoFill() {
    syncCheckoutTarget('checkout', false);
    syncCheckoutTarget('pageCheckout', true);
  }

  // Toast notification
  function showAuthToast(message) {
    const existing = document.getElementById('authToast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'authToast';
    toast.className = 'auth-toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.innerHTML = `
      <div class="toast-content">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10B981" stroke-width="2.5" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
        <span>${escapeHtml(message)}</span>
      </div>
    `;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('visible');
    }, 10);

    setTimeout(() => {
      toast.classList.remove('visible');
      setTimeout(() => toast.remove(), 300);
    }, 4000);
  }

  // Modal open / close wired into global PanoojaDialog
  function openAuthModal(triggerEl = null, options = {}) {
    closeAuthAfterLogin = Boolean(options && options.closeAfterLogin);
    const modal = document.getElementById('authModal');
    const backdrop = document.getElementById('authModalBackdrop');
    if (modal && backdrop) {
      modal.classList.add('open');
      backdrop.classList.add('open');
      renderModalContent();
      if (window.PanoojaDialog && typeof window.PanoojaDialog.open === 'function') {
        window.PanoojaDialog.open(modal, triggerEl, () => closeAuthModal());
      } else {
        modal.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
      }
    }
  }

  function openOrdersModal(triggerEl = null) {
    activeProfileTab = 'orders';
    openAuthModal(triggerEl || document.getElementById('navAccountBtn'), { closeAfterLogin: false });
  }

  function closeAuthModal(options = {}) {
    const modal = document.getElementById('authModal');
    const backdrop = document.getElementById('authModalBackdrop');
    if (modal && backdrop) {
      modal.classList.remove('open');
      backdrop.classList.remove('open');
      if (window.PanoojaDialog && typeof window.PanoojaDialog.close === 'function') {
        window.PanoojaDialog.close(modal, options);
      } else {
        modal.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = '';
      }
    }
  }

  // =============================================================
  // INITIALIZATION & EVENT LISTENERS
  // =============================================================
  document.addEventListener('DOMContentLoaded', () => {
    // Check session
    currentUser = getStoredUser();

    // Setup Header Account Button & Mobile Menu Account Row
    const navAccountBtn = document.getElementById('navAccountBtn');
    if (navAccountBtn) {
      navAccountBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openAuthModal(navAccountBtn);
      });
    }
    const mobileMenuAccountBtn = document.getElementById('mobileMenuAccountBtn');
    if (mobileMenuAccountBtn) {
      mobileMenuAccountBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (typeof window.closeMobileMenu === 'function') {
          window.closeMobileMenu(false);
        } else {
          document.body.classList.remove('menu-open');
        }
        openAuthModal(navAccountBtn || mobileMenuAccountBtn);
      });
    }

    // Modal Close Triggers
    const closeBtn = document.getElementById('closeAuthModal');
    if (closeBtn) closeBtn.addEventListener('click', () => closeAuthModal());

    const backdrop = document.getElementById('authModalBackdrop');
    if (backdrop) backdrop.addEventListener('click', () => closeAuthModal());

    // Fallback Escape handler only if PanoojaDialog is absent
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (!window.PanoojaDialog || typeof window.PanoojaDialog.close !== 'function')) {
        closeAuthModal();
      }
    });

    const footerTrackBtn = document.getElementById('footerTrackOrderBtn');
    if (footerTrackBtn) {
      footerTrackBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openOrdersModal(footerTrackBtn);
      });
    }

    const mobileOrdersBtn = document.getElementById('mobileMenuOrdersBtn');
    if (mobileOrdersBtn) {
      mobileOrdersBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (typeof window.closeMobileMenu === 'function') {
          window.closeMobileMenu(false);
        } else {
          document.body.classList.remove('menu-open');
        }
        openOrdersModal(navAccountBtn || mobileOrdersBtn);
      });
    }

    // Initial render
    updateUI();
  });

  // Expose on window
  window.panoojaAuth = {
    getUser: () => currentUser,
    openModal: openAuthModal,
    openOrdersModal,
    closeModal: closeAuthModal,
    signOut: handleSignOut,
    loginWithGmail: handleDirectGmailLogin,
    saveDetails: saveClientShippingDetails,
    syncAutoFill: syncCheckoutAutoFill,
    recordOrderReceipt,
    refreshOrders: fetchCustomerOrders,
    calculateExpectedDeliveryDate,
    formatDeliveryDisplayDate,
    buildOrderProgressHtml
  };

})();

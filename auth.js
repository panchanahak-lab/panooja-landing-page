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
  // USER STORAGE & SESSION MANAGEMENT
  // =============================================================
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
      closeAuthModal();
      showAuthToast(`Welcome back, ${verifiedUser.givenName}! Verified with Google.`);
    } catch (err) {
      console.error('Server Google auth error:', err);
      setAuthInlineMessage('Could not verify Google credentials with the server. Please check your internet connection.', 'error');
    }
  }

  // Direct Email / Guest Profile for local device convenience
  function handleDirectGmailLogin(email, name = '') {
    email = (email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAuthInlineMessage('Please enter a valid email address.', 'error');
      const emailInput = document.getElementById('directGmailInput');
      if (emailInput) emailInput.focus();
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
      phone: currentUser ? (currentUser.phone || '') : '',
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
    closeAuthModal();
    showAuthToast(`Saved guest details for ${guestUser.name} on this device`);
    return true;
  }

  // Sign out
  function handleSignOut(options = {}) {
    const closeAfter = options.closeModal !== false;
    const showToast = options.showToast !== false;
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
    if (!modalBody) return;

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
                <span>${currentUser.verified ? 'VERIFIED GOOGLE ACCOUNT' : 'UNVERIFIED GUEST PROFILE (THIS DEVICE ONLY)'}</span>
              </div>
            </div>
          </div>

          <!-- Saved Shipping Preferences -->
          <div class="profile-shipping-section">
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
            <h3 class="auth-title">Sign in for Faster Checkout</h3>
            <p class="auth-desc">
              Use your Google account for verified 1-click checkout autofill.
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

            <div class="form-group">
              <label for="directNameInput">Your Name (Optional)</label>
              <input 
                type="text" 
                id="directNameInput" 
                placeholder="e.g. Priya Sharma" 
                autocomplete="name"
              />
            </div>

            <button type="submit" class="button button-primary auth-submit-btn">
              Save Guest Profile for Checkout
            </button>
            <p class="auth-helper-note">Device convenience autofill only — not verified Google authentication.</p>
          </form>

          <!-- Concise Benefits -->
          <div class="auth-perks-list">
            <div class="perk-tag">1-Click Checkout Autofill</div>
            <div class="perk-tag">Saved Device Address</div>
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
          handleDirectGmailLogin(email, name);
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
        link.addEventListener('click', () => openAuthModal(link));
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
  function openAuthModal(triggerEl = null) {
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

    // Initial render
    updateUI();
  });

  // Expose on window
  window.panoojaAuth = {
    getUser: () => currentUser,
    openModal: openAuthModal,
    closeModal: closeAuthModal,
    signOut: handleSignOut,
    loginWithGmail: handleDirectGmailLogin,
    saveDetails: saveClientShippingDetails,
    syncAutoFill: syncCheckoutAutoFill
  };

})();

// cart.js - PANOOJA Storefront Cart Engine, Live Offers & Checkout
const PANOOJA_WHATSAPP_NUMBER = (typeof window !== 'undefined' && window.PANOOJA_CONFIG && window.PANOOJA_CONFIG.WHATSAPP_NUMBER) || '917984528870'; // Official PANOOJA WhatsApp concierge number
const OFFERS_SHEET_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQ1yF6fF2S8x5dH3u24uH2DNt8WOl9xZ_UTLA6JNmAWbn1XUroDBjS6M-GPXlSHLLtkSaXTllKNQz-n/pub?gid=2&single=true&output=csv';
const FREE_SHIPPING_THRESHOLD = 799;
const STANDARD_SHIPPING_FEE = 79;
const MAX_CART_QTY = 20;

function isOnlinePaymentsEnabled() {
  return Boolean(typeof window !== 'undefined' && window.PANOOJA_CONFIG && window.PANOOJA_CONFIG.ONLINE_PAYMENTS_ENABLED === true);
}

function getPanoojaBusinessHours() {
  return (typeof window !== 'undefined' && window.PANOOJA_CONFIG && window.PANOOJA_CONFIG.BUSINESS_HOURS) || 'Mon–Sat, 10:00 AM – 7:00 PM IST';
}

// Toggle Razorpay UI & payment copy consistently across the storefront
function syncPaymentModeUI() {
  const onlineEnabled = isOnlinePaymentsEnabled();

  const modalWrap = document.getElementById('checkoutActionsWrap');
  const modalWaBtn = document.getElementById('checkoutWhatsappBtn');
  const modalOnlineBtn = document.getElementById('checkoutOnlineBtn');
  if (modalOnlineBtn) {
    modalOnlineBtn.style.display = onlineEnabled ? '' : 'none';
    modalOnlineBtn.disabled = !onlineEnabled;
    if (onlineEnabled && modalWrap && modalWaBtn) {
      modalWrap.insertBefore(modalOnlineBtn, modalWaBtn);
    }
  }

  const pageWrap = document.getElementById('pageCheckoutActionsWrap');
  const pageWaBtn = document.getElementById('pageCheckoutWhatsappBtn');
  const pageOnlineBtn = document.getElementById('pageCheckoutOnlineBtn');
  if (pageOnlineBtn) {
    pageOnlineBtn.style.display = onlineEnabled ? '' : 'none';
    pageOnlineBtn.disabled = !onlineEnabled;
    if (onlineEnabled && pageWrap && pageWaBtn) {
      pageWrap.insertBefore(pageOnlineBtn, pageWaBtn);
    }
  }

  const trustTitle = document.getElementById('trustStripPaymentTitle');
  const trustDesc = document.getElementById('trustStripPaymentDesc');
  if (trustTitle) trustTitle.textContent = onlineEnabled ? 'Secure UPI & Cards' : 'Easy WhatsApp ordering';
  if (trustDesc) trustDesc.textContent = onlineEnabled ? '100% encrypted checkout via Razorpay & WhatsApp' : 'Confirm your order and pay by UPI';

  const faqPayment = document.getElementById('faqPaymentAnswer');
  if (faqPayment) {
    faqPayment.textContent = onlineEnabled
      ? 'We support 100% secure online payments through Razorpay, including UPI (Google Pay, PhonePe, Paytm), Debit/Credit Cards, and Net Banking. You can also complete your order seamlessly via WhatsApp with one click!'
      : 'Order via WhatsApp — we confirm stock and share UPI payment details, and dispatch once payment is received.';
  }

  const modalNote = document.getElementById('checkoutPaymentNote');
  if (modalNote) {
    modalNote.textContent = onlineEnabled
      ? '🔒 100% Encrypted Checkout via Razorpay · Replacement within 7 days for damaged, defective or wrong items. An uncut unboxing video is required.'
      : 'Pay by UPI after we confirm your order on WhatsApp · Replacement within 7 days for damaged, defective or wrong items. An uncut unboxing video is required.';
  }

  const pageNote = document.getElementById('pageCheckoutPaymentNote');
  if (pageNote) {
    pageNote.textContent = onlineEnabled
      ? '🔒 100% Encrypted Checkout via Razorpay'
      : 'Pay by UPI after we confirm your order on WhatsApp';
  }

  const privacyPayment = document.getElementById('privacyPaymentText');
  if (privacyPayment) {
    privacyPayment.textContent = onlineEnabled
      ? 'PANOOJA never stores, views, or processes your credit card numbers, debit card details, or UPI PINs. All online payments are securely processed through RBI-authorized payment aggregators (Razorpay) using 256-bit SSL encryption adhering to PCI-DSS Level 1 compliance.'
      : 'Orders are confirmed on WhatsApp and paid by UPI. We never ask for your UPI PIN or card details.';
  }
}

function optimizeCartDriveUrl(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val) return '';
  if (typeof window !== 'undefined' && typeof window.optimizePanoojaImageUrl === 'function') {
    return window.optimizePanoojaImageUrl(val, 600);
  }
  const lh3Match = val.match(/^(https:\/\/lh3\.googleusercontent\.com\/d\/[a-zA-Z0-9_-]+)(?:=[^/?#]*)?(\?.*)?$/i);
  if (lh3Match) {
    return `${lh3Match[1]}=w600-rj${lh3Match[2] || ''}`;
  }
  return val;
}

function sanitizeCartImgUrl(url) {
  const val = String(url || '').trim();
  if (!val) return '/shell-pearl-pendant.webp';
  if (val.startsWith('/') && !val.startsWith('//')) return val;
  try {
    const parsed = new URL(val);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return optimizeCartDriveUrl(parsed.toString());
    }
  } catch (e) {}
  return '/shell-pearl-pendant.webp';
}

function slugifyCartFallback(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function loadSafeStoredCart() {
  try {
    const parsed = JSON.parse(localStorage.getItem('panooja_cart'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

let cart = loadSafeStoredCart();
let appliedCoupon = (() => {
  try { return localStorage.getItem('panooja_coupon') || null; } catch (e) { return null; }
})();
let liveOffersMap = new Map();
let liveOffersLoaded = false;
let liveOffersFetchFailed = false;
let offersFetchInFlight = null;
let lastPromoFeedback = { type: '', message: '' };
let lastCartNotices = [];
let isCartOffersExpanded = false;

function escapeCartHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getCatalogProductForCartItem(item) {
  if (!item || typeof window === 'undefined' || typeof window.getPanoojaCatalogItem !== 'function') {
    return null;
  }
  return window.getPanoojaCatalogItem(item.sku || item.id);
}

function getCartItemMaxQty(item) {
  const catalogItem = getCatalogProductForCartItem(item);
  if (catalogItem) {
    if (catalogItem.isActive === false || catalogItem.isOutOfStock) return 0;
    if (catalogItem.currentStockNum !== null && catalogItem.currentStockNum !== undefined) {
      if (catalogItem.currentStockNum <= 0) return 0;
      return Math.min(Math.floor(catalogItem.currentStockNum), MAX_CART_QTY);
    }
    return MAX_CART_QTY;
  }

  const rawStock = item ? item.stock : null;
  if (rawStock !== null && rawStock !== undefined && rawStock !== '') {
    const numStock = Number(rawStock);
    if (Number.isFinite(numStock)) {
      if (numStock <= 0) return 0;
      return Math.min(Math.floor(numStock), MAX_CART_QTY);
    }
  }
  return MAX_CART_QTY;
}

function getCartItemSlug(item) {
  const catalogItem = getCatalogProductForCartItem(item);
  if (catalogItem && catalogItem.slug) return catalogItem.slug;
  if (item && item.slug) return String(item.slug).trim();
  return slugifyCartFallback((item && (item.title || item.id)) || '');
}

// Reconcile stored cart items against live catalog (prices, stock caps, active status)
function reconcileCartWithCatalog(catalogMap) {
  if (!catalogMap || typeof catalogMap.size !== 'number' || catalogMap.size === 0) return;
  if (!Array.isArray(cart) || cart.length === 0) return;

  const findProduct = (item) => {
    const rawKey = String(item.sku || item.id || '').trim();
    const upperKey = rawKey.toUpperCase();
    if (catalogMap.has(upperKey)) return catalogMap.get(upperKey);
    if (catalogMap.has(rawKey)) return catalogMap.get(rawKey);
    const lowerSlug = String(item.slug || '').toLowerCase();
    for (const prod of catalogMap.values()) {
      if (
        (prod.sku && prod.sku.toUpperCase() === upperKey) ||
        (lowerSlug && prod.slug && prod.slug.toLowerCase() === lowerSlug)
      ) {
        return prod;
      }
    }
    return null;
  };

  let changed = false;
  const notices = [];
  const nextCart = [];

  cart.forEach((item) => {
    const prod = findProduct(item);
    const title = (prod && prod.name) || item.title || item.id || 'Item';

    if (!prod || prod.isActive === false || prod.isOutOfStock || (prod.currentStockNum !== null && prod.currentStockNum <= 0) || prod.finalPrice < 1) {
      changed = true;
      if (!prod || prod.isActive === false) {
        notices.push(`"${title}" is no longer available and was removed from your bag.`);
      } else {
        notices.push(`"${title}" is currently out of stock and was removed from your bag.`);
      }
      return;
    }

    const maxQty = prod.currentStockNum !== null && prod.currentStockNum > 0
      ? Math.min(Math.floor(prod.currentStockNum), MAX_CART_QTY)
      : MAX_CART_QTY;
    const rawQty = parseInt(item.quantity, 10) || 1;
    const clampedQty = Math.max(1, Math.min(maxQty, rawQty));

    if (clampedQty !== rawQty) {
      changed = true;
      notices.push(`Quantity for "${prod.name}" adjusted to ${clampedQty} (available stock).`);
    }

    if (Number(item.price) !== prod.finalPrice) {
      changed = true;
      notices.push(`Price for "${prod.name}" updated to ₹${prod.finalPrice.toLocaleString('en-IN')}.`);
    }

    const nextImg = prod.img || sanitizeCartImgUrl(item.img);
    if (
      item.id !== prod.sku ||
      item.slug !== prod.slug ||
      item.title !== prod.name ||
      item.category !== prod.category ||
      item.img !== nextImg ||
      item.stock !== prod.currentStockNum
    ) {
      changed = true;
    }

    nextCart.push({
      id: prod.sku,
      sku: prod.sku,
      slug: prod.slug,
      title: prod.name,
      price: prod.finalPrice,
      img: nextImg,
      category: prod.category || 'Jewellery',
      stock: prod.currentStockNum,
      quantity: clampedQty
    });
  });

  if (notices.length > 0) {
    lastCartNotices = notices;
  }

  if (changed) {
    cart = nextCart;
    saveCart({ preserveCartNotices: notices.length > 0 });
  } else if (notices.length > 0) {
    renderCartDrawer();
    renderPageCheckout();
    renderLegacyCart();
  }
}

// Self-contained RFC-4180 CSV parser for Offers Sheet
function parseOffersCsvText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === ',' && !inQuotes) {
      row.push(field);
      field = '';
    } else if ((c === '\r' || c === '\n') && !inQuotes) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some(cell => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some(cell => cell.trim() !== '')) {
      rows.push(row);
    }
  }
  return rows;
}

function parseOfferDateBoundary(rawDate, isEndOfDay = false) {
  const val = String(rawDate || '').trim();
  if (!val) return null;

  const isoDateOnly = val.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoDateOnly) {
    const year = parseInt(isoDateOnly[1], 10);
    const month = parseInt(isoDateOnly[2], 10) - 1;
    const day = parseInt(isoDateOnly[3], 10);
    return isEndOfDay
      ? new Date(year, month, day, 23, 59, 59, 999)
      : new Date(year, month, day, 0, 0, 0, 0);
  }

  const dmyMatch = val.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10) - 1;
    const year = parseInt(dmyMatch[3], 10);
    return isEndOfDay
      ? new Date(year, month, day, 23, 59, 59, 999)
      : new Date(year, month, day, 0, 0, 0, 0);
  }

  const parsedMs = Date.parse(val);
  if (!Number.isNaN(parsedMs)) {
    const dt = new Date(parsedMs);
    if (isEndOfDay && !/\d:\d/.test(val)) {
      dt.setHours(23, 59, 59, 999);
    }
    return dt;
  }
  return null;
}

function normalizeOfferCategoryGroup(cat) {
  const c = String(cat || '').trim().toLowerCase();
  if (!c || c === 'all' || c === 'all products') return 'all';
  if (c.includes('earring')) return 'earrings';
  if (c.includes('ring')) return 'rings';
  if (c.includes('pendant') || c.includes('chain') || c.includes('necklace')) return 'pendants';
  if (c.includes('kada') || c.includes('bracelet') || c.includes('bangle')) return 'bracelets';
  return c;
}

function doesCartItemMatchOfferCategory(itemCategory, appliesTo) {
  const parts = String(appliesTo || '').split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length === 0) return true;
  const rawItem = String(itemCategory || '').trim().toLowerCase();
  const itemGroup = normalizeOfferCategoryGroup(itemCategory);
  return parts.some(part => {
    const partGroup = normalizeOfferCategoryGroup(part);
    if (partGroup === 'all') return true;
    return rawItem === part.toLowerCase() || itemGroup === partGroup;
  });
}

function parseOffersFromCsv(csvData) {
  const rows = parseOffersCsvText(csvData);
  const offers = new Map();
  if (!rows || rows.length < 2) return offers;

  const now = new Date();
  const headers = rows[0].map(h => (h || '').trim());
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length < 2) continue;

    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = (row[idx] || '').trim();
    });

    const code = (obj['Offer Code'] || '').trim().toUpperCase();
    if (!code || code === 'FREESHIP') continue;

    // Strictly require Live Status === 'Live' (case-insensitive, trimmed)
    const liveStatus = (obj['Live Status'] || '').trim().toLowerCase();
    if (liveStatus !== 'live') continue;

    // Enforce optional Start Date / End Date schedule window
    const startDate = parseOfferDateBoundary(obj['Start Date'], false);
    const endDate = parseOfferDateBoundary(obj['End Date'], true);
    if (startDate && now < startDate) continue;
    if (endDate && now > endDate) continue;

    const rawType = (obj['Discount Type'] || '').trim().toLowerCase();
    let discountType = 'flat_inr';
    if (rawType.includes('percent') || rawType.includes('%')) {
      discountType = 'percentage';
    } else if (rawType.includes('free') || rawType.includes('ship')) {
      discountType = 'free_shipping';
    }

    const discountValue = parseFloat(String(obj['Discount Value'] || '0').replace(/[^0-9.]/g, '')) || 0;
    const minOrderValue = parseInt(String(obj['Min Order Value (INR)'] || obj['Min Order Value'] || '0').replace(/[^0-9]/g, ''), 10) || 0;
    const appliesTo = (obj['Applies To'] || 'All Products').trim() || 'All Products';
    const rawBannerTitle = (obj['Banner / Offer Title'] || obj['Offer Title'] || '').trim();
    const bannerTitle = rawBannerTitle.replace(/\bRs\.?\s*/gi, '₹');
    const rawShow = (obj['Show on Website (Yes/No)'] || obj['Show on Website'] || '').trim().toLowerCase();
    const showOnWebsite = rawShow === 'yes';

    offers.set(code, {
      code,
      bannerTitle,
      discountType,
      discountValue,
      minOrderValue,
      appliesTo,
      showOnWebsite,
      liveStatus: 'Live'
    });
  }
  return offers;
}

// Return only coupons where both Live Status === 'Live' and Show on Website (Yes/No) === 'Yes'
function getPublicLiveOffers() {
  return Array.from(liveOffersMap.values()).filter(o => o.liveStatus === 'Live' && o.showOnWebsite === true);
}

// Return featured public offer for the homepage VIP promo section (if any)
function getFeaturedPublicOffer() {
  const publicOffers = getPublicLiveOffers();
  if (publicOffers.length === 0) return null;
  return publicOffers.find(o => o.code === 'WELCOME10') || publicOffers[0];
}

// Preserve the Part 1.1 rotating announcement bar (never render FREESHIP)
function updateAnnouncementBarWithOffers() {
  if (typeof window.syncAnnouncementOfferSlides === 'function') {
    window.syncAnnouncementOfferSlides(getPublicLiveOffers());
  }
}

// Update Homepage Promo Section dynamically from public offers (never reveals Show on Website = No offers)
function syncHomepagePromoSection() {
  const eyebrowEl = document.getElementById('newsletterEyebrow');
  const headingEl = document.getElementById('newsletterHeading');
  const copyEl = document.getElementById('newsletterCopy');
  const submitBtn = document.getElementById('newsletterSubmitBtn');
  const revealedCodeEl = document.getElementById('revealedCouponCode');
  const revealHeadingEl = document.getElementById('couponRevealHeading');
  const couponHintEl = document.getElementById('newsletterCouponHint');

  if (!eyebrowEl && !headingEl && !copyEl) return;

  const featured = getFeaturedPublicOffer();
  if (!featured) {
    if (eyebrowEl) eyebrowEl.textContent = 'PANOOJA JOURNAL';
    if (headingEl) headingEl.textContent = 'Stay in the loop.';
    if (copyEl) copyEl.textContent = 'Join our list for new drops and styling edits.';
    if (submitBtn && !submitBtn.disabled) submitBtn.textContent = 'Join List';
    if (revealedCodeEl) revealedCodeEl.textContent = '';
    return;
  }

  const offerDesc = featured.bannerTitle || (
    featured.discountType === 'percentage' ? `${featured.discountValue}% Off`
      : featured.discountType === 'free_shipping' ? 'Free Shipping'
        : `₹${featured.discountValue} Off`
  );
  const minText = featured.minOrderValue > 0 ? ` above ₹${featured.minOrderValue.toLocaleString('en-IN')}` : '';

  if (eyebrowEl) eyebrowEl.textContent = 'WELCOME OFFER';
  if (headingEl) headingEl.textContent = featured.code === 'WELCOME10' ? 'Join our list & save on your first order.' : offerDesc;
  if (copyEl) {
    if (featured.code === 'WELCOME10') {
      const discountLabel = featured.discountType === 'percentage'
        ? `${featured.discountValue}% off`
        : featured.discountType === 'flat_inr'
          ? `₹${Number(featured.discountValue || 0).toLocaleString('en-IN')} off`
          : 'free shipping on';
      copyEl.innerHTML = `Join our list for new drops and styling edits. Use <strong>${escapeCartHtml(featured.code)}</strong> for ${escapeCartHtml(discountLabel)} your first order${escapeCartHtml(minText)}.`;
    } else {
      const hasMinAlready = featured.minOrderValue > 0 && /above\s*₹|\bmin\.?\s*₹/i.test(offerDesc);
      copyEl.innerHTML = `Join our list for new drops and styling edits. Use <strong>${escapeCartHtml(featured.code)}</strong> (${escapeCartHtml(offerDesc)}${hasMinAlready ? '' : escapeCartHtml(minText)}).`;
    }
  }
  if (submitBtn && !submitBtn.disabled) {
    submitBtn.textContent = 'Join List';
  }
  if (revealedCodeEl) revealedCodeEl.textContent = featured.code;
  if (revealHeadingEl) revealHeadingEl.textContent = offerDesc;
  if (couponHintEl) {
    couponHintEl.textContent = featured.minOrderValue > 0
      ? `Valid on orders above ₹${featured.minOrderValue.toLocaleString('en-IN')}. Automatically saved for your cart!`
      : 'Automatically saved for your cart!';
  }
}

// Fetch live offers CSV on page load; automatically allow retry when fetch failed or returned empty
function fetchLiveOffers(forceRefresh = false) {
  if (offersFetchInFlight && !forceRefresh) {
    return offersFetchInFlight;
  }
  if (!forceRefresh && liveOffersLoaded && !liveOffersFetchFailed && liveOffersMap.size > 0) {
    return Promise.resolve(liveOffersMap);
  }

  const currentFetch = (async () => {
    try {
      const url = `${OFFERS_SHEET_CSV_URL}&_t=${Date.now()}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const csvText = await res.text();
      liveOffersMap = parseOffersFromCsv(csvText);
      liveOffersLoaded = true;
      liveOffersFetchFailed = false;
    } catch (err) {
      console.error('Live Offers CSV Fetch Error:', err);
      liveOffersLoaded = true;
      liveOffersFetchFailed = true;
    } finally {
      if (offersFetchInFlight === currentFetch) {
        offersFetchInFlight = null;
      }
    }

    updateAnnouncementBarWithOffers();
    syncHomepagePromoSection();
    renderCartDrawer();
    updateCheckoutPreview();
    renderPageCheckout();
    renderLegacyCart();
    return liveOffersMap;
  })();

  offersFetchInFlight = currentFetch;
  return currentFetch;
}

function saveCart(options = {}) {
  try {
    localStorage.setItem('panooja_cart', JSON.stringify(cart));
    if (appliedCoupon) {
      localStorage.setItem('panooja_coupon', appliedCoupon);
    } else {
      localStorage.removeItem('panooja_coupon');
    }
  } catch (e) {
    console.warn('Unable to persist cart in localStorage:', e);
  }
  if (!options.preservePromoFeedback) {
    lastPromoFeedback = { type: '', message: '' };
  }
  if (!options.preserveCartNotices) {
    lastCartNotices = [];
  }
  updateCartBadge();
  renderCartDrawer();
  updateCheckoutPreview();
  renderPageCheckout();
  renderLegacyCart();
}

function updateCartBadge() {
  const count = cart.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const drawerBadge = document.getElementById('drawerCartCount');
  if (drawerBadge) drawerBadge.textContent = count;

  const headerBadges = document.querySelectorAll('#cartCount, .js-cart-badge-mirror');
  headerBadges.forEach(b => {
    b.textContent = count;
    b.style.display = count > 0 ? 'inline-flex' : 'none';
  });

  const bagLabel = count === 1 ? 'Open bag, 1 item' : `Open bag, ${count} items`;
  ['navCart', 'mobileMenuBagBtn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.setAttribute('aria-label', bagLabel);
  });
}

// Calculate discounts based on subtotal, cart items, and live Google Sheet offers
function calculateDiscount(subtotal, cartItems = cart) {
  if (!appliedCoupon) {
    return { code: null, amount: 0, isFreeShip: false, valid: false, pending: false, error: null, savingsText: '' };
  }
  const code = appliedCoupon.toUpperCase().trim();

  if (!liveOffersLoaded) {
    return { code, amount: 0, isFreeShip: false, valid: false, pending: true, error: null, savingsText: '' };
  }

  const offer = liveOffersMap.get(code);
  if (!offer) {
    return {
      code,
      amount: 0,
      isFreeShip: false,
      valid: false,
      pending: false,
      error: 'This coupon code is invalid or expired.',
      savingsText: ''
    };
  }

  if (subtotal > 0 && offer.minOrderValue > 0 && subtotal < offer.minOrderValue) {
    const shortfall = offer.minOrderValue - subtotal;
    return {
      code: offer.code,
      offer,
      amount: 0,
      isFreeShip: false,
      valid: false,
      pending: false,
      error: `Add ₹${shortfall.toLocaleString('en-IN')} more to use ${offer.code}`,
      savingsText: ''
    };
  }

  const appliesToAll = normalizeOfferCategoryGroup(offer.appliesTo) === 'all';
  let eligibleSubtotal = subtotal;

  if (!appliesToAll && subtotal > 0) {
    eligibleSubtotal = (cartItems || []).reduce((sum, item) => {
      if (doesCartItemMatchOfferCategory(item.category, offer.appliesTo)) {
        return sum + ((Number(item.price) || 0) * (Number(item.quantity) || 1));
      }
      return sum;
    }, 0);

    if (eligibleSubtotal <= 0) {
      return {
        code: offer.code,
        offer,
        amount: 0,
        isFreeShip: false,
        valid: false,
        pending: false,
        error: `${offer.code} applies only to ${offer.appliesTo}. Add a matching item to use it.`,
        savingsText: ''
      };
    }
  }

  let amount = 0;
  let isFreeShip = false;

  if (offer.discountType === 'percentage') {
    amount = Math.min(eligibleSubtotal, Math.round(eligibleSubtotal * (offer.discountValue / 100)));
  } else if (offer.discountType === 'free_shipping') {
    isFreeShip = true;
  } else {
    amount = Math.min(eligibleSubtotal, Math.round(offer.discountValue));
  }

  let savingsText = '';
  if (subtotal > 0) {
    if (isFreeShip) {
      const shippingSaved = subtotal < FREE_SHIPPING_THRESHOLD ? STANDARD_SHIPPING_FEE : 0;
      savingsText = shippingSaved > 0
        ? `Coupon ${offer.code} applied — You save ₹${shippingSaved} on shipping!`
        : `Coupon ${offer.code} applied — Free Shipping unlocked!`;
    } else {
      savingsText = `Coupon ${offer.code} applied — You save ₹${amount.toLocaleString('en-IN')}`;
    }
  } else if (offer.bannerTitle) {
    savingsText = `Coupon ${offer.code} saved (${offer.bannerTitle})`;
  }

  return {
    code: offer.code,
    offer,
    amount,
    isFreeShip,
    valid: true,
    pending: false,
    error: null,
    savingsText
  };
}

function calculateCartTotals(cartItems = cart) {
  const count = cartItems.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const subtotal = cartItems.reduce((sum, item) => sum + ((Number(item.price) || 0) * (Number(item.quantity) || 0)), 0);
  const discountInfo = calculateDiscount(subtotal, cartItems);
  const isFreeShipping = subtotal >= FREE_SHIPPING_THRESHOLD || discountInfo.isFreeShip;
  const shippingFee = (subtotal === 0 || isFreeShipping) ? 0 : STANDARD_SHIPPING_FEE;
  const grandTotal = Math.max(0, subtotal - discountInfo.amount + shippingFee);
  return { count, subtotal, discountInfo, isFreeShipping, shippingFee, grandTotal };
}

function updateShippingProgressBar(containerEl, textEl, fillEl, subtotal, isFreeShippingPromo) {
  if (!containerEl || !textEl || !fillEl) return;
  if (subtotal === 0) {
    textEl.innerHTML = `Add <strong>₹${FREE_SHIPPING_THRESHOLD}</strong> more for FREE Shipping! 🚚`;
    fillEl.style.width = '0%';
    fillEl.classList.remove('unlocked');
  } else if (subtotal >= FREE_SHIPPING_THRESHOLD || isFreeShippingPromo) {
    textEl.innerHTML = '🎉 <strong>Congratulations!</strong> You\'ve unlocked FREE Shipping!';
    fillEl.style.width = '100%';
    fillEl.classList.add('unlocked');
  } else {
    const remaining = FREE_SHIPPING_THRESHOLD - subtotal;
    const percent = Math.min(100, Math.round((subtotal / FREE_SHIPPING_THRESHOLD) * 100));
    textEl.innerHTML = `Add <strong>₹${remaining.toLocaleString('en-IN')}</strong> more for FREE Shipping! 🚚`;
    fillEl.style.width = `${percent}%`;
    fillEl.classList.remove('unlocked');
  }
}

function renderDiscountSummaryRow(rowEl, nameEl, valueEl, discountInfo, includeCodeInValue = false) {
  if (!rowEl) return;
  if (discountInfo.valid && discountInfo.amount > 0) {
    rowEl.style.display = 'flex';
    if (nameEl) nameEl.textContent = discountInfo.code;
    if (valueEl) {
      valueEl.textContent = includeCodeInValue
        ? `-₹${discountInfo.amount.toLocaleString('en-IN')} (${discountInfo.code})`
        : `-₹${discountInfo.amount.toLocaleString('en-IN')}`;
    }
  } else if (discountInfo.valid && discountInfo.isFreeShip) {
    rowEl.style.display = 'flex';
    if (nameEl) nameEl.textContent = discountInfo.code;
    if (valueEl) {
      valueEl.textContent = includeCodeInValue ? `FREE SHIPPING (${discountInfo.code})` : 'FREE SHIPPING';
    }
  } else {
    rowEl.style.display = 'none';
  }
}

function buildReconcileNoticeHtml(idPrefix = 'cart') {
  if (!Array.isArray(lastCartNotices) || lastCartNotices.length === 0) return '';
  const itemsHtml = lastCartNotices.map(msg => `<li>${escapeCartHtml(msg)}</li>`).join('');
  return `
    <div id="${escapeCartHtml(idPrefix)}ReconcileNotice" class="cart-reconcile-notice" role="status" aria-live="polite">
      <ul class="cart-reconcile-list">${itemsHtml}</ul>
    </div>
  `;
}

// Open and Close Cart Drawer
function openCartDrawer(triggerEl = null) {
  const drawer = document.getElementById('cartDrawer');
  document.body.classList.add('cart-open');
  renderCartDrawer();
  if (drawer && window.PanoojaDialog && typeof window.PanoojaDialog.open === 'function') {
    window.PanoojaDialog.open(drawer, triggerEl || document.getElementById('navCart'), () => closeCartDrawer());
  }
}

function closeCartDrawer(options = {}) {
  const drawer = document.getElementById('cartDrawer');
  document.body.classList.remove('cart-open');
  if (drawer && window.PanoojaDialog && typeof window.PanoojaDialog.close === 'function') {
    window.PanoojaDialog.close(drawer, options);
  }
}

// Inline Checkout Validation / Server Message Helpers (Zero window.alert())
function getCheckoutInlineErrorEl(isPageCheckout = false) {
  if (isPageCheckout) {
    const el = document.getElementById('pageCheckoutMessage');
    if (el) {
      el.setAttribute('role', 'alert');
      el.setAttribute('aria-live', 'polite');
    }
    return el;
  }

  let el = document.getElementById('checkoutFormMessage');
  if (!el) {
    const form = document.getElementById('drawerCheckoutForm');
    if (form) {
      el = form.querySelector('.checkout-inline-error');
      if (!el) {
        el = document.createElement('p');
        el.id = 'checkoutFormMessage';
        el.className = 'checkout-inline-error';
        el.setAttribute('role', 'alert');
        el.setAttribute('aria-live', 'polite');
        const actionsWrap = document.getElementById('checkoutActionsWrap');
        if (actionsWrap && actionsWrap.parentNode === form) {
          form.insertBefore(el, actionsWrap);
        } else {
          form.appendChild(el);
        }
      }
    }
  }
  return el;
}

function setCheckoutInlineMessage(message, isPageCheckout = false, type = 'error') {
  const el = getCheckoutInlineErrorEl(isPageCheckout);
  if (!el) return;
  if (!message) {
    el.textContent = '';
    el.classList.remove('is-error', 'is-success');
    return;
  }
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.setAttribute('aria-live', 'polite');
  el.classList.remove('is-error', 'is-success');
  el.classList.add(type === 'success' ? 'is-success' : 'is-error');
  el.textContent = message;
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) {}
}

// Open and Close Checkout Modal
function openCheckoutModal(triggerEl = null) {
  if (cart.length === 0) {
    lastCartNotices = ['Your shopping bag is empty. Add pieces before checking out.'];
    renderCartDrawer();
    return;
  }
  setCheckoutInlineMessage('', false);
  const modalTrigger = triggerEl && !document.getElementById('cartDrawer')?.contains(triggerEl)
    ? triggerEl
    : document.getElementById('navCart');
  closeCartDrawer({ restoreFocus: false });
  document.body.classList.add('checkout-modal-open');
  updateCheckoutPreview();

  // Auto-fill client details if signed in via Gmail
  try {
    if (window.panoojaAuth && typeof window.panoojaAuth.syncAutoFill === 'function') {
      window.panoojaAuth.syncAutoFill();
    } else {
      const user = (window.panoojaAuth && typeof window.panoojaAuth.getUser === 'function') ? window.panoojaAuth.getUser() : null;
      if (user) {
        const drawerName = document.getElementById('checkoutName');
        const drawerPhone = document.getElementById('checkoutPhone');
        const drawerEmail = document.getElementById('checkoutEmail');
        const drawerStreet = document.getElementById('checkoutStreet') || document.getElementById('checkoutAddress');
        const drawerCity = document.getElementById('checkoutCity');
        const drawerState = document.getElementById('checkoutState');
        const drawerPincode = document.getElementById('checkoutPincode');
        if (drawerName && !drawerName.value) drawerName.value = user.name || '';
        if (drawerPhone && !drawerPhone.value && user.phone) drawerPhone.value = user.phone;
        if (drawerEmail && !drawerEmail.value && user.email) drawerEmail.value = user.email;
        if (drawerStreet && !drawerStreet.value && (user.street || user.address)) drawerStreet.value = user.street || user.address;
        if (drawerCity && !drawerCity.value && user.city) drawerCity.value = user.city;
        if (drawerState && !drawerState.value && user.state) drawerState.value = user.state;
        if (drawerPincode && !drawerPincode.value && user.pincode) drawerPincode.value = user.pincode;
      }
    }
  } catch (e) {}

  const modal = document.getElementById('checkoutModal');
  if (modal && window.PanoojaDialog && typeof window.PanoojaDialog.open === 'function') {
    window.PanoojaDialog.open(modal, modalTrigger, () => closeCheckoutModal());
  }
}

function closeCheckoutModal(options = {}) {
  const modal = document.getElementById('checkoutModal');
  document.body.classList.remove('checkout-modal-open');
  if (modal && window.PanoojaDialog && typeof window.PanoojaDialog.close === 'function') {
    window.PanoojaDialog.close(modal, options);
  }
}

// Add Item to Cart with live stock & max-20 caps
function addToCart(product, triggerEl = null) {
  if (!product) return false;
  const maxQty = getCartItemMaxQty(product);
  const title = product.title || 'PANOOJA Jewellery';
  if (maxQty <= 0) {
    lastCartNotices = [`"${title}" is currently out of stock.`];
    openCartDrawer(triggerEl);
    return false;
  }

  const productId = product.sku || product.id;
  const existing = cart.find(item => (item.sku || item.id) === productId || item.id === productId);
  const qtyToAdd = Math.max(1, parseInt(product.quantity, 10) || 1);
  let notices = [];

  if (existing) {
    const existingMax = Math.max(1, Math.min(maxQty, getCartItemMaxQty(existing) || maxQty));
    if (existing.quantity >= existingMax) {
      lastCartNotices = [`Maximum available quantity (${existingMax}) is already in your bag for "${existing.title}".`];
      renderCartDrawer();
      openCartDrawer(triggerEl);
      return false;
    }
    const nextQty = Math.min(existingMax, existing.quantity + qtyToAdd);
    if (nextQty < existing.quantity + qtyToAdd) {
      notices.push(`Quantity for "${existing.title}" capped at ${existingMax} (available stock).`);
    }
    existing.quantity = nextQty;
    existing.price = Number(product.price) || existing.price;
    existing.stock = product.stock !== undefined && product.stock !== null ? product.stock : existing.stock;
    existing.slug = product.slug || existing.slug || getCartItemSlug(existing);
    existing.img = sanitizeCartImgUrl(product.img || existing.img);
  } else {
    const clampedQty = Math.min(maxQty, qtyToAdd);
    if (clampedQty < qtyToAdd) {
      notices.push(`Quantity for "${title}" capped at ${maxQty} (available stock).`);
    }
    cart.push({
      id: productId,
      sku: productId,
      slug: product.slug || getCartItemSlug(product),
      title,
      price: Number(product.price) || 0,
      img: sanitizeCartImgUrl(product.img),
      category: product.category || 'Jewellery',
      stock: product.stock !== undefined ? product.stock : null,
      quantity: clampedQty
    });
  }

  lastCartNotices = notices;
  saveCart({ preserveCartNotices: notices.length > 0 });
  openCartDrawer(triggerEl);
  return true;
}

// Render Cart Drawer Contents
function renderCartDrawer() {
  const itemsContainer = document.getElementById('drawerCartItems');
  const emptyState = document.getElementById('drawerCartEmpty');
  const footer = document.getElementById('drawerCartFooter');
  const shippingContainer = document.getElementById('shippingProgressContainer');
  const shippingText = document.getElementById('shippingProgressText');
  const shippingFill = document.getElementById('shippingProgressFill');

  if (!itemsContainer) return;

  const { subtotal, discountInfo, shippingFee, grandTotal } = calculateCartTotals();

  updateShippingProgressBar(shippingContainer, shippingText, shippingFill, subtotal, discountInfo.isFreeShip);

  const staleEmptyNotice = document.getElementById('drawerEmptyReconcileNotice');
  if (staleEmptyNotice) staleEmptyNotice.remove();

  // Handle Empty State vs Filled
  if (cart.length === 0) {
    itemsContainer.innerHTML = '';
    if (emptyState) {
      emptyState.style.display = 'flex';
      const noticeHtml = buildReconcileNoticeHtml('drawerEmpty');
      if (noticeHtml) {
        emptyState.insertAdjacentHTML('afterbegin', noticeHtml);
      }
    }
    if (footer) footer.style.display = 'none';
    return;
  }

  if (emptyState) emptyState.style.display = 'none';
  if (footer) footer.style.display = 'block';

  // Render Items (HTML-escaped to prevent DOM injection from stored cart state)
  itemsContainer.innerHTML = buildReconcileNoticeHtml('drawer');
  cart.forEach(item => {
    const safeImg = escapeCartHtml(sanitizeCartImgUrl(item.img));
    const safeTitle = escapeCartHtml(item.title || 'PANOOJA Jewellery');
    const safeId = escapeCartHtml(item.id || '');
    const safePrice = Number(item.price || 0);
    const maxQty = Math.max(1, getCartItemMaxQty(item));
    const safeQty = Math.max(1, Math.min(maxQty, parseInt(item.quantity, 10) || 1));
    const atMax = safeQty >= maxQty;
    const itemEl = document.createElement('div');
    itemEl.className = 'drawer-item';
    itemEl.innerHTML = `
      <img src="${safeImg}" alt="${safeTitle}" class="drawer-item-img" referrerPolicy="no-referrer" data-fallback-src="/shell-pearl-pendant.webp" />
      <div class="drawer-item-info">
        <h4 class="drawer-item-title">${safeTitle}</h4>
        <div class="drawer-item-price">₹${safePrice.toLocaleString('en-IN')}</div>
        <div class="drawer-item-controls">
          <div class="drawer-qty-group">
            <button type="button" class="drawer-qty-btn" data-action="minus" data-id="${safeId}" aria-label="Decrease quantity of ${safeTitle}">−</button>
            <span class="drawer-qty-val">${safeQty}</span>
            <button type="button" class="drawer-qty-btn" data-action="plus" data-id="${safeId}" aria-label="Increase quantity of ${safeTitle}"${atMax ? ' disabled="disabled"' : ''}>+</button>
          </div>
          <button type="button" class="drawer-remove-btn" data-id="${safeId}" aria-label="Remove ${safeTitle}">Remove</button>
        </div>
      </div>
    `;
    itemsContainer.appendChild(itemEl);
  });

  // Update Summary Rows
  const subtotalEl = document.getElementById('drawerSubtotal');
  const discountRow = document.getElementById('drawerDiscountRow');
  const discountNameEl = document.getElementById('discountName');
  const discountValEl = document.getElementById('drawerDiscount');
  const shippingEl = document.getElementById('drawerShipping');
  const totalEl = document.getElementById('drawerTotal');

  if (subtotalEl) subtotalEl.textContent = `₹${subtotal.toLocaleString('en-IN')}`;
  renderDiscountSummaryRow(discountRow, discountNameEl, discountValEl, discountInfo, false);
  if (shippingEl) shippingEl.textContent = shippingFee === 0 ? 'FREE' : `₹${shippingFee}`;
  if (totalEl) totalEl.textContent = `₹${grandTotal.toLocaleString('en-IN')}`;

  syncAllPromoUIs(discountInfo, subtotal);
}

// Synchronize Coupon Input, Applied Tag, Remove Button, Savings Feedback & Public Available Coupons across Drawer, /cart & Checkout
function syncAllPromoUIs(discountInfo, subtotal) {
  const promoContainers = [
    {
      isDrawer: true,
      tag: document.getElementById('promoAppliedTag'),
      label: document.getElementById('promoCodeLabel'),
      feedback: document.getElementById('promoFeedback'),
      toggleWrap: document.getElementById('promoOffersToggleWrap'),
      toggleBtn: document.getElementById('toggleCartOffersBtn'),
      availableWrap: document.getElementById('promoAvailableWrap'),
      availableList: document.getElementById('promoAvailableList'),
      hint: document.getElementById('promoHint')
    },
    {
      isDrawer: false,
      tag: document.getElementById('checkoutPromoAppliedTag'),
      label: document.getElementById('checkoutPromoCodeLabel'),
      feedback: document.getElementById('checkoutPromoFeedback'),
      availableWrap: document.getElementById('checkoutPromoAvailableWrap'),
      availableList: document.getElementById('checkoutPromoAvailableList'),
      hint: document.getElementById('checkoutPromoHint')
    },
    {
      isDrawer: false,
      tag: document.getElementById('pagePromoAppliedTag'),
      label: document.getElementById('pagePromoCodeLabel'),
      feedback: document.getElementById('pagePromoFeedback'),
      availableWrap: document.getElementById('pagePromoAvailableWrap'),
      availableList: document.getElementById('pagePromoAvailableList'),
      hint: document.getElementById('pagePromoHint')
    },
    {
      isDrawer: false,
      tag: document.getElementById('cartPagePromoAppliedTag'),
      label: document.getElementById('cartPagePromoCodeLabel'),
      feedback: document.getElementById('cartPagePromoFeedback'),
      availableWrap: document.getElementById('cartPagePromoAvailableWrap'),
      availableList: document.getElementById('cartPagePromoAvailableList'),
      hint: document.getElementById('cartPagePromoHint')
    }
  ];

  // Public display: ONLY include offers where Live Status is Live AND Show on Website (Yes/No) is Yes
  const publicList = getPublicLiveOffers();
  let hintText = 'Have a private coupon code? Enter it above.';
  if (!liveOffersLoaded) {
    hintText = 'Loading live offers...';
  } else if (publicList.length > 0) {
    hintText = 'Tap View offers or enter a code above.';
  }

  const availableChipsHtml = publicList.map(o => {
    const desc = o.bannerTitle || (o.discountType === 'percentage' ? `${o.discountValue}% off` : o.discountType === 'free_shipping' ? 'Free shipping' : `₹${o.discountValue} off`);
    const isApplied = appliedCoupon && appliedCoupon.toUpperCase().trim() === o.code && discountInfo.valid;
    return `<button type="button" class="available-coupon-chip ${isApplied ? 'is-applied' : ''}" data-coupon-code="${escapeCartHtml(o.code)}">
      <span class="chip-code">${escapeCartHtml(o.code)}</span>
      <span class="chip-desc">${escapeCartHtml(desc)}</span>
      <span class="chip-cta">${isApplied ? 'Applied' : 'Apply'}</span>
    </button>`;
  }).join('');

  // Show action error from failed attempt BEFORE active coupon summary so failing code never hides error or drops active coupon
  let feedbackType = '';
  let feedbackMsg = '';

  if (lastPromoFeedback && lastPromoFeedback.type === 'error' && lastPromoFeedback.message) {
    feedbackType = 'error';
    feedbackMsg = lastPromoFeedback.message;
  } else if (discountInfo.error) {
    feedbackType = 'error';
    feedbackMsg = discountInfo.error;
  } else if (discountInfo.valid && discountInfo.savingsText) {
    feedbackType = 'success';
    feedbackMsg = discountInfo.savingsText;
  } else if (lastPromoFeedback && lastPromoFeedback.message) {
    feedbackType = lastPromoFeedback.type;
    feedbackMsg = lastPromoFeedback.message;
  }

  promoContainers.forEach(ui => {
    if (ui.tag && ui.label) {
      if (appliedCoupon && (discountInfo.valid || discountInfo.pending)) {
        ui.tag.style.display = 'inline-flex';
        ui.label.textContent = discountInfo.code || appliedCoupon;
      } else if (appliedCoupon && discountInfo.error && subtotal > 0) {
        ui.tag.style.display = 'inline-flex';
        ui.label.textContent = discountInfo.code || appliedCoupon;
      } else {
        ui.tag.style.display = 'none';
      }
    }

    if (ui.feedback) {
      if (feedbackMsg) {
        ui.feedback.textContent = feedbackMsg;
        ui.feedback.className = `promo-feedback ${feedbackType === 'error' ? 'is-error' : 'is-success'}`;
      } else {
        ui.feedback.textContent = '';
        ui.feedback.className = 'promo-feedback';
      }
    }

    if (ui.isDrawer) {
      const hasOffers = liveOffersLoaded && publicList.length > 0;
      if (ui.toggleWrap) ui.toggleWrap.style.display = hasOffers ? 'flex' : 'none';
      if (ui.toggleBtn) {
        ui.toggleBtn.textContent = isCartOffersExpanded ? 'Hide offers' : 'View offers';
        ui.toggleBtn.setAttribute('aria-expanded', String(Boolean(isCartOffersExpanded && hasOffers)));
      }
      if (ui.availableWrap && ui.availableList) {
        if (hasOffers) {
          ui.availableList.innerHTML = availableChipsHtml;
          ui.availableWrap.style.display = isCartOffersExpanded ? 'block' : 'none';
        } else {
          ui.availableWrap.style.display = 'none';
          ui.availableList.innerHTML = '';
        }
      }
    } else if (ui.availableWrap && ui.availableList) {
      if (liveOffersLoaded && publicList.length > 0) {
        ui.availableWrap.style.display = 'block';
        ui.availableList.innerHTML = availableChipsHtml;
      } else {
        ui.availableWrap.style.display = 'none';
        ui.availableList.innerHTML = '';
      }
    }

    if (ui.hint) {
      ui.hint.textContent = ui.isDrawer && liveOffersLoaded && publicList.length > 0 ? '' : hintText;
      ui.hint.style.display = ui.hint.textContent ? 'block' : 'none';
    }
  });
}

// Update Checkout Modal Price Preview
function updateCheckoutPreview() {
  const countEl = document.getElementById('checkoutItemCount');
  const subtotalEl = document.getElementById('checkoutSubtotal');
  const discountRow = document.getElementById('checkoutDiscountRow');
  const discountEl = document.getElementById('checkoutDiscount');
  const shippingEl = document.getElementById('checkoutShipping');
  const grandTotalEl = document.getElementById('checkoutGrandTotal');

  const { count, subtotal, discountInfo, shippingFee, grandTotal } = calculateCartTotals();

  if (countEl) countEl.textContent = count;
  if (subtotalEl) subtotalEl.textContent = `₹${subtotal.toLocaleString('en-IN')}`;
  renderDiscountSummaryRow(discountRow, null, discountEl, discountInfo, true);
  if (shippingEl) shippingEl.textContent = shippingFee === 0 ? 'FREE' : `₹${shippingFee}`;
  if (grandTotalEl) grandTotalEl.textContent = `₹${grandTotal.toLocaleString('en-IN')}`;

  syncAllPromoUIs(discountInfo, subtotal);
}

// Update Standalone checkout.html Summary, Empty State, and Line Items
function renderPageCheckout() {
  const pageTotalEl = document.getElementById('pageCheckoutTotal');
  const pageSubtotalEl = document.getElementById('pageCheckoutSubtotal');
  const pageDiscountRow = document.getElementById('pageCheckoutDiscountRow');
  const pageDiscountEl = document.getElementById('pageCheckoutDiscount');
  const pageShippingEl = document.getElementById('pageCheckoutShipping');
  const pageContainerEl = document.getElementById('pageCheckoutContainer');
  const pageFormEl = document.getElementById('pageCheckoutForm');
  const pageEmptyEl = document.getElementById('pageCheckoutEmptyState');
  const pageItemsListEl = document.getElementById('pageCheckoutItemsList');

  if (!pageTotalEl && !pageSubtotalEl && !pageFormEl && !pageEmptyEl) return;

  const isEmpty = !Array.isArray(cart) || cart.length === 0;

  if (pageEmptyEl) {
    if (isEmpty) {
      pageEmptyEl.hidden = false;
      pageEmptyEl.style.display = '';
      if (typeof window.getComputedStyle === 'function' && window.getComputedStyle(pageEmptyEl).display === 'none') {
        pageEmptyEl.style.display = 'block';
      }
      const existingEmptyNotice = document.getElementById('pageCheckoutEmptyReconcileNotice');
      if (existingEmptyNotice) existingEmptyNotice.remove();
      const noticeHtml = buildReconcileNoticeHtml('pageCheckoutEmpty');
      if (noticeHtml) {
        pageEmptyEl.insertAdjacentHTML('afterbegin', noticeHtml);
      }
    } else {
      pageEmptyEl.hidden = true;
      pageEmptyEl.style.display = 'none';
    }
  }

  if (pageContainerEl && pageEmptyEl && !pageContainerEl.contains(pageEmptyEl)) {
    pageContainerEl.style.display = isEmpty ? 'none' : '';
  } else if (pageFormEl && pageEmptyEl) {
    pageFormEl.style.display = isEmpty ? 'none' : '';
  }

  if (pageItemsListEl) {
    if (isEmpty) {
      pageItemsListEl.innerHTML = '';
    } else {
      const itemsHtml = cart.map(item => {
        const safeTitle = escapeCartHtml(item.title || 'PANOOJA Jewellery');
        const safeImg = escapeCartHtml(sanitizeCartImgUrl(item.img));
        const safeSlug = encodeURIComponent(getCartItemSlug(item));
        const unitPrice = Number(item.price || 0);
        const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
        const lineTotal = unitPrice * qty;
        return `
          <div class="checkout-line-item">
            <a href="/product/${escapeCartHtml(safeSlug)}" class="checkout-line-item-thumb">
              <img src="${safeImg}" alt="${safeTitle}" class="checkout-line-item-img" referrerPolicy="no-referrer" data-fallback-src="/shell-pearl-pendant.webp" />
            </a>
            <div class="checkout-line-item-info">
              <a href="/product/${escapeCartHtml(safeSlug)}" class="checkout-line-item-title">${safeTitle}</a>
              <div class="checkout-line-item-meta">Qty ${qty} × ₹${unitPrice.toLocaleString('en-IN')}</div>
            </div>
            <div class="checkout-line-item-total">₹${lineTotal.toLocaleString('en-IN')}</div>
          </div>
        `;
      }).join('');
      pageItemsListEl.innerHTML = buildReconcileNoticeHtml('pageCheckout') + itemsHtml;
    }
  }

  const { subtotal, discountInfo, shippingFee, grandTotal } = calculateCartTotals();

  if (pageSubtotalEl) pageSubtotalEl.textContent = `₹${subtotal.toLocaleString('en-IN')}`;
  renderDiscountSummaryRow(pageDiscountRow, null, pageDiscountEl, discountInfo, true);
  if (pageShippingEl) pageShippingEl.textContent = shippingFee === 0 ? 'FREE' : `₹${shippingFee}`;
  if (pageTotalEl) pageTotalEl.textContent = `₹${grandTotal.toLocaleString('en-IN')}`;

  syncAllPromoUIs(discountInfo, subtotal);
}

// Render /cart (cart.html) with shipping bar, stock caps, /product/:slug links & coupons
function renderLegacyCart() {
  const legacyCartContainer = document.getElementById('cartContainer');
  if (!legacyCartContainer) return;

  const legacyEmptyMsg = document.getElementById('emptyCartMsg');
  const legacyCartSummary = document.getElementById('cartSummary');
  const legacySubtotalEl = document.getElementById('cartPageSubtotal');
  const legacyDiscountRow = document.getElementById('cartPageDiscountRow');
  const legacyDiscountEl = document.getElementById('cartPageDiscount');
  const legacyShippingEl = document.getElementById('cartPageShipping');
  const legacyTotalAmount = document.getElementById('cartTotalAmount');
  const legacyShippingBar = document.getElementById('cartPageShippingBar');
  const legacyShippingText = document.getElementById('cartPageShippingText');
  const legacyShippingFill = document.getElementById('cartPageShippingFill');

  const { subtotal, discountInfo, shippingFee, grandTotal } = calculateCartTotals();

  updateShippingProgressBar(legacyShippingBar, legacyShippingText, legacyShippingFill, subtotal, discountInfo.isFreeShip);

  const staleEmptyNotice = document.getElementById('cartPageEmptyReconcileNotice');
  if (staleEmptyNotice) staleEmptyNotice.remove();

  legacyCartContainer.innerHTML = '';
  if (cart.length === 0) {
    legacyCartContainer.classList.add('is-empty');
    legacyCartContainer.style.display = 'none';
    if (legacyEmptyMsg) {
      legacyEmptyMsg.style.display = 'block';
      const noticeHtml = buildReconcileNoticeHtml('cartPageEmpty');
      if (noticeHtml) {
        legacyEmptyMsg.insertAdjacentHTML('afterbegin', noticeHtml);
      }
    }
    if (legacyCartSummary) legacyCartSummary.style.display = 'none';
    syncAllPromoUIs(discountInfo, subtotal);
    return;
  }

  legacyCartContainer.classList.remove('is-empty');
  legacyCartContainer.style.display = '';
  if (legacyEmptyMsg) legacyEmptyMsg.style.display = 'none';
  if (legacyCartSummary) legacyCartSummary.style.display = 'block';

  const noticeHtml = buildReconcileNoticeHtml('cartPage');
  if (noticeHtml) {
    legacyCartContainer.insertAdjacentHTML('beforeend', noticeHtml);
  }

  cart.forEach(item => {
    const safePrice = Number(item.price || 0);
    const maxQty = Math.max(1, getCartItemMaxQty(item));
    const safeQty = Math.max(1, Math.min(maxQty, parseInt(item.quantity, 10) || 1));
    const atMax = safeQty >= maxQty;
    const safeImg = escapeCartHtml(sanitizeCartImgUrl(item.img));
    const safeTitle = escapeCartHtml(item.title || 'PANOOJA Jewellery');
    const safeId = escapeCartHtml(item.id || '');
    const safeSlug = encodeURIComponent(getCartItemSlug(item));

    const itemEl = document.createElement('div');
    itemEl.className = 'cart-item';
    itemEl.innerHTML = `
      <a href="/product/${escapeCartHtml(safeSlug)}" class="cart-item-thumb-link">
        <img src="${safeImg}" alt="${safeTitle}" class="cart-item-img" referrerPolicy="no-referrer" data-fallback-src="/shell-pearl-pendant.webp" />
      </a>
      <div class="cart-item-info">
        <a href="/product/${escapeCartHtml(safeSlug)}" class="cart-item-title-link">
          <h4 class="cart-item-title">${safeTitle}</h4>
        </a>
        <p class="cart-item-price">₹${safePrice.toLocaleString('en-IN')}</p>
      </div>
      <div class="cart-item-qty">
        <button type="button" class="qty-btn" data-action="minus" data-id="${safeId}" aria-label="Decrease quantity of ${safeTitle}">−</button>
        <span class="cart-item-qty-val">${safeQty}</span>
        <button type="button" class="qty-btn" data-action="plus" data-id="${safeId}" aria-label="Increase quantity of ${safeTitle}"${atMax ? ' disabled="disabled"' : ''}>+</button>
      </div>
      <button type="button" class="remove-btn" data-id="${safeId}" aria-label="Remove ${safeTitle}">Remove</button>
    `;
    legacyCartContainer.appendChild(itemEl);
  });

  if (legacySubtotalEl) legacySubtotalEl.textContent = `₹${subtotal.toLocaleString('en-IN')}`;
  renderDiscountSummaryRow(legacyDiscountRow, null, legacyDiscountEl, discountInfo, true);
  if (legacyShippingEl) legacyShippingEl.textContent = shippingFee === 0 ? 'FREE' : `₹${shippingFee}`;
  if (legacyTotalAmount) legacyTotalAmount.textContent = `₹${grandTotal.toLocaleString('en-IN')}`;

  syncAllPromoUIs(discountInfo, subtotal);
}

// Apply Promo Code against Live Google Sheet Offers
async function applyPromoCode(code, fromUserInput = false) {
  const cleanCode = (code || '').toUpperCase().trim();
  if (!cleanCode) {
    if (fromUserInput) {
      lastPromoFeedback = { type: 'error', message: 'Please enter a coupon code.' };
      const subtotal = cart.reduce((s, i) => s + i.price * i.quantity, 0);
      syncAllPromoUIs(calculateDiscount(subtotal), subtotal);
    }
    return { ok: false };
  }

  if (!liveOffersLoaded || liveOffersFetchFailed || liveOffersMap.size === 0) {
    await fetchLiveOffers(true);
  }

  const offer = liveOffersMap.get(cleanCode);
  const subtotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

  if (!offer) {
    lastPromoFeedback = { type: 'error', message: 'This coupon code is invalid or expired.' };
    // Never silently drop an existing valid coupon when a newly entered code fails
    saveCart({ preservePromoFeedback: true, preserveCartNotices: true });
    return { ok: false, error: lastPromoFeedback.message };
  }

  if (subtotal > 0 && offer.minOrderValue > 0 && subtotal < offer.minOrderValue) {
    const shortfall = offer.minOrderValue - subtotal;
    const msg = `Add ₹${shortfall.toLocaleString('en-IN')} more to use ${offer.code}`;
    lastPromoFeedback = { type: 'error', message: msg };
    // Save code only when triggered programmatically with no active coupon; never drop an active coupon on failed input
    if (!fromUserInput && !appliedCoupon) {
      appliedCoupon = offer.code;
    }
    saveCart({ preservePromoFeedback: true, preserveCartNotices: true });
    return { ok: false, error: msg };
  }

  // Check category eligibility if cart has items
  if (subtotal > 0 && normalizeOfferCategoryGroup(offer.appliesTo) !== 'all') {
    const matchingTotal = cart.reduce((sum, item) => {
      return doesCartItemMatchOfferCategory(item.category, offer.appliesTo)
        ? sum + ((Number(item.price) || 0) * (Number(item.quantity) || 1))
        : sum;
    }, 0);

    if (matchingTotal <= 0) {
      const msg = `${offer.code} applies only to ${offer.appliesTo}. Add a matching item to use it.`;
      lastPromoFeedback = { type: 'error', message: msg };
      // Never remove existing applied coupon on category mismatch
      saveCart({ preservePromoFeedback: true, preserveCartNotices: true });
      return { ok: false, error: msg };
    }
  }

  appliedCoupon = offer.code;
  const info = calculateDiscount(subtotal);
  lastPromoFeedback = {
    type: 'success',
    message: info.savingsText || `Coupon ${offer.code} applied!`
  };

  saveCart({ preservePromoFeedback: true, preserveCartNotices: true });
  ['promoInput', 'checkoutPromoInput', 'pagePromoInput', 'cartPagePromoInput'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  return { ok: true, offer };
}

function removePromoCode() {
  appliedCoupon = null;
  lastPromoFeedback = { type: '', message: '' };
  saveCart();
}

function normalizeIndianPhone(rawPhone) {
  let digits = String(rawPhone || '').replace(/[^0-9]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  return digits;
}

// Shared Checkout Form Reader & Validator (drawer modal + standalone checkout.html)
function readAndValidateCheckoutFields(isPageCheckout = false) {
  setCheckoutInlineMessage('', isPageCheckout);

  const prefix = isPageCheckout ? 'pageCheckout' : 'checkout';
  const nameInput = document.getElementById(`${prefix}Name`);
  const phoneInput = document.getElementById(`${prefix}Phone`);
  const emailInput = document.getElementById(`${prefix}Email`);
  const streetInput = document.getElementById(`${prefix}Street`) || document.getElementById(`${prefix}Address`);
  const landmarkInput = document.getElementById(`${prefix}Landmark`);
  const cityInput = document.getElementById(`${prefix}City`);
  const stateInput = document.getElementById(`${prefix}State`);
  const pincodeInput = document.getElementById(`${prefix}Pincode`);

  if (cart.length === 0) {
    setCheckoutInlineMessage('Your shopping bag is empty. Please add items before checking out.', isPageCheckout, 'error');
    return null;
  }

  const name = nameInput ? nameInput.value.trim() : '';
  const phone = phoneInput ? phoneInput.value.trim() : '';
  const rawEmail = emailInput ? emailInput.value.trim() : '';
  const street = streetInput ? streetInput.value.trim() : '';
  const landmark = landmarkInput ? landmarkInput.value.trim() : '';
  const city = cityInput ? cityInput.value.trim() : '';
  const state = stateInput ? stateInput.value.trim() : '';
  const pincode = pincodeInput ? pincodeInput.value.trim() : '';

  if (!name) {
    setCheckoutInlineMessage('Please enter your full name.', isPageCheckout, 'error');
    if (nameInput) nameInput.focus();
    return null;
  }

  const cleanPhone = normalizeIndianPhone(phone);
  if (!cleanPhone || !/^[6-9]\d{9}$/.test(cleanPhone)) {
    setCheckoutInlineMessage('Please enter a valid 10-digit Indian mobile / WhatsApp number (starting with 6, 7, 8, or 9).', isPageCheckout, 'error');
    if (phoneInput) phoneInput.focus();
    return null;
  }

  if (rawEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
    setCheckoutInlineMessage('Please enter a valid email address or leave it blank.', isPageCheckout, 'error');
    if (emailInput) emailInput.focus();
    return null;
  }

  if (!street) {
    setCheckoutInlineMessage('Please enter your House/Flat & Street.', isPageCheckout, 'error');
    if (streetInput) streetInput.focus();
    return null;
  }

  if (cityInput && !city) {
    setCheckoutInlineMessage('Please enter your City.', isPageCheckout, 'error');
    cityInput.focus();
    return null;
  }

  if (stateInput && !state) {
    setCheckoutInlineMessage('Please select your State.', isPageCheckout, 'error');
    stateInput.focus();
    return null;
  }

  const cleanPincode = pincode.replace(/[^0-9]/g, '');
  if (!cleanPincode || !/^[1-9]\d{5}$/.test(cleanPincode)) {
    setCheckoutInlineMessage('Please enter a valid 6-digit Indian delivery PIN code.', isPageCheckout, 'error');
    if (pincodeInput) pincodeInput.focus();
    return null;
  }

  const panoojaUser = (typeof window.panoojaAuth !== 'undefined') ? window.panoojaAuth.getUser() : null;
  const email = rawEmail || (panoojaUser && panoojaUser.email) || '';
  const fullAddress = [street, landmark ? `Near ${landmark}` : '', city, state].filter(Boolean).join(', ') + ` - ${cleanPincode}`;

  return {
    name,
    cleanPhone,
    email,
    street,
    landmark,
    city,
    state,
    cleanPincode,
    fullAddress
  };
}

function closeStatusModal(modal) {
  if (!modal) return;
  if (window.PanoojaDialog && typeof window.PanoojaDialog.close === 'function') {
    window.PanoojaDialog.close(modal);
  }
  modal.remove();
}

// Confirmation screen shown after tapping Order via WhatsApp (keeps bag intact until user taps "I've sent my order")
function showWhatsappConfirmationScreen({ inquiryRef, total, waUrl, popupBlocked = false, triggerEl = null }) {
  const existing = document.getElementById('whatsappOrderConfirmModal');
  if (existing) closeStatusModal(existing);

  const businessHours = getPanoojaBusinessHours();
  const modal = document.createElement('div');
  modal.id = 'whatsappOrderConfirmModal';
  modal.className = 'status-modal-backdrop';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'waConfirmTitle');

  const blockedNotice = popupBlocked
    ? `<div id="waPopupBlockedNotice" class="status-modal-notice" role="alert">
        Your browser blocked the automatic WhatsApp pop-up. Tap <strong>Open WhatsApp to send your order</strong> below to continue.
      </div>`
    : '';

  modal.innerHTML = `
    <div class="status-modal-card">
      <div class="status-modal-icon is-whatsapp" aria-hidden="true">✓</div>
      <h3 id="waConfirmTitle" class="status-modal-title">Send Your Order on WhatsApp</h3>
      <p class="status-modal-desc">
        We keep your bag saved here until you confirm below. Once sent on WhatsApp, we&rsquo;ll confirm stock and share UPI payment details within <strong>${escapeCartHtml(businessHours)}</strong>.
      </p>
      ${blockedNotice}
      <div class="status-modal-summary">
        <div><strong>Reference:</strong> #${escapeCartHtml(inquiryRef)}</div>
        <div><strong>Estimated Total:</strong> ₹${Number(total || 0).toLocaleString('en-IN')} <span class="status-modal-tax-note">(Inclusive of all taxes)</span></div>
      </div>
      <div class="status-modal-actions">
        <a href="${escapeCartHtml(waUrl)}" target="_blank" rel="noopener noreferrer" id="waConfirmOpenLink" class="button button-whatsapp status-modal-btn">
          Open WhatsApp to send your order
        </a>
        <button type="button" class="button button-primary status-modal-btn" id="waConfirmSentBtn">
          I&rsquo;ve sent my order
        </button>
        <button type="button" class="button button-secondary status-modal-btn" id="waConfirmCloseBtn">
          Keep Bag &amp; Go Back
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  if (window.PanoojaDialog && typeof window.PanoojaDialog.open === 'function') {
    window.PanoojaDialog.open(modal, triggerEl, () => closeStatusModal(modal));
  }

  const sentBtn = document.getElementById('waConfirmSentBtn');
  if (sentBtn) {
    sentBtn.addEventListener('click', () => {
      cart = [];
      appliedCoupon = null;
      saveCart();
      closeStatusModal(modal);
    });
  }
  const closeBtn = document.getElementById('waConfirmCloseBtn');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => closeStatusModal(modal));
  }
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeStatusModal(modal);
  });
}

// Synchronous local bag/stock/active verification prior to user-gesture WhatsApp popup
function validateCartItemsSyncForCheckout() {
  if (!Array.isArray(cart) || cart.length === 0) {
    return 'Your shopping bag is empty. Please add items before checking out.';
  }
  if (cart.length > 50) {
    return 'Too many distinct items in your shopping bag. Please order up to 50 items at a time.';
  }
  for (const item of cart) {
    const qty = Number(item && item.quantity);
    if (!Number.isFinite(qty) || qty < 1) {
      return `Invalid quantity for "${(item && item.title) || 'bag item'}". Please review your shopping bag.`;
    }
    const catalogItem = getCatalogProductForCartItem(item);
    const label = (catalogItem && catalogItem.name) || (item && item.title) || (item && (item.sku || item.id)) || 'This item';
    if (catalogItem) {
      if (catalogItem.isActive === false) {
        return `"${label}" is no longer available. Please remove it from your bag to continue.`;
      }
      if (catalogItem.isOutOfStock || (catalogItem.currentStockNum !== null && catalogItem.currentStockNum <= 0)) {
        return `"${label}" is currently out of stock. Please remove it from your bag to continue.`;
      }
      if (Number(catalogItem.finalPrice) < 1) {
        return `"${label}" is currently unavailable.`;
      }
    }
    const maxQty = getCartItemMaxQty(item);
    if (maxQty <= 0) {
      return `"${label}" is currently out of stock. Please remove it from your bag to continue.`;
    }
    if (Math.floor(qty) > maxQty) {
      return `Only ${maxQty} left in stock for "${label}". Please adjust the quantity in your bag.`;
    }
  }
  return '';
}

// Generate formatted WhatsApp Order Text, validate locally & open tab synchronously inside click gesture, then verify server-side
async function orderViaWhatsApp(isPageCheckout = false) {
  const waBtn = isPageCheckout
    ? document.getElementById('pageCheckoutWhatsappBtn')
    : document.getElementById('checkoutWhatsappBtn');
  if (waBtn && waBtn.disabled) return;

  const details = readAndValidateCheckoutFields(isPageCheckout);
  if (!details) return;

  const localStockError = validateCartItemsSyncForCheckout();
  if (localStockError) {
    setCheckoutInlineMessage(localStockError, isPageCheckout, 'error');
    return;
  }

  const { name, cleanPhone, email, street, landmark, city, state, cleanPincode, fullAddress } = details;
  const { subtotal, discountInfo, shippingFee, grandTotal } = calculateCartTotals();
  const inquiryRef = 'INQ-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(100 + Math.random() * 900);

  let itemsListText = '';
  cart.forEach((item, index) => {
    itemsListText += `${index + 1}. *${item.title}* (SKU: ${item.sku || item.id || 'N/A'}) x ${item.quantity} - ₹${(item.price * item.quantity).toLocaleString('en-IN')}\n`;
  });

  const emailLine = email ? `• Email: ${email}\n` : '';
  const landmarkLine = landmark ? `• Landmark: ${landmark}\n` : '';
  let discountLine = '';
  if (discountInfo.valid && discountInfo.amount > 0) {
    discountLine = `• Discount (${discountInfo.code}): -₹${discountInfo.amount.toLocaleString('en-IN')}\n`;
  } else if (discountInfo.valid && discountInfo.isFreeShip) {
    discountLine = `• Coupon Applied (${discountInfo.code}): Free Shipping\n`;
  }

  const message = `✨ *PANOOJA ORDER INQUIRY* ✨
Reference: #${inquiryRef}

👤 *Customer Details:*
• Name: ${name}
• WhatsApp Phone: +91 ${cleanPhone}
${emailLine}• House/Flat & Street: ${street}
${landmarkLine}• City: ${city}
• State: ${state}
• PIN Code: ${cleanPincode}

🛍️ *Items in Bag:*
${itemsListText}
💰 *Estimated Payable (Inclusive of all taxes):*
• Subtotal: ₹${subtotal.toLocaleString('en-IN')}
${discountLine}• Pan-India Delivery (2–5 business days): ${shippingFee === 0 ? 'FREE' : '₹' + shippingFee}
• *Total Amount: ₹${grandTotal.toLocaleString('en-IN')}*

Please confirm stock and share UPI payment details!`;

  const waUrl = `https://wa.me/${PANOOJA_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
  const originalBtnHtml = waBtn ? waBtn.innerHTML : '';

  // Open blank tab synchronously inside the user click gesture (before await fetch) so Safari/iOS does not block the popup
  let waWin = null;
  let popupBlocked = false;
  try {
    waWin = window.open('', '_blank');
    if (!waWin || waWin.closed || typeof waWin.closed === 'undefined') {
      popupBlocked = true;
      waWin = null;
    }
  } catch (e) {
    popupBlocked = true;
    waWin = null;
  }

  if (waBtn) {
    waBtn.disabled = true;
    waBtn.textContent = 'Checking stock & confirming...';
  }

  // Verify stock/price/coupon server-side, then navigate the pre-opened window or close it on 400 rejection
  try {
    const orderRes = await fetch('/api/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_channel: 'whatsapp',
        receipt: inquiryRef,
        items: cart.map(item => ({ sku: item.sku || item.id, quantity: item.quantity })),
        promo_code: discountInfo.valid ? discountInfo.code : '',
        customer_name: name,
        customer_phone: cleanPhone,
        customer_email: email,
        delivery_address: fullAddress
      })
    });

    if (orderRes.status === 400) {
      const errData = await orderRes.json().catch(() => ({}));
      try {
        if (waWin && !waWin.closed) waWin.close();
      } catch (closeErr) {}
      setCheckoutInlineMessage(
        errData.error || 'Please review your shopping bag items and try again.',
        isPageCheckout,
        'error'
      );
      if (waBtn) {
        waBtn.disabled = false;
        waBtn.innerHTML = originalBtnHtml;
      }
      return;
    }
  } catch (e) {
    // Graceful fallback to direct WhatsApp inquiry on network/5xx error
    console.debug('Inquiry pre-check fallback note:', e);
  }

  if (waBtn) {
    waBtn.disabled = false;
    waBtn.innerHTML = originalBtnHtml;
  }

  // Navigate pre-opened tab safely without alert(); fall back cleanly if blocked or closed
  if (waWin && !waWin.closed) {
    try { waWin.opener = null; } catch (err) {}
    try {
      waWin.location.href = waUrl;
    } catch (navErr) {
      popupBlocked = true;
    }
  } else {
    popupBlocked = true;
  }

  const returnTrigger = isPageCheckout ? waBtn : document.getElementById('navCart');
  if (!isPageCheckout) closeCheckoutModal({ restoreFocus: false });
  showWhatsappConfirmationScreen({
    inquiryRef,
    total: grandTotal,
    waUrl,
    popupBlocked,
    triggerEl: returnTrigger
  });
}

// =============================================================
// RAZORPAY STANDARD WEB CHECKOUT INTEGRATION
// =============================================================
async function payWithRazorpay(isPageCheckout = false) {
  if (!isOnlinePaymentsEnabled()) {
    setCheckoutInlineMessage('Online card/UPI checkout is currently unavailable. Please complete your order via WhatsApp.', isPageCheckout, 'error');
    return;
  }

  const btnEl = isPageCheckout ? document.getElementById('pageCheckoutOnlineBtn') : document.getElementById('checkoutOnlineBtn');
  const details = readAndValidateCheckoutFields(isPageCheckout);
  if (!details) return;

  const { name, cleanPhone, email, fullAddress, cleanPincode } = details;
  const { discountInfo, grandTotal } = calculateCartTotals();

  // Minimum amount validation: 100 paise (₹1)
  if (grandTotal < 1) {
    setCheckoutInlineMessage('Invalid order amount. Minimum checkout amount is ₹1.', isPageCheckout, 'error');
    return;
  }

  const originalBtnText = btnEl ? btnEl.innerHTML : 'Pay Online';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.textContent = 'Initiating Secure Checkout...';
  }

  // Ensure Razorpay SDK is loaded
  if (typeof window.Razorpay === 'undefined') {
    try {
      await loadRazorpayScript();
    } catch (err) {
      setCheckoutInlineMessage('Unable to load Razorpay checkout SDK. Please check your internet connection.', isPageCheckout, 'error');
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = originalBtnText;
      }
      return;
    }
  }

  const clientEmail = email;

  try {
    // Step 1: Call Backend to Create Order (Server-Side Price Calculation)
    const orderRes = await fetch('/api/create-order', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        items: cart.map(item => ({
          sku: item.sku || item.id,
          quantity: item.quantity
        })),
        promo_code: discountInfo.valid ? discountInfo.code : '',
        currency: 'INR',
        receipt: `rcpt_${Date.now()}`,
        customer_name: name,
        customer_phone: cleanPhone,
        customer_email: clientEmail,
        delivery_address: fullAddress
      })
    });

    const orderData = await orderRes.json().catch(() => ({}));

    if (!orderRes.ok || !orderData.ok) {
      throw new Error(orderData.error || 'Failed to initialize payment order on server.');
    }

    // Step 2: Open Razorpay Standard Checkout Modal
    const options = {
      key: orderData.key_id,
      amount: orderData.amount,
      currency: orderData.currency || 'INR',
      name: 'PANOOJA',
      description: 'Waterproof & Anti-Tarnish Jewellery',
      image: 'https://www.panooja.com/logo.png',
      order_id: orderData.order_id,
      prefill: {
        name: name,
        contact: cleanPhone,
        email: clientEmail || ''
      },
      notes: {
        address: fullAddress.slice(0, 256)
      },
      theme: {
        color: '#1B69E8'
      },
      modal: {
        ondismiss: function() {
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerHTML = originalBtnText;
          }
          console.log('Razorpay payment modal closed by customer.');
        }
      },
      handler: async function(paymentResponse) {
        // Step 3: Verify Payment Signature via Backend
        if (btnEl) {
          btnEl.disabled = true;
          btnEl.textContent = 'Verifying Payment Signature...';
        }

        try {
          const verifyRes = await fetch('/api/verify-payment', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              razorpay_order_id: paymentResponse.razorpay_order_id,
              razorpay_payment_id: paymentResponse.razorpay_payment_id,
              razorpay_signature: paymentResponse.razorpay_signature
            })
          });

          const verifyData = await verifyRes.json().catch(() => ({}));

          if (verifyRes.ok && verifyData.ok) {
            // Payment verified successfully!
            cart = [];
            appliedCoupon = null;
            saveCart();
            if (!isPageCheckout) closeCheckoutModal({ restoreFocus: false });

            showPaymentSuccessDialog({
              orderId: paymentResponse.razorpay_order_id,
              paymentId: paymentResponse.razorpay_payment_id,
              amount: grandTotal,
              name: name,
              phone: cleanPhone,
              address: fullAddress,
              pincode: cleanPincode,
              triggerEl: isPageCheckout ? btnEl : document.getElementById('navCart')
            });

            if (isPageCheckout) {
              setCheckoutInlineMessage(`✓ Payment Verified! Order ID: ${paymentResponse.razorpay_order_id}`, true, 'success');
            }
          } else {
            setCheckoutInlineMessage('Payment Signature Verification Failed: ' + (verifyData.error || 'Please contact PANOOJA support.'), isPageCheckout, 'error');
            if (btnEl) {
              btnEl.disabled = false;
              btnEl.innerHTML = originalBtnText;
            }
          }
        } catch (verifyErr) {
          console.error('Payment verification error:', verifyErr);
          setCheckoutInlineMessage('Network error while verifying payment: ' + verifyErr.message, isPageCheckout, 'error');
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.innerHTML = originalBtnText;
          }
        }
      }
    };

    const rzp = new window.Razorpay(options);

    // Handle Payment Failed Event
    rzp.on('payment.failed', function(failureResponse) {
      console.error('Razorpay Payment Failed:', failureResponse.error);
      const errDesc = failureResponse.error ? failureResponse.error.description : 'Transaction cancelled or declined.';
      setCheckoutInlineMessage(`Payment Incomplete: ${errDesc}`, isPageCheckout, 'error');
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.innerHTML = originalBtnText;
      }
    });

    rzp.open();
  } catch (err) {
    console.error('Razorpay Checkout Init Error:', err);
    setCheckoutInlineMessage('Unable to start payment checkout: ' + err.message, isPageCheckout, 'error');
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = originalBtnText;
    }
  }
}

// Helper to dynamically load checkout.js if not already present
function loadRazorpayScript() {
  return new Promise((resolve, reject) => {
    if (typeof window.Razorpay !== 'undefined') {
      return resolve();
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.addEventListener('load', () => resolve());
    script.addEventListener('error', () => reject(new Error('Failed to load Razorpay SDK')));
    document.head.appendChild(script);
  });
}

// Payment Success Confirmation Modal
function showPaymentSuccessDialog(details) {
  const existing = document.getElementById('paymentSuccessModal');
  if (existing) closeStatusModal(existing);

  const modal = document.createElement('div');
  modal.id = 'paymentSuccessModal';
  modal.className = 'status-modal-backdrop';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-labelledby', 'paymentSuccessTitle');

  modal.innerHTML = `
    <div class="status-modal-card">
      <div class="status-modal-icon is-success" aria-hidden="true">✓</div>
      <h3 id="paymentSuccessTitle" class="status-modal-title">Payment Successful!</h3>
      <p class="status-modal-desc">Thank you for shopping with PANOOJA. Your order has been placed and will be dispatched within 24 hours.</p>
      
      <div class="status-modal-summary">
        <div><strong>Order ID:</strong> ${escapeCartHtml(details.orderId)}</div>
        <div><strong>Payment ID:</strong> ${escapeCartHtml(details.paymentId)}</div>
        <div><strong>Amount Paid:</strong> ₹${Number(details.amount || 0).toLocaleString('en-IN')}</div>
        <div><strong>Customer:</strong> ${escapeCartHtml(details.name)} (${escapeCartHtml(details.phone)})</div>
        ${details.address ? `<div><strong>Delivery Address:</strong> ${escapeCartHtml(details.address)}</div>` : ''}
      </div>

      <div class="status-modal-actions">
        <button type="button" class="button button-primary status-modal-btn" id="successModalCloseBtn">
          Continue Exploring
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  if (window.PanoojaDialog && typeof window.PanoojaDialog.open === 'function') {
    window.PanoojaDialog.open(modal, details.triggerEl || null, () => closeStatusModal(modal));
  }

  const closeBtn = document.getElementById('successModalCloseBtn');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      closeStatusModal(modal);
      window.location.href = '/#shop';
    });
  }
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeStatusModal(modal);
  });
}

// DOM Setup
document.addEventListener('DOMContentLoaded', () => {
  syncPaymentModeUI();
  updateCartBadge();
  renderCartDrawer();
  fetchLiveOffers();

  // Header Nav Cart & Mobile Bag Click -> Open Slide-out Drawer on pages that have it, else go to /cart
  const handleBagOpen = (e) => {
    if (document.getElementById('cartDrawer')) {
      e.preventDefault();
      if (typeof window.closeMobileMenu === 'function') {
        window.closeMobileMenu(false);
      } else {
        document.body.classList.remove('menu-open');
      }
      const trigger = e.currentTarget && e.currentTarget.id === 'mobileMenuBagBtn'
        ? document.getElementById('navCart')
        : e.currentTarget;
      openCartDrawer(trigger);
    } else {
      window.location.href = '/cart';
    }
  };
  const navCartBtn = document.getElementById('navCart');
  if (navCartBtn) {
    navCartBtn.addEventListener('click', handleBagOpen);
  }
  const mobileBagBtn = document.getElementById('mobileMenuBagBtn');
  if (mobileBagBtn) {
    mobileBagBtn.addEventListener('click', handleBagOpen);
  }

  // Cart drawer collapsed "View offers" toggle
  const toggleCartOffersBtn = document.getElementById('toggleCartOffersBtn');
  if (toggleCartOffersBtn) {
    toggleCartOffersBtn.addEventListener('click', () => {
      isCartOffersExpanded = !isCartOffersExpanded;
      renderCartDrawer();
    });
  }

  // Drawer Close Button & Backdrop
  const closeCartBtn = document.getElementById('closeCartDrawer');
  if (closeCartBtn) {
    closeCartBtn.addEventListener('click', () => closeCartDrawer());
  }
  const cartBackdrop = document.getElementById('cartDrawerBackdrop');
  if (cartBackdrop) {
    cartBackdrop.addEventListener('click', () => closeCartDrawer());
  }

  // Continue shopping button inside empty drawer
  const continueShoppingBtn = document.getElementById('continueShoppingBtn');
  if (continueShoppingBtn) {
    continueShoppingBtn.addEventListener('click', () => {
      closeCartDrawer();
    });
  }

  // Drawer Quantity Changes and Remove Listeners (delegated)
  const drawerItems = document.getElementById('drawerCartItems');
  if (drawerItems) {
    drawerItems.addEventListener('click', (e) => {
      const qtyBtn = e.target.closest('.drawer-qty-btn');
      if (qtyBtn && !qtyBtn.disabled) {
        const id = qtyBtn.getAttribute('data-id');
        const action = qtyBtn.getAttribute('data-action');
        const item = cart.find(i => i.id === id);
        if (item) {
          const maxQty = Math.max(1, getCartItemMaxQty(item));
          if (action === 'plus') {
            if (item.quantity < maxQty) {
              item.quantity++;
              saveCart();
            } else {
              lastCartNotices = [`Maximum available quantity (${maxQty}) reached for "${item.title}".`];
              renderCartDrawer();
            }
          } else if (action === 'minus') {
            item.quantity--;
            if (item.quantity <= 0) {
              cart = cart.filter(i => i.id !== id);
            }
            saveCart();
          }
        }
        return;
      }

      const removeBtn = e.target.closest('.drawer-remove-btn');
      if (removeBtn) {
        const id = removeBtn.getAttribute('data-id');
        cart = cart.filter(i => i.id !== id);
        saveCart();
      }
    });
  }

  // Promo Code Box Listeners (Cart Drawer, Checkout Modal, checkout.html, and cart.html)
  const bindPromoControl = (inputId, applyId, removeId) => {
    const input = document.getElementById(inputId);
    const applyBtn = document.getElementById(applyId);
    const removeBtn = document.getElementById(removeId);

    if (applyBtn && input) {
      applyBtn.addEventListener('click', () => applyPromoCode(input.value, true));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          applyPromoCode(input.value, true);
        }
      });
    }
    if (removeBtn) {
      removeBtn.addEventListener('click', removePromoCode);
    }
  };

  bindPromoControl('promoInput', 'applyPromoBtn', 'removePromoBtn');
  bindPromoControl('checkoutPromoInput', 'checkoutApplyPromoBtn', 'checkoutRemovePromoBtn');
  bindPromoControl('pagePromoInput', 'pageApplyPromoBtn', 'pageRemovePromoBtn');
  bindPromoControl('cartPagePromoInput', 'cartPageApplyPromoBtn', 'cartPageRemovePromoBtn');

  // Delegated click handler for clickable "Available Coupons" chips
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('.available-coupon-chip');
    if (chip) {
      const code = chip.getAttribute('data-coupon-code');
      if (code) {
        applyPromoCode(code, true);
      }
    }
  });

  // Open Checkout Modal from Drawer
  const openCheckoutBtn = document.getElementById('openCheckoutModalBtn');
  if (openCheckoutBtn) {
    openCheckoutBtn.addEventListener('click', () => openCheckoutModal(openCheckoutBtn));
  }

  // Checkout Modal Close & Backdrop
  const closeCheckoutBtn = document.getElementById('closeCheckoutModal');
  if (closeCheckoutBtn) {
    closeCheckoutBtn.addEventListener('click', () => closeCheckoutModal());
  }
  const checkoutBackdrop = document.getElementById('checkoutModalBackdrop');
  if (checkoutBackdrop) {
    checkoutBackdrop.addEventListener('click', () => closeCheckoutModal());
  }

  // Handle Enter-key form submit cleanly on drawer & standalone checkout forms
  const bindCheckoutForm = (formEl, isPage) => {
    if (!formEl) return;
    formEl.noValidate = true;
    formEl.addEventListener('submit', (e) => {
      e.preventDefault();
      if (document.activeElement && /PromoInput$/i.test(document.activeElement.id || '')) {
        return;
      }
      const onlineBtn = isPage
        ? document.getElementById('pageCheckoutOnlineBtn')
        : document.getElementById('checkoutOnlineBtn');
      const waBtn = isPage
        ? document.getElementById('pageCheckoutWhatsappBtn')
        : document.getElementById('checkoutWhatsappBtn');

      if (isOnlinePaymentsEnabled() && onlineBtn && !onlineBtn.disabled && onlineBtn.style.display !== 'none') {
        payWithRazorpay(isPage);
      } else if (waBtn && !waBtn.disabled) {
        orderViaWhatsApp(isPage);
      } else {
        readAndValidateCheckoutFields(isPage);
      }
    });
    formEl.addEventListener('input', () => {
      setCheckoutInlineMessage('', isPage);
    });
  };

  bindCheckoutForm(document.getElementById('drawerCheckoutForm'), false);
  bindCheckoutForm(document.getElementById('pageCheckoutForm'), true);

  // Wire up page-level checkout summary & actions directly (avoids inline scripts in checkout.html)
  renderPageCheckout();
  const pageCheckoutWhatsappBtn = document.getElementById('pageCheckoutWhatsappBtn');
  if (pageCheckoutWhatsappBtn) {
    pageCheckoutWhatsappBtn.addEventListener('click', () => orderViaWhatsApp(true));
  }
  const pageCheckoutOnlineBtn = document.getElementById('pageCheckoutOnlineBtn');
  if (pageCheckoutOnlineBtn) {
    pageCheckoutOnlineBtn.addEventListener('click', () => payWithRazorpay(true));
  }

  // Checkout Actions: WhatsApp & Online (Modal)
  const checkoutWhatsappBtn = document.getElementById('checkoutWhatsappBtn');
  if (checkoutWhatsappBtn) {
    checkoutWhatsappBtn.addEventListener('click', () => orderViaWhatsApp(false));
  }
  const checkoutOnlineBtn = document.getElementById('checkoutOnlineBtn');
  if (checkoutOnlineBtn) {
    checkoutOnlineBtn.addEventListener('click', () => payWithRazorpay(false));
  }

  // Global Add to Cart Click Handler (Catches all .add-to-cart-btn clicks across the page)
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.add-to-cart-btn');
    if (btn && !btn.disabled) {
      e.preventDefault();
      const rawPrice = btn.getAttribute('data-price') || '0';
      const cleanPrice = parseInt(String(rawPrice).replace(/[^0-9]/g, ''), 10) || 0;
      const rawStock = btn.getAttribute('data-stock');
      const parsedStock = rawStock !== null && rawStock !== '' ? parseInt(rawStock, 10) : null;
      const product = {
        id: btn.getAttribute('data-id') || ('p_' + Date.now()),
        sku: btn.getAttribute('data-id') || '',
        slug: btn.getAttribute('data-slug') || '',
        title: btn.getAttribute('data-title') || 'PANOOJA Everyday Jewellery',
        price: cleanPrice,
        img: btn.getAttribute('data-img') || '/shell-pearl-pendant.webp',
        category: btn.getAttribute('data-category') || 'Jewellery',
        stock: Number.isNaN(parsedStock) ? null : parsedStock
      };
      addToCart(product, btn);
    }
  });

  // Support for standalone /cart (cart.html)
  const legacyCartContainer = document.getElementById('cartContainer');
  if (legacyCartContainer) {
    renderLegacyCart();

    legacyCartContainer.addEventListener('click', (e) => {
      const qBtn = e.target.closest('.qty-btn');
      if (qBtn && !qBtn.disabled) {
        const id = qBtn.getAttribute('data-id');
        const action = qBtn.getAttribute('data-action');
        const item = cart.find(i => i.id === id);
        if (item) {
          const maxQty = Math.max(1, getCartItemMaxQty(item));
          if (action === 'plus') {
            if (item.quantity < maxQty) {
              item.quantity++;
              saveCart();
            } else {
              lastCartNotices = [`Maximum available quantity (${maxQty}) reached for "${item.title}".`];
              renderLegacyCart();
            }
          } else if (action === 'minus') {
            item.quantity--;
            if (item.quantity <= 0) cart = cart.filter(i => i.id !== id);
            saveCart();
          }
        }
        return;
      }
      const rBtn = e.target.closest('.remove-btn');
      if (rBtn) {
        const id = rBtn.getAttribute('data-id');
        cart = cart.filter(i => i.id !== id);
        saveCart();
      }
    });
  }
});

// Expose on window for direct invocation
window.payWithRazorpay = payWithRazorpay;
window.payOnlineCashfree = payWithRazorpay; // Backward compatibility alias
window.openCartDrawer = openCartDrawer;
window.closeCartDrawer = closeCartDrawer;
window.closeCheckoutModal = closeCheckoutModal;
window.addToCart = addToCart;
window.orderViaWhatsApp = orderViaWhatsApp;
window.renderPageCheckout = renderPageCheckout;
window.renderLegacyCart = renderLegacyCart;
window.applyPromoCode = applyPromoCode;
window.removePromoCode = removePromoCode;
window.calculateDiscount = calculateDiscount;
window.getPublicLiveOffers = getPublicLiveOffers;
window.getFeaturedPublicOffer = getFeaturedPublicOffer;
window.syncPaymentModeUI = syncPaymentModeUI;
window.syncHomepagePromoSection = syncHomepagePromoSection;
window.reconcileCartWithCatalog = reconcileCartWithCatalog;

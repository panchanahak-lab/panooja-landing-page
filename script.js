// script.js - PANOOJA E-Commerce Frontend Logic & Live Catalog Integration

// =============================================================
// GLOBAL CSP-SAFE IMAGE FALLBACK HANDLER (NO INLINE onerror ATTRIBUTES)
// =============================================================
function applyImageFallback(img) {
  if (!img || img.tagName !== 'IMG') return;
  const fallback = img.getAttribute('data-fallback-src');
  if (!fallback || img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  const picture = img.closest('picture');
  if (picture) {
    const sourceEl = picture.querySelector('source');
    if (sourceEl) {
      const fallbackSrcset = sourceEl.getAttribute('data-fallback-srcset');
      if (fallbackSrcset && /\.webp(\?|$)/i.test(fallback)) {
        sourceEl.setAttribute('srcset', fallbackSrcset);
      } else {
        sourceEl.removeAttribute('srcset');
      }
    }
  }
  img.src = fallback;
}

document.addEventListener('error', (event) => {
  if (event && event.target && event.target.tagName === 'IMG') {
    applyImageFallback(event.target);
  }
}, true);

document.querySelectorAll('img[data-fallback-src]').forEach(img => {
  if (img.complete && img.naturalWidth === 0) {
    applyImageFallback(img);
  }
});

// =============================================================
// GLOBAL ACCESSIBLE DIALOG MANAGER (FOCUS TRAP, INERT, STACKED ESC)
// =============================================================
const PanoojaDialog = (() => {
  const stack = [];
  const inertedElements = new Set();
  const focusTimers = new WeakMap();
  const BACKGROUND_SELECTORS = '.scroll-progress-bar, .announcement, header.site-header, main, footer, .floating-whatsapp';
  const FOCUSABLE_SELECTOR = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'details > summary',
    '[tabindex]:not([tabindex="-1"])'
  ].join(', ');

  function isElementVisible(node) {
    if (!node || !node.isConnected) return false;
    if (node.hasAttribute('disabled') || node.getAttribute('aria-hidden') === 'true') return false;
    const closedDetails = node.closest('details:not([open])');
    if (closedDetails && !(node.tagName === 'SUMMARY' && node.parentElement === closedDetails)) {
      return false;
    }
    let style;
    try {
      style = window.getComputedStyle(node);
    } catch (e) {
      return false;
    }
    if (!style || style.display === 'none' || style.visibility === 'hidden') return false;
    return node.getClientRects().length > 0;
  }

  function getFocusableElements(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
      if (!isElementVisible(el)) return false;
      const inertParent = el.closest('[inert]');
      return !inertParent || inertParent === container;
    });
  }

  function syncBackgroundInert() {
    inertedElements.forEach(node => {
      if (node && node.isConnected) {
        try { node.inert = false; } catch (e) {}
        if (!('inert' in HTMLElement.prototype)) {
          node.removeAttribute('aria-hidden');
        }
      }
    });
    inertedElements.clear();

    if (stack.length === 0) {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      return;
    }

    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    const topEntry = stack[stack.length - 1];
    const topEl = topEntry.el;
    try { topEl.inert = false; } catch (e) {}

    const markInert = (node) => {
      if (!node || node === topEl || node.contains(topEl)) return;
      try { node.inert = true; } catch (e) {}
      if (!('inert' in HTMLElement.prototype)) {
        node.setAttribute('aria-hidden', 'true');
      }
      inertedElements.add(node);
    };

    document.querySelectorAll(BACKGROUND_SELECTORS).forEach(markInert);
    for (let i = 0; i < stack.length - 1; i++) {
      markInert(stack[i].el);
    }
  }

  function cancelPendingFocus(el) {
    const timer = focusTimers.get(el);
    if (timer) {
      clearTimeout(timer);
      focusTimers.delete(el);
    }
  }

  function focusDialogEntry(el) {
    if (!el || !el.isConnected) return;
    if (el.contains(document.activeElement) && document.activeElement !== el) return;
    const autoTarget = el.querySelector('[data-autofocus], [autofocus]');
    if (autoTarget && isElementVisible(autoTarget)) {
      autoTarget.focus({ preventScroll: true });
      return;
    }
    const focusables = getFocusableElements(el);
    if (focusables.length > 0) {
      focusables[0].focus({ preventScroll: true });
      return;
    }
    if (!el.hasAttribute('tabindex')) {
      el.setAttribute('tabindex', '-1');
    }
    el.focus({ preventScroll: true });
  }

  function open(el, triggerEl = null, onClose = null) {
    if (!el) return;
    cancelPendingFocus(el);

    const existingIdx = stack.findIndex(entry => entry.el === el);
    let resolvedTrigger = null;
    if (triggerEl && triggerEl instanceof HTMLElement && !el.contains(triggerEl)) {
      resolvedTrigger = triggerEl;
    } else if (existingIdx !== -1 && stack[existingIdx].triggerEl) {
      resolvedTrigger = stack[existingIdx].triggerEl;
    } else if (
      document.activeElement instanceof HTMLElement &&
      !el.contains(document.activeElement) &&
      document.activeElement !== document.body &&
      document.activeElement !== document.documentElement
    ) {
      resolvedTrigger = document.activeElement;
    }

    if (existingIdx !== -1) {
      stack.splice(existingIdx, 1);
    }

    if (!el.getAttribute('role')) {
      el.setAttribute('role', 'dialog');
    }
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-hidden', 'false');
    try { el.inert = false; } catch (e) {}

    stack.push({ el, triggerEl: resolvedTrigger, onClose });
    syncBackgroundInert();

    const timer = setTimeout(() => {
      focusTimers.delete(el);
      if (stack.length > 0 && stack[stack.length - 1].el === el) {
        focusDialogEntry(el);
      }
    }, 45);
    focusTimers.set(el, timer);
  }

  function close(el, opts = {}) {
    const targetEl = el || (stack.length > 0 ? stack[stack.length - 1].el : null);
    if (!targetEl) return;
    cancelPendingFocus(targetEl);

    const idx = stack.findIndex(entry => entry.el === targetEl);
    const entry = idx !== -1 ? stack.splice(idx, 1)[0] : null;
    const hadFocus = targetEl.contains(document.activeElement) || document.activeElement === targetEl;

    // Clear inert BEFORE restoring focus and BEFORE setting aria-hidden="true"
    syncBackgroundInert();

    if (opts.restoreFocus !== false && (hadFocus || stack.length === 0)) {
      const trigger = entry && entry.triggerEl;
      if (trigger && isElementVisible(trigger) && !trigger.closest('[inert]')) {
        try { trigger.focus({ preventScroll: true }); } catch (e) {}
      } else if (stack.length > 0) {
        focusDialogEntry(stack[stack.length - 1].el);
      } else if (hadFocus && document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    } else if (hadFocus && stack.length > 0) {
      focusDialogEntry(stack[stack.length - 1].el);
    } else if (hadFocus && document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    targetEl.setAttribute('aria-hidden', 'true');
  }

  document.addEventListener('keydown', (e) => {
    if (stack.length === 0) return;
    const top = stack[stack.length - 1];
    if (!top || !top.el || !top.el.isConnected) {
      stack.pop();
      syncBackgroundInert();
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      if (typeof top.onClose === 'function') {
        top.onClose();
      }
      if (stack.includes(top)) {
        close(top.el);
      }
      return;
    }

    if (e.key === 'Tab') {
      const focusables = getFocusableElements(top.el);
      if (focusables.length === 0) {
        e.preventDefault();
        focusDialogEntry(top.el);
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!top.el.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus({ preventScroll: true });
        return;
      }
      if (e.shiftKey) {
        if (document.activeElement === first || document.activeElement === top.el) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    }
  });

  // Ensure standard dialog ARIA defaults on closed overlays at load
  const ensureDialogDefaults = () => {
    ['quickViewModal', 'wishlistDrawer', 'cartDrawer', 'checkoutModal', 'authModal', 'mobileMenuOverlay', 'imageZoomOverlay'].forEach(id => {
      const node = document.getElementById(id);
      if (!node) return;
      if (!node.getAttribute('role')) node.setAttribute('role', 'dialog');
      node.setAttribute('aria-modal', 'true');
      const isOpen = node.classList.contains('open') ||
        node.classList.contains('is-open') ||
        (id === 'quickViewModal' && document.body.classList.contains('quick-view-open')) ||
        (id === 'wishlistDrawer' && document.body.classList.contains('wishlist-open')) ||
        (id === 'cartDrawer' && document.body.classList.contains('cart-open')) ||
        (id === 'checkoutModal' && document.body.classList.contains('checkout-modal-open'));
      if (!isOpen) {
        node.setAttribute('aria-hidden', 'true');
      }
    });
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureDialogDefaults);
  } else {
    ensureDialogDefaults();
  }

  return { open, close };
})();
window.PanoojaDialog = PanoojaDialog;

// =============================================================
// ANNOUNCEMENT BAR ROTATOR, DESKTOP/MOBILE HEADER & FULLSCREEN MENU
// =============================================================
const menuToggle = document.querySelector('.menu-toggle');
const header = document.querySelector('.site-header');
const mobileMenuOverlay = document.getElementById('mobileMenuOverlay');
const mobileMenuCloseBtn = document.getElementById('mobileMenuCloseBtn');

const DEFAULT_ANNOUNCEMENT_SLIDES = [
  {
    desktop: 'Free shipping on orders above ₹799',
    mobile: 'Free shipping above ₹799'
  },
  {
    desktop: '10% off your first order above ₹500 · Code <strong>WELCOME10</strong>',
    mobile: '10% off ₹500+ · <strong>WELCOME10</strong>'
  },
  {
    desktop: '₹200 off orders above ₹1,499 · Code <strong>FESTIVE200</strong>',
    mobile: '₹200 off above ₹1,499 · <strong>FESTIVE200</strong>'
  }
];

let announcementSlides = DEFAULT_ANNOUNCEMENT_SLIDES.slice();
let announcementIdx = 0;
let announcementTimer = null;
let announcementPaused = false;

function renderAnnouncementSlide(idx, animate = false) {
  const slideEl = document.getElementById('announcementSlide');
  if (!slideEl || announcementSlides.length === 0) return;
  const safeIdx = ((idx % announcementSlides.length) + announcementSlides.length) % announcementSlides.length;
  announcementIdx = safeIdx;
  const slide = announcementSlides[safeIdx];

  const updateDom = () => {
    slideEl.innerHTML = `<span class="ann-desktop">${slide.desktop}</span><span class="ann-mobile">${slide.mobile}</span>`;
    slideEl.style.opacity = '1';
  };

  if (animate) {
    slideEl.style.opacity = '0';
    setTimeout(updateDom, 150);
  } else {
    updateDom();
  }
}

function startAnnouncementRotator() {
  if (announcementTimer) clearInterval(announcementTimer);
  if (announcementSlides.length <= 1) return;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
  announcementTimer = setInterval(() => {
    if (!announcementPaused) {
      renderAnnouncementSlide(announcementIdx + 1, true);
    }
  }, 5000);
}

window.syncAnnouncementOfferSlides = function(publicOffers) {
  // Maintain Part 1.1 3-offer sequence (never include removed FREESHIP)
  const extraOffers = Array.isArray(publicOffers)
    ? publicOffers.filter(o => o && o.code && o.code !== 'FREESHIP' && o.code !== 'WELCOME10' && o.code !== 'FESTIVE200')
    : [];
  const nextSlides = DEFAULT_ANNOUNCEMENT_SLIDES.slice();
  extraOffers.forEach(o => {
    const title = o.bannerTitle || o.code;
    const escapedCode = escapeHTML(o.code);
    const escapedTitle = escapeHTML(title);
    nextSlides.push({
      desktop: escapedTitle.toUpperCase().includes(escapedCode) ? escapedTitle : `${escapedTitle} · Code <strong>${escapedCode}</strong>`,
      mobile: escapedTitle.toUpperCase().includes(escapedCode) ? escapedTitle : `${escapedTitle} · <strong>${escapedCode}</strong>`
    });
  });
  announcementSlides = nextSlides;
  if (announcementIdx >= announcementSlides.length) announcementIdx = 0;
  renderAnnouncementSlide(announcementIdx, false);
  startAnnouncementRotator();
};

const announcementBarEl = document.getElementById('liveAnnouncementBar');
if (announcementBarEl) {
  renderAnnouncementSlide(0, false);
  startAnnouncementRotator();

  announcementBarEl.addEventListener('mouseenter', () => { announcementPaused = true; });
  announcementBarEl.addEventListener('mouseleave', () => { announcementPaused = false; });
  announcementBarEl.addEventListener('focusin', () => { announcementPaused = true; });
  announcementBarEl.addEventListener('focusout', () => { announcementPaused = false; });

  const prevBtn = document.getElementById('annPrevBtn');
  const nextBtn = document.getElementById('annNextBtn');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      renderAnnouncementSlide(announcementIdx - 1, true);
      startAnnouncementRotator();
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      renderAnnouncementSlide(announcementIdx + 1, true);
      startAnnouncementRotator();
    });
  }
}

function openMobileMenu(triggerEl = menuToggle) {
  if (!mobileMenuOverlay) return;
  document.documentElement.classList.add('menu-open');
  document.body.classList.add('menu-open');
  mobileMenuOverlay.classList.add('open');
  if (menuToggle) menuToggle.setAttribute('aria-expanded', 'true');
  PanoojaDialog.open(mobileMenuOverlay, triggerEl, () => closeMobileMenu(true));
}

function closeMobileMenu(restoreFocus = true) {
  document.documentElement.classList.remove('menu-open');
  document.body.classList.remove('menu-open');
  if (menuToggle) {
    menuToggle.setAttribute('aria-expanded', 'false');
  }
  if (!mobileMenuOverlay) return;
  mobileMenuOverlay.classList.remove('open');
  PanoojaDialog.close(mobileMenuOverlay, { restoreFocus });
}
window.closeMobileMenu = closeMobileMenu;

if (menuToggle) {
  menuToggle.addEventListener('click', () => {
    if (document.body.classList.contains('menu-open')) {
      closeMobileMenu(true);
    } else {
      openMobileMenu(menuToggle);
    }
  });
}

if (mobileMenuCloseBtn) {
  mobileMenuCloseBtn.addEventListener('click', () => closeMobileMenu(true));
}

if (mobileMenuOverlay) {
  mobileMenuOverlay.addEventListener('click', (e) => {
    const link = e.target.closest('a');
    if (link) {
      closeMobileMenu(false);
    }
  });
}

// Brand logo smooth scroll to top on homepage without reloading or changing URL
document.querySelectorAll('.site-header a.brand, .mobile-menu-brand').forEach(logoLink => {
  logoLink.addEventListener('click', (e) => {
    const isHomePage = window.location.pathname === '/' || window.location.pathname.endsWith('index.html') || window.location.pathname === '';
    if (isHomePage) {
      e.preventDefault();
      closeMobileMenu(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      if (window.location.hash || window.location.pathname.endsWith('index.html')) {
        history.replaceState(null, '', '/');
      }
    }
  });
});

// Sync fallback header badge from localStorage even on pages without cart.js
function syncHeaderBagFromStorage() {
  try {
    const raw = localStorage.getItem('panooja_cart');
    const items = raw ? JSON.parse(raw) : [];
    const count = Array.isArray(items) ? items.reduce((s, i) => s + (Number(i.quantity) || 0), 0) : 0;
    document.querySelectorAll('#cartCount, .js-cart-badge-mirror').forEach(badge => {
      badge.textContent = count;
      badge.style.display = count > 0 ? 'inline-flex' : 'none';
    });
    const bagLabel = count === 1 ? 'Open bag, 1 item' : `Open bag, ${count} items`;
    ['navCart', 'mobileMenuBagBtn'].forEach(id => {
      const btn = document.getElementById(id);
      if (btn) btn.setAttribute('aria-label', bagLabel);
    });
  } catch (e) {}
}
syncHeaderBagFromStorage();

// Active section underline tracking in desktop nav
function setActiveDesktopNav(sectionKey) {
  document.querySelectorAll('#desktopNavLinks a, .nav-help-link').forEach(link => {
    const match = link.getAttribute('data-nav-section') === sectionKey || link.getAttribute('data-cat-nav') === sectionKey;
    link.classList.toggle('is-active', Boolean(sectionKey && match));
  });
}

function initScrollNavHighlight() {
  const isHome = window.location.pathname === '/' || window.location.pathname === '' || window.location.pathname.startsWith('/product/');
  if (!isHome) return;
  const targets = [
    { key: 'shop', el: document.getElementById('shop') },
    { key: 'story', el: document.getElementById('story') },
    { key: 'faq', el: document.getElementById('faq') }
  ].filter(t => t.el);
  if (targets.length === 0) return;

  const updateCurrentSection = () => {
    const activeCatBtn = document.querySelector('.filter-btn.active');
    const activeFilter = activeCatBtn ? activeCatBtn.getAttribute('data-filter') : 'all';
    const scrollPos = window.scrollY + 180;
    let current = '';
    for (const t of targets) {
      if (scrollPos >= t.el.offsetTop) {
        current = t.key;
      }
    }
    if (current === 'shop' && activeFilter && activeFilter !== 'all') {
      setActiveDesktopNav(activeFilter);
    } else {
      setActiveDesktopNav(current);
    }
  };

  window.addEventListener('scroll', updateCurrentSection, { passive: true });
  updateCurrentSection();
}

// Cohesive Scroll Choreography: Progress Bar, Header Shrink, Hero/Story Motion & Reveals
const prefersReducedMotionQuery = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

const scrollProgressBar = document.getElementById('scrollProgressBar');
const heroImgScrollEl = document.getElementById('heroImg');
const heroSectionEl = document.getElementById('hero');
const storyPanelEl = document.getElementById('storyPanel');
const storyImgScrollEl = document.getElementById('storyImg');

let scrollRafPending = false;
function handleScrollChoreography() {
  scrollRafPending = false;
  const scrollY = window.scrollY || window.pageYOffset || 0;

  if (header) {
    header.classList.toggle('scrolled', scrollY > 36);
  }

  if (scrollProgressBar) {
    const docHeight = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const progress = Math.max(0, Math.min(1, scrollY / docHeight));
    scrollProgressBar.style.setProperty('--scroll-progress', progress.toFixed(4));
    scrollProgressBar.classList.toggle('is-visible', scrollY > 12);
  }

  const reduced = prefersReducedMotionQuery && prefersReducedMotionQuery.matches;
  const isDesktop = window.innerWidth >= 1024;
  if (!reduced && isDesktop) {
    if (heroImgScrollEl && heroSectionEl) {
      const heroHeight = Math.max(1, heroSectionEl.offsetHeight);
      const heroRatio = Math.max(0, Math.min(1, scrollY / heroHeight));
      heroImgScrollEl.style.setProperty('--hero-parallax', `${(heroRatio * 22).toFixed(1)}px`);
    }
    if (storyImgScrollEl && storyPanelEl) {
      const rect = storyPanelEl.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      if (rect.top < vh && rect.bottom > 0) {
        const storyCenter = (rect.top + rect.height * 0.5) / vh;
        const offset = Math.max(-10, Math.min(10, (0.5 - storyCenter) * 20));
        storyImgScrollEl.style.setProperty('--story-parallax', `${offset.toFixed(1)}px`);
      }
    }
  } else {
    if (heroImgScrollEl) heroImgScrollEl.style.setProperty('--hero-parallax', '0px');
    if (storyImgScrollEl) storyImgScrollEl.style.setProperty('--story-parallax', '0px');
  }
}

window.addEventListener('scroll', () => {
  if (!scrollRafPending) {
    scrollRafPending = true;
    window.requestAnimationFrame(handleScrollChoreography);
  }
}, { passive: true });
window.addEventListener('resize', () => {
  if (!scrollRafPending) {
    scrollRafPending = true;
    window.requestAnimationFrame(handleScrollChoreography);
  }
}, { passive: true });
handleScrollChoreography();

// Reveal animations on scroll (supports stagger and mask unveils)
const observer = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (entry.isIntersecting) {
      entry.target.classList.add('visible');
      observer.unobserve(entry.target);
    }
  });
}, { threshold: 0.02, rootMargin: '0px 0px 140px 0px' });

function observeRevealElements(container = document) {
  container.querySelectorAll('.reveal, .reveal-mask').forEach((element) => {
    if (!element.classList.contains('visible')) {
      observer.observe(element);
    }
  });
}
observeRevealElements(document);

// Our Story 3-Stage Scroll Reveal Observer
if (storyPanelEl) {
  const storyObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        storyPanelEl.classList.add('is-story-visible');
        storyObserver.unobserve(storyPanelEl);
      }
    });
  }, { threshold: 0.16, rootMargin: '0px 0px -40px 0px' });
  storyObserver.observe(storyPanelEl);
}

// Update footer year
const yearEl = document.getElementById('year');
if (yearEl) {
  yearEl.textContent = new Date().getFullYear();
}

// =============================================================
// NEWSLETTER & VIP 10% OFF PROMO CODE LOGIC
// =============================================================
const newsletterForm = document.getElementById('newsletterForm') || document.getElementById('waitlistForm');
const couponRevealCard = document.getElementById('couponRevealCard');
const copyCouponBtn = document.getElementById('copyCouponBtn');

if (newsletterForm) {
  const formMessage = document.getElementById('newsletterMessage') || document.getElementById('formMessage');
  const submitButton = document.getElementById('newsletterSubmitBtn') || newsletterForm.querySelector('button[type="submit"]');

  newsletterForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    
    const formData = new FormData(newsletterForm);
    const email = (formData.get('email') || '').trim();
    const name = (formData.get('name') || '').trim();
    const companyWebsite = formData.get('companyWebsite'); // Honeypot

    if (!email) {
      if (formMessage) {
        formMessage.classList.remove('is-success');
        formMessage.classList.add('is-error');
        formMessage.textContent = 'Please enter a valid email address.';
      }
      return;
    }

    const originalBtnText = submitButton ? submitButton.textContent.trim() : 'Join List';

    if (submitButton) {
      submitButton.disabled = true;
      submitButton.textContent = 'Joining List...';
    }
    if (formMessage) {
      formMessage.classList.remove('is-success', 'is-error');
      formMessage.textContent = '';
    }

    const payload = {
      email,
      name,
      companyWebsite,
      source: '10_OFF_NEWSLETTER',
      referrer: document.referrer || '',
      page_url: window.location.href
    };

    try {
      const res = await fetch('/api/early-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await res.json().catch(() => ({}));

      // Reveal featured public coupon ONLY when Live Status is Live AND Show on Website (Yes/No) is Yes
      if (res.ok && (data.ok === true || data.status === 'created' || data.status === 'duplicate')) {
        const featuredOffer = (typeof window.getFeaturedPublicOffer === 'function')
          ? window.getFeaturedPublicOffer()
          : null;

        if (featuredOffer) {
          const revealedEl = document.getElementById('revealedCouponCode');
          if (revealedEl) revealedEl.textContent = featuredOffer.code;

          if (couponRevealCard) {
            couponRevealCard.style.display = 'block';
            newsletterForm.style.display = 'none';
          }

          if (typeof applyPromoCode === 'function') {
            applyPromoCode(featuredOffer.code, false);
          }

          if (formMessage) {
            const minNote = featuredOffer.minOrderValue > 0
              ? ` above ₹${Number(featuredOffer.minOrderValue).toLocaleString('en-IN')}`
              : '';
            formMessage.classList.remove('is-error');
            formMessage.classList.add('is-success');
            formMessage.textContent = data.status === 'duplicate'
              ? `You’re already on the list! Use ${featuredOffer.code}${minNote}.`
              : `You’re on the list! Use ${featuredOffer.code}${minNote}.`;
          }
        } else {
          if (couponRevealCard) couponRevealCard.style.display = 'none';
          if (formMessage) {
            formMessage.classList.remove('is-error');
            formMessage.classList.add('is-success');
            formMessage.textContent = data.status === 'duplicate'
              ? 'Welcome back to the PANOOJA list!'
              : 'Welcome to the PANOOJA list! Watch your inbox for new drops and styling edits.';
          }
          if (submitButton) {
            submitButton.disabled = false;
            submitButton.textContent = 'Subscribed ✓';
          }
        }
      } else {
        // Registration failed: DO NOT reveal coupon; restore dynamic promo button copy
        if (formMessage) {
          formMessage.classList.remove('is-success');
          formMessage.classList.add('is-error');
          formMessage.textContent = data.message || 'Unable to register email at this moment. Please try again.';
        }
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = originalBtnText;
        }
        if (typeof window.syncHomepagePromoSection === 'function') {
          window.syncHomepagePromoSection();
        }
      }
    } catch (err) {
      console.error('Newsletter submission error:', err);
      if (formMessage) {
        formMessage.classList.remove('is-success');
        formMessage.classList.add('is-error');
        formMessage.textContent = 'Network connection error. Please check your connection and try again.';
      }
      if (submitButton) {
        submitButton.disabled = false;
        submitButton.textContent = originalBtnText;
      }
      if (typeof window.syncHomepagePromoSection === 'function') {
        window.syncHomepagePromoSection();
      }
    }
  });
}

// Copy Coupon Button Handler
if (copyCouponBtn) {
  copyCouponBtn.addEventListener('click', () => {
    const revealedEl = document.getElementById('revealedCouponCode');
    const code = (revealedEl ? revealedEl.textContent : '').trim();
    if (!code) return;
    navigator.clipboard.writeText(code).then(() => {
      copyCouponBtn.textContent = '✓ Copied & Applied!';
      if (typeof applyPromoCode === 'function') {
        applyPromoCode(code, false);
      }
      setTimeout(() => {
        copyCouponBtn.textContent = 'Copy & Apply';
      }, 3000);
    }).catch(() => {
      if (typeof applyPromoCode === 'function') {
        applyPromoCode(code, false);
      }
      copyCouponBtn.textContent = '✓ Code Applied!';
    });
  });
}

// =============================================================
// AUTOMATIC PRODUCT IMAGE CAROUSEL CLASS
// Handles auto-sliding every 3s, pause on touch/hold/hover,
// swipe gestures, and dot indicators.
// =============================================================
class ProductCarousel {
  constructor(viewportEl, images, options = {}) {
    this.viewport = viewportEl;
    this.track = viewportEl.querySelector('.carousel-track');
    this.dots = viewportEl.querySelectorAll('.carousel-dot');
    this.prevBtn = viewportEl.querySelector('.carousel-arrow-prev');
    this.nextBtn = viewportEl.querySelector('.carousel-arrow-next');
    this.images = images || [];
    this.total = this.images.length;
    this.currentIndex = 0;
    this.intervalTime = 3000; // 3 seconds continuous loop
    this.timer = null;
    this.isPaused = false;
    this.isHovering = false;
    this.isFocusInside = false;
    this.isPointerDown = false;
    this.startX = 0;
    this.startY = 0;
    this.diffX = 0;
    this.diffY = 0;
    this.isSwiping = false;
    this.isQuickView = Boolean(options.isQuickView);
    this.onImageClick = options.onImageClick || null;
    this._destroyed = false;
    this._preloadTimer = null;
    this._preloadIdleId = null;
    this._pendingAdvanceCancel = null;
    this._entranceObserver = null;
    this._slideZeroCleanups = [];
    this._eventsController = typeof AbortController === 'function' ? new AbortController() : null;
    this._onWindowPointerUp = null;
    this._onWindowPointerCancel = null;
    this._onReducedMotionChange = null;

    if (this.total > 1) {
      if (!this.viewport.hasAttribute('tabindex')) {
        this.viewport.setAttribute('tabindex', '0');
      }
      if (!this.viewport.getAttribute('role')) {
        this.viewport.setAttribute('role', 'region');
      }
      this.viewport.setAttribute('aria-roledescription', 'carousel');
      if (!this.viewport.getAttribute('aria-label')) {
        this.viewport.setAttribute('aria-label', 'Product image gallery');
      }
      this.bindEvents();
      this.startTimer();
      this.setupLazyPreload();
    }
  }

  isReducedMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  startTimer() {
    this.stopTimer();
    if (this._destroyed || this.total <= 1 || this.isPaused || this.isFocusInside || this.isHovering || this.isReducedMotion()) return;
    this.timer = setInterval(() => {
      if (this._destroyed || (this.viewport && !this.viewport.isConnected)) {
        this.destroy();
        return;
      }
      const card = this.viewport ? this.viewport.closest('.product-card') : null;
      if (card && card.style.display === 'none') return;
      this.next({ isAuto: true });
    }, this.intervalTime);
  }

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  pause() {
    this.isPaused = true;
    this.stopTimer();
    this.cancelPendingAutoAdvance();
  }

  resume() {
    this.isPaused = false;
    this.startTimer();
  }

  getSlideImg(index) {
    if (!this.track || this.total <= 0) return null;
    const safeIndex = ((index % this.total) + this.total) % this.total;
    const slides = this.track.querySelectorAll('.carousel-slide');
    const slide = slides[safeIndex];
    return slide ? slide.querySelector('img') : null;
  }

  loadSlideImage(index) {
    if (this._destroyed || !this.track || this.total <= 0) return null;
    const img = this.getSlideImg(index);
    if (!img) return null;

    const deferredSrc = img.getAttribute('data-src');
    if (deferredSrc) {
      img.setAttribute('src', deferredSrc);
      img.removeAttribute('data-src');
    }

    if (img.dataset.slideDecoded !== '1' && img.dataset.slideDecodePending !== '1') {
      const markDecoded = () => {
        img.dataset.slideDecodePending = '0';
        if (img.complete && img.naturalWidth > 0 && typeof img.decode === 'function') {
          img.decode().catch(() => {}).finally(() => {
            img.dataset.slideDecoded = '1';
          });
        } else {
          img.dataset.slideDecoded = '1';
        }
      };

      if (img.complete && img.naturalWidth > 0) {
        markDecoded();
      } else if (img.complete && img.naturalWidth === 0 && (!img.getAttribute('data-fallback-src') || img.dataset.fallbackApplied === '1')) {
        img.dataset.slideFailed = '1';
      } else {
        img.dataset.slideDecodePending = '1';
        img.addEventListener('load', markDecoded, { once: true });
        img.addEventListener('error', () => {
          if (img.getAttribute('data-fallback-src') && img.dataset.fallbackApplied !== '1') {
            img.addEventListener('error', () => {
              img.dataset.slideDecodePending = '0';
              img.dataset.slideFailed = '1';
            }, { once: true });
          } else {
            img.dataset.slideDecodePending = '0';
            img.dataset.slideFailed = '1';
          }
        }, { once: true });
      }
    }

    return img;
  }

  isSlideImageReady(index) {
    const img = this.getSlideImg(index);
    if (!img) return true;
    if (img.hasAttribute('data-src')) return false;
    if (!img.complete) return false;
    if (img.naturalWidth === 0) return false;
    return true;
  }

  clearPreloadTimers() {
    if (this._preloadTimer) {
      clearTimeout(this._preloadTimer);
      this._preloadTimer = null;
    }
    if (this._preloadIdleId !== null && typeof window.cancelIdleCallback === 'function') {
      window.cancelIdleCallback(this._preloadIdleId);
      this._preloadIdleId = null;
    }
  }

  scheduleNextPreload(delayMs = 300) {
    if (this._destroyed || this.total <= 1) return;
    this.clearPreloadTimers();
    const nextIdx = (this.currentIndex + 1) % this.total;
    this._preloadTimer = setTimeout(() => {
      this._preloadTimer = null;
      if (this._destroyed) return;
      const runPreload = () => {
        this._preloadIdleId = null;
        if (!this._destroyed) {
          this.loadSlideImage(nextIdx);
        }
      };
      if (typeof window.requestIdleCallback === 'function') {
        this._preloadIdleId = window.requestIdleCallback(runPreload, { timeout: 600 });
      } else {
        runPreload();
      }
    }, delayMs);
  }

  setupLazyPreload() {
    if (this._destroyed || this.total <= 1) return;
    const scheduleAfterSlideZero = () => {
      if (this._destroyed) return;
      this.scheduleNextPreload(this.isQuickView ? 150 : 300);
    };

    const triggerEntrancePreload = () => {
      if (this._destroyed) return;
      const slide0Img = this.getSlideImg(0);
      if (!slide0Img || (slide0Img.complete && slide0Img.naturalWidth > 0)) {
        scheduleAfterSlideZero();
        return;
      }
      let settled = false;
      const finishWait = () => {
        if (settled || this._destroyed) return;
        settled = true;
        clearTimeout(fallbackTimer);
        scheduleAfterSlideZero();
      };
      const fallbackTimer = setTimeout(finishWait, 900);
      slide0Img.addEventListener('load', finishWait, { once: true });
      slide0Img.addEventListener('error', finishWait, { once: true });
      this._slideZeroCleanups.push(() => {
        settled = true;
        clearTimeout(fallbackTimer);
        slide0Img.removeEventListener('load', finishWait);
        slide0Img.removeEventListener('error', finishWait);
      });
    };

    if (!this.isQuickView && typeof IntersectionObserver === 'function') {
      this._entranceObserver = new IntersectionObserver((entries) => {
        if (this._destroyed) return;
        if (entries.some(entry => entry.isIntersecting)) {
          if (this._entranceObserver) {
            this._entranceObserver.disconnect();
            this._entranceObserver = null;
          }
          triggerEntrancePreload();
        }
      }, { rootMargin: '250px 0px', threshold: 0.01 });
      this._entranceObserver.observe(this.viewport);
    } else {
      triggerEntrancePreload();
    }
  }

  cancelPendingAutoAdvance() {
    if (typeof this._pendingAdvanceCancel === 'function') {
      this._pendingAdvanceCancel();
      this._pendingAdvanceCancel = null;
    }
  }

  waitForSlideReady(index, timeoutMs, onDone) {
    const img = this.getSlideImg(index);
    if (!img) {
      onDone(true);
      return null;
    }

    let settled = false;
    let timer = null;
    const cleanup = () => {
      img.removeEventListener('load', onImgLoad);
      img.removeEventListener('error', onImgError);
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const finish = (ready) => {
      if (settled) return;
      settled = true;
      cleanup();
      onDone(ready);
    };

    const resolveWithDecode = () => {
      if (settled || this._destroyed) return;
      if (!this.isSlideImageReady(index)) {
        finish(false);
        return;
      }
      if (img.dataset.slideDecoded === '1' || typeof img.decode !== 'function') {
        finish(true);
        return;
      }
      img.decode().catch(() => {}).finally(() => {
        img.dataset.slideDecoded = '1';
        finish(this.isSlideImageReady(index));
      });
    };

    const onImgLoad = () => resolveWithDecode();
    const onImgError = () => {
      if (img.getAttribute('data-fallback-src') && img.dataset.fallbackApplied !== '1') {
        // Wait for fallback image load event
        return;
      }
      finish(false);
    };

    if (this.isSlideImageReady(index)) {
      resolveWithDecode();
    } else {
      img.addEventListener('load', onImgLoad);
      img.addEventListener('error', onImgError);
      timer = setTimeout(() => finish(this.isSlideImageReady(index)), timeoutMs);
    }

    return () => {
      settled = true;
      cleanup();
    };
  }

  commitSlide(safeIndex) {
    if (this._destroyed || this.total <= 0) return;
    this.currentIndex = safeIndex;
    if (this.track) {
      this.track.style.transform = `translateX(-${this.currentIndex * 100}%)`;
    }
    this.updateDots();
    this.scheduleNextPreload(300);
  }

  goTo(index, options = {}) {
    if (this._destroyed || this.total <= 0) return;
    const isAuto = Boolean(options && options.isAuto);
    // Continuous loop wrap-around: 1 -> 2 -> 3 -> 1
    const safeIndex = ((index % this.total) + this.total) % this.total;

    this.cancelPendingAutoAdvance();
    const img = this.loadSlideImage(safeIndex);

    if (!isAuto) {
      this.commitSlide(safeIndex);
      return;
    }

    if (this.isSlideImageReady(safeIndex) && (!img || img.dataset.slideDecoded === '1' || typeof img.decode !== 'function')) {
      this.commitSlide(safeIndex);
      return;
    }

    const originIndex = this.currentIndex;
    this._pendingAdvanceCancel = this.waitForSlideReady(safeIndex, 1200, (ready) => {
      this._pendingAdvanceCancel = null;
      if (!ready || this._destroyed) return;
      if (this.isPaused || this.isHovering || this.isFocusInside || this.isPointerDown) return;
      if (this.currentIndex !== originIndex) return;
      this.commitSlide(safeIndex);
    });
  }

  next(options = {}) {
    this.goTo(this.currentIndex + 1, options);
  }

  prev(options = {}) {
    this.goTo(this.currentIndex - 1, options);
  }

  updateDots() {
    if (!this.dots || this.dots.length === 0) return;
    this.dots.forEach((dot, idx) => {
      if (idx === this.currentIndex) {
        dot.classList.add('active');
        dot.setAttribute('aria-current', 'true');
      } else {
        dot.classList.remove('active');
        dot.removeAttribute('aria-current');
      }
    });
  }

  bindEvents() {
    const signalOpt = this._eventsController ? { signal: this._eventsController.signal } : undefined;
    const passiveOpt = this._eventsController ? { passive: true, signal: this._eventsController.signal } : { passive: true };

    // 1. Desktop Hover & Keyboard Focus: pause on mouseenter/focusin, resume on leave/focusout
    this.viewport.addEventListener('mouseenter', () => {
      this.isHovering = true;
      this.pause();
      if (!this.isQuickView && this.total > 1 && !this._userStepped && this.currentIndex === 0
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(hover: hover) and (pointer: fine)').matches
        && !this.isReducedMotion()) {
        this.loadSlideImage(1);
        this.goTo(1, { isAuto: false });
        this._hoverPreviewed = true;
      }
    }, signalOpt);
    this.viewport.addEventListener('mouseleave', () => {
      this.isHovering = false;
      if (this._hoverPreviewed && !this._userStepped) {
        this.goTo(0, { isAuto: false });
      }
      this._hoverPreviewed = false;
      if (!this.isPointerDown && !this.isFocusInside) {
        this.resume();
      }
    }, signalOpt);
    this.viewport.addEventListener('focusin', () => {
      this.isFocusInside = true;
      this.pause();
    }, signalOpt);
    this.viewport.addEventListener('focusout', (e) => {
      if (!e.relatedTarget || !this.viewport.contains(e.relatedTarget)) {
        this.isFocusInside = false;
        if (!this.isPointerDown && !this.isHovering) {
          this.resume();
        }
      }
    }, signalOpt);

    // Keyboard navigation on .carousel-viewport
    this.viewport.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        this.prev();
        this.pause();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        this.next();
        this.pause();
      } else if ((e.key === 'Enter' || e.key === ' ') && e.target === this.viewport && this.onImageClick) {
        e.preventDefault();
        this.onImageClick(e);
      }
    }, signalOpt);

    // React if user toggles OS prefers-reduced-motion live
    if (prefersReducedMotionQuery && typeof prefersReducedMotionQuery.addEventListener === 'function') {
      this._onReducedMotionChange = () => {
        if (this.isReducedMotion()) {
          this.stopTimer();
        } else if (!this.isPaused && !this.isHovering && !this.isFocusInside) {
          this.startTimer();
        }
      };
      prefersReducedMotionQuery.addEventListener('change', this._onReducedMotionChange);
    }

    // 2. Dot Indicators Click / Tap
    if (this.dots) {
      this.dots.forEach(dot => {
        dot.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this._userStepped = true;
          const targetIndex = parseInt(dot.getAttribute('data-index'), 10) || 0;
          this.goTo(targetIndex);
          this.stopTimer();
          if (!this.isPaused && !this.isHovering && !this.isFocusInside) this.startTimer();
        }, signalOpt);
      });
    }

    // 3. Arrow Controls
    if (this.prevBtn) {
      this.prevBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._userStepped = true;
        this.prev();
        this.stopTimer();
        if (!this.isPaused && !this.isHovering && !this.isFocusInside) this.startTimer();
      }, signalOpt);
    }
    if (this.nextBtn) {
      this.nextBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this._userStepped = true;
        this.next();
        this.stopTimer();
        if (!this.isPaused && !this.isHovering && !this.isFocusInside) this.startTimer();
      }, signalOpt);
    }

    // 4. Pointer & Touch Interactions (Unified Mobile & Desktop)
    const handleStart = (clientX, clientY) => {
      this.isPointerDown = true;
      this.pause(); // Immediately pause auto-slide on touch / hold
      this.startX = clientX;
      this.startY = clientY;
      this.diffX = 0;
      this.diffY = 0;
      this.isSwiping = false;
    };

    const handleMove = (clientX, clientY) => {
      if (!this.isPointerDown) return;
      this.diffX = clientX - this.startX;
      this.diffY = clientY - this.startY;

      if (Math.abs(this.diffX) > Math.abs(this.diffY) && Math.abs(this.diffX) > 8) {
        this.isSwiping = true;
      }
    };

    const handleEnd = () => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;

      // Handle swipe gesture
      if (this.isSwiping) {
        if (this.diffX < -30) {
          this.next();
        } else if (this.diffX > 30) {
          this.prev();
        }
      }

      // Resume auto-slide after release buffer if not actively hovering/focused
      setTimeout(() => {
        this.isSwiping = false;
        if (!this._destroyed && !this.isHovering && !this.isFocusInside) {
          this.resume();
        }
      }, 500);
    };

    // Touch swipe events (mobile phones)
    this.viewport.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches[0]) {
        handleStart(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, passiveOpt);

    this.viewport.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches[0]) {
        handleMove(e.touches[0].clientX, e.touches[0].clientY);
      }
    }, passiveOpt);

    this.viewport.addEventListener('touchend', () => {
      handleEnd();
    }, passiveOpt);

    this.viewport.addEventListener('touchcancel', () => {
      handleEnd();
    }, passiveOpt);

    // Mouse / Pen drag events (desktop only; touch uses touch* handlers cleanly)
    this.viewport.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      handleStart(e.clientX, e.clientY);
    }, signalOpt);

    this.viewport.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || !this.isPointerDown) return;
      handleMove(e.clientX, e.clientY);
    }, signalOpt);

    this._onWindowPointerUp = (e) => {
      if (e.pointerType === 'touch') return;
      if (this.isPointerDown) {
        handleEnd();
      }
    };
    this._onWindowPointerCancel = (e) => {
      if (e.pointerType === 'touch') return;
      if (this.isPointerDown) {
        handleEnd();
      }
    };
    window.addEventListener('pointerup', this._onWindowPointerUp, signalOpt);
    window.addEventListener('pointercancel', this._onWindowPointerCancel, signalOpt);

    // Delegated click on image for Quick View trigger
    if (this.onImageClick) {
      this.viewport.addEventListener('click', (e) => {
        if (e.target.closest('.carousel-dots') || e.target.closest('.carousel-arrow')) {
          return;
        }
        if (Math.abs(this.diffX) > 10) {
          return; // was swiping
        }
        this.onImageClick(e);
      }, signalOpt);
    }
  }

  destroy() {
    this._destroyed = true;
    this.stopTimer();
    this.clearPreloadTimers();
    this.cancelPendingAutoAdvance();
    if (this._eventsController) {
      this._eventsController.abort();
      this._eventsController = null;
    }
    if (this._entranceObserver) {
      this._entranceObserver.disconnect();
      this._entranceObserver = null;
    }
    if (Array.isArray(this._slideZeroCleanups)) {
      this._slideZeroCleanups.forEach(fn => { try { fn(); } catch (e) {} });
      this._slideZeroCleanups = [];
    }
    this.isPaused = true;
    if (this._onWindowPointerUp) {
      window.removeEventListener('pointerup', this._onWindowPointerUp);
      this._onWindowPointerUp = null;
    }
    if (this._onWindowPointerCancel) {
      window.removeEventListener('pointercancel', this._onWindowPointerCancel);
      this._onWindowPointerCancel = null;
    }
    if (this._onReducedMotionChange && prefersReducedMotionQuery && typeof prefersReducedMotionQuery.removeEventListener === 'function') {
      prefersReducedMotionQuery.removeEventListener('change', this._onReducedMotionChange);
      this._onReducedMotionChange = null;
    }
  }
}

// Active Carousels registry to prevent memory leaks during re-filtering
let activeCarousels = [];
let quickViewCarouselInstance = null;

// =============================================================
// LIVE GOOGLE SHEETS PRODUCT CATALOG INTEGRATION
// =============================================================
const GOOGLE_SHEETS_CSV_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQ1yF6fF2S8x5dH3u24uH2DNt8WOl9xZ_UTLA6JNmAWbn1XUroDBjS6M-GPXlSHLLtkSaXTllKNQz-n/pub?gid=0&single=true&output=csv';

const CATEGORY_FALLBACKS = {
  earrings: '/earrings.webp',
  rings: '/rings.webp',
  pendants: '/shell-pearl-pendant.webp',
  bracelets: '/bracelets.webp',
  default: '/shell-pearl-pendant.webp'
};

function normalizeDriveUrl(raw) {
  let url = String(raw || '').trim();
  if (!url || url.toLowerCase() === 'none' || url.toLowerCase() === 'null') return '';
  if (url.includes('/drive/folders/') || url.includes('/folders/') || url.includes('SAMPLE_FILE_ID')) {
    return '';
  }
  const driveMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1] && !url.includes('lh3.googleusercontent.com')) {
    return `https://lh3.googleusercontent.com/d/${driveMatch[1]}`;
  }
  if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) {
    return `/${url.replace(/^\.\//, '')}`;
  }
  return url;
}

function optimizeDriveImageUrl(rawUrl, width = 600) {
  const normalized = normalizeDriveUrl(rawUrl) || String(rawUrl || '').trim();
  if (!normalized) return '';
  const lh3Match = normalized.match(/^(https:\/\/lh3\.googleusercontent\.com\/d\/[a-zA-Z0-9_-]+)(?:=[^/?#]*)?(\?.*)?$/i);
  if (lh3Match) {
    return `${lh3Match[1]}=w${width}-rj${lh3Match[2] || ''}`;
  }
  return normalized;
}
window.optimizePanoojaImageUrl = optimizeDriveImageUrl;

function updatePictureWithUrl(imgEl, primaryUrl, altText, fallbackUrl = '') {
  if (!imgEl || !primaryUrl) return;
  const resolvedUrl = optimizeDriveImageUrl(primaryUrl, 1000);
  const picture = imgEl.closest('picture');
  if (picture) {
    const sourceEl = picture.querySelector('source');
    if (sourceEl) {
      if (/\.webp(\?|$)/i.test(resolvedUrl)) {
        sourceEl.setAttribute('srcset', resolvedUrl);
      } else {
        const fallbackSrcset = sourceEl.getAttribute('data-fallback-srcset');
        const fallbackJpg = imgEl.getAttribute('data-fallback-jpg') || '';
        if (fallbackSrcset && (resolvedUrl === fallbackJpg || resolvedUrl === fallbackUrl)) {
          sourceEl.setAttribute('srcset', fallbackSrcset);
        } else {
          sourceEl.removeAttribute('srcset');
        }
      }
    }
  }
  if (fallbackUrl) {
    imgEl.removeAttribute('data-fallback-applied');
    imgEl.setAttribute('data-fallback-src', fallbackUrl);
  }
  imgEl.referrerPolicy = 'no-referrer';
  if (altText) imgEl.alt = altText;
  imgEl.src = resolvedUrl;
}

function applyConfiguredFeatureImages() {
  const cfg = window.PANOOJA_CONFIG || {};

  const storyImg = document.getElementById('storyImg');
  if (storyImg) {
    const storyCfg = String(cfg.STORY_IMAGE || '').trim();
    if (storyCfg) {
      updatePictureWithUrl(storyImg, storyCfg, storyImg.alt, '/story-editorial.jpg');
    }
  }
}
applyConfiguredFeatureImages();

// Hero Multi-Category Product Slider Controller
class HeroCategorySlider {
  constructor(stageEl) {
    this.stage = stageEl;
    this.viewport = stageEl ? stageEl.querySelector('#heroSliderViewport') : null;
    this.track = stageEl ? stageEl.querySelector('#heroSliderTrack') : null;
    this.prevBtn = stageEl ? stageEl.querySelector('#heroSliderPrev') : null;
    this.nextBtn = stageEl ? stageEl.querySelector('#heroSliderNext') : null;
    this.tabsWrap = stageEl ? stageEl.querySelector('#heroSliderTabs') : null;
    this.counterEl = stageEl ? stageEl.querySelector('#heroSliderCounter') : null;
    this.slides = this.track ? Array.from(this.track.querySelectorAll('.hero-slide')) : [];
    this.tabs = this.tabsWrap ? Array.from(this.tabsWrap.querySelectorAll('.hero-slider-tab')) : [];
    this.currentIndex = 0;
    this.timer = null;
    this.isHovering = false;
    this.isFocusInside = false;
    this.didDrag = false;
    this._cleanups = [];
    if (this.stage && this.track && this.slides.length > 0) {
      this.bindEvents();
      this.goTo(0, { animate: false });
      this.startTimer();
    }
  }

  get total() {
    return this.slides.length;
  }

  isReducedMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  isAnyOverlayOpen() {
    return document.body.classList.contains('quick-view-open')
      || document.body.classList.contains('menu-open')
      || Boolean(document.querySelector('.cart-drawer.open, .checkout-modal.open, .auth-modal.open'));
  }

  goTo(index, { animate = true } = {}) {
    if (this.total <= 0 || !this.track) return;
    const safeIndex = ((index % this.total) + this.total) % this.total;
    this.currentIndex = safeIndex;

    if (!animate) {
      const prevTransition = this.track.style.transition;
      this.track.style.transition = 'none';
      this.track.style.transform = `translate3d(-${safeIndex * 100}%, 0, 0)`;
      void this.track.offsetWidth;
      this.track.style.transition = prevTransition || '';
    } else {
      this.track.style.transform = `translate3d(-${safeIndex * 100}%, 0, 0)`;
    }

    this.slides.forEach((slide, idx) => {
      slide.classList.toggle('is-active', idx === safeIndex);
      slide.setAttribute('aria-hidden', idx === safeIndex ? 'false' : 'true');
    });

    this.tabs.forEach((tab, idx) => {
      const active = idx === safeIndex;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const activeTab = this.tabs[safeIndex];
    if (activeTab && this.tabsWrap && this.tabsWrap.scrollWidth > this.tabsWrap.clientWidth) {
      const targetLeft = activeTab.offsetLeft - (this.tabsWrap.clientWidth - activeTab.offsetWidth) / 2;
      this.tabsWrap.scrollTo({ left: Math.max(0, targetLeft), behavior: animate ? 'smooth' : 'auto' });
    }

    if (this.counterEl) {
      const curStr = String(safeIndex + 1).padStart(2, '0');
      const totStr = String(this.total).padStart(2, '0');
      this.counterEl.textContent = `${curStr} / ${totStr}`;
    }
  }

  next() {
    this.goTo(this.currentIndex + 1);
  }

  prev() {
    this.goTo(this.currentIndex - 1);
  }

  startTimer() {
    this.stopTimer();
    if (this.total <= 1 || this.isHovering || this.isFocusInside || this.isReducedMotion()) return;
    this.timer = setInterval(() => {
      if (document.hidden || this.isAnyOverlayOpen()) return;
      this.next();
    }, 4500);
  }

  stopTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  bindEvents() {
    const on = (el, evt, fn, opts) => {
      if (!el) return;
      el.addEventListener(evt, fn, opts);
      this._cleanups.push(() => el.removeEventListener(evt, fn, opts));
    };

    on(this.prevBtn, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.prev();
      this.startTimer();
    });

    on(this.nextBtn, 'click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.next();
      this.startTimer();
    });

    this.tabs.forEach((tab) => {
      on(tab, 'click', () => {
        const targetIdx = Number(tab.getAttribute('data-slide-target') || 0);
        this.goTo(targetIdx);
        this.startTimer();
      });
    });

    on(this.stage, 'mouseenter', () => {
      this.isHovering = true;
      this.stopTimer();
    });
    on(this.stage, 'mouseleave', () => {
      this.isHovering = false;
      this.startTimer();
    });
    on(this.stage, 'focusin', () => {
      this.isFocusInside = true;
      this.stopTimer();
    });
    on(this.stage, 'focusout', (e) => {
      if (!this.stage.contains(e.relatedTarget)) {
        this.isFocusInside = false;
        this.startTimer();
      }
    });
    on(this.stage, 'keydown', (e) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.prev();
        this.startTimer();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.next();
        this.startTimer();
      }
    });

    on(this.stage, 'click', (e) => {
      const catLink = e.target.closest('[data-hero-filter]');
      if (catLink) {
        if (!document.getElementById('productGrid')) return;
        e.preventDefault();
        e.stopPropagation();
        const catKey = catLink.getAttribute('data-hero-filter') || 'all';
        const targetBtn = document.querySelector(`.category-filter-wrap .filter-btn[data-filter="${escapeCssSelectorValue(catKey)}"]`);
        const activeBtn = (targetBtn && !targetBtn.hidden) ? targetBtn : document.querySelector('.category-filter-wrap .filter-btn[data-filter="all"]');
        if (activeBtn) {
          document.querySelectorAll('.category-filter-wrap .filter-btn').forEach(b => b.classList.remove('active'));
          activeBtn.classList.add('active');
          applyCategoryFilter();
          setActiveDesktopNav(activeBtn === targetBtn ? catKey : 'shop');
        }
        const shopEl = document.getElementById('shop');
        if (shopEl) shopEl.scrollIntoView({ behavior: 'smooth' });
        return;
      }

      if (this.didDrag || e.target.closest('button, a')) return;
      const slide = e.target.closest('.hero-slide[data-sku]');
      if (slide) {
        const sku = slide.getAttribute('data-sku');
        if (sku && typeof openQuickView === 'function') {
          openQuickView(sku, true, slide);
        }
      }
    });

    let touchStartX = 0;
    let touchStartY = 0;
    on(this.viewport, 'touchstart', (e) => {
      if (!e.touches || e.touches.length === 0) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      this.didDrag = false;
      this.stopTimer();
    }, { passive: true });

    on(this.viewport, 'touchend', (e) => {
      if (!e.changedTouches || e.changedTouches.length === 0) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        this.didDrag = true;
        if (dx < 0) this.next();
        else this.prev();
        setTimeout(() => { this.didDrag = false; }, 120);
      }
      this.startTimer();
    }, { passive: true });

    this.slides.forEach((slide) => {
      const img = slide.querySelector('img.hero-slide-image');
      if (!img) return;
      on(img, 'error', () => {
        const fallback = img.getAttribute('data-fallback-src');
        if (fallback && img.dataset.fallbackApplied !== '1') {
          img.dataset.fallbackApplied = '1';
          img.src = fallback;
        }
      });
    });

    on(document, 'visibilitychange', () => {
      if (document.hidden) this.stopTimer();
      else this.startTimer();
    });
  }

  destroy() {
    this.stopTimer();
    this._cleanups.forEach(fn => fn());
    this._cleanups = [];
  }
}

let heroSliderInstance = null;
function initHeroCategorySlider() {
  const stageEl = document.getElementById('heroSliderStage');
  if (!stageEl) return;
  if (heroSliderInstance) heroSliderInstance.destroy();
  heroSliderInstance = new HeroCategorySlider(stageEl);
}

const HERO_SHORT_TAB_LABELS = {
  pendants: 'Pendants',
  earrings: 'Earrings',
  rings: 'Rings',
  bracelets: 'Bracelets'
};

function renderHeroCategorySlider(formattedProducts = []) {
  const stageEl = document.getElementById('heroSliderStage');
  const trackEl = document.getElementById('heroSliderTrack');
  const tabsEl = document.getElementById('heroSliderTabs');
  const counterEl = document.getElementById('heroSliderCounter');
  if (!stageEl || !trackEl || !tabsEl) return;

  const list = Array.isArray(formattedProducts) ? formattedProducts : [];
  if (list.length === 0) return;

  const preferredOrder = ['pendants', 'earrings', 'bracelets', 'rings'];
  const discoveredKeys = Array.from(new Set(list.map(p => p.categoryKey).filter(Boolean)));
  const orderedKeys = [
    ...preferredOrder.filter(k => discoveredKeys.includes(k)),
    ...discoveredKeys.filter(k => !preferredOrder.includes(k))
  ];

  const slidesData = [];
  const usedSkus = new Set();

  // Pick one standout in-stock (or active) product per active category
  orderedKeys.forEach((catKey) => {
    const inStockPick = list.find(p => p.categoryKey === catKey && !p.isOutOfStock && !usedSkus.has(p.sku));
    const pick = inStockPick || list.find(p => p.categoryKey === catKey && !usedSkus.has(p.sku));
    if (pick) {
      usedSkus.add(pick.sku);
      slidesData.push(pick);
    }
  });

  // If fewer than 3 categories exist, fill extra slides from other categories/items up to 4
  if (slidesData.length < 3) {
    for (const item of list) {
      if (slidesData.length >= 4) break;
      if (!usedSkus.has(item.sku) && !item.isOutOfStock) {
        usedSkus.add(item.sku);
        slidesData.push(item);
      }
    }
  }

  if (slidesData.length === 0) return;

  trackEl.innerHTML = slidesData.map((prod, idx) => {
    const imgUrl = optimizeDriveImageUrl((prod.images && prod.images[0]) || prod.img, 900);
    const fallbackUrl = prod.fallbackImg || CATEGORY_FALLBACKS[prod.categoryKey] || CATEGORY_FALLBACKS.default;
    const priceHtml = `<span class="hero-slide-price">₹${Number(prod.finalPrice || 0).toLocaleString('en-IN')}</span>`
      + (Number(prod.mrp) > Number(prod.finalPrice) ? `<span class="hero-slide-mrp">MRP ₹${Number(prod.mrp).toLocaleString('en-IN')}</span>` : '');

    return `
      <article class="hero-slide${idx === 0 ? ' is-active' : ''}" data-cat="${escapeHTML(prod.categoryKey)}" data-sku="${escapeHTML(prod.sku)}" data-slug="${escapeHTML(prod.slug)}" data-slide-index="${idx}">
        <div class="hero-slide-media">
          <img src="${escapeHTML(imgUrl)}" data-fallback-src="${escapeHTML(fallbackUrl)}" alt="${escapeHTML(prod.imageAlt || prod.name)}" class="hero-slide-image" loading="eager" ${idx === 0 ? 'fetchpriority="high"' : ''} referrerPolicy="no-referrer" />
          <div class="hero-slide-scrim" aria-hidden="true"></div>
        </div>
        <div class="hero-slide-overlay">
          <span class="hero-slide-category">${escapeHTML(prod.category)}</span>
          <div class="hero-slide-bottom">
            <div class="hero-slide-meta">
              <h2 class="hero-slide-title">${escapeHTML(prod.name)}</h2>
              <p class="hero-slide-sub">${priceHtml}</p>
            </div>
            <a href="/?category=${encodeURIComponent(prod.categoryKey)}#shop" class="hero-slide-cta" data-hero-filter="${escapeHTML(prod.categoryKey)}">Shop Category <span aria-hidden="true">→</span></a>
          </div>
        </div>
      </article>
    `;
  }).join('');

  tabsEl.innerHTML = slidesData.map((prod, idx) => {
    const shortLabel = HERO_SHORT_TAB_LABELS[prod.categoryKey] || prod.category;
    return `<button type="button" class="hero-slider-tab${idx === 0 ? ' is-active' : ''}" role="tab" aria-selected="${idx === 0 ? 'true' : 'false'}" data-slide-target="${idx}">${escapeHTML(shortLabel)}</button>`;
  }).join('');

  if (counterEl) {
    counterEl.textContent = `01 / ${String(slidesData.length).padStart(2, '0')}`;
  }

  initHeroCategorySlider();
}

initHeroCategorySlider();

// Global Store of Loaded Products for Quick View, SEO & Filtering
let loadedProductsMap = new Map();
let loadedProductsBySlugMap = new Map();
let allCatalogProductsMap = new Map();
let inactiveProductsBySlugMap = new Map();
let currentQuickViewProduct = null;
let currentQuickViewQty = 1;
let preQuickViewUrl = '/';

function escapeCssSelectorValue(val) {
  const str = String(val || '');
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(str);
  }
  return str.replace(/([ #;?%&,.+*~':"!^$[\]()=>|/@])/g, '\\$1');
}

function getProductMaxQty(product) {
  if (!product || product.isOutOfStock || product.isActive === false) return 0;
  const stock = Number(product.currentStockNum);
  if (Number.isFinite(stock) && stock > 0) {
    return Math.min(Math.floor(stock), 20);
  }
  return 20;
}

window.getPanoojaCatalogItem = function(skuOrId) {
  if (!skuOrId) return null;
  const raw = String(skuOrId).trim();
  const upper = raw.toUpperCase();
  return loadedProductsMap.get(raw) || loadedProductsMap.get(upper) || allCatalogProductsMap.get(upper) || null;
};

// Helper to normalize strings into URL-safe slugs
function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Default Storefront SEO Metadata (reverted on closing quick view & dynamically kept in sync with live categories)
const DEFAULT_SEO = {
  title: 'PANOOJA — Waterproof & Anti-Tarnish Jewellery India | Earrings, Pendants & Chains',
  description: 'Shop waterproof, anti-tarnish everyday jewellery at PANOOJA India. 304/316 L stainless steel earrings, pendants & chains with free shipping over ₹799.',
  canonical: 'https://www.panooja.com/',
  ogType: 'website',
  ogTitle: 'PANOOJA — Waterproof & Anti-Tarnish Jewellery India',
  ogDescription: 'Shop waterproof, anti-tarnish everyday jewellery at PANOOJA India. 304/316 L stainless steel earrings, pendants & chains with free shipping over ₹799.',
  ogImage: 'https://www.panooja.com/og-image.jpg',
  ogUrl: 'https://www.panooja.com/'
};

function normalizeSeoCategoryCopy(text, categoryKey) {
  let out = String(text || '').trim();
  if (!out) return '';
  if (categoryKey === 'pendants') {
    out = out
      .replace(/Anti-Tarnish Necklaces?\b/gi, 'Anti-Tarnish Pendants & Chains')
      .replace(/\bNecklaces\b/g, 'Pendants & Chains')
      .replace(/\bnecklaces\b/g, 'pendants & chains');
  }
  return out;
}

function updateHomepageSeoFromLiveCategories(activeCategoryKeys) {
  const activeLabels = CATEGORY_NAV_CONFIG
    .filter(c => activeCategoryKeys.includes(c.key))
    .map(c => c.label);
  const categoryListText = activeLabels.length > 0 ? activeLabels.join(', ') : 'Jewellery';
  const categoryListLower = activeLabels.length > 0 ? activeLabels.join(', ').toLowerCase() : 'everyday jewellery';

  DEFAULT_SEO.title = `PANOOJA — Waterproof & Anti-Tarnish Jewellery India | ${categoryListText}`;
  DEFAULT_SEO.description = `Shop waterproof, anti-tarnish everyday jewellery at PANOOJA India. 304/316 L stainless steel ${categoryListLower} with free shipping over ₹799.`;
  DEFAULT_SEO.ogDescription = DEFAULT_SEO.description;

  if (!document.body.classList.contains('quick-view-open')) {
    setPageMetadata(DEFAULT_SEO);
  }
}

function toAbsoluteSeoUrl(url) {
  if (!url) return DEFAULT_SEO.ogImage;
  const optimized = optimizeDriveImageUrl(url, 1000);
  return /^https?:\/\//i.test(optimized) ? optimized : `https://www.panooja.com/${String(optimized).replace(/^\//, '')}`;
}

function buildProductOfferSchema(productPrice, productUrl, isOutOfStock) {
  const numericPrice = Number(productPrice) || 0;
  const shippingFee = numericPrice >= 799 ? 0 : 79;
  return {
    '@type': 'Offer',
    'url': productUrl,
    'priceCurrency': 'INR',
    'price': numericPrice,
    'priceValidUntil': '2027-12-31',
    'itemCondition': 'https://schema.org/NewCondition',
    'availability': isOutOfStock ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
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
  };
}

// Keep a single semantic <h1> per view (product name in Quick View vs Hero headline on homepage)
function swapElementTag(el, newTagName) {
  if (!el || el.tagName.toLowerCase() === newTagName.toLowerCase()) return el;
  const replacement = document.createElement(newTagName);
  Array.from(el.attributes).forEach(attr => replacement.setAttribute(attr.name, attr.value));
  replacement.innerHTML = el.innerHTML;
  el.parentNode.replaceChild(replacement, el);
  return replacement;
}

function setDocumentH1Mode(isProductView) {
  const heroHeading = document.getElementById('heroHeadline');
  const qvHeading = document.getElementById('quickViewTitle');
  if (isProductView) {
    swapElementTag(heroHeading, 'h2');
    swapElementTag(qvHeading, 'h1');
  } else {
    swapElementTag(heroHeading, 'h1');
    swapElementTag(qvHeading, 'h2');
  }
}

// Set or update dynamic SEO meta tags on document head
function setPageMetadata(seo) {
  if (seo.title) document.title = seo.title;

  const setMeta = (attr, key, content) => {
    let el = document.querySelector(`meta[${attr}="${key}"]`);
    if (!el && content) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    if (el) {
      el.setAttribute('content', content || '');
    }
  };

  // Standard Meta Tags
  setMeta('name', 'description', seo.description || DEFAULT_SEO.description);

  // Canonical Link
  let canonicalEl = document.querySelector('link[rel="canonical"]');
  if (!canonicalEl) {
    canonicalEl = document.createElement('link');
    canonicalEl.setAttribute('rel', 'canonical');
    document.head.appendChild(canonicalEl);
  }
  canonicalEl.setAttribute('href', seo.canonical || DEFAULT_SEO.canonical);

  // Open Graph Tags
  setMeta('property', 'og:type', seo.ogType || (seo.isProduct ? 'product' : 'website'));
  setMeta('property', 'og:title', seo.ogTitle || seo.title || DEFAULT_SEO.ogTitle);
  setMeta('property', 'og:description', seo.ogDescription || seo.description || DEFAULT_SEO.ogDescription);
  setMeta('property', 'og:image', seo.ogImage || DEFAULT_SEO.ogImage);
  setMeta('property', 'og:url', seo.ogUrl || seo.canonical || DEFAULT_SEO.ogUrl);

  // Twitter Cards
  setMeta('name', 'twitter:title', seo.ogTitle || seo.title || DEFAULT_SEO.ogTitle);
  setMeta('name', 'twitter:description', seo.ogDescription || seo.description || DEFAULT_SEO.ogDescription);
  setMeta('name', 'twitter:image', seo.ogImage || DEFAULT_SEO.ogImage);
}

function restoreDefaultMetadata() {
  setDocumentH1Mode(false);
  setPageMetadata(DEFAULT_SEO);
  const serverSchema = document.getElementById('serverProductSchema');
  if (serverSchema) serverSchema.remove();
  const activeSchema = document.getElementById('activeProductSchema');
  if (activeSchema) activeSchema.remove();
}

function setProductMetadata(product) {
  if (!product) return;
  const productCanonical = `https://www.panooja.com/product/${product.slug}`;
  const rawImg = (product.images && product.images.length > 0) ? product.images[0] : product.img;
  const firstImage = toAbsoluteSeoUrl(rawImg);

  setPageMetadata({
    isProduct: true,
    title: product.seoTitle || `${product.name} | Anti-Tarnish Jewellery — PANOOJA`,
    description: product.seoDescription || product.desc || DEFAULT_SEO.description,
    canonical: productCanonical,
    ogType: 'product',
    ogTitle: product.seoTitle || product.name,
    ogDescription: product.seoDescription || product.desc,
    ogImage: firstImage,
    ogUrl: productCanonical
  });

  setProductActiveSchema(product);
}

function setProductActiveSchema(product) {
  const existingServerSchema = document.getElementById('serverProductSchema');
  if (existingServerSchema) existingServerSchema.remove();
  const existing = document.getElementById('activeProductSchema');
  if (existing) existing.remove();
  if (!product) return;

  const productUrl = `https://www.panooja.com/product/${product.slug}`;
  const imageList = (product.images && product.images.length > 0 ? product.images : [product.img]).map(toAbsoluteSeoUrl);

  const productSchema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${productUrl}#product`,
    'url': productUrl,
    'name': product.name,
    'sku': product.sku,
    'description': product.seoDescription || product.desc,
    'image': imageList,
    'category': product.category,
    // Steel grade from the sheet's "Material & Finish" (same rule as the server-rendered schema)
    'material': /316\s*L/i.test(((product.specs || []).find(s => s.label === 'Material & Finish') || {}).value || '')
      ? '316L Stainless Steel' : '304L Stainless Steel',
    'brand': {
      '@type': 'Brand',
      'name': 'PANOOJA'
    },
    'offers': buildProductOfferSchema(product.finalPrice, productUrl, product.isOutOfStock)
  };

  const script = document.createElement('script');
  script.id = 'activeProductSchema';
  script.type = 'application/ld+json';
  script.textContent = JSON.stringify(productSchema);
  document.head.appendChild(script);
}

function findProductBySlugOrSku(query) {
  if (!query) return null;
  const q = String(query).toLowerCase().trim().replace(/^\/product\//, '').replace(/^\//, '');
  if (loadedProductsBySlugMap.has(q)) {
    return loadedProductsBySlugMap.get(q);
  }
  for (const p of loadedProductsMap.values()) {
    if ((p.slug && p.slug.toLowerCase() === q) || (p.sku && p.sku.toLowerCase() === q)) {
      return p;
    }
  }
  return null;
}

// Split a cell that holds several image links (newline, comma or space separated)
function splitImageLinks(raw) {
  return String(raw || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
}

// Collect all non-empty, unique image URLs from the Google Sheet columns:
// Direct Image URL (Auto), Direct Image URL 2 (Auto), Direct Image URL 3 (Auto), Direct Image URL 4 (Auto)
function extractProductImages(item, categoryKey) {
  const directCols = [
    item['Direct Image URL (Auto)'],
    item['Direct Image URL 2 (Auto)'],
    item['Direct Image URL 3 (Auto)'],
    item['Direct Image URL 4 (Auto)'],
    item['Direct Image URL'],
    item['Direct Image URL 2'],
    item['Direct Image URL 3'],
    item['Direct Image URL 4'],
    item['Google Drive Share Link'],
    item['Drive Link 2'],
    item['Drive Link 3'],
    item['Drive Link 4'],
    // Photo 5 onwards: one cell holding several links (one per line or comma-separated)
    ...splitImageLinks(item['More Image Links (Auto)'] || item['More Image Links'])
  ];

  const collected = [];
  const seen = new Set();

  directCols.forEach(raw => {
    if (!raw) return;
    const url = normalizeDriveUrl(raw);
    if (!url) return;

    if (!seen.has(url)) {
      seen.add(url);
      collected.push(url);
    }
  });

  // If the sheet has real images, return them
  if (collected.length > 0) {
    return collected;
  }

  // When no image is provided, use single genuine category fallback image
  const fallback = CATEGORY_FALLBACKS[categoryKey] || CATEGORY_FALLBACKS.default;
  return [fallback];
}

// CSV Parser handling quotes, commas, and line breaks
function parseCSV(text) {
  const rows = [];
  let currentRow = [];
  let currentField = '';
  let insideQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentField += '"';
        i++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === ',' && !insideQuotes) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      if (char === '\r' && nextChar === '\n') i++;
      currentRow.push(currentField.trim());
      if (currentRow.some(field => field.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += char;
    }
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some(field => field.length > 0)) {
      rows.push(currentRow);
    }
  }
  return rows;
}

function escapeHTML(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getSheetField(item, ...keys) {
  if (!item) return '';
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(item, key) && item[key] !== undefined && item[key] !== null) {
      const val = String(item[key]).trim();
      if (val !== '') return val;
    }
  }
  const normalizedTargets = keys.map(k => k.toLowerCase().trim());
  for (const [k, v] of Object.entries(item)) {
    if (normalizedTargets.includes(k.toLowerCase().trim()) && v !== undefined && v !== null) {
      const val = String(v).trim();
      if (val !== '') return val;
    }
  }
  return '';
}

function normalizeCategory(cat) {
  const lower = (cat || '').toLowerCase().trim();
  if (lower.includes('earring')) return 'earrings';
  if (lower.includes('ring')) return 'rings';
  if (lower.includes('pendant') || lower.includes('necklace') || lower.includes('chain')) return 'pendants';
  if (lower.includes('bracelet') || lower.includes('kada') || lower.includes('bangle')) return 'bracelets';
  return lower.replace(/[^a-z0-9]/g, '-');
}

const CATEGORY_NAV_CONFIG = [
  { key: 'earrings', label: 'Earrings' },
  { key: 'rings', label: 'Rings' },
  { key: 'pendants', label: 'Pendants & Chains' },
  { key: 'bracelets', label: 'Kadas & Bracelets' }
];

function getDisplayCategoryLabel(rawCat, categoryKey) {
  const key = categoryKey || normalizeCategory(rawCat);
  const found = CATEGORY_NAV_CONFIG.find(c => c.key === key);
  if (found) return found.label;
  return rawCat || 'Jewellery';
}

// Render live category links in Desktop & Mobile Headers (only categories with active products)
function renderHeaderCategoryLinks(activeKeys) {
  const keysList = Array.isArray(activeKeys) ? activeKeys : [];
  const items = CATEGORY_NAV_CONFIG.filter(c => keysList.includes(c.key));
  const isHomeCatalog = Boolean(document.getElementById('productGrid'));

  const desktopWrap = document.getElementById('navLiveCategories');
  if (desktopWrap) {
    desktopWrap.innerHTML = items.map(c =>
      `<a href="/?category=${encodeURIComponent(c.key)}#shop" data-cat-nav="${escapeHTML(c.key)}" class="nav-cat-link">${escapeHTML(c.label)}</a>`
    ).join('');
  }

  const mobileWrap = document.getElementById('mobileLiveCategories');
  if (mobileWrap) {
    mobileWrap.innerHTML = items.map(c =>
      `<a href="/?category=${encodeURIComponent(c.key)}#shop" data-cat-nav="${escapeHTML(c.key)}" class="mobile-menu-link">${escapeHTML(c.label)}</a>`
    ).join('');
  }

  document.querySelectorAll('[data-cat-nav]').forEach(link => {
    link.addEventListener('click', (e) => {
      if (!isHomeCatalog) return;
      e.preventDefault();
      const targetKey = link.getAttribute('data-cat-nav');
      closeMobileMenu(false);
      if (document.body.classList.contains('quick-view-open')) {
        closeQuickView(true);
      }
      const targetBtn = document.querySelector(`.category-filter-wrap .filter-btn[data-filter="${escapeCssSelectorValue(targetKey)}"]`);
      if (targetBtn) {
        document.querySelectorAll('.category-filter-wrap .filter-btn').forEach(b => b.classList.remove('active'));
        targetBtn.classList.add('active');
        applyCategoryFilter();
        setActiveDesktopNav(targetKey);
      }
      const shopSection = document.getElementById('shop');
      if (shopSection) shopSection.scrollIntoView({ behavior: 'smooth' });
    });
  });
}

// =============================================================
// WISHLIST, INTENT SEARCH, BUDGET FILTERS & DISCOVERY STATE
// =============================================================
const WISHLIST_STORAGE_KEY = 'panooja_wishlist';
function loadSavedWishlistSet() {
  try {
    const raw = JSON.parse(localStorage.getItem(WISHLIST_STORAGE_KEY));
    return new Set(Array.isArray(raw) ? raw.map(s => String(s).toUpperCase().trim()).filter(Boolean) : []);
  } catch (e) {
    return new Set();
  }
}
const wishlistSkus = loadSavedWishlistSet();

const catalogViewState = {
  search: '',
  priceFilter: 'all',
  savedOnly: false,
  sort: 'featured'
};

function saveWishlistToStorage() {
  try {
    localStorage.setItem(WISHLIST_STORAGE_KEY, JSON.stringify(Array.from(wishlistSkus)));
  } catch (e) {}
}

function syncWishlistButtonsUI() {
  const savedCount = wishlistSkus.size;
  const savedCountEl = document.getElementById('savedWishlistCount');
  if (savedCountEl) savedCountEl.textContent = String(savedCount);

  const drawerCountEl = document.getElementById('drawerWishlistCount');
  if (drawerCountEl) drawerCountEl.textContent = String(savedCount);

  document.querySelectorAll('.js-wishlist-badge-mirror').forEach(badge => {
    badge.textContent = String(savedCount);
    badge.style.display = savedCount > 0 ? 'inline-flex' : 'none';
  });

  document.querySelectorAll('.js-wishlist-inline-count').forEach(el => {
    el.textContent = String(savedCount);
  });

  const wishLabel = savedCount === 1 ? 'Wishlist, 1 saved item' : `Wishlist, ${savedCount} saved items`;
  ['navWishlistBtn', 'navWishlistLink'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.setAttribute('aria-label', wishLabel);
  });

  document.querySelectorAll('.wishlist-heart-btn[data-sku]').forEach(btn => {
    const sku = String(btn.getAttribute('data-sku') || '').toUpperCase().trim();
    const isSaved = wishlistSkus.has(sku);
    btn.classList.toggle('is-saved', isSaved);
    btn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
    btn.setAttribute('aria-label', isSaved ? 'Remove from wishlist' : 'Save to wishlist');
    const svg = btn.querySelector('svg');
    if (svg) svg.setAttribute('fill', isSaved ? 'currentColor' : 'none');
  });

  const qvWishBtn = document.getElementById('quickViewWishlistBtn');
  if (qvWishBtn && currentQuickViewProduct) {
    const isSaved = wishlistSkus.has(String(currentQuickViewProduct.sku || '').toUpperCase().trim());
    qvWishBtn.classList.toggle('is-saved', isSaved);
    qvWishBtn.setAttribute('aria-pressed', isSaved ? 'true' : 'false');
    const heartSpan = qvWishBtn.querySelector('.qv-wishlist-heart');
    const labelSpan = document.getElementById('quickViewWishlistLabel');
    if (heartSpan) heartSpan.innerHTML = isSaved ? '&#9829;' : '&#9825;';
    if (labelSpan) labelSpan.textContent = isSaved ? 'Saved' : 'Save';
  }
}

function renderWishlistDrawer() {
  const container = document.getElementById('drawerWishlistItems');
  const emptyState = document.getElementById('drawerWishlistEmpty');
  const footer = document.getElementById('drawerWishlistFooter');
  if (!container || !emptyState || !footer) return;

  const skus = Array.from(wishlistSkus);
  if (skus.length === 0) {
    container.innerHTML = '';
    container.style.display = 'none';
    emptyState.style.display = 'flex';
    footer.style.display = 'none';
    return;
  }

  container.style.display = 'block';
  emptyState.style.display = 'none';
  footer.style.display = 'flex';

  const resolvedProducts = skus
    .map(sku => loadedProductsMap.get(sku) || allCatalogProductsMap.get(sku))
    .filter(Boolean);

  if (resolvedProducts.length === 0 && loadedProductsMap.size === 0) {
    container.innerHTML = `<div class="drawer-item"><div class="drawer-item-info"><p class="drawer-item-price">Loading your saved pieces...</p></div></div>`;
    return;
  }

  if (resolvedProducts.length === 0) {
    container.innerHTML = `<div class="drawer-item"><div class="drawer-item-info"><p class="drawer-item-price">Saved pieces are currently unavailable.</p></div></div>`;
    return;
  }

  container.innerHTML = resolvedProducts.map(prod => {
    const imgSrc = optimizeDriveImageUrl((prod.images && prod.images[0]) || prod.img || prod.fallbackImg, 240);
    const priceText = `₹${Number(prod.finalPrice || 0).toLocaleString('en-IN')}`;
    const moveAction = prod.isOutOfStock
      ? `<button type="button" class="button button-disabled wishlist-move-btn" disabled>Out of Stock</button>`
      : `<button type="button" class="button button-primary wishlist-move-btn" data-wishlist-add="${escapeHTML(prod.sku)}">Add to Cart</button>`;

    return `
      <div class="drawer-item" data-wishlist-sku="${escapeHTML(prod.sku)}">
        <img src="${escapeHTML(imgSrc)}" data-fallback-src="${escapeHTML(prod.fallbackImg || '/shell-pearl-pendant.webp')}" alt="${escapeHTML(prod.name)}" class="drawer-item-img wishlist-qv-trigger" data-sku="${escapeHTML(prod.sku)}" loading="lazy" referrerPolicy="no-referrer" />
        <div class="drawer-item-info">
          <h4 class="drawer-item-title wishlist-qv-trigger" data-sku="${escapeHTML(prod.sku)}">${escapeHTML(prod.name)}</h4>
          <p class="drawer-item-price">${escapeHTML(priceText)}</p>
          <div class="drawer-item-controls">
            ${moveAction}
            <button type="button" class="drawer-remove-btn" data-wishlist-remove="${escapeHTML(prod.sku)}">Remove</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

function closeWishlistDrawer(options = {}) {
  const drawer = document.getElementById('wishlistDrawer');
  document.body.classList.remove('wishlist-open');
  if (drawer) {
    PanoojaDialog.close(drawer, { restoreFocus: options.restoreFocus !== false });
  }
}

function openWishlistDrawer(triggerEl = null) {
  const drawer = document.getElementById('wishlistDrawer');
  if (!drawer) return;
  renderWishlistDrawer();
  document.body.classList.add('wishlist-open');
  PanoojaDialog.open(drawer, triggerEl, () => closeWishlistDrawer());
}

function toggleWishlistSku(rawSku) {
  const sku = String(rawSku || '').toUpperCase().trim();
  if (!sku) return;
  if (wishlistSkus.has(sku)) {
    wishlistSkus.delete(sku);
  } else {
    wishlistSkus.add(sku);
  }
  saveWishlistToStorage();
  syncWishlistButtonsUI();
  renderWishlistDrawer();
  if (catalogViewState.savedOnly) {
    applyCategoryFilter();
  }
}

function selectShopFilterAndScroll({ category = null, priceFilter = null, savedOnly = null, search = null, scroll = true } = {}) {
  if (category !== null) {
    const targetBtn = document.querySelector(`.category-filter-wrap .filter-btn[data-filter="${escapeCssSelectorValue(category)}"]`);
    const resolvedBtn = (targetBtn && !targetBtn.hidden) ? targetBtn : document.querySelector('.category-filter-wrap .filter-btn[data-filter="all"]');
    if (resolvedBtn) {
      document.querySelectorAll('.category-filter-wrap .filter-btn').forEach(b => b.classList.remove('active'));
      resolvedBtn.classList.add('active');
      const resolvedKey = resolvedBtn.getAttribute('data-filter');
      setActiveDesktopNav(resolvedKey && resolvedKey !== 'all' ? resolvedKey : 'shop');
    }
  }
  if (priceFilter !== null) {
    catalogViewState.priceFilter = priceFilter;
    document.querySelectorAll('.price-chip[data-price-filter]').forEach(c => {
      c.classList.toggle('is-active', c.getAttribute('data-price-filter') === priceFilter);
    });
  }
  if (savedOnly !== null) {
    catalogViewState.savedOnly = Boolean(savedOnly);
    const savedBtn = document.getElementById('savedFilterBtn');
    if (savedBtn) {
      savedBtn.classList.toggle('is-active', catalogViewState.savedOnly);
      savedBtn.setAttribute('aria-pressed', catalogViewState.savedOnly ? 'true' : 'false');
    }
  }
  if (search !== null) {
    catalogViewState.search = String(search).trim();
    const catInput = document.getElementById('catalogSearchInput');
    const clearBtn = document.getElementById('catalogSearchClear');
    if (catInput && catInput.value !== catalogViewState.search) catInput.value = catalogViewState.search;
    if (clearBtn) clearBtn.hidden = catalogViewState.search.length === 0;
  }

  applyCategoryFilter();

  if (scroll) {
    const shopSection = document.getElementById('shop');
    if (shopSection) shopSection.scrollIntoView({ behavior: 'smooth' });
  }
}

function renderQuickDiscovery(formattedProducts = [], categoryCounts = new Map()) {
  const section = document.getElementById('quickDiscovery');
  const track = document.getElementById('quickDiscoveryTrack');
  const countEl = document.getElementById('quickDiscoveryCount');
  if (!section || !track) return;

  const list = Array.isArray(formattedProducts) ? formattedProducts : [];
  if (list.length === 0) return;

  const activeCategoryBtn = document.querySelector('.category-filter-wrap .filter-btn.active');
  const currentFilter = activeCategoryBtn ? activeCategoryBtn.getAttribute('data-filter') : 'all';

  if (countEl) {
    countEl.textContent = `${list.length} ${list.length === 1 ? 'Design' : 'Designs'} Ready to Dispatch`;
  }

  const tiles = [];
  const usedDiscoverySkus = new Set();
  tiles.push({
    type: 'cat',
    key: 'all',
    label: 'All Pieces',
    count: list.length,
    img: '/hero-editorial.jpg',
    fallback: '/pendants-editorial.jpg',
    href: '/#shop',
    active: currentFilter === 'all' && catalogViewState.priceFilter === 'all' && !catalogViewState.savedOnly
  });

  CATEGORY_NAV_CONFIG.forEach((cat) => {
    const count = categoryCounts.get(cat.key) || 0;
    if (count <= 0) return;
    const matchProd = list.find(p => p.categoryKey === cat.key && !p.isOutOfStock) || list.find(p => p.categoryKey === cat.key);
    if (matchProd && matchProd.sku) usedDiscoverySkus.add(matchProd.sku);
    const thumb = matchProd && matchProd.images && matchProd.images[0]
      ? optimizeDriveImageUrl(matchProd.images[0], 300)
      : (CATEGORY_FALLBACKS[cat.key] || CATEGORY_FALLBACKS.default);
    const shortName = HERO_SHORT_TAB_LABELS[cat.key] || cat.label;
    tiles.push({
      type: 'cat',
      key: cat.key,
      label: shortName,
      count,
      img: thumb,
      fallback: CATEGORY_FALLBACKS[cat.key] || '/hero-editorial.jpg',
      href: `/?category=${encodeURIComponent(cat.key)}#shop`,
      active: currentFilter === cat.key && !catalogViewState.savedOnly
    });
  });

  const under450Count = list.filter(p => Number(p.finalPrice) > 0 && Number(p.finalPrice) < 450).length;
  if (under450Count > 0) {
    const budgetProd = list.find(p => Number(p.finalPrice) > 0 && Number(p.finalPrice) < 450 && !p.isOutOfStock && !usedDiscoverySkus.has(p.sku))
      || list.find(p => Number(p.finalPrice) > 0 && Number(p.finalPrice) < 450 && !p.isOutOfStock)
      || list[0];
    tiles.push({
      type: 'price',
      key: 'under450',
      label: 'Under ₹450',
      count: under450Count,
      img: budgetProd && budgetProd.images && budgetProd.images[0]
        ? optimizeDriveImageUrl(budgetProd.images[0], 300)
        : '/earrings-editorial.jpg',
      fallback: '/earrings-editorial.jpg',
      href: '/#shop',
      active: catalogViewState.priceFilter === 'under450'
    });
  }

  track.innerHTML = tiles.map(t => {
    const dataAttr = t.type === 'cat' ? `data-quick-cat="${escapeHTML(t.key)}"` : `data-quick-price="${escapeHTML(t.key)}"`;
    return `
      <a href="${escapeHTML(t.href)}" class="quick-disc-item${t.active ? ' is-active' : ''}" ${dataAttr}>
        <span class="quick-disc-thumb">
          <img src="${escapeHTML(t.img)}" data-fallback-src="${escapeHTML(t.fallback)}" alt="${escapeHTML(t.label)}" width="120" height="120" loading="eager" referrerPolicy="no-referrer" />
          <span class="quick-disc-badge">${t.count}</span>
        </span>
        <span class="quick-disc-label">${escapeHTML(t.label)}</span>
      </a>
    `;
  }).join('');

  track.querySelectorAll('img[data-fallback-src]').forEach(img => {
    img.addEventListener('error', () => {
      const fb = img.getAttribute('data-fallback-src');
      if (fb && img.dataset.fallbackApplied !== '1') {
        img.dataset.fallbackApplied = '1';
        img.src = fb;
      }
    });
  });
}

function syncShopShippingProgress() {
  const btn = document.getElementById('shopShippingNudge');
  if (!btn) return;
  const snap = typeof window.getPanoojaCartSnapshot === 'function'
    ? window.getPanoojaCartSnapshot()
    : { subtotal: 0, count: 0, freeShippingThreshold: 799 };
  const threshold = Number(snap.freeShippingThreshold) || 799;
  const subtotal = Number(snap.subtotal) || 0;
  if (subtotal >= threshold) {
    btn.textContent = `✓ Free ₹${threshold}+ Shipping Unlocked`;
    btn.classList.add('is-unlocked');
  } else if (subtotal > 0) {
    const remaining = Math.max(0, Math.ceil(threshold - subtotal));
    btn.textContent = `Add ₹${remaining} more for Free Shipping`;
    btn.classList.remove('is-unlocked');
  } else {
    btn.textContent = `Free Shipping on ₹${threshold}+ Orders`;
    btn.classList.remove('is-unlocked');
  }
}

function syncQuickViewPromoNudge() {
  const el = document.getElementById('quickViewPromoNudge');
  if (!el) return;
  const featured = typeof window.getFeaturedPublicOffer === 'function' ? window.getFeaturedPublicOffer() : null;
  if (!featured || !featured.code) {
    el.hidden = true;
    el.style.display = 'none';
    el.textContent = '';
    return;
  }
  const benefit = featured.discountType === 'percentage'
    ? `${featured.discountValue}% off`
    : featured.discountType === 'free_shipping'
      ? 'Free Shipping'
      : `₹${featured.discountValue} off`;
  const minText = Number(featured.minOrderValue) > 0
    ? ` on orders ₹${Number(featured.minOrderValue).toLocaleString('en-IN')}+`
    : '';
  el.innerHTML = `<span class="qv-promo-tag">OFFER</span> Use code <strong>${escapeHTML(featured.code)}</strong> at checkout for ${escapeHTML(benefit)}${escapeHTML(minText)}`;
  el.hidden = false;
  el.style.display = 'flex';
}

// Hide filter buttons and homepage category cards with 0 live products; number visible category cards 01, 02...
function updateCategoryVisibility(categoryCounts) {
  const buttons = document.querySelectorAll('.category-filter-wrap .filter-btn');
  let activeWasHidden = false;
  let totalActiveItems = 0;
  categoryCounts.forEach(v => { totalActiveItems += (Number(v) || 0); });

  buttons.forEach(btn => {
    const filter = btn.getAttribute('data-filter');
    const baseLabel = btn.getAttribute('data-base-label') || btn.textContent.trim();
    if (filter === 'all') {
      btn.hidden = false;
      btn.style.display = '';
      btn.textContent = totalActiveItems > 0 ? `${baseLabel} (${totalActiveItems})` : baseLabel;
      return;
    }
    const count = categoryCounts.get(filter) || 0;
    const hasItems = count > 0;
    btn.hidden = !hasItems;
    btn.style.display = hasItems ? '' : 'none';
    btn.textContent = hasItems ? `${baseLabel} (${count})` : baseLabel;
    if (!hasItems && btn.classList.contains('active')) {
      btn.classList.remove('active');
      activeWasHidden = true;
    }
  });

  if (activeWasHidden || !document.querySelector('.category-filter-wrap .filter-btn.active')) {
    const allBtn = document.querySelector('.category-filter-wrap .filter-btn[data-filter="all"]');
    if (allBtn) allBtn.classList.add('active');
  }

  const collectionsSection = document.getElementById('collections');
  const collectionGrid = collectionsSection ? collectionsSection.querySelector('.collection-grid') : null;
  const collectionCards = document.querySelectorAll('#collections .collection-card.category-trigger');
  let visibleCards = 0;

  collectionCards.forEach(card => {
    const target = card.getAttribute('data-filter-target');
    const count = categoryCounts.get(target) || 0;
    const hasItems = count > 0;
    card.hidden = !hasItems;
    card.style.display = hasItems ? '' : 'none';
    if (hasItems) {
      visibleCards++;
      const numSpan = card.querySelector('.collection-meta > span');
      if (numSpan) {
        numSpan.textContent = String(visibleCards).padStart(2, '0');
      }
    }
  });

  if (collectionsSection) {
    collectionsSection.style.display = visibleCards === 0 ? 'none' : '';
  }
  if (collectionGrid) {
    collectionGrid.classList.remove('collection-grid-single', 'collection-grid-compact');
    if (visibleCards === 1) {
      collectionGrid.classList.add('collection-grid-single');
    } else if (visibleCards > 1 && visibleCards < 4) {
      collectionGrid.classList.add('collection-grid-compact');
    }
  }

  const activeCategoryKeys = CATEGORY_NAV_CONFIG
    .filter(c => (categoryCounts.get(c.key) || 0) > 0)
    .map(c => c.key);
  try {
    sessionStorage.setItem('panooja_live_categories', JSON.stringify(activeCategoryKeys));
  } catch (e) {}
  renderHeaderCategoryLinks(activeCategoryKeys);
  updateHomepageSeoFromLiveCategories(activeCategoryKeys);
}

// Distinct Category Card Images (avoid repeating Hero, Story, Signature Collection & main product card thumbnails)
function updateCategoryCardImages(formattedProducts = []) {
  const list = Array.isArray(formattedProducts) ? formattedProducts : [];
  const earringsProd = list.find(p => p.categoryKey === 'earrings');
  const pendantsProd = list.find(p => p.categoryKey === 'pendants');

  document.querySelectorAll('#collections .collection-card[data-filter-target]').forEach(card => {
    if (card.hidden) return;
    const img = card.querySelector('img.card-image');
    if (!img) return;
    const target = card.getAttribute('data-filter-target') || '';
    const fallbackJpg = img.getAttribute('data-fallback-jpg') || '';

    let chosenUrl = fallbackJpg;
    if (!chosenUrl) {
      const catProd = target === 'earrings' ? earringsProd
        : target === 'pendants' ? pendantsProd
        : list.find(p => p.categoryKey === target);
      if (catProd && catProd.images && catProd.images.length > 0) {
        chosenUrl = catProd.images[1] || catProd.images[0];
      }
    }
    if (chosenUrl) {
      updatePictureWithUrl(img, chosenUrl, img.alt, fallbackJpg || CATEGORY_FALLBACKS.default);
    }
  });
}

// Render Signature Collection using distinct carousel angles from Hero, Categories & Story
function renderSignatureCollection(formattedProducts = []) {
  const section = document.getElementById('signatureCollection');
  const grid = document.getElementById('signatureGrid');
  if (!section || !grid) return;

  const activeCount = Array.isArray(formattedProducts) ? formattedProducts.length : 0;
  const list = Array.isArray(formattedProducts) ? formattedProducts.filter(p => !p.isOutOfStock) : [];
  // Hide Signature Collection when active catalog <= 6 SKUs to avoid repeating cards above #productGrid
  if (activeCount <= 6 || list.length < 2) {
    section.style.display = 'none';
    grid.innerHTML = '';
    return;
  }

  // Image Drive IDs reserved for Hero, Categories, and Story so Signature stays visually distinct
  const reservedTokens = new Set([
    '1EyLV4hb0UdJfLOEmig_GUEGTE8CcFrvn', // Hero editorial model
    '1QVDetfpMjHlneMRY5gWoLHC7ckkpf2lL', // Category Earrings editorial pair
    '1JbJe-Q9mcf27jyztiK2wDKySCTCahExD', // Category Pendants editorial flatlay
    '10RRujqC8YnajespS_a4soIk-5AIazAve'  // Story hand editorial
  ]);

  const isReserved = (url) => {
    if (!url) return true;
    for (const token of reservedTokens) {
      if (url.includes(token)) return true;
    }
    return false;
  };

  const picks = [];
  const usedUrls = new Set();

  // Prefer variety across live products, choosing a non-primary / non-reserved gallery angle
  for (const prod of list) {
    if (picks.length >= 4) break;
    const imgs = Array.isArray(prod.images) ? prod.images : [];
    // Prefer slide indices [2], [1], or last unused non-reserved angle before falling back to [0]
    const candidates = [
      ...imgs.slice(1).reverse(),
      ...imgs
    ].filter(u => u && !isReserved(u) && !usedUrls.has(u));

    // Specifically avoid reusing card 0's cover thumbnail when multiple slides exist
    const nonCover = candidates.find(u => u !== imgs[0]);
    const chosen = nonCover || candidates[0] || imgs[0] || prod.img;
    if (chosen) {
      usedUrls.add(chosen);
      picks.push({ product: prod, imageUrl: optimizeDriveImageUrl(chosen, 600) });
    }
  }

  if (picks.length < 2) {
    section.style.display = 'none';
    grid.innerHTML = '';
    return;
  }

  grid.classList.remove('signature-grid-2', 'signature-grid-3');
  if (picks.length === 2) grid.classList.add('signature-grid-2');
  else if (picks.length === 3) grid.classList.add('signature-grid-3');

  grid.innerHTML = picks.map(({ product, imageUrl }) => `
    <a href="/product/${escapeHTML(product.slug)}" class="signature-card reveal reveal-stagger quick-view-trigger" data-sku="${escapeHTML(product.sku)}" data-slug="${escapeHTML(product.slug)}">
      <div class="signature-img-wrap">
        <img src="${escapeHTML(imageUrl)}" alt="${escapeHTML(product.imageAlt)}" loading="lazy" referrerPolicy="no-referrer" data-fallback-src="${escapeHTML(product.fallbackImg)}" />
      </div>
      <div class="signature-info">
        <span class="signature-category">${escapeHTML(product.category)}</span>
        <h3>${escapeHTML(product.name)}</h3>
        <div class="signature-footer-row">
          <span class="signature-price">₹${Number(product.finalPrice || 0).toLocaleString('en-IN')}</span>
          <span class="signature-cta">View Piece →</span>
        </div>
      </div>
    </a>
  `).join('');

  grid.querySelectorAll('.signature-card').forEach((cardEl, idx) => {
    cardEl.style.setProperty('--stagger-index', String(idx));
  });

  section.style.display = '';
  observeRevealElements(grid);
}

// Category, Price, Search, Wishlist & Sort Filter Logic
function applyCategoryFilter() {
  const activeBtn = document.querySelector('.filter-btn.active');
  const filter = activeBtn ? activeBtn.getAttribute('data-filter') : 'all';
  const productCards = Array.from(document.querySelectorAll('.product-card'));
  const emptyMsg = document.getElementById('emptyCategoryMsg');
  const productGrid = document.getElementById('productGrid');
  const countEl = document.getElementById('shopVisibleCount');
  const resetBtn = document.getElementById('shopResetFiltersBtn');
  const query = catalogViewState.search.toLowerCase().trim();
  const priceMode = catalogViewState.priceFilter;
  const savedOnly = catalogViewState.savedOnly;
  const sortMode = catalogViewState.sort;

  // Sort visually using CSS order so carousel instances & state are untouched
  const sortedCards = productCards.slice().sort((a, b) => {
    if (sortMode === 'price-asc') {
      return (Number(a.getAttribute('data-price')) || 0) - (Number(b.getAttribute('data-price')) || 0);
    }
    if (sortMode === 'price-desc') {
      return (Number(b.getAttribute('data-price')) || 0) - (Number(a.getAttribute('data-price')) || 0);
    }
    return (Number(a.getAttribute('data-order-index')) || 0) - (Number(b.getAttribute('data-order-index')) || 0);
  });
  sortedCards.forEach((card, i) => {
    card.style.order = String(i);
  });

  let visibleCount = 0;
  productCards.forEach((card) => {
    const cardCategory = card.getAttribute('data-category');
    const cardPrice = Number(card.getAttribute('data-price')) || 0;
    const cardSku = String(card.getAttribute('data-sku') || '').toUpperCase().trim();
    const cardSearchText = (card.getAttribute('data-search') || '').toLowerCase();

    const matchesCategory = filter === 'all' || filter === cardCategory;
    const matchesPrice = priceMode === 'all'
      || (priceMode === 'under450' && cardPrice > 0 && cardPrice < 450)
      || (priceMode === '450plus' && cardPrice >= 450);
    const matchesSaved = !savedOnly || wishlistSkus.has(cardSku);
    const matchesSearch = !query || query.split(/\s+/).every(tok => cardSearchText.includes(tok));

    if (matchesCategory && matchesPrice && matchesSaved && matchesSearch) {
      card.style.display = 'flex';
      visibleCount++;
      card.style.transitionDelay = `${(visibleCount - 1) % 3 * 70}ms`;
      if (card.dataset.filterShown || window.scrollY > 120) {
        setTimeout(() => card.classList.add('visible'), 30);
      }
      card.dataset.filterShown = 'true';
    } else {
      card.style.display = 'none';
      card.classList.remove('visible');
    }
  });

  const hasCustomFilter = filter !== 'all' || priceMode !== 'all' || savedOnly || query.length > 0 || sortMode !== 'featured';
  if (countEl && productCards.length > 0) {
    countEl.textContent = `${visibleCount} of ${productCards.length} pieces`;
  }
  if (resetBtn) {
    resetBtn.hidden = !hasCustomFilter;
  }

  document.querySelectorAll('#quickDiscoveryTrack [data-quick-cat]').forEach(tile => {
    tile.classList.toggle('is-active', !savedOnly && priceMode === 'all' && tile.getAttribute('data-quick-cat') === filter);
  });
  document.querySelectorAll('#quickDiscoveryTrack [data-quick-price]').forEach(tile => {
    tile.classList.toggle('is-active', tile.getAttribute('data-quick-price') === priceMode);
  });

  if (emptyMsg) {
    emptyMsg.style.display = visibleCount === 0 ? 'block' : 'none';
    const firstP = emptyMsg.querySelector('p:first-child');
    if (firstP && visibleCount === 0) {
      if (savedOnly && wishlistSkus.size === 0) {
        firstP.textContent = 'No saved pieces yet — tap the heart icon on any design to bookmark it.';
      } else if (query) {
        firstP.textContent = `No jewellery matched "${catalogViewState.search}". Try clearing filters or searching another style.`;
      } else {
        firstP.textContent = 'No active pieces currently match these filters.';
      }
    }
  }
  if (productGrid) {
    if (visibleCount === 1) {
      productGrid.classList.add('single-item');
    } else {
      productGrid.classList.remove('single-item');
    }
  }
}

// Inject Schema.org JSON-LD for Products (individual Product schemas in @graph)
function injectProductSchema(products) {
  const existingSchema = document.getElementById('dynamicProductSchema');
  if (existingSchema) existingSchema.remove();

  const productGraph = products.map((item) => {
    const itemUrl = `https://www.panooja.com/product/${item.slug}`;
    const itemImages = (item.images && item.images.length > 0 ? item.images : [item.img]).map(toAbsoluteSeoUrl);
    return {
      '@type': 'Product',
      '@id': `${itemUrl}#product`,
      'url': itemUrl,
      'name': item.name,
      'sku': item.sku,
      'description': item.seoDescription || item.desc || 'Waterproof and anti-tarnish 304L stainless steel jewellery by PANOOJA.',
      'image': itemImages,
      'category': item.category,
      'brand': {
        '@type': 'Brand',
        'name': 'PANOOJA'
      },
      'offers': buildProductOfferSchema(item.finalPrice, itemUrl, item.isOutOfStock)
    };
  });

  const schemaData = {
    '@context': 'https://schema.org',
    '@graph': productGraph
  };

  const script = document.createElement('script');
  script.id = 'dynamicProductSchema';
  script.type = 'application/ld+json';
  script.textContent = JSON.stringify(schemaData);
  document.head.appendChild(script);
}

function buildSpecsFromSheetRow(item) {
  const specs = [
    { label: 'Finish', value: getSheetField(item, 'Finish') },
    { label: 'Stones', value: getSheetField(item, 'Stones', 'Stone') },
    { label: 'Size', value: getSheetField(item, 'Size') },
    { label: 'Chain Length', value: getSheetField(item, 'Chain Length') },
    { label: 'Closure', value: getSheetField(item, 'Closure') },
    { label: 'Sold As', value: getSheetField(item, 'Sold As') },
    { label: 'Weight', value: getSheetField(item, 'Weight') }
  ].filter(s => s.value !== '');

  const seenLabels = new Set(specs.map(s => s.label.toLowerCase()));
  const finishVal = specs.find(s => s.label === 'Finish')?.value || '';

  const materialFinish = getSheetField(item, 'Material & Finish');
  if (materialFinish && materialFinish.toLowerCase() !== finishVal.toLowerCase()) {
    specs.push({ label: 'Material & Finish', value: materialFinish });
    seenLabels.add('material & finish');
  }

  const stylingOccasion = getSheetField(item, 'Styling / Occasion');
  if (stylingOccasion) {
    specs.push({ label: 'Styling / Occasion', value: stylingOccasion });
    seenLabels.add('styling / occasion');
  }

  const keyHighlights = getSheetField(item, 'Key Highlights');
  if (keyHighlights) {
    const segments = keyHighlights.split('|').map(s => s.trim()).filter(Boolean);
    const keyValuePairs = segments
      .map(seg => seg.match(/^([^:]{2,28}):\s*(.+)$/))
      .filter(Boolean);

    if (keyValuePairs.length > 0 && keyValuePairs.length === segments.length) {
      keyValuePairs.forEach(match => {
        const label = match[1].trim();
        const value = match[2].trim();
        if (label && value && !seenLabels.has(label.toLowerCase())) {
          specs.push({ label, value });
          seenLabels.add(label.toLowerCase());
        }
      });
    } else {
      specs.push({ label: 'Key Highlights', value: segments.join(' · ') });
    }
  }

  const careWarranty = getSheetField(item, 'Care & Warranty (Auto)', 'Care & Warranty');
  if (careWarranty) {
    specs.push({ label: 'Care & Warranty', value: careWarranty });
  }

  return specs;
}

function parseCatalogRows(csvData) {
  const parsedRows = parseCSV(csvData);
  if (!parsedRows || parsedRows.length < 2) return null;

  const headers = parsedRows[0].map(h => h.trim());
  const allRows = [];
  const activeFormatted = [];
  const categoryCounts = new Map();

  parsedRows.slice(1).forEach((row, index) => {
    const item = {};
    headers.forEach((h, i) => {
      item[h] = row[i] ? row[i].trim() : '';
    });

    const hasNameOrSku = (item['Product Name'] || item['SKU'] || '').trim().length > 0;
    if (!hasNameOrSku) return;

    const sku = (item['SKU'] || `PNJ-${index + 1}`).trim().toUpperCase();
    const name = (item['Product Name'] || 'PANOOJA Everyday Jewellery').trim();
    const rawCategory = item['Category'] || 'Jewellery';
    const categoryKey = normalizeCategory(rawCategory);
    const category = getDisplayCategoryLabel(rawCategory, categoryKey);
    const activeVal = (item['Active on Website (Yes/No)'] || item['Active on Website'] || '').trim().toLowerCase();
    const isActive = activeVal === 'yes';

    const rawShortDesc = getSheetField(item, 'Description');
    const shortDescLead = rawShortDesc.split(/\bKey Highlights:\s*/i)[0].trim();
    const shortDescDiffers = shortDescLead !== '' && shortDescLead.toLowerCase() !== name.toLowerCase();
    const cardDesc = shortDescDiffers ? shortDescLead : '';
    const longDesc = getSheetField(item, 'Description (long)', 'Description (Long)', 'Long Description');
    const materialFinish = getSheetField(item, 'Material & Finish');
    const stylingOccasion = getSheetField(item, 'Styling / Occasion');
    const keyHighlights = getSheetField(item, 'Key Highlights');

    let popupDesc = longDesc || (shortDescDiffers ? rawShortDesc.replace(/\bBullet\s+/g, '• ') : '');
    if (!popupDesc) {
      const descParts = [];
      if (materialFinish) descParts.push(`Crafted in ${materialFinish}.`);
      if (stylingOccasion) descParts.push(`Ideal for ${stylingOccasion}.`);
      if (!descParts.length && keyHighlights) {
        descParts.push(keyHighlights.replace(/\s*\|\s*/g, ' · '));
      }
      popupDesc = descParts.join(' ');
    }
    const desc = popupDesc;

    const specs = buildSpecsFromSheetRow(item);
    const offerTag = item['Offer Tag'] || '';
    const stockStatus = item['Stock Status (Auto)'] || 'In Stock';

    // Parse Current Stock numeric value; explicit "0" marks item out of stock even if status lags
    const rawCurrentStock = getSheetField(item, 'Current Stock (Auto)', 'Current Stock');
    const parsedStock = rawCurrentStock !== '' ? parseInt(rawCurrentStock.replace(/[^0-9]/g, ''), 10) : NaN;
    const currentStockNum = Number.isNaN(parsedStock) ? null : parsedStock;
    const isOutOfStock = stockStatus.toLowerCase().includes('out of stock') || (currentStockNum !== null && currentStockNum <= 0);
    const isLowStock = !isOutOfStock && stockStatus.toLowerCase().includes('low stock');
    const isUrgentStock = !isOutOfStock && currentStockNum !== null && currentStockNum >= 1 && currentStockNum <= 3;

    const rawSlug = (item['SEO URL Slug (Auto)'] || item['SEO URL Slug'] || item['Slug'] || '').trim().replace(/^\/product\//, '').replace(/^\//, '');
    const slug = rawSlug || slugify(name || sku);
    const rawSeoTitle = (item['SEO Title (Auto)'] || item['SEO Title'] || '').trim() || `${name} | Anti-Tarnish ${category} — PANOOJA`;
    const rawSeoDesc = (item['SEO Meta Description (Auto)'] || item['SEO Meta Description'] || '').trim() || popupDesc || `${name} — Waterproof, anti-tarnish 304L stainless steel ${category} by PANOOJA.`;
    const seoTitle = normalizeSeoCategoryCopy(rawSeoTitle, categoryKey);
    const seoDescription = normalizeSeoCategoryCopy(rawSeoDesc, categoryKey);
    const seoKeywords = (item['SEO Keywords (Auto)'] || item['SEO Keywords'] || '').trim();
    const rawImageAlt = (item['Image Alt Text (Auto)'] || item['Image Alt Text'] || '').trim() || `${name} — Anti-Tarnish Waterproof ${category} by PANOOJA`;
    const imageAlt = normalizeSeoCategoryCopy(rawImageAlt, categoryKey);
    const productUrl = `/product/${slug}`;

    const rawFinalPrice = getSheetField(item, 'Final Price (INR)', 'Price') || '0';
    const finalPriceNum = parseInt(rawFinalPrice.replace(/[^0-9]/g, ''), 10) || 0;
    const rawMRP = getSheetField(item, 'MRP (INR)', 'MRP');
    const mrpNum = parseInt(rawMRP.replace(/[^0-9]/g, ''), 10) || 0;

    const rawImages = extractProductImages(item, categoryKey);
    const cardImages = rawImages.map(u => optimizeDriveImageUrl(u, 600));
    const qvImages = rawImages.map(u => optimizeDriveImageUrl(u, 1200));
    const fallbackImg = CATEGORY_FALLBACKS[categoryKey] || CATEGORY_FALLBACKS.default;

    const productObj = {
      sku,
      slug,
      name,
      category,
      categoryKey,
      isActive,
      desc,
      cardDesc,
      popupDesc,
      specs,
      offerTag,
      stockStatus,
      isOutOfStock,
      isLowStock,
      isUrgentStock,
      currentStockNum,
      finalPrice: finalPriceNum,
      mrp: mrpNum,
      images: cardImages,
      qvImages,
      img: cardImages[0] || fallbackImg,
      fallbackImg,
      seoTitle,
      seoDescription,
      seoKeywords,
      imageAlt,
      url: productUrl
    };

    allRows.push(productObj);
    if (isActive) {
      categoryCounts.set(categoryKey, (categoryCounts.get(categoryKey) || 0) + 1);
      activeFormatted.push(productObj);
    }
  });

  return { allRows, activeFormatted, categoryCounts };
}

// Fetch and Render Live Products from Google Sheets
async function loadLiveProducts() {
  const productGrid = document.getElementById('productGrid');
  const emptyMsg = document.getElementById('emptyCategoryMsg');
  if (!productGrid) return;

  // Clear existing carousels
  activeCarousels.forEach(c => c.destroy());
  activeCarousels = [];

  // Render shimmer skeletons
  productGrid.innerHTML = `
    <div class="product-skeleton"></div>
    <div class="product-skeleton"></div>
    <div class="product-skeleton"></div>
  `;

  try {
    const cacheBustUrl = `${GOOGLE_SHEETS_CSV_URL}&_t=${Date.now()}`;
    const response = await fetch(cacheBustUrl, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP status ${response.status}`);
    
    const csvData = await response.text();
    const parsed = parseCatalogRows(csvData);
    if (!parsed) throw new Error('No rows in CSV');

    allCatalogProductsMap.clear();
    inactiveProductsBySlugMap.clear();
    loadedProductsMap.clear();
    loadedProductsBySlugMap.clear();

    parsed.allRows.forEach(p => {
      allCatalogProductsMap.set(p.sku, p);
      if (!p.isActive && p.slug) {
        inactiveProductsBySlugMap.set(p.slug.toLowerCase(), p);
        inactiveProductsBySlugMap.set(p.sku.toLowerCase(), p);
      }
    });

    const formattedProducts = parsed.activeFormatted;
    const categoryCounts = parsed.categoryCounts;

    if (formattedProducts.length === 0) {
      updateCategoryVisibility(new Map());
      productGrid.innerHTML = `
        <div class="empty-category-msg catalog-empty-state">
          <h3>No Active Products Available</h3>
          <p>Our catalogue is currently updating with fresh pieces. Please check back shortly.</p>
        </div>
      `;
      if (emptyMsg) emptyMsg.style.display = 'none';
      if (typeof window.reconcileCartWithCatalog === 'function') {
        window.reconcileCartWithCatalog(allCatalogProductsMap);
      }
      return;
    }

    if (emptyMsg) emptyMsg.style.display = 'none';
    productGrid.innerHTML = '';

    formattedProducts.forEach((productObj, idx) => {
      const {
        sku, slug, name, category, categoryKey, cardDesc, popupDesc, specs, offerTag,
        isOutOfStock, isLowStock, isUrgentStock, currentStockNum,
        finalPrice: finalPriceNum, mrp: mrpNum, images, fallbackImg, imageAlt
      } = productObj;

      loadedProductsMap.set(sku, productObj);
      if (slug) {
        loadedProductsBySlugMap.set(slug.toLowerCase(), productObj);
      }

      // Create Product Card DOM Element (staggered scroll-triggered reveal)
      const card = document.createElement('div');
      card.className = `product-card reveal ${isOutOfStock ? 'is-out-of-stock' : ''}`;
      card.setAttribute('data-category', categoryKey);
      card.setAttribute('data-sku', sku);
      card.setAttribute('data-slug', slug);

      // Badges
      let badgesHtml = '';
      if (offerTag && offerTag.toLowerCase() !== 'none' && offerTag.trim() !== '') {
        badgesHtml += `<span class="product-offer-badge">${escapeHTML(offerTag)}</span>`;
      }
      if (isOutOfStock) {
        badgesHtml += `<span class="product-stock-badge out-of-stock">Out of Stock</span>`;
      } else if (isUrgentStock) {
        badgesHtml += `<span class="product-stock-badge urgent-stock">Only ${currentStockNum} left!</span>`;
      } else if (isLowStock) {
        badgesHtml += `<span class="product-stock-badge low-stock">Low Stock</span>`;
      }

      // Build Carousel Slides HTML using Image Alt Text (Auto) — defer off-slide img src until navigation
      const slidesHtml = images.map((imgUrl, i) => {
        const slideAlt = i === 0 ? imageAlt : `${imageAlt} - Photo ${i + 1}`;
        const srcAttrs = i === 0
          ? `src="${escapeHTML(imgUrl)}" loading="lazy"`
          : `src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="${escapeHTML(imgUrl)}"`;
        return `
        <div class="carousel-slide">
          <img ${srcAttrs} alt="${escapeHTML(slideAlt)}" decoding="async" referrerPolicy="no-referrer" data-fallback-src="${escapeHTML(fallbackImg)}" />
        </div>
      `;
      }).join('');

      // Build Dot Indicators HTML
      const dotsHtml = images.length > 1 ? `
        <div class="carousel-dots" aria-label="Image slide controls">
          ${images.map((_, i) => `
            <button type="button" class="carousel-dot ${i === 0 ? 'active' : ''}" data-index="${i}" aria-label="Jump to slide ${i + 1}"></button>
          `).join('')}
        </div>
      ` : '';

      // Build Nav Arrows HTML
      const arrowsHtml = images.length > 1 ? `
        <button type="button" class="carousel-arrow carousel-arrow-prev" aria-label="Previous image">‹</button>
        <button type="button" class="carousel-arrow carousel-arrow-next" aria-label="Next image">›</button>
      ` : '';

      // Price Row (MRP strike-through + restrained % savings pill when MRP > selling price)
      let priceHtml = `<span class="product-final-price">₹${finalPriceNum.toLocaleString('en-IN')}</span>`;
      if (mrpNum > finalPriceNum) {
        priceHtml += `<span class="product-mrp">MRP ₹${mrpNum.toLocaleString('en-IN')}</span>`;
        const pctOff = Math.round(((mrpNum - finalPriceNum) / mrpNum) * 100);
        if (pctOff >= 5) {
          priceHtml += `<span class="product-save-pill">${pctOff}% OFF</span>`;
        }
      }

      const isWished = wishlistSkus.has(sku);
      const specsSearchText = (specs || []).map(s => `${s.label} ${s.value}`).join(' ');
      const searchCorpus = `${name} ${category} ${cardDesc} ${popupDesc} ${specsSearchText} ${offerTag}`.trim();
      card.setAttribute('data-price', String(finalPriceNum));
      card.setAttribute('data-order-index', String(idx));
      card.setAttribute('data-search', searchCorpus);

      // Action Button
      const stockAttr = currentStockNum !== null ? ` data-stock="${currentStockNum}"` : '';
      const buttonHtml = isOutOfStock
        ? `<button type="button" class="button button-disabled add-to-cart-btn" disabled="disabled">Out of Stock</button>`
        : `<button type="button" class="button button-primary add-to-cart-btn" data-id="${escapeHTML(sku)}" data-slug="${escapeHTML(slug)}" data-title="${escapeHTML(name)}" data-price="${finalPriceNum}" data-img="${escapeHTML(images[0])}" data-category="${escapeHTML(category)}"${stockAttr}>Add to Cart</button>`;

      card.innerHTML = `
        <div class="product-img-wrap quick-view-trigger" data-sku="${escapeHTML(sku)}" data-slug="${escapeHTML(slug)}">
          ${badgesHtml}
          <div class="carousel-viewport" data-sku="${escapeHTML(sku)}">
            <div class="carousel-track">
              ${slidesHtml}
            </div>
            ${dotsHtml}
            ${arrowsHtml}
          </div>
        </div>
        <div class="product-info">
          <div class="product-meta-row">
            <span class="product-category-tag">${escapeHTML(category)}</span>
            <button type="button" class="wishlist-heart-btn${isWished ? ' is-saved' : ''}" data-sku="${escapeHTML(sku)}" aria-pressed="${isWished ? 'true' : 'false'}" aria-label="${isWished ? 'Remove from wishlist' : 'Save to wishlist'}">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="${isWished ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            </button>
          </div>
          <a href="/product/${escapeHTML(slug)}" class="quick-view-trigger product-title-link" data-sku="${escapeHTML(sku)}" data-slug="${escapeHTML(slug)}">
            <h3>${escapeHTML(name)}</h3>
          </a>
          ${cardDesc ? `<p class="product-description">${escapeHTML(cardDesc)}</p>` : ''}
          <div class="product-price-row">
            ${priceHtml}
          </div>
          <div class="price-tax-note">Inclusive of all taxes</div>
          ${buttonHtml}
        </div>
      `;

      productGrid.appendChild(card);

      // Initialize Carousel Instance for this Card
      const viewportEl = card.querySelector('.carousel-viewport');
      if (viewportEl) {
        const carousel = new ProductCarousel(viewportEl, images, {
          onImageClick: () => openQuickView(sku, true, viewportEl)
        });
        activeCarousels.push(carousel);
      }
    });

    // Inject SEO Schema for Products (Individual Product Schema per item)
    injectProductSchema(formattedProducts);

    // Reconcile localStorage cart against freshly loaded catalog
    if (typeof window.reconcileCartWithCatalog === 'function') {
      window.reconcileCartWithCatalog(allCatalogProductsMap);
    }

    // Hide empty categories, sync distinct category/hero/discovery/signature/feature images, and apply active filter
    updateCategoryVisibility(categoryCounts);
    updateCategoryCardImages(formattedProducts);
    applyConfiguredFeatureImages();
    renderHeroCategorySlider(formattedProducts);
    renderQuickDiscovery(formattedProducts, categoryCounts);
    renderSignatureCollection(formattedProducts);
    syncWishlistButtonsUI();
    renderWishlistDrawer();
    syncShopShippingProgress();
    syncQuickViewPromoNudge();
    applyCategoryFilter();
    observeRevealElements(productGrid);

    // Deep linking: Open product modal if visiting a unique product URL (/product/:slug or ?product=:slug)
    checkInitialProductDeepLink();

  } catch (err) {
    console.error('Live Google Sheets Catalog Fetch Error:', err);
    loadedProductsMap.clear();

    if (emptyMsg) emptyMsg.style.display = 'none';

    productGrid.innerHTML = `
      <div class="catalog-error-state">
        <div class="catalog-error-icon" aria-hidden="true">✦</div>
        <h3>Collection Temporarily Unavailable</h3>
        <p>We are unable to load our live product catalogue at this moment. Please check your connection and try refreshing.</p>
        <button type="button" class="button button-secondary catalog-retry-btn" id="retryCatalogBtn">↻ Retry Loading Collection</button>
      </div>
    `;
    const retryBtn = document.getElementById('retryCatalogBtn');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => loadLiveProducts());
    }
  }
}

// =============================================================
// PRODUCT QUICK-VIEW MODAL LOGIC (WITH UNIQUE SEO URL & METADATA)
// =============================================================
function syncQuickViewQtyUI() {
  const qtyEl = document.getElementById('quickViewQty');
  const minusBtn = document.getElementById('quickViewMinus');
  const plusBtn = document.getElementById('quickViewPlus');
  const addBtn = document.getElementById('quickViewAddBtn');
  const waBtn = document.getElementById('quickViewWhatsappBtn');
  const product = currentQuickViewProduct;
  if (!product) return;

  const maxQty = getProductMaxQty(product);
  const outOfStock = product.isOutOfStock || maxQty <= 0;

  if (outOfStock) {
    currentQuickViewQty = 1;
    if (qtyEl) qtyEl.textContent = '1';
    if (minusBtn) minusBtn.disabled = true;
    if (plusBtn) plusBtn.disabled = true;
    if (addBtn) {
      addBtn.disabled = true;
      addBtn.textContent = 'Out of Stock';
      addBtn.className = 'button button-disabled';
    }
    if (waBtn) {
      waBtn.disabled = false;
      waBtn.removeAttribute('aria-disabled');
    }
    return;
  }

  currentQuickViewQty = Math.max(1, Math.min(maxQty, currentQuickViewQty));
  if (qtyEl) qtyEl.textContent = String(currentQuickViewQty);
  if (minusBtn) minusBtn.disabled = currentQuickViewQty <= 1;
  if (plusBtn) plusBtn.disabled = currentQuickViewQty >= maxQty;
  if (addBtn) {
    addBtn.disabled = false;
    addBtn.textContent = 'Add to Cart';
    addBtn.className = 'button button-primary';
  }
  if (waBtn) {
    waBtn.disabled = false;
    waBtn.removeAttribute('aria-disabled');
  }
}

function normalizeQuickViewImgUrl(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val || val.startsWith('data:')) return val;
  try {
    return new URL(val, window.location.origin).href;
  } catch (e) {
    return val;
  }
}

let ssrQuickViewDismissedEarly = false;

function openQuickView(skuOrSlug, updateUrl = true, triggerEl = null) {
  const product = findProductBySlugOrSku(skuOrSlug);
  if (!product) return;

  ssrQuickViewDismissedEarly = false;
  const qvModal = document.getElementById('quickViewModal');
  currentQuickViewProduct = product;
  currentQuickViewQty = 1;

  // Preserve pre-QuickView URL (including ?category= filters and #hash) before pushing /product/:slug
  if (updateUrl) {
    if (!document.body.classList.contains('quick-view-open')) {
      const currentFullUrl = window.location.pathname + window.location.search + window.location.hash;
      const hasProductParam = new URLSearchParams(window.location.search).has('product');
      if (!currentFullUrl.startsWith('/product/') && !hasProductParam) {
        preQuickViewUrl = currentFullUrl || '/';
      }
    }
    const productPath = `/product/${product.slug}`;
    try {
      history.pushState({ type: 'product', sku: product.sku, slug: product.slug }, '', productPath);
    } catch (e) {
      history.pushState({ type: 'product', sku: product.sku, slug: product.slug }, '', `?product=${encodeURIComponent(product.slug)}`);
    }
  }

  // Promote product title to <h1> (demote hero headline to <h2>) and set per-product SEO tags
  setDocumentH1Mode(true);
  setProductMetadata(product);

  const quickViewCarouselEl = document.getElementById('quickViewCarousel');
  const quickViewTrackEl = document.getElementById('quickViewTrack');
  const quickViewDotsEl = document.getElementById('quickViewDots');
  const quickViewPrevBtn = document.getElementById('quickViewPrev');
  const quickViewNextBtn = document.getElementById('quickViewNext');

  const offerBadge = document.getElementById('quickViewOfferBadge');
  const catEl = document.getElementById('quickViewCategory');
  const titleEl = document.getElementById('quickViewTitle');
  const priceEl = document.getElementById('quickViewPrice');
  const mrpEl = document.getElementById('quickViewMRP');
  const discountEl = document.getElementById('quickViewDiscount');
  const stockAlert = document.getElementById('quickViewStockAlert');
  const descEl = document.getElementById('quickViewDesc');
  const staleWaFallback = document.getElementById('qvWhatsappFallbackLink');
  if (staleWaFallback) staleWaFallback.remove();

  // Destroy previous quick-view carousel if exists
  if (quickViewCarouselInstance) {
    quickViewCarouselInstance.destroy();
    quickViewCarouselInstance = null;
  }

  // Setup Quick View Images & Carousel (=w1200-rj high-res matching SSR product-seo.js, deferred off-slide loading)
  const images = (product.qvImages && product.qvImages.length > 0)
    ? product.qvImages
    : [(optimizeDriveImageUrl(product.img, 1200))];

  if (quickViewTrackEl) {
    quickViewTrackEl.style.transform = 'translateX(0%)';
    const primaryUrl = images[0] || product.fallbackImg;
    const primaryAlt = product.imageAlt || product.name;

    // Preserve existing/SSR slide 0 <img> when URL already matches to prevent duplicate downloads
    while (quickViewTrackEl.children.length > 1) {
      quickViewTrackEl.removeChild(quickViewTrackEl.lastElementChild);
    }
    let firstSlide = quickViewTrackEl.querySelector('.carousel-slide');
    if (!firstSlide) {
      firstSlide = document.createElement('div');
      firstSlide.className = 'carousel-slide';
      quickViewTrackEl.appendChild(firstSlide);
    }
    let firstImg = document.getElementById('quickViewImg') || firstSlide.querySelector('img');
    if (!firstImg || firstImg.parentElement !== firstSlide) {
      firstSlide.innerHTML = '';
      firstImg = document.createElement('img');
      firstImg.id = 'quickViewImg';
      firstSlide.appendChild(firstImg);
    }
    firstImg.id = 'quickViewImg';
    firstImg.alt = primaryAlt;
    firstImg.decoding = 'async';
    firstImg.referrerPolicy = 'no-referrer';
    firstImg.setAttribute('data-fallback-src', product.fallbackImg);
    firstImg.removeAttribute('data-src');

    const currentSrcAttr = firstImg.getAttribute('src') || '';
    const isSameUrl = Boolean(
      currentSrcAttr &&
      !currentSrcAttr.startsWith('data:') &&
      (currentSrcAttr === primaryUrl || normalizeQuickViewImgUrl(currentSrcAttr) === normalizeQuickViewImgUrl(primaryUrl))
    );
    if (!isSameUrl) {
      delete firstImg.dataset.fallbackApplied;
      delete firstImg.dataset.slideDecoded;
      delete firstImg.dataset.slideDecodePending;
      delete firstImg.dataset.slideFailed;
      firstImg.src = primaryUrl;
    }

    if (images.length > 1) {
      const extraSlidesHtml = images.slice(1).map((imgUrl, offset) => {
        const slideAlt = `${primaryAlt} - Angle ${offset + 2}`;
        return `
          <div class="carousel-slide">
            <img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" data-src="${escapeHTML(imgUrl)}" alt="${escapeHTML(slideAlt)}" decoding="async" referrerPolicy="no-referrer" data-fallback-src="${escapeHTML(product.fallbackImg)}" />
          </div>
        `;
      }).join('');
      quickViewTrackEl.insertAdjacentHTML('beforeend', extraSlidesHtml);
    }
  }

  if (quickViewDotsEl) {
    if (images.length > 1) {
      quickViewDotsEl.style.display = 'inline-flex';
      quickViewDotsEl.innerHTML = images.map((_, i) => `
        <button type="button" class="carousel-dot ${i === 0 ? 'active' : ''}" data-index="${i}" aria-label="Jump to slide ${i + 1}"></button>
      `).join('');
    } else {
      quickViewDotsEl.style.display = 'none';
      quickViewDotsEl.innerHTML = '';
    }
  }

  if (quickViewPrevBtn && quickViewNextBtn) {
    if (images.length > 1) {
      quickViewPrevBtn.style.display = 'flex';
      quickViewNextBtn.style.display = 'flex';
    } else {
      quickViewPrevBtn.style.display = 'none';
      quickViewNextBtn.style.display = 'none';
    }
  }

  // Initialize Quick View Carousel (pass image click handler for zoom lightbox)
  if (quickViewCarouselEl && images.length > 1) {
    quickViewCarouselInstance = new ProductCarousel(quickViewCarouselEl, images, {
      isQuickView: true,
      onImageClick: () => openImageZoom(quickViewCarouselInstance ? quickViewCarouselInstance.currentIndex : 0, quickViewCarouselEl)
    });
  }

  if (offerBadge) {
    if (product.offerTag && product.offerTag.toLowerCase() !== 'none' && product.offerTag.trim() !== '') {
      offerBadge.textContent = product.offerTag;
      offerBadge.style.display = 'inline-block';
    } else {
      offerBadge.style.display = 'none';
    }
  }

  const breadcrumbEl = document.getElementById('quickViewBreadcrumb');
  if (breadcrumbEl) {
    const catHref = product.categoryKey ? `/?category=${encodeURIComponent(product.categoryKey)}#shop` : '/#shop';
    breadcrumbEl.innerHTML = `<a href="/" data-crumb="home">Home</a> <span aria-hidden="true">/</span> <a href="${escapeHTML(catHref)}" data-crumb="cat" data-cat-filter="${escapeHTML(product.categoryKey || 'all')}">${escapeHTML(product.category)}</a> <span aria-hidden="true">/</span> <span>${escapeHTML(product.name)}</span>`;
    breadcrumbEl.querySelectorAll('a').forEach(a => {
      a.addEventListener('click', (e) => {
        if (!document.getElementById('productGrid')) return;
        e.preventDefault();
        const catFilter = a.getAttribute('data-cat-filter');
        if (catFilter) {
          preQuickViewUrl = `/?category=${encodeURIComponent(catFilter)}#shop`;
        } else {
          preQuickViewUrl = '/';
        }
        closeQuickView(true);
        if (catFilter) {
          const btn = document.querySelector(`.category-filter-wrap .filter-btn[data-filter="${escapeCssSelectorValue(catFilter)}"]`);
          if (btn) {
            document.querySelectorAll('.category-filter-wrap .filter-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            applyCategoryFilter();
            setActiveDesktopNav(catFilter);
          }
          const shopEl = document.getElementById('shop');
          if (shopEl) shopEl.scrollIntoView({ behavior: 'smooth' });
        }
      });
    });
  }
  if (catEl) catEl.textContent = product.category;
  if (titleEl) titleEl.textContent = product.name;
  if (priceEl) priceEl.textContent = `₹${product.finalPrice.toLocaleString('en-IN')}`;

  if (mrpEl) {
    if (product.mrp > product.finalPrice) {
      mrpEl.textContent = `MRP ₹${product.mrp.toLocaleString('en-IN')}`;
      mrpEl.style.display = 'inline';
    } else {
      mrpEl.style.display = 'none';
    }
  }

  if (discountEl) {
    discountEl.style.display = 'none';
  }

  if (stockAlert) {
    if (product.isOutOfStock) {
      stockAlert.innerHTML = `<span class="product-stock-badge out-of-stock qv-stock-badge">Out of Stock</span>`;
    } else if (product.isUrgentStock) {
      stockAlert.innerHTML = `<span class="product-stock-badge urgent-stock qv-stock-badge">Only ${product.currentStockNum} Left in Stock — Order Soon!</span>`;
    } else {
      stockAlert.innerHTML = `<span class="qv-in-stock-text">✓ In Stock &amp; Ready to Dispatch</span>`;
    }
  }

  if (descEl) {
    if (product.popupDesc) {
      descEl.textContent = product.popupDesc;
      descEl.style.display = '';
    } else {
      descEl.textContent = '';
      descEl.style.display = 'none';
    }
  }

  const detailsListEl = document.getElementById('quickViewDetailsList');
  const detailsGridEl = document.getElementById('quickViewDetailsGrid');
  if (detailsListEl && detailsGridEl) {
    if (product.specs && product.specs.length > 0) {
      detailsGridEl.innerHTML = product.specs
        .map(s => `<div class="qv-detail-row"><dt>${escapeHTML(s.label)}</dt><dd>${escapeHTML(s.value)}</dd></div>`)
        .join('');
      detailsListEl.hidden = false;
      if (detailsListEl.style && detailsListEl.style.display) {
        detailsListEl.style.display = '';
      }
      detailsListEl.classList.add('is-visible');
    } else {
      detailsGridEl.innerHTML = '';
      detailsListEl.classList.remove('is-visible');
      detailsListEl.hidden = true;
      if (detailsListEl.style && detailsListEl.style.display) {
        detailsListEl.style.display = '';
      }
    }
  }

  const steelBadgeEl = document.getElementById('qvHighlightSteel');
  const skinBadgeEl = document.getElementById('qvHighlightSkin');
  if (steelBadgeEl || skinBadgeEl) {
    const materialSpec = (product.specs || []).find(s => s.label === 'Material & Finish');
    const grade = materialSpec && /316\s*L/i.test(materialSpec.value) ? '316L' : '304L';
    if (steelBadgeEl) steelBadgeEl.textContent = `${grade} Stainless Steel`;
    if (skinBadgeEl) skinBadgeEl.textContent = `Skin-friendly ${grade} steel`;
  }

  syncQuickViewQtyUI();
  syncWishlistButtonsUI();
  syncQuickViewPromoNudge();

  document.body.classList.add('quick-view-open');
  if (qvModal) {
    PanoojaDialog.open(qvModal, triggerEl, () => closeQuickView(true));
  }
}

function closeQuickView(updateUrl = true, options = {}) {
  if (typeof closeImageZoom === 'function') {
    closeImageZoom({ restoreFocus: false });
  }
  if (!currentQuickViewProduct && document.body.classList.contains('quick-view-open')) {
    ssrQuickViewDismissedEarly = true;
  }
  const qvModal = document.getElementById('quickViewModal');
  document.body.classList.remove('quick-view-open');
  if (quickViewCarouselInstance) {
    quickViewCarouselInstance.destroy();
    quickViewCarouselInstance = null;
  }
  currentQuickViewProduct = null;
  currentQuickViewQty = 1;

  if (qvModal) {
    PanoojaDialog.close(qvModal, { restoreFocus: options.restoreFocus !== false });
  }

  // Restore pre-QuickView URL without dropping ?category= filters or hash
  if (updateUrl) {
    const restoreUrl = preQuickViewUrl || '/';
    try {
      if (options.replaceHistory) {
        history.replaceState(null, '', restoreUrl);
      } else {
        history.pushState(null, '', restoreUrl);
      }
    } catch (e) {
      try {
        history.pushState(null, '', window.location.pathname);
      } catch (err) {}
    }
  }

  // Restore Default Store Metadata & remove active product schema
  restoreDefaultMetadata();
}

function showUnavailableProductNotice(slug) {
  const shopSection = document.getElementById('shop');
  const productGrid = document.getElementById('productGrid');
  if (!shopSection || !productGrid) return;

  const existing = document.getElementById('productUnavailableNotice');
  if (existing) existing.remove();

  const inactiveMatch = inactiveProductsBySlugMap.get(String(slug || '').toLowerCase());
  const text = inactiveMatch
    ? `"${inactiveMatch.name}" is currently unavailable. Explore our active anti-tarnish pieces below.`
    : 'That product link is no longer active or could not be found. Explore our active pieces below.';

  const notice = document.createElement('div');
  notice.id = 'productUnavailableNotice';
  notice.className = 'qv-unavailable-notice';
  notice.setAttribute('role', 'status');
  notice.setAttribute('aria-live', 'polite');
  notice.innerHTML = `
    <span>${escapeHTML(text)}</span>
    <button type="button" class="btn-text-link qv-unavailable-dismiss" aria-label="Dismiss notice">Dismiss</button>
  `;
  const dismissBtn = notice.querySelector('.qv-unavailable-dismiss');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => notice.remove());
  }

  productGrid.parentNode.insertBefore(notice, productGrid);
  restoreDefaultMetadata();
  try {
    history.replaceState(null, '', '/#shop');
  } catch (e) {}
  requestAnimationFrame(() => {
    shopSection.scrollIntoView({ behavior: 'smooth' });
  });
}

// Deep linking: Open product modal if visiting a unique product URL (/product/:slug or ?product=:slug)
function checkInitialProductDeepLink() {
  if (ssrQuickViewDismissedEarly) return;
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const productParam = params.get('product');

  let slug = '';
  if (path.startsWith('/product/')) {
    slug = path.replace('/product/', '').replace(/\/$/, '').trim();
  } else if (productParam) {
    slug = productParam.trim();
  }

  if (slug) {
    const product = findProductBySlugOrSku(slug);
    if (product) {
      openQuickView(product.sku, false);
      const card = document.querySelector(`.product-card[data-sku="${escapeCssSelectorValue(product.sku)}"]`);
      if (card) {
        setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150);
      }
    } else {
      showUnavailableProductNotice(slug);
    }
  }
}

// Browser Back / Forward Button Navigation (popstate)
window.addEventListener('popstate', () => {
  const path = window.location.pathname;
  const params = new URLSearchParams(window.location.search);
  const productParam = params.get('product');

  let slug = '';
  if (path.startsWith('/product/')) {
    slug = path.replace('/product/', '').replace(/\/$/, '').trim();
  } else if (productParam) {
    slug = productParam.trim();
  }

  if (slug) {
    const product = findProductBySlugOrSku(slug);
    if (product) {
      // Never stack QuickView over an open Cart Drawer, Checkout Modal, or Auth Modal on Back/Forward
      if (typeof window.closeCartDrawer === 'function' && document.body.classList.contains('cart-open')) {
        window.closeCartDrawer({ restoreFocus: false });
      }
      if (typeof window.closeCheckoutModal === 'function' && document.body.classList.contains('checkout-modal-open')) {
        window.closeCheckoutModal({ restoreFocus: false });
      }
      if (window.panoojaAuth && typeof window.panoojaAuth.closeModal === 'function') {
        const authModalEl = document.getElementById('authModal');
        if (authModalEl && authModalEl.classList.contains('open')) {
          window.panoojaAuth.closeModal({ restoreFocus: false });
        }
      }
      openQuickView(product.sku, false);
      return;
    }
  }

  if (document.body.classList.contains('quick-view-open')) {
    closeQuickView(false);
  }

  // Re-sync ?category= filter on popstate back to filtered catalog URL
  if (document.getElementById('productGrid')) {
    const rawCat = params.get('category');
    const targetFilter = rawCat ? normalizeCategory(rawCat) : 'all';
    const targetBtn = document.querySelector(`.category-filter-wrap .filter-btn[data-filter="${escapeCssSelectorValue(targetFilter)}"]`);
    if (targetBtn && !targetBtn.hidden) {
      document.querySelectorAll('.category-filter-wrap .filter-btn').forEach(b => b.classList.remove('active'));
      targetBtn.classList.add('active');
      applyCategoryFilter();
      setActiveDesktopNav(targetFilter !== 'all' ? targetFilter : 'shop');
    }
  }
});

// Delegated Click for Quick View Openers (e.g. clicking title, image, or card trigger)
document.addEventListener('click', (e) => {
  const trigger = e.target.closest('.quick-view-trigger');
  if (trigger) {
    // If clicking a carousel arrow or navigation dot, let carousel handle it
    if (e.target.closest('.carousel-arrow') || e.target.closest('.carousel-dot')) {
      return;
    }
    e.preventDefault();
    const target = trigger.getAttribute('data-slug') || trigger.getAttribute('data-sku');
    if (target) {
      openQuickView(target, true, trigger);
    }
  }
});

// Quick View Close Listeners
const closeQuickViewBtn = document.getElementById('closeQuickView');
if (closeQuickViewBtn) {
  closeQuickViewBtn.addEventListener('click', () => closeQuickView(true));
}
const quickViewBackdrop = document.getElementById('quickViewBackdrop');
if (quickViewBackdrop) {
  quickViewBackdrop.addEventListener('click', () => closeQuickView(true));
}

// =============================================================
// LIGHTWEIGHT IMAGE ZOOM LIGHTBOX (QUICK VIEW)
// =============================================================
let currentZoomIndex = 0;

function updateImageZoomFrame() {
  const zoomImg = document.getElementById('imageZoomImg');
  const zoomStage = document.getElementById('imageZoomStage');
  const prevBtn = document.getElementById('imageZoomPrev');
  const nextBtn = document.getElementById('imageZoomNext');
  if (!zoomImg || !currentQuickViewProduct) return;

  const images = (currentQuickViewProduct.qvImages && currentQuickViewProduct.qvImages.length > 0)
    ? currentQuickViewProduct.qvImages
    : [(optimizeDriveImageUrl(currentQuickViewProduct.img, 1200))];
  const safeIdx = ((currentZoomIndex % images.length) + images.length) % images.length;
  currentZoomIndex = safeIdx;

  zoomImg.src = images[safeIdx];
  zoomImg.alt = safeIdx === 0
    ? currentQuickViewProduct.imageAlt
    : `${currentQuickViewProduct.imageAlt} - Angle ${safeIdx + 1}`;
  if (zoomStage) zoomStage.classList.remove('is-zoomed');

  const multi = images.length > 1;
  if (prevBtn) prevBtn.style.display = multi ? 'flex' : 'none';
  if (nextBtn) nextBtn.style.display = multi ? 'flex' : 'none';
}

function openImageZoom(startIndex = 0, triggerEl = null) {
  const overlay = document.getElementById('imageZoomOverlay');
  if (!overlay || !currentQuickViewProduct) return;
  currentZoomIndex = Number.isInteger(startIndex) ? startIndex : 0;
  updateImageZoomFrame();
  overlay.classList.add('is-open');
  PanoojaDialog.open(overlay, triggerEl, () => closeImageZoom());
}

function closeImageZoom(options = {}) {
  const overlay = document.getElementById('imageZoomOverlay');
  const zoomStage = document.getElementById('imageZoomStage');
  if (!overlay) return;
  overlay.classList.remove('is-open');
  if (zoomStage) zoomStage.classList.remove('is-zoomed');
  PanoojaDialog.close(overlay, { restoreFocus: options.restoreFocus !== false });
}

const quickViewZoomBtn = document.getElementById('quickViewZoomBtn');
if (quickViewZoomBtn) {
  quickViewZoomBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const idx = quickViewCarouselInstance ? quickViewCarouselInstance.currentIndex : 0;
    openImageZoom(idx, quickViewZoomBtn);
  });
}

const quickViewCarouselTapEl = document.getElementById('quickViewCarousel');
if (quickViewCarouselTapEl) {
  quickViewCarouselTapEl.addEventListener('click', (e) => {
    // When product has only 1 image, ProductCarousel is not created, so open zoom here
    if (quickViewCarouselInstance) return;
    if (e.target.closest('.carousel-arrow') || e.target.closest('.carousel-dot') || e.target.closest('.qv-zoom-trigger')) {
      return;
    }
    openImageZoom(0, quickViewZoomBtn || quickViewCarouselTapEl);
  });
}

const closeImageZoomBtn = document.getElementById('closeImageZoom');
if (closeImageZoomBtn) {
  closeImageZoomBtn.addEventListener('click', () => closeImageZoom());
}
const imageZoomOverlayEl = document.getElementById('imageZoomOverlay');
if (imageZoomOverlayEl) {
  imageZoomOverlayEl.addEventListener('click', (e) => {
    if (e.target === imageZoomOverlayEl || e.target.id === 'imageZoomStage') {
      closeImageZoom();
    }
  });
}
const imageZoomImgEl = document.getElementById('imageZoomImg');
const imageZoomStageEl = document.getElementById('imageZoomStage');
if (imageZoomImgEl && imageZoomStageEl) {
  imageZoomImgEl.addEventListener('click', (e) => {
    e.stopPropagation();
    imageZoomStageEl.classList.toggle('is-zoomed');
  });
}
const imageZoomPrevEl = document.getElementById('imageZoomPrev');
const imageZoomNextEl = document.getElementById('imageZoomNext');
if (imageZoomPrevEl) {
  imageZoomPrevEl.addEventListener('click', (e) => {
    e.stopPropagation();
    currentZoomIndex--;
    updateImageZoomFrame();
  });
}
if (imageZoomNextEl) {
  imageZoomNextEl.addEventListener('click', (e) => {
    e.stopPropagation();
    currentZoomIndex++;
    updateImageZoomFrame();
  });
}

// Quick View Quantity Controls
const qvMinus = document.getElementById('quickViewMinus');
const qvPlus = document.getElementById('quickViewPlus');

if (qvMinus && qvPlus) {
  qvMinus.addEventListener('click', () => {
    if (!currentQuickViewProduct || currentQuickViewProduct.isOutOfStock) return;
    if (currentQuickViewQty > 1) {
      currentQuickViewQty--;
      syncQuickViewQtyUI();
  syncWishlistButtonsUI();
  syncQuickViewPromoNudge();
    }
  });
  qvPlus.addEventListener('click', () => {
    if (!currentQuickViewProduct || currentQuickViewProduct.isOutOfStock) return;
    const maxQty = getProductMaxQty(currentQuickViewProduct);
    if (currentQuickViewQty < maxQty) {
      currentQuickViewQty++;
      syncQuickViewQtyUI();
  syncWishlistButtonsUI();
  syncQuickViewPromoNudge();
    }
  });
}

// Quick View Add to Cart
const qvAddBtn = document.getElementById('quickViewAddBtn');
if (qvAddBtn) {
  qvAddBtn.addEventListener('click', () => {
    if (!currentQuickViewProduct || currentQuickViewProduct.isOutOfStock) return;
    const prodToAdd = {
      id: currentQuickViewProduct.sku,
      sku: currentQuickViewProduct.sku,
      slug: currentQuickViewProduct.slug,
      title: currentQuickViewProduct.name,
      price: currentQuickViewProduct.finalPrice,
      img: currentQuickViewProduct.images ? currentQuickViewProduct.images[0] : currentQuickViewProduct.img,
      category: currentQuickViewProduct.category,
      stock: currentQuickViewProduct.currentStockNum,
      quantity: currentQuickViewQty
    };
    closeQuickView(true, { replaceHistory: true, restoreFocus: false });
    addToCart(prodToAdd, document.getElementById('navCart'));
  });
}

function getPanoojaWhatsAppNumber() {
  return (window.PANOOJA_CONFIG && window.PANOOJA_CONFIG.WHATSAPP_NUMBER) || '917984528870';
}

// Keep any static WhatsApp links aligned with the shared PANOOJA_CONFIG number
document.querySelectorAll('a[href*="wa.me/"]').forEach((anchor) => {
  anchor.href = anchor.href.replace(/wa\.me\/\d+/i, `wa.me/${getPanoojaWhatsAppNumber()}`);
});

// Quick View Ask / Product Inquiry via WhatsApp (support & questions only, no ordering)
const qvWhatsappBtn = document.getElementById('quickViewWhatsappBtn');
if (qvWhatsappBtn) {
  qvWhatsappBtn.addEventListener('click', () => {
    if (!currentQuickViewProduct || qvWhatsappBtn.disabled) return;
    const msg = currentQuickViewProduct.isOutOfStock
      ? `Hi PANOOJA! 👋 Could you let me know when *${currentQuickViewProduct.name}* (SKU: ${currentQuickViewProduct.sku}) will be back in stock?`
      : `Hi PANOOJA! 👋 I have a question about *${currentQuickViewProduct.name}* (SKU: ${currentQuickViewProduct.sku}) — could you help me with sizing, finish, or care details?`;
    const url = `https://wa.me/${getPanoojaWhatsAppNumber()}?text=${encodeURIComponent(msg)}`;
    let popupBlocked = false;
    try {
      const waWin = window.open('', '_blank');
      if (!waWin || waWin.closed || typeof waWin.closed === 'undefined') {
        popupBlocked = true;
      } else {
        try { waWin.opener = null; } catch (err) {}
        waWin.location.href = url;
      }
    } catch (e) {
      popupBlocked = true;
    }

    const existingFallback = document.getElementById('qvWhatsappFallbackLink');
    if (existingFallback) existingFallback.remove();
    if (popupBlocked && qvWhatsappBtn.parentNode) {
      const linkBtn = document.createElement('a');
      linkBtn.id = 'qvWhatsappFallbackLink';
      linkBtn.href = url;
      linkBtn.target = '_blank';
      linkBtn.rel = 'noopener noreferrer';
      linkBtn.className = 'button button-whatsapp qv-wa-fallback';
      linkBtn.textContent = 'Open WhatsApp Support';
      qvWhatsappBtn.parentNode.appendChild(linkBtn);
    }
  });
}

// Sync Contact / Footer Business Details from window.PANOOJA_CONFIG
function syncBusinessDetailsFromConfig() {
  const cfg = window.PANOOJA_CONFIG;
  if (!cfg) return;
  document.querySelectorAll('[data-config-field]').forEach(el => {
    const field = el.getAttribute('data-config-field');
    if (!field) return;
    if (field === 'GRIEVANCE_EMAIL') {
      const val = cfg.GRIEVANCE_EMAIL ? cfg.GRIEVANCE_EMAIL.trim() : '';
      el.textContent = val || 'Coming soon';
      if (el.tagName === 'A') {
        if (val) el.setAttribute('href', `mailto:${val}`);
        else el.removeAttribute('href');
      }
    } else if (cfg[field]) {
      const val = String(cfg[field]).trim();
      el.textContent = val;
      if (field === 'SUPPORT_EMAIL' && el.tagName === 'A') {
        el.setAttribute('href', `mailto:${val}`);
      }
    }
  });
  if (cfg.SUPPORT_EMAIL) {
    const supportEmail = String(cfg.SUPPORT_EMAIL).trim();
    document.querySelectorAll('a[href^="mailto:"]').forEach(anchor => {
      if (anchor.getAttribute('data-config-field') === 'GRIEVANCE_EMAIL') return;
      anchor.setAttribute('href', `mailto:${supportEmail}`);
      if (anchor.textContent.trim().includes('@')) {
        anchor.textContent = supportEmail;
      }
    });
  }
}
syncBusinessDetailsFromConfig();

// Category Filter Tab Listeners
const filterBtns = document.querySelectorAll('.filter-btn');
if (filterBtns.length > 0) {
  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      applyCategoryFilter();
      const f = btn.getAttribute('data-filter');
      setActiveDesktopNav(f && f !== 'all' ? f : 'shop');
    });
  });
}

// Discovery Strip, Header Search Drawer, Catalog Toolbar, Styling Guide & Wishlist Listeners
function initEnhancedDiscoveryControls() {
  // Delegated Wishlist clicks (product cards + Quick View button)
  document.addEventListener('click', (e) => {
    const wishCardBtn = e.target.closest('.wishlist-heart-btn[data-sku]');
    if (wishCardBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleWishlistSku(wishCardBtn.getAttribute('data-sku'));
      return;
    }
    const qvWishBtn = e.target.closest('#quickViewWishlistBtn');
    if (qvWishBtn && currentQuickViewProduct) {
      e.preventDefault();
      toggleWishlistSku(currentQuickViewProduct.sku);
      return;
    }
    const quickCat = e.target.closest('#quickDiscoveryTrack [data-quick-cat]');
    if (quickCat) {
      if (!document.getElementById('productGrid')) return;
      e.preventDefault();
      selectShopFilterAndScroll({ category: quickCat.getAttribute('data-quick-cat'), priceFilter: 'all', savedOnly: false });
      return;
    }
    const quickPrice = e.target.closest('#quickDiscoveryTrack [data-quick-price]');
    if (quickPrice) {
      if (!document.getElementById('productGrid')) return;
      e.preventDefault();
      selectShopFilterAndScroll({ category: 'all', priceFilter: quickPrice.getAttribute('data-quick-price'), savedOnly: false });
      return;
    }
    const styleBtn = e.target.closest('[data-style-cat]');
    if (styleBtn) {
      e.preventDefault();
      selectShopFilterAndScroll({ category: styleBtn.getAttribute('data-style-cat') || 'all', priceFilter: 'all', savedOnly: false });
    }
  });

  // Shop Price Tier Chips & Saved Chip & Reset Button & Free Shipping Nudge
  document.querySelectorAll('.price-chip[data-price-filter]').forEach(chip => {
    chip.addEventListener('click', () => {
      selectShopFilterAndScroll({ priceFilter: chip.getAttribute('data-price-filter'), scroll: false });
    });
  });
  const savedFilterBtn = document.getElementById('savedFilterBtn');
  if (savedFilterBtn) {
    savedFilterBtn.addEventListener('click', () => {
      selectShopFilterAndScroll({ savedOnly: !catalogViewState.savedOnly, scroll: false });
    });
  }
  const resetFiltersBtn = document.getElementById('shopResetFiltersBtn');
  if (resetFiltersBtn) {
    resetFiltersBtn.addEventListener('click', () => {
      const sortEl = document.getElementById('catalogSortSelect');
      if (sortEl) sortEl.value = 'featured';
      catalogViewState.sort = 'featured';
      selectShopFilterAndScroll({ category: 'all', priceFilter: 'all', savedOnly: false, search: '', scroll: false });
    });
  }
  const shippingNudgeBtn = document.getElementById('shopShippingNudge');
  if (shippingNudgeBtn) {
    shippingNudgeBtn.addEventListener('click', () => {
      if (typeof window.openCartDrawer === 'function') window.openCartDrawer();
    });
  }

  // Catalog Sort
  const sortSelect = document.getElementById('catalogSortSelect');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      catalogViewState.sort = sortSelect.value || 'featured';
      applyCategoryFilter();
    });
  }

  // Catalog Search Pill + Rotating Intent Placeholders
  const catInput = document.getElementById('catalogSearchInput');
  const catClear = document.getElementById('catalogSearchClear');
  if (catInput) {
    const prompts = [
      'Search waterproof pendants, earrings, kadas...',
      'Try "pearl pendant" or "cat eye"...',
      'Search 304/316 L anti-tarnish staples...',
      'Find everyday jewellery under ₹450...'
    ];
    let pIdx = 0;
    const reduced = prefersReducedMotionQuery && prefersReducedMotionQuery.matches;
    if (!reduced) {
      setInterval(() => {
        if (document.activeElement === catInput || catInput.value.trim() !== '') return;
        pIdx = (pIdx + 1) % prompts.length;
        catInput.setAttribute('placeholder', prompts[pIdx]);
      }, 3600);
    }

    catInput.addEventListener('input', () => {
      catalogViewState.search = catInput.value.trim();
      if (catClear) catClear.hidden = catInput.value.length === 0;
      applyCategoryFilter();
    });
  }
  if (catClear && catInput) {
    catClear.addEventListener('click', () => {
      catInput.value = '';
      catalogViewState.search = '';
      catClear.hidden = true;
      applyCategoryFilter();
      catInput.focus();
    });
  }

  // Header Quick Search Drawer
  const searchBtn = document.getElementById('navSearchBtn');
  const drawer = document.getElementById('headerSearchDrawer');
  const drawerInput = document.getElementById('headerSearchInput');
  const drawerClear = document.getElementById('headerSearchClearBtn');
  const drawerClose = document.getElementById('closeHeaderSearchBtn');
  const drawerResults = document.getElementById('headerSearchResults');

  const closeSearchDrawer = ({ restoreFocus = false } = {}) => {
    if (!drawer) return;
    drawer.hidden = true;
    if (searchBtn) searchBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus && searchBtn) searchBtn.focus();
  };

  const renderDrawerResults = (rawQ) => {
    if (!drawerResults) return;
    const q = String(rawQ || '').trim().toLowerCase();
    if (!q) {
      drawerResults.hidden = true;
      drawerResults.innerHTML = '';
      return;
    }
    const tokens = q.split(/\s+/);
    const items = Array.from(loadedProductsMap.values());
    if (items.length === 0) {
      drawerResults.innerHTML = `<div class="header-search-empty">Press Enter to search across collection</div>`;
      drawerResults.hidden = false;
      return;
    }
    const matches = items.filter(p => {
      const hay = `${p.name} ${p.category} ${p.cardDesc} ${p.popupDesc} ${(p.specs || []).map(s => s.value).join(' ')}`.toLowerCase();
      return tokens.every(t => hay.includes(t));
    }).slice(0, 6);

    if (matches.length === 0) {
      drawerResults.innerHTML = `<div class="header-search-empty">No pieces found for "${escapeHTML(rawQ)}"</div>`;
      drawerResults.hidden = false;
      return;
    }
    drawerResults.innerHTML = matches.map(p => `
      <button type="button" class="header-search-row quick-view-trigger" data-sku="${escapeHTML(p.sku)}" data-slug="${escapeHTML(p.slug)}">
        <img src="${escapeHTML(optimizeDriveImageUrl(p.img || p.fallbackImg, 160))}" alt="${escapeHTML(p.name)}" width="44" height="44" referrerPolicy="no-referrer" />
        <span class="header-search-row-text">
          <strong>${escapeHTML(p.name)}</strong>
          <small>${escapeHTML(p.category)}</small>
        </span>
        <span class="header-search-row-price">₹${Number(p.finalPrice || 0).toLocaleString('en-IN')}</span>
      </button>
    `).join('');
    drawerResults.hidden = false;
  };

  if (searchBtn && drawer) {
    searchBtn.addEventListener('click', () => {
      const willOpen = drawer.hidden;
      drawer.hidden = !willOpen;
      searchBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      if (willOpen && drawerInput) {
        setTimeout(() => drawerInput.focus(), 40);
      }
    });
  }
  if (drawerClose) drawerClose.addEventListener('click', () => closeSearchDrawer({ restoreFocus: true }));
  if (drawerInput) {
    drawerInput.addEventListener('input', () => {
      if (drawerClear) drawerClear.hidden = drawerInput.value.length === 0;
      renderDrawerResults(drawerInput.value);
    });
    drawerInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSearchDrawer({ restoreFocus: true });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const val = drawerInput.value.trim();
        closeSearchDrawer();
        if (document.getElementById('productGrid')) {
          selectShopFilterAndScroll({ category: 'all', search: val, scroll: true });
        } else {
          window.location.href = '/#shop';
        }
      }
    });
  }
  if (drawerClear && drawerInput) {
    drawerClear.addEventListener('click', () => {
      drawerInput.value = '';
      drawerClear.hidden = true;
      renderDrawerResults('');
      drawerInput.focus();
    });
  }
  if (drawerResults) {
    drawerResults.addEventListener('click', (e) => {
      if (e.target.closest('.quick-view-trigger')) {
        closeSearchDrawer();
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const tag = (document.activeElement && document.activeElement.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (searchBtn && drawer) {
        e.preventDefault();
        drawer.hidden = false;
        searchBtn.setAttribute('aria-expanded', 'true');
        if (drawerInput) drawerInput.focus();
      }
    }
  });

  window.addEventListener('panooja:cart-updated', syncShopShippingProgress);
  window.addEventListener('panooja:offers-updated', syncQuickViewPromoNudge);

  // Header, Mobile Menu, Footer & Slide-Out Wishlist Drawer Controls
  const navWishlistBtn = document.getElementById('navWishlistBtn');
  if (navWishlistBtn) {
    navWishlistBtn.addEventListener('click', () => openWishlistDrawer(navWishlistBtn));
  }
  const mobileMenuWishlistBtn = document.getElementById('mobileMenuWishlistBtn');
  if (mobileMenuWishlistBtn) {
    mobileMenuWishlistBtn.addEventListener('click', () => {
      closeMobileMenu(false);
      openWishlistDrawer();
    });
  }
  const footerWishlistLink = document.getElementById('footerWishlistLink');
  if (footerWishlistLink && document.getElementById('wishlistDrawer')) {
    footerWishlistLink.addEventListener('click', (e) => {
      e.preventDefault();
      openWishlistDrawer(footerWishlistLink);
    });
  }
  const closeWishlistBtn = document.getElementById('closeWishlistDrawer');
  const wishlistBackdrop = document.getElementById('wishlistDrawerBackdrop');
  if (closeWishlistBtn) closeWishlistBtn.addEventListener('click', () => closeWishlistDrawer());
  if (wishlistBackdrop) wishlistBackdrop.addEventListener('click', () => closeWishlistDrawer());

  const exploreWishlistEmptyBtn = document.getElementById('exploreWishlistEmptyBtn');
  if (exploreWishlistEmptyBtn) {
    exploreWishlistEmptyBtn.addEventListener('click', () => {
      closeWishlistDrawer({ restoreFocus: false });
      const shopEl = document.getElementById('shop');
      if (shopEl) shopEl.scrollIntoView({ behavior: 'smooth' });
    });
  }

  const viewWishlistInShopBtn = document.getElementById('viewWishlistInShopBtn');
  if (viewWishlistInShopBtn) {
    viewWishlistInShopBtn.addEventListener('click', () => {
      closeWishlistDrawer({ restoreFocus: false });
      selectShopFilterAndScroll({ category: 'all', priceFilter: 'all', savedOnly: true, scroll: true });
    });
  }

  const addAllWishlistToCartBtn = document.getElementById('addAllWishlistToCartBtn');
  if (addAllWishlistToCartBtn) {
    addAllWishlistToCartBtn.addEventListener('click', () => {
      const skus = Array.from(wishlistSkus);
      const validItems = skus
        .map(s => loadedProductsMap.get(s) || allCatalogProductsMap.get(s))
        .filter(p => p && !p.isOutOfStock);
      if (validItems.length === 0) return;
      closeWishlistDrawer({ restoreFocus: false });
      validItems.forEach((prod, idx) => {
        if (typeof window.addToCart === 'function') {
          window.addToCart({
            id: prod.sku,
            sku: prod.sku,
            slug: prod.slug,
            title: prod.name,
            price: Number(prod.finalPrice) || 0,
            img: (prod.images && prod.images[0]) || prod.img,
            category: prod.category,
            stock: prod.currentStockNum,
            quantity: 1
          }, idx === validItems.length - 1 ? addAllWishlistToCartBtn : null);
        }
      });
    });
  }

  const drawerWishlistItemsEl = document.getElementById('drawerWishlistItems');
  if (drawerWishlistItemsEl) {
    drawerWishlistItemsEl.addEventListener('click', (e) => {
      const removeBtn = e.target.closest('[data-wishlist-remove]');
      if (removeBtn) {
        toggleWishlistSku(removeBtn.getAttribute('data-wishlist-remove'));
        return;
      }
      const addBtn = e.target.closest('[data-wishlist-add]');
      if (addBtn) {
        const sku = addBtn.getAttribute('data-wishlist-add');
        const prod = loadedProductsMap.get(sku) || allCatalogProductsMap.get(sku);
        if (prod && !prod.isOutOfStock && typeof window.addToCart === 'function') {
          closeWishlistDrawer({ restoreFocus: false });
          window.addToCart({
            id: prod.sku,
            sku: prod.sku,
            slug: prod.slug,
            title: prod.name,
            price: Number(prod.finalPrice) || 0,
            img: (prod.images && prod.images[0]) || prod.img,
            category: prod.category,
            stock: prod.currentStockNum,
            quantity: 1
          }, document.getElementById('navCart'));
        }
        return;
      }
      const qvTrigger = e.target.closest('.wishlist-qv-trigger[data-sku]');
      if (qvTrigger) {
        const sku = qvTrigger.getAttribute('data-sku');
        closeWishlistDrawer({ restoreFocus: false });
        if (sku && typeof openQuickView === 'function') {
          openQuickView(sku, true, document.getElementById('navWishlistBtn'));
        }
      }
    });
  }

  syncWishlistButtonsUI();
  syncShopShippingProgress();
  syncQuickViewPromoNudge();
}
initEnhancedDiscoveryControls();

// Category Trigger clicks (e.g. from Collections or The Edit cards)
const categoryTriggers = document.querySelectorAll('.category-trigger');
if (categoryTriggers.length > 0) {
  categoryTriggers.forEach(trigger => {
    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      const targetFilter = trigger.getAttribute('data-filter-target');
      if (targetFilter) {
        const targetBtn = document.querySelector(`.filter-btn[data-filter="${escapeCssSelectorValue(targetFilter)}"]`);
        if (targetBtn) {
          filterBtns.forEach(b => b.classList.remove('active'));
          targetBtn.classList.add('active');
          applyCategoryFilter();
        }
      }
      const shopSection = document.getElementById('shop');
      if (shopSection) {
        shopSection.scrollIntoView({ behavior: 'smooth' });
      }
    });
  });
}

// Hydrate header category links & cart reconciliation across non-catalog pages (policy pages, cart, checkout, 404)
async function hydrateHeaderCategories() {
  let hasCachedCats = false;
  try {
    const cached = sessionStorage.getItem('panooja_live_categories');
    if (cached) {
      const parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) {
        renderHeaderCategoryLinks(parsed);
        hasCachedCats = true;
      }
    }
  } catch (e) {}

  let hasStoredCart = false;
  try {
    const rawCart = localStorage.getItem('panooja_cart');
    const parsedCart = rawCart ? JSON.parse(rawCart) : [];
    hasStoredCart = Array.isArray(parsedCart) && parsedCart.length > 0;
  } catch (e) {}

  const isCartOrCheckoutPage = Boolean(document.getElementById('cartContainer') || document.getElementById('pageCheckoutForm'));
  if (hasCachedCats && !(isCartOrCheckoutPage && hasStoredCart)) {
    return;
  }

  try {
    const res = await fetch(`${GOOGLE_SHEETS_CSV_URL}&_t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return;
    const csvData = await res.text();
    const parsed = parseCatalogRows(csvData);
    if (!parsed) return;

    allCatalogProductsMap.clear();
    loadedProductsMap.clear();
    loadedProductsBySlugMap.clear();
    parsed.allRows.forEach(p => {
      allCatalogProductsMap.set(p.sku, p);
      if (p.isActive) {
        loadedProductsMap.set(p.sku, p);
        if (p.slug) loadedProductsBySlugMap.set(p.slug.toLowerCase(), p);
      }
    });

    const keysList = CATEGORY_NAV_CONFIG
      .filter(c => (parsed.categoryCounts.get(c.key) || 0) > 0)
      .map(c => c.key);
    try { sessionStorage.setItem('panooja_live_categories', JSON.stringify(keysList)); } catch (e) {}
    renderHeaderCategoryLinks(keysList);

    if (typeof window.reconcileCartWithCatalog === 'function') {
      window.reconcileCartWithCatalog(allCatalogProductsMap);
    }
  } catch (e) {}
}

function initSsrQuickViewDialog() {
  const qvModal = document.getElementById('quickViewModal');
  if (!qvModal) return;
  const isSsrOpen = document.body.classList.contains('quick-view-open') || qvModal.classList.contains('open');
  if (isSsrOpen && typeof window.PanoojaDialog !== 'undefined') {
    window.PanoojaDialog.open(qvModal, null, () => closeQuickView(true));
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initSsrQuickViewDialog, { once: true });
} else {
  initSsrQuickViewDialog();
}

// Initialize live products on DOM load, plus apply ?category= filter & header nav sync
if (document.getElementById('productGrid')) {
  // Synchronously pre-hydrate header categories from session cache to avoid back-navigation nav jump
  try {
    const cachedCats = sessionStorage.getItem('panooja_live_categories');
    if (cachedCats) {
      const parsedCats = JSON.parse(cachedCats);
      if (Array.isArray(parsedCats) && parsedCats.length > 0) {
        renderHeaderCategoryLinks(parsedCats);
      }
    }
  } catch (e) {}
  loadLiveProducts().then(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const rawUrlCat = searchParams.get('category');
    const isSavedFilter = searchParams.get('saved') === '1';
    const urlCat = rawUrlCat ? normalizeCategory(rawUrlCat) : '';
    if (urlCat) {
      const btn = document.querySelector(`.category-filter-wrap .filter-btn[data-filter="${escapeCssSelectorValue(urlCat)}"]`);
      if (btn && !btn.hidden) {
        document.querySelectorAll('.category-filter-wrap .filter-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        applyCategoryFilter();
        setActiveDesktopNav(urlCat);
      }
    }
    if (isSavedFilter) {
      selectShopFilterAndScroll({ savedOnly: true, scroll: false });
    }
    if (window.location.hash === '#shop' || urlCat || isSavedFilter) {
      const shopEl = document.getElementById('shop');
      if (shopEl) {
        requestAnimationFrame(() => {
          shopEl.scrollIntoView({ behavior: 'auto' });
        });
      }
    } else if (window.location.hash) {
      const targetId = window.location.hash.slice(1);
      const targetEl = targetId ? document.getElementById(targetId) : null;
      if (targetEl) {
        requestAnimationFrame(() => {
          targetEl.scrollIntoView({ behavior: 'auto' });
        });
      }
    }
    initScrollNavHighlight();
  });
} else {
  hydrateHeaderCategories();
}

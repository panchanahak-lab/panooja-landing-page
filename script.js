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
    ['quickViewModal', 'cartDrawer', 'checkoutModal', 'authModal', 'mobileMenuOverlay', 'imageZoomOverlay'].forEach(id => {
      const node = document.getElementById(id);
      if (!node) return;
      if (!node.getAttribute('role')) node.setAttribute('role', 'dialog');
      node.setAttribute('aria-modal', 'true');
      const isOpen = node.classList.contains('open') ||
        node.classList.contains('is-open') ||
        (id === 'quickViewModal' && document.body.classList.contains('quick-view-open')) ||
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
    }, signalOpt);
    this.viewport.addEventListener('mouseleave', () => {
      this.isHovering = false;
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
        this.prev();
        this.stopTimer();
        if (!this.isPaused && !this.isHovering && !this.isFocusInside) this.startTimer();
      }, signalOpt);
    }
    if (this.nextBtn) {
      this.nextBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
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

  const heroImg = document.getElementById('heroImg');
  if (heroImg) {
    const heroCfg = String(cfg.HERO_IMAGE || '').trim();
    if (heroCfg) {
      updatePictureWithUrl(heroImg, heroCfg, heroImg.alt, '/hero-editorial.jpg');
    }
  }

  const storyImg = document.getElementById('storyImg');
  if (storyImg) {
    const storyCfg = String(cfg.STORY_IMAGE || '').trim();
    if (storyCfg) {
      updatePictureWithUrl(storyImg, storyCfg, storyImg.alt, '/story-editorial.jpg');
    }
  }
}
applyConfiguredFeatureImages();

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
  description: 'Shop waterproof, anti-tarnish everyday jewellery at PANOOJA India. 304L stainless steel earrings, pendants & chains with free shipping over ₹799.',
  canonical: 'https://www.panooja.com/',
  ogType: 'website',
  ogTitle: 'PANOOJA — Waterproof & Anti-Tarnish Jewellery India',
  ogDescription: 'Shop waterproof, anti-tarnish everyday jewellery at PANOOJA India. 304L stainless steel earrings, pendants & chains with free shipping over ₹799.',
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
  DEFAULT_SEO.description = `Shop waterproof, anti-tarnish everyday jewellery at PANOOJA India. 304L stainless steel ${categoryListLower} with free shipping over ₹799.`;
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
          'minValue': 2,
          'maxValue': 5,
          'unitCode': 'DAY'
        }
      }
    },
    'hasMerchantReturnPolicy': {
      '@type': 'MerchantReturnPolicy',
      'applicableCountry': 'IN',
      'returnPolicyCategory': 'https://schema.org/MerchantReturnFiniteReturnWindow',
      'merchantReturnDays': 7,
      'returnMethod': 'https://schema.org/ReturnByMail',
      'returnFees': 'https://schema.org/FreeReturn',
      'description': '7-day replacement for damaged, defective or wrong items (uncut unboxing video required).'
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

// Hide filter buttons and homepage category cards with 0 live products; number visible category cards 01, 02...
function updateCategoryVisibility(categoryCounts) {
  const buttons = document.querySelectorAll('.category-filter-wrap .filter-btn');
  let activeWasHidden = false;

  buttons.forEach(btn => {
    const filter = btn.getAttribute('data-filter');
    if (filter === 'all') {
      btn.hidden = false;
      btn.style.display = '';
      return;
    }
    const count = categoryCounts.get(filter) || 0;
    const hasItems = count > 0;
    btn.hidden = !hasItems;
    btn.style.display = hasItems ? '' : 'none';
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

// Category Filter Logic
function applyCategoryFilter() {
  const activeBtn = document.querySelector('.filter-btn.active');
  const filter = activeBtn ? activeBtn.getAttribute('data-filter') : 'all';
  const productCards = document.querySelectorAll('.product-card');
  const emptyMsg = document.getElementById('emptyCategoryMsg');
  const productGrid = document.getElementById('productGrid');
  
  let visibleCount = 0;
  productCards.forEach((card, idx) => {
    const cardCategory = card.getAttribute('data-category');
    if (filter === 'all' || filter === cardCategory) {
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

  if (emptyMsg) {
    emptyMsg.style.display = visibleCount === 0 ? 'block' : 'none';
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

    formattedProducts.forEach((productObj) => {
      const {
        sku, slug, name, category, categoryKey, cardDesc, offerTag,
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

      // Price Row (MRP strike-through only when optional MRP column > selling price; no % OFF badge)
      let priceHtml = `<span class="product-final-price">₹${finalPriceNum.toLocaleString('en-IN')}</span>`;
      if (mrpNum > finalPriceNum) {
        priceHtml += `<span class="product-mrp">MRP ₹${mrpNum.toLocaleString('en-IN')}</span>`;
      }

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
          <span class="product-category-tag">${escapeHTML(category)}</span>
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

    // Hide empty categories, sync distinct category/signature/feature images, and apply active filter
    updateCategoryVisibility(categoryCounts);
    updateCategoryCardImages(formattedProducts);
    applyConfiguredFeatureImages();
    renderSignatureCollection(formattedProducts);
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

  syncQuickViewQtyUI();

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
    }
  });
  qvPlus.addEventListener('click', () => {
    if (!currentQuickViewProduct || currentQuickViewProduct.isOutOfStock) return;
    const maxQty = getProductMaxQty(currentQuickViewProduct);
    if (currentQuickViewQty < maxQty) {
      currentQuickViewQty++;
      syncQuickViewQtyUI();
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
    const rawUrlCat = new URLSearchParams(window.location.search).get('category');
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
    if (window.location.hash === '#shop' || urlCat) {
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

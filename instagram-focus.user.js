// ==UserScript==
// @name         Instagram Focus
// @description  Following-only feed, no Reels or Explore, reels only when opened from DMs, no swiping to the next reel
// @version      1.0
// @match        https://www.instagram.com/*
// @run-at       document-start
// @inject-into  content
// @updateURL    https://raw.githubusercontent.com/flying-developer/instagram-focus/main/instagram-focus.user.js
// @downloadURL  https://raw.githubusercontent.com/flying-developer/instagram-focus/main/instagram-focus.user.js
// ==/UserScript==

(() => {
  'use strict';

  // ───────────────────────── Settings ─────────────────────────
  const CONFIG = {
    // Send the home page to Instagram's chronological "Following" feed.
    // If Instagram ever drops this option and you see reload loops, set to false.
    useFollowingFeed: true,

    // Also hide reels posted by accounts you DO follow (you said: reels only via DMs).
    hideReelsInFeed: true,

    // Keep the people-search page (/explore/search/) but block the Explore grid.
    // Set to false to block search as well.
    allowSearch: true,

    // Where blocked pages send you.
    blockedRedirect: '/',

    // Instagram UI text. Change these if your Instagram isn't in English.
    text: {
      follow: ['Follow'],
      sponsored: ['Sponsored', 'Ad'],
      suggested: ['Suggested for you', 'Suggested posts', 'Suggested reels', 'Suggested accounts'],
    },
  };
  // ────────────────────────────────────────────────────────────

  const T = CONFIG.text;
  const HOME = CONFIG.useFollowingFeed ? '/?variant=following' : '/';
  const ALLOW_KEY = 'igf-allowed-reels';
  const root = document.documentElement;

  // ---------- Reels opened from DMs (remembered for this tab) ----------
  const getAllowed = () => {
    try { return new Set(JSON.parse(sessionStorage.getItem(ALLOW_KEY) || '[]')); }
    catch { return new Set(); }
  };
  const allowReel = (id) => {
    const s = getAllowed();
    s.add(id);
    try { sessionStorage.setItem(ALLOW_KEY, JSON.stringify([...s].slice(-200))); } catch {}
  };
  const reelId = (path) => {
    const m = path.match(/^\/reels?\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
  };

  // Tapping a reel link inside a DM thread allows that reel.
  document.addEventListener('click', (e) => {
    if (!location.pathname.startsWith('/direct/')) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    const id = reelId(new URL(a.href, location.origin).pathname);
    if (id) allowReel(id);
  }, true);

  // ---------- CSS (applied before the page renders) ----------
  const css = `
    a[href="/reels/"], a[href$="/reels/"] { display: none !important; }
    ${CONFIG.allowSearch ? '' : 'a[href="/explore/"] { display: none !important; }'}
    ${CONFIG.hideReelsInFeed ? 'html.igf-home article:has(a[href*="/reel/"]) { display: none !important; }' : ''}
    .igf-hidden { display: none !important; }
    html.igf-blocked body { visibility: hidden !important; }
    html.igf-lock, html.igf-lock body {
      overflow: hidden !important;
      overscroll-behavior: none !important;
      touch-action: none !important;
    }
    html.igf-lock * { scroll-snap-type: none !important; overscroll-behavior: none !important; }
  `;
  const style = document.createElement('style');
  style.textContent = css;
  (document.head || root).appendChild(style);

  // ---------- URL rules ----------
  function decide(path, prevPath) {
    // Home → Following feed (with a guard so it can't loop)
    if (path === '/' && CONFIG.useFollowingFeed && !/variant=following/.test(location.search)) {
      const last = +sessionStorage.getItem('igf-home-redirect') || 0;
      if (Date.now() - last > 5000) {
        sessionStorage.setItem('igf-home-redirect', String(Date.now()));
        return HOME;
      }
      return null;
    }

    // Explore
    if (path === '/explore' || path === '/explore/') {
      return CONFIG.allowSearch ? '/explore/search/' : CONFIG.blockedRedirect;
    }
    if (path.startsWith('/explore/')) {
      return CONFIG.allowSearch && path.startsWith('/explore/search') ? null : CONFIG.blockedRedirect;
    }

    // Reels tab
    if (/^\/reels\/?$/.test(path)) return CONFIG.blockedRedirect;

    // A single reel: only if it came from a DM
    const id = reelId(path);
    if (id) {
      if (prevPath && prevPath.startsWith('/direct/')) { allowReel(id); return null; }
      if (getAllowed().has(id)) return null;
      // Swiped/auto-advanced from an allowed reel → go back to it
      const prevId = prevPath && reelId(prevPath);
      if (prevId && getAllowed().has(prevId)) return prevPath;
      return CONFIG.blockedRedirect;
    }

    // Reels tab on someone's profile → their main profile
    if (/^\/[^/]+\/reels\/?$/.test(path)) return path.replace(/reels\/?$/, '');

    return null;
  }

  let lastPath = null;
  let lastFull = null;
  function checkRoute() {
    const path = location.pathname;
    const full = path + location.search;
    if (full === lastFull) return;
    const prev = lastPath;
    lastPath = path;
    lastFull = full;

    const target = decide(path, prev);
    if (target && target !== full) {
      root.classList.add('igf-blocked');
      location.replace(target);
      return;
    }
    root.classList.remove('igf-blocked');
    root.classList.toggle('igf-lock', !!reelId(path));
    root.classList.toggle('igf-home', path === '/');
  }

  // ---------- No scrolling while watching a reel ----------
  const isLocked = (target) => {
    if (root.classList.contains('igf-lock')) return true;
    // Reel playing in a pop-up inside a DM thread
    if (location.pathname.startsWith('/direct/') && target instanceof Element) {
      const dialog = target.closest('[role="dialog"]');
      return !!(dialog && dialog.querySelector('video'));
    }
    return false;
  };
  const blockScroll = (e) => {
    if (isLocked(e.target)) { e.preventDefault(); e.stopPropagation(); }
  };
  for (const type of ['touchmove', 'wheel']) {
    window.addEventListener(type, blockScroll, { capture: true, passive: false });
  }
  const SCROLL_KEYS = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' ', 'j', 'k'];
  window.addEventListener('keydown', (e) => {
    if (SCROLL_KEYS.includes(e.key) && isLocked(e.target)) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  // ---------- Feed: hide anything not from people you follow ----------
  const norm = (s) => (s || '').trim();

  function shouldHide(article) {
    for (const el of article.querySelectorAll('button, div[role="button"], span')) {
      const t = norm(el.textContent);
      // A "Follow" button on a post means you don't follow that account
      if (el.matches('button, div[role="button"]') && T.follow.includes(t)) return true;
      if (el.childElementCount === 0 && (T.sponsored.includes(t) || T.suggested.includes(t))) return true;
    }
    if (CONFIG.hideReelsInFeed && article.querySelector('a[href*="/reel/"]')) return true;
    return false;
  }

  function filterFeed() {
    if (location.pathname !== '/') return;

    for (const article of document.querySelectorAll('article:not(.igf-hidden)')) {
      if (shouldHide(article)) article.classList.add('igf-hidden');
    }

    // "Suggested for you" blocks that sit between posts (e.g. account carousels)
    for (const el of document.querySelectorAll('span, h2, h3, h4')) {
      if (el.childElementCount || !T.suggested.includes(norm(el.textContent))) continue;
      if (el.closest('article, .igf-hidden')) continue;
      let node = el;
      let found = false;
      while (node.parentElement && node.parentElement !== document.body) {
        if (node.parentElement.querySelector('article')) { found = true; break; }
        node = node.parentElement;
      }
      if (found) node.classList.add('igf-hidden');
    }
  }

  // ---------- Run ----------
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; checkRoute(); filterFeed(); }, 150);
  };

  checkRoute();
  new MutationObserver(schedule).observe(root, { childList: true, subtree: true });
  setInterval(checkRoute, 300);          // Instagram changes pages without reloading
  window.addEventListener('popstate', checkRoute);
})();

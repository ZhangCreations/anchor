import { MAX_BODY_TEXT_CHARS } from '../shared/constants.js';
import { createReviewId } from '../shared/review-utils.js';

const OVERLAY_ID = '__smart_blocker_review_overlay__';
const MAX_HEADINGS = 12;
const STRONG_TEXT_THRESHOLD_CHARS = 1200;
const MINIMUM_TEXT_THRESHOLD_CHARS = 400;
const TITLE_STABLE_MS = 400;
const SHORT_QUIET_WINDOW_MS = 300;
const SAMPLE_INTERVAL_MS = 250;
const FALLBACK_DELAY_MS = 1800;
const MAX_WAIT_MS = 4000;
const MIN_MAIN_CONTENT_CHARS = 400;
const TEXT_GROWTH_STABLE_DELTA = 80;

let currentReviewToken = 0;
let activeReviewUrl = null;
let latestReviewSnapshot = null;
let latestReviewReadiness = null;
let lastReviewedHostname = null;
let activeReviewId = null;

function log(...args) {
  console.log('[SmartBlocker][content]', ...args);
}

function isExtensionPage(url) {
  return url.startsWith('chrome-extension://') || url.startsWith('chrome://') || url.startsWith('about:');
}

function normalizeText(value) {
  return (value || '').replace(/\s+/g, ' ').trim();
}

function ensureOverlay(url) {
  let overlay = document.getElementById(OVERLAY_ID);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.setAttribute('role', 'presentation');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:2147483647',
      'background:rgba(13,18,28,0.94)',
      'backdrop-filter:blur(6px)',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'font-family:ui-sans-serif,system-ui,sans-serif',
      'color:#f8fafc',
      'pointer-events:auto',
      'cursor:progress',
    ].join(';');

    const panel = document.createElement('div');
    panel.style.cssText = [
      'max-width:440px',
      'padding:24px 28px',
      'border:1px solid rgba(255,255,255,0.14)',
      'border-radius:18px',
      'background:rgba(15,23,42,0.88)',
      'box-shadow:0 20px 50px rgba(0,0,0,0.35)',
      'text-align:center',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'Checking page relevance...';
    title.style.cssText = 'font-size:18px;font-weight:700;margin-bottom:8px;';

    const subtitle = document.createElement('div');
    subtitle.dataset.role = 'subtitle';
    subtitle.style.cssText = 'font-size:14px;line-height:1.5;color:rgba(248,250,252,0.78);';

    panel.append(title, subtitle);
    overlay.append(panel);
  }

  const subtitle = overlay.querySelector('[data-role="subtitle"]');
  if (subtitle) subtitle.textContent = `Smart Blocker is waiting for meaningful page content on ${new URL(url).hostname}.`;

  if (!overlay.isConnected) {
    const root = document.documentElement || document.body;
    root?.appendChild(overlay);
  }
}

function clearOverlay() {
  document.getElementById(OVERLAY_ID)?.remove();
}

function isProbablyVisible(element) {
  if (!element || element.id === OVERLAY_ID) return false;
  const style = window.getComputedStyle(element);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (element.getAttribute('aria-hidden') === 'true') return false;
  return true;
}

function getCandidateContainers() {
  const selectors = ['main', 'article', '[role="main"]', '#main', '.main', '.article', '.post', '.content'];
  const seen = new Set();
  const nodes = [];

  for (const selector of selectors) {
    for (const node of document.querySelectorAll(selector)) {
      if (!(node instanceof HTMLElement)) continue;
      if (!isProbablyVisible(node)) continue;
      if (node.closest(`#${OVERLAY_ID}`)) continue;
      if (seen.has(node)) continue;
      seen.add(node);
      nodes.push(node);
    }
  }

  return nodes;
}

function extractTextFromRoot(root, limit = MAX_BODY_TEXT_CHARS) {
  if (!root) return '';

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const text = normalizeText(node.textContent || '');
      if (!text) return NodeFilter.FILTER_REJECT;

      const parent = node.parentElement;
      if (!parent || parent.id === OVERLAY_ID) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`#${OVERLAY_ID}`)) return NodeFilter.FILTER_REJECT;
      if (parent.closest('nav, footer, aside, form, dialog, [role="navigation"], [role="banner"], [role="contentinfo"]')) {
        return NodeFilter.FILTER_REJECT;
      }
      if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG'].includes(parent.tagName)) return NodeFilter.FILTER_REJECT;
      if (!isProbablyVisible(parent)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const parts = [];
  let totalChars = 0;
  while (walker.nextNode()) {
    const text = normalizeText(walker.currentNode.textContent || '');
    if (!text) continue;
    parts.push(text);
    totalChars += text.length + 1;
    if (totalChars >= limit) break;
  }

  return parts.join(' ').slice(0, limit);
}

function extractVisibleBodyText() {
  const containers = getCandidateContainers();
  for (const container of containers) {
    const text = extractTextFromRoot(container);
    if (text.length >= MIN_MAIN_CONTENT_CHARS) return text;
  }

  return document.body ? extractTextFromRoot(document.body) : '';
}

function extractHeadings() {
  return [...document.querySelectorAll('h1, h2, h3')]
    .map(node => normalizeText(node.textContent || ''))
    .filter(Boolean)
    .filter((value, index, list) => list.indexOf(value) === index)
    .slice(0, MAX_HEADINGS);
}

function extractDescription() {
  const selectors = [
    'meta[property="og:description"]',
    'meta[name="description"]',
    'meta[name="twitter:description"]',
  ];

  for (const selector of selectors) {
    const value = normalizeText(document.querySelector(selector)?.getAttribute('content') || '');
    if (value) return value;
  }
  return '';
}

function buildSnapshot() {
  return {
    title: normalizeText(document.title),
    description: extractDescription(),
    headings: extractHeadings(),
    bodyText: extractVisibleBodyText(),
    capturedAt: Date.now(),
  };
}

function summarizeSnapshot(snapshot) {
  return {
    title: snapshot.title,
    headingCount: snapshot.headings.length,
    bodyTextLength: snapshot.bodyText.length,
    bodyPreview: snapshot.bodyText.slice(0, 300),
  };
}

function buildSnapshotSignature(snapshot) {
  return {
    title: normalizeText(snapshot?.title || ''),
    headings: (snapshot?.headings || []).map(normalizeText).slice(0, 3).join(' | '),
    bodyPrefix: normalizeText((snapshot?.bodyText || '').slice(0, 500)),
  };
}

function hasMeaningfulContentChange(currentSnapshot, baselineSnapshot) {
  if (!baselineSnapshot) return true;

  const currentSig = buildSnapshotSignature(currentSnapshot);
  const baselineSig = buildSnapshotSignature(baselineSnapshot);

  return currentSig.title !== baselineSig.title
    || currentSig.headings !== baselineSig.headings
    || currentSig.bodyPrefix !== baselineSig.bodyPrefix;
}

function isDocumentReady() {
  return document.readyState === 'interactive' || document.readyState === 'complete';
}

function waitForReadablePage(url, token, reviewId, previousTitle = null, baselineSnapshot = null) {
  return new Promise(resolve => {
    const startedAt = Date.now();
    let domReady = isDocumentReady();
    let lcpSeen = false;
    let lcpTime = null;
    let lastMutationAt = Date.now();
    let resolved = false;
    let textLength = 0;
    let mainContentDetected = false;
    let lastTextLength = 0;
    let lastMeaningfulGrowthAt = Date.now();
    let lastTitle = normalizeText(document.title);
    let lastTitleChangeAt = Date.now();
    // For SPA navigations, the DOM still shows the previous page's title at
    // the moment beginReview fires. titleEverChanged tracks whether the title
    // has actually moved away from that stale value yet.
    const isSpaNavigation = previousTitle != null && previousTitle.length > 0;
    let titleEverChanged = !isSpaNavigation;
    let contentEverChanged = !baselineSnapshot;
    let bestSnapshot = contentEverChanged ? buildSnapshot() : null;
    let bestScore = bestSnapshot ? scoreSnapshot(bestSnapshot) : -1;
    let observer;
    let lcpObserver;
    let sampleTimer;
    let hardTimeout;

    function scoreSnapshot(snapshot) {
      const uniqueWords = new Set(
        snapshot.bodyText
          .toLowerCase()
          .split(/\W+/)
          .filter(word => word.length > 2)
          .slice(0, 400)
      ).size;

      return (
        Math.min(snapshot.bodyText.length, MAX_BODY_TEXT_CHARS) +
        snapshot.headings.length * 200 +
        (snapshot.title ? 250 : 0) +
        (snapshot.description ? 150 : 0) +
        uniqueWords * 3
      );
    }

    const finish = (readyReason) => {
      if (resolved) return;
      resolved = true;

      document.removeEventListener('DOMContentLoaded', onDomReady);
      observer?.disconnect();
      lcpObserver?.disconnect();
      if (sampleTimer) clearInterval(sampleTimer);
      if (hardTimeout) clearTimeout(hardTimeout);

      log('readiness.finish', {
        reviewId,
        url,
        token,
        readyReason,
        lcpSeen,
        lcpTime,
        textLength: bestSnapshot?.bodyText.length || 0,
        quietWindowMs: Date.now() - lastMutationAt,
        growthStableMs: Date.now() - lastMeaningfulGrowthAt,
        title: bestSnapshot?.title || '',
        titleStableMs: Date.now() - lastTitleChangeAt,
        contentEverChanged,
        domReady,
        bestScore,
      });

      resolve({
        readyReason,
        lcpSeen,
        lcpTime,
        textLength: bestSnapshot?.bodyText.length || 0,
        quietWindowMs: Date.now() - lastMutationAt,
        snapshot: bestSnapshot,
      });
    };

    const onDomReady = () => {
      domReady = true;
      log('domcontentloaded', { reviewId, url, token, readyState: document.readyState });
      evaluate();
    };

    const evaluate = () => {
      if (token !== currentReviewToken || activeReviewUrl !== url) {
        finish('cancelled');
        return;
      }

      const snapshot = buildSnapshot();
      textLength = snapshot.bodyText.length;
      mainContentDetected = snapshot.headings.length > 0 || getCandidateContainers().length > 0;
      const previousContentEverChanged = contentEverChanged;
      contentEverChanged = hasMeaningfulContentChange(snapshot, baselineSnapshot);
      if (!previousContentEverChanged && contentEverChanged) {
        log('content.change_detected', {
          reviewId,
          url,
          token,
          baselineSnapshot: baselineSnapshot ? summarizeSnapshot(baselineSnapshot) : null,
          currentSnapshot: summarizeSnapshot(snapshot),
        });
      }
      if (snapshot.title !== lastTitle) {
        lastTitle = snapshot.title;
        lastTitleChangeAt = Date.now();
        if (isSpaNavigation && snapshot.title !== previousTitle) {
          titleEverChanged = true;
        }
      }
      const snapshotScore = scoreSnapshot(snapshot);
      if (contentEverChanged && (bestSnapshot == null || snapshotScore >= bestScore)) {
        bestSnapshot = snapshot;
        bestScore = snapshotScore;
        latestReviewSnapshot = bestSnapshot;
        latestReviewReadiness = {
          lcpSeen,
          lcpTime,
          textLength: bestSnapshot.bodyText.length,
          quietWindowMs: Date.now() - lastMutationAt,
          readyReason: 'best_so_far',
        };
      }

      const growthDelta = textLength - lastTextLength;
      if (growthDelta > TEXT_GROWTH_STABLE_DELTA) {
        lastMeaningfulGrowthAt = Date.now();
      }
      lastTextLength = textLength;

      const elapsedMs = Date.now() - startedAt;
      const quietWindowMs = Date.now() - lastMutationAt;
      const growthStableMs = Date.now() - lastMeaningfulGrowthAt;
      const titleReady = snapshot.title.length > 0;
      const titleStableMs = Date.now() - lastTitleChangeAt;
      const titleStable = titleReady && titleStableMs >= TITLE_STABLE_MS && titleEverChanged;
      const strongTextReady = textLength >= STRONG_TEXT_THRESHOLD_CHARS;
      const minimumTextReady = textLength >= MINIMUM_TEXT_THRESHOLD_CHARS;
      const softStable = quietWindowMs >= SHORT_QUIET_WINDOW_MS || growthStableMs >= SHORT_QUIET_WINDOW_MS;
      const shouldCapture =
        domReady && (
          titleStable && (
            contentEverChanged &&
            strongTextReady ||
            (contentEverChanged && mainContentDetected && softStable) ||
            (contentEverChanged && elapsedMs >= FALLBACK_DELAY_MS && minimumTextReady) ||
            (contentEverChanged && lcpSeen && minimumTextReady && softStable)
          )
        );

      log('readiness.sample', {
        reviewId,
        url,
        token,
        domReady,
        title: snapshot.title,
        previousTitle,
        titleEverChanged,
        contentEverChanged,
        baselineSnapshot: baselineSnapshot ? summarizeSnapshot(baselineSnapshot) : null,
        titleReady,
        titleStable,
        titleStableMs,
        lcpSeen,
        lcpTime,
        textLength,
        mainContentDetected,
        elapsedMs,
        quietWindowMs,
        growthStableMs,
        growthDelta,
        bestScore,
        bestSnapshot: bestSnapshot ? summarizeSnapshot(bestSnapshot) : null,
        strongTextReady,
        minimumTextReady,
        softStable,
        shouldCapture,
      });

      if (shouldCapture) {
        let readyReason = 'fallback';
        if (contentEverChanged && strongTextReady) readyReason = 'title_plus_changed_strong_text';
        else if (contentEverChanged && mainContentDetected && softStable) readyReason = 'title_plus_changed_main_content';
        else if (contentEverChanged && lcpSeen && minimumTextReady && softStable) readyReason = 'title_plus_changed_lcp_text';
        else if (contentEverChanged && elapsedMs >= FALLBACK_DELAY_MS && minimumTextReady) readyReason = 'title_plus_changed_fallback_text';
        finish(readyReason);
      }
    };

    if (!domReady) {
      document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
    }

    observer = new MutationObserver(() => {
      lastMutationAt = Date.now();
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: false,
    });

    if ('PerformanceObserver' in window) {
      try {
        lcpObserver = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          const lastEntry = entries[entries.length - 1];
          if (!lastEntry) return;
          lcpSeen = true;
          lcpTime = lastEntry.startTime;
          log('lcp.seen', {
            reviewId,
            url,
            token,
            lcpTime,
            element: lastEntry.element?.tagName || null,
            size: lastEntry.size ?? null,
          });
          evaluate();
        });
        lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
      } catch {
        lcpObserver = null;
      }
    }

    sampleTimer = window.setInterval(evaluate, SAMPLE_INTERVAL_MS);
    hardTimeout = window.setTimeout(() => {
      const snapshot = buildSnapshot();
      const snapshotScore = scoreSnapshot(snapshot);
      const changedAtTimeout = hasMeaningfulContentChange(snapshot, baselineSnapshot);
      if (changedAtTimeout && (bestSnapshot == null || snapshotScore >= bestScore)) {
        bestSnapshot = snapshot;
        bestScore = snapshotScore;
      }
      finish('timeout');
    }, MAX_WAIT_MS);

    evaluate();
  });
}

async function submitSnapshot(url, token, reviewId, previousTitle, baselineSnapshot) {
  const readiness = await waitForReadablePage(url, token, reviewId, previousTitle, baselineSnapshot);
  if (readiness.readyReason === 'cancelled') return;
  if (token !== currentReviewToken || activeReviewUrl !== url) return;

  const snapshot = readiness.snapshot || buildSnapshot();
  latestReviewSnapshot = snapshot;
  latestReviewReadiness = {
    reviewId,
    lcpSeen: readiness.lcpSeen,
    lcpTime: readiness.lcpTime,
    textLength: snapshot.bodyText.length,
    quietWindowMs: readiness.quietWindowMs,
    readyReason: readiness.readyReason,
  };
  log('snapshot.submit', {
    reviewId,
    url,
    token,
    readiness,
    snapshot: summarizeSnapshot(snapshot),
  });
  chrome.runtime.sendMessage({
    type: 'SUBMIT_PAGE_SNAPSHOT',
    url,
    snapshot,
    readiness: {
      reviewId,
      lcpSeen: readiness.lcpSeen,
      lcpTime: readiness.lcpTime,
      textLength: snapshot.bodyText.length,
      quietWindowMs: readiness.quietWindowMs,
      readyReason: readiness.readyReason,
    },
  }).catch(() => {});

  log('review.summary', {
    reviewId,
    url,
    token,
    action: 'snapshot_submitted',
    readyReason: readiness.readyReason,
    title: snapshot.title,
    bodyTextLength: snapshot.bodyText.length,
  });
}

function beginReview(url, reviewId = createReviewId()) {
  const previousTitle = normalizeText(document.title);
  const baselineSnapshot = buildSnapshot();
  activeReviewUrl = url;
  activeReviewId = reviewId;
  lastReviewedHostname = new URL(url).hostname;
  log('review.hostname_recorded', { reviewId, hostname: lastReviewedHostname });
  currentReviewToken += 1;
  const token = currentReviewToken;
  latestReviewSnapshot = null;
  latestReviewReadiness = null;
  log('review.begin', {
    reviewId,
    url,
    token,
    previousTitle,
    baselineSnapshot: summarizeSnapshot(baselineSnapshot),
    readyState: document.readyState,
  });
  ensureOverlay(url);
  submitSnapshot(url, token, reviewId, previousTitle, baselineSnapshot).catch(() => {});
}

async function handleUrl(url) {
  if (!url || isExtensionPage(url)) return;

  let response;
  try {
    response = await chrome.runtime.sendMessage({ type: 'CHECK_DOMAIN_FAST', url });
  } catch {
    log('check.fast.error', { url });
    return;
  }

  log('check.fast.response', { url, response });

  if (response?.action === 'review') {
    beginReview(url, response.reviewId);
    return;
  }

  activeReviewUrl = null;
  activeReviewId = null;
  currentReviewToken += 1;
  clearOverlay();

  if (response?.action === 'strict_block' || response?.action === 'exact_block') {
    chrome.runtime.sendMessage({
      type: 'FORCE_REDIRECT_BLOCKED',
      url,
      reason: response.action,
    }).catch(() => {});
    window.stop();
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'REQUEST_PAGE_SNAPSHOT') {
    if (!activeReviewUrl || (message.url && message.url !== activeReviewUrl)) {
      return Promise.resolve({ ok: false, reason: 'no_active_review' });
    }

    const snapshot = latestReviewSnapshot || buildSnapshot();
    const readiness = latestReviewReadiness || {
      reviewId: activeReviewId,
      lcpSeen: false,
      lcpTime: null,
      textLength: snapshot.bodyText.length,
      quietWindowMs: 0,
      readyReason: 'forced_snapshot',
    };

    log('snapshot.forced', {
      reviewId: activeReviewId,
      url: activeReviewUrl,
      reason: message.reason || 'background_request',
      snapshot: summarizeSnapshot(snapshot),
    });

    latestReviewSnapshot = snapshot;
    latestReviewReadiness = readiness;
    return Promise.resolve({ ok: true, snapshot, readiness });
  }

  if (message.type === 'CLEAR_REVIEW_OVERLAY') {
    log('overlay.clear', { reviewId: activeReviewId, url: message.url, activeReviewUrl });
    if (!message.url || message.url === activeReviewUrl) {
      activeReviewUrl = null;
      activeReviewId = null;
      currentReviewToken += 1;
      latestReviewSnapshot = null;
      latestReviewReadiness = null;
      clearOverlay();
    }
  }

  if (message.type === 'LLM_REVIEW_RESULT' && message.allowed && message.url === activeReviewUrl) {
    const reviewId = message.reviewId || activeReviewId;
    log('review.allowed', { reviewId, url: message.url, reason: message.reason, matchedTopic: message.matchedTopic });
    log('review.summary', { reviewId, url: message.url, action: 'allowed', matchedTopic: message.matchedTopic, reason: message.reason });
    activeReviewUrl = null;
    activeReviewId = null;
    currentReviewToken += 1;
    latestReviewSnapshot = null;
    latestReviewReadiness = null;
    clearOverlay();
  }
});

log('init', { href: window.location.href, readyState: document.readyState });
handleUrl(window.location.href);

function onSpaNavigation(newUrl, source) {
  log('spa.navigation_raw', { newUrl, source, currentHref: window.location.href });

  let fullUrl;
  try {
    fullUrl = new URL(newUrl, window.location.href).href;
  } catch (e) {
    log('spa.url_parse_failed', { newUrl, source, error: e.message });
    return;
  }

  // If this domain has previously triggered a review in this tab, show the
  // overlay immediately before the async CHECK_DOMAIN_FAST roundtrip to
  // prevent content from being visible during the ~10-50ms gap.
  const hostname = new URL(fullUrl).hostname;
  if (lastReviewedHostname && hostname === lastReviewedHostname) {
    log('spa.proactive_overlay', { fullUrl, hostname, lastReviewedHostname });
    ensureOverlay(fullUrl);
  } else {
    log('spa.no_proactive_overlay', { fullUrl, hostname, lastReviewedHostname });
  }

  handleUrl(fullUrl);
}

function installHistoryHooks(sourceLabel = 'initial') {
  const currentPushState = history.pushState;
  const currentReplaceState = history.replaceState;

  history.pushState = function (...args) {
    log('history.pushState', { args, sourceLabel });
    currentPushState.apply(history, args);
    if (args[2]) {
      onSpaNavigation(String(args[2]), 'pushState');
    } else {
      log('history.pushState.no_url', { args, sourceLabel });
    }
  };

  history.replaceState = function (...args) {
    log('history.replaceState', { args, sourceLabel });
    currentReplaceState.apply(history, args);
    if (args[2]) {
      onSpaNavigation(String(args[2]), 'replaceState');
    } else {
      log('history.replaceState.no_url', { args, sourceLabel });
    }
  };

  return {
    pushState: history.pushState,
    replaceState: history.replaceState,
  };
}

let installedHistoryHooks = installHistoryHooks();

window.addEventListener('popstate', (e) => {
  log('popstate', { href: window.location.href, state: e.state });
  handleUrl(window.location.href);
});

if ('navigation' in window) {
  log('navigation.api.available', {});
  window.navigation.addEventListener('navigate', (event) => {
    const url = event.destination?.url;
    log('navigation.api.navigate', { url, navigationType: event.navigationType });
    if (url) onSpaNavigation(url, 'navigation_api');
  });
} else {
  log('navigation.api.unavailable', {});
}

// Detect if YouTube overrides history.pushState after our wrapper installs.
// Re-install our wrappers if another script replaces them.
setInterval(() => {
  if (history.pushState !== installedHistoryHooks.pushState) {
    log('WARN.pushState_overridden', { newFn: history.pushState.toString().slice(0, 100) });
    installedHistoryHooks = installHistoryHooks('reinstalled_after_override');
  }
  if (history.replaceState !== installedHistoryHooks.replaceState) {
    log('WARN.replaceState_overridden', { newFn: history.replaceState.toString().slice(0, 100) });
    installedHistoryHooks = installHistoryHooks('reinstalled_after_override');
  }
}, 2000);

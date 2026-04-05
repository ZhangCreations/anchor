import {
  getSettings,
  getPendingCheck,
  setPendingCheck,
  removePendingCheck,
  setPageSnapshot,
  removePageSnapshot,
} from '../shared/storage.js';
import { isBlocked, isExactBlocked, isExcludedUrl } from '../shared/domain-utils.js';
import { APPROVAL_TTL_MS, REDIRECT_DEBOUNCE_MS, REVIEW_TIMEOUT_MS, LOCAL_KEYS } from '../shared/constants.js';
import { checkTopicRelevance } from '../shared/llm.js';
import { createReviewId, shouldAcceptTimeoutRescue, summarizeSnapshot } from '../shared/review-utils.js';

const approvedNavigations = new Map();
const reviewInFlight = new Map();
const pendingRedirects = new Set();
const reviewTimeouts = new Map();

async function incrementDailyStat(key) {
  const today = new Date().toISOString().slice(0, 10);
  const storageKey = LOCAL_KEYS.STATS_PREFIX + today;
  const stored = await chrome.storage.local.get(storageKey);
  const stats = stored[storageKey] || { blocked: 0, allowed: 0 };
  stats[key] = (stats[key] || 0) + 1;
  await chrome.storage.local.set({ [storageKey]: stats });
}

function log(...args) {
  console.log('[SmartBlocker][background]', ...args);
}

function normalizeUrl(url) {
  return (url || '').replace(/\/$/, '');
}

function isApproved(tabId, url) {
  const entry = approvedNavigations.get(tabId);
  if (!entry) return false;
  if (Date.now() > entry.expiresAt) {
    approvedNavigations.delete(tabId);
    return false;
  }
  return normalizeUrl(entry.url) === normalizeUrl(url);
}

function approve(tabId, url) {
  approvedNavigations.set(tabId, { url, expiresAt: Date.now() + APPROVAL_TTL_MS });
}

setInterval(() => {
  const now = Date.now();
  for (const [tabId, entry] of approvedNavigations) {
    if (now > entry.expiresAt) approvedNavigations.delete(tabId);
  }
}, 5000);

async function redirectToBlocked(tabId) {
  log('redirect.blocked', { tabId });
  if (pendingRedirects.has(tabId)) return;
  pendingRedirects.add(tabId);
  setTimeout(() => pendingRedirects.delete(tabId), REDIRECT_DEBOUNCE_MS);
  incrementDailyStat('blocked').catch(() => {});

  const blockedUrl = chrome.runtime.getURL('blocked/index.html') + '?tabId=' + tabId;
  try {
    await chrome.tabs.update(tabId, { url: blockedUrl });
  } catch {
    pendingRedirects.delete(tabId);
  }
}

async function clearReviewState(tabId, url) {
  reviewInFlight.delete(tabId);
  const timeoutId = reviewTimeouts.get(tabId);
  if (timeoutId) {
    clearTimeout(timeoutId);
    reviewTimeouts.delete(tabId);
  }
  if (url) await removePageSnapshot(tabId, url).catch(() => {});
}

async function startPendingReview(tabId, url) {
  const pending = await getPendingCheck(tabId);
  if (pending && normalizeUrl(pending.originalUrl) === normalizeUrl(url) && pending.status === 'pending') {
    log('review.pending.skip_duplicate', { tabId, url });
    return pending;
  }

  const reviewId = createReviewId();
  log('review.pending', { tabId, url });
  const pendingReview = {
    originalUrl: url,
    reviewId,
    status: 'pending',
    timestamp: Date.now(),
  };
  await setPendingCheck(tabId, pendingReview);
  return pendingReview;
}

async function failPendingReview(tabId, url, reason) {
  const pending = await getPendingCheck(tabId);
  log('review.timeout', { tabId, url, reviewId: pending?.reviewId || null, reason });
  if (!pending || normalizeUrl(pending.originalUrl) !== normalizeUrl(url)) return;
  if (pending.status !== 'pending') return;

   try {
    const response = await chrome.tabs.sendMessage(tabId, {
      type: 'REQUEST_PAGE_SNAPSHOT',
      url,
      reason: 'timeout_rescue',
    });

    if (response?.ok && shouldAcceptTimeoutRescue(response.snapshot)) {
      log('review.timeout_rescue', {
        tabId,
        url,
        reviewId: pending.reviewId,
        bodyTextLength: response.snapshot.bodyText.length,
        readyReason: response.readiness?.readyReason || null,
      });
      await evaluateSnapshot(tabId, url, {
        ...response.snapshot,
        readiness: {
          ...(response.readiness || {}),
          forcedByTimeout: true,
        },
      });
      return;
    }
  } catch (err) {
    log('review.timeout_rescue_failed', { tabId, url, error: err.message || String(err) });
  }

  await setPendingCheck(tabId, {
    originalUrl: url,
    reviewId: pending.reviewId,
    status: 'error',
    reason,
    timestamp: Date.now(),
  });
  await clearReviewState(tabId, url);
  await redirectToBlocked(tabId);
}

async function evaluateSnapshot(tabId, url, snapshot) {
  const pending = await getPendingCheck(tabId);
  const reviewId = snapshot.readiness?.reviewId || pending?.reviewId || null;
  log('snapshot.received', {
    tabId,
    url,
    reviewId,
    readiness: snapshot.readiness || null,
    snapshot: summarizeSnapshot(snapshot),
  });
  reviewInFlight.set(tabId, { url, startedAt: Date.now() });
  await setPageSnapshot(tabId, url, snapshot);

  const settings = await getSettings();
  if (!pending || normalizeUrl(pending.originalUrl) !== normalizeUrl(url)) {
    await clearReviewState(tabId, url);
    return;
  }

  if (!settings.extensionEnabled || !isBlocked(url, settings.blocklist, settings.blockSubdomains)) {
    log('review.allow_without_llm', { tabId, url, reviewId });
    log('review.summary', { tabId, url, reviewId, action: 'allow_without_llm', title: snapshot.title, bodyTextLength: snapshot.bodyText.length });
    await removePendingCheck(tabId);
    await clearReviewState(tabId, url);
    await chrome.tabs.sendMessage(tabId, { type: 'CLEAR_REVIEW_OVERLAY', url }).catch(() => {});
    return;
  }

  if (!settings.claudeApiKey) {
    log('review.no_key', { tabId, url, reviewId });
    await setPendingCheck(tabId, {
      originalUrl: url,
      reviewId,
      status: 'no-key',
      reason: 'Add your Claude API key in settings to enable topic-based filtering.',
      timestamp: Date.now(),
    });
    await clearReviewState(tabId, url);
    log('review.summary', { tabId, url, reviewId, action: 'no_key', title: snapshot.title, bodyTextLength: snapshot.bodyText.length });
    await redirectToBlocked(tabId);
    return;
  }

  let result;
  try {
    result = await checkTopicRelevance({
      url,
      allowedTopics: settings.allowedTopics,
      apiKey: settings.claudeApiKey,
      model: settings.claudeModel,
      pageSnapshot: snapshot,
    });
  } catch (err) {
    log('review.llm_exception', { tabId, url, reviewId, error: err.message || String(err) });
    result = {
      allowed: false,
      confidence: 'high',
      matched_topic: null,
      reason: `Unexpected AI check failure: ${err.message || 'unknown error'} — blocked by default.`,
      error: true,
    };
  }

  const latestPending = await getPendingCheck(tabId);
  if (!latestPending || normalizeUrl(latestPending.originalUrl) !== normalizeUrl(url)) {
    await clearReviewState(tabId, url);
    return;
  }

  if (result.error) {
    log('review.block_error', { tabId, url, reviewId, reason: result.reason });
    await setPendingCheck(tabId, {
      originalUrl: url,
      reviewId,
      status: 'error',
      reason: result.reason || 'AI check failed — blocked by default.',
      pageTitle: snapshot.title || null,
      timestamp: Date.now(),
    });
    await clearReviewState(tabId, url);
    log('review.summary', { tabId, url, reviewId, action: 'error', reason: result.reason, title: snapshot.title, bodyTextLength: snapshot.bodyText.length });
    await redirectToBlocked(tabId);
    return;
  }

  if (result.allowed) {
    log('review.allowed', { tabId, url, reviewId, reason: result.reason, matchedTopic: result.matched_topic });
    approve(tabId, url);
    await removePendingCheck(tabId);
    await clearReviewState(tabId, url);
    incrementDailyStat('allowed').catch(() => {});
    await chrome.tabs.sendMessage(tabId, {
      type: 'LLM_REVIEW_RESULT',
      url,
      reviewId,
      allowed: true,
      reason: result.reason,
      matchedTopic: result.matched_topic,
    }).catch(() => {});
    log('review.summary', { tabId, url, reviewId, action: 'allowed', matchedTopic: result.matched_topic, reason: result.reason, title: snapshot.title, bodyTextLength: snapshot.bodyText.length });
    await chrome.tabs.sendMessage(tabId, { type: 'CLEAR_REVIEW_OVERLAY', url }).catch(() => {});
    return;
  }

  log('review.blocked', { tabId, url, reviewId, reason: result.reason, matchedTopic: result.matched_topic || null });
  await setPendingCheck(tabId, {
    originalUrl: url,
    reviewId,
    status: 'blocked',
    reason: result.reason || 'This content does not match your allowed topics.',
    matchedTopic: result.matched_topic || null,
    pageTitle: snapshot.title || null,
    timestamp: Date.now(),
  });
  await clearReviewState(tabId, url);
  log('review.summary', { tabId, url, reviewId, action: 'blocked', matchedTopic: result.matched_topic || null, reason: result.reason, title: snapshot.title, bodyTextLength: snapshot.bodyText.length });
  await redirectToBlocked(tabId);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'loading') return;
  const url = changeInfo.url || tab.url;
  if (!url) return;
  log('tabs.onUpdated.loading', { tabId, url });

  (async () => {
    if (isExcludedUrl(url)) {
      // Don't clear the pending check when we redirected to our own blocked page —
      // the blocked page needs it to display the reason.
      const blockedPageBase = chrome.runtime.getURL('blocked/index.html');
      if (!url.startsWith(blockedPageBase)) {
        await removePendingCheck(tabId);
      }
      return;
    }

    const settings = await getSettings();
    if (!settings.extensionEnabled) {
      await removePendingCheck(tabId);
      return;
    }

    if (isApproved(tabId, url)) {
      await removePendingCheck(tabId);
      return;
    }

    if (isExactBlocked(url, settings.blocklist)) {
      const reviewId = createReviewId();
      await setPendingCheck(tabId, {
        originalUrl: url,
        reviewId,
        status: 'exact',
        reason: 'This URL is on your exact block list.',
        timestamp: Date.now(),
      });
      log('review.summary', { tabId, url, reviewId, action: 'exact_block' });
      await redirectToBlocked(tabId);
      return;
    }

    if (!isBlocked(url, settings.blocklist, settings.blockSubdomains)) {
      await removePendingCheck(tabId);
      return;
    }

    if (settings.blockingMode === 'strict') {
      const reviewId = createReviewId();
      await setPendingCheck(tabId, {
        originalUrl: url,
        reviewId,
        status: 'strict',
        reason: 'Strict mode is enabled — no AI checks.',
        timestamp: Date.now(),
      });
      log('review.summary', { tabId, url, reviewId, action: 'strict_block' });
      await redirectToBlocked(tabId);
      return;
    }

    await startPendingReview(tabId, url);
  })().catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'CHECK_DOMAIN_FAST') {
    (async () => {
      try {
        const settings = await getSettings();
        if (!settings.extensionEnabled) {
          log('check.fast.allow.disabled', { url: message.url || sender.tab?.url });
          sendResponse({ action: 'allow' });
          return;
        }

        const url = message.url || sender.tab?.url;
        if (!url || isExcludedUrl(url)) {
          log('check.fast.allow.excluded', { tabId: sender.tab?.id, url });
          sendResponse({ action: 'allow' });
          return;
        }

        const tabId = sender.tab?.id;
        if (tabId && isApproved(tabId, url)) {
          log('check.fast.allow.approved', { tabId, url });
          sendResponse({ action: 'allow' });
          return;
        }

        if (isExactBlocked(url, settings.blocklist)) {
          log('check.fast.exact_block', { tabId, url });
          const reviewId = createReviewId();
          if (tabId) {
            const timeoutId = reviewTimeouts.get(tabId);
            if (timeoutId) {
              clearTimeout(timeoutId);
              reviewTimeouts.delete(tabId);
            }
            await setPendingCheck(tabId, {
              originalUrl: url,
              reviewId,
              status: 'exact',
              reason: 'This URL is on your exact block list.',
              timestamp: Date.now(),
            });
          }
          log('review.summary', { tabId, url, reviewId, action: 'exact_block' });
          sendResponse({ action: 'exact_block', reviewId });
          return;
        }

        if (!isBlocked(url, settings.blocklist, settings.blockSubdomains)) {
          log('check.fast.allow.not_blocked', { tabId, url });
          if (tabId) await removePendingCheck(tabId);
          sendResponse({ action: 'allow' });
          return;
        }

        if (settings.blockingMode === 'strict') {
          log('check.fast.strict_block', { tabId, url });
          const reviewId = createReviewId();
          if (tabId) {
            const timeoutId = reviewTimeouts.get(tabId);
            if (timeoutId) {
              clearTimeout(timeoutId);
              reviewTimeouts.delete(tabId);
            }
            await setPendingCheck(tabId, {
              originalUrl: url,
              reviewId,
              status: 'strict',
              reason: 'Strict mode is enabled — no AI checks.',
              timestamp: Date.now(),
            });
          }
          log('review.summary', { tabId, url, reviewId, action: 'strict_block' });
          sendResponse({ action: 'strict_block', reviewId });
          return;
        }

        if (tabId) {
          const pendingReview = await startPendingReview(tabId, url);
          const existingTimeout = reviewTimeouts.get(tabId);
          if (existingTimeout) clearTimeout(existingTimeout);
          const timeoutId = setTimeout(() => {
            failPendingReview(tabId, url, 'Timed out waiting for readable page content — blocked by default.').catch(() => {});
          }, REVIEW_TIMEOUT_MS);
          reviewTimeouts.set(tabId, timeoutId);
          log('check.fast.review', { tabId, url, reviewId: pendingReview?.reviewId || null });
          sendResponse({ action: 'review', reviewId: pendingReview?.reviewId || null });
          return;
        }
        log('check.fast.review', { tabId, url, reviewId: null });
        sendResponse({ action: 'review', reviewId: null });
      } catch {
        log('check.fast.error', { tabId: sender.tab?.id, url: message.url || sender.tab?.url });
        sendResponse({ action: 'allow' });
      }
    })();
    return true;
  }

  if (message.type === 'SUBMIT_PAGE_SNAPSHOT') {
    (async () => {
      try {
        const tabId = sender.tab?.id ?? message.tabId;
        const url = message.url;
        if (!tabId || !url || !message.snapshot) {
          sendResponse({ accepted: false });
          return;
        }

        const pending = await getPendingCheck(tabId);
        if (!pending || normalizeUrl(pending.originalUrl) !== normalizeUrl(url)) {
          sendResponse({ accepted: false });
          return;
        }

        const existing = reviewInFlight.get(tabId);
        if (existing && normalizeUrl(existing.url) === normalizeUrl(url)) {
          sendResponse({ accepted: true, queued: true });
          return;
        }

        const snapshot = {
          ...message.snapshot,
          readiness: message.readiness || null,
        };

        evaluateSnapshot(tabId, url, snapshot).catch(async (err) => {
          await setPendingCheck(tabId, {
            originalUrl: url,
            status: 'error',
            reason: `Review failed: ${err.message || 'unknown error'} — blocked by default.`,
            timestamp: Date.now(),
          });
          await clearReviewState(tabId, url);
          await redirectToBlocked(tabId);
        });

        sendResponse({ accepted: true });
      } catch {
        sendResponse({ accepted: false });
      }
    })();
    return true;
  }

  if (message.type === 'APPROVE_NAVIGATION') {
    approve(message.tabId, message.url);
    pendingRedirects.delete(message.tabId);
    removePendingCheck(message.tabId);
    sendResponse({ ok: true });
    return true;
  }

  if (message.type === 'GET_PENDING_CHECK') {
    getPendingCheck(message.tabId).then(data => sendResponse({ data }));
    return true;
  }

  if (message.type === 'GET_STATUS') {
    getSettings().then(s => sendResponse({ extensionEnabled: s.extensionEnabled }));
    return true;
  }

  if (message.type === 'FORCE_REDIRECT_BLOCKED') {
    const tabId = sender.tab?.id;
    const url = message.url || sender.tab?.url;
    if (!tabId || !url) {
      sendResponse({ ok: false });
      return true;
    }

    log('redirect.forced', { tabId, url, reason: message.reason || null });
    redirectToBlocked(tabId)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  const pending = reviewInFlight.get(tabId);
  if (pending?.url) removePageSnapshot(tabId, pending.url).catch(() => {});
  const timeoutId = reviewTimeouts.get(tabId);
  if (timeoutId) clearTimeout(timeoutId);
  reviewTimeouts.delete(tabId);
  reviewInFlight.delete(tabId);
  removePendingCheck(tabId);
  approvedNavigations.delete(tabId);
  pendingRedirects.delete(tabId);
});

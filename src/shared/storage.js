import { STORAGE_KEYS, SESSION_KEYS, LOCAL_KEYS, DEFAULTS, LLM_CACHE_TTL_MS } from './constants.js';

export async function getSettings() {
  const result = await chrome.storage.sync.get({
    [STORAGE_KEYS.BLOCKLIST]: DEFAULTS.blocklist,
    [STORAGE_KEYS.ALLOWED_TOPICS]: DEFAULTS.allowedTopics,
    [STORAGE_KEYS.CHALLENGE_DURATION]: DEFAULTS.challengeDuration,
    [STORAGE_KEYS.CLAUDE_API_KEY]: DEFAULTS.claudeApiKey,
    [STORAGE_KEYS.CLAUDE_MODEL]: DEFAULTS.claudeModel,
    [STORAGE_KEYS.EXTENSION_ENABLED]: DEFAULTS.extensionEnabled,
    [STORAGE_KEYS.BLOCK_SUBDOMAINS]: DEFAULTS.blockSubdomains,
    [STORAGE_KEYS.BLOCKING_MODE]: DEFAULTS.blockingMode,
  });
  return result;
}

export async function saveSettings(updates) {
  await chrome.storage.sync.set(updates);
}

export async function getSessionValue(key) {
  const result = await chrome.storage.session.get(key);
  return result[key];
}

export async function setSessionValue(key, value) {
  await chrome.storage.session.set({ [key]: value });
}

export async function removeSessionValue(key) {
  await chrome.storage.session.remove(key);
}

export async function getPendingCheck(tabId) {
  const key = SESSION_KEYS.PENDING_CHECK_PREFIX + tabId;
  return getSessionValue(key);
}

export async function setPendingCheck(tabId, data) {
  const key = SESSION_KEYS.PENDING_CHECK_PREFIX + tabId;
  await setSessionValue(key, { ...data, timestamp: Date.now() });
}

export async function removePendingCheck(tabId) {
  const key = SESSION_KEYS.PENDING_CHECK_PREFIX + tabId;
  await removeSessionValue(key);
}

export function buildPageSnapshotKey(tabId, url) {
  return SESSION_KEYS.PAGE_SNAPSHOT_PREFIX + `${tabId}:${url}`;
}

export async function getPageSnapshot(tabId, url) {
  return getSessionValue(buildPageSnapshotKey(tabId, url));
}

export async function setPageSnapshot(tabId, url, snapshot) {
  await setSessionValue(buildPageSnapshotKey(tabId, url), snapshot);
}

export async function removePageSnapshot(tabId, url) {
  await removeSessionValue(buildPageSnapshotKey(tabId, url));
}

export async function getLlmCache(cacheKey) {
  const key = LOCAL_KEYS.LLM_CACHE_PREFIX + cacheKey;
  const stored = await chrome.storage.local.get(key);
  const entry = stored[key];
  if (!entry) return null;
  if (Date.now() - entry.timestamp > LLM_CACHE_TTL_MS) {
    await chrome.storage.local.remove(key);
    return null;
  }
  return entry.result;
}

export async function setLlmCache(cacheKey, result) {
  const key = LOCAL_KEYS.LLM_CACHE_PREFIX + cacheKey;
  await chrome.storage.local.set({ [key]: { result, timestamp: Date.now() } });
}

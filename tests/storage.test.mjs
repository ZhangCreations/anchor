import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPageSnapshotKey,
  getLlmCache,
  getPageSnapshot,
  getPendingCheck,
  getSessionValue,
  getSettings,
  removePageSnapshot,
  removePendingCheck,
  removeSessionValue,
  saveSettings,
  setLlmCache,
  setPageSnapshot,
  setPendingCheck,
  setSessionValue,
} from '../src/shared/storage.js';
import { DEFAULTS, LOCAL_KEYS, SESSION_KEYS, STORAGE_KEYS } from '../src/shared/constants.js';

function createAreaStore() {
  const map = new Map();
  return {
    _map: map,
    async get(keys) {
      if (typeof keys === 'string') {
        return { [keys]: map.get(keys) };
      }
      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.map(key => [key, map.get(key)]));
      }
      if (keys && typeof keys === 'object') {
        return Object.fromEntries(
          Object.entries(keys).map(([key, fallback]) => [key, map.has(key) ? map.get(key) : fallback]),
        );
      }
      return Object.fromEntries(map.entries());
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) {
        map.set(key, value);
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) {
        map.delete(key);
      }
    },
  };
}

function installChromeStorageMock() {
  const sync = createAreaStore();
  const session = createAreaStore();
  const local = createAreaStore();
  globalThis.chrome = {
    storage: { sync, session, local },
  };
  return { sync, session, local };
}

test('getSettings returns defaults and saveSettings persists updates', async () => {
  const { sync } = installChromeStorageMock();

  const defaults = await getSettings();
  assert.equal(defaults[STORAGE_KEYS.BLOCKING_MODE], DEFAULTS.blockingMode);
  assert.deepEqual(defaults[STORAGE_KEYS.BLOCKLIST], DEFAULTS.blocklist);

  await saveSettings({ [STORAGE_KEYS.BLOCKING_MODE]: 'strict' });
  const saved = await sync.get(STORAGE_KEYS.BLOCKING_MODE);
  assert.equal(saved[STORAGE_KEYS.BLOCKING_MODE], 'strict');
});

test('session value helpers round-trip values', async () => {
  installChromeStorageMock();

  await setSessionValue('alpha', 42);
  assert.equal(await getSessionValue('alpha'), 42);
  await removeSessionValue('alpha');
  assert.equal(await getSessionValue('alpha'), undefined);
});

test('pending check helpers store namespaced state with timestamps', async () => {
  installChromeStorageMock();

  await setPendingCheck(7, { status: 'pending', originalUrl: 'https://example.com' });
  const stored = await getPendingCheck(7);
  assert.equal(stored.status, 'pending');
  assert.equal(stored.originalUrl, 'https://example.com');
  assert.equal(typeof stored.timestamp, 'number');

  await removePendingCheck(7);
  assert.equal(await getPendingCheck(7), undefined);
});

test('page snapshot helpers use the expected key and support removal', async () => {
  installChromeStorageMock();

  const key = buildPageSnapshotKey(9, 'https://example.com/page');
  assert.equal(key, `${SESSION_KEYS.PAGE_SNAPSHOT_PREFIX}9:https://example.com/page`);

  await setPageSnapshot(9, 'https://example.com/page', { title: 'Page' });
  assert.deepEqual(await getPageSnapshot(9, 'https://example.com/page'), { title: 'Page' });
  await removePageSnapshot(9, 'https://example.com/page');
  assert.equal(await getPageSnapshot(9, 'https://example.com/page'), undefined);
});

test('llm cache helpers persist fresh entries and evict expired ones', async () => {
  const { local } = installChromeStorageMock();

  await setLlmCache('cache-key', { allowed: true });
  assert.deepEqual(await getLlmCache('cache-key'), { allowed: true });

  const storageKey = `${LOCAL_KEYS.LLM_CACHE_PREFIX}cache-key`;
  const stored = await local.get(storageKey);
  stored[storageKey].timestamp = 0;
  await local.set({ [storageKey]: stored[storageKey] });

  assert.equal(await getLlmCache('cache-key'), null);
  const afterExpiry = await local.get(storageKey);
  assert.equal(afterExpiry[storageKey], undefined);
});

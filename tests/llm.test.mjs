import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCacheKey,
  buildUserPrompt,
  checkTopicRelevance,
  parseResult,
} from '../src/shared/llm.js';

function createAreaStore() {
  const map = new Map();
  return {
    async get(keys) {
      if (typeof keys === 'string') return { [keys]: map.get(keys) };
      if (keys && typeof keys === 'object') {
        return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, map.has(key) ? map.get(key) : fallback]));
      }
      return Object.fromEntries(map.entries());
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) map.set(key, value);
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) map.delete(key);
    },
  };
}

function installChromeStorageMock() {
  globalThis.chrome = {
    storage: {
      sync: createAreaStore(),
      session: createAreaStore(),
      local: createAreaStore(),
    },
  };
}

test('buildCacheKey ignores query params but sorts topics', () => {
  const left = buildCacheKey('https://example.com/watch?v=1', { title: 'Video A' }, ['b', 'a']);
  const right = buildCacheKey('https://example.com/watch?v=2', { title: 'Video A' }, ['a', 'b']);
  assert.equal(left, right);
});

test('buildUserPrompt includes snapshot fields and truncates body text', () => {
  const prompt = buildUserPrompt('https://example.com', ['systems'], {
    title: 'Example',
    description: 'Desc',
    headings: ['H1'],
    bodyText: 'x'.repeat(13000),
  });

  assert.match(prompt, /Allowed topics: systems/);
  assert.match(prompt, /Title: Example/);
  assert.match(prompt, /Description: Desc/);
  assert.match(prompt, /Headings: H1/);
  assert.ok(prompt.length < 13000);
});

test('parseResult extracts embedded JSON and blocks malformed responses', () => {
  assert.deepEqual(
    parseResult('prefix {"allowed":true,"confidence":"high","matched_topic":"systems","reason":"ok"} suffix'),
    { allowed: true, confidence: 'high', matched_topic: 'systems', reason: 'ok' },
  );
  assert.equal(parseResult('not json').allowed, false);
  assert.equal(parseResult('not json').error, true);
});

test('checkTopicRelevance short-circuits when topics are missing or content is unreadable', async () => {
  installChromeStorageMock();

  const noTopics = await checkTopicRelevance({
    url: 'https://example.com',
    allowedTopics: [],
    apiKey: 'key',
    model: 'model',
    pageSnapshot: { title: 'Title', bodyText: 'Body', description: '' },
  });
  assert.match(noTopics.reason, /No allowed topics configured/);

  const noContent = await checkTopicRelevance({
    url: 'https://example.com',
    allowedTopics: ['systems'],
    apiKey: 'key',
    model: 'model',
    pageSnapshot: { title: '', bodyText: '', description: '' },
  });
  assert.match(noContent.reason, /No readable page content was captured/);
  assert.equal(noContent.error, true);
});

test('checkTopicRelevance returns cached results without fetching', async () => {
  installChromeStorageMock();

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('fetch should not be called for cache hit');
  };

  try {
    const first = await checkTopicRelevance({
      url: 'https://example.com/post?x=1',
      allowedTopics: ['systems'],
      apiKey: 'key',
      model: 'model',
      pageSnapshot: { title: 'A', bodyText: 'useful content', description: '' },
    });
    assert.equal(first.allowed, false);
    assert.match(first.reason, /AI request failed/);

    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        content: [{ type: 'text', text: '{"allowed":true,"confidence":"high","matched_topic":"systems","reason":"Relevant"}' }],
      }),
    });

    const second = await checkTopicRelevance({
      url: 'https://example.com/post?x=2',
      allowedTopics: ['systems'],
      apiKey: 'key',
      model: 'model',
      pageSnapshot: { title: 'B', bodyText: 'useful content', description: '' },
    });
    assert.equal(second.allowed, true);

    globalThis.fetch = async () => {
      throw new Error('cache should satisfy this request');
    };

    const cached = await checkTopicRelevance({
      url: 'https://example.com/post?cache-bust=1',
      allowedTopics: ['systems'],
      apiKey: 'key',
      model: 'model',
      pageSnapshot: { title: 'B', bodyText: 'useful content', description: '' },
    });
    assert.equal(cached.allowed, true);
    assert.equal(cached.reason, 'Relevant');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('checkTopicRelevance handles missing text responses and request failures', async () => {
  installChromeStorageMock();

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ content: [] }),
    });
    const missingText = await checkTopicRelevance({
      url: 'https://example.com/a',
      allowedTopics: ['systems'],
      apiKey: 'key',
      model: 'model',
      pageSnapshot: { title: 'A', bodyText: 'content', description: '' },
    });
    assert.match(missingText.reason, /No text response from AI/);

    globalThis.fetch = async () => {
      throw new Error('network down');
    };
    const failed = await checkTopicRelevance({
      url: 'https://example.com/b',
      allowedTopics: ['systems'],
      apiKey: 'key',
      model: 'model',
      pageSnapshot: { title: 'B', bodyText: 'content', description: '' },
    });
    assert.match(failed.reason, /network down/);
    assert.equal(failed.error, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

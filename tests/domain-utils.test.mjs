import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractRootDomain,
  isBlocked,
  isExactBlocked,
  isExcludedUrl,
  normalizeDomain,
} from '../src/shared/domain-utils.js';

test('isExcludedUrl detects extension and local schemes', () => {
  assert.equal(isExcludedUrl('chrome-extension://abc/page.html'), true);
  assert.equal(isExcludedUrl('about:blank'), true);
  assert.equal(isExcludedUrl('https://example.com'), false);
});

test('extractRootDomain normalizes hostname and strips www', () => {
  assert.equal(extractRootDomain('https://www.Example.com/path?q=1'), 'example.com');
  assert.equal(extractRootDomain('not a url'), null);
});

test('normalizeDomain strips protocol, path, and casing', () => {
  assert.equal(normalizeDomain('HTTPS://WWW.Example.com/path'), 'example.com');
  assert.equal(normalizeDomain(' sub.example.com '), 'sub.example.com');
});

test('isExactBlocked matches normalized exact URLs only', () => {
  const blocklist = [
    'youtube.com',
    'https://reddit.com/r/all/',
    'https://news.ycombinator.com/item',
  ];

  assert.equal(isExactBlocked('https://reddit.com/r/all', blocklist), true);
  assert.equal(isExactBlocked('https://reddit.com/r/all/', blocklist), true);
  assert.equal(isExactBlocked('https://reddit.com/r/programming', blocklist), false);
  assert.equal(isExactBlocked('notaurl', blocklist), false);
});

test('isBlocked respects subdomain setting and ignores excluded URLs', () => {
  const blocklist = ['youtube.com', 'reddit.com'];

  assert.equal(isBlocked('https://youtube.com/watch', blocklist, true), true);
  assert.equal(isBlocked('https://m.youtube.com/watch', blocklist, true), true);
  assert.equal(isBlocked('https://m.youtube.com/watch', blocklist, false), false);
  assert.equal(isBlocked('chrome://extensions', blocklist, true), false);
});

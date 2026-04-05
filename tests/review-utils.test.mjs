import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSnapshotSignature,
  createReviewId,
  hasMeaningfulContentChange,
  shouldAcceptTimeoutRescue,
  summarizeSnapshot,
} from '../src/shared/review-utils.js';

test('snapshot signatures ignore whitespace-only differences', () => {
  const signature = buildSnapshotSignature({
    title: 'Example   Title',
    headings: ['One   Heading'],
    bodyText: 'alpha   beta   gamma',
  });

  assert.equal(signature.title, 'Example Title');
  assert.equal(signature.headings, 'One Heading');
  assert.equal(signature.bodyPrefix, 'alpha beta gamma');
});

test('meaningful content change detects title difference', () => {
  assert.equal(
    hasMeaningfulContentChange(
      { title: 'New Page', headings: [], bodyText: 'same body' },
      { title: 'Old Page', headings: [], bodyText: 'same body' },
    ),
    true,
  );
});

test('meaningful content change detects body-prefix difference', () => {
  assert.equal(
    hasMeaningfulContentChange(
      { title: 'Same', headings: ['Topic'], bodyText: 'new content prefix' },
      { title: 'Same', headings: ['Topic'], bodyText: 'old content prefix' },
    ),
    true,
  );
});

test('meaningful content change rejects identical snapshots', () => {
  assert.equal(
    hasMeaningfulContentChange(
      { title: 'Same', headings: ['Topic'], bodyText: 'unchanged content' },
      { title: 'Same', headings: ['Topic'], bodyText: 'unchanged content' },
    ),
    false,
  );
});

test('timeout rescue accepts readable snapshots', () => {
  assert.equal(shouldAcceptTimeoutRescue({ title: 'Readable', bodyText: '' }), true);
  assert.equal(shouldAcceptTimeoutRescue({ title: '', description: '', bodyText: 'x'.repeat(250) }), true);
  assert.equal(shouldAcceptTimeoutRescue({ title: '', description: '', bodyText: 'x'.repeat(10) }), false);
});

test('review id generation is namespaced and non-empty', () => {
  const reviewId = createReviewId();
  assert.match(reviewId, /^review_/);
  assert.ok(reviewId.length > 10);
});

test('snapshot summaries are bounded and stable', () => {
  const summary = summarizeSnapshot({
    title: 'A',
    headings: ['h1', 'h2'],
    bodyText: 'x'.repeat(500),
  });
  assert.equal(summary.headingCount, 2);
  assert.equal(summary.bodyTextLength, 500);
  assert.equal(summary.bodyPreview.length, 300);
});

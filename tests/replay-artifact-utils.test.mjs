import test from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { analyzeReplayArtifacts, findLatestArtifactDir } from '../src/shared/replay-artifact-utils.js';

const fixturesRoot = resolve('tests/fixtures/replay-artifacts');

test('findLatestArtifactDir returns the newest artifact directory', () => {
  const latest = findLatestArtifactDir(fixturesRoot);
  assert.equal(latest, join(fixturesRoot, '2026-04-05T00-00-02.000Z'));
});

test('analyzeReplayArtifacts accepts complete artifact bundles', () => {
  const result = analyzeReplayArtifacts(join(fixturesRoot, '2026-04-05T00-00-01.000Z'));
  assert.equal(result.ok, true);
  assert.equal(result.failures.length, 0);
  assert.equal(result.summary.pageTargetCount, 2);
  assert.equal(result.summary.finalStateCount, 2);
});

test('analyzeReplayArtifacts rejects bundles without final state captures', () => {
  const result = analyzeReplayArtifacts(join(fixturesRoot, '2026-04-05T00-00-00.000Z'));
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /missing final-state\.jsonl entries/);
});

test('analyzeReplayArtifacts rejects recorded harness errors', () => {
  const result = analyzeReplayArtifacts(join(fixturesRoot, '2026-04-05T00-00-02.000Z'));
  assert.equal(result.ok, false);
  assert.match(result.failures.join('\n'), /harness error \(captureFinalState\): timed out/);
});

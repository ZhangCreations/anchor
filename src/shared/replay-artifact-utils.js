import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

export function findLatestArtifactDir(artifactRoot) {
  if (!existsSync(artifactRoot)) return null;

  const candidates = readdirSync(artifactRoot)
    .map(name => join(artifactRoot, name))
    .filter(path => {
      try {
        return statSync(path).isDirectory();
      } catch {
        return false;
      }
    })
    .sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs);

  return candidates[0] || null;
}

export function analyzeReplayArtifacts(artifactDir) {
  const failures = [];
  const runMeta = readJsonIfExists(join(artifactDir, 'run.json'));
  const harnessEvents = readJsonlIfExists(join(artifactDir, 'harness-events.jsonl'));
  const harnessErrors = readJsonlIfExists(join(artifactDir, 'harness-errors.jsonl'));
  const finalStateEntries = readJsonlIfExists(join(artifactDir, 'final-state.jsonl'));

  if (!runMeta) failures.push('missing run.json');
  if (!harnessEvents.length) failures.push('missing harness-events.jsonl entries');

  const pageLabels = harnessEvents
    .filter(event => event?.kind === 'attached' && event?.targetType === 'page')
    .map(event => event.label)
    .filter(Boolean);

  if (!pageLabels.length) {
    failures.push('no attached page targets recorded in harness-events.jsonl');
  }

  if (!finalStateEntries.length) {
    failures.push('missing final-state.jsonl entries');
  }

  const finalStateLabels = new Set();
  for (const entry of finalStateEntries) {
    if (!entry?.label) {
      failures.push('final-state entry is missing label');
      continue;
    }
    finalStateLabels.add(entry.label);

    const evaluation = entry.evaluation;
    if (!evaluation || typeof evaluation !== 'object') {
      failures.push(`final-state entry for ${entry.label} is missing evaluation payload`);
      continue;
    }

    if (typeof evaluation.href !== 'string' || !evaluation.href) {
      failures.push(`final-state entry for ${entry.label} is missing evaluation.href`);
    }

    if (typeof evaluation.readyState !== 'string' || !evaluation.readyState) {
      failures.push(`final-state entry for ${entry.label} is missing evaluation.readyState`);
    }

    if (!('overlayPresent' in evaluation)) {
      failures.push(`final-state entry for ${entry.label} is missing evaluation.overlayPresent`);
    }

    if (!('bodyTextPreview' in evaluation)) {
      failures.push(`final-state entry for ${entry.label} is missing evaluation.bodyTextPreview`);
    }

    const screenshotPath = resolveArtifactPath(artifactDir, entry.screenshotPath);
    if (!screenshotPath || !existsSync(screenshotPath)) {
      failures.push(`final-state entry for ${entry.label} references a missing screenshot`);
    }
  }

  for (const label of pageLabels) {
    if (!finalStateLabels.has(label)) {
      failures.push(`missing final-state capture for page target ${label}`);
    }
  }

  const replayUrls = Array.isArray(runMeta?.replayUrls) ? runMeta.replayUrls : [];
  if (replayUrls.length && finalStateEntries.length < replayUrls.length) {
    failures.push(`expected at least ${replayUrls.length} final-state entries but found ${finalStateEntries.length}`);
  }

  if (harnessErrors.length) {
    for (const error of harnessErrors) {
      failures.push(`harness error${error?.phase ? ` (${error.phase})` : ''}: ${error?.message || 'unknown error'}`);
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    summary: {
      artifactDir,
      replayUrlCount: replayUrls.length,
      pageTargetCount: pageLabels.length,
      finalStateCount: finalStateEntries.length,
      harnessErrorCount: harnessErrors.length,
    },
  };
}

function readJsonIfExists(filePath) {
  if (!existsSync(filePath)) return null;
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function readJsonlIfExists(filePath) {
  if (!existsSync(filePath)) return [];

  return readFileSync(filePath, 'utf8')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

function resolveArtifactPath(artifactDir, filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  return isAbsolute(filePath) ? filePath : resolve(artifactDir, filePath);
}

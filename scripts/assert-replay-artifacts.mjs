import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { analyzeReplayArtifacts, findLatestArtifactDir } from '../src/shared/replay-artifact-utils.js';

const repoRoot = resolve(new URL('..', import.meta.url).pathname);
const artifactRoot = join(repoRoot, 'tmp', 'replay-artifacts');
const requestedDir = process.argv[2] ? resolve(process.argv[2]) : null;
const artifactDir = requestedDir || findLatestArtifactDir(artifactRoot);

if (!artifactDir || !existsSync(artifactDir)) {
  console.error(`No replay artifact directory found. Looked in ${requestedDir || artifactRoot}`);
  process.exit(1);
}

const result = analyzeReplayArtifacts(artifactDir);

if (!result.ok) {
  console.error(`Replay artifact assertions failed for ${artifactDir}`);
  for (const failure of result.failures) {
    console.error(`- ${failure}`);
  }
  process.exit(1);
}

console.log(`Replay artifact assertions passed for ${artifactDir}`);
console.log(JSON.stringify(result.summary, null, 2));

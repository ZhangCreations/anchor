import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const repoRoot = resolve(new URL('..', import.meta.url).pathname);
const docPaths = [
  join(repoRoot, 'DESIGN.md'),
  join(repoRoot, 'HARNESS_PLAN.md'),
  ...walkMarkdown(join(repoRoot, 'docs')),
].filter(existsSync);

const staleTerms = [
  'meta-extractor.js',
  'blocked.js',
  'options.js',
  'popup.js',
  'blocked.html',
  'blocked.css',
  'content/content-script.js       Secondary defense: window.stop() + SPA navigation detection',
];

const missingPaths = [];
const staleHits = [];

for (const docPath of docPaths) {
  const text = readFileSync(docPath, 'utf8');

  for (const term of staleTerms) {
    if (text.includes(term)) staleHits.push({ docPath, term });
  }

  const matches = [...text.matchAll(/`([^`]+\.(?:md|js|jsx|json|html|css|mjs))`/g)];
  for (const [, rawPath] of matches) {
    if (rawPath.startsWith('http')) continue;
    const resolvedPath = resolve(repoRoot, rawPath);
    if (!existsSync(resolvedPath)) {
      missingPaths.push({ docPath, rawPath });
    }
  }
}

if (staleHits.length || missingPaths.length) {
  for (const hit of staleHits) {
    console.error(`stale doc reference: ${hit.term} in ${hit.docPath}`);
  }
  for (const miss of missingPaths) {
    console.error(`missing referenced path: ${miss.rawPath} in ${miss.docPath}`);
  }
  process.exit(1);
}

console.log(`doc-check passed for ${docPaths.length} markdown files`);

function walkMarkdown(root) {
  if (!existsSync(root)) return [];
  const out = [];
  for (const entry of readdirSync(root)) {
    const full = join(root, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walkMarkdown(full));
    else if (entry.endsWith('.md')) out.push(full);
  }
  return out;
}

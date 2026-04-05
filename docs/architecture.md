# Architecture

Last verified against code: 2026-04-04

## Runtime Pieces

- `src/background/service-worker.js`
  - Owns URL blocking decisions, pending review state, redirects, timeout rescue, and final allow/block outcomes.
- `src/content/content-script.js`
  - Runs at `document_start`, detects full-page and SPA navigations, drives snapshot readiness, and submits live DOM snapshots.
- `src/shared/llm.js`
  - Calls Anthropic with the structured page snapshot and returns a strict allow/block decision.
- `src/blocked/Blocked.jsx`
  - Displays the stored reason when a blocked navigation is redirected to the extension page.
- `src/options/Options.jsx`
  - Stores blocklist, allowed topics, blocking mode, and API configuration.
- `src/shared/review-utils.js`
  - Holds shared helpers for `reviewId`, snapshot summaries, baseline-vs-current comparison, and timeout-rescue acceptance.
- `scripts/replay-harness.mjs`
  - Replays representative URLs via CDP and records runtime artifacts.

## High-Level Flow

1. A tab navigates to a URL.
2. The service worker checks whether the URL is blocked.
3. If blocking mode is `strict`, the tab is redirected immediately.
4. If blocking mode is `llm_check`, the content script overlays the page and waits for readable live content.
5. The content script sends a structured snapshot to the service worker.
6. The service worker calls the LLM and either:
   - clears the overlay and allows the page, or
   - redirects to `src/blocked/index.html` with the stored reason.

## Review Correlation

- Every review receives a `reviewId`.
- `reviewId` is shared across content and background logs so one navigation can be traced through:
  - domain check
  - readiness samples
  - snapshot submission
  - final decision
  - redirect when applicable

## SPA Handling

- The content script listens to:
  - `history.pushState`
  - `history.replaceState`
  - `popstate`
  - `window.navigation.navigate` when available
- If the page overwrites the history hooks, the content script re-installs them.
- Snapshot readiness uses a baseline-vs-current comparison so route changes do not re-submit stale content from the previous page.
- `strict_block` and `exact_block` have a content-to-background forced redirect path because SPA navigations do not reliably trigger `tabs.onUpdated`.

## Snapshot Readiness

- A review begins with:
  - `previousTitle`
  - `baselineSnapshot`
  - a generated `reviewId`
- The content script waits for:
  - non-empty stable title
  - enough visible text or main-content evidence
  - material content change from the baseline snapshot
- Readiness keeps the best changed snapshot candidate rather than submitting whichever sample happened to arrive last.
- `LargestContentfulPaint` is observed and logged, but only as supporting context.
- If readiness stalls, the service worker can request a timeout-rescue snapshot from the live tab.

## Harness

- The harness supports two transport modes:
  - launch mode via Chrome WebSocket CDP discovered from `DevToolsActivePort`
  - attach-only mode via WebSocket CDP against a manually launched Chrome instance
- Attach-only mode exists because CDP launch behavior can vary across environments even when the extension logic is correct.

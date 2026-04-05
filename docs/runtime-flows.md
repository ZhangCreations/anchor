# Runtime Flows

Last verified against code: 2026-04-04

## Full Navigation

1. `tabs.onUpdated` sees a `loading` event.
2. `CHECK_DOMAIN_FAST` returns one of:
   - `allow`
   - `review`
   - `strict_block`
   - `exact_block`
3. If `review`, the content script begins readiness polling and live-DOM extraction.
4. The service worker stores pending review state keyed by `tabId`.
5. The review is correlated with a `reviewId` shared across content and background logs.

## SPA Navigation

1. The content script intercepts route changes through history hooks or the Navigation API.
2. If the hostname matches the last reviewed hostname, it shows the overlay immediately.
3. A new baseline snapshot is captured before the new route has fully rendered.
4. The content script waits until the new snapshot differs materially from the baseline snapshot.
5. If the site overwrites history hooks, the content script re-installs them and continues watching future route changes.

## Readiness Flow

1. A review starts with the current title and a baseline snapshot.
2. The content script samples the page repeatedly and logs `readiness.sample`.
3. The primary gate is a stable non-empty tab title.
4. A candidate snapshot is usable when it also has:
   - strong text, or
   - main-content evidence with short stability, or
   - fallback text after delay
5. For SPA transitions, the candidate must differ materially from the baseline snapshot.
6. The best changed snapshot seen so far is submitted as `SUBMIT_PAGE_SNAPSHOT`.
7. `LargestContentfulPaint` is logged for diagnostics, but does not trigger submission by itself.

## Allow Flow

1. The service worker receives `SUBMIT_PAGE_SNAPSHOT`.
2. `checkTopicRelevance` runs against the snapshot.
3. If allowed:
   - pending state is removed
   - approval TTL is set for the tab
   - the overlay is cleared
   - `review.summary` is logged
   - the tab stays on the original page

## Block Flow

1. The service worker receives `SUBMIT_PAGE_SNAPSHOT`.
2. The LLM returns blocked, or the review fails, or strict mode applies.
3. The service worker stores the reason in `pending_check_{tabId}`.
4. The tab is redirected to `blocked/index.html?tabId=<id>`.
5. The blocked page renders the stored reason instead of a generic placeholder when review state is available.

## Exact And Strict Block Flow

1. `CHECK_DOMAIN_FAST` returns `strict_block` or `exact_block`.
2. The content script immediately requests `FORCE_REDIRECT_BLOCKED`.
3. The background worker performs the redirect so SPA navigations cannot bypass the blocked page.

## Timeout Rescue

1. If no snapshot arrives before `REVIEW_TIMEOUT_MS`, the service worker requests `REQUEST_PAGE_SNAPSHOT`.
2. If the returned snapshot has enough readable content, evaluation continues.
3. Otherwise the review fails closed and redirects with an error reason.
4. Pending review timers must be cleared when the review completes so a stale timeout cannot redirect an already-finished navigation.

## Harness Artifact Validation

1. `scripts/replay-harness.mjs` writes run metadata, attachment events, logs, final state, and screenshots under `tmp/replay-artifacts/<timestamp>/`.
2. In launch mode, the harness starts Chrome with a temporary profile, enables remote debugging on an ephemeral port, and reads `DevToolsActivePort` to find the browser WebSocket endpoint.
3. In attach-only mode, the harness fetches `http://127.0.0.1:9222/json/version` or uses `CDP_BROWSER_WS_URL` directly.
4. `scripts/assert-replay-artifacts.mjs` validates the latest run, or a specified run directory, by checking:
   - page targets were attached
   - `final-state.jsonl` exists and covers every attached page target
   - every final-state entry includes evaluation data and a screenshot path that exists
   - `harness-errors.jsonl` is empty or absent

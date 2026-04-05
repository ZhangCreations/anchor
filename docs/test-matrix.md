# Test Matrix

Last verified against code: 2026-04-04

## Core Cases

- Static article page on a blocked domain
  - expected: snapshot captured once, final allow/block outcome, no timeout rescue
- Dynamic feed/thread page
  - expected: content change detected before snapshot submit
- YouTube watch page direct load
  - expected: title becomes stable, changed content snapshot submitted, final allow/block outcome
- YouTube watch page SPA route change
  - expected: old snapshot is cancelled, new route produces changed snapshot, no stale previous-page content
- Strict mode on a blocked domain
  - expected: forced redirect always happens, including on SPA navigation
- Missing API key
  - expected: `review.no_key`, stored reason, redirect to blocked page

## Harness Modes

- Launch mode
  - expected: `npm run harness:replay` launches Chrome with a temporary profile, discovers the debugger endpoint from `DevToolsActivePort`, attaches to service worker and page targets, and writes artifacts under `tmp/replay-artifacts/`
  - expected: `npm run check:harness` passes against a healthy artifact bundle and fails if `final-state.jsonl`, screenshots, or page-target captures are missing
- Attach-only mode
  - expected: a manually started Chrome instance exposing `http://127.0.0.1:9222/json/version` can be used with `HARNESS_ATTACH_ONLY=1`
  - expected: the harness captures the same artifacts without launching Chrome itself

## Manual Attach-Only Workflow

1. Start Chrome manually:
   - `/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --user-data-dir=/tmp/smart-blocker-cdp --remote-debugging-port=9222 about:blank`
2. Verify CDP:
   - `curl http://127.0.0.1:9222/json/version`
3. Run the harness:
   - `HARNESS_ATTACH_ONLY=1 CDP_PORT=9222 npm run harness:replay -- "https://www.youtube.com/"`
4. Assert the latest artifact bundle:
   - `npm run check:harness`

## Logging Expectations

- Every review should emit:
  - `review.begin`
  - `snapshot.submit` or timeout rescue
  - `review.summary`
- Background and content logs should share the same `reviewId`.
- Harness runs should also capture:
  - `targets.jsonl`
  - `harness-events.jsonl`
  - `final-state.jsonl`
  - one screenshot per page target

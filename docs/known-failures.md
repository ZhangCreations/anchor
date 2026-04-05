# Known Failures

Last verified against code: 2026-04-04

## SPA route changes can race old and new content

- Mitigation:
  - baseline snapshot captured at review start
  - readiness requires meaningful change from baseline
  - best snapshot candidates must also differ from baseline

## `tabs.onUpdated` is not sufficient for client-side navigations

- Mitigation:
  - content script monitors history/navigation APIs
  - strict and exact blocks can force redirect from the content script

## Timeout rescue may still return weak content

- Mitigation:
  - service worker only accepts timeout rescue snapshots with enough readable content
  - otherwise it fails closed with a stored reason

## Dynamic pages may never become fully quiet

- Behavior:
  - feeds, dashboards, and video pages keep mutating after meaningful content is already present
- Mitigation:
  - readiness is based on stable title plus usable content, not on a long quiet-DOM requirement
  - `LargestContentfulPaint` is treated as a hint, not a completion signal

## Missing API key blocks every reviewed page

- Behavior:
  - review does start
  - snapshot is captured
  - service worker stores `no-key` reason and redirects

## CDP launch mode can fail in restricted environments

- Behavior:
  - launching Chrome from the harness may fail even when Chrome itself can expose `DevTools listening on ws://...` from a user shell
  - when launch mode works, the harness discovers Chrome's debugger endpoint from the temporary profile's `DevToolsActivePort` file
- Mitigation:
  - use attach-only mode in `scripts/replay-harness.mjs`
  - launch Chrome manually with `--remote-debugging-port=9222`
  - connect with `HARNESS_ATTACH_ONLY=1`

## Chrome stderr includes non-actionable noise

- Examples:
  - `Created TensorFlow Lite XNNPACK delegate for CPU.`
  - updater and GCM registration logs
- Guidance:
  - these lines do not indicate extension or harness failure by themselves

## Docs can drift from implementation

- Mitigation:
  - `npm run check:docs`
  - keep top-level docs short and push details into `docs/`

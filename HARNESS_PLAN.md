# Harness Engineering Plan For Smart Chrome Blocker

## Summary

The goal is not to make the extension "AI native" in the abstract. The goal is to make the codebase, runtime behavior, and debugging surface legible enough that agents and humans can reliably change it without re-discovering the same failure modes.

The most important investments for this repository are:
- make repository docs current and versioned
- make browser behavior reproducible with a lightweight replay harness
- make logs and runtime state agent-readable
- encode the navigation, snapshot, and redirect invariants as executable checks

## Repository Knowledge As System Of Record

### Immediate changes

- Keep `CLAUDE.md` as the top-level operator guide and expose it as `AGENTS.md`.
- Treat top-level docs as maps, not encyclopedias.
- Move volatile implementation details into smaller versioned docs rather than growing `DESIGN.md`.

### Recommended doc layout

```text
smart_chrome_blocker/
├── AGENTS.md -> CLAUDE.md
├── CLAUDE.md
├── DESIGN.md
├── HARNESS_PLAN.md
└── docs/
    ├── architecture.md
    ├── runtime-flows.md
    ├── known-failures.md
    ├── test-matrix.md
    └── execution-plans/
        ├── active/
        └── completed/
```

### Documentation rules

- `DESIGN.md` should describe the current architecture only.
- `docs/runtime-flows.md` should cover:
  - full page navigation flow
  - SPA navigation flow
  - snapshot readiness flow
  - allow / block / strict redirect flow
- `docs/known-failures.md` should track bugs like:
  - stale SPA snapshot reuse
  - route changes that bypass `tabs.onUpdated`
  - timeout rescue behavior
  - missing API key behavior
- Every doc should have a short "last verified against code" date or commit note.

## Runtime Legibility

### Logging

- Keep the existing structured `log(event, context)` format.
- Add a `reviewId` generated at `beginReview` and propagate it through:
  - content script logs
  - background logs
  - blocked page state where relevant
- Require final summary logs for every review:
  - `review.summary` in content
  - `review.summary` in background
- Final summary should include:
  - `reviewId`
  - `url`
  - `readyReason`
  - `title`
  - `bodyTextLength`
  - `matchedTopic`
  - final action: `allowed`, `blocked`, `strict_block`, `error`, `no_key`

### Runtime state clarity

- Keep snapshot extraction, readiness, and redirect logic separated.
- Keep "best snapshot" and "baseline snapshot" explicit in logs.
- Add explicit logs when a baseline snapshot is rejected as stale and when a changed snapshot becomes the winning candidate.

## Browser Replay Harness

### Goal

Create a minimal repeatable browser harness so the extension can be validated against real pages without manual DevTools debugging.

### Harness capabilities

- Build the extension from `dist/`
- Launch Chrome with the unpacked extension loaded
- Open a fixed set of URLs
- Capture:
  - content script logs
  - service worker logs
  - final tab URL
  - whether overlay appeared
  - whether blocked page appeared
- Save a small artifact bundle per run

### Current implementation

- `scripts/replay-harness.mjs` is implemented and captures:
  - content script logs
  - service worker logs
  - final DOM state
  - screenshots
  - target metadata
- Artifacts are written under `tmp/replay-artifacts/<timestamp>/`
- The harness supports:
  - launch mode using Chrome's `DevToolsActivePort` file and browser WebSocket endpoint
  - attach-only WebSocket mode against an already running Chrome instance

### Current operating guidance

- In restricted environments, launching Chrome directly from the harness may fail even when Chrome and CDP work correctly on the local machine.
- The reliable local path on macOS is:
  - launch Chrome manually with `--remote-debugging-port=9222`
  - run the harness with `HARNESS_ATTACH_ONLY=1`
- `DevTools listening on ws://...` confirms that CDP is available.
- Chrome stderr lines such as `Created TensorFlow Lite XNNPACK delegate for CPU.` are non-actionable noise unless paired with a real startup or CDP error.

### Initial replay matrix

- A static article page
- A dynamic feed/thread page
- A YouTube watch page
- A second YouTube watch page reached via SPA navigation
- A page that should always be allowed
- A page that should always be blocked in strict mode

### Acceptance criteria

- Each case produces a single final review outcome
- No stale snapshot from a previous SPA route is submitted
- No redirect timeout fires after a finished review
- Strict mode always results in a blocked-page redirect
- Attach-only mode can connect to a manually started Chrome instance on `127.0.0.1:9222`

## Executable Invariants

Add tests or assertions for these rules:

- A snapshot submitted for an SPA navigation must differ materially from the baseline snapshot.
- A finished review must clear any pending timeout for that tab.
- A `strict_block` result must always produce a redirect path, even on SPA navigation.
- A timeout rescue snapshot must only be accepted if it contains enough readable content.
- A blocked-page reason must come from stored review state, not a generic placeholder, when a reason exists.

## Suggested Near-Term Work Order

1. Refresh the docs so they match the current extension architecture.
2. Add `reviewId` and final summary logs.
3. Build the lightweight browser replay harness.
4. Add a small regression suite around SPA navigation and redirect invariants.
5. Add a doc-check step that fails if core docs reference files or flows that no longer exist.

## Status

- Steps 1 through 5 are implemented at a basic level.
- Automatic assertions over `final-state.jsonl` and screenshots are implemented via `scripts/assert-replay-artifacts.mjs`.
- The next useful harness upgrade is scenario-aware expectations so each replay URL can assert allow/block outcomes, overlay behavior, or blocked-page rendering instead of only artifact completeness.

## Success Criteria

- A new engineer or agent can find the current runtime flow without reading the entire codebase.
- SPA-navigation bugs can be reproduced from a saved harness case instead of ad hoc manual testing.
- Review decisions can be diagnosed from logs alone.
- The extension behavior is guarded by executable checks rather than only comments and memory.

## Source

- OpenAI, "Harness engineering: leveraging Codex in an agent-first world"
  - https://openai.com/index/harness-engineering/

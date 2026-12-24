# Proposal

## Why

On Windows/WebView2, using Alt+Tab while a Wacom pen is hovering over reflow content can leave the old hovering pen pointer registered in Chromium as the primary pen pointer. New pen pointers then arrive with `isPrimary: false` indefinitely, and the reflow pointer router drops them, making pen drawing, erasing, highlighting, and ordinary page interaction stop until the reader is reopened.

## What Changes

- Make the reflow pointer router own acceptance of idle pen input instead of treating browser `PointerEvent.isPrimary` as a validity gate for pen pointers. When idle (no active pointer, no multi-touch, and the same `pointerId` not already tracked), the router accepts a left-tip `pen` pointerdown (`button` 0) even when Chromium reports `isPrimary: false`; mouse, unknown/non-pen non-touch, and touch acceptance stay unchanged.
- Normalize the accepted pointer to primary for its whole down/move/up/cancel lifetime, both when storing it and when handing it to downstream reflow input—in particular the external ink interaction's primary-pointer check—so existing downstream checks do not discard the accepted gesture and cancel/capture-loss paths also carry primary state.
- Let the reflow selection-handle layer accept an idle non-primary `pen` handle pointerdown so a pen can drag visible touch-origin selection handles or handles kept visible by a handle drag after focus loss, while mouse, touch, and unknown pointer handle acceptance, secondary-button rejection, and pointerId matching stay unchanged.
- Preserve single-active-pointer ownership: additional non-touch pointers are still ignored while a gesture is active, secondary mouse/pen buttons are still rejected, and mouse, unknown/non-pen, and touch/multi-touch arbitration is unchanged (a second touch still cancels the active single-pointer gesture and enters multi-touch arbitration as before).
- Add regression tests for stale non-primary pen input after focus loss (router, selection handles, engine ink/highlight/selection) and for the existing concurrent-pointer, mouse, touch, secondary-button, and cancel/capture guarantees.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reflow-input`: redefine reflow pen pointer ownership so browser-reported `isPrimary: false` on an otherwise valid `pen` pointerdown does not block input when the router or selection-handle layer is idle, while preserving one-active-pointer, secondary-button, mouse, unknown/non-pen, touch/multi-touch, and cancel/capture rules.
- `reader-ink`: clarify that `Primary-pointer drawing only` keeps the `button` 0 drawing rule while noting that in external reflow mode an idle `pen` pointer normalized to primary by the router satisfies the downstream primary-pointer check; comic/fixed-layout and direct/fallback input retain their existing primary-pointer guards.

## Impact

- Reflow input: `src/features/reader/engines/reflow-pointer-router.ts`, `src/features/reader/engines/reflow-selection-handles.ts`; the engine forwards router input unchanged, so no engine code change is expected.
- Tests: `tests/reflow-pointer-router.test.ts`, `tests/reflow-selection-handles.test.ts`, `tests/reflow-input-engine.test.tsx`, plus running the existing `tests/reflow-ink-external-input.test.ts` suite unchanged (the ink controller's own `isPrimary` guard is not changed).
- Docs: `docs/reader.md`, `docs/annotations.md`, the `docs/modules.md` handle summary, `docs/testing-e2e.md`, and `CHANGELOG.md`.
- No persisted or synced format changes, no PDF/comic/iframe input changes, no mouse/unknown/touch behavior changes, and no Wacom/Windows Ink setting requirements.

# Reflow Selection Shadow-Focus Design

Date: 2026-12-21

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/fix-reflow-selection-shadow-focus/`

Normative product behavior, specs, technical design, and task breakdown live in the OpenSpec change:

- `openspec/changes/fix-reflow-selection-shadow-focus/proposal.md`
- `openspec/changes/fix-reflow-selection-shadow-focus/specs/reader-text-selection/spec.md`
- `openspec/changes/fix-reflow-selection-shadow-focus/design.md`
- `openspec/changes/fix-reflow-selection-shadow-focus/tasks.md`

This document captures the approved Superpowers design rationale, implementation approach,
and planning boundaries. Where this document and the OpenSpec change disagree, fix the
disagreement rather than diverging silently.

## Context

Switching from Pen (or another annotation tool) to Highlighter and dragging text for the
first time can leave native text selected without creating a highlight; the second drag
works. The same flaw can suppress the first ordinary `SelectionBubble` after clicking a
parent toolbar or annotation-panel button.

`FoliateSelectionController.attachSelectionListenersToIframe` listens for `blur` on the
parent window and document. When focus moves from a parent button into the section iframe,
the browser emits a parent-window `blur`. The section iframe lives inside closed shadow
roots (`FOLIATE-PAGINATOR` inside `FOLIATE-VIEW`), so `ownerDocument.activeElement` is the
inner shadow host (`FOLIATE-VIEW`) rather than the iframe node. The existing
`isFocusInsideSectionIframe` check tests `ownerDocument.activeElement === iframe` and
therefore returns `false`; `handleOwnerBlur` calls `cancelForInterruption()`, sets
`cancelledGesture = true`, and the following `pointerup` discards the gesture.

The same focus check exists in the fallback injected selection script, so both paths need
the same behavior. The fallback script can run without `window.frameElement`, so its focus
rule cannot depend exclusively on the frame element.

## Scope

### In scope

- Correct parent-window/document `blur` classification in
  `src/features/reader/engines/foliate-selection.ts` for both the attached iframe path and
  the fallback injected script.
- Recognize focus inside the section iframe/shadow-host tree via an ordered composed-focus
  decision:
  1. `visibilityState === "hidden"` → not inside (cancel).
  2. iframe `document.hasFocus() === true` → inside (preserve, even if parent
     `hasFocus()` transiently reports `false`).
  3. parent `document.hasFocus() === false` → not inside (cancel, even if composed active
     element still points into the iframe/shadow host).
  4. composed active element equals the iframe or a shadow-host ancestor → inside.
  5. otherwise → not inside.
- Add fallback parent-document `blur` listener parity with the attached path.
- Unit tests for focus-transfer preservation, real deactivation cancellation (including
  stale composed active element), hidden visibility behavior, fallback parity, and
  `window.frameElement` unavailable.
- Real-browser E2E coverage asserting committed highlight creation and ordinary
  `SelectionBubble` display for first-drag-after-parent-focus flows.
- Update `docs/annotations.md`, `docs/reader.md`, and `CHANGELOG.md`.

### Out of scope

- No changes to highlight creation/merge/dedup, CFI anchoring, annotation persistence,
  sync protocol, backups, or settings schema.
- No changes to ink interaction, drawing-mode styles, annotation panel UI, or tool state
  management.
- No changes to keyboard pending-commit focus-loss semantics.
- No new timers, retries, polling, or delayed commit heuristics.
- No broad selection-controller rewrite.

## Approved Implementation Approach

Choose **Approach A: local helpers inside `foliate-selection.ts` plus a mirrored inline
fallback rule**.

Alternatives considered:

1. **Selected: local composed-focus helper(s) in `foliate-selection.ts` and an inline
   mirror in the fallback injected script.** Minimal, localized change consistent with the
   existing controller structure; parity is locked by tests.
2. **Extract a new `focus-ownership.ts` module.** Slightly easier to unit-test in isolation,
   but adds a module for a small decision table and still requires the fallback string to
   mirror the logic; larger change surface without meaningful deduplication.
3. **Generate both attached and fallback checks from a shared serialized JS snippet.**
   Single implementation source, but couples injected string generation to TypeScript
   build/type-checking and adds maintenance/debugging risk for a small bugfix.

## Architecture and Module Boundaries

```text
src/features/reader/engines/foliate-selection.ts
  attached iframe path
    isOwnerDeactivationBlurTarget(event)
    isFocusInsideSectionIframe()
      ordered visibility / inner focus / parent focus / composed host chain decision
    handleOwnerBlur(event)
      cancelForInterruption() only when not inside
    ownerWindow + ownerDocument blur listeners

  fallback injected script
    isParentDeactivationBlurTarget(event)
    isFocusInsideIframe()
      same ordered decision using parentDoc, frameElement (optional), and document focus
    handleParentBlur(event)
    parentWindow + parentDoc blur listeners

Reader hook / engine / UI
  unchanged
```

- No new module is introduced.
- Shared behavior is expressed by the ordered decision table, duplicated only where the
  injected string requires it and verified by attached/fallback parity tests.
- `handleOwnerBlur` remains the cleanup hook; pointer events remain the source of truth
  for selection gestures.
- Tool switching and panel visibility continue to be independent of selection gesture
  cancellation; commit-time tool lookup is unchanged.

## Data Flow and Invariants

```text
pointerdown on section text
  -> start pointer/selection gesture, reset cancelled state
pointermove / selectionchange
  -> live selection feedback only
parent window/document blur
  -> filter descendant blur targets
  -> ordered focus decision
     inside  -> ignore blur, preserve gesture
     outside -> cancelForInterruption(), clear state
pointerup
  -> normal capture / one-shot commit (highlight or SelectionBubble)
```

Invariants:

- A browser `window` blur caused only by focus moving from parent UI into the section
  iframe/shadow-host tree does not cancel an active mouse, pen, or touch selection gesture.
- Real application/window deactivation (page hidden or neither parent nor iframe focused)
  always cancels pending/unfinished selection state without committing stale selections,
  even when `activeElement` still points into the iframe/shadow host.
- Fallback path handles both parent window and parent document blur targets and works when
  `window.frameElement` is `undefined` as long as the iframe document reports focus.
- Keyboard focus-loss cancellation remains unchanged.

## Testing and Verification

- Attached unit tests in `tests/reader-text-selection.test.ts`:
  - `pointerdown` -> owner blur during focus transfer into shadow host -> `pointerup`
    commits once (fails before fix).
  - Parent `hasFocus() === false` + iframe `hasFocus() === true` preserves gesture (fails
    before fix).
  - Owner blur with `visibilityState === "hidden"` and stale activeElement cancels (fails
    before fix).
  - `visibilitychange` hidden cancels (passes before and after).
  - Visible, parent and iframe both unfocused, stale composed activeElement cancels and
    next gesture works (passes before and after).
- Fallback parity tests:
  - focus transfer with host chain and with `window.frameElement` unavailable;
  - hidden visibility including owner blur while hidden with stale activeElement;
  - visible real deactivation with stale composed focus;
  - parentDocument blur delivery;
  - next-gesture recovery.
- E2E in `e2e/specs/reader-text-selection.test.mjs`:
  - actual pen stroke -> switch to Highlighter -> first drag creates exactly one stored
    highlight (assert storage, not only native selection text);
  - ordinary mode first drag after clicking parent toolbar/panel UI shows
    `SelectionBubble`.
- Gates: `pnpm test tests/reader-text-selection.test.ts tests/reflow-highlight-tool.test.tsx`,
  relevant E2E selection spec, `pnpm typecheck`, `pnpm check:design`, `pnpm test`,
  `pnpm build`.
- Real Chromium reproduction verification on this host; record any unavailable platforms
  (e.g., Tauri WebView2 manual, Linux WebKitGTK E2E, Android hardware) as unverified.

## Documentation

- Update `docs/annotations.md` selection commit lifecycle description.
- Update `docs/reader.md` selection/engine notes.
- Add the unreleased `CHANGELOG.md` entry.
- Keep OpenSpec delta spec/design/tasks synchronized if implementation reveals any
  discrepancy.

# Reflow Pen Primary After Focus Loss Design

Date: 2026-12-24

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/reflow-pen-primary-after-focus-loss/`

Normative product behavior, specs, technical design, and task breakdown live in the OpenSpec change:

- `openspec/changes/reflow-pen-primary-after-focus-loss/proposal.md`
- `openspec/changes/reflow-pen-primary-after-focus-loss/specs/reflow-input/spec.md`
- `openspec/changes/reflow-pen-primary-after-focus-loss/specs/reader-ink/spec.md`
- `openspec/changes/reflow-pen-primary-after-focus-loss/design.md`
- `openspec/changes/reflow-pen-primary-after-focus-loss/tasks.md`

This document captures the approved Superpowers brainstorming rationale, implementation approach, and module boundaries. Where this document and the OpenSpec change disagree, fix the disagreement rather than diverging silently.

## Context

On Windows/WebView2 with a Wacom pen using Windows Ink, Alt+Tabbing away and back while the pen is hovering over reflow content can leave the old hovering pen pointer registered in Chromium as the primary pen pointer. Fresh pen contacts then arrive with `pointerType: "pen"` and `isPrimary: false` indefinitely. The reflow pointer router rejects every non-primary non-touch pointerdown, so Pen, Eraser, Highlight, ordinary selection, and page interaction stop responding to the pen until the reader is reopened. Mouse input remains responsive because Chromium keeps a fixed primary mouse pointer.

Page JavaScript cannot remove Chromium's internal hovering pointer record. True window/application deactivation already resets the reflow router through `cancelReflowInteractions`, and focus-transfer blur intentionally preserves active gestures; the surviving invalid state is the stale `isPrimary` flag on fresh pen input, not an active router gesture.

Two current gates reject the stale flag:

- `ReflowPointerRouter` rejects non-touch `pointerdown` when `isPrimary === false`.
- `ReflowSelectionHandleLayer.handleDown` rejects `pointerdown` when `isPrimary === false` for every pointer type.

The external ink controller also rejects `isPrimary === false`, but the engine forwards the router's already-normalized input to it. External reflow selection has no additional primary gate because the iframe listeners are bypassed while external reflow input is active.

## Scope

### In scope

- Reflow pointer-router acceptance of an idle left-tip pen pointerdown regardless of browser-reported `isPrimary`, with primary normalization across the accepted gesture's down/move/up/cancel lifetime and stored-pointer cancel paths.
- Reflow selection-handle acceptance of an idle non-primary pen handle pointerdown so mouse or pen can drag visible handles, including an idle non-primary pen after focus loss.
- Regression tests for router, handle layer, engine ink/eraser/highlight/ordinary selection/click interactions, and handle-drag commit timing.
- Documentation and manual-verification updates for router rules, handle visibility/dragging, and the Windows WebView2 + Wacom Alt+Tab checklist.

### Out of scope

- No browser-level Chromium/WebView2 pointer bookkeeping changes and no Wacom driver or Windows Ink setting requirements.
- No mouse, unknown/non-pen non-touch, touch, multi-touch, secondary-button, duplicate-pointer, or active-pointer rule changes.
- No PDF, fixed-layout, comic, or iframe pointer-input changes.
- No external ink controller primary-pointer guard removal and no fallback iframe listener changes.
- No persisted annotation, sync protocol, backup, or schema changes.

## Decisions

### 1. Router active state is the authority for idle pen acceptance

Accept an idle `pen` pointerdown with `button === 0` even when the browser reports `isPrimary: false`. Idle means no active pointer, no multi-touch, and the pointerId is not already tracked. This relaxation applies only to `pointerType === "pen"`; mouse, unknown/non-pen non-touch, touch, secondary buttons, and active gestures stay unchanged.

Alternatives rejected:

- Narrowing/removing downstream `isPrimary` checks spreads the contract across consumers and risks changing direct/fallback/comic paths.
- Synthesizing leave/cancel events on blur cannot remove Blink's internal pointer entry.
- Resetting or reloading the reader on focus changes loses state and does not fix browser pointer assignment.

### 2. Router normalizes the accepted gesture to primary for its lifetime

On accepted pen pointerdown, store and emit a copy with `isPrimary: true`. For move/up/cancel, normalize based on tracked-pointer membership in `this.pointers` versus `this.touchPointers`, not the current event's `pointerType`, which may be missing and fall back to `"mouse"`. Normalize before the tracked pointer is removed so move/up/cancel and stored-pointer paths (`cancelActive`, touch-arbitration cancel, unexpected `lostpointercapture`) emit primary. Store the normalized copy on down and move.

Normalization changes only `isPrimary` and leaves the existing `pointerType` derivation/fallback unchanged. Touch pointers keep each event's reported `isPrimary` unchanged. Accepted mouse pointers are already primary, so normalizing tracked non-touch pointers is mouse-neutral while non-primary mouse stays rejected.

### 3. Handle layer relaxes only pen handle-down

`ReflowSelectionHandleLayer` remains separate from the router. It keeps its single `drag` slot, `button === 0` check, pointer capture, and `pointerId` matching for move/up/cancel/lost-capture. Relax only the `handleDown` `isPrimary === false` gate for `pointerType === "pen"`; mouse, touch, and unknown non-primary pointerdowns and secondary buttons stay rejected.

The layer forwards the raw `PointerEvent` to engine callbacks. Engine handle-drag start/move/end derive `pointerType` without inspecting `isPrimary`, so no handle-layer normalization or event rebuilding is needed. Handles remain visible only for touch-origin selections or handle drags, while mouse/pen can drag visible handles, including an idle non-primary pen after focus loss. Pen handle drags use the existing non-touch drag commit path (`SELECTION_CAPTURE_DELAY`), not the touch settle interval; cancel/lost capture still discard without committing.

### 4. Secondary input, mouse, and additional pointers stay rejected

Secondary buttons remain rejected in both layers. Additional pointers during an active gesture remain ignored by the router's active-pointer check for non-touch input and by the handle layer's active-drag check. A second touch still cancels the active single-pointer gesture and enters multi-touch arbitration; when it cancels an accepted pen gesture, the emitted cancel carries the normalized `isPrimary: true`.

## Module Boundaries

- `src/features/reader/engines/reflow-pointer-router.ts`: acceptance and primary normalization boundary. Owns tracking, capture lifecycle, touch arbitration, and stored-pointer cancel emission.
- `src/features/reader/engines/reflow-selection-handles.ts`: independent overlay handle layer; only the pen handle-down gate changes.
- `src/features/reader/engines/foliate-engine.ts`: unchanged behavior; forwards router input and raw handle events as before. No engine production code change is expected for the fix.
- `src/features/reader/engines/foliate-ink-interaction.ts`: unchanged primary-pointer guard; receives normalized router input in external reflow mode.
- `src/features/reader/engines/foliate-selection.ts`: unchanged; external selection commit timing already distinguishes touch from non-touch drag input.

## Error Handling and Cancellation

- Pointer cancel, unexpected lost capture, touch-arbitration cancel, true deactivation, navigation/layout invalidation, tool changes, and unmount retain existing cancellation behavior without committing incomplete ink or stale selection.
- Focus-transfer blur does not cancel active gestures; true window/application deactivation cancels and resets the router.
- Late events for pointers that were never accepted or already removed remain ignored.
- The root cause is browser-internal state that page JavaScript cannot clear; recovery relies on accepting the next idle pen gesture rather than trying to erase that state.

## Testing and Verification

- Router tests: idle non-primary pen accepted and normalized across down/move/up/cancel; tracked non-touch move/up with missing or `"mouse"` event pointerType still normalized; touch `isPrimary` preserved as reported; stored-pointer `cancelActive`, touch-arbitration cancel, and unexpected `lostpointercapture` emit primary after pen down and move; consecutive non-primary pen gestures; secondary-button rejection; non-primary mouse/unknown rejection; second non-primary pen ignored while active; touch behavior unchanged.
- Handle tests: helper pointerType override; non-primary pen drag with move/up/cancel/lost-capture pointerId matching; non-matching pointerId events ignored; secondary button, non-primary mouse, unknown, and second pen-down cases; existing touch non-primary rejection remains.
- Engine tests: non-primary pen ink commit; seeded reflow stroke erased with `onRemove`; Highlight and ordinary selection start with pen pointerType; non-primary pen click interaction; touch-created handles dragged by non-primary pen with no mid-drag commit and one commit after `SELECTION_CAPTURE_DELAY`; second non-primary pen ignored while active.
- Existing `tests/reflow-ink-external-input.test.ts` runs unchanged.
- Full quality gates per `AGENTS.md`: `pnpm gates` (Rust fmt/clippy/tests, frozen install, typecheck, design rules, full Vitest, foliate check, build).
- Manual verification: Windows/WebView2 with Wacom pen, making a stroke and keeping the pen hovering over reflow content during Alt+Tab away/back, then checking draw/erase, Highlight, ordinary selection, page interaction, second-pointer rejection, and pen dragging of re-shown touch-origin handles.
- Documentation updates: `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md` (Windows/Wacom and Browser/Android handle checks plus the Alt+Tab regression step), and `CHANGELOG.md` under `[Unreleased] / Fixed`.

## Risks and Trade-offs

- **Two simultaneous genuine pen pointers while idle:** second contact is rejected by the single-active-pointer model. This is documented in OpenSpec and far rarer than the permanent focus-loss lockout.
- **Raw DOM events still carry the stale flag:** code that later inspects raw surface/handle events instead of routed input could still see `isPrimary: false`. Gesture decisions stay on routed/normalized input; diagnostics remain DEV-only.
- **Lost pointerup/lostpointercapture while active:** true deactivation resets the router; focus-transfer blur intentionally preserves active gestures.
- **Selection-handle visibility:** handles still appear only for touch-origin selections or handle drags. Manual verification must create/re-show touch-origin handles after focus loss before dragging with pen.
- **DEV-only diagnostic patch:** the existing `reflow-pen-diagnostics.ts` working-tree patch is separate from the fix and must not become a runtime dependency. Decide separately whether to keep or remove it before committing.

## Migration Plan

No persisted or synced data migration. The change is local to reflow input handling and can be reverted by restoring the router's pen `isPrimary` gate, removing primary normalization, and restoring the handle layer's unconditional non-primary rejection. Rollout verification is focused tests, full quality gates, and the manual Windows/WebView2 Wacom Alt+Tab session.

## Open Questions

None. All design decisions and validation requirements are resolved in the OpenSpec change.

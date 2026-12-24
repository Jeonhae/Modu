# Design

## Context

See `proposal.md` for motivation. Reflowable reader content owns pointer input in the parent document through `ReflowPointerRouter` on the `reflow-input-surface` element. The engine routes an accepted gesture by active tool to external ink interaction, Highlight selection, or text selection/activation/navigation (`foliate-engine.ts` -> `handleReflowPointer`). Selection handles are a separate overlay layer (`ReflowSelectionHandleLayer`) whose buttons listen for pointer events directly. In reflow mode the engine shows those handles only for touch-origin selections or handle drags (`reflowSelectionTouchSelection`, set by touch long-press or handle drag start), though pen and mouse can drag visible handles.

Observed reproduction logs show normal pen strokes (`isPrimary: true`) followed, after Alt+Tab focus loss and return, by new pen `pointerId`s that arrive with `pointerType: "pen"` and `isPrimary: false` indefinitely while mouse input on the same page still works. Blink keeps a hovering pen pointer as its primary pen pointer; a pen `pointerup` does not remove a hovering pointer, and the corresponding leave event is lost when the window loses focus. Page JavaScript cannot remove that browser-internal pointer. The router itself is idle (true window/application deactivation such as a true-deactivation blur, hidden `visibilitychange`, or `pagehide` already calls `cancelReflowInteractions` and resets the router; focus-transfer blur intentionally does not cancel per the existing `Reflow focus and keyboard handoff` requirement), so browser `isPrimary` is the only thing rejecting the fresh pen pointer.

Two current gates reject the stale flag:

- `reflow-pointer-router.ts`: non-touch `pointerdown` returns when `input.isPrimary === false || input.button !== 0` (this also covers mouse; touch takes a separate branch).
- `reflow-selection-handles.ts`: handle `pointerdown` returns when `event.isPrimary === false` for every pointer type.

Downstream ink interaction also rejects `isPrimary === false`, and the engine forwards the router input's `isPrimary` to it. Selection in reflow external-input mode has no additional primary gate in the external selection controller; the iframe listeners are bypassed by `isExternalReflowInputFor`, so they do not need to change.

A DEV-only diagnostic module (`reflow-pen-diagnostics.ts`) exists in the working tree for manual log capture. It is not a runtime dependency of the fix and whether to keep it is a separate decision.

## Goals / Non-Goals

**Goals:**

- Restore pen drawing, erasing, Highlight selection, ordinary selection, page interaction, and pen dragging of visible touch-origin selection handles or handles kept visible by a handle drag after focus loss without reopening the reader or restarting the app.
- Normalize the accepted pen gesture to primary across down/move/up/cancel, including stored-pointer cancel paths, so downstream consumers receive consistent primary-pointer input.
- Preserve single-active-pointer ownership, secondary-button rejection, duplicate-pointer protection, capture/lost-capture lifecycle, mouse acceptance, and touch/multi-touch arbitration.

**Non-Goals:**

- Diagnose or prevent Chromium/WebView2/OS pen-pointer bookkeeping at the browser level, or require Wacom driver/Windows Ink setting changes.
- Change PDF, fixed-layout, comic, or iframe pointer input.
- Change mouse or unknown/non-pen non-touch acceptance (an idle mouse or unknown pointerdown with `isPrimary: false` stays rejected) or touch/multi-touch behavior.
- Change the external ink controller's own `isPrimary` guard or the fallback in-iframe selection listeners for non-surface reflow input.

## Decisions

### 1. Router active state is the authority for accepting idle pen pointers

Relax only pen pointers in the non-touch `pointerdown` gate. Acceptance for pen is: `button === 0`, no active pointer (`activePointerId === null` and not multi-touch), and no already-tracked `pointerId` in `pointers`; browser `isPrimary` is ignored for an idle pen. Mouse pointers keep the existing `isPrimary === false` rejection (in Chromium mouse is a fixed primary pointer anyway), unknown/non-pen non-touch pointers keep the same non-touch `isPrimary === false` rejection, and the touch branch is unchanged. This is the smallest behavior change that resolves the observed WebView2 bug and keeps "mouse unchanged" literally true.

Alternatives considered:

- **Accept every non-touch pointer regardless of `isPrimary`**: broader than the observed bug and contradicts the existing mouse guarantee. The single-active-pointer rule already protects mouse input; there is no need to change its acceptance condition.
- **Synthesize `pointerleave`/`pointercancel` on `window blur` to clear Blink state**: a synthetic DOM event does not remove the entry from Blink's pointer factory, so the next real pen pointer would still be non-primary.
- **Reset the reader/engine on blur or focus**: brittle, loses state, and still does not change the browser's primary-pointer assignment; the logs show a reset only helps because the page reloads a fresh surface.

### 2. The router normalizes an accepted pen gesture to `isPrimary: true` for its whole lifetime

On an accepted pen `pointerdown`, the router stores and emits a copy with `isPrimary: true`. For `pointermove` of a tracked non-touch pointer, it rebuilds the input with `isPrimary: true` and stores that normalized copy in `this.pointers` before emitting; for `pointerup` and `pointercancel`, it normalizes the emitted input the same way while the pointer is still tracked, before `finishPointer` removes it. Normalization is based on the tracked pointer recorded at `pointerdown` (membership in `this.pointers` versus `this.touchPointers`), not on the current move/up/cancel event's `pointerType`, which may be missing and defaults to `"mouse"`; for `pointerup`/`pointercancel` it must therefore run before `removeTrackedPointer` (or reuse `finishPointer`'s `wasTouch` result), or the touch-membership test can no longer distinguish a touch pointer. Normalization changes only `isPrimary`; the input's `pointerType` still comes from the current event through the existing `readInput` derivation (falling back to `"mouse"` when missing), so a stored-pointer `pointerType` is not guaranteed to preserve the original pen label when a later move omits it. Storing on both down and move matters because `cancelActive()`, touch-arbitration cancel, and unexpected `lostpointercapture` emit the stored pointer; normalizing only emitted input would let those cancel paths deliver `isPrimary: false`. Touch pointers leave `isPrimary` as reported by each event (never normalized); accepted mouse events are already primary, so normalizing tracked non-touch pointers changes no mouse behavior. Acceptance remains relaxed only for `pointerType === "pen"`; a non-primary mouse is still rejected before normalization.

An alternative is to remove or ignore `isPrimary` in every downstream consumer (ink interaction, selection, future consumers). That spreads the contract across modules and risks drift; the router is the single serialization boundary where the browser's incorrect primary flag is known to be untrustworthy, so normalizing there keeps downstream checks intact for direct/fallback paths. The `reader-ink` spec's `Primary-pointer drawing only` requirement is clarified to reflect this: external reflow pen input reaches the unchanged downstream primary-pointer guard after router normalization, while comic/fixed-layout and direct/fallback input retain the existing guard.

### 3. Selection handles accept an idle non-primary pen pointerdown

`ReflowSelectionHandleLayer.handleDown` already serializes drags with its single `drag` slot, `button !== 0` check, pointer capture, and pointerId matching on move/up/cancel. Its `isPrimary === false` gate stays for mouse, touch, and unknown pointer types and is relaxed only for `pointerType === "pen"`. Removing the gate entirely would accept non-primary touch handle input, violating "touch unchanged" and breaking the existing test whose helper dispatches `pointerType: "touch"`.

Selection handles are direct overlay buttons outside the router. In reflow mode they are visible only for touch-origin selections or handle drags, but the engine supports dragging those handles with pen or mouse (covered by `reflow-input-engine.test.tsx`). So relaxing only the pen gate lets a pen adjust visible handles after focus loss. The handle layer forwards the raw `PointerEvent` to the engine callbacks; `handleReflowHandleDragStart`/drag/end derive `pointerType` and do not inspect `isPrimary`, and the layer's move/up/cancel handlers only match `drag.role` and `pointerId`. Only the `handleDown` gate needs relaxing; no event normalization is needed in the handle layer. The existing `reflow-selection-handles.test.ts` non-primary case uses a touch pointer and stays valid; a new pen non-primary case is added while right-button, second-pointer, and non-matching pointerId cases remain unchanged. Commit timing is unchanged: `endExternalSelection` keeps using `SELECTION_TOUCH_SETTLE_DELAY` for touch input, `SELECTION_CAPTURE_DELAY` for non-touch drags, and `SELECTION_CLICK_SETTLE_DELAY` for non-drag releases, so a pen handle drag commits once after release through the existing non-touch drag commit path, not the touch settle interval.

Routing handle drags through `ReflowPointerRouter` was the other option, but the handle buttons already use their own capture lifecycle and overlay hit targets; rerouting would add plumbing and change existing handle tests more broadly for no benefit.

### 4. Secondary buttons, mouse, and additional non-touch pointers stay rejected

`button !== 0` remains rejected in both the router and handle layer. A second non-touch pointer while a gesture is active is still ignored by the router's active-pointer check (the existing router test covers an active primary pointer plus a non-primary second pointer), and a second handle down is still ignored while `drag !== null`. Duplicate-pointer protection and mouse non-primary rejection are unchanged; a second touch still cancels the active single-pointer gesture and enters multi-touch arbitration as before, except that when it cancels an accepted pen gesture the emitted cancel carries the normalized `isPrimary: true`.

## Risks / Trade-offs

- **Two simultaneous genuine pen pointers while idle**: the browser's first pen contact would be accepted even if it reports `isPrimary: false`, and a second simultaneous contact would still be rejected because the router is active. A multi-pen device could therefore have its second pen ignored on first contact, but this is far rarer than the permanent lockout and matches the router's existing single-active-pointer model. → Mitigation: document that reflow non-touch input is single-pointer by design; see the spec's "Another non-touch pointer while a gesture is active remains ignored" scenario.
- **Normalized `isPrimary` differs from the raw DOM event**: any code that later inspects raw pointer events on the surface or handle buttons instead of routed/normalized input would still see the stale flag. → Mitigation: keep raw events out of gesture decisions; reflow content routes through the router and selection handle layer, and diagnostics remain DEV-only.
- **Lost `pointerup`/`lostpointercapture` while a gesture is active**: if focus loss or window switching prevents the router from seeing the end of a gesture, the router could remain active and reject the next pointer. → Mitigation: the existing true window/application deactivation handlers (`visibilitychange`, `pagehide`, and true-deactivation `blur`) call `cancelReflowInteractions`, which resets the router; focus-transfer blur intentionally does not cancel per the existing `Reflow focus and keyboard handoff` requirement; keep both behaviors covered by `reflow-input-engine.test.tsx`.
- **Stale pointer reported with a non-pen `pointerType`**: the pen-only relaxation would not cover it. → Mitigation: reproduction logs show `pointerType: "pen"` for every failed contact, and Chromium mouse keeps its fixed primary pointer id; revisit only if diagnostics show a non-pen stale pointer.
- **Selection-handle visibility depends on touch-origin selections or handle drags**: manual verification must run the focus loss first and then create/re-show touch-origin selection handles (if the focus loss cancelled interactions and hid them) before dragging them with a pen; true focus loss/deactivation may hide handles via `cancelReflowInteractions`, while focus-transfer blur does not cancel. → Mitigation: document that reflow handles are shown only for touch-origin selections or handle drags, while a visible handle can be dragged by mouse/pen including an idle non-primary pen after focus loss, and include the touch-creation/re-show step in manual verification.

## Migration Plan

No persisted or synced data changes; no migration needed. The change is local to reflow input handling and can be reverted by restoring the pen `isPrimary` gate and removing primary normalization in the router and restoring the handle layer's unconditional `isPrimary === false` return. Rollout verification is unit/integration tests plus a manual Wacom repro: make a pen stroke, then keep the pen hovering over reflow content while Alt+Tabbing away and back so WebView2 has registered the pen pointer and the focus loss occurs with the pen hovering, then confirm pen drawing/erasing, Highlight, ordinary selection and page interaction work without leaving the reader; for handle dragging, after that focus loss/return create or re-show touch-origin selection handles with a touch long-press if the focus loss cancelled interactions and hid them, then confirm a pen can drag a visible handle.

# Design

## Context

See `proposal.md` — Why. The reflow selection controller currently listens for `blur` on the owner (parent) window and document so it can clear state when the app truly loses focus or release happens outside the section iframe. It classifies a blur as real deactivation through a focus check that compares `ownerDocument.activeElement` directly with the section iframe element.

In the real reader the section iframe is nested in closed shadow roots (`FOLIATE-PAGINATOR` inside `FOLIATE-VIEW`). When focus returns from a toolbar or annotation panel button into the text iframe, the browser emits a parent-window `blur` before the iframe's own `focus` event. At that instant:

- `ownerDocument.activeElement` is the shadow host `FOLIATE-VIEW`, not the iframe
- `ownerDocument.hasFocus()` is still `true` in the measured Chromium reproduction
- `iframe.contentDocument.hasFocus()` is already `true`

The existing check returns `false`, so the active selection gesture is cancelled after its `pointerdown` and before `pointerup`; native text selection is still visible, but the committed selection callback never runs. This produces the reported "first drag after switching from Pen to Highlighter does not highlight, second drag does" behavior and the same risk for the first ordinary SelectionBubble after clicking parent UI.

Because some WebViews may transiently report `ownerDocument.hasFocus() === false` while focus is already moving into the iframe, the fix MUST treat inner focus as sufficient evidence when the reader page is still visible. Hidden page visibility or loss of both parent and inner focus remains real deactivation even when `activeElement` still points into the iframe or shadow-host chain.

The attached iframe selection path and the fallback injected script contain parallel focus checks, so both need the same semantic fix. The fallback script can run when `window.frameElement` is unavailable, so its focus check cannot depend exclusively on the frame element.

## Goals / Non-Goals

**Goals:**

- Distinguish focus moving from parent UI into the section surface from genuine owner-window deactivation, including iframes inside open or closed shadow-root host chains.
- Keep the existing pointer/selection lifecycle and one-shot commit semantics intact; the fix only corrects whether an owner `blur` should cancel that lifecycle.
- Preserve active mouse, pen, and touch selection gestures across focus transfer. Keep existing keyboard focus-loss pending-commit cancellation unchanged.
- Apply identical behavior and parent window/document blur listener coverage to the attached same-origin iframe listener path and the fallback injected script, including when `window.frameElement` is unavailable.
- Preserve cancellation on `pointercancel`, Escape, navigation, section unload/replacement, layout invalidation, hidden visibility, and real application/window deactivation.
- Cover the real shadow-host focus transfer in unit tests and real browser/E2E behavior, asserting committed highlights/bubbles rather than only native selection text.

**Non-Goals:**

- No changes to highlight creation/merge/dedup, CFI anchoring, annotation persistence, sync, or backup formats.
- No changes to tool selection UI, annotation panel behavior, ink interaction, or drawing-mode style restoration.
- No new timers, polling, retries, or delayed commit heuristics.
- No broad rewrite of the selection controller or event model.

## Decisions

### 1. Use an ordered composed focus decision instead of direct iframe equality

The controller SHALL decide whether focus remains inside the section using this exact order:

1. If `ownerDocument.visibilityState === "hidden"` (page hidden) → focus is not inside; owner blur can cancel.
2. Else if `iframe.contentDocument.hasFocus()` returns `true` → focus is inside; preserve the gesture even if `ownerDocument.hasFocus()` transiently reports `false`.
3. Else if `ownerDocument.hasFocus()` returns `false` → focus is not inside; owner blur cancels even if `activeElement` or composed focus still points at the iframe or a shadow-host ancestor.
4. Else if the composed active element is the iframe or one of its shadow-host ancestors (walking `iframe.getRootNode().host` upward against `ownerDocument.activeElement`) → focus is inside; preserve the gesture.
5. Otherwise → focus is not inside.

The precedence in step 3 is essential: real application deactivation can leave `activeElement` on the iframe or shadow host while both focus surfaces report false. Composed active-element ownership MUST NOT override that real-deactivation signal. Step 2 is the only condition allowed to override a transient parent `hasFocus() === false` during focus transfer into the iframe.

The host-chain walk handles nested open/closed shadow roots where the top-level `activeElement` is a shadow host or host ancestor rather than the iframe node itself. `contentDocument.hasFocus()` is the primary signal for Chromium/WebView2 because a closed shadow root hides the inner iframe from direct `activeElement` inspection. Existing boolean fallbacks apply when `hasFocus` is unavailable.

Why not alternatives:

- **Remove the owner blur listener entirely:** rejected because releasing/alt-tabbing away during a gesture could leave pointer/drag state stuck and violate existing interrupted-gesture cleanup guarantees.
- **Ignore every parent blur while a pointer is active:** rejected because real application deactivation or hidden visibility during a drag is a cancellation case; only focus transfer into the section surface should be ignored.
- **Treat composed active element as sufficient by itself:** rejected because real deactivation can leave `activeElement` inside the iframe/shadow host while both parent and iframe documents are unfocused.
- **Require `ownerDocument.hasFocus() === true` in addition to inner focus:** rejected because WebViews can transiently report parent focus loss during focus transfer; hidden visibility plus loss of inner focus already protects real deactivation.
- **Check `iframe.matches(":focus")`:** rejected because the iframe is inside shadow DOM and does not match `:focus`; the shadow host is the active element.
- **Increase capture/settle delays:** rejected because it hides the wrong cancellation rather than fixing it and still fails for slow or paused drags.

### 2. Keep `blur` as cleanup only, not a gesture source of truth

`handleOwnerBlur` continues to filter descendant element blurs and to cancel for genuine owner deactivation or hidden visibility, but `isFocusInsideSectionIframe` becomes composed-focus-aware with the ordered decision above. Pointer events remain the source of truth for selection gestures:

- `pointerdown` starts the gesture and clears the cancelled flag
- `pointerup` schedules the normal capture/commit
- `pointercancel` / Escape / unload / real focus loss / hidden visibility cancels
- tool switching does not cancel selection state; the active tool is read at commit time through existing callbacks
- keyboard pending commits keep their existing focus-loss cancellation behavior; focus transfer preservation applies to mouse, pen, and touch selection gestures

The existing `pointerdown` reset remains important: a stale blur from an earlier toolbar click cannot cancel a new gesture once the user starts dragging inside the text.

### 3. Mirror the composed check and blur listeners in the fallback injected script

The fallback script is a separate closure with its own parent-focus check (`parentDoc.activeElement !== frame`). It SHALL use the same ordered decision as Decision 1:

1. hidden parent document → not inside;
2. iframe `document.hasFocus() === true` → inside (even when `window.frameElement` is unavailable or parent document reports unfocused);
3. parent document `hasFocus() === false` → not inside even if a composed frame/host chain matches;
4. if `frameElement` is available, composed host-chain ownership against `parentDoc.activeElement` → inside;
5. otherwise → not inside.

The fallback path SHALL also register its parent blur handler on both `parentWindow` and `parentDoc` with coverage matching the attached path, so a deactivation/focus-transfer blur delivered only to the parent document is handled consistently. Its existing `isParentDeactivationBlurTarget` filtering already accepts either target. The message protocol, mouse/touch/keyboard timing, and dedup rules stay unchanged.

### 4. Keep the fix localized to selection focus handling

No changes are made to:

- `FoliateInkInteractionController` style snapshots/restoration (confirmed working in the real reproduction)
- `useReaderAnnotationsAndDictionary` highlight create/merge/dedup
- `FoliateEngine` annotation drawing
- any persisted or synced format

The fix MUST be validated with regression tests that exercise the exact timing order `pointerdown -> parent window blur (activeElement = shadow host, focus true) -> ... -> pointerup -> commit`, plus real-deactivation cases with stale composed focus and fallback parentDocument blur delivery.

## Risks / Trade-offs

- **Focus APIs differ across engines (Chromium/WebView2 vs WebKitGTK/jsdom).** → Implement the ordered visibility/inner-focus/parent-focus/composed-focus rule consistently, add unit tests for explicit focus/hidden states, and verify in real Chromium/WebView2.
- **False negative on real deactivation leaves gesture state stuck.** → Treat hidden visibility or lack of both parent and inner focus as cancellation even when activeElement remains inside; add regression tests and verify the next gesture works.
- **False positive on stale inner focus during real deactivation.** → Check `visibilityState` and both focus surfaces; in the unit tests, simulate parent unfocused + iframe unfocused + activeElement still inside. If a platform keeps stale inner focus during real deactivation, verify and handle with platform deactivation signals rather than widening composed-focus acceptance.
- **Fixture/mock tests hide closed shadow roots.** → Test with a shadow host chain (or mock `getRootNode().host` chain + iframe document focus), and include a real Chromium/E2E first-drag scenario asserting committed highlight creation.
- **Fallback path drifts from attached path or requires frameElement.** → Mirror the ordered rule and parent window/document blur listener coverage in both paths; test focus transfer with `frameElement` present and unavailable, parentDocument blur delivery, and genuine blur.
- **First-drag test only checks native selection visibility.** → E2E and integration assertions must check the actual side effect (stored highlight count or SelectionBubble presence), not just `frame.selection` text.

## Migration Plan

Code-only runtime fix. No persisted annotation, ink, settings, sync, backup, or schema migration is needed. Rollback is a normal revert of the selection focus-handling change. When implemented, update `docs/annotations.md`, `docs/reader.md`, and `CHANGELOG.md` with the focus-transfer rule and verification performed.

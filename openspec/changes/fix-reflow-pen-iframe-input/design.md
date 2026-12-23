# Design

## Context

See `proposal.md` — Why. Reflowable formats render each spine section inside a Foliate iframe for CSS and layout isolation. Today `FoliateInkInteractionController` and `FoliateSelectionController` attach pointer listeners to the section document (or inject a fallback pointer script from the parent), and reflow ink calls `setPointerCapture` on an element inside the iframe. PDF instead owns pointer input in the main document through `PDFAnnotationLayer`.

On WebView2/Chromium with a Wacom pen and Windows Ink, the iframe path is fragile: Chromium changes stylus pointer IDs across iframe boundaries, iframe pointer capture can fail or get lost, and Modu's pen gesture cancellation is stricter inside the iframe. Once this path fails, all pen interactions in the section iframe fail together (Pen, Eraser, Highlighter, ordinary selection) while main-document pen input, PDF drawing, and mouse input keep working; only an app/WebView2 restart restores it.

Current runtime constraints shape the design:

- Foliate's paginator/view live in closed shadow roots (`#root = attachShadow({ mode: 'closed' })`), and `paginator.getContents()` currently exposes only `{ index, overlayer, doc }` — not the iframe element or its viewport rect. `window.frameElement` can be unavailable, which is why the selection controller has a fallback injected script.
- Paginator keeps one active section `#view` at a time; `#createView()` replaces the previous view on section changes. Scroll flow scrolls this single section iframe and loads the next section at its boundary; there is no multi-iframe scroll layout.
- `Overlayer` is `pointer-events: none`; existing highlight activation uses `view.js` iframe document `pointerdown/move/click` listeners plus `overlayer.hitTest(e)`. Link/footnote activation uses an iframe document `click` listener in `view.js`. Context-menu suppression and double-click suppression currently live on the iframe document.
- The content scroller's 5px scrollbar and the paged zoom pan scrollbars live inside the paginator's closed shadow root. An opaque parent overlay must not cover them.
- Touch selection currently relies on native selection handles/long-press behavior inside the iframe and on `selectionchange`-only handle drags after `touchend`.
- `ReaderViewport` currently owns reflow touch listeners for swipe/pinch/double-tap and sets the outer container `touch-action` (`pan-x pan-y pinch-zoom` in Scroll mode, `none` in Paged mode), while the paginator owns a separate iframe touch/wheel gesture controller; both must not run in parallel with the pointer-based reflow input surface, and the runtime surface must establish effective `touch-action: none` even under the Scroll-mode outer container.
- At 100% Scroll-mode zoom, single-finger touch scrolling is delegated to native `#container` scrolling in the paginator; `CursorAutohider` and hover cursor styles also live on iframe documents. A light-DOM overlay above the renderer would cover shadow-root scrollbars/content-layer geometry and add extra cursor/scrollbar handling; the primary design keeps a shadow-tree surface in the main-document content layer while moving touch scrolling/cursor state under runtime control.

Standards and comparable readers converge on parent-document input layers:

- W3C Pointer Events: capture on a stable element, track `pointercancel`/`lostpointercapture`/blur, use coalesced events for high-frequency ink, and do not rely on `pointerleave`/`pointerout` during capture.
- PDF.js: text and annotation-editing layers live in the main document, with document-level pointer tracking, per-page overlays, and blur resets.
- Readest `HandwritingOverlay`: a parent-document handwriting layer over book content, with page-local coordinate mapping and hit testing; the book iframe does not own pen input.
- Gamma-style stylus text selection: pointer events plus caret lookup (`caretRangeFromPoint` / `caretPositionFromPoint`) and `Selection.setBaseAndExtent`, using one path across pen devices.

The design therefore moves reflow content pointer ownership to the parent document and leaves section iframes as rendering/selection targets only.

## Goals / Non-Goals

**Goals:**

- Guarantee that reflow pen pointer events never reach or capture inside Foliate section iframes for any tool or text selection.
- Route reflow pen, mouse, and touch gestures through one parent-document **reflow input surface** with accurate coordinate mapping across paged/scroll, zoom, pan, and section replacement.
- Provide an explicit runtime content-input bridge for the current section view: content viewport geometry/section-local mapping, overlayer hit-testing, interactive activation, scrollbar/pan-scrollbar ordering/exclusions, and external gesture/selection/wheel/pointer-scroll hooks, so the parent never reaches into closed shadow roots or depends on `frameElement`.
- Preserve existing ink preview/commit/erase/anchor behavior and existing selection CFI/payload/popup/highlight lifecycle with a single pointer-selection commit owner.
- Preserve mouse, touch (including long-press and draggable selection boundary handles), wheel, keyboard, links, footnotes, existing-highlight clicks, context-menu suppression, scrollbar/pan-scrollbar dragging, swipe, pinch, and accessibility behavior.
- Keep the reflow input surface isolated from reader chrome/popovers/scrollbars and make cancellation deterministic.
- Keep persisted formats, sync protocol, PDF input, and Foliate iframe CSS/DOM isolation unchanged.

**Non-Goals:**

- No removal of Foliate section iframes or rewrite of Foliate's layout engine.
- No native WinTab/Web Ink/Windows API integration and no Wacom driver setting changes.
- No changes to ink/selection persistence or sync protocol.
- No new annotation features, tool behavior, or highlight semantics.
- No changes to PDF, comic, or fixed-layout input paths in this change (they may reuse shared modules later).

## Decisions

### 1. Parent-document reflow input surface owns all reflow content pointer input

Mount a transparent input surface managed by `foliate-js-runtime` inside the **main document's Foliate shadow tree** over the current section iframe/overlayer content, rather than as a React light-DOM sibling overlay. The surface is still part of the parent/top-level document — not the section iframe browsing context — so pointer events and pointer capture stay out of the iframe while scrollbar ordering/dragging, cursor/autohide orchestration, content-layer geometry, and existing paginator gesture foundations remain available. Touch scrolling is pointer-driven through the runtime bridge by default (see Decision 5). The runtime content-input bridge owns the surface element's mount/rebind/destroy lifecycle with the current `#view`; `ReaderViewport`/engine supply tool, loading/error, and reader UI state.

An early spike SHALL verify on WebView2/Chromium that a shadow-tree-hosted surface isolates Wacom/Windows Ink pen input from the iframe and preserves scrollbars, selection, cursor/autohide, and touch foundations. The default touch model is `touch-action: none` on the reflow surface with runtime pointer-driven Scroll-mode panning/momentum (see Decision 5); the spike may additionally test whether a native-scroll path can coexist cleanly with touch selection, but only a spike-proven native path that preserves the same classification/cancellation/selection behavior may be considered. If the spike shows the shadow-tree surface cannot reliably isolate pen input, implementation SHALL pause before migration and update these artifacts with a concrete light-DOM fallback design (pointer scroll/momentum, dynamic scrollbar insets, cursor/auto-hide, selection handle layer, touch arbitration, focus handoff) before continuing; ad-hoc fallback implementation is not allowed.

Canonical term: **reflow input surface** for the parent-document interaction layer; **pointer router** for gesture/pointer lifecycle classification; **target resolver** for content geometry/point mapping; **ink adapter**, **selection adapter**, **activation adapter**, and **gesture adapter** for routed behaviors.

- **Why:** A main-document shadow-tree surface satisfies the pen-isolation requirement because it is not inside the iframe, keeps content-layer geometry/scrollbar ordering/cursor styling aligned with Foliate, and avoids synthetic untrusted pointer events. Touch scrolling is pointer-driven through the runtime bridge with effective `touch-action: none` so it cannot conflict with touch selection; it also matches the already-working PDF main-document model.
- **Alternatives rejected:**
  - *Tool-scoped overlay only (Pen/Eraser/Highlighter):* ordinary selection would still rely on the broken iframe pen path; Highlighter could still be exposed to iframe pen routing.
  - *Pen-only overlay with synthetic forwarding for mouse/touch:* synthetic pointer events are untrusted and cannot reliably drive native selection, scrolling, or browser gestures; first-event passthrough is also easy to lose.
  - *Light-DOM sibling overlay as the primary approach:* blocks iframe cursor styling/scrollbar layering and forces extra shadow-root scrollbar/inset handling; retained only as the spike fallback.
  - *Patch iframe capture/leave logic only:* reduces some symptoms but does not isolate the process-level iframe stylus routing issue and would leave ordinary selection/highlighter dependent on the same path.

### 2. Runtime exposes explicit reflow content geometry and interaction hooks

Extend the owned `foliate-js-runtime` (not the vendored submodule) with one cohesive **runtime content-input bridge** bound to the active `#view` lifecycle. The bridge is created/rebound with each current section view and invalidated on view replacement/destroy, because parent code cannot query Foliate's closed shadow root and `getContents()` currently exposes no iframe element/rect:

- **Input surface host and lifecycle:** mount/rebind/destroy the reflow input surface inside the current `#view` content layer above the iframe and overlayer and below content/pan scrollbars, carrying tool/flow/cursor/touch-action state from the engine.
- **Geometry and coordinate spaces:** scaled parent-client content rect, unscaled section-local width/height, scale ratio, and mapping helpers for parent client point -> section-local point, with explicit coordinate-space contracts (parent client, section local, stage visual).
- **Interaction queries/actions:** overlayer hit-test using section-local point coordinates, activation hooks for links, buttons, footnotes, and existing highlights, and hover hit-testing for cursor updates/auto-hide instead of relying on iframe document `click`/cursor listeners.
- **Scrollbar/pan-scrollbar ordering:** ensure the surface remains below the native content scrollbar and pan scrollbars in painting/hit testing; report/update any needed overlap exclusion when bars show or hide.
- **External input sink:** normalized calls into existing paginator selection auto-pan/page-turn, paged gesture, wheel, and pointer-driven Scroll-mode scrolling/momentum/progress/scrollbar synchronization, reusing existing paginator bounds/scroll APIs instead of duplicating layout math.

The target resolver uses the runtime bridge geometry for the current section view only (there is one active section view, not multiple visible section iframes), and follows bridge rebinding on section replacement. It accounts for paged/scroll flow, view-scale/zoom transform, stage pan, scroll offset, section replacement, and blank/margin points. Stored coordinates remain section-local ink anchors and selection CFIs.

- **Why:** One tested mapping boundary prevents ink, selection, erasing, link clicks, highlight activation, and touch gestures from drifting apart. Runtime-owned geometry works for closed-shadow-root content and missing `frameElement` cases.
- **Alternatives rejected:** Parent DOM traversal into closed shadow roots, relying on `window.frameElement`, computing geometry only from the overlayer rect, or reimplementing page/zoom math in each adapter.

### 3. Reflow ink uses an external-input mode of the existing ink controller

Refactor `FoliateInkInteractionController` so its gesture state machine can receive normalized pointer input from the reflow input surface for reflow. The reflow path no longer attaches pointer listeners to section documents and no longer calls `setPointerCapture` inside iframes. The overlayer, preview key, eraser hit-testing, v2 anchor creation, history, persistence, and sync callbacks remain the same. Mouse and touch ink also enter through the surface; fixed-layout/comic paths remain on their existing input until a later change.

- **Why:** The ink behavior is already implemented and tested; only the event source and capture owner change. This minimizes behavior drift and keeps all pen isolation in one architectural boundary.
- **Capture lifecycle:** the pointer router calls `setPointerCapture` on the runtime-managed input surface only, listens for `pointercancel`/`lostpointercapture`/blur/visibility/navigation/tool changes, discards unfinished strokes on cancellation, tracks all active touch pointers for multi-touch classification while allowing only one active pointer to draw/erase, and uses `getCoalescedEvents()` for sampling. Predicted points (`getPredictedEvents()`) may be used only for transient preview and never persisted.
- **Pen cancellation:** remove reliance on iframe `pointerleave`/`pointerout` and avoid the rule that always cancels a pen gesture on leave even when captured. A captured pen gesture continues until pointer up/cancel/lost capture or true window deactivation; transient leave/out does not end it.

### 4. Selection uses a shared external-gesture adapter and has a single commit owner

Highlighter and ordinary selection share a parent-document selection adapter connected to the existing `FoliateSelectionController` state machine:

1. `pointerdown` resolves the current section and anchor caret with `caretRangeFromPoint` (fallback `caretPositionFromPoint`), clamping gaps/blank areas to the nearest selectable text boundary.
2. `pointermove` resolves the focus caret and updates the section document's `Selection` with `setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)` when available (fallback `Range`), preserving backward selection direction. Word/paragraph expansion preserves existing double/triple-click behavior.
3. `pointerup` commits through the existing selection lifecycle (deferred/click-settle timing, drag threshold, dedup, payload, CFI, popover anchor, nav lock).
4. Edge-of-viewport dragging calls existing paginator/renderer auto-pan and page-turn operations through runtime hooks rather than relying on iframe pointer listeners.
5. `selectionchange` and keyboard selection remain supported as synchronization/accessibility paths.

The parent-document selection adapter is the **sole commit owner for reflow pointer-driven selection**. While an external pointer gesture is active, the iframe selection observer/fallback script must suppress auto-capture on `selectionchange` so programmatic range updates cannot cause an early/duplicate commit. Reflow pointer gestures SHALL NOT be handled by attached iframe listeners or injected fallback pointer handling; those reflow pointer paths are disabled/removed. Keyboard selection and non-gesture `selectionchange` observation stay on the existing controller, and any injected fallback script remains only for non-reflow/legacy contexts that still need it. Existing iframe pointer tests are migrated to exercise the shared controller lifecycle via the external-gesture API, while fallback-specific tests remain only where that fallback path is still used.

- **Why:** Direct Selection/Range operations are deterministic, work regardless of which pointer type triggered the gesture, and avoid untrusted synthetic DOM events. A single commit owner prevents parent-surface/attached/fallback races and duplicate highlights or popups.
- **Alternatives rejected:** dispatching synthetic pointer events into the iframe (untrusted, native selection/default behavior not reliable), retaining iframe pen selection (does not fix the failure mode), or letting the iframe observer auto-capture alongside the parent gesture (duplicate/early commits).

### 5. Activation, scrollbar, and touch parity are explicit surface responsibilities

Because the surface occupies the content plane, it must route non-pen input deliberately:

- **Interactive activation and cursor adapter:** DOM targets are found with `elementFromPoint` inside the section document; existing highlights (whose SVG is `pointer-events: none`) are hit-tested through the runtime bridge overlayer `hitTest` with section-local coordinates; links, buttons, and footnotes activate through runtime/shared hooks rather than untrusted synthetic pointer events. Context-menu and double-click/tap suppression move to the active input surface. Hover cursor updates are owned by the runtime/activation adapter: pointer cursor over links/buttons, text cursor in text-selection contexts, active tool cursor for Pen/Eraser/Highlighter, and cursor auto-hide state mirroring the reader's current `CursorAutohider` behavior; cursor state updates on hover, tool/flow changes, and surface state changes.
- **Scrollbar/pan scrollbars:** the runtime-managed surface is hosted inside the current content layer below the native content scrollbar and pan scrollbars in painting/hit-testing order, so native scrollbar dragging and scrollbar controls continue through the existing shadow-root controls. The bridge reports any actual overlap/exclusion needed when bars show or hide; scrollbar dragging is never reimplemented inside the surface, and edge content interacts only where no scrollbar covers it.
- **Touch/pointer single arbitration and pointer-driven scrolling:** the reflow input surface pointer router SHALL be the sole touch gesture arbiter for reflow content, and the surface SHALL use an effective `touch-action: none` policy for reflow content so browser native scroll/zoom never competes with pointer classification (the outer `ReaderViewport` `touch-action` must not re-enable browser gestures). Reflow-path ReaderViewport touch listeners and paginator iframe touch listeners are removed or gated so they do not run in parallel. The router classifies tap/double-tap, swipe, pinch, double-tap zoom, long-press, selection, scroll panning, and multi-touch cancellation before effects run, then invokes existing reader/runtime APIs. The runtime bridge implements pointer-driven Scroll-mode panning with progression, bounds, section-transition handoff, momentum, progress, and scrollbar synchronization; Paged mode uses the same `none` policy for custom page/zoom gestures, and Pen/Eraser mode disables browser touch gestures. A spike may validate a native-scroll path only if it preserves touch selection/drag and pointer cancellation semantics; otherwise pointer-driven scrolling is the default. Momentum SHALL be cancellable runtime state: a new pointerdown, wheel/keyboard navigation, scrollbar thumb drag, page/section change, flow/zoom change, panel/popover opening, true window/application deactivation, or reader unmount SHALL immediately cancel momentum and its animation frame; scrollbar dragging is mutually exclusive with pointer scroll/momentum; external scroll changes from a scrollbar drag or wheel cancel pending momentum; progress/relocate/scrollbar-sync updates are rAF-coalesced to avoid high-frequency React updates.

  Touch-action and scroll ownership matrix:

  | Reader state | Surface effective touch-action | Touch scroll/pan owner |
  |---|---|---|
  | Paged 100% / Paged zoomed | `none` | Pointer router: swipe page turn, pinch/double-tap zoom, selection/ink |
  | Scroll 100% | `none` | Pointer router via runtime bridge: single-finger pan with momentum, bounds, section handoff, scrollbar sync; scrollbar drag itself stays native |
  | Scroll zoomed >100% | `none` | Pointer router via runtime bridge: pan with momentum/bounds; scrollbar drag stays native |
  | Pen / Eraser active | `none` | Pointer router: ink/eraser; browser touch scroll/zoom suppressed |
  | Highlighter / ordinary selection | `none` | Pointer router classifies scroll-intent pan versus long-press/drag selection; no browser gesture takeover |
- **Touch selection parity:** the selection adapter owns touch selection end-to-end: long-press word selection, draggable selection boundary handles, handle-drag updates that settle without mid-drag commits, compatibility mouse-event suppression, and touch cancellation rules matching the existing `reader-text-selection` spec. Reader-provided handles are a formal implementation path in a runtime-managed handle layer inside Foliate's main-document shadow content layer above the input surface and below parent selection popovers/dictionary/annotation panels; the pointer router hit-tests handles before content gestures and owns handle pointer capture/drag routing; handle positions recompute from range rects through runtime mapping on zoom, scroll, page/column turn, and section replacement; handle drags do not start new ink or selection gestures; handle visuals use reader design tokens and must pass `pnpm check:design`. Native handle viability is verified before selection migration.
- **Wheel:** forward through the runtime bridge to stage-pan/content-scroll behavior according to flow/zoom.
- **Keyboard/focus handoff:** pointerdown on text or an interactive target focuses the corresponding section content/target through the runtime handoff hook without stealing focus from visible reader panels/popovers or cancelling the active gesture. The input surface stays out of tab order and the accessibility tree. Keyboard selection, scrolling, and reader shortcuts continue through existing section/engine keydown paths; focus-transfer blur does not cancel, while true window/application deactivation still cancels.
- **Multi-pointer rules:** ink and selection use one active drawing/selection pointer; additional pointers do not draw or select, and non-touch pen/mouse secondary buttons do not start input. The pointer router nevertheless tracks every active touch pointer so a second touch cancels an unfinished single-pointer gesture without committing and transitions into pinch/scroll/multi-touch classification; capture cleanup applies to all tracked pointers.
- **Duplicate listeners:** remove or gate pointer and touch listeners on reflow iframe/reader paths while the reflow input surface is active so gestures cannot be handled twice; keep only keyboard/selection synchronization listeners.

### 6. UI layering and input surface state

The runtime content-input bridge mounts the reflow input surface inside the current `#view` content layer, above the iframe/overlayer and below the native content scrollbar, pan scrollbars, and parent reader chrome/navigation/loading/error layers and popovers/panels. It remains non-interactive during loading/error and yields to higher-layer overlays. Scrollbar/pan-scrollbar regions stay usable as described above. When reader-provided selection handles are present, their runtime-managed handle layer inside the main-document shadow content layer sits above the reflow input surface and below parent selection popovers/dictionary/annotation panels so the pointer router can hit-test handles before content gestures; shadow-layer vs React-popover boundary layering is covered by component/e2e tests. `touch-action` (effective `none` for reflow touch ownership), hover cursor/tool cursor, and cursor auto-hide state are owned by the runtime-managed surface/bridge. The surface has no tab stop, no accessible label/role, and does not alter iframe document selection styles as its primary mechanism.

- **Why:** PDF.js-style layer ordering keeps text/annotations visible and controls clickable while preventing background gestures behind UI. Explicit stack tokens and runtime ordering/exclusion avoid accidental interception of annotation panels, selection bubbles, dictionaries, footnotes, and scrollbars.

### 7. Runtime patch and module ownership

`src/features/reader/foliate-js-runtime/` remains the editable runtime; runtime API and paginator/view changes are applied through `scripts/sync-foliate-js.sh --refresh-patches` and verified with `pnpm foliate:check`. The vendored `foliate-js` submodule is not edited directly. New reflow input surface/router/adapter modules live under the reader engine/components structure following existing conventions; no core barrel imports or new aliases.

### 8. Verification and rollout

- Early spike verifies the shadow-tree-hosted input surface on Windows WebView2 with Wacom/Windows Ink: pen events/capture stay out of the iframe, scrollbar/cursor/auto-hide/selection/touch foundations remain usable, and optional native-scroll coexistence is evaluated; fallback decision is recorded if the spike fails.
- Unit tests cover runtime geometry/local mapping in closed-shadow-root cases, coordinate mapping (paged/scroll single active view, zoom/pan, section replacement, blank areas), pointer routing/cancellation and multi-pointer tracking, touch-action rules (`none` across Paged/Scroll/Zoom/tool states), pointer-driven Scroll panning/momentum/bounds/section handoff/scrollbar sync, momentum cancellation/mutual exclusion with new input/wheel/scrollbar/navigation/layout/panels/blur, rAF cleanup, coalesced relocate/progress updates, hover cursor/auto-hide updates, selection caret/range direction and single-commit suppression, ink external input/preview/erase, activation hits (links/footnotes/highlights/context menu), scrollbar layering/drag, touch selection handles, and UI layering state.
- Component/integration tests verify no reflow iframe pointer listeners/capture are attached while the reflow input surface owns input, the runtime bridge mounts/rebinds/disposes the surface correctly, duplicate reflow touch listeners are gated, handle-layer vs React-popover layering works, `pnpm check:design` accepts handle visuals, and existing iframe pointer tests are migrated to the shared external-gesture lifecycle.
- E2E covers mouse/touch selection, Highlighter direct creation, ink drawing/scaling, annotation popovers, navigation, scrollbars, pointer-driven Scroll-mode touch scrolling/momentum/cancel behavior, touch gestures, cursor hover/auto-hide, and keyboard selection.
- Manual verification covers Windows WebView2 + Wacom with Windows Ink at default settings (long sessions, Pen/Eraser/Highlighter/ordinary selection, tool switching, zoom/flow changes, focus loss, restart-free recovery) and touch/mobile/browser reflow selection, handles, scrollbars, pointer-driven scrolling, momentum cancellation, cursor state, pinch, and scrolling.
- No persisted format migration is needed; implementation phases can land incrementally with existing tests protecting behavior. Rollback is code-only (remove/revert the reflow input surface path) with no data migration or sync compatibility concern.

## Risks / Trade-offs

- **Shadow-tree surface spike failure** → Verify early that a main-document shadow-tree surface isolates Wacom/WebView2 pen input while preserving scrollbars/cursor/selection/touch foundations; if it fails, pause and update artifacts with the concrete light-DOM fallback design before starting migration.
- **Touch selection and native handle regression** → Verify native handle operability before selection migration; implement the runtime-managed shadow-layer reader-provided handles and settle logic when native handles are not usable over the input surface, with design-token/check:design and shadow-vs-React-popover layering tests; cover long-press, handle drag, compatibility mouse suppression, swipe, pinch, and scroll with unit/e2e/manual tests. Highest-risk area, verified early.
- **Duplicate touch arbitration / multi-pointer confusion** → Make the reflow input surface pointer router the sole reflow touch gesture arbiter while tracking all active touch pointers; remove or gate parallel ReaderViewport/paginator touch listeners for reflow; test swipe/pinch/double-tap versus long-press/selection/ink conflicts and second-finger cancellation.
- **Cursor regression from overlay** → Runtime/activation adapter updates hover cursor and auto-hide state on the active surface; test link/button pointer cursor, text cursor, tool cursor, autohide, and cursor restoration on tool/flow changes.
- **Closed-shadow-root geometry / activation gaps** → Make the runtime content-input bridge geometry, overlayer hit-test, activation, scrollbar ordering, cursor state, and gesture hooks explicit first and test them with closed shadow roots, missing `frameElement`, and section replacement; never rely on parent DOM traversal or synthetic iframe events.
- **Selection behavior drift (word/line selection, backward ranges, popover anchors)** → Use `setBaseAndExtent`/Range with existing lifecycle thresholds and payload builders; add boundary tests for forward/backward drag, gaps, double/triple-click, and cross-page same-section selection.
- **Duplicate selection commits** → Single parent-document commit owner; suppress iframe auto-capture during external gestures; migrate existing iframe pointer tests to the shared controller API; test concurrent selectionchange during drag/release.
- **Auto-pan/page-turn lost when iframe listeners are bypassed** → Expose/normalize paginator auto-pan and page-turn operations through runtime hooks; test same-section page/column turns during drag.
- **Scrollbar/pan-scrollbar and scroll momentum regression** → Host the surface below native/pan scrollbars inside the content layer and preserve native scrollbar dragging; default touch scrolling uses runtime pointer panning/momentum with bounds/section handoff/scrollbar sync and `touch-action: none`; momentum is cancelled on new input, wheel, scrollbar drag, navigation/layout/panel/blur/unmount and rAF-coalesced for progress; update overlap exclusions when bars show/hide; test scroll-mode scrollbar drag, paged zoom pan bars, wheel, external scroll mutual exclusion, and pointer-driven touch scrolling.
- **Interactive affordances lost under overlay** → Route links, buttons, footnotes, and existing highlights through runtime activation/hit-test hooks and move context-menu suppression to the active surface; test primary/secondary clicks and highlight popovers.
- **Layering blocks popovers, panels, navigation, or annotation controls** → Fix stacking tokens and UI-state disabling; test toolbar, nav buttons, annotation panel, selection bubble, dictionary, footnote, loading, and error states.
- **Focus/keyboard selection regression** → Explicitly manage focus transfer and keyboard listeners; preserve selectionchange/keyboard paths and run existing focus/deactivation tests.
- **Pen lifecycle still stuck if a future path reintroduces iframe pen capture** → Add architecture/regression tests asserting reflow creates no iframe pen pointer listeners/capture; keep pen listener handling isolated behind the reflow input surface adapter.
- **Performance on high-frequency pen input** → Use coalesced events for ink, avoid React re-renders during moves, update overlays directly; keep selection updates lightweight and rAF-coalesced if needed.
- **Cross-platform differences** → Pointer Events/caret/Selection APIs are web-standard, but touch handle appearance and gesture behavior vary; keep `caretPositionFromPoint`/`Range` fallbacks and verify Windows WebView2 first, plus browser/Android WebView touch/stylus regression checks.

## Migration Plan

1. Spike and add the runtime content-input bridge with a runtime-managed input surface in the current `#view` content layer (geometry, overlayer hit-test, activation, cursor/auto-hide, scrollbar ordering, external gesture/selection/wheel/pointer-scroll sink), verifying WebView2/Wacom pen isolation and scrollbar/cursor/selection/touch foundations; record fallback gate decision if needed and update artifacts with concrete fallback before migration; verify native selection-handle operability early on target WebViews; add target resolver/pointer router and coordinate/lifecycle tests without changing existing tool behavior.
2. Migrate reflow ink input to the reflow input surface; remove reflow iframe pen pointer listeners/capture; verify ink, eraser, preview, anchors, history, and sync.
3. Add the shared selection adapter and single commit ownership; disable/remove reflow iframe pointer selection handling and injected pointer handling; migrate Highlighter and ordinary pen/mouse/touch selection; keep keyboard/selectionchange behavior and payload/CFI tests; migrate iframe pointer tests.
4. Complete activation, cursor/auto-hide, scrollbar ordering, wheel, single touch arbitration with `touch-action: none` and pointer-driven Scroll panning/momentum including cancellation/mutual-exclusion/coalescing rules, multi-pointer tracking, runtime-managed shadow-layer reader-provided handles when needed with design-system checks, link/footnote/highlight, context-menu, and focus/keyboard handoff; verify existing reading gestures and UI layering.
5. Update Foliate runtime patches, docs (`docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`), changelog, and run the full quality gates plus WebView2/Wacom and mobile/browser manual matrices.

No persisted data, sync, or schema migration is included. If a regression is found, the change can be reverted without data repair.

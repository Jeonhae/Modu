# Reflow Pen Input Isolation Design

Date: 2026-12-22

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/fix-reflow-pen-iframe-input/`

Normative product behavior, specs, technical design, and task breakdown live in the OpenSpec change:

- `openspec/changes/fix-reflow-pen-iframe-input/proposal.md`
- `openspec/changes/fix-reflow-pen-iframe-input/specs/reflow-input/spec.md`
- `openspec/changes/fix-reflow-pen-iframe-input/specs/reader-ink/spec.md`
- `openspec/changes/fix-reflow-pen-iframe-input/specs/reader-highlighting/spec.md`
- `openspec/changes/fix-reflow-pen-iframe-input/specs/reader-text-selection/spec.md`
- `openspec/changes/fix-reflow-pen-iframe-input/design.md`
- `openspec/changes/fix-reflow-pen-iframe-input/tasks.md`

This document captures the approved Superpowers brainstorming rationale, implementation approach, and module boundaries. Where this document and the OpenSpec change disagree, fix the disagreement rather than diverging silently.

## Context

On Windows with WebView2/Chromium and a Wacom pen using Windows Ink, reflowable EPUB pen input initially works and then stops inside the Foliate section iframe. Mouse input, main-document toolbar pen clicks, and PDF pen drawing remain responsive, while Pen, Eraser, Highlighter, and ordinary text selection all stop responding to the pen in reflow content until Modu restarts.

The cause is architectural: PDF owns pointer input in the main document via `PDFAnnotationLayer`, while reflow attaches pointer listeners and pointer capture to the Foliate section iframe. Chromium changes stylus pointer IDs across iframe boundaries and iframe pointer capture can fail or be lost; the iframe pen path is therefore not a reliable ownership boundary.

Current code constraints:

- Foliate's paginator/view live in closed shadow roots, and `paginator.getContents()` exposes only `{ index, overlayer, doc }` — not the iframe element or its viewport rect. `window.frameElement` can be unavailable, which is why the selection controller has an injected fallback script.
- Paginator keeps one active section `#view`; section changes replace the view. Scroll flow scrolls this single section iframe and loads the next section at its boundary.
- `Overlayer` is `pointer-events: none`; existing highlight activation uses iframe document pointer/click listeners plus `overlayer.hitTest(e)`. Link/footnote activation uses an iframe document click listener in `view.js`. Context-menu and double-click suppression currently live on the iframe document.
- The content scroller's 5px scrollbar and paged zoom pan scrollbars live inside the paginator's closed shadow root.
- Touch selection currently relies on native iframe selection handles/long-press behavior and on `selectionchange`-only handle drags after `touchend`.
- `ReaderViewport` owns reflow touch listeners for swipe/pinch/double-tap and sets the outer container `touch-action` (`pan-x pan-y pinch-zoom` in Scroll mode, `none` in Paged mode), while the paginator owns a separate iframe touch/wheel gesture controller.
- At 100% Scroll-mode zoom, single-finger touch scrolling is delegated to native `#container` scrolling in the paginator; `CursorAutohider` and hover cursor styles also live on iframe documents.

## Scope

### In scope

- Runtime-managed main-document reflow input surface for reflowable formats, mounted inside the current view content layer rather than inside the section iframe.
- Runtime content-input bridge bound to the active `#view` lifecycle: surface host/lifecycle, content geometry and explicit coordinate spaces, overlayer hit-test, interactive activation, hover cursor/auto-hide, scrollbar ordering, and external gesture/selection/wheel/pointer-scroll hooks.
- Reflow Pen/Eraser input through the existing ink gesture state machine, preserving preview, eraser hit-testing, reflow v2 anchors, history, persistence, and sync.
- Reflow Highlighter and ordinary text selection through a shared selection adapter using `caretRangeFromPoint`/`caretPositionFromPoint` and `Selection.setBaseAndExtent`/`Range`, with a single pointer-selection commit owner and suppressed iframe auto-capture during external gestures.
- Mouse, touch, wheel, keyboard, links, footnotes, existing highlights, context-menu suppression, viewport taps, cursor/auto-hide, scrollbar/pan-scrollbar dragging, auto-pan/page-turn, touch selection/handles, and focus handoff parity.
- Pointer-driven Scroll panning/momentum with cancellation and mutual-exclusion rules, with native scrollbar controls preserved.
- Tests, documentation, runtime patch sync, WebView2/Wacom manual verification, and browser/Android WebView touch/stylus regression checks.

### Out of scope

- No PDF, comic, or fixed-layout input path changes.
- No removal of Foliate section iframes or rewrite of its layout engine.
- No persisted ink/selection format changes, sync protocol changes, or schema migrations.
- No new annotation features, tool behaviors, or highlight semantics beyond the input/ownership changes specified by the OpenSpec change.
- No native WinTab/Web Ink integration and no Wacom driver/Windows Ink setting requirement.

## Decisions

### 1. Runtime-managed main-document input surface

Mount a transparent input surface managed by `foliate-js-runtime` inside the main document's Foliate shadow tree over the current section iframe/overlayer content. The surface is part of the parent/top-level document, not the section iframe browsing context, so pointer events and pointer capture stay out of the iframe.

The runtime content-input bridge owns the surface element's mount/rebind/destroy lifecycle with the current `#view`; `ReaderViewport`/engine supply tool, flow, loading/error, and reader UI state.

An early spike SHALL verify on WebView2/Chromium that the shadow-tree surface isolates Wacom/Windows Ink pen input from the iframe while scrollbar dragging, cursor/auto-hide, selection, and touch foundations remain functional. If the shadow-tree surface cannot reliably isolate pen input, implementation SHALL pause before migration and update the OpenSpec artifacts with a concrete light-DOM fallback design (pointer scroll/momentum, dynamic scrollbar insets, cursor/auto-hide, selection handle layer, touch arbitration, focus handoff). Ad-hoc fallback implementation is not allowed.

Canonical terms:

- **reflow input surface**: the parent-document interaction layer.
- **pointer router**: gesture/pointer lifecycle classification and capture.
- **target resolver**: content geometry and coordinate mapping.
- **ink adapter**, **selection adapter**, **activation adapter**, **gesture adapter**: routed behavior owners.

### 2. Runtime content-input bridge

The bridge is created/rebound with each current section view and invalidated on view replacement/destroy. It provides:

- **Geometry and coordinate spaces:** scaled parent-client content rect, unscaled section-local width/height, scale ratio, and mapping helpers between parent client, section local, and stage visual coordinates. The resolver uses only the active section view and follows bridge rebinding on section replacement.
- **Interaction queries/actions:** overlayer hit-test using section-local coordinates; activation hooks for links, buttons, footnotes, and existing highlights; hover hit-testing for cursor updates/auto-hide.
- **Scrollbar/pan-scrollbar ordering:** the surface remains below the native content scrollbar and pan scrollbars in painting/hit-testing order; the bridge reports any needed overlap exclusion when bars show or hide.
- **External input sink:** normalized calls into existing paginator selection auto-pan/page-turn, paged gesture, wheel, and pointer-driven Scroll-mode scrolling/momentum/progress/scrollbar synchronization, reusing existing paginator bounds/scroll APIs instead of duplicating layout math.

### 3. Pointer routing, touch arbitration, and scroll ownership

- Effective `touch-action: none` is owned by the runtime surface for reflow content, overriding the outer Scroll-mode container for touch gestures so browser native scroll/zoom does not compete with the pointer router.
- The reflow input surface pointer router is the sole touch gesture arbiter for reflow content. Reflow-path `ReaderViewport` touch listeners and paginator iframe touch listeners are removed or gated so they do not run in parallel.
- The router classifies tap/double-tap, swipe page turn, pinch/double-tap zoom, long-press selection, text selection, scroll panning, and multi-touch cancellation before effects run.
- Ink and selection use one active drawing/selection pointer; additional touch pointers do not draw or select but are tracked for multi-touch classification. A second touch cancels an unfinished single-pointer ink/selection gesture without committing and transitions into pinch/scroll/multi-touch classification.
- Pointer-driven Scroll panning/momentum includes progression, bounds clamping, section-transition handoff, progress, and scrollbar synchronization.
- Momentum is cancellable runtime state: a new pointerdown, wheel/keyboard navigation, scrollbar thumb drag, page/section change, flow/zoom change, panel/popover opening, true window/application deactivation, or unmount immediately cancels momentum and its animation frame. Scrollbar dragging and pointer scroll/momentum are mutually exclusive; external scroll changes cancel pending momentum; progress/relocate/scrollbar updates are rAF-coalesced.
- Paged 100% touch drag follows swipe page-turn behavior; zoomed Paged pans the stage according to existing bounds behavior and does not run Scroll-mode vertical momentum/handoff.
- Scrollbar/pan-scrollbar dragging remains native through existing shadow-root controls; scrollbar drag is never reimplemented inside the surface.

### 4. Reflow ink migration

Refactor `FoliateInkInteractionController` so its gesture state machine accepts normalized external pointer input from the reflow surface for reflow. The reflow path no longer attaches pointer listeners to section documents and no longer calls `setPointerCapture` inside iframes. Existing overlayer rendering, preview key, eraser hit-testing, v2 anchor creation, history, persistence, and sync callbacks remain unchanged; fixed-layout/comic paths stay on their existing input until a later change.

- Pointer router calls `setPointerCapture` on the runtime-managed input surface only.
- Listeners cover `pointercancel`/`lostpointercapture`/blur/visibility/navigation/tool changes; unfinished strokes are discarded on cancellation.
- Ink sampling uses `getCoalescedEvents()`; predicted points (`getPredictedEvents()`) may be used only for transient preview and never persisted.
- Pen cancellation no longer relies on iframe `pointerleave`/`pointerout`; transient leave/out during captured pen input does not end the stroke. A captured pen gesture continues until pointer up/cancel/lost capture or true window deactivation.

### 5. Selection migration and single commit ownership

Highlighter and ordinary selection share a parent-document selection adapter connected to `FoliateSelectionController`:

1. `pointerdown` resolves the current section and anchor caret with `caretRangeFromPoint` (fallback `caretPositionFromPoint`), clamping gaps/blank areas to the nearest selectable text boundary.
2. `pointermove` resolves the focus caret and updates the section document's `Selection` with `setBaseAndExtent` when available (fallback `Range`), preserving backward selection direction and word/paragraph expansion semantics.
3. `pointerup` commits through the existing selection lifecycle (deferred/click-settle timing, drag threshold, dedup, payload, CFI, popover anchor, nav lock).
4. Edge-of-viewport dragging calls existing paginator/renderer auto-pan and page-turn operations through runtime hooks.
5. `selectionchange` and keyboard selection remain supported for synchronization/accessibility.

The parent-document selection adapter is the sole commit owner for reflow pointer-driven selection. While an external pointer gesture is active, the iframe selection observer/fallback script suppresses auto-capture on `selectionchange` so programmatic updates cannot cause early/duplicate commits. Reflow pointer gestures are not handled by attached iframe listeners or injected fallback pointer handling; those paths are disabled/removed for reflow, while keyboard selection, non-gesture `selectionchange`, and non-reflow/legacy fallback contexts remain. Existing iframe pointer tests migrate to the shared external-gesture lifecycle.

### 6. Activation, cursor, scrollbar, touch selection, and focus parity

- **Activation:** DOM targets are resolved with `elementFromPoint` inside the section document; existing highlights (whose SVG is pointer-transparent) are hit-tested through `overlayer.hitTest` with section-local coordinates; links/buttons/footnotes activate through runtime/shared hooks; context-menu and double-click/tap suppression move to the active surface; viewport taps preserve chrome-toggle behavior.
- **Cursor:** the runtime/activation adapter owns hover cursor updates (pointer over links/buttons, text in selection contexts, active tool cursor for Pen/Eraser/Highlighter) and cursor auto-hide state mirroring reader settings, updating on hover/tool/flow/surface state changes.
- **Touch selection/handles:** the selection adapter owns touch selection end-to-end: long-press word selection, draggable selection boundary handles, settle without mid-drag commits, compatibility mouse suppression, and touch cancellation. Native handle viability is checked before selection migration; if native handles are not operable with programmatic selection on target WebViews, reader-provided handles are rendered in a runtime-managed handle layer inside the main-document shadow content layer above the input surface and below parent selection popovers/dictionary/annotation panels. The pointer router hit-tests and captures handle drags before content gestures; handle positions recompute on zoom/scroll/page/column/section changes; handle visuals use reader design tokens and pass `pnpm check:design`.
- **Focus/keyboard:** pointerdown focus is handed off to section targets through runtime hooks without stealing focus from visible reader panels/popovers or cancelling the active gesture. The surface stays out of tab order and accessibility semantics. Keyboard selection/scrolling/shortcuts continue through existing section/engine paths; focus-transfer blur does not cancel, while true window/application deactivation cancels.

### 7. UI layering and lifecycle

The runtime content-input bridge mounts the surface inside the current `#view` content layer, above the iframe/overlayer and below the native content scrollbar, pan scrollbars, and parent reader chrome/navigation/loading/error layers and popovers/panels. It is non-interactive during loading/error and yields to higher-layer overlays. The runtime-managed handle layer, when present, sits above the surface and below parent selection popovers/dictionary/annotation panels; shadow-layer vs React-popover boundary layering is covered by tests. `touch-action`, hover/tool cursor, and cursor auto-hide state are owned by the runtime surface/bridge. The surface has no tab stop, no accessible label/role, and does not alter iframe document selection styles as its primary mechanism.

Lifecycle cleanup covers pointercancel, lost capture, window blur, visibility change, tool change, navigation, section unload/replacement, layout/zoom change, panel/popover opening, and reader unmount. It cancels momentum/rAF and clears ink previews, stale selection state, tracked multi-touch pointers, cursor state, and iframe auto-capture.

### 8. Runtime patches and module ownership

`src/features/reader/foliate-js-runtime/` remains the editable runtime; runtime API and paginator/view changes are applied through `scripts/sync-foliate-js.sh --refresh-patches` and verified with `pnpm foliate:check`. The vendored `foliate-js` submodule is not edited directly. New reflow input surface/router/adapter modules live under the reader engine/components structure following existing conventions; no core barrel imports or new path aliases.

## Error Handling

- Pointer cancellation, lost capture, true focus loss, page/section change, layout/zoom invalidation, tool change, panel/popover opening, and unmount end gestures without committing incomplete ink or stale selection.
- Late events from cancelled pointers are ignored until a new gesture starts.
- Scroll-intent pointer cancellation never commits ink/selection and clears pending pointer/gesture state and capture.
- Stale runtime geometry is invalidated on view replacement/destroy; target resolution never uses a previous section's document.
- Failed highlight creation/merge preserves the live selection and releases the attempt guard per existing selection semantics.
- If the shadow-tree spike fails, implementation pauses and updates the OpenSpec artifacts with a concrete light-DOM fallback before any migration code is written.

## Testing and Verification

- **Spike:** Windows WebView2/Wacom/Windows Ink pen isolation in the shadow-tree surface; scrollbar dragging, cursor/auto-hide, selection, touch foundations; optional native-scroll coexistence evaluation; fallback gate decision recorded if needed.
- **Unit/runtime tests:** geometry/local mapping with closed shadow roots and missing `frameElement`; coordinate mapping across Paged/Scroll, zoom/pan, section replacement, blank areas; pointer routing/cancellation/multi-pointer tracking; `touch-action` matrix; pointer-driven Scroll panning/momentum/bounds/section handoff/scrollbar sync; momentum cancellation/mutual exclusion/rAF cleanup/coalesced progress; cursor/auto-hide; selection caret/range direction and single-commit suppression; ink external input/preview/erase; activation hits/context menu; scrollbar layering; touch selection handles; UI layering.
- **Component/integration tests:** no reflow iframe pointer listeners/capture while surface owns input; runtime bridge mount/rebind/dispose; duplicate touch listener gating; handle-layer vs React-popover layering; `pnpm check:design` on handle visuals; migrated iframe pointer tests using external-gesture lifecycle.
- **E2E:** mouse/touch selection, Highlighter direct creation, ink drawing/scaling, annotation popovers, navigation, scrollbars, pointer-driven Scroll touch scrolling/momentum/cancel, touch gestures, cursor hover/auto-hide, keyboard selection.
- **Manual matrix:** Windows WebView2 + Wacom with Windows Ink at default settings (extended Pen/Eraser, Highlighter, ordinary selection, tool switching, Paged/Scroll, momentum cancellation, scrollbar dragging, zoom/cursor/focus, restart-free recovery) and browser/Android WebView touch/stylus regression checks.
- **Quality gates:** `pnpm typecheck`, `pnpm check:design`, `pnpm test`, `pnpm build`, relevant e2e suites, `pnpm foliate:check`, docs and `CHANGELOG.md` updates per `AGENTS.md`.

No persisted data, sync, or schema migration is included. If a regression is found, the change can be reverted without data repair.

## Open Questions

None. All design decisions and fallback gates are resolved in the OpenSpec change.

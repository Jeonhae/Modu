# Reader

## Why Two Engines

Reflowable formats (EPUB, MOBI, FB2) are fundamentally different from PDF. PDF is a fixed-layout print format — pages are predefined canvases. Reflowable formats are documents where text and images flow into columns of whatever size the viewport provides. Comic archives (CBZ/CBR) are also fixed-layout. One engine cannot do both well.

- **Foliate-js** handles all reflowable formats. It's a mature library that knows how to parse EPUB spines, MOBI headers, and FB2 XML, then render them into an iframe with CSS column layout. Fixed-layout comics (CBZ/CBR) go through `fixed-layout.js`/`comic-book.js`.
- **PDF.js** handles PDF. It renders each page to a canvas, overlays a text layer for selection, and an annotation layer for highlights.

## Entry Points

| Component | File | Loaded |
|-----------|------|--------|
| `ReaderPage` | `src/features/reader/Reader.tsx` (+ `hooks/*`, `lib/reader-page-helpers.ts`) | Lazy (chunk prewarmed in `App.tsx` at idle after hydration; PDF.js/Foliate load on demand) |
| `ReaderViewport` | `src/features/reader/components/ReaderViewport.tsx` | Eager |
| `PDFReader` | `src/features/reader/components/PDFReader.tsx` (+ `engines/pdfjs-engine.tsx`, `engines/pdf/*`) | Lazy (on first PDF) |
| `ReaderNavbar` (immersion row) | `src/features/reader/components/progress/ReaderNavbar.tsx` | Eager (reader chunk) |

> RSS articles are converted to a synthetic EPUB (`convertArticleToEpubBlob`) and rendered through the normal foliate engine (`FoliateEngine` + `foliate-selection.ts` + `foliate-styles.ts`).

The reader mounts a notification renderer while a book is open. On completion
of a series book, the Read Next prompt can therefore be used immediately; the
notification dismisses when its action opens the next unread book.

## Non-PDF Rendering Path

```
Reader.tsx
  └─ useDocumentReader() hook
       └─ FoliateEngine (class)
            └─ foliate-js view.js (iframe-based rendering)
                 ├─ foliate-paginator (CSS grid column layout)
                 │    └─ #container (grid track-sized, NOT content-sized)
                 ├─ overlayer.js (highlight overlays in iframe)
                 └─ epub.js / mobi.js / fb2.js / comic-book.js
```

**Loading flow:**
1. `Reader.tsx` checks `book.syncedWithoutFile` — if true, triggers `downloadBookOnDemand(bookId)`
2. Download: Rust `download_book_file` streams from peer to `book-cache/{id}.book` (1MB chunks, no IPC)
3. Progress: `download-progress` Tauri events update the UI bar (throttled to percentage changes)
4. Once file is ready, `getBookBlob(id, storagePath)` reads the file
5. Passes buffer to FoliateEngine or PDFReader
6. EPUBS: `FoliateEngine.open()` → `makeBook(file, prefetchPromise)` where `prefetchPromise` resolves to metadata-only cache from Rust
7. `makeZipLoader()` creates a ZIP reader with two paths:
   - **Metadata** (container.xml, OPF, nav, NCX, encryption) → served from Rust pre-parser cache
   - **Sections** (chapter HTML, CSS, images, fonts) → loaded lazily via zip.js `getLazyZip()` → `getEntries()` → `entry.getData()`
8. `foliate-js view.js` creates a `FoliateView` web component in an iframe
9. The iframe is mounted inside the `foliate-view` element's shadow DOM
10. `paginator.js` measures `#container` (grid-determined, no layout settle needed) and columnizes

**Zoom and typography:** Reflow font size (`readerSettings.fontSize`) alone drives section
font-size, generated CSS, `measureCap = max(480, fontSize * 40)` and ink base width
(`fontSize / 18`). Layout Zoom (`readerSettings.zoom`, percent) applies one geometric stage
transform to text and overlays; it does not change typography, line breaks, pagination, or v2
anchor geometry. The stage scales `scale(zoom / 100)` with 100% as an identity/no-extra-layer path.
Paged page pan is view-only for reading location/progress/TTS; Zoom-only and page-pan updates do
not invalidate resolved ink or `lastLocation` caches. Fixed-layout PDF/CBZ/CBR keep their own zoom
paths; pre-paginated EPUB keeps its existing limitation; synthetic RSS EPUBs follow the reflow
contract.

**Stage and settings ownership:** The reflow paginator owns a static stage in its shadow DOM
(`#container > #scale-stage > #pan-stage > view element`) created before any iframe is appended.
`FoliateEngine` sets `view-scale` on the renderer from `getViewScale()` (`zoom_level` normalized
to four decimals). The reader UI/effective settings range is 100-200% paged and 50-200% scroll
(`reader-page-helpers.ts`), while the engine's own guard clamps `zoom_level` to 0.2-4.0 (minimum
1.0 in paged mode) before normalization; at 100% `#scale-stage` clears both transform and
`will-change`, and reflow CSS/inline root font-size uses only base `fontSize`.
Generated reflow CSS never emits `--reader-zoom`; only fixed-layout CSS keeps
`calc(fontSize * var(--reader-zoom, 1))` and the fixed-layout `zoom` attribute. `Reader.tsx`
resolves effective settings (article forced scroll, mobile single-column (inherited upstream/out-of-scope), flow-clamped Zoom) and
passes them through `updateReaderSettings(updates, effectiveSettings)` so `applyReaderStyles` /
`handleExternalStyleChange` never apply raw persisted flow/layout before the effective overrides;
the store still persists the raw settings. `handleExternalStyleChange()` compares the base style
key: Zoom-only changes update the renderer `view-scale` and run `applyZoomSync()` without
regenerating CSS, columnizing, invalidating ink, or relocating; font/style/flow/layout changes
apply synchronously and invalidate ink layout once. `ReaderViewport` mirrors the effective
layout/flow props back to the engine after settings updates as an idempotent fallback for
responsive/article state changes.

### Reflow geometric Zoom stage, input and coordinates

The paginator's static layers are `#container > #scale-stage > #pan-stage > view element`.
`#scale-stage` carries `scale(viewScale)` (cleared with `will-change` at 1.0), plus a centering
`translate(...)` and scaled-footprint layout height for scaled-down/fitting scrolled content;
`#pan-stage` carries the paged pan offset in local units
(`translate3d(-panX / viewScale, -panY / viewScale, 0)`) clamped to `viewport * (scale - 1)`, and
`#view.element` keeps its logical page `translate3d` and 0.3s page-turn transition. `#createView()`
and every section replacement remove/append the view element inside `#pan-stage`; a loaded iframe
is never reparented, and a new chapter or section mounts inside the active stage from its first
frame (no 100% flash or offset jump). Scrolled flow keeps real `#container` scrolling with
`scrollbar-gutter: stable` and its 5px scrollbar with a transparent track; the surrounding
`ReaderViewport` shell is a non-scrolling frame with `overflow: hidden` and no scrollbar
utility or gutter. Removing that outer gutter widens scrolled content by about 8px relative to
older builds; logical viewport dimensions subtract the content scroller's per-axis scrollbar
gutters, and the scrolled visible `size` is the raw container side divided by `viewScale`. Comic
Scroll mode keeps `ComicStrip`'s `.strip` scroller unchanged while the outer reader shell remains
non-scrolling. Paged
`#container` remains `overflow: clip`, with explicit pan scrollbars shown only when `scale > 1`
and overflow exists. Logical `size`, `viewSize` (`getBoundingClientRect().size / viewScale`),
`start`/`end`, page count, `atStart`/`atEnd`, scroll next/prev steps, visible ranges, progress
fractions and navigation anchors use base geometry; `relocate` fractions and scroll extents stay
base-calculated. Settings/preset `view-scale` changes preserve the content point at the visual
viewport center (paged pan or scrolled scroll offsets, clamped) unless a gesture focal point is
pending; scrolled cross-axis scroll and zoom-focal scroll corrections do not emit `relocate` or
change progress, while a pending reading-axis scroll relocation flushes before the zoom focal
correction so the user's scroll is not lost. Initial open establishes Scroll flow before
`view-scale`, and scrolled flow resets paged stage pan even before the first view exists (and on
view creation, render, `view-scale`, and section display), so a saved non-100% Scroll open starts
unshifted. A base-layout signature (viewport size, flow/layout attributes, generated styles,
root/body font size, view content extent) resets paged pan to the anchored page origin and clamps
on reflow, while pure same-layout internal re-anchors keep the live pan; focus/selection/navigation
targets still recenter visibly.

For reflowable content the runtime-managed parent-document input surface is the sole
pointer/touch input arbiter (see [Reflow input surface and input ownership](#reflow-input-surface-and-input-ownership)).
`ReaderViewport` gates its reflow touch listeners while that surface is active, and the section
iframe ink and selection controllers gate or detach their pointer/touch handling in external mode;
keyboard selection, non-gesture `selectionchange`, and non-reflow paths remain. In external
reflow mode (`external-reflow-input` on the renderer or `data-modu-reflow-external-input` on
the section root) the patched paginator detaches its host touch listeners and iframe
gesture/wheel/selection listeners, cancels active gestures and ends external selection pointer
state; `view.js` also gates overlay highlight pointer/click activation. The listeners are
restored when the flag is cleared. For paths not owned by the surface, a shared gesture
controller in the paginator handles iframe-local `touchstart`/`touchmove`/`touchend`/
`touchcancel` and wheel input. It routes pan, pinch (focal
midpoint, scale from starting distance, coalesced in `requestAnimationFrame` and committed on the
final touch), double-tap (100% <-> 130% anchored at the tapped point, suppressed while Pen or
Eraser is active), 100% swipe page turns, boundary page turns when zoomed, and selection-edge
auto-pan (mouse/pen auto-pan while pan room remains and page turn only at the boundary; touch
auto-pans only and never auto-turns). `ReaderViewport` forwards `view-zoom-request`/focal points
and owns keyboard panning; `foliate-engine.ts` attaches one `keydown` path inside each section
frame so `Shift+Arrow` pans by `resolveKeyboardPanStep` (`max(24px, 10% of the viewport)`) and
yields to editable fields and native iframe selection extension (the outer and iframe paths share
`shouldPanWithKeyboard`, and the shortcut is listed in the in-app help registry as display-only
because the dedicated input paths own it). Settings-driven zoom-only updates cancel an active
Pen/Eraser gesture without invalidating ink layout, while fixed-layout zoom keeps its CSS/reflow
invalidation. Gesture focal points are target-scale-aware and rejected/clamped requests are
cleared so they cannot leak into a later settings zoom; a clamped request from a gesture that
already signaled still suppresses a second `stage-transform-start` for that gesture. Pen/Eraser
(`foliate-ink-interaction.ts`) uses section-local base pointer coordinates (mapped through the
reflow input geometry from parent client coordinates for external input) and cancels an
unfinished stroke/preview without committing when a second touch arrives so the shared pan/pinch
gesture can proceed; the external pointer router ignores additional non-touch pointers/buttons
while one interaction is active. Reflow surface gestures emit `stage-transform-start`
(bubbling to the engine container) with `detail: { reflowZoom: true }` once per pinch, once per zoomed Paged pan
gesture, once per touch double-tap, once per 200 ms wheel burst (the burst flag resets after
200 ms or interaction cancellation), and once per external selection edge auto-pan sequence;
outer non-reflow transforms keep their existing single event per gesture without the detail.
`ReaderViewport` treats `reflowZoom` events as not cancelling reflow interactions, closes the
footnote popover and re-dispatches `modu-reader-stage-transform` with the detail, which closes
selection/dictionary/note transient overlays while open TOC/search/settings/annotation-settings
panels stay open (non-reflow transforms still cancel panel interactions). Destroying the
paginator disconnects its resize observer, cancels debounced scroll work, and removes
container/scrollbar/document listeners and the book CSS transform listener.

Navigation targets (TOC, bookmarks, annotations, search results, progress restore, internal links
and footnote returns) resolve in base content geometry and convert through the active scale once
(`#scrollToRect` centers/clamps paged pan at non-100% scale). Selection, dictionary/action
popovers, annotation activation and footnote placement convert iframe-local rects once with the
visual frame origin and `viewScale` (`createReaderTextSelection` in
`src/features/reader/lib/selection-payload.ts`, the `foliate-engine.ts` activation fallback,
`view.js` footnote messages, and the ink overlay offset in `foliate-ink-core.ts`);
`reader-view-geometry.ts` supplies base/visual point and rect helpers. Empty, zero-size,
failed-section and error states keep stage footprint, focal math, pan/scroll offsets and transforms
finite through `finitePositive`/`normalizeViewScale` guards and recover when a valid section
loads. Synthetic RSS EPUBs use the same reflow engine, forced Scroll flow and 50-200% Zoom range.

Selection completion and existing-highlight activation are distinct intents: `onTextSelected` receives an explicit `ReaderTextSelection` payload built with `createReaderTextSelection` (`src/features/reader/lib/selection-payload.ts`), while `show-annotation` invokes `onHighlightActivated`. The payload snapshots text, CFI, range/event anchor, iframe origin and `viewScale`; `useReaderAnnotationsAndDictionary` uses it for Highlighter creation/merge, Copy/Define, dictionary positioning and existing-highlight editing instead of reading asynchronous selected-state fields. `HighlightPopover` owns existing-highlight actions and the dictionary view; `SelectionBubble` owns ordinary-selection Copy/Define for both PDF and reflowable text. `useDocumentReader` wraps the engine callbacks through its latest-options ref so changing Highlighter/color settings cannot leave a stale callback captured on the engine.

Reflowable selection uses a one-shot commit lifecycle (details in `docs/annotations.md`): mouse/pen drags commit on primary release (non-drag click-release selections wait a 400 ms click-settle so double/triple-click commits once on the final release), touch after its settle window (including native handle drags after `touchend`), and keyboard after selection-extension modifiers release and selection settles; no annotation is written and no `SelectionBubble` is shown mid-drag. Selection identity is explicit `{section, cfi, text}`; gesture start advances the interaction token and Highlighter clears the selection only when the token is current and the live selection still matches that identity. Compatibility mouse events after touch are ignored only by the selection release/fallback commit path, and events trailing a mouse/pen `pointercancel` are ignored until a new gesture starts (touch `pointercancel`/`touchcancel` can settle a long-press selection); same-section page/column auto-turn/auto-pan keeps an active drag while section unload/replacement/layout invalidation/navigation cancels it without cross-section commits; failed highlights retain the selection, release only their own in-flight guard, and retry on the next observable gesture or handle-drag movement. Residual risk: `mergeSelectionIntoHighlights` is non-transactional (removes/updates before `addAnnotation`), so a late failure can leave partial merge mutations even though selection and retry state are preserved; transactional merge rollback is out of scope. In addition, focus moving from parent reader UI into the section iframe/shadow-root tree is not treated as owner-window deactivation: on a visible page, iframe document focus preserves active mouse/pen/touch selection gestures even if the parent document transiently reports `hasFocus() === false`; when the parent document does not report `hasFocus() === false`, composed shadow-host focus also counts as still inside the reader. Hidden visibility or genuine deactivation with neither parent document nor iframe focused still cancels even with a stale active element, and the fallback injected selection script mirrors this ordered rule and parent window/document blur coverage while keyboard focus-loss semantics remain unchanged.

### Reflow input surface and input ownership

Reflowable formats (EPUB, MOBI, AZW, AZW3, FB2 and synthetic RSS EPUBs, but not fixed-layout
EPUB, PDF or CBZ/CBR comics) route content input through a runtime-managed transparent
`ReflowInputSurface` (`src/features/reader/engines/reflow-input-surface.ts`) in the parent
document, not the section iframe. The owned `paginator.js` runtime exposes the current
`#view` content layer through `Paginator.getContentLayer()` (`mount: view.element`, `frame`,
`doc`, `index`, `overlayer`), `Paginator.getScrollHost()` (`#container`), and the `View.frame`
getter. `FoliateEngine.syncReflowInputSurface()` reconciles that layer through
`ReflowInputBridge` (`reflow-input-bridge.ts`, which owns the layer snapshot, geometry, target
resolution, activation and scroll-host/renderer delegation) and mounts the surface and handle
layer inside `view.element` in the paginator's closed shadow tree, above the iframe and overlay
and below scrollbars and parent reader popovers; the engine wiring also owns the effective
`touch-action: none`, enabled/tool state, hover/tool cursor and auto-hide behavior. The surface is a plain
`div[data-modu-reflow-input-surface="true"]` with `aria-hidden="true"`, `tabIndex = -1`,
`position: absolute; inset: 0`, `z-index: 1`, a transparent background, `pointer-events: auto`,
`touch-action: none` and `user-select: none`; it has no role, label or tab stop. It is disabled
while the reader is loading or in error, and is unmounted for fixed-layout/comic formats and when
no layer exists. `ReaderViewport` maps the active annotation tool to
`engine.setReflowActiveTool("none" | "pen" | "eraser" | "highlighter")` and toggles
`engine.setReflowInputEnabled(!loading && !error)`. `FoliateEngine` syncs the renderer's
`external-reflow-input` attribute on init and every surface sync (removing it when reflow input
is unsupported) so the patched runtime drops iframe-side listeners; the selection controller
mirrors the flag on the section root as `data-modu-reflow-external-input` alongside its expando
flag for cross-realm iframe documents and clears any stale inline `touch-action: manipulation`
when external mode enables.

**Geometry, targets and activation.** `ReflowInputBridge` recomputes geometry on every `sync()`
from the frame's visual `getBoundingClientRect()`, the frame's unscaled `clientWidth`/
`clientHeight` (falling back to the mount), and `createReflowContentGeometry`
(`src/features/reader/lib/reflow-input-geometry.ts`); the measured width/section-width ratio is
the scale, with the engine `viewScale` as a positive finite fallback. Parent client points map
back to section-local base CSS pixels through `mapClientPointToSection`; points outside the
geometry are rejected on `pointerdown` and allowed outside while dragging so captured moves and
releases keep their identity. `resolvePointTarget` checks `overlayer.hitTest` first (ignoring
`foliate-search:` results) and otherwise uses `elementFromPoint` to classify
`interactive` (`a[href]`, button, form controls, `summary`, `label`, `[role=button]`,
`contenteditable`), `text` (paragraph/block text elements) or `blank`. Interactive targets
activate via `element.click()` or a bubbling cancelable `MouseEvent("click")`; highlight hits
call the existing annotation activation path. `resolvePointTarget`, cursor and activation are
guarded against throwing or missing DOM APIs.

**Pointer router and touch arbitration.** `ReflowPointerRouter` (`reflow-pointer-router.ts`)
attaches `pointerdown`/`pointermove`/`pointerup`/`pointercancel`/`lostpointercapture` to the
surface and owns pointer capture there; no pointer capture is placed in the section iframe.
Non-touch input accepts one idle pointer with `button === 0`: an idle `pen` pointerdown is
accepted even when the browser reports `isPrimary: false` (for example after WebView2 focus loss
with a pen hovering), while a non-primary `mouse` or unknown/non-pen non-touch pointerdown is still
rejected. The router normalizes every accepted non-touch gesture to `isPrimary: true` on down,
move, up and cancel, including stored-pointer `cancelActive`, touch-arbitration cancel and
unexpected `lostpointercapture` paths; normalization follows tracked non-touch versus touch
membership rather than a later event's `pointerType`, and touch `isPrimary` is left as reported.
The normalized copy changes only `isPrimary`; the existing event-derived `pointerType` fallback
is unchanged. Additional non-touch pointers or secondary buttons are ignored while an interaction
is active. Touch tracks every pointer,
and a second touch cancels the active single-pointer gesture without committing (ink preview and
selection are cleared) then transitions to multi-touch pinch/pan, staying in multi-touch until
all touches end. Coalesced events are read only for accepted `pointermove` events and mapped
through the same geometry before ink sampling. Normal pointer-up removes the pointer from the
tracked map before releasing capture, so a synchronous or late `lostpointercapture` is ignored
and does not cancel a pending selection commit or momentum; `expectedCaptureLoss` suppresses
the lost-capture event only where capture is intentionally released while the pointer stays
tracked (touch arbitration). Unexpected capture loss for a tracked pointer or `pointercancel`
cancels the active interaction. `reset()` cancels/clears tracked pointers on external
cancellation without emitting lost-capture callbacks, and `detach()` removes all surface
listeners.

**Effective `touch-action: none` and input layering.** The surface sets `touch-action: none` in
every reflow flow and tool state (Paged, Scroll, zoomed, hover, selection, Pen, Eraser,
Highlighter) and stops `touchstart`/`touchmove`/`touchend`/`touchcancel` propagation from the
surface, so browser native scroll/zoom and legacy iframe/host touch handling do not compete with
the router. `ReaderViewport`'s touch start/move/end/cancel handlers return early while
`engine.isReflowInputSurfaceActive()` is true; selection's iframe `touch-action: manipulation`
and pointer/touch gesture handlers are skipped or marked inert in external reflow mode, while
keyboard selection and non-gesture `selectionchange` remain. Cross-realm iframe documents are
handled with both expando flags and root DOM attributes (`data-modu-reflow-external-input` for
external input gating and `data-modu-external-selection-active` for external selection
suppression), checked by the attached handlers and the injected fallback script; enabling
external mode also removes stale inline `touch-action: manipulation` from the section html/body.
The patched paginator observes the renderer flag/root attribute and detaches host touch and
iframe gesture/wheel/selection listeners, and `view.js` gates overlay highlight activation via
the same flags. `contextmenu` and `dblclick` are prevented on the surface. Wheel events on the
surface always cancel momentum first; when `ctrlKey`/`metaKey` is set the event is then left for
browser zoom without renderer handling, otherwise delta modes are converted to pixels and the
handler calls the renderer's `scrollStageBy(dx, dy, false)` in Scroll flow or when Paged is
zoomed, falling back to `renderer.scrollBy` in Scroll; handled wheel events prevent default and
stop propagation. A wheel burst notifies `stage-transform-start` once per 200 ms window via the
engine container.
The surface sits at `z-index: 1` inside the view content layer and the selection handle layer
at `z-index: 2`. The Scroll flow content scrollbar (`#container`, native 5px scrollbar) and the
zoom-mode Paged pan scrollbars (`#pan-scrollbar-x`/`#pan-scrollbar-y`, custom runtime bars with
`z-index: 4` in `#container` bound by `paginator.js` `#bindPanScrollbar`) sit above the
surface; parent React popovers/panels/anchor layers render above the whole closed shadow tree.
Scrollbar drag is never reimplemented in the surface; dragging the Scroll content scrollbar
produces an external scroll that cancels pointer momentum, while paged pan-scrollbar thumbs
drive the runtime's pan state directly.

**Pointer-driven Scroll, Paged, pinch and double-tap.** Touch drags in Scroll flow become a
pointer scroll after 8 px of movement: `ReflowScrollController` (`reflow-scroll-controller.ts`)
inverts the drag deltas (natural panning: dragging up moves content up/scrollTop increases),
writes `scrollLeft`/`scrollTop` on the renderer's scroll host, and queues at most one progress
update per animation frame via `renderer.applyExternalScrollProgress({top, left, deltaY})`
(falling back to a `reflow-scroll-progress` event, which the paginator also listens to); the
paginator applies progress once per reading-offset change (>0.5 px) and updates relocate and
progress state, while same-section scroll relocations preserve an active drag or momentum.
Momentum starts on release when the timestamp-normalized velocity exceeds `0.5` px/frame,
integrates per frame with `0.94^(dt / 16)` decay (frame gaps capped at 50 ms), stops below
`0.5` or when the host clamps the applied delta to zero, and abandons its frame if
`requestAnimationFrame` is unavailable or throws. When a drag or momentum is blocked by the
scroll-host boundary (residual >0.5 px), the controller reports `onBoundary` and the engine
hands off once: it reads the renderer's reading-axis `scrollProp`, ignores cross-axis clamp
jitter, respects the selection navigation lock and `atStart`/`atEnd`, cancels the scroll
controller with `navigation` and calls `next()`/`prev()` for section handoff; reversing back
into content at first/last overscroll stays in the current section. A self-scroll guard records
the programmatic `{top, left}` write and ignores the matching scroll event; any unmatched host
scroll is an external scroll and cancels the active pan/momentum. Runtime cancellation reasons
include `new-input`, `wheel`, `keyboard` (window or focused iframe navigation keys),
`external-scroll` (unmatched host scroll, including native Scroll scrollbar drags),
`navigation`, `layout`, `panel`, `deactivation` and `unmount` (`ReflowScrollCancelReason`
also declares `scrollbar` for callers). `useReflowPanelCancellation`
(`src/features/reader/hooks/useReflowPanelCancellation.ts`) calls
`engine.cancelReflowInteractions("panel")` when a reader panel, annotation panel, color
picker, note editor or selection bubble transitions from closed to open (re-renders while
already open do not repeat it); `ReaderViewport` also cancels on footnote popover opening and
on non-reflow global stage transforms. `"panel"` stops momentum and in-flight gestures but
preserves a committed selection's handles; other cancellations hide handles.

In Paged mode at 100%, non-tap touch releases are evaluated through
`renderer.handleExternalSwipe({dx, dy, elapsed, width, velocityX, velocityY})`; the engine
smooths recent touch velocity (alpha 0.7 over pointer timestamps) so a slow hold followed by a
flick and a fast reversal use recent velocity rather than average displacement. The paginator
uses the vertical delta for vertical writing (`writing-mode: vertical-*`), applies RTL sign
logic for horizontal writing, and turns/snaps pages when displacement exceeds 20% of the page
or logical velocity exceeds `0.15 px/ms`; below threshold it snaps back to the current page.
Page snapping keeps the runtime's adjacent-section handoff at section edges; at Paged scale > 1
external swipe is ignored. At Paged scale > 1, a single-pointer touch drag over 8 px pans the
stage through `renderer.scrollStageBy` in the drag direction without Scroll-mode momentum and
emits one `stage-transform-start` (`reflowZoom: true`) for the gesture; wheel and drag panning
stay clamped by the runtime's pan bounds. Pinch uses two tracked touches: in Scroll flow it
pans by midpoint deltas and sets focal zoom; in Paged it computes a target scale from starting
distance and focal point, committing the scale on gesture end and reporting
`onZoomGestureChange(zoomPercent, focal)`. A pinch notifies `stage-transform-start` once at
pinch start, including when a third touch joins without resetting the pinch baseline. Touch
double-tap (within 280 ms and 28 px) toggles 100% and the previous zoom (default 130%) around
the container-relative tap point when no tool is active and the target is not interactive/
highlight; it notifies `stage-transform-start` once and suppresses the duplicate viewport tap.
Pen/Eraser drawing suppresses double-tap zoom; Highlighter uses the selection path.

**Selection, handles and activation.** Highlighter and ordinary selection use the external
selection API in `FoliateSelectionController` (`foliate-selection.ts`) and the caret/range
adapter in `reflow-selection-adapter.ts`; the parent surface is the single commit owner.
`resolveCaretFromPoint` prefers `caretRangeFromPoint`, then `caretPositionFromPoint`, then a
bounded nearest-text candidate scan (at most 8 blocks, 64 candidate text nodes, 24 text nodes
per block, skipping hidden/`aria-hidden`/non-content elements) with character/prefix line
search and clamping to the nearest text boundary; `setSelectionFromCaret` uses
`Selection.setBaseAndExtent` (preserving backward direction) or a normalized `Range`.
`expandSelectionAtCaret` expands double-click to a word (Intl.Segmenter word-like segments when
available, Unicode letter/number fallback; carets on whitespace or punctuation choose the
adjacent word-like segment, preferring the previous word then the next, with a whitespace-run
fallback only when no word characters exist) and triple-click to the nearest block paragraph
across text nodes; multi-click counting uses 400 ms/10 px thresholds. Touch selection starts
after a 200 ms long-press timer when movement stays within 10 px and immediately selects the word
at the clamped caret; releasing without dragging commits that word, dragging afterwards moves the
selection caret, while movement over 8 px before the timer starts Scroll scrolling or zoomed Paged
stage pan and cancels the pending long-press selection. A pointerdown/tap on an existing
highlight defers activation: a mouse/pen drag beyond 10 px or a touch long-press inside a
highlight starts text selection instead and suppresses the popover, while a clean click/tap
release activates the highlight. Pointer cancel or unexpected lost capture cancels the external
gesture without committing and collapses/suppresses the stale selection until the next gesture.
During an active external selection gesture the engine calls
`renderer.updateExternalSelectionPointer(clientX, clientY, pointerType)` on down/long-press/
move and `renderer.endExternalSelectionPointer()` on release/cancel; the paginator auto-pans the
zoomed Paged stage near viewport edges via animation-frame `scrollStageBy` (notifying
`stage-transform-start` once per sequence with `reflowZoom` detail), and for mouse/pen only
(never touch) can auto-turn pages after a 600 ms debounce when the selection extends past the
visible range or at the pan boundary. Scroll-flow external selections do not auto-pan or
auto-turn. Same-section page/snap/scroll relocations preserve an active external selection and
refresh handles; section replacement cancels it. The runtime handle layer
(`reflow-selection-handles.ts`) renders 16x16 square `var(--color-accent)` buttons (start/end,
`aria-hidden`, no tab stop, `touch-action: none`, pointer capture) above the surface and below
parent popovers, positioned from the first range rect's bottom-left and the last rect's
bottom-right in mount-local scaled coordinates, clamped inward to the mount bounds with the
16 px handle inset. Handles appear only for touch-origin selections and handle drags
(`reflowSelectionTouchSelection`; mouse/pen selections stay handle-free), while a visible handle
can be dragged by mouse or pen, including an idle non-primary pen after focus loss; mouse, touch
and unknown non-primary handle input and pointerId matching remain unchanged. Handles refresh on
`selectionchange`, scroll, page relocations and pointer changes; non-editable keyboard input in
the window or focused iframe clears the touch-origin handle state and hides them. Handle drag
preserves the live selection, anchors the fixed opposite endpoint, uses
`selectionchange`/pointer updates without mid-drag commit, commits once on release
(touch-pointer handle drags use touch settle, mouse/pen handle drags use the existing non-touch
drag capture delay, and mouse/pen non-drag releases use the existing click settle), and cancels
without committing on `pointercancel` or lost capture; hiding/unmounting clears the active drag.

**Focus, cursor and auto-hide.** On a reflow pointerdown over text or an interactive target,
`handoffReflowFocus` focuses the interactive element with `preventScroll` or the section iframe
window (`reflowFocusHandoffInProgress`), so focus moving from parent toolbar/panel controls
into content does not cancel the gesture; a parent window `blur` is ignored while that handoff
runs or while the section document reports `hasFocus()`, while true window blur/deactivation,
`pagehide`, hidden visibility or a second touch cancels interactions (an additional non-touch
pointer or non-primary button is ignored while one interaction is active). A short tap on a
non-interactive, non-highlight target calls `onViewportTap` unless a multi-click selection
occurred or an annotation activated within the last 420 ms. Hover hit-testing is
animation-frame coalesced, ignores touch hover and active input, and sets the surface cursor
to `pointer` over links/highlights, `text` over text, or `default` over blank space when no
tool is active. While a tool is active the surface uses the shared Precision Ink inline-SVG icon cursor
from `reader/lib/annotation-tool-cursors.ts` — unfilled panel-aligned outline glyphs in ink
`#141416`/paper `#f7f7f2`/lime `#c6f135`, with every 5px paper halo path drawn before every
2.25px ink path and a ~6px three-ring lime action dot in paper → ink → lime order at
`(6, 26)` — with native fallbacks `crosshair`/`crosshair`/`text`, then returns to hover
cursors when the tool exits. Cursor auto-hide is supported through
`engine.setReflowCursorAutoHide(boolean)` (which sets/removes the Foliate view's
`autohide-cursor` attribute and overrides the attribute as the default source) and hides the
cursor after 1000 ms of inactivity when enabled, restoring it on movement/tool/state changes.
**Current limitation:** `ReaderSettings` has no cursor-autohide field and the reader UI does
not wire this API yet, so auto-hide is off unless a caller sets the view attribute or calls
`setReflowCursorAutoHide`; hover/tool cursor updates work without it.

**Lifecycle cleanup.** `syncReflowInputSurface` runs after open/load, relocate, navigation,
flow/zoom/style changes, layout invalidation, window resize/orientationchange, and the
container `ResizeObserver`; a changed view layer or layer version cancels active gestures and
rebinds the surface, handles and scroll host, while mode/fixed-layout/comic transitions
unmount them. True deactivation cancels with reason `deactivation`; panel/popover registration
is handled by `useReflowPanelCancellation`; `destroy()` removes window `keydown`/`blur`/
`pagehide`, document `visibilitychange`, surface wheel/hover/touch/contextmenu/dblclick
listeners, detaches the pointer router and clears the scroll host, unbinds the layer
`selectionchange`, destroys the surface/handle layer/bridge, clears cursor/selection timers,
resets scroll momentum and disposes the external selection/ink state. Clearing external mode
removes the renderer `external-reflow-input` attribute and the section root data flags; the
patched paginator restores or detaches its host touch/iframe listeners, cancels active
gestures and calls `endExternalSelectionPointer()` (which also cancels page-turn debounce and
auto-pan frames), and selection destroy clears both expando flags and root DOM attributes.
Cancel and stale late events never commit partial ink or stale selection and stale section
geometry is never reused.

## Modu Lens (Footnote & Citation Peek Portals)

When reading reflowable EPUBs or academic documents, tapping a footnote reference (e.g. `[1]`, `[Note 4]`, `<aside epub:type="footnote">`, `role="doc-noteref"`) activates **Modu Lens** (`FootnotePopover.tsx`):
* **In-Place Popover**: Instead of jumping to the back of the book, a floating lens balloon anchors directly above or below the tapped reference.
* **Rich HTML & Media Rendering**: Displays formatted citation text, author commentary, and embedded diagram images.
* **Quick Actions**: Copy text, jump directly to the notes section (`[Jump ↗]`), or dismiss effortlessly by scrolling or tapping away.

## PDF Rendering & Memory Architecture

```
Reader.tsx
  └─ PDFReader (lazy)
       └─ PDFJsEngine (forwardRef + memo)
            └─ pdfjs-dist
                 ├─ Canvas rendering (on-demand viewport window)
                 ├─ Text layer (selectable text & search)
                 └─ Annotation layer (highlights, drawings)
```

PDF.js is loaded on demand when the first PDF opens (only the reader chunk is prewarmed at idle; `prewarmPdfJsRuntime()` is still available and reuses a shared `PDFWorker` singleton). To optimize rendering smoothness and prevent memory bloat on large documents:

1. **Thread Worker Lifecycle**: `PDFWorker` is maintained as a persistent singleton (`getSharedPdfJsWorker`), eliminating the ~200 ms script re-parse cost across document opens and cover extractions.
2. **Text Layer Zoom Stability**: Text layers follow `--total-scale-factor` via CSS, preserving selectable text and DOM nodes across zoom operations without teardown or selection loss; only the visible canvas redraws sharp after zooming settles.
3. **Pure Arithmetic Page Layout**: Continuous page layout is computed analytically without querying DOM node offsets (`offsetTop`/`offsetHeight`), eliminating forced synchronous layout thrashing on documents with hundreds of pages.
4. **On-Demand Page Streaming**: `disableAutoFetch: true` and `disableStream: true` ensure the worker only fetches byte ranges for visible pages.
5. **GPU Canvas Backing Store Reclamation**: When a page leaves the viewport window, `freeCanvas` zeroes canvas dimensions (`width = 0; height = 0`), immediately freeing GPU framebuffer memory in Skia/Direct2D/Metal.
6. **Bounded Offscreen Page Cache**: rendered pages kept for instant scroll-back are capped at 4 pages / 12M canvas pixels (~48 MB) on desktop and 3 pages / 8M pixels (~32 MB) on Android (inherited upstream/out-of-scope); the cache is cleared on unmount.
7. **Operator List Garbage Collection**: `page.cleanup()` is invoked on non-visible page proxies to release deserialized vector operators and image bitmaps.
8. **Presentation Modes**:
   - **Continuous (`scroll`)**: Virtualized DOM window with automatic layout measurement and smooth anchor restoration.
   - **Single Page (`paged`)**: Auto-fits page to screen (`page-fit`), centers using `m-auto` layout to prevent flex data-loss clipping, and keeps a ±2-page window pre-loaded for 0ms instant page turns.
9. **Settings Persistence**: Zoom level, zoom mode, and presentation mode are saved per-book in `PdfViewState` within SQLite.
10. **Logical Page Labels**: PDF.js `getPageLabels()` extracts publisher-defined roman numerals or appendix numbering (e.g. `iv (4 / 120)`). Labels are displayed in floating pills, formatted in titlebars, and resolved directly in page jump inputs (`goTo(target)`).
11. **Rich Metadata**: Extracts PDF `creator`, `producer`, `pdfVersion`, and physical `pageSize` dimensions in the book info popover.

**Runtime compatibility and failure diagnostics:** PDF.js is loaded from the `legacy` build (`pdfjs-dist/legacy/build/*`) for both the main module and worker; the legacy build bundles the compatibility polyfills required to run on the Windows WebView2 138.0.3351.95+ baseline (WebView2 138 lacks newer builtins). Runtime value imports in `src` (excluding the vendored `foliate-js` submodule) are guarded by `node scripts/check-pdfjs-imports.mjs` in `pnpm build`, while the worker URL, packaged worker resources, and Foliate wrapper import paths are configured separately. For a Tauri library PDF with a local path, opening tries the direct asset URL, then normalized native byte ranges, then a normalized whole-file fallback (provided-data and browser paths differ); Tauri `ArrayBuffer` responses preserve exact bytes, range failures reject promptly via the loading-task race, and failures classify into `empty`, `missing_or_unreadable`, `engine_failure`, or `data_not_provided` with stage diagnostics. Import-time and background PDF metadata/cover extraction failures are logged. CBR cover extraction, `%PDF-` header pre-validation, and the Foliate PDF wrapper's pre-existing resource/CSS paths remain out of scope; the Foliate wrapper uses legacy paths for import/path consistency only and is not the app's library PDF-open path.

## Annotations & O(1) Indexing

Annotations sync between three layers:
1. **Engine** — The rendering engine handles visual placement (highlights in iframe/on canvas)
2. **Store** — `libraryStore.annotations` holds the canonical annotation data
3. **Panel** — `ReaderAnnotationsPanel` provides the UI for viewing/editing

The sync is bi-directional:
- User highlights in iframe → engine event → store mutation → panel re-render
- User deletes in panel → store mutation → engine re-renders (removes highlight)

Annotations are persisted both per-book in the `book_annotations` SQLite table and as part of the persisted Zustand state (`libraryStore.annotations`, which is included in the store's `partialize`). Inside `Reader.tsx`, annotations and bookmarks are indexed into constant-time $\mathcal{O}(1)$ Maps (`annotationsById`, `annotationsByLocation`, `annotationsBySelectedText`, `bookmarkByLocation`), eliminating linear $\mathcal{O}(N)$ scans during rapid user selections and bookmark checks. Ink records are excluded from the text annotation indexes and the Markdown/vault export; the reader's Annotations panel lists them under their own **Ink** tab.

## Freehand ink annotations

### Unified panel and controller

The top bar exposes a split annotation control. The primary button is named `Pen tool`, `Eraser tool`, `Highlight tool`, or `Text tool` and toggles the active annotation tool (`none -> pen`, active -> none) while staying highlighted while a tool is active; the adjacent `Annotation settings` disclosure control opens or closes the panel without changing the active tool and shows the active visual state while open. The controller owns independent `panelOpen` and `activeTool` (`none | pen | eraser | highlight | text`) states and derived `drawingMode` (`pen` or `eraser`). Only Pen/Eraser enter drawing mode; PDF Highlight/Text and reflowable Highlighter keep their text-selection behavior. With no active tool and the panel open, Color and Thickness are disabled while History and fixed-layout Page navigation remain usable. Ink colour (default blue) and width level (default medium, 1.5/3/5 CSS px at scale 1) persist as `readerSettings.inkColor` / `readerSettings.inkWidth`; highlight color (default yellow) persists separately as `readerSettings.highlightColor`. The non-modal `Annotation settings` panel is a `FloatingPanel` dialog (desktop top-right, narrow bottom sheet that leaves the reflowable `ReaderNavbar` reachable during drawing mode) with no interactive Backdrop and inert/aria-hidden closed state. Its scrollable body is grouped in order Mode, Color, Thickness, History, and fixed-layout Page. PDFs show Highlight and Text, reflowable formats show Highlight (`Highlight`, title `Highlight text`), and comics omit Highlight. Pen and PDF Text notes use the persisted ink colour; PDF Highlight and reflowable Highlighter use the persisted highlight colour; width buttons apply to Pen/Eraser and are disabled for Highlight/Text and no active tool. Closing the panel with `Close annotation settings` keeps the active tool. Escape, iframe Escape, Android back, and the top-bar Back action dismiss one annotation layer per activation in order: annotation panel, color picker/note editor/selection bubble, active tool, then the existing reader panel/mode/navigation/exit behavior. Opening another reader panel or mode closes the panel and clears the active annotation tool; the More menu is a transient overlay whose `Open annotation settings` item toggles the panel without changing the active tool, whose panel/mode items close the panel and clear the active annotation tool, and whose Fullscreen/Print items preserve annotation panel and active-tool state. Session history (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`, ignored inside editable fields) covers drawn, erased and panel-deleted ink until the book or document changes.

### Annotation tool cursors

`src/features/reader/lib/annotation-tool-cursors.ts` is the sole resolver for the four
32×32 Precision Ink inline-SVG cursors and their action-point hotspots and native fallbacks:
unfilled, panel-aligned outline glyphs use the existing ink `#141416`, paper `#f7f7f2`, and
lime accent `#c6f135` palette (from `DEFAULT_ACCENT_COLOR`); every glyph path is drawn once
in a 5px paper halo pass (all halo paths first) and once in a 2.25px ink pass (all ink paths
second) with round caps/joins. Pen (`Pencil`, hotspot `(6, 26)`, fallback `crosshair`) has a
rounded-tip pencil; Eraser (`Eraser`, hotspot `(6, 26)`, fallback `crosshair`) keeps both
Lucide paths including its mid-body divider; Highlight (`Highlighter`, hotspot `(6, 26)`,
fallback `text`) is a compact highlighter above the line. Those three add three concentric
filled action-dot circles after the ink pass — paper r=3.0, ink r=2.2, lime r=1.3,
`stroke="none"`, ~6px total diameter — in that order; lime appears only in the dot core. PDF
Text (`Type`, hotspot `(5, 5)`, fallback `copy`) is a dot-free outline `T` using ink and
paper only with no lime or action dot. The resolver also owns reflow/PDF/comic tool mappings
and final CSS values; no surface builds cursor strings locally. Inline SVG data
URLs use safe encoding with no raw `#`, so the same value works in the main document,
section iframes, and shadow roots.

Reflow writes the icon cursor on the parent-document surface while Pen, Eraser, or
Highlighter is active, including newly loaded/replaced sections and loading/error resets,
and restores hover cursors on tool exit; existing auto-hide still writes `none` then restores
the active icon. PDF Pen/Eraser/Text set the annotation-layer inline cursor (replacing the old
Eraser `not-allowed`) and clear it for `none`/Highlight; Highlight is scoped to
`.pdf-page-container[data-annotation-cursor="highlight"]` and inherits through `.textLayer`
while text selection remains native, with the link layer absent while tools are active.
Text mode keeps existing note markers and Cancel/Save `pointer`, the editor panel `default`,
and its textarea `text`. Newly mounted or virtualized PDF pages receive the active mode's
cursor immediately and restore after exit. Comic Pen/Eraser cursors are owned by comic
drawing sessions only: paged iframe `documentElement`/`body` and continuous-scroll loaded
page/image elements receive the icon, never the `.strip` scroller, blank tail, unloaded
placeholders, or failed-page retry controls (whose shadow `.page button` keeps `pointer`).
A per-session write-once snapshot map preserves original inline cursor values/priorities
across Pen↔Eraser switches; originals restore on eviction/unload, tool exit, session detach,
and teardown. Reloaded or newly loaded comic page/image elements receive the active tool
cursor and capture their own prior cursor, and eviction restores then prunes the old target
so no stale icon remains. Chrome, panels, popovers, scrollbars, and space outside the page keep normal
cursors. Custom 32×32 cursors do not follow Windows pointer size, color, or high-contrast
pointer schemes; the native keyword fallback remains usable. No precise-crosshair preference
is added.

### Reflow anchors, rendering and coordinate space

`FoliateEngine` delegates ink state to `FoliateInkRenderer` (`src/features/reader/engines/foliate-ink-render-cache.ts`) in a dedicated annotation map outside the text-highlight overlay path. `loadAnnotations` splits ink from text (`isInkAnnotation` / `isTextAnnotation`), and ink is never passed to `view.addAnnotation` or registered in `Overlayer`'s range map/hit-test, so placeholder text never renders as a highlight and ink does not intercept reading gestures. Pure helpers live in `src/features/reader/engines/foliate-ink-core.ts`; base reflow typography and ink base scale in `src/features/reader/lib/reader-typography.ts`, view-scale normalization/pan bounds/focal math/keyboard pan step/eraser tolerance in `src/features/reader/lib/reader-view-scale.ts`, base-to-visual coordinate conversion in `src/features/reader/lib/reader-view-geometry.ts`, shared gesture rules in `src/features/reader/lib/reflow-gesture-rules.ts`, v1 anchor primitives (`createInkPointAnchor`, `resolveStoredAnchor`) in `src/features/reader/lib/ink-anchors.ts` wrapped by `resolveReflowStrokePoints` in `foliate-ink-core.ts`, v2 em/box/content-flow anchors and the per-pass measurement cache in `src/features/reader/lib/reflow-ink-v2.ts`, comic normalized coordinate helpers in `src/features/reader/lib/comic-ink-coordinates.ts`, ink rendering/caches/pagination signatures in `src/features/reader/engines/foliate-ink-render-cache.ts`, and pointer/style/gesture sessions in `src/features/reader/engines/foliate-ink-interaction.ts`. Keyboard shortcut classification lives in `src/features/reader/lib/ink-keyboard.ts`.

Each reflow stroke is stored as a versioned `ink.kind = "reflow"` anchor. The v2 anchor generator in `reflow-ink-v2.ts` (`createReflowV2PointAnchor`) produces the per-point anchors; `buildReflowInkAnnotationV2` in `foliate-ink-core.ts`, called from `foliate-ink-interaction.ts` on pointer lift, wraps them in the `version: 2` payload and the legacy-visible note envelope. New strokes are written as `version: 2` only: a `text` anchor stores a single-character CFI plus `dxEm`/`dyEm` offsets relative to the measured glyph box and the anchored element's computed font size; a `block` anchor stores a block locator plus `dxEm`/`dyEm` relative to the block border box and its computed font size (covering text/flow blocks such as paragraphs, headings, lists and figures, so rewrapping does not stretch the stroke with paragraph height); a `box` anchor stores a media-element locator for `img`, `picture`, `svg`, `canvas` or `video` plus normalized `fx`/`fy` fractions of the element's current box; and a `section` anchor stores finite unclamped `fx`/`fy` fractions of the v2 content-flow box (a body-contents `Range` first, then the body or root rect). Anchor generation tries text (caret to a single-character range) first, then the block/media element under or nearest the point, then the section fallback. Offsets are not clamped, finite values are required and quantized to five decimal places; a point whose measurement, CFI or rect fails is skipped, and fewer than two usable points drops that stroke. Computed font size falls back from the anchored element to the document root and then to the engine content scale times the 18 px default. The same measured DOM rects are used for RTL and vertical writing.

The text vertical origin is the measured `Range` glyph-box top with no leading compensation. Chrome headless measurements showed `Range.getBoundingClientRect()` returns glyph boxes, not line boxes (at 18 px Arial the range height stayed about 20.444 px for line-heights 1.0, 1.6 and 3.0 while its top moved with the leading), so storing `dyEm` relative to the range top and scaling by current computed font size keeps text ink attached to the same glyphs across line-height changes. Computed font size, not glyph width/height, is the text multiplier so character widths do not distort strokes.

Version 1 reflow ink remains readable as frozen legacy data: v1 `text`/`block` anchors keep raw CSS-pixel `dx`/`dy` offsets and v1 `section` anchors keep the legacy root/body viewport box with `fx`/`fy` clamped to `[0, 1]`, so existing v1 strokes do not move after upgrade. v1 does not store its creation-time scale, so it cannot be made to rescale; there is no automatic migration, rewrite, downgrade or re-anchor UI, and production interaction writes v2 only. Older builds preserve v2 records verbatim but skip rendering them (see `docs/sync.md`).

Drawing coordinates are the section document's base client CSS pixel space (`pointer event clientX/clientY`, `Range.getBoundingClientRect()`); the shared `reader-view-geometry.ts` helpers convert base points/rects to visual viewport coordinates once through the visual frame origin and `viewScale`, and `reader-view-scale.ts` owns view-scale normalization, pan bounds/footprinting, focal pan retention, keyboard pan step and eraser tolerance. The overlay SVG is positioned to share the iframe origin in `paginator.js` (the iframe is centred in the view element and the overlay uses the same offset); `foliate-ink-core.ts` derives the frame/overlay origin delta from both bounding rects and divides by `viewScale` (`computeInkOverlayOffset`) so base-space overlay points stay correct under the scaled stage, nested layouts and tests. Resolved points only resolve anchors for the loaded/visible section; a cross-section locator is rejected so a stroke stays with its source section. Unresolvable points are skipped individually, malformed/unknown-version ink and legacy PDF page drawings are preserved in storage but skipped safely by the reflow renderer, and fewer than two usable points drops just that stroke.

Renders dispatch by payload version: v1 uses the frozen legacy resolver (`resolveStoredAnchor` in `ink-anchors.ts`, wrapped by `resolveReflowStrokePoints` in `foliate-ink-core.ts`); v2 resolves through `reflow-ink-v2.ts` against fresh DOM geometry. Both draw paths with `Overlayer.addInk` inside the dedicated `data-ink-layer` group. Stroke colour comes from `getInkColor`/the ink payload via the same solid design-token colour as
PDF ink; width is `INK_WIDTH_VALUES[widthLevel] * inkRenderScale(fontSize)` where
`inkRenderScale = fontSize / 18` is the base ink scale (`resolveInkBaseScale`). Reflow Layout
Zoom supplies the remaining magnification once through the stage's `scale(zoom / 100)`
transform, which scales both ink path geometry and stroke width with the text and overlays;
Zoom-only changes therefore do not deform, re-anchor, or redraw ink. Geometry follows the actually
anchored element/box size in base layout coordinates: font-size changes scale text/observer
geometry through reflow, while `forcePublisherStyles` keeps a fixed-pixel publisher element's
geometry and base width still follows `fontSize / 18` (an explicit documented boundary). Resolved
points stay in base section/overlay CSS pixels and the overlayer only writes the SVG path, so
there is no double scaling under the stage transform. Fixed-layout PDF/CBZ/CBR keep their own
`inkRenderScale * zoom` path through their own document scale, and pre-paginated EPUB remains on
the reflow path.

Resolved point lists are cached per annotation id for the current `(section, layout generation, document)`. A per-layout-generation `ReflowV2MeasurementCache` (`WeakMap`s of computed font sizes, block/media rects, content-flow boxes and block-scan candidates) is shared across all points and annotations in one pass by both v2 resolution and production v2 anchor generation (`foliate-ink-interaction.ts` -> `createReflowV2PointAnchor`); `InkAnchorCache` is only the frozen v1/legacy/test block-scan helper. The resolved-point cache, `ReflowV2MeasurementCache` and legacy `InkAnchorCache` are cleared when layout is invalidated on section load, font/style changes, flow or layout changes, window/container resize, rotation, and relocation events whose pagination/layout signature for the active section changes. Zoom-only changes and paged page pan do not invalidate these caches, do not redraw ink, and do not emit a reading-location/relocate update; `lastLocation` stays untouched for Zoom-only updates. Direct fixed-layout engine setters such as `setZoomLevel()` render immediately with generation guards, while settings-driven style/font changes (Reader settings UI -> `applyReaderStyles` -> `handleExternalStyleChange`) coalesce onto a single post-layout animation-frame refresh instead of an immediate plus scheduled duplicate. Ordinary page turns and scroll steps within unchanged pagination do not invalidate caches. Stale ink keys are removed from previously rendered overlayers on redraw/update/remove. The overlay paint order is highlights < ink < search results < active selection; the ink group is `pointer-events: none` at all times (drawing mode captures pointers on the section document instead of the overlay).

### Comic page ink (paged and continuous scroll)

CBZ/CBR comics use `ink.kind = "page"` with a persisted 1-based `pageNumber = sectionIndex + 1` (one comic image page per `comic-book.js` section), `location = ink:comic:{pageNumber}`, `type = "note"` and the ink placeholder text; the payload stores normalized `[0, 1]` image-relative points. `comic-ink-coordinates.ts` owns `comicPointToPage`/`pagePointToComic` (with explicit clamping for committed points and safe zero/negative/non-finite dimensions; raw conversion preserves out-of-bounds ratios for clipping decisions).

Page ink renders only on its matching comic page in both comic flows. In paged fixed-layout mode each section's iframe page image rect is the page box; when fixed-layout supplies no overlayer the engine attaches an `Overlayer` ink group inside that section document, while a provided `content.overlayer` uses the existing frame/overlay offset conversion. The paged iframe's displayed-to-inner CSS pixel ratio (fixed-layout `fit-page`/numeric transform scale) divides path stroke widths so their on-screen thickness matches scroll/reflow ink. In continuous scroll mode (`modu-comic-strip`) each page's `<img>` element rect is the page box and each page hosts its own `Overlayer` ink group; `ComicStrip` exposes its current page elements and emits `load`/`unload` as page images arrive or are evicted so overlays are reattached, redrawn, or disposed and detached image style snapshots are pruned. Normalized points are transformed against the live image rect on every render, so resize, zoom, image load and paged↔scroll mode switches redraw strokes on their original page without moving them to another page. Malformed/unknown page payloads (including fewer than two points or invalid page numbers) are preserved in storage but skipped safely; page ink never enters text-highlight maps and the separate PDF annotation layer is unchanged. While comic Pen or Eraser is active, the same drawing session also applies the shared icon
cursor only to loaded paged page roots and scroll page/image elements, with native fallback:
the write-once snapshot preserves original inline values/priorities across Pen↔Eraser
switches, originals restore on eviction/unload, tool exit, session detach, and teardown, and
new or reloaded page/image elements receive the active cursor and capture their own prior
cursor while eviction restores then prunes the old target; the `.strip` scroller, blank tail,
unloaded placeholders, and failed-page retry controls keep normal cursors.

### Drawing, erasing and cancellation

For reflowable documents while Pen or Eraser is active, input arrives through the runtime-managed reflow input surface and `FoliateEngine` calls `FoliateInkInteractionController.handleReflowPointer` with section-local base coordinates and mapped coalesced points. External reflow input mode detaches any in-iframe ink sessions and restores any drawing styles; it attaches no pointer listeners, pointer capture or drawing styles inside the section iframe, and pointer capture stays on the surface. The controller keeps the preview, eraser hit-testing, v2 anchor creation, history and persistence paths unchanged; a second touch cancels the unfinished stroke/preview without committing or erasing and hands off to the surface's multi-touch pinch/pan, and window blur or true deactivation still cancels. Comic drawing is unchanged: while Pen or Eraser is active on a CBZ/CBR comic, `FoliateEngine.setInkDrawing` attaches capture listeners to the comic strip's shadow root (scroll mode) or the active section iframe (paged fixed-layout), and re-applies them as new pages load. On the comic surface/page/image/scroller elements (pruning detached page/image entries so bitmaps are not retained), the engine sets `touch-action: none` and the logical `user-select` property (`user-select` when supported, otherwise `-webkit-user-select`) to `none` with `!important` while Pen/Eraser is active, snapshots the original inline effective value/priority per element, and restores it on exit to a non-drawing tool, unload, or page teardown. When the original inline value was absent, both user-select alias declarations are removed so Chromium/WebView2 cannot leave `user-select: none` behind. Repeated apply and `Pen <-> Eraser` switches preserve the original snapshot, and newly loaded comic content is suppressed while active and cleaned on exit. Exiting drawing mode also removes all comic drawing-mode selection/drag/pointer/touch listeners. Drawing mode suppresses `contextmenu`, selection, click/drag and touch swipe/tap handlers (the reflow surface owns context-menu/double-click suppression and blocks legacy content activation while the tool is active). Comic gesture start requires the pointer to land inside the target page image rect. Only the primary pointer and primary button (`button === 0`) draw; one pointer is active at a time and pointer capture is used. Comic/fixed-layout and direct/fallback pointer input retain the controller's `isPrimary` guard, while external reflow pen input reaches that same guard only after `ReflowPointerRouter` accepts an idle pen pointer (regardless of browser `isPrimary`) and normalizes the gesture to `isPrimary: true` for down/move/up/cancel; the controller's own guard is unchanged. For external reflow ink the surface router ignores additional non-touch pointers/buttons while active and a second touch cancels the unfinished stroke/preview without committing or erasing and hands off to multi-touch pinch/pan; comic in-iframe input keeps its existing second-pointer/touch cancellation and two-finger pan/pinch handoff (touch sequences stay suppressed until all fingers lift). Reflow Pen drags use section-local base coordinates mapped from the surface (so drawing the same passage at 100% and 150% yields equivalent v2 anchors); comic strokes use image-local coordinates. Both show a temporary preview path in overlay coordinates, then on pointer lift simplify the stroke (`ink-stroke.ts`: min path 2 px, 0.75 px tolerance, max 1024 points). Reflow strokes quantize v2 anchors and build a legacy-visible note envelope (`type: "note"` + placeholder text + `location`) plus the reflow `ink` payload through `buildReflowInkAnnotationV2`; comic strokes simplify in image-local CSS pixels, clamp to the page image rect, normalize with `comicPointToPage` to canonical `[0, 1]` page points, and build the comic page envelope with `pageNumber` and `location = ink:comic:{pageNumber}`. Both update the engine/store once and push one history operation. Eraser drags hit-test resolved reflow polylines or page-local comic display polylines with stroke-width/tolerance (`eraserHitsStroke`), removing whole ink strokes only; comics erase only strokes on the gesture's page. On reflowable books and RSS articles each eraser segment then calls `FoliateEngine.eraseReflowHighlights` so touched text highlights and notes (including attached notes) are removed whole and immediately without confirmation: `Overlayer.hitTestPath(points, padding)` returns every unique non-search range key intersected by the click or fast-drag polyline with closed padding `4 / geometry.scale` (or `4 / normalizeViewScale(viewScale)` when the geometry scale is not finite positive), all live text records at each exact location are removed (including exact-location duplicates) and their overlay keys dropped synchronously without `redraw()`, `view.deleteAnnotation` or `removeHighlight`, prefix-related records and bookmarks stay untouched, and PDF eraser behavior is unchanged. The controller reports each segment's removed highlights once via `onHighlightRemove` (failures are contained to that segment); `Reader.tsx` cleans store and local state through `handleReflowHighlightRemove`/`applyReaderReflowHighlightRemove`, and a matching open popover or note editor closes without saving while `closeHighlightPopover({ clearSelection: false })` keeps the current text selection. Only ink erasing is recorded in session History. Reflow eraser hit testing stays in base coordinates and uses `resolveEraserTolerance(DEFAULT_ERASER_TOLERANCE, viewScale)` (base tolerance / view scale) so screen hit tolerance stays constant across Zoom while the scaled stroke half-width is accounted separately; comic eraser tolerance divides by the page display scale. Wheel/trackpad pan, two-finger pan/pinch and settings Zoom remain available while Pen/Eraser is active; double-tap zoom is suppressed and single-pointer input still draws/erases at the visually scaled location. Eraser gestures never create ink and continue while captured across the surface. For reflow, pointer cancel/unexpected lost capture, true window blur/deactivation, hidden visibility, page/chapter navigation, section load, resize/orientation, zoom, layout/flow changes, pagination changes, tool/mode exit and unmount discard an unfinished Pen stroke without committing partial ink; comic pointer leave/out and the same navigation/layout/mode-switch cancellations keep their existing behavior. No auto-scroll or cross-page/cross-section stroke continuation occurs. Navigation controls (reflow bottom `ReaderNavbar`, keyboard, the annotation panel's Page group Prev/Next controls on PDFs and comics) remain usable without leaving drawing mode.

`Reader.tsx` wires engine ink callbacks to extracted `applyReaderReflowInkAdd`/`applyReaderReflowInkRemove` helpers plus `recordInkHistory` so drawing, erasing, panel Ink-tab deletion and Undo/Redo each record exactly one session operation, while reflow highlight erasure batches go through `handleReflowHighlightRemove`/`applyReaderReflowHighlightRemove` without recording History (so Undo/Redo restores ink only and erased highlights/notes stay deleted); the store roundtrip of an unchanged annotation is a no-op in the engine so freshly drawn strokes keep their seeded layout points until a real layout change. `useActiveDocumentAnnotations` subscribes to the active document slice keyed by `activeDocId` (a book id or `rss:{articleId}`), and `useInkEngineSync` pushes incremental add/update/remove diffs to the engine; `foliate-engine.ts` also handles direct engine navigation via `goToInkAnnotation` using the first anchor CFI/section or page identity without placeholder-text search. Shortcut handling is forwarded from a focused section iframe document (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`, `Escape`, ignoring input/textarea/select/contenteditable targets) to the Reader ink controller, so the session history works while the iframe has focus; Escape closes the annotation panel or another open annotation overlay (color picker, note editor, or selection bubble) first, then exits the active annotation tool, matching the reader-level dismissal order.

PDF ink uses canonical unrotated page coordinates converted through page rotation/zoom in `PDFAnnotationLayer`; new PDF strokes simplify displayed CSS-pixel points through the shared stroke rules (2 px minimum, 0.75 px tolerance, max 1024 points preserving endpoints), quantize legacy layer-local points to two decimals, and dual-write legacy `drawingData` + versioned `ink`, while legacy drawings remain best-effort under rotation (documented legacy rotation limitation). PDF Pen/Eraser modes suppress context menus, text selection/drag starts and non-primary buttons; highlight/text modes keep normal selection and context menus. Reflow strokes are enriched with the current chapter metadata (`chapterTitle`/`chapterIndex`, falling back to the article title or section) so Ink tab rows show a chapter/page location instead of a generic label. On PDFs the Eraser retains the legacy behavior (removes highlights, ink strokes and text notes touched). CBZ/CBR comics support page-anchored freehand ink in both Paged and Scroll modes with the ink-only whole-stroke Eraser and never invoke reflow highlight removal; reflowable books and RSS articles use content-anchored ink and an Eraser that also removes touched text highlights and notes. Pre-paginated (fixed-layout) EPUB remains a known limitation and stays on the reflow path. Ink remains excluded from Markdown/vault export and text annotation indexes; the `ink` payload is additive, so sync protocol and backup archive formats need no version bump (see `docs/sync.md`).

While PDF Pen/Eraser/Text/Highlight is active, the page content shows the corresponding
shared icon cursor: Pen/Eraser/Text on the annotation layer and Highlight via the
page-container attribute and scoped CSS inheritance. Reader chrome, panels, popovers,
scrollbars, and space outside the page keep normal cursors; PDF Text note controls (note
markers, Cancel/Save, editor panel, and textarea) use the dedicated cursors described under
Annotation tool cursors above.

### Browser mode and sync

The shared frontend ink path works in browser mode with the existing browser local persistence (Zustand/IndexedDB); RSS article ink uses the synthetic EPUB under `rss:{articleId}` exactly like library books. Cross-device sync and SQLite writes remain Tauri-only (`isTauri()` guards); browser ink actions do not invoke Tauri commands.

### Foliate runtime patch workflow

The ink overlay layer is implemented in the tracked `src/features/reader/foliate-js-runtime/overlayer.js` and recorded in `scripts/patches/overlayer-js-runtime.patch`; the reflow stage layers, shared gesture controller, content-layer hooks (`View.frame`, `Paginator.getContentLayer()`, `Paginator.getScrollHost()`) and scaled footnote/selection rects live in the tracked `paginator.js`/`view.js` runtime files and their `scripts/patches/*-runtime.patch` files. The `foliate-js` submodule is vendored upstream and is never edited. After changing any tracked runtime file run `bash scripts/sync-foliate-js.sh --refresh-patches`, then verify with `pnpm foliate:check` (or `"D:\Program Files\Git\bin\bash.exe" scripts/sync-foliate-js.sh --check` when bash is not on `PATH`).

## Full-Text Search

- **EPUB & Native Rust**: Multi-threaded streaming search (`src-tauri/src/book_search.rs`) scanning unpacked spine chunks in Rust (with foliate-js web fallback in browser mode), supporting match-case (`Alt+C`) and whole-word (`Alt+W`).
- **PDF**: Searches decoded PDF pages through PDF.js's text layer in `pdfjs-engine.tsx`.
- **UX & Navigation**: Displays "Result X of Y", supports `Enter` / `Shift+Enter` or `F3` / `Shift+F3`, and scrolls active matches into view.

## TTS / Immersion Reading

Platform-specific TTS commands in Rust (Modu currently ships for Windows only; the non-Windows notes below are inherited upstream/out-of-scope behavior):
- **Linux** (inherited upstream/out-of-scope): `spd-say` (speech-dispatcher, fed over stdin to avoid `argv` length limits)
- **macOS** (inherited upstream/out-of-scope): `say` command
- **Windows**: PowerShell `System.Speech`
- **Android** (inherited upstream/out-of-scope): Native TTS plugin (`tauri-plugin-android-tts-audio`)

The frontend (`ImmersionPlayer.ts`) coordinates platform TTS, desktop Supertonic 3 neural voice playback (`audio_player.rs` with `rodio` and WSOLA time-stretching), EPUB 3 Media Overlays (SMIL), and companion audiobook tracks (`.m4b`/`.mp3`/`.opus`, with GStreamer on Linux (inherited upstream/out-of-scope) and Rust `opus_audiobook` fallback when WebView lacks Ogg Opus support).

## Speed Reader (`SpeedReader`)

RSVP rapid-serial-visual-reading overlay with optimal-recognition-point highlighting, adjustable WPM, and auto-advance across sections.

## Reflow geometric zoom engine spike (Chromium/Edge browser-mode, 2026-12-16) — historical evidence

> **Historical record, not current Modu acceptance status.** This section records a
> dated Microsoft Edge 138 headless browser-mode probe (same Chromium/Blink build as
> the installed WebView2 Runtime 138.0.3351.95) and same-engine synthetic CSS probes
> from 2026-12-16. At the time of that spike, the Windows Tauri/WebView2 shell was not
> launched and the Linux WebKitGTK spike was not run; the "Task 0" status notes below
> describe that historical spike only, not whether Modu currently ships or is
> accepted on Windows. Modu currently ships for Windows only; Linux, macOS and
> Android notes are inherited upstream/out-of-scope behavior. This section does not
> claim WebView2, WebKitGTK, or Android were tested in the spike.

This records the historical Task 0 engine probe for the geometric Layout Zoom design. The
geometry is the contract the paginator, overlays, input, and ink code must obey; the
platform baseline values live in `docs/testing-e2e.md`, including the exact
fixture/Edge/CDP reproduction recipe.

**What was actually run.** Windows 11 (10.0.26300), Node v24.15.0, Microsoft Edge
138.0.3351.95 headless (`HeadlessChrome/138.0.0.0`, `Edg/138.0.0.0`,
ANGLE/Intel Iris Xe D3D11, DPR 1). The installed WebView2 Runtime is also
138.0.3351.95 (same Chromium build), **but the Tauri/WebView2 app was NOT launched**:
this worktree had no prebuilt Rust target, Windows WebDriver/`msedgedriver` is not
wired in this repo, and building the Rust workspace was outside this spike.
Measurements used the real Modu Vite dev app (`pnpm dev`, browser mode) in Edge
via CDP, importing a real fixture EPUB through the UI (3 chapters, 30
paragraphs/chapter, marker paragraph, image figure; exact fixture recipe in
`docs/testing-e2e.md`). Scale was applied as `transform: scale(s); transform-origin:
0 0; will-change: transform` on the paginator host (`foliate-view.renderer`) so the
loaded iframe was not reparented. CSS scroll/gutter/transform probes ran in the same
engine on synthetic DOM.

### Unverified platform matrix (Task 0 acceptance gaps at 2026-12-16 spike time)

| Target | Status in this spike |
|---|---|
| Windows Tauri WebView2 shell | **Not completed in this spike** — Tauri app not launched during the 2026-12-16 browser-mode probe; only Edge 138 browser-mode (same Chromium build) and synthetic probes ran |
| Linux WebKitGTK spike / E2E host (inherited upstream/out-of-scope) | **Not completed in this spike** — not run on this Windows host; requires the Linux WebKitGTK/WebDriver host |
| Android hardware/emulator (inherited upstream/out-of-scope) | **Not run in this spike** — unavailable here; Pen/Eraser two-finger cancel, touch-action, scrollbar width, and long-chapter performance must be checked on device |
| Touch/pen hardware | Not tested in this spike; only CDP synthetic mouse/pen/touch events in headless Chromium |
| Footnote popover interaction | Not exercised; shared mixed-space path confirmed by code inspection only |
| In-flight transform/animation crispness | Not measured; screenshots were settled-scale only |
| Real scrollbar width/gutter in WebView2/WebKitGTK (WebKitGTK inherited upstream/out-of-scope) | Not measured; headless Edge reported 10px thin scrollbars and behavior may differ |

### Two spaces and engine-reported coordinates (verified in Chromium)

Inside a scaled iframe, iframe-local geometry stays in **base content CSS pixels**,
while parent `getBoundingClientRect()` calls return **visual viewport pixels**:

| Measurement (1440×900 window, app viewport 1404×801) | 100% | 150% | 200% |
|---|---|---|---|
| Renderer/paginator host transform | `none` | `matrix(1.5,0,0,1.5,0,0)` | `matrix(2,0,0,2,0,0)` |
| Logical container layout box (wrapper probe) | `1333.8125 × 657` | `1333.8125 × 657` | `1333.8125 × 657` |
| `frameElement.getBoundingClientRect()` (visual) | `x 35.09375, y 72, 4001.4375 × 657` | `x 52.640625, y 108, 6002.15625 × 985.5` | `x 70.1875, y 144, 8002.875 × 1314` |
| Iframe `innerWidth × innerHeight` | `4001 × 657` | `4001 × 657` | `4001 × 657` |
| Iframe `visualViewport.scale` | `1` | `1` | `1` |
| Iframe `Range.getBoundingClientRect()` for selected word (`rang`) | `x 303.375, y 109.53125, 41.765625 × 26` | identical local values | identical local values |
| Renderer `size / viewSize / pages` (pre-patch, renderer-host transform) | `1333.8125 / 6669.0625 / 5` | `2000.71875 / 10003.59375 / 5` | `2667.625 / 13338.125 / 5` |

In the renderer-host transform probe the paginator host itself was transformed, so
`renderer.size` read its scaled border box (`1333.8125 × 1.5`, `× 2`) and `viewSize`
read the scaled view. In a separate zero/valid-section paginator probe, scaling the
host changed `size 372 → 558`, `viewSize 1116 → 1674`, `end 744 → 930` while `start`
stayed `372`. A planned scale stage inside an unscaled `#container` keeps `#container`
measurements logical, but any `getBoundingClientRect()` taken from a scaled descendant
(iframe, view element, overlay SVG, range/element rects inside the iframe) is
base-local until explicitly converted. `viewSize` must divide by
`viewScale` (or not read the transformed rect); `size` must come from unscaled logical
container geometry.

Formula confirmed at the rendered scale: with a stable stage whose layout origin is
unscaled, `visual = stageOrigin + (localFrameOffset + localRect) * scale`; equivalently
`visualFrameOrigin + localRect * scale` using the parent `frameElement` visual rect.
The probe matched `frameVisual.left/top/width/height` to the base frame rect scaled by
1.5 exactly (e.g. `4001.4375 × 1.5 = 6002.15625`).

Pointer events delivered inside the iframe use iframe-local base coordinates for
`clientX/clientY` (and `pageX/pageY`, `offsetX/offsetY`), while `screenX/screenY` are
visual viewport coordinates. In the renderer-host transform capture at 150%
(`frameElement` visual rect `x 52.640625, y 108, 6002.15625 × 985.5`), a mouse
`pointerdown` at the center of the marker's first word (visual point
`(151.9796113, 221.6015625)`) reported `clientX 66.2259521484375, clientY
75.734375`, `screenX 151.9796142578125, screenY 221.6015625`, `offsetX
31.1322021484375, offsetY 14` (relative to the paragraph line box at local `left
35.09375, top 61.734375`). That matches `(screenX - frameOrigin.left) / 1.5 =
66.22599` and `(screenY - frameOrigin.top) / 1.5 = 75.734375` within Chromium
coordinate rounding; the derived `mousedown`, `mouseup`, and `click` rounded to
`clientX 66, clientY 75, screenX 151, screenY 221`. A pen `pointerdown` at visual
`(142.6505, 438)` in the same 150% frame origin reported local `(60.0066, 220)` with
matching screen coordinates, and touch `pointerdown` likewise reported local
`(80.01, 300)` in the same frame/scale. All examples in this section use the same
renderer-host 150% frame rect; do not mix them with the separate wrapper-stage capture
whose stage origin was the container origin `(35.09375, 72)`. The common helper must
therefore treat iframe event `clientX/Y` and `Range`/element rects as base, and
`screenX/Y` as visual, never mixing them with unscaled frame origins.

**Do not reparent a loaded iframe.** Moving the view element containing the open
iframe into a newly inserted wrapper in Chromium reloaded the iframe document: the
app's `__modu_selection_attached` flag and selection listeners disappeared, inline
paginator styles reset (column width became `auto`, iframe width became its default
`4001px`), and the old document state was lost. The scale/pan stage must exist in the
paginator's shadow DOM from construction, before any view/iframe is appended, and
`#createView()` must remove/append the view element through the pan stage. The current
`#createView()` in `src/features/reader/foliate-js-runtime/paginator.js`
removes/appends `this.#container` directly; once a wrapper is introduced, that path
throws or drops the wrapper on section changes.

### Selection and dictionary popover alignment (verified)

Pre-patch `resolvePickerPosition` in
`src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts` adds iframe-local
`Range` rects to the visual `frameElement` origin without scaling the local offsets or
`width`/`height`. Measured on the same fifth word `rang`. The target word `Range`
snapshot before the double-click was local `x 303.375, y 109.53125, 37.734375 × 26`;
the post-selection `Range` snapshot selected `"rang "` including its trailing space
(local `x 303.375, y 109.53125, 41.765625 × 26`). Both snapshots share the same local
left/top; the `4.03125px` width difference is the trailing space, and the selection
visual rect and popup deltas below use the post-selection snapshot:

| Scale | Selection visual rect | Action popup rect (`248×214`) | `popupCenterX - selCenterX` | `popupTop - selBottom` |
|---|---|---|---|---|
| 100% | `x 338.502, y 181.531, 41.77 × 26` | `x 240.297, y 221.531` | `+4.91 px` | `+14 px` |
| 150% | `x 507.753, y 272.297, 62.655 × 39` | `x 255.703, y 257.531` | `-159.38 px` | `-53.77 px` (overlaps selection) |
| 200% | `x 677.004, y 363.063, 83.540 × 52` | `x 273.250, y 293.531` | `-321.52 px` | `-121.53 px` |

Dictionary popup at 150% used the same stored position (`left 216.898, top 257.531`,
`320 × 164`; its center was `-162.18 px` left of the selection center and top was
`53.77 px` above the selection bottom). The dictionary actually resolved a definition
for the word in this probe; the action menu's `Define` opened the dictionary view with
that same anchor. The popover must convert local rects once through the visual frame
origin and scale (including `width`, `height`, and popup `height` inputs). The same
mixed-space sum exists in the
`src/features/reader/engines/foliate-selection.ts` synthetic-event fallback
(`iframeRect.left/top + local point`, no scale), the injected selection script's
`rect` postMessage (local rect consumed against visual frame origin), the
`src/features/reader/engines/foliate-engine.ts` `show-annotation` synthetic click
fallback (`frameRect.left/top + rect.left/top`), and the
`src/features/reader/foliate-js-runtime/view.js` footnote postMessage
(`frameRect.top/left + rect.top/left`). The three latter paths were confirmed by code
inspection; footnote popover interaction was not exercised in this probe.

### 100% identity, crispness, scroll extents, and Paged edges (verified)

- **100% identity:** restored identity after scale cycles returned renderer rect
  `0,0,1404×801`, computed transform `none`, `will-change: auto`, frameRect
  `35.09375,72,4001.4375×657`, the same local Range rect, and renderer metrics
  `size 1333.8125`, `viewSize 6669.0625`, `pages 5`, `page 1`, `start 1333.8125` as the
  initial 100% state. CDP `LayerTree` counted 15 layers at identity and 15 after
  restoring identity, vs 16 while `transform: scale(1.5)`/`scale(2)` with
  `will-change: transform` was active. The identity path must clear both transform and
  `will-change` (no extra layer at 100%).
- **Fractional-scale crispness:** aligned screenshot crops of the marker paragraph at
  100%, 125%, 150%, 175%, and 200% (captured after 550 ms settled, 1× DPR, inspected
  visually) stayed sharp at every scale; no visible 1× raster upscaling blur was seen in
  settled Edge/Chromium render. This does not cover in-flight animation frames or
  WebKitGTK/Android rasterization (inherited upstream/out-of-scope).
- **Scroll extents:** a CSS-transformed child contributes its transformed border box to
  an ancestor's scrollable overflow; `scrollWidth`/`scrollHeight` are integer
  ceil-rounded (`1985.71875 → 1986`, `808.75 → 809`, `970.5 → 971`; exact `3000`
  stayed `3000`). In a `657×500` scroll container with `scrollbar-width: thin` and a
  `2000px` content stage, scale 1.5 gave `clientWidth 647`, `clientHeight 490`,
  `scrollWidth 971`, `scrollHeight 3000`, max `scrollTop 2510`, max `scrollLeft 324`.
  At the real reader size `1333.8125×657`, scale 1.5 gave `scrollWidth 1986`,
  `scrollHeight 3000`, `clientWidth 1324`, `clientHeight 647`, max `scrollTop 2353`,
  max `scrollLeft 662` (headless Edge thin scrollbars consumed 10 px per axis). Max
  scroll is therefore `ceil(scaledHeight) - clientHeight` (not
  `(logicalHeight - viewportHeight) * scale`), and horizontal overflow appears in
  scrolled mode at scales > 1 because the scaled stage width exceeds the unscaled
  content box. `scrollbar-gutter: stable` held child `width: 100%` at `390px` for both
  short and tall content, while `auto` jumped `400px → 390px` when the vertical
  scrollbar appeared. **Adjustment for Task 3:** `#readLogicalViewport()` reads
  `getBoundingClientRect()` (`400px` border box), but the scroll container's content
  box is `clientWidth` (`390px`); setting `#scaleStage.style.width` to the rect width
  would create a 10 px horizontal overflow at 100% in scrolled mode. Use
  `clientWidth`/`clientHeight` (or subtract the gutter) for logical scrolled bounds
  and check WebKitGTK's scrollbar width (inherited upstream/out-of-scope).
- **Paged edges:** `#container` uses `overflow: clip`; assigning `scrollTop = 500` was
  inert (`scrollTop 0`) while `scrollHeight` still reported `2000`, so Paged panning
  needs the explicit pan layer and controls. Layered composition matched exactly:
  `scale(1.5)` on the scale stage, `translate3d(-100px,-50px,0)` on the pan stage
  (local units) and `translate3d(-500px,0,0)` on the view element placed a local
  `(100,100) 50×20` marker at visual `x -750, y 75, 75×30`, matching
  `((local + panLocal + viewLocal) * scale)`. Thus the pan layer must translate in
  local units (`-panX/scale`) so visual pan equals `panX`; pan bounds are
  `viewport * (scale - 1)` (`666.906 × 328.5` at 150%, `1333.8125 × 657` at 200% for
  the 1404×801 layout) and must be clamped or blank clipped area shows. Page
  `translate3d`/transition stays logical and scales visually under the stage.

### RTL, vertical, and double-spread (verified on fixture variants)

- **RTL horizontal** (`page-progression-direction="rtl"`, `dir="rtl"`): `book.dir=rtl`,
  renderer `dir=rtl`, Paged `scrollProp=scrollLeft`, `sideProp=width`,
  `size 1333.8125`, `viewSize 6669.0625`, `start 1333.8125`, `end 2667.625`,
  `page 1`, `pages 5`; frame visual rect `x -2632.53125, y 72, 4001.4375×657`; first
  paragraph local rect `x 3369.1875, y 62.734, 576.953×83.594`; `next()` moved to
  `start 2667.625, page 2` and `prev()` returned to `start 1333.8125, page 1`
  (`atStart true`). Scrolled RTL kept `scrollProp=scrollTop`, `sideProp=height`,
  `scrollLeft` stayed 0 at both extremes, `scrollTop` ranged `0..2079`
  (`scrollHeight 2880`, `clientHeight 801`), and `start` was `0` at top; offsets are
  positive page offsets in Paged and vertical scroll in scrolled flow.
- **Vertical-rl** (`writing-mode: vertical-rl`, default direction ltr): computed
  `bodyWritingMode=vertical-rl`, `bodyDirection=ltr`, renderer `dir=ltr`; Paged
  `scrollProp=scrollTop`, `sideProp=height`, `size 657` (container `799.984×657`),
  `viewSize 3942`, `start 657`, `end 1314`, `page 1`, `pages 6`, frame rect
  `x 302, y 72, 799.984×2628`, first paragraph local `x 653.672, y 17.281,
  83.594×605.328`; `next()` → `start 1314, page 2`. Scrolled vertical used
  `scrollProp=scrollLeft`, `sideProp=width`, `size 1404`, `viewSize 2879.5`,
  `scrollWidth 2880`, `clientWidth 1404`, `clientHeight 791`, initial
  `scrollLeft -79`; setting `-99999` clamped at `-1475`, setting `+99999` gave `1` in
  this probe (negative vertical-rl scroll offsets and the measuring of `start` via
  `abs(scrollLeft)` must be preserved; a small positive clamp was observed at the
  other extreme). Axis helpers must continue to use `scrollProp`/`sideProp` rather
  than assuming LTR horizontal.
- **Double-spread:** the 1404×801 Paged layout is a double-spread page: document
  `column-width` was `596px`, document width `1333.81px` (two columns per page), and
  `viewSize 6669.0625 = 5 × size` for `pages 5`. `max-column-count-portrait` stays 1
  for portrait/mobile single-column (inherited upstream/out-of-scope). The stage must treat a spread as one page/pan
  unit; scaling it must not change the column count.

### Empty, zero-size, and failed-section outliers (pre-patch baseline)

Probed against the real paginator runtime (no runtime patches):
- 0×0 host, no sections/view: `size 0`; `viewSize`, `pages`, and `atEnd` throw
  `Cannot read properties of undefined (reading 'element')`; `page` is non-finite
  (serialized `null`); `getContents()` returns `[]`; `next()` resolves. After
  `flow=scrolled`, `size` read `96` on that 0×0 host (internal grid/measurement
  artifact); `viewSize`/`pages`/`atEnd` still threw.
- Failed section load (`load()` rejects): `goTo()` resolves, warns with the rejection
  and `Failed to load section 0`, leaves `getContents().length === 0`, and the same
  `viewSize`/`pages`/`atEnd` getters throw; no page content is left behind.
- 0×0 host with a valid section: `goTo()` resolves and loads 1 document (`size 0`,
  `viewSize 14`), but `start`/`end`/`page`/`pages` are NaN/Infinity (JSON `null`).
- A zero-size transformed stage (`scale(2)`, `width/height:100%` in 0×0 host) produced
  a finite all-zero rect and zero scroll extents.
The Task 3 finite guards (`finitePositive` fallbacks, safe `viewSize` division,
finite relocate fraction/range) must make every getter finite in these states and
recover once a valid section loads.

### Pen/Eraser and iframe touch/pointer cancellation (verified in Chromium)

With the Pen/Eraser panel active, both `document.documentElement` and `body` computed
`touch-action: none` and `user-select: none`; the engine writes both inline with
`!important` (and restores the previous values). Pen pointer events inside the scaled
iframe use local base `clientX/Y` and visual `screenX/Y` (example above), pointer
capture works, and drawn overlay SVG paths live inside the view element with base-space
`stroke-width` (medium stroke `3`, visually `4.5` at 150% under the ancestor scale).
The current eraser threshold is `strokeWidth/2 + DEFAULT_ERASER_TOLERANCE` in base
pixels (`1.5 + 4 = 5.5` base px with stroke width 3): measured at 100%, a base
offset of `5px` erased and `6px` did not; at 150% a visual offset of `7–8px`
(`4.67–5.33` base) erased and `10px` (`6.67` base) did not, i.e. the current screen
tolerance grows from `5.5px` to about `8.25px` at 150%. Task 2's division by
`viewScale` restores a constant screen eraser tolerance (with the scaled stroke half-
width accounted for separately).

A two-finger touch sequence while Pen was active (primary touch down/move, then a
second touch pointerdown with `isPrimary: false`, move, then lifts) produced no
`pointercancel` in headless Chromium: the second pointerdown was ignored by the
current handler and the primary finger's stroke was still committed (overlay path
count increased and the Ink tab count rose by one). The design's "second finger
cancels unfinished gesture with no committed ink" therefore needs explicit
controller logic; do not rely on WebView-emitted `pointercancel`. Chromium/Android
WebView and WebKitGTK (inherited upstream/out-of-scope) can differ in `pointercancel`/gesture heuristics around iframe
`touch-action: none`, and Android hardware/emulator pen/touch verification (inherited upstream/out-of-scope) remains outside this Windows Modu spike.

### Concrete changes identified by the spike before committing runtime patches

1. Build the static scale/pan stage in the paginator shadow DOM from construction;
   never reparent a loaded iframe. Update `#createView()` in
   `src/features/reader/foliate-js-runtime/paginator.js` so section replacement uses
   the pan stage (not `#container`), preserving `#view.element` and overlay SVG.
2. Keep logical measurements off transformed rects: `size` from unscaled container
   geometry; `viewSize` (and any `getBoundingClientRect`-derived viewport/content
   sizes used for pages/scroll bounds) divided by `viewScale`; in scrolled flow use
   `clientWidth`/`clientHeight` or explicitly account for the scrollbar gutter so the
   stage does not overflow at 100%. Expect ceil-rounded `scrollWidth/scrollHeight` and
   clamp through browser extents (`scrollHeight - clientHeight`) or finite math.
3. Convert every local-rect-to-visual consumer once through the frame visual origin
   and scale before positioning: selection action/dictionary popovers
   (`src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`), selection
   synthetic fallbacks and postMessage rects
   (`src/features/reader/engines/foliate-selection.ts`), annotation activation fallback
   (`src/features/reader/engines/foliate-engine.ts`), and footnote popover
   (`src/features/reader/foliate-js-runtime/view.js`). Use base-space
   coordinates for ink overlay/hit testing/eraser tolerance and stored anchors.
4. Keep page translation logical under the scale stage; keep pan in its own layer
   (`-panX/scale` local translate), clamp to `viewport * (scale - 1)`, and provide
   Paged scrollbars because `overflow: clip` makes native `scrollLeft/Top` inert.
   Preserve Paged/scroll direction axes from `scrollProp`/`sideProp` (RTL horizontal,
   vertical-rl negative `scrollLeft` in Scroll).
5. Add explicit second-pointer cancellation (no committed ink) to the shared gesture
   controller and suppress double-tap for Pen/Eraser; do not depend on browser
   `pointercancel`. Verify the same two-finger/pen/touch trace on WebKitGTK and Android
   (inherited upstream/out-of-scope); those platforms and the Tauri WebView2 host were not measured in this 2026-12-16 spike.

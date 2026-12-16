# Reflow Geometric Zoom Design

Date: 2026-12-16

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/reflow-geometric-zoom/`

## Context

Reflow reader Layout Zoom currently combines with `fontSize` into an effective typography scale:

```text
effectiveFontSize = fontSize * (zoom / 100)
measureCap = max(480, effectiveFontSize * 40)
```

That makes Layout Zoom a second reflow typography control. When `measureCap` crosses a viewport
or columnization threshold (observed around 140%-150% for font size 18), paginator changes column
width or column count, text rewraps, and v2 text/block/box/section anchors re-resolve against the
new layout. A Zoom-only change can therefore deform freehand ink even though the anchor schema is
correct.

The target behavior is the one used by fixed-layout readers and digital-ink apps: Type -> Size
continues to control reflow typography, while Layout Zoom becomes one geometric view transform
shared by text, ink, highlights, selection, and other overlays. Magnifying the page must not
change typography, measure cap, line breaks, pagination, or base anchor geometry.

## Scope

Confirmed scope from the OpenSpec change:

- Reflowable books (EPUB/MOBI/AZW/AZW3/FB2) and synthetic RSS EPUB articles rendered through the
  standard foliate engine use the same geometric Layout Zoom contract.
- Type -> Size remains font-size-only reflow typography:
  `measureCap = max(480, fontSize * 40)` pixels.
- Layout Zoom scales the complete reflow stage geometrically by `scale = zoomPercent / 100`.
- Zoomed Paged/Scroll content supports two-axis panning/scrolling, pen/eraser tools, selection,
  links, popovers, navigation, progress, TTS, and Media Overlay behavior.
- Existing persisted `fontSize`/`zoom` fields, ranges, flow clamps, presets, and existing zoom
  entry points stay. No new desktop Ctrl/Command+wheel, trackpad pinch, or keyboard zoom shortcut
  is added.
- Supported fixed-layout PDF, CBZ/CBR, and comic-strip paths keep their existing zoom/CSS/page-ink
  behavior. Pre-paginated EPUB is not reclassified as supported fixed layout and keeps its existing
  documented limitation.
- No settings schema, v1/v2 ink payload/anchor schema, sync/backup format, or migration changes.

## Non-Goals

- No new Type -> Size behavior, font-size ranges, line-height/theme/margin changes, or layout
  selection rules.
- No redesign or removal of the Layout Zoom control; only its semantics and helper copy change.
- No v1 ink migration, v2 anchor/schema change, or settings migration.
- No fixed-layout PDF/CBZ/CBR zoom or page-ink changes.
- No support claim for pre-paginated EPUB beyond its current documented limitation.
- No change to ink sampling limits, color/width levels, undo/history, or drawing quality.

## Canonical Terms

- `fontSize`: base reflow font size in CSS pixels (`readerSettings.fontSize`, default 18).
- `zoomPercent`: persisted Layout Zoom percentage (`readerSettings.zoom`, 100 = 100%).
- `viewScale`: geometric stage scale `zoomPercent / 100`.
- `logical/base content space`: CSS pixels inside the section iframe, paginator logical page
  geometry, overlay SVG user units, and stored v2 anchors.
- `visual/viewport space`: reader viewport CSS pixels after the stage transform, used by outer
  scroll/pan offsets and parent-document hit testing.
- `stage`: the scaled content container shared by the section iframe and all content overlays.
- `measureCap`: logical reflow `max-inline-size`, `max(480, fontSize * 40)`.
- `panOffset`: Paged per-page visual pan offset, orthogonal to paginator page offset.
- `transient content-anchored overlay`: selection actions, dictionary, highlight color picker, note
  editor, footnote popover, and equivalent popovers; docked panels are not transient overlays.

## Architecture and Module Boundaries

### 1. Typography and view scale are separate

- `src/features/reader/lib/reader-typography.ts` (and callers) owns base reflow typography only:
  `fontSize`, measure cap, generated CSS, inline section root font-size, base ink width
  `fontSize / 18`, and base scroll step.
- A separate view-scale helper owns scale sanitization, scaled footprint, focal-point offset math,
  clamping, position-retention conversion, and eraser tolerance scaling.
- `foliate-styles.ts` / `foliate-engine.ts` no longer multiply Layout Zoom into reflow font-size,
  CSS, measure cap, ink width, or scroll step. Fixed-layout branches keep their existing `zoom`
  attribute/CSS behavior.
- Existing persisted zoom values feed `viewScale`; flow clamps remain owned by the existing UI and
  engine clamp paths.

### 2. Runtime-owned stage scaling inside the paginator

The reflow paginator owns the geometric stage inside its closed shadow tree:

```text
#container (unscaled logical viewport / scroll or clip owner)
  +-- geometric scale layer (scale(s), no transition)
        +-- Paged pan layer (visual pan offset, or composed with page movement)
              +-- #view.element (existing translate3d page offset + 0.3s page transition)
                    +-- section iframe + overlay SVG
```

- Keep `#container` unscaled so paginator measurements stay logical.
- Insert a dedicated scale layer around the content stage. At `scale === 1`, apply no new scale
  transform, `will-change`, or layer promotion; existing paginator `translate3d` page positioning
  and page transition remain unchanged.
- Keep `#view.element` page translation and transition in logical units. Page transitions animate
  under the scale layer and visually scale; Zoom scale changes apply immediately without inheriting
  the 0.3s page transition.
- Paged pan offsets use a separate layer/composition and never overwrite scale or page translate.
- Insulate logical viewport measurements from scrollbar gutters/overlay appearance so 100% <-> 150%
  scrollbar changes do not change logical dimensions or trigger reflow.
- In Paged mode, show visible two-axis pan scrollbars/controls outside the scaled logical stage
  only when the page overflows; hide them at fit. Their presence never enters base layout.
- Preserve stage lifecycle when paginator replaces `#view.element` for a new section/chapter:
  reuse/reapply the scale layer before the new iframe/overlay is appended and painted. Scale,
  page/pan offsets, and overlay mapping apply from the first frame across Paged chapter turns,
  cross-chapter navigation, and Scroll section transitions.
- Attach geometric scaling only to the reflow paginator renderer; never to PDF/CBZ/CBR,
  comic-strip, or `foliate-fxl`/pre-paginated EPUB renderers.
- Runtime changes live in `src/features/reader/foliate-js-runtime/` and matching
  `scripts/patches/`; never edit the vendored `foliate-js` submodule. Refresh patches with
  `bash scripts/sync-foliate-js.sh --refresh-patches`; verify with `pnpm foliate:check`.

### 3. Logical paginator measurement and navigation

Update the runtime wrapper so all paginator geometry uses logical units or converts through
`viewScale` exactly once:

- columnization, column width, page dimensions, `start`/`end`/`viewSize`, anchor-to-offset
  navigation, progress fractions, page/scroll edge checks;
- existing touch swipe thresholds/velocities (`size * 0.2`, `screenX/Y`) become scale-aware;
- preserve `#rtl`/`#vertical` `scrollProp`/`sideProp` axis behavior and negative RTL offsets;
- preserve single, double-spread, mobile single-column, RTL horizontal, and vertical writing
  layouts; double spread is one page/pan unit;
- Section replacement reuses stage lifecycle without 100% flash, offset jump, overlay drift, or
  duplicate anchor resolution;
- Empty/zero-size sections, failed section loads, and error fallbacks keep finite
  scale/footprint/focal/pan/scroll/clamp/transform values and remain recoverable when a valid
  section loads.

### 4. Two coordinate spaces

Base content space contains iframe CSS pixels, paginator logical geometry, overlay SVG user units,
and stored v2 anchors. Visual viewport space contains transformed rects and outer scroll/pan
offsets. Crossing the boundary uses one conversion helper:

```text
visual = stageOrigin + (localFrameOffset + localRect) * scale
```

- In-flow content and overlays stay in base space and scale together.
- Pointer events inside the iframe are expected to be iframe-local base CSS pixels; the real
  WebView spike confirms WebView2/WebKitGTK behavior. If an engine reports visual coordinates,
  convert once at the boundary.
- Normalize every rect-crossing consumer: `computeInkOverlayOffset`/`inkOverlayContextFor`, ink
  hit testing, eraser tolerance, selection overlay, popovers, links/footnotes, search highlight/
  scroll, and all paginator scroll/page calculations.
- Fix existing mixed-space sites that add iframe-local `Range`/client rects to transformed
  `frameElement.getBoundingClientRect()` origins (`useReaderAnnotationsAndDictionary`,
  `foliate-selection` synthetic events).
- Eraser hit tolerance stays constant on screen: base tolerance = `visualTolerance / scale`.
- Stroke width in base overlay pixels is `fontSize / 18` scaled by width level; stage transform
  supplies `zoomPercent / 100` once to both path and width.
- RTL/vertical axis mapping uses paginator `scrollProp`/`sideProp`; helpers never assume LTR
  horizontal axes.

### 5. Shared gesture controller and input precedence

Touch events inside the iframe are scoped to that document. The runtime/paginator owns one shared
gesture controller inside the iframe boundary and exposes final Zoom/pan state through callbacks
to the outer settings path. `ReaderViewport`, existing paginator touch handling, and ink
interaction delegate/coordinate rather than handling the same gesture twice.

- **Paged**:
  - wheel/trackpad pans current page in both axes; visible pan scrollbars/controls are draggable
    when overflowing;
  - mouse drag selects text, not pan;
  - touch one-finger drag pans; at pan boundary, continued horizontal drag turns page in book
    direction;
  - edge buttons, Arrow/PageUp/PageDown/Space keep page navigation;
  - `Shift+Arrow` pans by a bounded step without changing page;
  - normal reading mode supports pinch and double-tap zoom (pinch midpoint / tap point focal);
  - Pen/Eraser suppresses double-tap zoom (pinch/settings still zoom);
  - mouse/pen selection drag at viewport edge auto-pans while pan room remains, then uses existing
    page-turn at boundary; touch selection handles may auto-pan but never auto-turn; 100% behavior
    unchanged.
- **Scroll**:
  - wheel/trackpad, one-finger touch, and `Shift+Arrow` pan both axes; remove `pan-y`-only
    touch-action blocking;
  - app-owned pinch zoom around midpoint; coordinate with native scroll/`touch-action` so gestures
    do not cancel each other.
- **Keyboard**:
  - one keyboard path owns `Shift+Arrow` panning across outer viewport/iframe boundary;
  - applies only with non-editing reader focus outside input/textarea/contenteditable and no
    active text-selection extension;
  - native iframe `Shift+Arrow` selection extension wins without `preventDefault`/panning;
  - update `docs/keyboard-shortcuts.md` and help.
- **Pen/Eraser**:
  - wheel/trackpad and two-finger touch pan; two-finger pinch zooms; single pointer draws/erases;
  - second finger cancels unfinished gesture/preview with no committed ink;
  - no desktop zoom shortcut additions.
- **Overlays**:
  - starting zoom/pan closes all transient content-anchored overlays (selection actions,
    dictionary, highlight color picker, note editor, footnote popover, equivalents), including
    custom pan without native window scroll events;
  - TOC, search, settings, annotations/Ink docked panels remain open and functional.

### 6. Focal, position retention, and invariants

- Settings/preset zoom anchors viewport center; pinch anchors midpoint; double-tap anchors tap
  point. Offsets clamp to valid bounds.
- Persisted zoom entry remains authoritative; live gesture frames update stage visually, final
  value coalesces/persists.
- Non-Zoom reflow changes (font size, line height, margin, layout mode single/double/auto/mobile,
  style, window size):
  - preserve current reading anchor as far as new layout allows;
  - Paged reset pan to new anchored page base origin and clamp;
  - Scroll preserve top-visible anchor and clamp to new scaled extent;
  - flow switch/clamp uses existing Zoom clamp first, then relocates/clamps once.
- Initial open at persisted Zoom applies scale before first navigation/paint, restores saved CFI
  visibly at scale, has no 100% flash/extra reflow/duplicate resolve; invalid/missing/unresolvable
  saved location falls back to start at current Zoom.
- Zoom-only and page-pan are view-only for reading location:
  - no relocate/location callback, CFI/page/progress/bookmark/TTS-start change;
  - no invalidation of resolved v2 ink caches, `InkAnchorCache`, or `lastLocation`;
  - remove old `zoom -> ink cache invalidation` path;
  - Scroll progress/location follows reading-axis motion only; cross-axis pan is view-only.
- TTS/Media Overlay visible text uses logical page/content range, not panned viewport slice;
  auto-scroll converts active range through scale to keep highlight visible.
- Navigation targets (TOC, bookmarks, text/Ink annotations, internal links, footnote/endnote/return
  links, search, progress scrub/restore, TTS/Media Overlay auto-scroll) resolve in base geometry
  and land visibly at any Zoom; progress fractions use base geometry.
- UI: reflow Zoom settings include concise visible/accessibility copy that Layout Zoom magnifies
  the page without changing line breaks/pagination; control names/ranges/presets and fixed-layout
  message stay unchanged.

## Error Handling and Recovery

- Missing/invalid/unresolvable saved location at initial open falls back to book start while
  retaining persisted Zoom and valid clamped offsets.
- Empty/zero-size sections, failed section loads, and error fallbacks: scale, footprint, focal,
  pan/scroll offsets, and transforms stay finite (no NaN/Infinity); existing fallback/error UI is
  shown; loading/retrying a valid section restores normal scaled state.
- Flow clamps (e.g. Scroll 50% -> Paged 100%) apply existing rules once before any relocation.
- Platform/host limitations (Windows native E2E, Linux WebKitGTK E2E, Android emulator/device) are
  recorded explicitly; Android verification is a pre-release gate, not silently assumed.

## Verification Strategy

- **Pure unit tests**: base typography/measure cap, view-scale math, scaled footprint, focal math
  (center/pinch/double-tap), offset/clamp/position retention, flow clamp, keyboard pan step, eraser
  tolerance division, base/visual conversion.
- **Engine/runtime tests**: Zoom-only no font-size/measure-cap/CSS change; no pagination/anchor
  resolution/cache/lastLocation invalidation/relocate callback; one settled font-size resolve at
  non-100%; 100% identity no-new-layer path preserving existing page translate; scale/translate/pan
  layering and page-turn animation; scrollbar-gutter stability; Paged pan scrollbar visibility;
  layout variants and RTL/vertical axes; initial open Paged 150/Scroll 50 and fallback; section
  replacement cross-chapter/scroll; layout-mode switch position retention; synthetic RSS EPUB
  forced Scroll; empty/zero-size/load-failure outliers; fixed-layout exclusion.
- **Input/popover tests**: shared gesture controller single ownership/double-tap scaling/cancel on
  second finger; Pen/Eraser double-tap suppressed/pinch works; selection edge auto-pan/turn and
  touch no-auto-turn; Shift+Arrow focus/selection/editable priority; transient popovers close,
  docked panels stay; ReaderSettings helper/aria copy.
- **Navigation/cache tests**: TOC/bookmarks/annotations/links/footnotes/search/progress/TTS/media
  targets visible at 150%, progress base geometry, view-only pan, cache/lastLocation invariants.
- **Real-WebView spike**: WebView2 + WebKitGTK probe for iframe-local coordinates/Range/popover
  alignment, fractional-scale crispness, 100% identity, transform animation layering,
  scrollbar-gutter behavior, Paged scrollbar visibility, RTL/vertical/spread variants, shared
  iframe gesture ownership/touch-action cancellation, empty/failed-section resilience.
  Baseline p95 frame time, memory, DOM/listener/layer counts **after warm-up**, then multiple
  stable-interval cycles of 150%-200% zoom/pan and flow switches; judge sustained monotonic trend
  and long-frame stalls rather than first/last samples or warm-up growth.
- **Real-app E2E (Linux WebKitGTK)**: replace old Zoom-equals-font-size assertions in
  `e2e/specs/reflow-ink-scaling.test.mjs`; add 140% -> 150% no-reflow/no-deformation, drawing at
  150%, erasing/constant tolerance, 100% identity, initial open saved Zoom/location, chapter
  transitions, layout-mode switch, layering/page animation, scrollbar gutter/Paged pan scrollbars,
  selection/popovers/link/footnote/navigation, selection edge, Pen/Eraser multi-touch and
  double-tap suppression, persistence/flow clamp, synthetic RSS smoke where fixtures exist.
- **Android pre-release verification**: device/emulator smoke+performance for 100% clarity,
  150%-200% touch pan/pinch, Pen/Eraser two-finger cancel, selection handles/popovers,
  scrollbars/edge gestures, initial open/restore, invalid-section fallback, long-chapter scroll
  baseline; record results or mark release blocker.
- **Repository gates**: existing Rust/TS/design/build/test/foliate/OpenSpec strict gates; update
  active docs including `docs/user/reading.md`, `docs/user/highlights-and-notes.md`,
  `docs/keyboard-shortcuts.md`, `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`,
  `docs/testing-e2e.md`, `CHANGELOG.md`; leave superseded historical
  `docs/superpowers/specs|plans/2026-12-16-reflow-zoom-effective-font-scale*` unchanged. Update
  main `reader-typography`/`reflow-ink-anchoring` Purposes directly during apply/archive per
  OpenSpec guidance.

## Migration and Rollback

No settings or persisted-data migration is required. `fontSize` and `zoom` keep field names,
ranges, defaults, sync/backup representations, and stored values. Only runtime interpretation of
`zoom` changes from typography multiplier to geometric view scale. Deploy code, runtime patches,
tests, and docs together; rollback is safe because both old and new builds read the same persisted
formats. Android device/emulator verification and Linux E2E must pass before release/tagging.

## Implementation Risks / Spike Questions

The product contract is settled; implementation details that depend on real WebViews remain for
the first spike/tasks:

- Exact scale-wrapper DOM ownership/compositing origin and observed iframe pointer/Range
  coordinates on WebView2/WebKitGTK.
- Concrete post-warm-up performance baselines and sampling durations/cycle counts per platform.
- Availability of Android hardware/emulator and any platform-specific touch/edge-gesture limitation.
- Direct update of existing OpenSpec main-spec Purposes during apply/archive.

## Mapping to OpenSpec Change

- Change proposal/design/specs/tasks: `openspec/changes/reflow-geometric-zoom/`
- New capability: `reflow-geometric-zoom`
- Modified capabilities: `reader-typography`, `reflow-ink-anchoring`
- Existing superseded design/plan (do not rewrite): `docs/superpowers/specs/2026-12-16-reflow-zoom-effective-font-scale-design.md`,
  `docs/superpowers/plans/2026-12-16-reflow-zoom-effective-font-scale.md`

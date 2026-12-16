# Spec Delta

## Purpose

Defines geometric Layout Zoom for reflowable reading stages so magnifying text also magnifies its
ink and overlays without changing reflow typography, line breaks, pagination, or anchor geometry.

## ADDED Requirements

### Requirement: Zoom scales the stage without reflowing
In reflowable reading, Layout Zoom SHALL geometrically scale the complete reading stage without
contributing to font size, generated CSS, measure cap, line wrapping, pagination, column
selection, or v2 anchor resolution. Changing Zoom alone SHALL leave base layout geometry unchanged
while scaling its rendered geometry by `zoomPercent / 100`.

#### Scenario: Zoom change preserves base layout
- **WHEN** a reflow reader at font size 18 changes Layout Zoom from 100% to 140% and then 150%
- **THEN** the base font size stays 18px, the measure cap stays 720px, and base line breaks, column widths, pagination, and anchor geometry are identical while rendered geometry scales to 1.4x and 1.5x

#### Scenario: Crossing 140% to 150% does not reflow or deform ink
- **WHEN** visible reflow ink is shown at 140% and the reader changes Layout Zoom to 150%
- **THEN** no text rewrap, column-count change, or anchor re-resolution occurs and every stroke keeps its shape and position relative to the same glyphs while both scale together

#### Scenario: Font-size change still reflows independently of Zoom
- **WHEN** a reflow reader at 150% Zoom changes font size from 18 to 27
- **THEN** base typography and measure cap update for font size 27 only once and layout reflows, while the stage remains scaled by 1.5x without applying Zoom to font size again

#### Scenario: Fixed-layout zoom remains independent
- **WHEN** a fixed-layout format (PDF or CBZ/CBR comic) changes zoom
- **THEN** its existing zoom-attribute, CSS, page-layout, and page-ink coordinate behavior is unchanged

#### Scenario: 100% Zoom uses the identity rendering path
- **WHEN** a reflow reader is at 100% Zoom
- **THEN** no new geometric scale transform, `will-change`, or extra compositing-layer promotion is applied, while existing paginator page-translate positioning remains unchanged, and base layout, rendered pixels, hit testing, and ink/overlay rendering remain identical to the pre-change 100% state

#### Scenario: Scrollbar appearance does not change logical viewport layout
- **WHEN** a scroll reader changes from 100% to 150% Zoom and horizontal/vertical scrollbars appear or disappear
- **THEN** logical viewport width/height, columnization, line breaks, and pagination stay unchanged because the logical viewport is insulated from scrollbar gutters/overlay appearance

### Requirement: Layout variants and writing directions remain invariant
Geometric Layout Zoom SHALL preserve existing reflow layout selection and writing direction: single,
double-page spread, mobile single-column, RTL horizontal, and vertical-rl/vertical-lr layouts keep
their column/spread structure and reading direction. A paged double spread SHALL behave as one
page/pan unit, and pan/page/scroll axes SHALL follow the book's writing direction.

#### Scenario: Single, double, and mobile layouts keep their structure
- **WHEN** a reflow reader in single, double-spread, or mobile single-column layout changes Layout Zoom
- **THEN** the same layout variant, column structure, and spacing rules remain in effect and only the geometric stage scale changes

#### Scenario: Double spread pans and turns as one page unit
- **WHEN** a paged double-spread reader at 150% Zoom pans to page corners and navigates to the next or previous page
- **THEN** the two-column spread remains a single page/pan unit, all corners of the spread are reachable, and page navigation advances the spread without reflowing it into another column count

#### Scenario: RTL and vertical writing directions stay correct
- **WHEN** a reflow book with RTL horizontal or vertical-rl/vertical-lr writing changes Layout Zoom and pans or turns pages
- **THEN** the writing direction, scroll axis mapping, pan direction, page-turn direction, and overflow boundaries follow the existing book direction rather than being treated as LTR horizontal content

### Requirement: Text and overlays share one stage transform
Rendered text, ink, highlights, selection, and search overlays SHALL share one geometric stage
transform so they remain aligned at every reflow Zoom. Reflow ink base width SHALL follow the
font-size content scale, and geometric Zoom SHALL scale ink path and width once with the stage.

#### Scenario: Zoom magnifies text and ink together
- **WHEN** a reflow reader changes Layout Zoom with visible v2 ink, highlights, and selection
- **THEN** text, ink paths, ink widths, highlights, and selection all scale by the same factor in the same frame without one layer lagging or double-scaling

#### Scenario: Zoom-only updates avoid re-resolution work
- **WHEN** only Layout Zoom changes for a live reflow reader
- **THEN** the reader updates the stage transform and viewport extent without regenerating typography CSS, columnizing, resolving v2 anchors, or redrawing ink

#### Scenario: Font-size resolution still redraws settled ink
- **WHEN** the user changes reflow font size while Zoom is not 100%
- **THEN** visible strokes resolve once against the new base layout and redraw at their anchored positions under the unchanged stage transform

### Requirement: Zoomed reflow content pans and scrolls in both axes
At reflow Zoom above 100%, scaled content SHALL be reachable by panning or scrolling in both axes.
Paged mode SHALL pan the current page with explicit precedence between panning, selection, page
navigation, keyboard pan, and gestures; scroll mode SHALL expose two-axis scrolling matching the
scaled content. Content that fits SHALL be centered without clipping.

#### Scenario: Paged zoom pans the current page and still turns pages
- **WHEN** a paged reflow reader is at 150% Zoom and the user scrolls or drags to each corner of the current page and then requests the next or previous page
- **THEN** all four corners of the scaled page are reachable, page navigation changes the underlying page, and the new page starts from a valid clamped offset

#### Scenario: Paged zoom exposes pan scrollbars only when the page overflows
- **WHEN** a paged reflow reader changes Zoom between a fit state and a state where the page overflows the viewport
- **THEN** two-axis pan scrollbars/controls are visible and draggable outside the scaled logical stage when overflowing, hidden when the page fits, and their presence never changes logical layout dimensions

#### Scenario: Page-turn animation composes with geometric scale without animating Zoom
- **WHEN** a paged reader at 150% Zoom turns a page and then rapidly changes Layout Zoom
- **THEN** the page-turn transition animates the logical page offset inside the scale layer and appears scaled by 1.5x, while Zoom scale changes apply immediately without inheriting the page-turn transition

#### Scenario: Paged input precedence keeps pan, selection, and navigation distinct
- **WHEN** a paged reader is zoomed above 100% and the user uses wheel/trackpad, mouse drag, touch one-finger drag, edge buttons, or keyboard navigation
- **THEN** wheel/trackpad and touch one-finger drag pan the current page, mouse drag selects text instead of panning, touch horizontal drag past a pan boundary turns the page, and edge buttons plus Arrow/PageUp/PageDown/Space navigation still turn pages

#### Scenario: Keyboard pan reaches off-screen content without changing pages
- **WHEN** a paged or scroll reflow reader is zoomed above 100% and the user presses `Shift+Arrow` keys with non-editing reader focus and no active text-selection extension
- **THEN** the current page pan offset or scroll viewport moves by a bounded step in the requested direction, while Arrow/PageUp/PageDown/Space keep their existing page-navigation behavior

#### Scenario: Touch gestures inside the iframe execute once
- **WHEN** a touch gesture starts on text or ink inside a zoomed reflow iframe
- **THEN** the shared gesture path handles pan, pinch, double-tap, page-turn, selection, or drawing intent exactly once without duplicate page turns, stray strokes, or competing outer/inner handlers

### Requirement: Zoomed selection drags auto-pan before page turns
At Paged Zoom above 100%, a mouse/pen selection drag reaching a viewport edge SHALL auto-pan the
current page while pan room remains and only use existing page-turn behavior at the pan boundary.
Touch selection handles MAY auto-pan but SHALL NOT auto-turn pages; 100% unzoomed selection
behavior SHALL remain unchanged.

#### Scenario: Selection drag auto-pans before turning pages
- **WHEN** a paged reader is zoomed above 100% and a mouse/pen selection drag reaches a viewport edge while the current page still has pan room
- **THEN** the current page auto-pans toward that edge to reveal more content, and only uses the existing page-turn behavior once the pan boundary is reached

#### Scenario: Touch selection handles auto-pan without auto page turns
- **WHEN** the user drags a touch selection handle toward a viewport edge on a zoomed paged page
- **THEN** the page may auto-pan to reveal content, but selection alone never triggers a page turn; at 100% with no overflow, existing selection-edge behavior is unchanged

### Requirement: Keyboard panning respects focus and native text selection
`Shift+Arrow` panning SHALL be handled by one keyboard path and SHALL apply only when the reader
view has focus outside inputs, textareas, contenteditable elements, and active text-selection
extension. Native iframe `Shift+Arrow` selection extension SHALL win without the pan handler
preventing default or moving the viewport.

#### Scenario: Keyboard pan yields to editable fields
- **WHEN** focus is inside an input, textarea, or contenteditable element and the user presses `Shift+Arrow`
- **THEN** native editing/selection behavior runs and the reader viewport does not pan

#### Scenario: Shift+Arrow selection extension wins inside the iframe
- **WHEN** text in the iframe is selected or being extended with `Shift+Arrow`
- **THEN** the native text selection extends without being prevented or moved, and no page/scroll pan is triggered

#### Scenario: Single keyboard path owns panning
- **WHEN** the reader viewport has non-editing focus at non-100% Zoom and `Shift+Arrow` is pressed
- **THEN** exactly one handler performs the bounded pan with no duplicate movement from outer and iframe listeners

#### Scenario: Scroll zoom exposes the full scaled content extent
- **WHEN** a scroll reflow reader is at 150% Zoom and scrolls to the right and bottom edges
- **THEN** horizontal and vertical scroll ranges match the scaled content footprint, the last line remains reachable, and trailing content is not clipped

#### Scenario: Scroll touch and wheel panning coexist with app pinch zoom
- **WHEN** a scroll reflow reader is zoomed above 100% and the user scrolls with wheel/trackpad or one-finger touch or pinches with two fingers
- **THEN** wheel/trackpad and one-finger touch pan both axes without a horizontal-scroll block, while two-finger pinch updates app Zoom around the pinch midpoint instead of browser page zoom

#### Scenario: Zoom below 100% fits and centers content width
- **WHEN** a scroll reflow reader is at 50% Zoom
- **THEN** the scaled stage width fits and is centered in the reader viewport, vertical scrolling remains available for content taller than the viewport, and surrounding background is shown without a horizontal scrollbar

#### Scenario: Window resize keeps the scaled stage fitted
- **WHEN** the reader window is resized while reflow Zoom is 150% or 50%
- **THEN** base layout reflows for the new logical viewport size once and the scaled footprint, scroll extents, and clamped offsets update for the new size without changing persisted Zoom

### Requirement: Section replacement preserves the scaled stage lifecycle
When paginator replaces the section view for a new chapter or section (page turn, cross-chapter
navigation, or scroll section transition), the new iframe and overlays SHALL mount inside the
active scale/translate/pan stage from their first rendered frame. Slice changes SHALL preserve
scale, page/pan state, overlay alignment, and avoid duplicate anchor resolution.

#### Scenario: Paged chapter turn keeps scale and offset without a 100% flash
- **WHEN** a paged reader at 150% or 200% Zoom turns to the next or previous chapter
- **THEN** the new chapter's iframe/overlay appears scaled and positioned from the first painted frame with valid page offset, no 100% flash, no offset jump, aligned ink/selection overlays, and no duplicate anchor resolution

#### Scenario: Cross-chapter navigation keeps scaled positioning
- **WHEN** the user jumps via TOC, bookmark, text/Ink annotation, internal link, or search to a target in another section while zoomed above 100%
- **THEN** the new section mounts inside the same active stage, the target is visible at the current scale, and overlay coordinates resolve once against the new section

#### Scenario: Scroll section transition keeps scaled content and overlays aligned
- **WHEN** a scroll reader at non-100% Zoom moves into a newly loaded section
- **THEN** the new section appears inside the scaled stage from its first frame with matching scroll extent and aligned ink/highlight overlays, without a 100% flash or duplicate resolution

### Requirement: Zoom changes preserve focal content and apply clamps once
Settings and preset Zoom changes SHALL keep the content point at the reader viewport center fixed;
pinch Zoom SHALL keep the gesture focal content fixed, and double-tap Zoom SHALL anchor at the
tapped content point. Zoom SHALL remain clamped by the existing flow and range limits and be
applied to the stage exactly once.

#### Scenario: Slider or preset zoom preserves the viewport center
- **WHEN** the user changes Layout Zoom from 100% to 150% through settings or a preset while the viewport is panned within a page
- **THEN** the content at the viewport center stays at the viewport center after scaling as far as scroll bounds allow

#### Scenario: Pinch zoom preserves the gesture focal point
- **WHEN** the user pinches at a point in a reflow reader
- **THEN** the content under the pinch midpoint stays under that midpoint as the stage scale updates, subject to scroll bounds

#### Scenario: Double-tap zoom anchors at the tapped point
- **WHEN** the user double-taps a text location in a reflow reader
- **THEN** the tapped content point stays under the tap position while Zoom toggles between 100% and the previous non-default Zoom, subject to bounds and existing clamping

#### Scenario: Flow clamp transforms the stage once
- **WHEN** a scroll reader at 50% Zoom switches to paged mode and the existing minimum Zoom clamp applies 100%
- **THEN** persisted Zoom clamps to 100%, the stage transform becomes 1.0x, and no typography or ink-scale formula is applied

#### Scenario: Zoom bounds clamp at both extremes
- **WHEN** the user requests a Zoom below the flow minimum or above the existing maximum through the slider, preset, pinch, or programmatic setting
- **THEN** Zoom and stage scale are clamped to the existing limits with valid finite transform and scroll bounds

### Requirement: Reflow changes preserve reading position at non-100% Zoom
When Zoom is not 100%, font-size, line-height, margin, layout mode (single/double/auto/mobile),
style, window-size, or flow changes SHALL preserve the current reading anchor as far as the new
layout allows. Paged mode SHALL reset per-page pan to the anchored page's base origin and clamp;
scroll mode SHALL preserve the top-visible anchor and clamp to the new scaled extent. Flow
switches SHALL apply existing Zoom clamps first.

#### Scenario: Font-size reflow preserves the reading anchor and resets page pan safely
- **WHEN** the user changes font size, line height, or margins while paged Zoom is 150% and the current page is panned away from its origin
- **THEN** the reader keeps the current reading anchor/page position as far as the new pagination allows, resets the new page pan to its base origin, and clamps all offsets to valid bounds

#### Scenario: Scroll reflow preserves the visible reading anchor
- **WHEN** the window resizes or base layout styles change while scroll Zoom is 150% and the user is partway through the document
- **THEN** the top-visible reading anchor remains visible after reflow as far as possible and the scroll offsets clamp to the new scaled extent without changing persisted Zoom

#### Scenario: Flow switch clamps and relocates once
- **WHEN** the user switches flow or the existing flow clamp changes Zoom while zoomed
- **THEN** the final clamped Zoom is the only scale applied and the current reading target is relocated and clamped once under that final scale

#### Scenario: Layout-mode switch preserves anchor and resets paged pan
- **WHEN** the user switches between single, double, auto, or mobile single layout while Zoom is not 100% and the page is panned
- **THEN** the current reading anchor is preserved as far as the new pagination allows, Paged pan resets to the new anchored page's base origin, Scroll offsets clamp to the new scaled extent, Zoom stays unchanged, and ink resolves once if base layout changed

### Requirement: Pen and Eraser remain usable while zoomed
At any reflow Zoom, Pen and Eraser tools SHALL remain usable without leaving the tool:
wheel/trackpad and two-finger touch SHALL pan, two-finger pinch SHALL zoom, single-pointer input
SHALL draw or erase, and a second finger SHALL cancel an unfinished gesture without committed ink.
Starting a zoom or pan SHALL close transient content-anchored overlays (including the footnote
popover) while docked panels remain open.

#### Scenario: Two-finger pan and pinch work in Pen or Eraser mode
- **WHEN** Pen or Eraser is active at Zoom above 100% and the user pans with wheel/trackpad or two-finger touch or pinches with two fingers
- **THEN** the zoomed stage pans or scales around the gesture focal point without switching tools or creating a stroke

#### Scenario: Second finger cancels an unfinished stroke
- **WHEN** a single-pointer stroke or eraser gesture is in progress and a second finger touches the reader
- **THEN** the unfinished gesture and preview are cancelled, no ink is committed or removed, and the multi-touch pan/pinch is not interpreted as drawing

#### Scenario: Single pointer still draws and erases at zoom
- **WHEN** Pen or Eraser is active at non-100% Zoom and the user draws or erases with one pointer
- **THEN** the gesture commits or erases at the visually indicated scaled content location

#### Scenario: Transient content-anchored popovers close when zoom or pan starts
- **WHEN** a selection action, dictionary lookup, highlight color picker, note editor, footnote popover, or equivalent transient content-anchored overlay is open and the user starts a zoom or pan gesture
- **THEN** the transient overlay closes cleanly instead of floating over moved content, including when pan is implemented without a native window scroll event

#### Scenario: Docked panels remain open after zoom or pan
- **WHEN** the TOC, search, settings, annotation, or Ink panel is open and the user zooms or pans the reading stage
- **THEN** the docked panel remains open and continues to resolve navigation or settings actions against the current base content and stage scale

### Requirement: Pen and Eraser modes suppress double-tap zoom
While Pen or Eraser is active, double-tap SHALL NOT trigger Zoom so single-pointer tap drawing or
erasing is not delayed or competed with. Two-finger pinch and settings Zoom SHALL remain available.

#### Scenario: Pen or Eraser suppresses double-tap zoom
- **WHEN** Pen or Eraser is active and the user double-taps the reading content
- **THEN** double-tap zoom does not trigger and tap drawing/erasing is not delayed by zoom detection, while two-finger pinch and the settings Zoom controls still zoom normally

### Requirement: Zoomed interactions resolve in base content coordinates
At any reflow Zoom, pointer input SHALL resolve in base content coordinates. Drawing SHALL store
equivalent v2 anchors for the same text point as at 100% Zoom, and erasing, selection, links,
search highlights, and anchored popovers SHALL hit and position against the visually scaled
content. Eraser tolerance SHALL stay constant on screen by dividing base tolerance by view scale.

#### Scenario: Drawing at zoom stores equivalent base anchors
- **WHEN** the user draws the same stroke over the same text passage at 100% and 150% Zoom
- **THEN** both strokes store equivalent v2 text/block/box/section anchors within sampling precision, and the 150% stroke displays magnified with the passage

#### Scenario: Eraser hits scaled strokes with constant screen tolerance
- **WHEN** the user erases a visible reflow stroke at 100% and at 200% Zoom
- **THEN** hit testing uses base content coordinates with base tolerance divided by view scale, the cursor hits where the stroke appears, the visual hit tolerance does not grow with Zoom, and the intended whole stroke is removed

#### Scenario: Selection, links, and search overlays align
- **WHEN** the user selects text, opens a dictionary/action popover, activates a link, navigates to a search result, or moves content under a transformed stage
- **THEN** selection rectangles, search highlights, hit targets, and popover placement align with the visually scaled glyphs and controls using base-to-visual conversion

#### Scenario: Iframe-local geometry combines with the transformed frame origin correctly
- **WHEN** selection or overlay code combines iframe-local text rects with the iframe's transformed visual origin at non-100% Zoom
- **THEN** local offsets are multiplied by the active stage scale exactly once so overlays and popovers do not drift or clip

### Requirement: Initial open applies persisted Zoom before first paint
When a reflow book opens with persisted non-100% Zoom, the geometric scale SHALL be active before
first navigation and first visible paint. The restored CFI/location SHALL be visible at that
scale without a 100% flash, extra reflow, or anchor re-resolution; missing/invalid locations SHALL
fall back to the book start while retaining persisted Zoom.

#### Scenario: Opening a paged book at 150% shows the saved location at scale
- **WHEN** a reflow book with persisted 150% Zoom and a saved CFI opens at that location
- **THEN** the stage is already at 1.5x before the first navigation/paint, the saved target is visible in the viewport, no 100% frame flashes, and no extra pagination or anchor re-resolution occurs

#### Scenario: Opening a scroll book at 50% restores or falls back correctly
- **WHEN** a reflow book with persisted 50% Zoom opens with a valid saved location, and separately with a missing, invalid, or DOM-unresolvable location
- **THEN** the valid location is visible in the centered 50% stage, while an unusable location falls back to the start with the 50% scale and clamped offsets still applied

### Requirement: Page-internal pan is view-only for reading location
Paged page pan and `Shift+Arrow` within a page SHALL be view-only and SHALL NOT change current
page, progress fraction, saved CFI/location, bookmark target, TTS start page, or annotation
targets. Scroll progress SHALL follow movement along the reading axis only; cross-axis pan SHALL
be view-only. TTS/Media Overlay visible text SHALL use the logical page/content range under Zoom.

#### Scenario: Paged pan does not change reading location or progress
- **WHEN** a paged reader at 150% pans within a page using scroll, touch, scrollbars, or `Shift+Arrow`
- **THEN** current page, progress fraction, saved CFI/location, bookmark target, TTS start page, and annotation targets remain unchanged until an actual page turn or navigation occurs

#### Scenario: Scroll progress follows only the reading axis
- **WHEN** a scroll reader at 150% pans across the non-reading axis and then scrolls along the reading axis
- **THEN** cross-axis pan leaves progress/location unchanged, while movement along the reading axis updates progress and saved location from base geometry

#### Scenario: TTS and Media Overlay visible range follows logical content
- **WHEN** TTS or Media Overlay starts or advances while the current page is zoomed and panned
- **THEN** visible text/range comes from the logical page/content location rather than only the panned viewport slice, while auto-scroll keeps the active highlight visible through the stage scale

### Requirement: Zoom-only updates have no location or cache side effects
Zoom-only changes SHALL NOT emit a reading-location/relocate update, change current CFI/page/
progress/bookmarks/TTS start, or invalidate resolved v2 ink caches or `lastLocation`. Reading
location and resolved ink caches SHALL only update/invalidate on real base-layout changes,
page/reading-axis movement, or explicit navigation.

#### Scenario: Zoom-only change leaves location and progress untouched
- **WHEN** the user changes Layout Zoom only on a live reflow reader
- **THEN** no relocate/location callback, CFI update, page change, progress update, bookmark target change, or TTS start-page change occurs

#### Scenario: Zoom-only change preserves resolved ink and lastLocation caches
- **WHEN** a visible v2 stroke and `lastLocation` are already resolved and Layout Zoom changes
- **THEN** resolved point caches, `lastLocation`, and `InkAnchorCache` entries are not invalidated and no anchor resolution/redraw runs; only a real base-layout change or explicit navigation may invalidate/update them

### Requirement: Zoomed navigation and progress use base coordinates
All navigation targets (TOC, bookmarks, text and Ink annotations, internal hyperlinks, footnote/
endnote and return links, search results, progress scrub/restore, TTS highlight scrolling, and
Media Overlay highlight scrolling) SHALL resolve in base content geometry and leave the target
visible at any reflow Zoom. Progress fractions SHALL be computed from base content geometry rather
than visual scroll offsets.

#### Scenario: Cross-entry navigation lands visibly at non-100% Zoom
- **WHEN** the user jumps through the TOC, bookmark, text/Ink annotation, internal hyperlink, footnote/return link, or search result at 150% Zoom
- **THEN** the target is resolved in base coordinates, the page/scroll offset is converted through the active scale, and the target text, note, or stroke is visible within the viewport

#### Scenario: Progress scrub and restore are independent of Zoom
- **WHEN** the user scrubs the progress control, leaves the book at non-100% Zoom, and reopens it at another Zoom
- **THEN** the saved/restored progress fraction and target come from base content geometry and land at the same book location without scale drift

#### Scenario: TTS and Media Overlay auto-scroll keep highlights visible
- **WHEN** TTS or Media Overlay advances to a highlighted range while Zoom is not 100%
- **THEN** auto-scroll converts the base range position through the stage scale and keeps the active highlight visible within the viewport

### Requirement: Invalid or empty sections keep Zoom state finite and recoverable
Empty sections, zero-size content/layout, failed section loads, and error fallbacks SHALL keep
scale, footprint, focal, pan/scroll offsets, and transforms finite (no NaN/Infinity) and SHALL show
existing fallback/error UI while retaining recoverable Zoom state. Loading a valid section
afterward SHALL restore normal finite stage/offset behavior.

#### Scenario: Empty or zero-size section keeps finite Zoom state
- **WHEN** a section with no content or zero measured size is active at any supported Zoom
- **THEN** stage footprint, focal math, pan/scroll offsets, and transform remain finite, no crash or stuck scroll range occurs, and the existing empty/fallback UI is shown

#### Scenario: Failed section load keeps Zoom recoverable
- **WHEN** a section fails to load at non-100% Zoom
- **THEN** the existing error/fallback state appears with finite stage/offset state and no NaN/Infinity transform, and retrying or navigating to a valid section restores normal scaled reading at the same Zoom

### Requirement: Synthetic RSS EPUB follows reflow geometric Zoom
Synthetic RSS EPUB articles rendered through the standard reflow engine SHALL follow the same
geometric Zoom contract as reflowable books, including forced Scroll flow (50%-200% range),
initial open/resume at saved Zoom, view-only horizontal pan/progress semantics, and base-coordinate
v2 ink geometry/width scaling.

#### Scenario: RSS article opens at persisted non-100% Scroll Zoom
- **WHEN** an RSS article synthetic EPUB opens with persisted 150% Zoom and a saved location
- **THEN** the stage is already scaled before the first navigation/paint, the saved target is visible at scale, invalid/missing locations fall back to the start, and no extra reflow or anchor re-resolution occurs

#### Scenario: RSS article Zoom and ink follow the reflow contract
- **WHEN** an RSS article with v2 ink changes Layout Zoom and pans horizontally at non-100% Zoom
- **THEN** text and ink scale together without reflow/anchor re-resolution or width double-scaling, horizontal pan is view-only for progress/location, and vertical reading-axis scroll drives progress from base geometry

### Requirement: Zoom UI communicates geometric semantics
Reflow Zoom settings SHALL include concise visible or accessibility text explaining that Layout
Zoom magnifies the page without changing line breaks or pagination. Existing control names,
ranges, presets, and the fixed-layout explanatory message SHALL remain unchanged.

#### Scenario: Reflow Layout tab Zoom explains geometric magnification
- **WHEN** the reader opens the Layout tab Zoom controls for a reflowable book
- **THEN** the tab provides a concise visible/accessibility description that Layout Zoom magnifies the page without changing line breaks or pagination, while slider, presets, labels, and ranges remain intact

#### Scenario: Fixed-layout Zoom message remains unchanged
- **WHEN** the reader opens the Zoom tab for a fixed-layout PDF/CBZ/CBR document
- **THEN** the existing fixed-layout explanation and zoom controls remain in place

### Requirement: Persistence and compatibility boundaries remain intact
Geometric Layout Zoom SHALL preserve persisted reader settings fields, Zoom ranges, existing entry
points, sync/backup compatibility, v1/v2 ink formats, and supported fixed-layout PDF/CBZ/CBR
page-ink behavior. Existing settings load without migration. Pre-paginated EPUB SHALL not be
reclassified or newly supported as fixed layout, and the geometric stage SHALL attach only to the
reflow paginator renderer.

#### Scenario: Existing settings load without migration
- **WHEN** a reader with persisted `fontSize` and `zoom` values opens a reflowable book after this change
- **THEN** both values load directly without schema migration and Zoom scales the stage at `zoom / 100` while font size drives reflow typography

#### Scenario: Legacy and fixed-layout ink contracts remain intact
- **WHEN** v1 reflow ink or fixed-layout PDF/CBZ/CBR page ink is rendered after this change
- **THEN** v1 reflow pixel-offset semantics are preserved and PDF/CBZ/CBR page-ink zoom and coordinate behavior are unchanged

#### Scenario: Sync and backup preserve settings and ink
- **WHEN** reader settings and v1/v2 ink records pass through sync validation or backup/restore
- **THEN** their payloads and schemas remain unchanged and no data is rewritten for Zoom semantics

#### Scenario: Pre-paginated EPUB keeps its documented limitation
- **WHEN** a pre-paginated EPUB is opened after this change
- **THEN** it is not reclassified as a supported fixed-layout format, its existing documented limitation remains, and the reflow geometric stage is not applied to a non-paginator renderer

#### Scenario: Reflow stage does not attach to non-reflow renderers
- **WHEN** a fixed-layout PDF, CBZ/CBR comic, comic strip, or `foliate-fxl` renderer is mounted
- **THEN** the reflow geometric stage scale is not attached to it and its existing zoom/width/page behavior remains in effect

#### Scenario: Supported WebViews follow the same zoom contract
- **WHEN** a reflow reader runs on WebView2, WebKitGTK, or Android WebView
- **THEN** the same typography separation, stage scale, input, view-only pan, and coordinate behaviors apply, and any platform-specific limitation is documented without silently changing layout or anchor semantics

#### Scenario: No new desktop zoom entry points are added
- **WHEN** a desktop user tries Ctrl/Command+wheel, trackpad pinch, or keyboard zoom shortcuts on a reflow reader
- **THEN** this change does not introduce a new zoom entry point and only existing settings/preset, touch pinch, and touch double-tap entries update Zoom

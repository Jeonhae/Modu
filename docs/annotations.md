# Annotations

## Types

Three annotation types share a single data model:

| Type | Purpose |
|------|---------|
| `highlight` | Selected text with a color. Optionally attached to a note. |
| `note` | A standalone note (or attached to a highlight). |
| `bookmark` | A saved position with a label. No text selection. |

Freehand ink is a separate ink category carried by these records. Reflowable, comic and PDF ink records use the `note` envelope with placeholder `selectedText` and an optional versioned `ink` payload; new PDF ink also retains the dual-written legacy `pdfAnnotationType: "drawing"` / `drawingData` fields (alongside `color`, `strokeWidth`, `pageNumber` and `location`) for older clients, while legacy PDF drawings lack the `ink` payload. Shared `isInkAnnotation` / `isTextAnnotation` predicates keep ink out of every text-only surface (`annotationsByLocation`, selection merge, Daily Review, Workbench text cards, statistics, share text and Markdown export).

## Data Model

Annotations are stored in two places simultaneously:

- **Per-book** in SQLite `book_annotations` table. Keyed by `book_id`, indexed for fast queries. This is the durable store.
- **Global index** in `libraryStore.annotations` (Zustand array). Loaded on app start, kept in memory for cross-book operations (e.g., "all annotations across all books") and sync.

The global index is the single source of truth for the UI. On app start, it's populated by loading all annotations from SQLite. On mutation, both stores are updated together.

Startup hydration (`reconcileHydratedAnnotations` in `libraryStore.ts`) only drops rows covered by a deletion tombstone (the annotation's or its book's). Books load concurrently, so an annotation whose book is not in memory yet is **never** treated as orphaned. Deleting an annotation removes it from state and SQLite and records a tombstone, which keeps sync from re-inserting it.

## Workbench & Bookmarks lists

Both pages render `components/AnnotationListCard.tsx`. Cards fit their content, but their height is **computed from the text**, never measured per row (`annotation-card-layout.ts`): `useCardTextMeasurer` reads the list width (one `ResizeObserver` on the container) and the serif font, `countWrappedLines` word-wraps with canvas text widths, and `computeCardLayout` gives the line counts. The same layout sizes the virtual row and the card, which renders at exactly that height with text line-clamped to it, so gaps stay uniform even if a count is off by a line. Quotes longer than 8 lines (notes 6) collapse behind **Show more**. The row with an open menu raises its `z-index` (each transformed virtual row is its own stacking context); menus close on outside press or Escape. Bookmarks show a position line from `bookmarkPositionLabel` (PDF page, article percentage) and can be filtered by book.

## Reader Annotation Flow

### Annotation panel and color preferences

The top-bar split annotation control provides `Pen tool` (and the active `Eraser tool`, `Highlight tool`, or `Text tool`) plus `Annotation settings`, which opens the non-modal unified annotation panel without changing the active tool. Reflowable text formats (EPUB, MOBI, AZW, AZW3, FB2 and RSS articles) show Pen, Eraser, Highlighter (`Highlight`, title `Highlight text`), six shared color swatches, three thickness levels, History Undo/Redo, and the `Close annotation settings` control. PDFs additionally show Highlight, Text note tools, and a Page group; CBZ/CBR comics omit Highlighter and keep the Page group. Groups appear in order Mode, Color, Thickness, History, Page (when applicable). With no active tool, Color and Thickness are disabled; Eraser disables swatches, and Thickness is disabled for Highlight/Text. Pen and PDF Text share the persisted `readerSettings.inkColor` (default blue); PDF Highlight and reflowable Highlighter share the persisted `readerSettings.highlightColor` (default yellow). Recoloring an existing highlight in `HighlightPopover` edits that annotation only and does not change the global highlight preference. On reflowable content (books and RSS articles) the Eraser removes touched text highlights and notes as well as ink strokes; History Undo/Redo covers ink erasure only.

### Creating a highlight (reflowable text)

1. Open annotation settings from the top-bar `Annotation settings` control (or the mobile More menu's `Open annotation settings` entry), choose **Highlight**, and choose a color (yellow by default; the choice persists in `readerSettings.highlightColor`).
2. Select text in the section iframe. `FoliateSelectionController` settles the selection (including touch handles) and sends an explicit `ReaderTextSelection` payload (text, CFI, range/event anchor, iframe origin and view scale) through `FoliateEngine` and `onTextSelected`.
3. With Highlighter active, the reader creates or merges the highlight directly with the active highlight color, clears the selection, keeps Highlighter active, and never opens a selection color popup. Selections wholly inside an existing highlight open `HighlightPopover` for that highlight instead of duplicating it. Empty, collapsed or whitespace-only selections do nothing; touch settling creates one highlight; Highlighter is not limited by the 2000-character ordinary bubble cap.
4. CFI anchoring, adjacent/overlapping merge, store persistence, sync tombstones and deletion-entry behavior are reused unchanged.

### Cross-page highlights (EPUB)

A highlight is one CFI range; the overlayer draws it as per-line rects, so a sentence split across a page or column break is already a single highlight. To keep it that way, a new selection that **overlaps or exactly touches** existing highlights in the same section is merged (`mergeSelectionIntoHighlights` in `Reader.tsx`, logic in `foliate/selection-anchor.ts`): the oldest highlight keeps its id and notes, its CFI becomes the union, and the others are removed with tombstones. A selection fully inside a highlight edits that highlight instead. Highlights never span spine sections. PDF highlights are per page and are not merged.

### Ordinary text selection (reflowable text)

When Highlighter, Pen and Eraser are inactive, a finished reflowable selection shows the same lightweight `SelectionBubble` as PDF text selection, offering Copy and Define with no color swatches, no Add Note and no automatic highlight. The bubble uses the explicit selection payload for its position and the same 2000-character cap as PDF; selections over the cap show no bubble and create nothing. Collapsing the selection, opening another action or starting a transform clears the bubble. Copy writes the selected text and dismisses; Define opens the dictionary view in `HighlightPopover` with origin `selection-bubble`.

For an ordinary-selection Define, both Back and Close dismiss `HighlightPopover` and never reveal color swatches or Add Note. For Define opened from an existing highlight, Back returns to that highlight's actions while Close dismisses the popover. Pen/Eraser drawing mode continues to suppress text selection. Right-clicking text or highlights opens no popover and no native context menu; the reflow input surface suppresses `contextmenu`/`dblclick`, while the existing iframe suppression remains for legacy/non-external paths.

### Reflow parent-document pointer input

Reflowable content handles pointer, touch, wheel and selection input on a runtime-managed transparent input surface in the parent document's Foliate content layer, not inside the section iframe (details and layout in `docs/reader.md`). Pen/Eraser input is forwarded to `FoliateInkInteractionController.handleReflowPointer` as normalized section-local pointer input with coalesced points mapped through `reflow-input-geometry.ts`; Highlighter and ordinary selection use the same surface and pointer router, where Highlighter sets the tool cursor and relies on the shared selection path to create/merge a highlight. The pointer router keeps one active pointer, captures on the surface, cancels an unfinished ink or selection gesture without committing when a second touch arrives, and transitions to two-finger pinch/pan. An idle `pen` pointerdown (`button === 0`) is accepted even when the browser reports `isPrimary: false`, and the router normalizes every emitted down/move/up/cancel input for an accepted non-touch gesture to `isPrimary: true` (including stored-pointer cancel paths and touch-arbitration cancellation); non-primary mouse/unknown non-touch pointers, secondary buttons, additional active-gesture pointers, and touch/multi-touch rules are unchanged. Reflow external mode attaches no iframe ink pointer listeners, pointer capture or drawing styles; the selection controller gates its attached and injected-fallback pointer/touch gestures while leaving keyboard selection and non-gesture `selectionchange` paths available. External reflow mode is signaled by `external-reflow-input` on the renderer and `data-modu-reflow-external-input` on the section root (with expando-flag fallbacks for cross-realm iframe documents); the patched paginator detaches host touch and iframe gesture/wheel/selection listeners while active, and `view.js` gates overlay highlight tap activation, restoring listeners when the flag clears. The selection controller removes stale inline `touch-action: manipulation` when external mode enables. Fixed-layout EPUB, PDF and CBZ/CBR comic input paths are unchanged.

Selection uses `resolveCaretFromPoint` / `setSelectionFromCaret` / `expandSelectionAtCaret` in `reflow-selection-adapter.ts`: `caretRangeFromPoint` (Chromium/WebView2), then `caretPositionFromPoint`, then a bounded nearest-text scan that clamps blank margins and gaps to the nearest selectable boundary; word expansion uses `Intl.Segmenter` word-like segments when available (carets on whitespace or punctuation choose the adjacent word-like segment, preferring the previous word then the next, with a whitespace-run fallback when no word characters exist) and a Unicode letter/number fallback, and paragraph expansion selects all text in the nearest block ancestor across text nodes. Double-click selects a word and triple-click selects a paragraph; multi-click counting uses 400 ms / 10 px thresholds and commits once on the final release. Touch selection starts on a 200 ms long-press when movement stays within 10 px and immediately selects the word at the clamped caret (preserving that word focus on release without dragging); dragging afterwards moves the focused selection caret, while movement over 8 px before the long-press timer starts Scroll scrolling or zoomed Paged panning and cancels the pending press selection.

### Selection commit lifecycle

Reflowable selection commits happen once per gesture: mouse/pen drags commit on primary release, while non-drag click-release selections wait a 400 ms click-settle so double/triple-click commits once on the final release; touch commits after the touch settle window, and keyboard commits after held selection-extension keys (Shift/movement keys) are released and selection settles (Ctrl+A and other key-driven selections debounce once even while Control remains held). The 10 px / 400 ms drag/tap thresholds match `view.js` tap handling. Touch selection establishes a touch input context that persists after `touchend` for native handle drags that emit only `selectionchange`; it is separate from the per-handle-drag interaction token, so the first selection-changing handle move after a prior commit/attempt starts one new interaction and later moves only reset the settle timer. Touch pointerup and browser compatibility mouse events never commit; compatibility mouse events after touch are ignored only by the selection release/fallback commit path when there is no corresponding non-touch pointerdown and a recent touch sequence ended, and a real mouse/pen pointerdown clears that guard. Touch `pointercancel`/`touchcancel` may still settle a long-press selection when touch movement stayed within the tap/scroll threshold (Android long-press cancellation), while scroll/pan/page-turn cancellation is not a long-press; bare `touchstart`, scroll, or pan never establishes or refreshes touch context and cannot re-commit an older selection. Mouse/pen `pointercancel` clears drag state, commits nothing, and ignores trailing `mouseup`/`selectionchange` until a new gesture starts.

During an active drag no highlight/annotation is written, no `SelectionBubble` is shown, and a previous bubble is dismissed at gesture start; existing-highlight `HighlightPopover` closes after a confirmed pointer drag beyond the 10 px drag threshold or a keyboard selection change. Highlighter creation/merge clears the selection only when the interaction token is current and the live selection still matches `{section, cfi, text}`; failure keeps the selection and releases the attempt's in-flight guard. Retry requires an observable next gesture or handle-drag `selectionchange` (or keyboard selection change); there is no hidden polling/retry timer or error toast for identical touch repeats that produce no selection change. Same-section page/column auto-turn/auto-pan preserves an active drag; section unload/replacement/layout invalidation/navigation cancels it without cross-section commits. In addition, a parent-window `blur` emitted only because focus moves from parent reader UI into the section iframe/shadow-root tree does not cancel an active mouse, pen, or touch selection gesture: on a visible page, iframe document focus preserves the gesture even if the parent document transiently reports `hasFocus() === false`, while composed shadow-host focus preserves it only when the parent document does not report `hasFocus() === false`; hidden visibility or genuine window deactivation (neither parent document nor section iframe retains focus) cancels even if `activeElement` remains on the iframe or a shadow host. The fallback injected script applies the same ordered focus rule and parent window/document blur listener coverage; keyboard focus-loss behavior is unchanged.

For external reflow pointer selection, the parent surface/`FoliateSelectionController` external gesture API is the single commit owner. `beginExternalSelection` resolves the anchor caret (or takes an explicit handle-drag anchor), suppresses iframe selection auto-capture with both `__modu_external_selection_active` and the root `data-modu-external-selection-active` attribute (checked by attached and injected-fallback handlers for cross-realm documents), collapses a stale pre-existing selection, records any remaining selection identity in the shared `selectionCommitKeys` map, and notifies `onSelectionInteractionStart`/`onSelectionCleared`; `updateExternalSelection` resolves focus caret or an explicit word/paragraph focus, updates the section `Selection`, confirms the drag at the 10 px threshold, and clears stale keys when the live selection changes; `endExternalSelection` schedules one commit using touch settle for touch input, the capture delay for drags, and the 400 ms click settle for non-drag releases. The shared `{section, cfi, text}` dedup map is used by both the external owner and the injected fallback `postMessage` path; the committed key is recorded before suppression is released, and suppression release is deferred to a 0 ms timer after commit/cancel so queued iframe `selectionchange` events cannot duplicate or re-commit. `cancelExternalSelection` cancels pending commit/release timers, records any partial selection key, collapses/suppresses the selection, notifies cleared at most once, and lets a later gesture commit normally; external `pointercancel`/unexpected `lostpointercapture` cancel without commit. During an external selection gesture the engine calls `renderer.updateExternalSelectionPointer(clientX, clientY, pointerType)` on down/long-press/move, `renderer.endExternalSelectionPointer()` on release/cancel/touch end, and refreshes handles; the paginator auto-pans zoomed Paged content near viewport edges and, for mouse/pen only (touch never auto-turns), may auto-turn pages after a 600 ms debounce when the selection extends past the visible range or at the pan boundary; Scroll-flow external selections do not auto-pan or auto-turn. Same-section page/snap/scroll relocations preserve the external gesture, while section replacement cancels it. The runtime selection handle layer (`reflow-selection-handles.ts`) renders start/end buttons inside the content layer above the input surface and below parent popovers; handles appear only for touch-origin selections and handle drags (mouse/pen selections stay handle-free), while a visible handle can be dragged by mouse or pen, including an idle non-primary pen after focus loss, with mouse, touch, and unknown non-primary handle input and pointerId matching unchanged; positions are clamped inward to the mount bounds with the 16 px handle inset, and non-editable keyboard input clears touch-origin handle state and hides them. Handle drag starts with `preserveSelection` and the opposite endpoint as the fixed anchor, updates through the external selection API without mid-drag commits, commits once on release (touch-pointer handle drags use touch settle, mouse/pen handle drags use the existing non-touch drag capture delay, and mouse/pen non-drag releases use the existing click settle), and cancels without committing on `pointercancel` or lost capture.

Residual risk: `mergeSelectionIntoHighlights` is non-transactional (it removes/updates existing highlights before `addAnnotation`), so a late failure can leave partial merge mutations even though selection retention, in-flight guard release, and retry state are preserved. Transactional merge rollback is out of scope for this fix.

### Managing existing reflow highlights

A primary left-click (desktop) or touch tap on an existing highlight opens `HighlightPopover` at the highlight with its current color selected and no new highlight. Activation is deferred on pointerdown: a mouse/pen drag beyond 10 px or a 200 ms touch long-press inside the highlight starts text selection instead and suppresses the popover, while a clean click/tap release opens it; dragging a selection across a highlight does not open the popover, and Pen/Eraser drawing mode suppresses it. It remains active while Highlighter is active. The popover keeps recolor, Copy, Add Note, Define and Delete; recoloring edits that annotation only and does not change `readerSettings.highlightColor`. `FoliateEngine` emits existing-highlight activation separately through `onHighlightActivated` using an explicit payload, so drag selections and selection completion cannot accidentally open the edit popover.

### Selecting on touch devices (EPUB)

- **Selection anchor.** The selection bubble or highlight popover hangs from a rect that is actually on screen
  (`pickVisibleAnchorRect`). For a selection that runs onto the next page the last text rect is on
  the other page, so the nearest visible one is used (clamped into the viewport if none is).
- **Handle drags settle.** Native selection handles move without any DOM touch events, so on
  coarse-pointer devices a burst of `selectionchange` is a drag in progress. The selection bubble or highlight popover is re-anchored 260 ms after the selection stops moving instead of on every frame.
- **Runtime fallback handles.** On the external reflow surface, `ReflowSelectionHandleLayer` renders reader-provided start/end handles (16x16 square accent buttons, `aria-hidden`, no tab stop, pointer capture) in the content layer above the surface and below parent selection/dictionary/annotation popovers. They appear only for touch-origin selections and handle drags (mouse/pen selections stay handle-free), while a visible handle can be dragged by mouse or pen, including an idle non-primary pen after focus loss; mouse, touch and unknown non-primary handle input and pointerId matching remain unchanged. They clamp inward inside the mount bounds with the 16 px handle inset, and reposition on `selectionchange`, scrolling, page relocations and pointer changes; non-editable keyboard input clears the touch-origin handle state and hides them. Touch-pointer handle drags commit once after drag release with touch settle, mouse/pen handle drags commit once through the existing non-touch drag capture delay, and mouse/pen non-drag releases use the existing click settle; they cancel a drag without committing on `pointercancel`/lost capture; hiding or unmounting clears the active drag.
- **No page travel on touch.** The paginator's auto-turn while dragging a selection applies to
  mouse and pen only (`pointerType !== 'touch'`); touch selections never carry the reader to
  another page.
- **Matching.** A selection "is" an existing highlight only when it lies *inside* it
  (`findAnnotationForSelection`, CFI containment, with an identical-text fallback in the same
  section for legacy CFIs that no longer resolve). Matching on text across the whole book made a
  repeated phrase edit a different highlight; that is gone.

### Creating a Highlight (PDF)

1. User selects text in PDF canvas view
2. Text layer provides the selected string + bounding rects
3. `PDFAnnotationLayer` renders the highlight on the canvas
4. Annotation data is saved via the same `libraryStore.addAnnotation()` path
5. PDF-specific: rect data is stored for re-rendering highlights on reload

### Annotation tool cursors

Active annotation tools show a shared 32×32 Precision Ink outline icon cursor only over
actionable content: unfilled, panel-aligned glyphs in ink `#141416`, paper `#f7f7f2`, and
lime `#c6f135` (from `DEFAULT_ACCENT_COLOR`). Every glyph path is drawn once in a 5px paper
halo pass (all halo paths first) and once in a 2.25px ink pass (all ink paths second) with
round caps/joins. Pen (`Pencil`) maps its rounded lower-left tip to `(6, 26)`, Eraser
(`Eraser`) keeps both paths including its mid-body divider and maps its fixed base-line
endpoint to `(6, 26)`, Highlight (`Highlighter`) maps its lower-left working-edge vertex to
`(6, 26)`, and PDF Text (`Type`) maps its top-left bounding-box corner to `(5, 5)`.
Pen/Eraser/Highlight draw three concentric filled action-dot circles after the ink pass at
the hotspot — paper r=3.0, ink r=2.2, lime r=1.3 in paper → ink → lime order,
`stroke="none"`, ~6px total diameter; lime is used only in that core. PDF Text has no action
dot, no circles, and uses ink and paper only with no lime. Each cursor ends with its native
fallback (`crosshair`, `crosshair`, `text`, `copy`). Reflowable books/RSS use the parent input surface and keep
existing hover cursors, auto-hide, and restoration; PDF Pen/Eraser/Text use the annotation
layer inline cursor, PDF Highlight uses a page-container attribute and scoped CSS
inheritance through `.textLayer` (the link layer is absent during tools), and comic
Pen/Eraser cursors apply only to paged page roots and loaded continuous-scroll page/image
elements. Chrome, panels, popovers, scrollbars, outside-page space, comic `.strip`/blank
tail/unloaded placeholders/retry controls keep normal cursors. PDF Text note markers and
Cancel/Save use `pointer`, the editor panel `default`, and the textarea `text`. Write-once
snapshots preserve originals across tool switches; originals restore on tool exit, comic
eviction/unload, session detach, and teardown. Newly loaded or replaced reflow sections and
PDF pages receive the active cursor; new or reloaded comic page/image elements receive the
active cursor and capture their own prior cursor, while eviction restores and prunes the old
target, all without changing persisted annotations or input routing. Custom 32×32 cursors do not follow Windows pointer size, color, or high-contrast
pointer schemes; the native fallback remains usable. There is no precise-crosshair setting.

### Freehand ink (PDF)

New PDF pen strokes are stored twice: legacy `pdfAnnotationType: "drawing"` + `drawingData` for older clients, and a versioned `ink` page payload with normalized canonical coordinates on the unrotated page. Current builds render the `ink` payload once and transform it through the page's zoom and total rotation (`viewRotation` combines the viewer rotation with the PDF's intrinsic `/Rotate`). Historical records that only have `drawingData` still render from their original layer-local points, so those legacy strokes do not follow page rotation; old clients likewise ignore the canonical `ink` payload and render the dual-written legacy points. Unsupported or incomplete `ink` payloads fall back to legacy `drawingData` when present, and malformed legacy polylines (including point holes) are skipped rather than splicing distant segments into one stroke.

### Freehand ink (comics)

CBZ/CBR comics store page-anchored ink in `annotation.ink` (`version: 1`, `kind: "page"`, `color`, `widthLevel`, `pageNumber`, normalized `points` in `[0, 1]`). The page identity is the 1-based comic section/page index (`pageNumber = sectionIndex + 1`, matching `comic-book.js`'s one section per image page); `location` is the compatibility value `ink:comic:{pageNumber}`, `type` is `"note"`, `selectedText` is the ink placeholder, and the top-level `pageNumber` mirrors the payload. Points are normalized relative to each page image's displayed rectangle with `comic-ink-coordinates.ts` (`comicPointToPage` / `pagePointToComic`); degenerate rects/dimensions stay finite and committed points are clamped to the unit square while raw out-of-bounds ratios are preserved for clipping.

Rendering and interaction work in both comic modes: paged fixed-layout uses each section iframe's page image rect (creating an engine-managed `Overlayer` ink group when fixed-layout provides none, or honoring an existing content overlayer's offset), and continuous scroll uses each `modu-comic-strip` page `<img>` rect with a per-page ink group. Resize, zoom, image load and Paged↔Scroll mode switches recompute geometry from the live image rect and redraw the stroke on its original page; page filtering ensures one page's strokes never appear or erase on another page. Removing an ink entry/erasing uses the same legacy-visible envelope and Ink tab navigation jumps to the persisted page/section identity without placeholder-text search. Malformed/unknown payloads are preserved and skipped safely. Ink remains excluded from text-only surfaces (`annotationsByLocation`, selection merge, Daily Review, Workbench text cards, statistics and Markdown export) and the separate PDF page ink layer is unchanged.

### Freehand ink (reflowable books)

Reflowable books (EPUB, MOBI, AZW, AZW3, FB2 and synthetic RSS EPUBs) store each point as a versioned content anchor in `annotation.ink` (`kind: "reflow"`, `sectionIndex`, `color`, `widthLevel`, `points`). New strokes are written as `version: 2` only: `text` anchors store a character CFI plus `dxEm`/`dyEm` relative to the measured glyph box and computed font size; `block` anchors store a block locator plus `dxEm`/`dyEm` relative to the text/flow block box and computed font size; `box` anchors store a media locator (`img`, `picture`, `svg`, `canvas`, `video`) plus normalized `fx`/`fy` box fractions; and `section` anchors store finite unclamped `fx`/`fy` fractions of the v2 content-flow box (body-contents `Range` first, then body or root rect). `location` remains the first text/block/box locator CFI (or `section:{index}`), and `selectedText` is the ink placeholder. The text vertical origin is the measured `Range` glyph-box top with no leading compensation; offsets and fractions are not clamped, are quantized to five decimals, and fewer than two usable anchors drops the stroke. Computed font size falls back from the anchored element to the document root and engine content scale. Version 1 reflow ink (`dx`/`dy` CSS pixels for text/block, clamped section `fx`/`fy` over the legacy root/body viewport box) remains readable with its frozen legacy rendering and is not automatically migrated, rewritten or downgraded; there is no re-anchor UI. Older builds preserve v2 records verbatim but skip rendering them. `FoliateEngine` keeps ink in a dedicated map and `Overlayer` ink group, never in the text highlight map/hit-test, and renders only the loaded/visible section. Resolved point lists are cached per annotation id for the current section/layout generation/document; v2 uses a per-pass `ReflowV2MeasurementCache` for computed font size, block/media rect, content-flow box and block-scan measurements (also shared by production v2 anchor generation), while `InkAnchorCache` is the frozen v1/legacy/test helper. The caches invalidate on section load, font/layout/flow changes, resize, rotation and relocation-reported pagination changes (page count or layout metrics changing for the same section; ordinary page turns, scroll steps and paged page pan keep the cache); Zoom-only updates never invalidate these caches, redraw ink or emit relocation for reflow, and settings-driven style/font changes coalesce onto one post-layout animation-frame redraw. Resolved anchors are in section base client CSS pixels and stored anchors remain base-coordinate and independent of Layout Zoom. Reflow Layout Zoom applies one geometric stage transform `scale(zoom / 100)` to the reading stage (text, overlays and ink together); stroke base width is `INK_WIDTH_VALUES[widthLevel] * inkRenderScale(fontSize)` with `inkRenderScale = fontSize / 18`, and the stage scales both path geometry and stroke width visually once without re-anchoring or deforming ink. Zoom-only changes leave v2 anchor geometry and stored ink untouched. Reflow eraser hit testing uses base coordinates with base tolerance divided by view scale (`resolveEraserTolerance`, `DEFAULT_ERASER_TOLERANCE / viewScale`) so screen tolerance stays constant across Zoom, and overlay coordinates divide visual frame/overlay origin deltas by view scale once. Reflow pointer input now arrives externally from the runtime-managed parent surface (`handleReflowPointer` with mapped coalesced points and section identity); enabling external reflow input detaches any iframe ink sessions and restores their styles, and external sessions attach no iframe pointer listeners, pointer capture or drawing styles, while comic and fixed-layout paths keep their existing input. Stored v2/v1 payloads, anchors, persistence, sync protocol and backup formats are unchanged (no migration or version bump). Fixed-layout PDF/CBZ/CBR page/zoom contracts remain unchanged (pre-paginated EPUB stays on the reflow path), with the `forcePublisherStyles` fixed-pixel geometry boundary. Unresolvable points are skipped individually, and unknown/malformed ink versions are preserved but skipped safely for rendering. Ink is excluded from text-only surfaces (`annotationsByLocation`, selection merge, Daily Review, Workbench text cards, statistics and Markdown export).

### Reflowable Eraser highlight and note removal

On reflowable books (EPUB, MOBI, AZW, AZW3, FB2 and synthetic RSS EPUBs) the existing Eraser removes every touched live text annotation (`isTextAnnotation`: highlights and notes, including attached note content) whole, immediately and without confirmation; an attached note is removed with its highlight or note. A matching open `HighlightPopover`/`NoteEditor` closes without saving (discarding an unsaved draft), and `closeHighlightPopover({ clearSelection: false })` leaves the current engine selection intact while unrelated popovers, selections and the unbound new-highlight editor stay open. PDF Eraser behavior is unchanged (touched highlights, ink strokes and text notes are removed), and CBZ/CBR comics remain ink-only and never invoke reflow highlight removal.

`FoliateInkInteractionController.eraseAlongSegment` keeps its ink erasing loop, then calls `FoliateEngine.eraseReflowHighlights({ doc, sectionIndex, points })` with the segment's section-coordinate points. `Overlayer.hitTestPath(points, padding)` returns every unique non-`foliate-search:` range key whose cached rects intersect the point/segment polyline with closed four-sided padding (click and fast-drag segments; points exactly on the expanded boundary or corners count; invalid points split the polyline into contiguous valid runs; invalid/empty rects and invalid/non-positive padding are handled safely; `hitTest(point)` is unchanged). `Overlayer.remove(key)` tolerates an already-detached element. Content is resolved by exact `doc`/`sectionIndex` from loaded content, falling back to the bridge layer only on matching doc/index (otherwise no hits); hit padding is `4 / geometry.scale` when the matching bridge geometry scale is finite and positive, otherwise `4 / normalizeViewScale(viewScale)`. Each hit key matches live text records by exact location (`annotation.location === key`, no prefix matching), removes every duplicate text record at that exact location, deletes its `annotationLocations` entry, and synchronously removes the key from every loaded overlayer including the bridge fallback; prefix-related annotations and bookmarks are untouched. Routine erasure does not call `redraw()`, `view.addAnnotation`, `view.deleteAnnotation` or `removeHighlight`. The controller reports each segment's non-empty removed batch once (deduped, stable id order) through `onHighlightRemove`; empty results do not call it. `eraseReflowHighlights` and `onHighlightRemove` failures are caught with a DEV warning and contained to that segment, so ink erasing and later segments continue; cancellation keeps already-erased text and stops later segments. Comic eraser paths never call reflow highlight removal.

Reader batches reflow highlight cleanup through `handleReflowHighlightRemove` and `applyReaderReflowHighlightRemove` (`src/features/reader/lib/ink-reader.ts`): it takes one fresh `getBookAnnotations(activeDocId)` snapshot, sweeps text annotations at the removed exact locations, dedupes ids, calls `removeAnnotation` once for each present text record (standard deletion/tombstone) and filters local state, clears a matching `lastCreatedHighlightRef`, and skips store-absent or non-text ids. It never records History or re-runs engine removal, search or bookmark logic. Only ink erasing participates in session History Undo/Redo; erased highlights and notes stay deleted through Undo/Redo, reload and restart.

### Syncing Annotations Between Engine and Panel

Bidirectional sync:
- **Engine → Panel**: `ReaderAnnotationsPanel` subscribes to `useLibraryStore(s => s.getBookAnnotations(bookId))` using `useShallow` to avoid re-renders when unrelated annotations change.
- **Panel → Engine**: When user deletes/edits an annotation in the panel, the store mutation triggers a callback that tells the engine to update the visual. For foliate, this means removing/updating the highlight overlay in the iframe. For PDF, this means re-rendering the annotation layer.

## Cross-Book Annotations

The `AnnotationsPage` (`src/features/library/Annotations.tsx`) aggregates all annotations across all books. It groups by book and filters by type (highlights / notes / vocabulary), with sort options newest / oldest / book.

## Markdown Export

Annotations are exported to Markdown via `vault-sync.ts`:
- Each book gets a `.md` file with YAML frontmatter
- Highlights are rendered as `<mark>` elements with the highlight color mapped to a CSS variable
- Block quotes contain the highlighted text
- Notes are attached below their parent highlight

Only text highlights and notes are exported; bookmarks and ink/freehand strokes are not written to the Markdown pages (the `"Freehand annotation"` placeholder is never exported).

## Storage Details

```sql
-- Per-book annotation table
CREATE TABLE book_annotations (
    id TEXT PRIMARY KEY,           -- UUID
    book_id TEXT NOT NULL,         -- FK to books
    annotation_json TEXT NOT NULL, -- Full annotation object as JSON
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(book_id) REFERENCES books(id) ON DELETE CASCADE
);
CREATE INDEX idx_book_annotations_book_id ON book_annotations(book_id);
```

The `annotation_json` column stores the full annotation object because the annotation schema varies by type (highlights have `selectedText` and `color`, notes have `noteContent`, PDF annotations have `rect` arrays and `drawingData`, and ink records carry the versioned `ink` payload). Unknown or malformed ink payloads and extra fields are kept verbatim for forward compatibility. A fixed schema would require nullable columns for every variant.

## Rendering Differences Between Engines

| Aspect | Foliate (non-PDF) | PDF.js (PDF) |
|--------|-------------------|--------------|
| Highlight placement | SVG rects in an overlay layer above the iframe | Absolutely-positioned HTML `<div>` overlay |
| Location format | EPUB CFI | Page number + rect coordinates |
| Drawing/underline | Reflowable ink anchored by text/block/box/section (v2 em/box/content-flow anchors; v1 legacy pixel anchors still render) and comic page ink anchored by normalized page image coordinates, both in a dedicated SVG ink group; underline not supported | Page ink in SVG with canonical page coordinates; legacy `drawingData` rotation best-effort; underline not supported |
| Text selection | Provided by browser in iframe | Custom text layer overlay |
| Re-rendering on reload | Foliate auto-renders highlights from CFIs and re-resolves ink anchors per layout generation | Rect/page ink data deserialized and re-drawn |

## Saving and finding notes (#170)

EPUB notes can be created from selected text or added to an existing highlight.
The reader's Add Note action retains the selection while opening the editor;
scrolling inside the editor must not dismiss it. Save records the annotation
and its note, and returns to the reader. The selection/editor fixes originated
in commit `694ec096`.

Workbench's Notes tab includes explicit `note` records and `highlight` records
with non-whitespace `noteContent`. Workbench edits and older app versions can
attach a note without changing a highlight's saved type. These existing notes
must be visible immediately without rewriting data, changing timestamps or
syncing a migration. Highlights with attached notes remain in Highlights too.
Bookmarks and empty/whitespace-only highlight notes do not enter Notes.
Subtitle counts follow the same rule. Explicit note records retain their
existing visibility, even when their note text is empty.

`tests/highlight-note-editing.test.tsx` covers retaining selection context and
saving after scrolling in the note editor. `tests/workbench-notes.test.tsx`
covers attached notes, edits, clearing, legacy data and blank inputs;
`tests/workbench-summary.test.ts` covers counts. The real-app scenario
`e2e/specs/reader-notes.test.mjs` saves a note from EPUB selection, attaches a
note to a highlight through Workbench, and verifies both in Notes after restart.

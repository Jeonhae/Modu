# Design

## Context

See `proposal.md` for motivation and `specs/reader-ink/spec.md` for the
behavior contract.

Current reader structure relevant to this change:

- `WindowTitlebar.tsx` renders the reader top bar and its icon buttons.
  `ReaderToolbar.tsx` is an older unused variant.
- PDFs use `PDFFloatingToolbar.tsx` (bottom-right) with Highlight, Pen, Text,
  and Eraser modes. `PDFAnnotationLayer.tsx` draws pen points on a canvas and
  saves them as `Annotation` records with `type: "note"`,
  `pdfAnnotationType: "drawing"`, `drawingData` (JSON page points),
  `pageNumber`, and fixed `strokeWidth`.
- Reflowable books (EPUB, MOBI, AZW, AZW3, FB2, RSS articles) and fixed-layout
  comics render through `FoliateEngine` and `foliate-js`. Text highlights are
  CFI range annotations drawn by `foliate-js-runtime/overlayer.js` inside the
  section iframe's SVG overlay. `foliate-js` is vendored upstream and must not
  be edited; `foliate-js-runtime/` is ours.
- Comics (`comic-flow.ts`) switch between paged `pre-paginated` fixed layout
  and a reflowable continuous scroll long strip; format classification in
  `src/core/types/index.ts` (`isFixedLayout(format)`) treats PDF, CBZ, and CBR
  as fixed-layout formats for engine settings.
- `Annotation` (`src/core/types/index.ts`) is persisted in SQLite and synced
  per annotation through iroh docs (`anno:{bookId}:{id}`,
  `src-tauri/src/sync_annotations.rs`). Rust sync stores annotation records as
  `serde_json::value::RawValue`, preserving unknown fields.
  `src/core/lib/sync-schemas.ts` validates annotation payloads with Zod and
  preserves unknown fields via `.passthrough()`. Persisted and synced formats
  require a compatibility path for old data and peers.
- Many existing surfaces consume annotations as text content:
  `Statistics.tsx` counts notes and colors, `daily-review.ts` treats any
  highlight/note with >=5 selected characters as reviewable, Workbench
  `Annotations.tsx` lists every non-bookmark annotation, `vault-sync.ts`
  exports all highlight/note records, and `foliate-engine.ts` /
  `useReaderAnnotationsAndDictionary.ts` load highlight/note records into the
  text-highlight overlay and location indexes.

### Canonical terms

- **Annotation panel**: the popover opened from the top-bar Pen button that
  holds tools, colors, widths, and history actions.
- **Active tool**: the single tool selected in the panel: `none`, `pen`,
  `eraser`, `highlight`, or `text` (last two PDF-only).
- **Drawing mode**: the state where the active tool is `pen` or `eraser`; only
  drawing mode captures page pointers and suppresses selection/page-turn
  gestures.
- **Ink annotation / ink stroke**: an annotation in the distinct ink category,
  identified by the additive versioned `ink` payload (or recognized as legacy
  PDF `pdfAnnotationType: "drawing"`).
- **Text anchor**: a point anchor to the nearest text character position plus
  an offset from that character's box.
- **Block anchor**: a point anchor to the nearest paragraph/content block plus
  an offset from that block's box, used over blank space and images when text
  cannot anchor the point.
- **Section anchor**: a section-relative content-flow point used when a
  section has no text or content block.
- **Page anchor**: a fixed-layout point in normalized page/image coordinates.

## Goals / Non-Goals

**Goals:**

- One top-bar annotation entry and one panel for every reader format.
- Freehand ink that survives reflow in reflowable books by anchoring every
  stroke point to text or the nearest content block, and page-relative ink in
  fixed-layout books including both comic display modes.
- Whole-stroke eraser, six colors, three widths, session Undo/Redo, unified
  PDF tool parity, browser-mode support, and persistent/synced ink that is
  backward compatible and does not pollute text-only annotation surfaces.
- Keep drawing responsive and memory bounded on long books and large strokes.

**Non-Goals:**

- Pressure sensitivity, partial/stroke-splitting erasing, lasso selection,
  moving/scaling committed strokes, handwriting recognition, or OCR.
- Writing strokes into the EPUB/PDF/archive file itself.
- Converting ink into highlight/note text or exporting ink as images/Markdown.
- Pre-paginated EPUB fixed-layout ink; EPUB continues through the reflow path
  in this change as a documented limitation.
- Redesigning the reader's existing text selection highlight flow.

## Decisions

### 1. Unified top-bar annotation panel and tool state machine

Add a `Pen` icon button to `WindowTitlebar`. Clicking it opens the
`ReaderAnnotationPanel` and activates the Pen tool (drawing mode on). The panel
is anchored under the top bar. Whenever the annotation panel is open (including
PDF Highlight/Text modes where drawing mode is off), the top bar and panel stay
pinned visible and do not auto-hide; `shouldShowReaderChrome`, inset
computation, viewport-tap handling, Android back, and panel switching must
include `annotationPanelOpen` so the user can always exit without being stranded.
A viewport tap outside the panel does not hide the panel/leave the active tool
without its controls; explicit Pen/Done/Escape/Android back exits remain
available.

The reader-level annotation controller owns three separate concepts:

```text
annotationPanelOpen: boolean
activeTool: "none" | "pen" | "eraser" | "highlight" | "text"
drawingMode = activeTool === "pen" || activeTool === "eraser"
```

- Panel always shows Pen, Eraser, six colors, three widths, Undo, Redo, and an
  explicit Done/close affordance. PDFs additionally show Highlight and Text.
  For fixed-layout/PDF books the panel includes a compact footer with Prev/Next
  page controls and current page indicator usable during drawing mode. Existing
  `WindowTitlebar` `onPrevPage`/`onNextPage` props are currently unused inside
  that component; reuse the reader's existing prev/next handlers
  (`readerRef.current?.prev()/next()`, `pdfReaderRef.current?.prevPage()/nextPage()`)
  and surface them in the annotation panel (or wire through the titlebar) so
  touch users can turn pages without exiting drawing mode. Reflowable books
  keep the existing bottom `ReaderNavbar` visible (not auto-hidden) while
  drawing mode is active.
- Color swatches route by active tool: Pen and PDF Text note use the persisted
  ink color preference (default blue), PDF Highlight uses the existing
  `pdfHighlightColor` state (default yellow, keeping old behavior), and Eraser
  disables or hides swatches without changing colors.
- Selecting Pen or Eraser enters drawing mode. Selecting Highlight or Text on a
  PDF leaves drawing mode and preserves the original selection/click behavior
  and text-note editing flow.
- Exit/close (clicking Pen again, Done, Escape, or Android back) closes the
  panel and resets `activeTool = "none"` before any reader-level back action.
  Opening another reader panel (TOC, Search, Settings, etc.) or entering
  immersion reading, speed reader, or PDF presentation mode also closes the
  annotation panel and exits drawing mode.
- `Reader.tsx` gesture suppression, viewport tap handling, and
  `useAndroidBackButton` consult this controller so pen mode never conflicts
  with existing panels, modes, or navigation.
- The panel follows `docs/design-system.md`: shared `src/ui` components and
  tokens, safe-area and z-index tokens, no rounded corners or bold weights,
  accessible labels, keyboard focus/exit behavior, and a narrow-viewport
  layout that wraps or scrolls without hiding the exit control. Reader UI
  strings follow the existing literal-label pattern used by reader components.

`PDFFloatingToolbar.tsx` usage is removed after its Highlight/Text/Eraser
handlers move into the unified panel. `PDFAnnotationLayer` remains the
rendering/hit-testing implementation for PDF page annotations. The Eraser
keeps PDF parity: on PDFs it removes highlights, ink strokes, and text notes
clicked or dragged over (matching the old toolbar); on reflowable books it
removes ink strokes only, while text highlights/notes keep their existing
popup/panel deletion with confirmation.

Alternative considered: keep the PDF floating toolbar and only add a top-bar
pen for reflowable books. Rejected because PDF would have two conflicting
annotation entries and the top-bar pen would not exist for PDFs.

### 2. Drawing-mode input capture and pointer lifecycle

Drawing mode attaches pointer handlers to the active content surface:

- Reflowable/comic foliate iframe document (through a transparent ink overlay
  and pointer capture on the document/root while drawing).
- PDF annotation layer.

Rules:

- `touch-action: none` and user-select suppression apply to the drawing
  surface only while drawing mode is active, so drags are not interpreted as
  scrolling, text selection, or page swipes.
- One active pointer at a time draws. Extra pointers are ignored; pointer
  capture keeps the active pointer events flowing.
- `pointerdown`/`pointermove`/`pointerup`/`pointercancel` with pointer capture
  collect strokes; mouse, touch, and pen pointer types are treated identically
  (pressure ignored). Outside drawing/erasing modes the ink layer is
  `pointer-events: none`: tapping or dragging over ink does not open menus or
  intercept reading gestures.
- `pointercancel`, pointer leave, window blur, losing pointer capture, or any
  page/chapter/layout/rotation change or mode exit during an active stroke
  discards the unfinished stroke. A stroke commits only on pointerup when long
  enough to be a mark. Existing `PDFAnnotationLayer` handlers for
  `pointercancel`/`pointerleave` currently call `finishDrawing` and commit a
  partial stroke; they must be changed to cancel instead. Eraser drags use
  pointer capture so dragging across multiple strokes or near the surface edge
  continues erasing touched strokes; eraser gestures never create ink strokes,
  while unfinished Pen strokes still cancel on leave/cancel.
- Only the primary pointer button (`button === 0`) draws; right-click, pen
  barrel buttons, and long-press context menus are ignored, and the drawing
  surface suppresses `contextmenu` and text selection in drawing mode.
- `foliate-selection.ts` currently sets iframe document/body `touch-action` to
  `manipulation`; drawing mode sets the active section document
  `touch-action: none` and prevents selection, restoring the previous value on
  exit and re-applying it when a new section iframe loads. Ink overlay z-order
  sits above text highlights and below active selection/search overlays;
  `pointer-events` are disabled outside drawing/erasing modes and drawing
  events stop propagation so foliate tap/hit-test handlers do not fire.
- A stroke is clipped to the section/page where drawing began and does not
  auto-scroll near edges. It never continues onto a neighboring page/section.
- Page navigation through `ReaderNavbar`, keyboard handlers, and navigation
  controls remains available while drawing mode stays active.
- Exiting drawing mode removes the suppressors and restores existing selection,
  tap, and swipe gesture listeners.

This intentionally trades swipe/tap page turning for drawing while drawing
mode is active. Pointer handling is shared where possible; PDF and foliate each
adapt their own coordinate conversion.

### 3. Versioned ink payload, classification, and surface filtering

Keep the existing `Annotation` envelope (`id`, `bookId`, `type`, `location`,
`color`, timestamps) and add an optional versioned `ink` object rather than
adding a new `Annotation.type` enum value. `type` stays `"note"` with a valid
`location` and a placeholder `selectedText` (for example
`"Freehand annotation"`) so old clients still read and sync a harmless
note-like record. Rust sync stores raw JSON and Zod uses `.passthrough()`, so
the additive `ink` object survives mixed-version sync.

Sketch of the additive payload (field names finalized during implementation,
versioned from day one):

```text
ink: {
  version: 1,
  kind: "reflow" | "page",
  color: HighlightColor,
  widthLevel: 1 | 2 | 3,        // plus resolved content width as needed
  points: [ ... ]               // simplified stroke points with anchors
}
```

Anchor formats:

- **Reflowable (`kind: "reflow"`)**:
  - Text point anchor: `{ kind: "text", cfi, dx, dy }` where the CFI locates
    the nearest character/range in the source section and `(dx, dy)` is a
    content CSS-pixel offset relative to that character's resolved bounding box
    top-left. `epubcfi.js` already serializes collapsed ranges (`fromRange`
    returns a single-point CFI) and resolves them back to a collapsed Range;
    resolution expands the collapsed anchor to the adjacent single-character
    range, measures its current DOM rect, and applies the offset. Using DOM
    rect coordinates keeps it valid for RTL and vertical writing modes.
  - Block point anchor: `{ kind: "block", locator, dx, dy }` locating the
    nearest paragraph/content block (element/CFI locator) with offset relative
    to its border box.
  - Section point anchor: `{ kind: "section", fx, fy }` normalized to the
    section content-flow box when no text or block exists.
  - `location` on the annotation is the first resolved anchor's CFI (or
    section locator fallback) so legacy navigation paths have a value; ink is
    excluded from text highlight location maps and navigation resolves ink via
    its anchor payload first.
- **Fixed-layout (`kind: "page"`)**: page identifier (PDF page number or comic
  page/image index) plus normalized page-box coordinates `(0..1)` and logical
  width/color. For PDFs, `ink` page points are stored in **canonical unrotated
  page coordinates** and converted to/from the current page rotation and scale
  during draw/render so rotation and zoom preserve logical placement. Comic
  page identity is the section index / page image element (`comic-book.js`
  creates one section per comic image page), covering both paged and scroll
  modes. PDF legacy records use `pdf:page:{N}` location and page CSS units.
- **Legacy PDF drawings** (`pdfAnnotationType: "drawing"` + `drawingData`)
  are recognized as ink by a shared `isInkAnnotation` predicate and rendered
  through the page ink layer. **New PDF strokes dual-write** both the legacy
  `type: "note"` / `pdfAnnotationType: "drawing"` / `drawingData` fields (so
  older builds still render them) and the versioned `ink` payload. Reflowable
  ink writes the additive `ink` payload plus legacy-visible note fields only.
  Legacy `drawingData` has no creation-rotation metadata, so on rotated pages
  legacy strokes are best-effort in current page coordinates; this limitation
  is documented and does not lose data.

Ink is a distinct category. A shared predicate/helper identifies ink records
(new `ink` field or legacy PDF drawing), and text-only consumers filter them
out:

- `Statistics.tsx` note count and color breakdown exclude ink.
- `daily-review.ts`, `DailyReviewModal.tsx`, and
  `LibraryDailyReviewDeck.tsx` exclude ink so placeholder `selectedText` never
  enters review cards.
- Workbench `Annotations.tsx` / `AnnotationListCard` exclude ink from text
  highlight cards and counts.
- `vault-sync.ts` excludes ink from Markdown/vault export; docs that currently
  describe exporting `"Freehand annotation"` placeholders are updated.
- Text share paths exclude ink.
- `Reader.tsx` `annotationsByLocation`, `useReaderAnnotationsAndDictionary.ts`
  (including selection/merge flows), and `FoliateEngine` text annotation
  loading/highlighting/location indexes exclude ink; ink has its own render
  path. Ink overlays are not added to foliate's `Overlayer.#map` / `hitTest`
  so text highlight click/selection behavior stays isolated.

Forward compatibility: records with unknown `ink.version`, missing required
fields, unparseable anchors, or another future shape SHALL be preserved as raw
JSON through store/sync/backup writes, skipped safely for ink rendering (with a
DEV warning), and never overwritten or downgraded to another annotation type.
Malformed/unknown ink records SHALL NOT block rendering other annotations.
- The reader annotations panel gains a dedicated **Ink** tab alongside
  Bookmarks and Highlights, listing compact rows with color swatch, **Ink**
  label, chapter/page location, date, Jump, and Delete (no stroke thumbnail
  preview in v1); deleting from the panel participates in the current session
  Undo history.
- Ink entries navigate through a dedicated path rather than reusing the text
  annotation fallback: PDF uses `pageNumber`; comics use the ink page/section
  identity; reflowable books use the first point's anchor CFI/section and
  bypass the `FoliateEngine.goToAnnotation` `selectedText` search fallback so
  `"Freehand annotation"` is never searched as text. `goToInkAnnotation` (or an
  ink branch in the reader/engine) owns this routing while `location` remains
  a compatibility field excluded from text highlight location indexes.

Compatibility rules: keep reading old records; never rewrite or delete an
annotation because of an unknown `ink` field; bump any sync protocol/schema
version only with a migration path and mixed-version tests. If verification
shows the Rust sync merge or Zod schema strips unknown fields, fix that path
before enabling sync rather than changing existing fields.

### 4. Reflow anchor resolution and rendering

During drawing, render a live preview in section-local coordinates without
resolving anchors on every pointer move. On pointerup:

1. Simplify the path (distance/angle/coalesced sampling; discard strokes whose
   path is shorter than about 2 CSS px; cap pathological point counts).
2. Convert each remaining point to its anchor in the current section DOM
   (text caret hit-test -> nearest text character; else nearest paragraph/block;
   else section flow).
3. Commit the `Annotation` once and trigger overlay redraw.

Default sampling constants: Ramer-Douglas-Peucker/simplification tolerance about
0.75 CSS px with quantized offsets; at most 1024 points per stroke (further
simplify rather than truncate the stroke); width levels approximately
1.5 / 3 / 5 CSS px in content units, scaled with zoom; default ink color blue
and default width medium. Seeded/computed tool color and width preferences are
stored in the existing settings persistence so they survive books and app
restarts. RSS article EPUBs are regenerated from article content; if a refetched
article changes its XHTML structure, per-point anchors use the existing
fallback/skip policy and get a regression fixture.

On render:

- Resolve anchors for the visible section only and cache results per
  `(section, layout generation)`; invalidate on section load, font/zoom
  change, resize, flow change, or repagination.
- Draw strokes as SVG paths in a dedicated ink group inside the section
  overlay, implemented within existing tracked `foliate-js-runtime` files
  (`overlayer.js`, plus `view.js`/`paginator.js` only as needed); never edit the
  `foliate-js` submodule. `scripts/sync-foliate-js.sh --refresh-patches` rejects
  extra runtime files with no upstream source, so do not add a sibling runtime
  file unless the sync script/`CORE_FILES` is deliberately updated and checked.
  After editing runtime files run
  `bash scripts/sync-foliate-js.sh --refresh-patches` and `pnpm foliate:check`.
- Resolve each point to current text/block geometry and apply current reader
  zoom/font scale to stroke width consistently. If an anchor cannot resolve,
  fall back to the block/section anchor and skip only the unresolvable point
  rather than failing the whole render.
- Eraser hit-testing uses stroke bounds/polyline distance in the active
  section/page coordinate space and removes the whole matched stroke via the
  store; Undo/Redo operate on the session operation stack (add/remove) and
  update the canonical store annotations so persistence/sync stay consistent.

For fixed-layout books, page ink renders in an SVG/canvas layer above the page
with the page's current scale/rotation transform. `PDFAnnotationLayer`
currently receives only `scale`/`pageNumber` and no page rotation/viewport
dimensions; page rotation and canonical-to-display viewport transform must be
threaded from `pdfjs-engine.tsx`/`PageCanvas` into the annotation layer so new
canonical ink converts to and from rotated display coordinates. Legacy PDF
Highlight, TextNote, and `drawingData` records keep their existing
layer-coordinate behavior unchanged (including rotation limitations) and are
only read/rendered best-effort for new clients. When a new PDF stroke carries
both dual-written legacy fields and a versioned `ink` payload, this build
renders it once preferring `ink` (no duplicate legacy stroke). Comic pages adapt to the foliate
fixed-layout container in **both** paged and continuous scroll modes: each
comic page image element is the page box, and normalized image-relative
coordinates are mapped to the image's current bounding rect on render, with
comic page identity = section index/page image element (`comic-book.js` makes
one section per image page).

### 5. Session Undo/Redo and keyboard shortcuts

The annotation controller keeps an in-memory per-reader-session operation
stack of ink add/remove actions:

- History covers every ink change in the current reading session, including
  erasing previously saved strokes and deleting an ink entry from the reader
  annotations panel.
- History survives hiding/reopening the panel, exiting/re-entering drawing
  mode, page turning, and chapter changes; it clears when the book closes or
  the reader unmounts.
- Undo restores a removed stroke under its original annotation id with an
  updated timestamp; Redo reapplies the operation. `removeAnnotation` currently
  appends a deletion tombstone while `addAnnotation` does not clear it, so
  restoration goes through a dedicated store path that removes/supersedes the
  matching local annotation tombstone and persists a record whose `updatedAt`
  is **strictly greater** than the tombstone deletion timestamp: Rust
  `sync_annotations.rs` (`Candidate::order`) lets deletion win ties, so a
  same-millisecond undo bumps `updatedAt` by 1ms. Tests cover local hydration,
  same-millisecond tie resolution, and cross-device delete/undo convergence so
  erased records do not resurrect incorrectly. Rapid erase→undo must also
  account for sync provisioning races: cancel or supersede pending debounced
  tombstone writes and avoid `provisionToIrohDocs`/`docs_purge_entities`/
  `docs_retain_own_entries` purging the restored record or leaving a stale
  deletion marker. Tests cover undo before debounced sync/provisioning, undo
  during/after tombstone sync, and offline undo followed by reconnect/sync.
- While focus is not in a text field/editor, Ctrl/Cmd+Z undoes and
  Ctrl/Cmd+Shift+Z or Ctrl+Y redoes. Inputs, textareas, and note editors keep
  their native text undo/redo.

### 6. Store, sync, browser mode, and format classification

- Add optional `ink` typing to `Annotation` and the Zod schema; keep
  `sync-schemas.ts` compatible with legacy records and unknown fields.
- Persist through existing annotation store/SQLite paths; deletion uses the
  existing annotation deletion/tombstone flow. Tests must prove erase syncs
  and a stroked record does not resurrect after deletion.
- `.theorem-backup` export/restore and `validateSyncPayloads` schema
  validation must preserve additive `ink` fields; add round-trip tests for a
  library containing ink and a restore test for an older backup without ink.
- Ink color/width preferences go into optional `readerSettings` fields with
  defaults and migration compatibility, and `ReaderSettingsSchema` in
  `sync-schemas.ts` must be extended to accept/preserve them. Note that nested
  `ReaderSettingsSchema` is a non-passthrough `z.object`, so omitting the
  fields would strip preferences during sync validation; older peers may
  still strip the preference field, which is acceptable as ink annotations
  remain intact. Add settings schema/migration tests.
- Browser mode (`pnpm dev`, `!isTauri()`) uses the same shared frontend
  rendering/drawing implementation and existing browser local persistence
  (Zustand persist/IndexedDB paths) for draw/erase/restore on reload; it
  attempts no Tauri sync commands.
- Format classification follows existing `isFixedLayout(format)`: PDF/CBZ/CBR
  use page/image anchors; EPUB/MOBI/AZW/AZW3/FB2/RSS use reflow anchors. A
  pre-paginated EPUB is a documented known limitation and follows the reflow
  path in this change.
- Reader annotation state is reactive, not a one-time snapshot: `Reader.tsx`
  currently copies `getBookAnnotations(activeDocId)` into local state and calls
  `loadAnnotations` only when its book-ready effect runs, without subscribing
  to `libraryStore.annotations`. Add a subscription/controller path keyed by
  `activeDocId` (covering both book ids and RSS synthetic EPUBs
  `rss:{articleId}`) so ink additions, erasures, Undo/Redo, Ink tab deletions,
  and incoming sync events immediately update local PDF annotations props, the
  annotation panel, and `FoliateEngine` ink state. Expose incremental engine
  `add/remove/updateInkAnnotation` operations for affected sections/pages
  (invalidate content/overlay caches as needed) instead of reloading the whole
  book/article on every stroke; keep text highlight annotation handling
  isolated. RSS article Ink navigation/panel uses `activeDocId` and the same
  `annotation-source` resolution as text annotations; add RSS article ink
  regression tests and user docs.

## Risks / Trade-offs

- **Ink-as-note leakage into text-only surfaces**: placeholder note fields
  could appear in Daily Review, Workbench, statistics, share, or Markdown
  export. → Use one shared ink-category predicate across all consumers, add
  regression tests per surface, include legacy PDF drawings, and update docs.
- **Anchor fragility across unusual EPUB DOMs** (scripts, transformed layout,
  images/SVG, RTL/vertical writing): point hit-testing can fail or pick a
  distant character. → Explicit fallback hierarchy (text -> nearest block ->
  section flow), per-character rect offsets, resilient per-point redraw that
  skips only bad points, and fixtures covering odd XHTML, images, RTL/vertical
  text, fixed layout, and missing text.
- **Reflow can stretch or bend a stroke** because points follow characters;
  this is the accepted trade-off for content-anchored handwriting. → Keep
  per-point offset relative to the anchored glyph/block, simplify points, and
  test common reflow cases (font size, width, flow switch).
- **Large ink payloads and slow redraws** on long notes or dense strokes. →
  Simplify/quantize at commit, cap points per stroke, cache anchor resolution
  per section/layout generation, and render only active page/section.
- **Mixed-version sync data loss or crashes** if a validator strips the new
  field or treats ink as a strict enum. → Keep the additive payload with
  legacy-visible note fields, dual-write PDF legacy fields, test old/new
  records through Zod and Rust sync scenarios, and bump protocol only with a
  migration path.
- **Undo/Redo interacting with synced tombstones** (re-adding an erased stroke).
  → Restore/delete through the same store/sync paths with the original id and
  updated timestamp, test delete-then-undo ordering, and avoid stale
  resurrection.
- **Comic fixed-layout vs scroll coordinates** differ (continuous long strip
  in scroll mode, pre-paginated pages in paged mode). → Anchor to the comic
  page image element with normalized coords and test resize, mode switch, and
  page isolation in both modes.
- **Touch gesture conflicts / accidental marks** on Android and desktop
  trackpads. → Single active pointer, pointer capture, `touch-action: none`,
  minimum stroke length, cancellation on cancel/blur, clear Done/Esc/Android
  back exit, pinned top bar/panel in drawing mode, and tests that drawing mode
  suppresses selection and page swipes without breaking navigation controls.
- **Pre-paginated EPUB misclassification**: foliate view can detect
  `rendition.layout === "pre-paginated"` while format classification treats
  EPUB as reflowable. → Documented as known limitation; add a follow-up task
  only if real fixtures require it.
- **Browser persistence differences**: browser storage uses non-SQLite paths
  and cannot sync. → Use shared rendering logic with the existing browser
  store abstraction, add reload test, and keep sync Tauri-only.
- **PDF rotation and legacy ink**: legacy `drawingData` lacks creation-rotation
  metadata, so rotated pages can misplace old strokes. → Store new PDF ink in
  canonical unrotated coordinates with rotation/scale conversion; render
  legacy strokes best-effort without data loss and document the limitation.
- **RSS synthetic EPUB content changes**: regenerated article XHTML can shift
  anchors when content changes. → Per-point fallback/skip policy plus a
  refetched-content regression fixture.
- **Narrow mobile panel overflow/accessibility**: many controls on a phone
  width can hide exit or break keyboard access. → Wrap/scroll layout, safe-area
  tokens, shared `src/ui` controls, aria labels/focus handling, and responsive
  + accessibility tests covered by `pnpm check:design`.
- **Stale annotation snapshot while reading**: existing `Reader.tsx` loads
  annotations once per book-ready effect, so synced/panel changes could miss
  the open page. → Subscribe to the active book's annotation store slice and
  incrementally update PDF/Foliate engine and panel state; test live sync and
  panel deletion/undo without reopening the book.
- **Runtime patch workflow**: new untracked files under `foliate-js-runtime`
  fail `sync-foliate-js.sh --refresh-patches`. → Implement ink within existing
  tracked runtime files and refresh patches; update the sync script only if a
  new owned file is truly needed, then run `pnpm foliate:check`.

## Migration Plan

Standalone repository-level `GLOSSARY.md`/ADR files are deferred until after
implementation/review; canonical terms and architecture decisions remain in
this design document for this change.

1. Add the optional `ink` field, shared ink-category predicate, and
   compatibility readers/filters first; keep reading legacy PDF `drawing`
   records and existing highlight/note annotations; update text-only
   consumers and docs.
2. Ship the unified top-bar panel/state machine and PDF tool parity; have PDF
   strokes dual-write legacy `drawing` fields plus the versioned `ink` payload;
   remove the old floating toolbar only after all PDF tools are reachable and
   tested.
3. Enable reflowable ink anchoring/rendering and session history/shortcuts,
   including browser-mode behavior; then enable fixed-layout comic ink in both
   paged and scroll modes.
4. Update docs (`docs/reader.md`, `docs/user/highlights-and-notes.md`,
   `docs/user/annotate-pdfs.md`) and add Vitest/Rust sync coverage. Rollback is
   additive: disable the top-bar entry/ink rendering while legacy annotations
   remain readable; unknown ink records are preserved.

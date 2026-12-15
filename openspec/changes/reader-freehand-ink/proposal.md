# Proposal

## Why

Readers can already highlight text and draw with a pen in PDFs, but freehand
handwriting is unavailable in reflowable books and PDF's pen lives in a
separate bottom-right toolbar. Readers who annotate on the page need one
top-bar pen across every supported book format, with ink that stays attached
to the text it was written beside when fonts, window size, pagination, or
devices change.

## What Changes

- Add a top-bar **Pen** button in the reader for every book format. Clicking it
  opens a unified annotation panel whose active tool controls reading gestures:
  only **Pen** and **Eraser** enter drawing mode and suppress text selection,
  tap-to-turn, and swipe-to-turn; PDF **Highlight** and **Text** keep their
  selection/click behavior. Exiting the tool/panel (including Android back)
  restores normal reading gestures and opening another reader panel exits
  drawing mode.
- Annotation panel tools on all formats: **Pen**, **Eraser**, six colors,
  three stroke widths, and session **Undo/Redo**; PDFs additionally show the
  existing **Highlight** and **Text** note tools in the unified panel and the
  bottom-right `PDFFloatingToolbar` is retired. The Eraser keeps PDF legacy
  behavior (removes highlights, ink, and text notes on click/drag) while on
  reflowable books it removes ink strokes only. The panel follows the project
  design system and remains usable/accessible on narrow viewports. The top bar
  and annotation panel stay visible whenever the annotation panel is open
  (including PDF Highlight/Text modes, not only drawing mode), with viewport
  taps, insets, Android back, and panel switching respecting that state. Default
  ink color is blue and width is medium; last-used ink color/width persist
  across books and restarts.
- Outside drawing/erasing modes, ink is visual-only (`pointer-events: none`)
  and does not intercept taps or drags. The reader annotations panel gains a
  dedicated **Ink** tab with compact entries (color swatch, Ink label,
  chapter/page location, date, Jump and Delete; no thumbnail preview in the
  first version); deleting there participates in session Undo history.
  Ink entries use a dedicated navigation path (PDF page, comic page/section,
  reflowable first-anchor CFI/section) and never fall back to text search on
  placeholder text.
- Panel color swatches route by active tool: Pen and PDF Text note use the
  persisted ink color preference (default blue), PDF Highlight uses the
  existing highlight color (default yellow), and Eraser disables/hides
  swatches. Ink preferences live in `readerSettings` with optional fields,
  defaults, migration, and `ReaderSettingsSchema` validation so they sync
  through the existing settings mechanism; older clients may strip the
  preference field while preserving ink annotations, which remains acceptable.
  Only new PDF ink uses canonical unrotated page coordinates; legacy PDF
  Highlight/TextNote/`drawingData` keep their existing layer-coordinate
  behavior.
- In drawing mode, mouse, finger, and stylus drags draw on the page (single
  active pointer; extra pointers ignored; `pointercancel`/focus loss cancels
  an unfinished stroke). Strokes are clipped to the section/page where they
  began and do not auto-scroll. While drawing, the top bar and annotation
  panel stay visible. Page navigation stays available without exiting drawing
  mode: reflowable books keep the bottom `ReaderNavbar` visible during drawing
  mode, and fixed-layout/PDF books get compact Prev/Next page controls and a
  page indicator in the annotation panel (reusing existing reader/page
  handlers), with keyboard navigation continuing to work. The Eraser drag uses
  pointer capture so it keeps erasing touched strokes across the surface while
  an unfinished Pen stroke still cancels on pointer leave/cancel.
- Add freehand ink for fixed-layout PDFs and CBZ/CBR comics stored as vector
  strokes in page-relative coordinates. New PDF ink uses canonical unrotated
  page coordinates converted to/from the current rotation/scale (legacy
  `drawingData` without rotation metadata is rendered best-effort on rotated
  pages, documented as a known limitation). PDF reuses its existing drawing
  path and new PDF strokes dual-write the legacy
  `pdfAnnotationType: "drawing"` + `drawingData` fields alongside the
  versioned `ink` payload so older peers still render them. CBZ/CBR comics
  support both paged and continuous scroll display by anchoring strokes to
  each comic page image/section with normalized page-relative coordinates.
- Add freehand ink for reflowable books (EPUB, MOBI, AZW, AZW3, FB2, and RSS
  articles) using per-point content anchoring: each sampled point anchors to
  the nearest text position plus an offset, so strokes follow text when it
  reflows or wraps differently. Points outside text anchor to the nearest
  paragraph/content block plus an offset, with a section-level fallback when
  no text block exists. Format classification follows the existing project
  classification (PDF/CBZ/CBR page-anchored; EPUB/MOBI/AZW/AZW3/FB2/RSS
  reflow-anchored); pre-paginated EPUB stays a documented known limitation for
  now.
- Persist ink strokes through the existing annotation envelope as a versioned,
  additive `ink` payload. Ink is a distinct annotation category: it is
  excluded from text-only surfaces (Daily Review, Workbench text highlight
  cards, statistics note/color counts, text share, Markdown/vault export),
  while the reader annotation panel shows jumpable/deletable **Ink** entries.
  Backup/restore (`.theorem-backup`) and schema validation preserve new ink
  records and old backups without ink. The shared frontend implementation also
  works in browser mode with the existing browser persistence; cross-device
  sync stays Tauri-only.
- Undo/Redo covers all ink changes in the current reading session (including
  erasing previously saved strokes and deleting ink from the annotations
  panel), survives exit/re-entry of pen mode and page/chapter changes, clears
  when the book closes, supports Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z / Ctrl+Y
  outside text editors, and restores the original annotation id with a
  timestamp strictly newer than the deleted tombstone (bumping +1ms on a
  same-millisecond tie because Rust sync lets deletion win ties), while
  clearing/superseding local deletion tombstones and canceling or overriding
  pending tombstone writes/purge effects for a rapid erase→undo. Entering
  immersion reading, speed reader, or PDF presentation mode exits drawing
  mode. Any page/chapter/layout/rotation change or mode exit during an active
  stroke cancels the unfinished stroke. The open reader subscribes to the
  active document's annotation state (`bookId` or `rss:{articleId}`), so ink
  changes from drawing, erasing, Undo/Redo, the Ink tab, and incoming sync
  update PDF/Foliate/panel rendering immediately without reopening the book or
  RSS article, using incremental engine updates where possible. Unknown
  `ink.version` or malformed ink payloads are preserved raw, skipped safely for
  rendering, and never overwrite unknown future payloads. Stroke commit uses
  default sampling bounds (~2 CSS px minimum path, ~0.75 CSS px simplification
  tolerance, max 1024 points per stroke, width levels ~1.5/3/5 CSS px scaled
  with content). Standalone GLOSSARY/ADR files are deferred; canonical terms
  and design decisions remain in `design.md` for this change.
- Update in-app docs, annotation views, and tests for the new behavior.

Out of scope for this change: pressure sensitivity, partial erasing that
splits a stroke, lasso selection/moving strokes, converting handwriting to
text, writing ink into the book file itself, and pre-paginated EPUB
fixed-layout ink.

## Capabilities

### New Capabilities

- `reader-ink`: Freehand ink annotation across the reader's supported book
  formats, including top-bar entry, annotation panel tools and gesture rules,
  reflow-safe content anchoring, fixed-layout page anchoring, erasing, undo
  history, persistence, and sync compatibility.

### Modified Capabilities

- None. No existing OpenSpec capability specs are present in this repository.

## Impact

- Reader UI: `src/features/reader/components/WindowTitlebar.tsx`,
  `src/features/reader/Reader.tsx`, new unified annotation panel, and removal
  of `PDFFloatingToolbar.tsx` usage.
- Rendering/engines: `src/features/reader/components/PDFAnnotationLayer.tsx`,
  `src/features/reader/engines/foliate-engine.ts`,
  `src/features/reader/foliate-js-runtime/overlayer.js` (and existing tracked
  runtime files such as `view.js`/`paginator.js` only as needed; no new runtime
  file without updating `scripts/sync-foliate-js.sh`), reactive annotation
  state wiring in `Reader.tsx`, and comic fixed-layout rendering in the reader.
- Data and sync: `Annotation` types in `src/core/types/index.ts`,
  `src/core/lib/sync-schemas.ts`, library store persistence, Rust annotation
  sync (`src-tauri/src/sync_annotations.rs` and related sync protocol code),
  and any required schema migration/protocol bump.
- Text-only annotation consumers to filter ink: `src/features/statistics/Statistics.tsx`,
  `src/core/lib/daily-review.ts`, `src/features/library/Annotations.tsx`,
  `src/features/library/components/DailyReviewModal.tsx`,
  `src/features/library/components/LibraryDailyReviewDeck.tsx`,
  `src/core/lib/vault-sync.ts`, share/export paths, and the reader
  annotation/highlight loading paths in `useReaderAnnotationsAndDictionary.ts`
  and `foliate-engine.ts`.
- Docs and tests: reader/annotation docs plus Vitest and Rust tests covering
  anchoring, recalculation, gesture suppression, ink category filtering,
  PDF legacy dual-write, comic scroll/paged anchoring, browser mode,
  persistence, sync compatibility, eraser/undo behavior, settings schema
  preferences, forward compatibility for unknown/malformed ink payloads, and
  cancelled strokes on mid-stroke layout changes.

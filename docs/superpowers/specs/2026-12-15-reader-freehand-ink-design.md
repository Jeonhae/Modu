# Design: Reader Freehand Ink (`reader-freehand-ink`)

Date: 2026-12-15
Status: Approved for implementation planning
OpenSpec change: `openspec/changes/reader-freehand-ink/`
Implementation order: **Approach A — phased vertical slices**

## 1. Overview and Goals

Add freehand ink annotation to Theorem's reader for every supported book
format. A single top-bar **Pen** icon button opens a unified annotation panel;
mouse, finger, and stylus drags draw freehand strokes that persist, sync, and
survive reflow/zoom/rotation. Ink is a distinct annotation category and must
not pollute text-only surfaces.

Source-of-truth requirements live in:

- `openspec/changes/reader-freehand-ink/proposal.md`
- `openspec/changes/reader-freehand-ink/specs/reader-ink/spec.md`
- `openspec/changes/reader-freehand-ink/design.md`
- `openspec/changes/reader-freehand-ink/tasks.md`

### Goals

- One top-bar Pen entry and annotation panel across PDF, CBZ/CBR comics,
  reflowable EPUB/MOBI/AZW/AZW3/FB2, and RSS synthetic EPUBs.
- Freehand ink:
  - fixed-layout pages use normalized page/image-relative coordinates;
  - reflowable books use per-point content anchors (text -> paragraph/block ->
    section flow fallback) so strokes follow text reflow.
- Pen, Eraser, six colors, three widths, session Undo/Redo, PDF Highlight/Text
  parity, browser-mode support, persistent synced ink with mixed-version
  compatibility.

### Non-Goals

- Pressure sensitivity, partial/stroke-splitting erasing, lasso/move strokes,
  handwriting recognition/OCR.
- Writing ink into EPUB/PDF/archive files.
- Exporting ink as Markdown/images; pre-paginated EPUB fixed-layout ink
  (documented limitation; stays on reflow path).
- Repository-level `GLOSSARY.md`/ADR files for now; canonical terms remain in
  the OpenSpec design document until implementation stabilizes.

## 2. Architecture and Components

### 2.1 Reader UI and annotation controller

- `WindowTitlebar.tsx`: add a **Pen** icon button (pure icon form, lucide
  `Pencil`/`PenLine` style, `aria-label`/`title` e.g. "Pen"/"Annotate", accent
  hover, active highlight). No visible text label; matches existing titlebar
  icon buttons.
- `ReaderAnnotationPanel` (anchored under top bar):
  - All formats: Pen, Eraser, six colors, three widths, Undo, Redo, Done/close.
  - PDF: additionally Highlight and Text note tools; retire
    `PDFFloatingToolbar` usage.
  - Fixed-layout/PDF: compact footer with Prev/Next page controls and page
    indicator usable during drawing mode.
  - Follows `docs/design-system.md`: shared `src/ui` components, design tokens,
    safe-area and z-index tokens, no rounded corners/bold weights, accessible
    labels/focus behavior, narrow-viewport wrap/scroll layout.
- Reader-level annotation controller state:
  ```text
  annotationPanelOpen: boolean
  activeTool: "none" | "pen" | "eraser" | "highlight" | "text"
  drawingMode = activeTool === "pen" || activeTool === "eraser"
  ```
  - Only Pen/Eraser enter drawing mode (suppress text selection, tap-turn,
    swipe-turn). PDF Highlight/Text keep selection/click behavior.
  - While the annotation panel is open (all tools, not only drawing mode), top
    bar and panel remain pinned visible and do not auto-hide;
    `shouldShowReaderChrome`, inset computation, viewport-tap handling, Android
    back, and panel switching include `annotationPanelOpen`.
  - Escape/Android back closes active tool/panel before leaving reader; opening
    another reader panel or entering immersion/speed-read/PDF presentation
    exits drawing mode and closes annotation panel.
- Color routing: Pen + PDF Text note use persisted ink color (default blue);
  PDF Highlight uses existing highlight color (default yellow); Eraser
  disables/hides swatches. Ink preferences live in optional `readerSettings`
  fields with defaults/migration and `ReaderSettingsSchema` validation
  (non-passthrough nested schema must explicitly accept them).

### 2.2 Input, gestures, and navigation

- One active pointer draws; extra pointers ignored. Only primary pointer button
  (`button === 0`) draws; context menu/right-click/pen barrel/long-press
  suppressed in drawing mode.
- `pointercancel`, pointer leave, blur, losing capture, layout/rotation/section
  changes, or mode exit during an active Pen stroke discard the unfinished
  stroke.
- Eraser drags use pointer capture and keep erasing touched strokes across the
  surface; eraser never creates ink.
- Strokes clip to the starting section/page and do not auto-scroll.
- Reflowable bottom `ReaderNavbar` stays visible (not auto-hidden) during
  drawing mode; PDF/comic panel footer Prev/Next + page indicator navigate
  without leaving drawing mode; keyboard navigation continues to work.
- `foliate-selection.ts` sets iframe document/body `touch-action: manipulation`;
  drawing mode sets `touch-action: none` and suppresses selection, restoring
  prior values on exit and re-applying on new section iframe load.

### 2.3 Data model and compatibility

Keep the existing `Annotation` envelope (`type: "note"` + legacy-visible fields)
and add an optional versioned payload:

```text
ink: {
  version: 1,
  kind: "reflow" | "page",
  color: HighlightColor,
  widthLevel: 1 | 2 | 3,
  points: [ ... ]
}
```

- **Reflowable (`reflow`)**:
  - Text anchor: `{ kind: "text", cfi, dx, dy }` where CFI locates nearest
    character/caret position (collapsed CFI supported by
    `foliate-js-runtime/epubcfi.js`; resolve by expanding to a single-character
    range and measuring its DOM rect) and offsets are relative to that glyph
    box; DOM rect coordinates handle RTL/vertical writing.
  - Block fallback: nearest paragraph/content block locator + offset from block
    box.
  - Section fallback: normalized content-flow coordinates.
- **Fixed layout (`page`)**: page identifier + normalized page/image-relative
  coordinates. PDF new ink stores canonical unrotated page coordinates converted
  to/from current rotation/scale (thread rotation/viewport from
  `pdfjs-engine.tsx`/`PageCanvas` into `PDFAnnotationLayer`). Legacy PDF
  Highlight/TextNote/`drawingData` keep existing layer-coordinate behavior;
  legacy `drawingData` rotation limitation documented. New PDF strokes
  dual-write legacy `pdfAnnotationType: "drawing"` + `drawingData` and versioned
  `ink`; new builds render once preferring `ink`. Comic page identity is section
  index/page image element (`comic-book.js` one section per image page), in both
  paged and scroll modes.
- **Classification**: shared `isInkAnnotation` recognizes new `ink` and legacy
  PDF drawing records. Ink is excluded from Daily Review, Workbench cards,
  statistics note/color counts, text share, Markdown/vault export, Reader
  `annotationsByLocation`, text selection merge flows, and Foliate text
  highlight loading/rendering/indexes. Reader annotations panel gets a dedicated
  **Ink** tab with compact rows (color swatch, Ink label, chapter/page location,
  date, Jump, Delete; no thumbnails).
- **Navigation**: dedicated ink navigation path: PDF pageNumber; comic
  page/section identity; reflow first-anchor CFI/section; never falls back to
  full-text search for placeholder `"Freehand annotation"`.

### 2.4 Rendering and performance

- Reflowable drawing shows live preview in section-local coordinates; on
  pointerup simplify/quantize (min path ~2 CSS px discarded, ~0.75 CSS px
  simplification tolerance, max 1024 points by further simplification), map
  points to anchors, commit one `Annotation`, redraw overlay.
- Resolve anchors for visible section only; cache per `(section, layout
  generation)` and invalidate on section load, font/zoom, resize, flow change,
  repagination. Unresolvable anchor falls back to block/section and skips only
  bad point.
- Render SVG ink paths in dedicated ink layer inside section overlay, not in
  foliate `Overlayer.#map`/`hitTest`; `pointer-events: none` outside active ink
  modes; z-order above text highlights/below active selection/search overlays.
- Runtime constraint: modify only existing tracked `foliate-js-runtime` files
  (`overlayer.js`, plus `view.js`/`paginator.js` only as needed); never edit
  `foliate-js` submodule. `scripts/sync-foliate-js.sh --refresh-patches` rejects
  untracked extra runtime files; run it and `pnpm foliate:check` after changes.
- Width levels ~1.5/3/5 CSS px scaled with content zoom; pressure ignored.
- Eraser hit-testing uses stroke bounds/polyline distance and deletes whole
  touched strokes; reflowable Eraser removes ink only (text highlights/notes
  keep existing popup/panel confirmation), PDF Eraser preserves legacy behavior
  (removes highlights, ink, text notes on click/drag).

### 2.5 Reactive state, history, and sync

- `Reader.tsx` currently loads annotations once per book-ready effect without
  subscribing to store changes. Subscribe to the active document's annotation
  slice keyed by `activeDocId` (book id or `rss:{articleId}`) so drawing,
  erasing, Undo/Redo, Ink tab deletion, and incoming sync update PDF props,
  Foliate engine, and panel immediately. Add incremental engine ink
  add/remove/update operations instead of full reloads.
- Session Undo/Redo covers all ink changes in current reading session (including
  panel deletes and erasing saved strokes), survives panel/tool toggle and page/
  chapter changes, clears on book close; Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z/Ctrl+Y
  outside text editors.
- Undo restores original annotation id with `updatedAt` strictly greater than
  tombstone deletion timestamp (bump +1ms on same-ms tie because Rust sync lets
  deletion win ties), removes/supersedes local `deletionTombstones`, and cancels/
  overrides pending debounced tombstone writes/purge effects for rapid erase→
  undo (tests before/during/after sync and offline/reconnect).
- Additive `ink` payload survives Rust `RawValue` sync, Zod `.passthrough()`,
  `.theorem-backup` round-trip; older backup without ink restores. Unknown
  `ink.version`/malformed ink payloads preserved raw, skipped safely for
  rendering, never downgraded/overwritten.
- Browser mode (`!isTauri()`) uses shared frontend rendering/drawing with
  existing browser local persistence; sync remains Tauri-only.

## 3. Data Flow

```text
Pointer events (mouse/finger/stylus)
  -> annotation controller (activeTool/drawingMode)
  -> format surface adapter
       reflow: live preview -> simplify -> text/block/section anchors
       fixed:  page-relative (PDF canonical rotation conversion / comic image)
  -> Annotation { type:"note", legacy fields, ink:{version:1,...} }
  -> libraryStore annotations (tombstone/sync/backup)
  -> Reader activeDocId subscription
       -> PDF props / FoliateEngine incremental ink update / Ink tab
       -> SVG/canvas ink layer redraw for visible page/section
```

## 4. Error Handling and Edge Cases

- Malformed/unresolvable anchors: fallback block/section, skip only bad point;
  malformed/unknown ink never crashes book opening or hides other annotations.
- PDF rotation/legacy records: new ink canonical transform; legacy best-effort
  documented; old peers render dual-written legacy fields.
- RSS synthetic EPUB content changes: fallback/skip policy + regression fixture.
- Mid-stroke navigation/layout/resize/rotation/mode exit cancels unfinished
  Pen stroke; pointercancel/leave/blur cancels.
- Narrow viewport panel keeps all controls and navigation reachable; no
  auto-hide stranding controls.

## 5. Testing and Verification

- Vitest/jsdom tests for controller state/history/shortcuts, panel visibility/
  responsiveness/a11y/color routing, pointer lifecycle, anchor generation/
  resolution (RTL/vertical/fallback), simplification bounds, surface filtering,
  navigation, reactive sync, browser persistence, backup/schema compatibility,
  unknown/malformed ink.
- Rust tests/sync scenarios for additive field preservation, legacy dual-write,
  tombstone strict-timestamp undo, rapid erase→undo sync, backup compatibility.
- Existing conventions: `pnpm typecheck`, `pnpm check:design`, `pnpm test`,
  `pnpm build`, `pnpm foliate:check`; Rust `cargo fmt --check`, clippy `-D
  warnings`, `cargo test --workspace --lib --tests`.

## 6. Implementation Phases (Approach A)

1. **Data and compatibility foundation**: `ink` types/schema, `isInkAnnotation`,
   surface filtering, settings schema/preferences, sync/backup/tombstone
   compatibility, dedicated navigation, tests/docs.
2. **Unified panel and PDF path**: top-bar Pen icon button, panel/state machine,
   pointer/gesture handling, PDF tool parity migration, PDF canonical page ink +
   dual-write, live subscription, panel visibility/navigation.
3. **Reflowable and runtime**: anchor utilities, simplification, Foliate runtime
   ink layer + patch refresh, reactive engine updates, RSS/browser support,
   docs.
4. **Comics and integration**: CBZ/CBR paged + scroll page anchoring, end-to-end
   regressions, full quality gates, changelog.

## 7. Documentation Follow-up

- Update `docs/reader.md`, `docs/user/highlights-and-notes.md`,
  `docs/user/annotate-pdfs.md`, `docs/sync.md`, `CHANGELOG.md` as tasks specify.
- Defer standalone `GLOSSARY.md`/ADR until implementation/review stabilizes.

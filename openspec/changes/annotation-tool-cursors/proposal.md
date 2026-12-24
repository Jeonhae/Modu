# Proposal

## Why

When an annotation tool is active, the page currently shows generic cursor shapes: crosshair for Pen and Eraser, an I-beam for Highlighter, `copy` for PDF Text, `not-allowed` for PDF Eraser, and no tool-specific cursor at all in comics. Readers cannot tell at a glance which tool is armed, and the PDF Eraser cursor suggests the action is forbidden. A tool-specific cursor on the book page makes the armed tool immediately recognizable without changing what any click or drag does.

## What Changes

- Add four fixed annotation tool icon cursors — Pen, Eraser, Highlight, and PDF Text — as 32×32 inline SVG data URLs with explicit hotspots and native CSS keyword fallbacks, defined by one shared cursor resolver.
- Show the active tool icon cursor only while a tool is active and the pointer is over a book's actionable content area in all three reading surfaces: reflowable books (EPUB, MOBI, AZW, AZW3, FB2, RSS articles), PDFs, and CBZ/CBR comics. Reader chrome, panels, popovers, scrollbars, and empty space outside the page keep their existing cursors.
- Reflowable books show the Pen, Eraser, or Highlighter icon cursor on the reflow input surface, overriding hover-target cursors while a tool is active and preserving existing cursor auto-hide behavior (`none` while hidden, current tool cursor restored on movement/tool/state changes).
- PDFs show the Pen, Eraser, or Text note icon cursor on the annotation layer; PDF Highlight shows the Highlighter icon cursor over the entire PDF page surface (the text layer; the link layer is disabled while any annotation tool is active) while keeping text selection behavior. In Text mode, existing text-note markers and Cancel/Save buttons keep `pointer`, the note editor panel keeps `default`, and its textarea keeps `text`. With no tool active, PDF cursors remain unchanged.
- Comics apply the Pen or Eraser icon cursor to comic page/image surfaces only (continuous-scroll page and image elements, and paged iframe content; the `.strip` scroll viewport and blank space outside pages keep normal cursors), using a dedicated original-cursor record that survives Pen↔Eraser switches, newly loaded or evicted comic pages, and tool exit without corrupting earlier inline styles.
- Keep native keyword fallbacks as the final entry in each cursor value (`crosshair` for Pen/Eraser, `text` for Highlight, `copy` for PDF Text) so the cursor remains usable if an image cursor cannot be displayed.
- Do not add a user preference or "precise crosshair" setting in this change; the shared resolver provides a single extension point for a later setting. No touch behavior, input routing, annotation data, persistence, sync protocol, or backup format changes.
- Update reader/annotation/module documentation, the manual E2E cursor checklist, the user-facing highlight/PDF guides, and the unreleased changelog entry, add unit and component tests for cursor resolution, hotspot alignment, and per-surface lifecycle, and verify the result on Windows/WebView2 across light, sepia, and dark reading themes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reader-ink`: Add requirements for annotation tool cursors on reflowable, PDF, and comic content surfaces, including tool/format mapping, hotspot alignment, content-area scope, fallbacks, and restoration when tools change, PDF/comic pages load or unload, or the active tool exits.
- `reflow-input`: Update the reflow hover cursor and cursor auto-hide parity requirement so active Pen/Eraser/Highlighter cursors resolve to the shared icon cursors with native fallbacks while auto-hide, restoration, and inactive hover cursors keep their current behavior.

## Impact

Affected frontend code: a new shared cursor definition module under `src/features/reader/lib/` (with the accent color sourced from `DEFAULT_ACCENT_COLOR` in design tokens); reflow cursor code in `src/features/reader/engines/reflow-input-surface.ts`, `reflow-input-bridge.ts`, `foliate-engine.ts`, comic surface adapters and drawing style handling in `foliate-ink-core.ts`, `foliate-ink-render-cache.ts`, `foliate-ink-interaction.ts`, and `comic-strip.ts`; PDF cursor handling in `PDFAnnotationLayer.tsx`, `PdfPageCanvas.tsx`, and `pdfjs-engine.css`; related tests under `tests/`; docs `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, and `CHANGELOG.md`.

No Rust, backend, dependency, CSP, persisted annotation, reader settings schema, or sync changes. Cursor data URLs use the already-allowed `img-src data:` CSP source. Touch input has no cursor and is unchanged.

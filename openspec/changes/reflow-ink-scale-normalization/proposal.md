# Proposal

## Why

Reflowable EPUB ink strokes store text/block offsets as absolute CSS pixels. Changing font size or reader zoom relocates each anchor's character/block origin but leaves the offsets unchanged, so strokes shrink, stretch, or drift relative to the text while stroke width scales correctly. The result is visibly wrong placement and geometry in a core reading-ink workflow.

## What Changes

- Add a `version: 2` reflow ink payload with scale-independent coordinates:
  - text anchors use `dxEm`/`dyEm` relative to the anchored character's computed font size;
  - text/flow block anchors use `dxEm`/`dyEm` relative to the block's computed font size and origin;
  - media/box anchors for replaced content (`img`, `picture`, `svg`, `canvas`, `video`) use normalized `fx`/`fy` fractions relative to the block box;
  - v2 section anchors normalize against the real content-flow box instead of the paginated viewport and allow finite out-of-range fractions; v1 section anchors keep their legacy viewport box and clamp behavior.
- Resolve v2 anchors from fresh DOM measurements at render time, including a browser-verified vertical text origin that stays glyph-relative across line-height/leading changes.
- Coalesce style-change redraws to settled layout geometry and cache computed font-size/box measurements within a resolution pass.
- Keep version 1 reflow rendering for existing records and test fixtures without rewriting them; all new reflow strokes are written as v2 only.
- Keep page ink (`version: 1` PDF/comic normalized coordinates) and the documented global reader-width scaling contract unchanged; explicitly document the `forcePublisherStyles` fixed-pixel boundary.
- **BREAKING (compatibility):** older builds preserve v2 reflow ink verbatim through storage, sync, and backup but skip rendering it because v2 is an unsupported ink version.
- Update the reader/sync/user documentation, changelog, peripheral ink-surface regressions (eraser, Ink tab, Undo/Redo, navigation), Rust raw-payload preservation coverage, and real browser/E2E verification.

## Capabilities

### New Capabilities

- `reflow-ink-anchoring`: Versioned, scale-independent anchor coordinates for reflowable ink strokes in EPUB/MOBI/AZW/AZW3/FB2/RSS so strokes follow text, text blocks, media boxes, and content-flow geometry across font size, zoom, line-height, reflow, pagination, resizing, and section/content changes, with explicit v1/v2 compatibility behavior.

### Modified Capabilities

None.

## Impact

- Ink types, validation, and navigation: `src/core/types/index.ts`, `src/core/lib/ink-annotation.ts`, `src/core/lib/ink-navigation.ts`.
- Reflow anchor generation/resolution: `src/features/reader/lib/ink-anchors.ts`.
- Foliate reflow rendering and interactions: `src/features/reader/engines/foliate-ink-core.ts`, `foliate-ink-render-cache.ts`, `foliate-ink-interaction.ts`, `foliate-engine.ts`.
- Documentation: `docs/reader.md`, `docs/sync.md`, `docs/user/highlights-and-notes.md`, `CHANGELOG.md`.
- Tests: `tests/ink-anchors.test.ts`, `tests/foliate-ink-render.test.ts`, `tests/ink-annotation.test.ts`, `tests/ink-backup-compat.test.ts`, related engine/integration tests, real browser/E2E EPUB scenarios, and Rust annotation sync preservation tests.
- No sync protocol change, no SQLite schema migration, no PDF/comic coordinate changes, and no reader UI redesign.

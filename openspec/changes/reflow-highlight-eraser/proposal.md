# Proposal

## Why

In reflowable books and RSS articles, the Eraser currently removes only freehand ink. Removing a text highlight requires opening `HighlightPopover` or the Annotations panel, while PDFs already erase highlights directly with the Eraser. This change closes that behavior gap with a small, focused implementation instead of a UI state-machine rewrite.

## What Changes

- In reflowable text formats (EPUB, MOBI, AZW, AZW3, FB2, and RSS articles), selecting **Eraser** deletes text annotations (`type: "highlight"` or `type: "note"`, including attached notes) touched by a click or drag, immediately and without confirmation.
- Removal is whole-annotation and exact-location only. Annotations sharing only a location prefix stay untouched. Every text record sharing the exact touched location is removed so the mark cannot reappear on reload.
- Ink strokes touched by the same gesture are still erased and remain undoable through session History. Text erasure is not added to History Undo/Redo.
- The Reader erasure callback merges engine removals with unloaded exact-location store duplicates from the current store snapshot and deletes each present text annotation once through the existing store/tombstone path. Store-absent or non-text ids do not create tombstones or cleanup.
- If the open highlight popover or note editor targets an erased annotation, Reader closes it without saving while preserving the current engine selection; unrelated UI and selections stay untouched.
- Freehand ink erasing, PDF Eraser behavior, CBZ/CBR ink-only erasing, pointer capture, gesture cancellation, and cross-section boundaries remain unchanged. No annotation schema, sync protocol, storage schema, or backup format changes.

## Non-Goals

- No session-scoped popover/NoteEditor rewrite, no general UI-context token registry, no PDF selection ownership changes, no annotation-controller reset refactor.
- No engine epoch/guarded-draw refactor or in-place overlay payload/update system; existing concurrent-write behavior stays as-is.
- No duplicate sweep outside the Eraser; popover and Annotations panel deletion keep single-target confirmation UX.
- No change to PDF annotation data, persistence, or CBZ/CBR comic eraser behavior.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reader-ink`: Reflowable/RSS Eraser removes touched text highlights/notes as well as ink; overlay path hit testing and synchronous engine removal support it; ink History remains ink-only.
- `reader-highlighting`: Eraser closes a matching open highlight popover/note editor; normal highlight editing, confirmation, and deletion flows are otherwise unchanged.

## Impact

- Reader runtime/engine: `src/features/reader/foliate-js-runtime/overlayer.js` (and refreshed runtime patch), `src/features/reader/engines/reflow-input-bridge.ts`, `src/features/reader/engines/foliate-ink-interaction.ts`, `src/features/reader/engines/foliate-engine.ts`.
- Reader wiring/UI: `src/features/reader/components/ReaderViewport.tsx`, `src/features/reader/Reader.tsx`, and a minimal `closeHighlightPopover(options?: { clearSelection?: boolean })` option on the hook's existing popover-close action in `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts` (no hook state rewrite).
- Tests: `tests/foliate-ink-overlay.test.ts`, `tests/reflow-input-engine.test.tsx`, `tests/ink-browser.test.tsx`, `tests/reader-ink-wiring.test.tsx`, `tests/reader-ink-live-sync.test.tsx`, plus a focused real-app E2E spec.
- Docs: user highlight/format docs, `docs/annotations.md`, `docs/reader.md`, `docs/modules.md`, and the `Unreleased` `CHANGELOG.md` entry.

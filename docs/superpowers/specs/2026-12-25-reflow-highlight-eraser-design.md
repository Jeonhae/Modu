# Reflow Highlight Eraser — Pragmatic Design

## Goal

Make the existing reflowable/RSS Eraser remove touched text highlights and notes immediately, without confirmation, using the existing store deletion/tombstone path. Keep the implementation small and defer UI-state-machine, PDF-selection, and epoch hardening.

## Scope

**In scope**
- `Overlayer.hitTestPath(points, padding)` and detached-safe `remove(key)` in the Foliate runtime; refresh its runtime patch.
- Engine `eraseReflowHighlights({ doc, sectionIndex, points })` exact-doc/section resolution, exact-location duplicate removal, synchronous all-overlayer key/index cleanup, and failure isolation.
- Existing reflow Eraser gesture calls the engine remover after ink removal and reports one sorted non-empty batch via `onHighlightRemove`; comic paths unchanged.
- Reader batch callback sweeps unloaded exact-location store duplicates, removes each present text annotation once, updates local state, and closes matching open popover/note editor while preserving the current selection.
- Focused tests, docs, CHANGELOG, and one real-app E2E spec.

**Out of scope**
- Session/token/target-slot rewrite, NoteEditor/HighlightPopover reset rewrite, annotation-controller document reset.
- PDF selection ownership/viewport-tap changes.
- Engine epoch/guarded-draw/overlay `update` rewrite; concurrent-write race hardening.
- Non-Eraser duplicate sweep or confirmation UX changes.
- Annotation schema, sync protocol, or storage changes.
- PDF Eraser behavior, CBZ/CBR ink-only Eraser behavior, or ink History behavior changes.

## Design

### 1. Runtime hit testing and safe removal

`Overlayer.hitTestPath(points, padding)` returns every unique non-`foliate-search:` key whose cached rects intersect the point/segment polyline. Rect intersections use closed four-sided padding (Chebyshev/L∞ distance); boundary points and corners count. Invalid points split the polyline into contiguous valid runs so segments are never bridged across an invalid point. Invalid/empty rects are skipped, non-positive or non-finite padding acts as `0`, and `hitTest(point)` stays unchanged.

`remove(key)` checks `element.parentNode` before removing and always deletes the `#map` entry, so repeated or detached cleanup cannot throw. No `update` or same-key add ordering change is needed.

### 2. Engine removal

Engine hit padding is `4 / geometry.scale` when the gesture's content matches the current bridge layer with a finite positive scale; otherwise it is `4 / normalizeViewScale(viewScale)`. Ink tolerance is untouched.

`eraseReflowHighlights` resolves loaded content from `view.renderer.getContents()` by exact `doc`/`sectionIndex`, falling back to the bridge layer only on matching doc/index, and returns `[]` on mismatch. It feature-checks `hitTestPath` and `remove` with `typeof`, calls `hitTestPath`, resolves hit keys by exact `annotation.location === key` from live `isTextAnnotation` records (no prefix matching), and removes every duplicate text record at that location from `annotations`. Because every text record at that exact location is removed, it synchronously removes the overlay key from all loaded overlayers via `overlayer.remove(key)` (including the bridge fallback layer) and deletes `annotationLocations[key]`. It does not call `view.deleteAnnotation`, routine `redraw()`, or History. Removals are returned in stable id order. `removeHighlight` keeps its existing behavior for non-Eraser callers; the Eraser path never awaits it.

`FoliateInkInteractionController.eraseAlongSegment` keeps its ink loop, then calls `host.eraseReflowHighlights` with the segment's section-coordinate points and invokes `onHighlightRemove` once for a non-empty deduped/sorted batch; empty batches do not invoke the callback. Both the host call and callback invocation are wrapped in try/catch so a failure is contained to that segment (DEV warning only, no exception escaping the gesture, ink and later segments continue). Pointer capture, cancellation, coalesced samples, ink tolerance, and cross-section boundaries stay unchanged; comic eraser code is untouched. Gesture cancellation keeps annotations already erased.

### 3. Gesture wiring and Reader cleanup

`FoliateInkDrawingOptions` gains `onHighlightRemove`. `FoliateInkInteractionController` stores it in a field like `onRemove` and assigns it in `configure(options)`. `ReaderViewportProps` gains `onHighlightRemove`, forwarded through a latest ref into `setInkDrawing`, and `Reader.tsx` wires `<ReaderViewport ... onHighlightRemove={(removed) => handleReflowHighlightRemove(removed)} />` on the reflow viewport.

`Reader.handleReflowHighlightRemove` reads one fresh `getBookAnnotations(activeDocId)` snapshot, collects engine ids plus text records whose `location === location` (strict equality) matches a removed location, dedupes ids, skips store-absent or non-text ids, and for each present text record calls `removeAnnotation(id)` once (existing deletion/tombstone path), filters local `annotations`, and clears `lastCreatedHighlightRef` if it names the id. It never calls engine removal, History, or search again.

For UI, if `editingHighlightId` matches an erased id, Reader closes the matching note editor and highlight popover without saving (discarding an unsaved draft); if only `activeAnnotation?.id` matches, it closes the popover without saving. The existing hook popover-close action becomes `closeHighlightPopover(options?: { clearSelection?: boolean })` (default `clearSelection: true` for existing callers); Eraser cleanup passes `{ clearSelection: false }` so the current engine selection is preserved. Unrelated popovers, selections, and true new-highlight editors remain untouched. No new target-slot registry or session system is introduced.

### 4. Residual risks

- No epoch/token/guarded-draw pass is included: any in-flight async highlight write, `renderAnnotationsForSection`/`loadAnnotations`, or self-heal completion can still re-add an overlay for an annotation erased concurrently. This is a documented residual risk and a follow-up if observed.
- Erasing the target of an open NoteEditor draft discards that draft by design; there is no autosave or text undo for erased annotations.

## Test plan

- `tests/foliate-ink-overlay.test.ts`: empty/single-point/fast-drag paths, padding boundary in/out, invalid/non-positive padding (`0`, negative, `NaN`, `Infinity`) acting as 0, invalid middle/invalid-only points, overlapping/multiple rects, deduped keys, search exclusion, refreshed rects after redraw, and detached `remove`.
- `tests/reflow-input-engine.test.tsx` / `tests/ink-browser.test.tsx`: update `makeOverlayerMock()` with `hitTestPath`/`remove`; exact doc/section mismatch returns `[]`, bridge fallback only on matching doc/index, all-overlayer key/index removal (including bridge fallback), stable id return order, no `view.addAnnotation`/`view.deleteAnnotation`/`redraw()` call, hit/erase of highlights and notes, mixed ink+highlight drag, duplicates, prefix preservation, empty batch no callback, host/callback throw isolation (ink and later segments continue), cancellation keeping erased text, no text History, and comic exclusion.
- `tests/reader-ink-wiring.test.tsx` / `tests/reader-ink-live-sync.test.tsx`: store duplicate sweep, dedupe ids, absent/non-text skip, one tombstone, prefix preservation, matching `lastCreatedHighlightRef` clearing, `editingHighlightId` close (NoteEditor + popover) with selection preserved, `activeAnnotation?.id`-only close (popover only) with selection preserved, unrelated UI/selection/new-highlight editor staying open, and default `clearSelection: true` existing-call behavior not regressing.
- `e2e/specs/reflow-highlight-eraser.test.mjs`: real-app highlight + note + ink erase, no confirmation/popover, persisted removal, ink History Undo restores ink only, restart persistence in store/Workbench Notes.
- Update docs and run all gates/Workflow follow-up listed in `openspec/changes/reflow-highlight-eraser/tasks.md`.

# Reflow Highlight Eraser — Pragmatic Design

## Goal

Make the existing reflowable/RSS Eraser remove touched text highlights and notes immediately, without confirmation, using the existing store deletion/tombstone path. Keep the implementation small and defer UI-state-machine/PDF-selection/epoch hardening.

## Scope

**In scope**
- `Overlayer.hitTestPath(points, padding)` and detached-safe `remove(key)` in the Foliate runtime; refresh its runtime patch.
- Engine `eraseReflowHighlights({ doc, sectionIndex, points })` hit resolution, exact-location duplicate removal, synchronous overlay removal, derived location-index update.
- Existing reflow Eraser gesture calls the engine remover after ink removal and reports one sorted batch via `onHighlightRemove`; comic paths unchanged.
- Reader batch callback sweeps unloaded exact-location store duplicates, removes each present text annotation once, updates local state, and closes a matching open popover/note editor.
- Focused tests, docs, CHANGELOG, and one real-app E2E spec.

**Out of scope**
- Session/token/target-slot rewrite, NoteEditor/HighlightPopover reset rewrite, annotation-controller document reset.
- PDF selection ownership/viewport-tap changes.
- Engine epoch/guarded-draw/overlay `update` rewrite; concurrent-write race hardening.
- Non-Eraser duplicate sweep or confirmation UX changes.
- Annotation schema, sync protocol, or storage changes.
- PDF Eraser behavior, CBZ/CBR ink-only Eraser behavior, or ink History behavior changes.

## Design

### Runtime hit testing

`Overlayer.hitTestPath(points, padding)` returns deduped non-search keys whose cached rects intersect the polyline. Each rect is expanded by closed padding (`padding` finite positive else `0`); points/segments at exactly the boundary count. Invalid points split the polyline into contiguous valid runs so segments are never bridged across an invalid point. Invalid/empty rects are skipped. `hitTest(point)` stays unchanged.

`remove(key)` checks `element.parentNode` before removing and always deletes the `#map` entry, so repeated or detached cleanup cannot throw. No `update` or same-key add ordering change is needed.

### Engine removal

Engine padding is `4 / geometry.scale` when the gesture's content matches the bridge layer's doc/index and scale is finite positive; otherwise `4 / normalizeViewScale(viewScale)`. Ink tolerance is untouched.

`eraseReflowHighlights` resolves loaded content by exact `doc`/`sectionIndex` from `view.renderer.getContents()`, falls back to the bridge layer only on matching doc/index, and returns `[]` on mismatch. It feature-checks `hitTestPath` and `remove` with `typeof`, calls `hitTestPath`, resolves keys by exact `annotation.location === key` over live `isTextAnnotation` records (no prefix matching), removes every duplicate record at that location from `annotations`, removes overlay keys synchronously from every loaded overlayer (including the bridge fallback layer) when no live text sibling remains, and keeps `annotationLocations[location]` pointing at a remaining live record or deletes it. No `view.deleteAnnotation`, no routine `redraw()`, no History. Returns removals sorted by id. `removeHighlight` keeps its existing behavior for non-Eraser callers; the Eraser path never awaits it.

### Gesture and Reader

`FoliateInkInteractionController.eraseAlongSegment` keeps its ink loop, then invokes `host.eraseReflowHighlights` with the segment points and calls `onHighlightRemove` once with a deduped/sorted non-empty batch. Pointer capture, cancellation, coalesced samples, and cross-section boundaries stay unchanged. Comic eraser code is untouched.

`ReaderViewport` forwards `onHighlightRemove` through a latest ref into `setInkDrawing`. `Reader.handleReflowHighlightRemove` reads one fresh `getBookAnnotations(activeDocId)` snapshot, collects engine ids plus text records whose `location` exactly matches a removed location, dedupes, skips absent/non-text ids, and for each present text record calls `removeAnnotation(id)` (tombstone), filters local state, and clears `lastCreatedHighlightRef` if matching. If `editingHighlightId` matches an erased id, close the matching note editor and highlight popover without saving; if only `activeAnnotation?.id` matches, close the popover without saving. Leave unrelated UI/selection/new-highlight editor alone.

### Residual risks

- A highlight created/updated by an in-flight async engine operation could still race an eraser gesture; guarded epochs are explicitly deferred.
- Erasing the target of an open draft discards the draft by design.

## Test plan

- `tests/foliate-ink-overlay.test.ts`: path hits, invalid middle point, padding boundary, search exclusion, dedupe, redraw refresh, detached remove.
- `tests/reflow-input-engine.test.tsx` / `tests/ink-browser.test.tsx`: exact doc/section, highlight/note whole removal, duplicates, prefix preservation, mixed ink+highlight drag, cancellation keeps erased text, no History, comic exclusion.
- `tests/reader-ink-wiring.test.tsx` / `tests/reader-ink-live-sync.test.tsx`: store duplicate sweep/dedupe, absent skip, one tombstone, matching open UI closes, unrelated UI stays.
- `e2e/specs/reflow-highlight-eraser.test.mjs`: real-app erase + persistence + ink History Undo.

# Design

## Context

Reflowable highlights and notes are `Annotation` records (`type: "highlight"` or `type: "note"`, identified by `isTextAnnotation`) rendered by Foliate's `Overlayer` under `annotation.location`. `Overlayer.hitTest(point)` returns only the topmost entry and includes search overlays. `FoliateInkInteractionController.eraseAlongSegment` currently checks only freehand ink strokes and reports them through the existing `onRemove` ink callback (which records History in Reader). Reader deletes highlights through the store and sync tombstone path; text deletion is already outside History.

## Goals / Non-Goals

**Goals:**
- Reflowable/RSS Eraser removes touched text highlights/notes whole, immediately, without confirmation.
- Remove all text records at the touched exact location, including unloaded store duplicates, without prefix matching.
- Keep ink erasing and History behavior unchanged; PDF and CBZ/CBR behavior unchanged.
- Keep the change small: extend the existing gesture, runtime hit test, engine remover, and Reader batch callback.

**Non-Goals:**
- No UI session/token/target-slot rewrite, no PDF selection changes, no annotation controller document-reset refactor.
- No engine epoch/guarded-draw/overlay-update rewrite.
- No changes to HighlightPopover/NoteEditor/Annotations panel confirmation UX or non-Eraser duplicate sweep.

## Decisions

### 1. Runtime path hit test and safe removal

Add `Overlayer.hitTestPath(points, padding)` returning deduped non-search keys whose cached rects intersect the polyline. Rect intersections use closed padding (Chebyshev distance): a point/segment at exactly the padding boundary counts. Invalid points split the polyline into valid runs; invalid/empty rects are skipped; invalid/non-positive padding acts as `0`. Keep `hitTest(point)` unchanged. Make `remove(key)` tolerate an already-detached element (`element.parentNode` check before removal) so cleanup never throws. No synchronous `update` or same-key add ordering changes are needed.

Section-coordinate hit padding is `4 / geometry.scale` when the gesture's matched content is the current bridge layer with a finite positive scale, otherwise `4 / normalizeViewScale(viewScale)`; ink tolerance is unchanged.

### 2. Engine removes hits and reports one batch

Add `eraseReflowHighlights({ doc, sectionIndex, points })` to `FoliateInkInteractionHost` and implement it on `FoliateEngine`. Resolve loaded content from `view.renderer.getContents()` by exact `doc` and `sectionIndex` (falling back to the bridge layer only on matching doc/index; otherwise return `[]`). Hit the matched section overlayer, resolve hit keys by exact location from live `annotations` filtered with `isTextAnnotation`, and never use `startsWith` or `view.deleteAnnotation`.

For each touched location key with one or more live text records, remove every matching text record from `annotations`; remove the key synchronously from all loaded content overlayers via `overlayer.remove(key)` only when no live text record remains at that exact location; update `annotationLocations` to a remaining live text record or delete it when none remains. Return removed records in stable id order. Do not call `redraw()` during routine erasure.

`eraseAlongSegment` keeps its ink behavior and then calls `eraseReflowHighlights` with the section-coordinate points, reporting non-empty results once through `FoliateInkDrawingOptions.onHighlightRemove` (wired through `ReaderViewport` with a ref like `onInkAnnotationRemove`). Comic paths never call it. Gesture cancellation keeps annotations already erased; later segments stop.

`FoliateEngine.removeHighlightCore(id)` may be a small synchronous helper shared by the eraser's removals, but no broader deletion refactor is required. `removeHighlight` may keep its existing behavior for non-Eraser callers; the Eraser path never awaits it.

### 3. Reader batch callback handles store duplicates

`Reader.handleReflowHighlightRemove(removed)` takes one fresh `getBookAnnotations(activeDocId)` snapshot. It builds a set of removed ids and exact locations, sweeps text annotations whose `location === location` (strict equality), dedupes ids, and for each id present as a text annotation in the snapshot: calls `removeAnnotation(id)` once (store deletion/tombstone), filters local `annotations`, and clears `lastCreatedHighlightRef` if it names the id. Store-absent or non-text ids are skipped. It never calls engine removal, History, search, or bookmark logic again.

For UI, if the open popover/note editor targets an erased id (`editingHighlightId` or `activeAnnotation?.id`), Reader closes that matching popover/editor (discarding an unsaved draft) using the existing hook close actions. Unrelated popovers, selections, and the new-highlight editor remain untouched. No new target-slot registry or session system is introduced.

### 4. Tests, docs, and gates

Tests cover overlay path hits/invalid runs/padding/search exclusion/detached remove; engine exact-doc/section hit, whole-note/duplicate removal, stable order, no prefix match, no redraw; gesture ink+highlight mix, cancellation, no History, comic exclusion; Reader store duplicate sweep/dedup/absent skip/one tombstone/UI matching close; and one real-app E2E flow. Update user/developer docs and unreleased CHANGELOG. Verify with focused Vitest suites, typecheck, `pnpm foliate:check` after refreshing the runtime patch, and the repository gates required by `AGENTS.md` before commit.

## Risks

- Concurrent in-flight highlight writes are not guarded by an epoch/token pass in this minimal change (documented residual risk; follow-up if observed).
- If a highlight is erased while its NoteEditor draft is open, the draft is discarded by design; no autosave/undo for erased text.

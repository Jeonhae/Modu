# Spec Delta

## REMOVED Requirements

### Requirement: Eraser behavior by format
**Reason**: Reflowable books and RSS articles now erase touched text highlights and notes as well as ink strokes, so the ink-only reflow contract is obsolete.
**Migration**: No data or sync migration. Existing annotations, deletion tombstones, and ink history use their existing paths.

## ADDED Requirements

### Requirement: Eraser removes touched text highlights and ink by format
PDF Eraser SHALL remove touched highlights, ink strokes, and text notes as before. CBZ/CBR Eraser SHALL remain ink-only. On reflowable books and RSS articles, the Eraser SHALL remove every touched text annotation (`highlight` or `note`, including attached notes) and ink stroke whole, immediately and without confirmation. Only ink erasing SHALL be undoable in session History.

#### Scenario: Reflowable and RSS Eraser removes highlights and ink whole
- **WHEN** the reflowable or RSS Eraser clicks or drags across highlights, note-bearing highlights, and ink strokes, including overlapping marks
- **THEN** every touched text annotation and ink stroke is removed whole with its attached note, untouched marks remain, and no highlight popover or confirmation appears

#### Scenario: Reflowable highlight erasing stays outside ink history
- **WHEN** a reflowable/RSS highlight is erased and the user invokes History Undo or Redo
- **THEN** the erased highlight and note stay deleted while ink erasures remain undoable and redoable

#### Scenario: Cancellation keeps earlier text erasures
- **WHEN** an eraser drag removes a highlight on one segment and is then cancelled by a second pointer, pointercancel, lost capture, layout change, or deactivation
- **THEN** the already-erased highlight stays deleted, untouched highlights remain, and only later erasing stops

#### Scenario: PDF and comic behavior is unchanged
- **WHEN** the Eraser is used in a PDF or a CBZ/CBR comic
- **THEN** PDF keeps its existing highlight/ink/text-note deletion behavior and comics remain ink-only without invoking reflow highlight removal

### Requirement: Eraser drag pointer capture and ink safety
Eraser drags SHALL use pointer capture on the active input surface, which is the parent-document input surface for reflowable content, keep erasing touched marks across the surface, and never create an ink stroke.

#### Scenario: Eraser drag uses pointer capture across the surface
- **WHEN** the Eraser is active and the user drags across multiple ink strokes, highlights, or near the page/surface edge
- **THEN** the drag keeps erasing touched marks while captured on the active input surface and never creates an ink stroke; an unfinished Pen stroke still cancels on pointercancel, lost pointer capture, or true window deactivation

### Requirement: Eraser path hit testing
`Overlayer.hitTestPath(points, padding)` SHALL return every unique non-search range key whose cached rects intersect the point or segment polyline using closed four-sided padding (Chebyshev/L∞ distance; boundary points and corners count). Invalid points SHALL split the polyline into valid runs; invalid or empty rects and `foliate-search:` keys SHALL be excluded; non-positive or non-finite padding SHALL act as `0`; `hitTest(point)` SHALL be unchanged.

#### Scenario: Fast drag and padding boundaries erase
- **WHEN** a drag segment crosses a highlight cached rect or a point/corner lies exactly at the padding boundary
- **THEN** the highlight is erased, while points just beyond the boundary, invalid-only paths, and search overlays are not

#### Scenario: Invalid middle point does not bridge a drag
- **WHEN** the point polyline contains an invalid coordinate between two valid points
- **THEN** segments are tested only inside contiguous valid runs and the invalid point never creates a false bridging hit

### Requirement: Eraser targeting and overlay removal
Reflow erasure SHALL resolve content by exact `doc`/`sectionIndex`, falling back to the bridge layer only on matching doc/index and returning no hits on mismatch. Hit padding SHALL be `4 / geometry.scale` for a matching current bridge layer with finite positive scale, otherwise `4 / normalizeViewScale(viewScale)`. `Overlayer.remove(key)` SHALL NOT throw for a detached element.

#### Scenario: No exact content and mismatched bridge removes nothing
- **WHEN** an eraser gesture has no loaded content matching its exact `doc`/`sectionIndex` and the bridge layer's doc/index also does not match the gesture
- **THEN** no text-highlight annotations are removed and no highlight annotation map entry or highlight overlay key is mutated, while ink erasing behavior remains unchanged

#### Scenario: Matching bridge layer fallback and padding
- **WHEN** an eraser gesture has no exact loaded content match but the bridge layer's doc/index matches the gesture
- **THEN** the bridge layer is used as fallback, with hit padding `4 / geometry.scale` when its scale is finite positive and `4 / normalizeViewScale(viewScale)` otherwise

#### Scenario: Detached overlay removal is safe
- **WHEN** `Overlayer.remove(key)` is called for an entry whose element is already detached (or the key is missing)
- **THEN** it deletes the map entry if present and does not throw

### Requirement: Eraser highlight failure isolation
`eraseAlongSegment` SHALL contain failures from `eraseReflowHighlights` and `onHighlightRemove` to the current segment. It SHALL catch the error (DEV warning only), SHALL NOT let it escape the gesture, and SHALL continue ink erasing and later segments.

#### Scenario: Host or callback failure does not abort the gesture
- **WHEN** `eraseReflowHighlights` throws or `onHighlightRemove` throws for one eraser segment
- **THEN** the exception is caught and reported only as a DEV warning, ink erasing still runs, later segments continue, and the gesture remains alive

### Requirement: Eraser exact-location engine removal
Reflow erasure SHALL resolve hit keys by exact location from live text annotations only, remove every duplicate at that exact location, preserve prefix-related annotations, remove overlay keys synchronously from all loaded overlayers, and delete the location index entry. It SHALL NOT call async `view.deleteAnnotation` or routine `redraw()`.

#### Scenario: Exact-location duplicates are removed together
- **WHEN** multiple text-annotation records share the touched exact location
- **THEN** all of them are removed so the mark does not reappear on reload, while annotations or bookmarks sharing only a location prefix remain

#### Scenario: Erased key and index are removed synchronously
- **WHEN** every text annotation at a touched exact location is removed
- **THEN** the overlay key is removed synchronously from every loaded overlayer (including a bridge fallback layer) and the location index entry is deleted without redraw

### Requirement: Eraser batch store cleanup
The engine SHALL report each segment's non-empty sorted removals once and SHALL NOT invoke the callback for an empty batch. Reader SHALL read one fresh active-document store snapshot, sweep exact-location text duplicates, dedupe ids, and for each id present as a text annotation SHALL call `removeAnnotation` once plus local filter; absent or non-text ids SHALL be skipped without tombstones or re-running engine removal, History, or search.

#### Scenario: Unloaded exact-location store duplicates are swept
- **WHEN** the engine reports a removed segment batch and the active store still has a text annotation at that exact location
- **THEN** Reader removes each present text annotation once and does not resurrect the mark on reload

#### Scenario: Store-absent and non-text engine ids are skipped
- **WHEN** a removed engine record is absent from the store or the store record is not a text annotation
- **THEN** Reader creates no store deletion, tombstone, or UI cleanup for that id

### Requirement: Eraser matching UI cleanup
When an erased id matches `editingHighlightId`, Reader SHALL close the matching note editor and highlight popover without saving while preserving the current engine selection. When it matches only `activeAnnotation?.id`, Reader SHALL close the popover without saving and preserve the selection. Unrelated UI, selections, and a non-bound new-highlight editor SHALL stay open.

#### Scenario: Matching open editor closes without saving
- **WHEN** the open popover or note editor targets the erased annotation (`editingHighlightId`) and has an unsaved note draft
- **THEN** both the matching editor and popover close, discard the draft, and preserve the current engine selection

#### Scenario: Active annotation-only match closes the popover
- **WHEN** only `activeAnnotation?.id` matches the erased annotation while the popover is open
- **THEN** the popover closes, preserves the current selection, and leaves unrelated UI untouched

#### Scenario: Unrelated UI stays open
- **WHEN** another annotation, selection, or non-bound new-highlight editor is open while the Eraser removes a different annotation
- **THEN** the unrelated UI, selection, and draft remain untouched

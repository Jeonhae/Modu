# Spec Delta

## REMOVED Requirements

### Requirement: Eraser behavior by format
**Reason**: Reflowable books and RSS articles now erase touched text highlights as well as ink strokes, matching PDF behavior, so the ink-only reflow contract is obsolete.
**Migration**: No data or sync migration. Existing annotations, deletion tombstones, and ink history continue to use their existing paths; only the Eraser's runtime behavior changes.

## ADDED Requirements
### Requirement: Eraser behavior for highlights and ink by format
On PDFs, the Eraser SHALL remove touched highlights, ink strokes, and text notes. On reflowable books and RSS articles, it SHALL remove touched text annotations (`highlight` or `note` annotations that are neither ink records nor legacy PDF drawing records) and ink strokes whole, with attached notes, immediately and without confirmation. Only ink erasing is undoable in session History. CBZ/CBR Eraser SHALL remain ink-only. Eraser drags SHALL use pointer capture on the active input surface.

#### Scenario: PDF Eraser keeps legacy mark deletion
- **WHEN** the PDF Eraser is active and the user clicks or drags across highlights, ink strokes, or text notes
- **THEN** each touched mark is removed as under the previous PDF toolbar behavior

#### Scenario: Reflowable and RSS Eraser removes highlights and ink whole
- **WHEN** the reflowable or RSS Eraser is active and the user clicks or drags across text highlights (including note-bearing `type: "note"` highlights and highlights with attached notes) and ink strokes, including overlapping marks
- **THEN** every touched text annotation and ink stroke is removed whole, any attached note is removed with its annotation, untouched marks remain, and no HighlightPopover or confirmation appears

#### Scenario: Reflowable highlight erasing stays outside ink history
- **WHEN** the user erases a text highlight or note-bearing highlight with the reflowable or RSS Eraser and then invokes History Undo or Redo
- **THEN** the erased annotation and its attached note stay deleted and are not restored or re-applied by History, while ink erasures remain undoable and redoable

#### Scenario: CBZ/CBR Eraser remains ink-only
- **WHEN** the CBZ/CBR Eraser is active and the user clicks or drags across ink strokes and any text annotations
- **THEN** touched ink strokes are removed whole and text annotations remain untouched

#### Scenario: Eraser drag uses pointer capture across the surface
- **WHEN** the Eraser is active and the user drags across multiple ink strokes and text highlights and near the page/surface edge
- **THEN** the drag keeps erasing all touched strokes and highlights whole while captured on the active input surface, never creates an ink stroke, and does not continue across sections or pages; an unfinished Pen stroke still cancels on pointercancel, lost pointer capture, or true window deactivation

#### Scenario: Cancellation keeps earlier text erasures
- **WHEN** the Eraser removes a text annotation on one segment of a drag and the gesture is then cancelled by a second pointer, pointercancel, lost capture, layout change, or deactivation
- **THEN** the already-erased annotation stays deleted without rollback or History restore, untouched annotations remain, and only later erasing stops

### Requirement: Eraser target resolution by exact location
Reflowable and RSS erasure SHALL resolve only live text annotations at the touched exact location from `annotations`; a missing or stale `annotationLocations` index SHALL NOT hide live records or contribute dead ones. Annotations sharing only a location prefix and non-text records SHALL remain. All text records sharing that exact location SHALL be removed so the mark cannot reappear. Duplicate sweeping is Eraser-only; popover and panel deletion keep single-target behavior otherwise.

#### Scenario: Exact-location erasure does not delete prefix-related annotations
- **WHEN** the reflowable or RSS Eraser touches a text annotation whose location is shared as a prefix by another text annotation or bookmark
- **THEN** only text annotations at the touched exact location are removed, while annotations and bookmarks with merely a matching prefix remain untouched

#### Scenario: Duplicate records at the touched exact location are removed together
- **WHEN** multiple text-annotation records share the same exact location and the reflowable or RSS Eraser touches that visible highlight
- **THEN** all text-annotation records at that exact location are removed so the highlight does not reappear after reload

#### Scenario: Unloaded exact-location duplicate store records are swept
- **WHEN** a duplicate text-annotation record at the erased exact location exists in the active document's store but was not yet loaded into the engine map
- **THEN** the Reader removes it by strict exact-location matching through the existing store, local-state, and hook cleanup paths, reload does not resurrect the highlight, and prefix-matching annotations plus search, ink, and bookmark records remain untouched

#### Scenario: Stale location index cannot hide live erasure
- **WHEN** `annotationLocations` at a touched location is missing or points to a removed or moved object while live text annotations remain in `annotations` at that exact location
- **THEN** Eraser resolution scans authoritative live `annotations`, removes the live text records and reports no dead or moved object, and only a validated live candidate may be used as a fast path

### Requirement: Exact-location erasure reaches unloaded store records
The engine SHALL report each segment's sorted removals once via batch `onHighlightRemove` (no empty call). The Reader SHALL merge engine removals with active-document text annotations at that same exact non-empty location, deduplicated, then call `removeAnnotation` and hook cleanup once per id present as a `Text annotation` in the store snapshot. Store-absent/non-text ids SHALL NOT be removed or create tombstones/cleanup. No repeat engine removal, History, or search/ink/bookmark changes.

#### Scenario: Batch removal creates one tombstone and one cleanup per id
- **WHEN** a segment removes engine records and sweeps duplicate exact-location store records, including ids absent from the store, already swept, or present only as non-text records
- **THEN** each present text-annotation id gets one store deletion, one tombstone, and one hook cleanup; store-absent or non-text ids get no deletion, tombstone, or cleanup, and History and engine removal are not invoked again

### Requirement: Eraser editor cleanup
Erasure SHALL close matched popover/dictionary/editor, discard drafts, and apply its selection rule (bound NoteEditor keeps selection; others clear only owned selection, never newer); other UI stays. Cleanup matches annotation-target slots only (popover, pinned editor, dictionary, `editingHighlightId`, `activeAnnotation`), not selection slots; new-highlight editor has selection-request slot only and stays open. Each UI has a slot, set/clear on open/close/mode/source change; dismissal rules stay.

#### Scenario: Erasing the open editor target closes it without saving
- **WHEN** a popover, dictionary, or bound note editor whose current target slot matches the erased annotation contains an unsaved note draft
- **THEN** that targeting UI closes, resets its editing state, discards the unsaved draft without saving, and applies its selection rule (a bound note editor keeps selection; a clearing layer clears only a still-matching owned selection, never a newer one)

#### Scenario: Matching selection slot is not an annotation target
- **WHEN** selection-bubble dictionary is open or loading and the Eraser removes an annotation with matching selection identity
- **THEN** cleanup does not match the selection request slot, the dictionary UI and lookup remain intact, and only annotation-target slots close

#### Scenario: Stale target slot does not close replaced UI
- **WHEN** an existing-highlight dictionary slot is replaced by opening selection-bubble dictionary, or a true new-highlight editor opens after an old popover, and the old annotation is erased
- **THEN** cleanup matches only current target slots and leaves the replacement dictionary or editor open

#### Scenario: Erasing another annotation does not proactively dismiss unrelated UI
- **WHEN** a popover, dictionary, note editor, selection, or true new-highlight note editor (no live existing annotation target bound at open) is active while the Eraser removes a different annotation
- **THEN** erasure cleanup does not close that unrelated UI, selection, or unsaved draft
- **AND** existing outside-click, scroll, resize, and Escape dismissal rules remain unchanged

### Requirement: Reflowable highlight hit tolerance
Reflowable highlight hit testing SHALL use section coordinates with a closed 4-screen-px tolerance: padding is `4 / geometry.scale` only for a matching bridge layer doc and section index with finite positive scale, else `4 / normalizeViewScale(viewScale)`. Closed expanded rects: edge/corner points count, beyond points do not. Only finite numeric points and positive-size rects are valid; invalid points split segments, invalid rects are skipped, and non-finite/non-positive padding acts as `0`.

#### Scenario: Zoomed highlight edges keep constant screen tolerance
- **WHEN** at 100% and 200% Zoom the Eraser passes exactly 4 screen CSS px from a highlight edge or corner and, in another gesture, passes beyond that tolerance
- **THEN** the boundary gesture erases the highlight at both Zoom levels, section padding scales as `4 / geometry.scale` only for the matching layer or falls back to `viewScale` for another layer/invalid geometry, the beyond-tolerance gesture does not erase, and the visual hit tolerance does not grow with Zoom

#### Scenario: Invalid drag sample does not bridge across a highlight
- **WHEN** a drag polyline contains an invalid coordinate between two valid points on opposite sides of a highlight
- **THEN** segments are tested only between adjacent valid points and the highlight is not falsely hit across the invalid point

### Requirement: Erasure survives in-flight annotation writes
An annotation load, render, `goToAnnotation`, color/note update, merge, or highlight creation resolving after erasure SHALL NOT restore its highlight, maps, overlay, or healed store location; stale continuations SHALL NOT call overlay remove/add or mutate maps. Erased id invalidates only its completion, stale self-heal SHALL NOT update it, and a live sibling at that exact location SHALL keep its payload, restored synchronously if the removed or moved id owned the key.

#### Scenario: Late render completion cannot resurrect an erased highlight
- **WHEN** an annotation load or redraw is awaiting range rendering and the same highlight is erased before it completes
- **THEN** the stale completion does not re-add the highlight or its maps, while another live annotation at that location retains ownership of the overlay key and its own color and text payload

#### Scenario: Late write cannot overwrite a re-populated exact location
- **WHEN** a pending highlight creation or annotation update completes after its target was erased and another live text annotation occupies the same exact location
- **THEN** the stale completion performs no overlay remove/add and no map mutation, and the live annotation's overlay payload remains rendered

#### Scenario: Moved annotation preserves a live sibling at its old exact location
- **WHEN** an annotation update moves an annotation away from a location still occupied by another live text annotation
- **THEN** the old overlay key is not removed from that live sibling, its color and text payload remain rendered (synchronously restored when the moved id owned the payload), and only the moved annotation renders at its new location

#### Scenario: Late navigation or self-heal cannot resurrect an erased highlight
- **WHEN** `goToAnnotation` or a render self-heal awaits navigation or search and the target annotation is erased before it completes
- **THEN** the stale completion does not seed annotation maps, re-add the overlay, or call the store to change the erased annotation's location, while live siblings continue rendering

### Requirement: Eraser-safe in-flight updates
Color and note updates SHALL keep a visible highlight's maps live and replace its overlay in place only after liveness checks, without prior removal. A merge SHALL, after its text-resolution await and target checks, commit store/local state and engine map/overlay removals or moves synchronously in one no-await block (no interleaving, not rollback-transactional); rest targets use synchronous engine removal, never async view deletion or redraw, and only liveness-guarded draws await.

#### Scenario: Eraser wins during a deferred color or note update
- **WHEN** a color or note update for a visible highlight awaits an overlay draw and the Eraser removes that highlight before the draw completes
- **THEN** the stale completion does not restore the highlight or its maps and the hook does not perform post-await writes or UI resets

#### Scenario: Pending update remains erasable
- **WHEN** a color or note update for a visible highlight is awaiting its guarded draw
- **THEN** its annotation maps and overlay stay live so the Eraser can still resolve and erase it

#### Scenario: Merge rest removal completes before guarded draws
- **WHEN** a merge commits synchronously while its guarded base draw is still pending
- **THEN** rest-target overlays are removed immediately; when the moved base's old location has no live sibling its old overlay key is removed immediately, while a live sibling keeps that key with its fresh color/text payload restored synchronously; the base maps stay live and only the guarded base draw may await

#### Scenario: Eraser wins before merge commit
- **WHEN** a merge target is erased while the merge awaits text resolution or before its synchronous commit
- **THEN** the merge aborts with no partial store, state, map, or overlay change

### Requirement: Unified synchronous text-annotation deletion
Reflow deletion paths (Eraser, merge, popover, panel, color delete) SHALL share one sync core: invalidate the id per epoch, supersede writes/nav, remove it from `annotations`, and maintain `annotationLocations`/overlays. Without a live sibling, remove its key from loaded overlayers and clear owner/index tracking; otherwise keep it, repoint the index to a live sibling, and replace owner payload on loaded overlayers. Never call async view deletion, redraw, or goTo; `removeHighlight` is async.

#### Scenario: Non-Eraser deletion discards pending updates
- **WHEN** a popover, panel, or color-picker deletion for an id runs while a guarded color, note, or render draw for that id is pending
- **THEN** the pending completion performs no overlay remove/add or map mutation, the overlay key is removed synchronously, and no async view deletion, redraw, or go-to fallback runs

#### Scenario: Shared old location preserves a live sibling
- **WHEN** a non-Eraser deletion removes an annotation whose exact location is still used by another live text annotation
- **THEN** that location's overlay key and the live sibling's payload remain, synchronously restored on every loaded overlayer holding that key with the sibling's color/text when the deleted id owned the payload, while only the deleted id's map entries are removed and owner tracking is updated

#### Scenario: Restored sibling payload survives redraw
- **WHEN** owner removal or location move synchronously replaces a shared key with the live sibling's fresh color/text
- **THEN** the runtime entry stores the new draw/options so `redraw()` keeps rendering the sibling payload and never restores the removed/moved owner's old payload

#### Scenario: Overlay replacement preserves stacking and map order
- **WHEN** `update(key, draw, options)` replaces an existing non-search overlay or same-key `add` replaces an existing range key among multiple overlapping range entries
- **THEN** the replacement element takes the old element's position in the overlay, the runtime map entry and its iteration order stay unchanged, missing/search update keys are a no-op, and later `redraw()` keeps the updated payload and stable order

#### Scenario: Shared location keeps live location index
- **WHEN** one id at a shared exact location is deleted, moved, or dropped while another live text annotation remains there, whether `annotationLocations` previously named the target or a sibling
- **THEN** `annotations` loses only target ids, `annotationLocations` retains or repoints that location to the deterministic live sibling and never the removed/moved object, the sibling overlay stays, and the index/cache/last-key cleanup happens only when no live text annotation remains

#### Scenario: Activation rejects stale location index
- **WHEN** `handleShowAnnotation` receives an overlay location whose `annotationLocations` entry points to a removed or moved object while a live sibling remains in `annotations`
- **THEN** activation ignores the stale candidate, rescans exact live text annotations to resolve the sibling, and never emits the deleted/moved id, old text, or old color

### Requirement: Per-annotation guarded draws share the id write token
Every engine text-annotation guarded draw, including each `renderAnnotationsForSection` step, SHALL share and re-check the annotation id's load generation, write token/version, and liveness. Immediately before `overlayer.add`, it SHALL read that id's current live payload from the engine maps rather than a pre-await snapshot. A newer write or render for the same id SHALL supersede older same-id draws, and a stale render SHALL NOT restore old color or text.

#### Scenario: Late render cannot overwrite a newer color or note update
- **WHEN** a section render holds an older annotation snapshot while a color or note update for the same id supersedes it during an await
- **THEN** the stale render step performs no `overlayer.add`, and the updated color or text payload remains rendered

### Requirement: Text-annotation write epochs and supersession
Each annotation load SHALL clear the engine's erased-id set and supersede all older pending text-annotation writes, renders, and navigation completions; an id in the new authoritative snapshot SHALL render. A newer render for a section SHALL supersede an older render for that section without cancelling other sections. A newer write or navigation for an annotation id SHALL supersede an older one for that id only.

#### Scenario: New load clears erased ids and supersedes stale work
- **WHEN** a newer annotation load starts while an older render or write is pending or reloads an id erased in the previous load epoch
- **THEN** the older completion cannot mutate maps or overlays or run render/redraw against newer maps, the reloaded id renders from the new authoritative snapshot, and loaded sections re-render even if their overlayers were previously marked populated

#### Scenario: Same-section render supersedes without affecting another section
- **WHEN** two renders for one section overlap while another section also renders
- **THEN** the older same-section render stops while the other section and live siblings finish

#### Scenario: Populated-overlayer no-op render does not cancel an in-flight render
- **WHEN** a non-force render for a section whose overlayer is already populated returns early while another render for that section is pending
- **THEN** the in-flight render is not superseded or cancelled

### Requirement: Annotation snapshot loads clear stale overlay keys
When `loadAnnotations` replaces the engine annotation snapshot, it SHALL synchronously remove every previous text-annotation location key from all loaded content overlayers before clearing and setting maps, clearing or repointing payload-owner tracking for removed/moved keys, without removing `foliate-search:` keys, ink groups, or selection chrome. Keys absent or moved in the new snapshot SHALL not stay visible or eraser-matchable, including after `redraw()`.

#### Scenario: Snapshot removal, move, or duplicate drop clears old overlay keys
- **WHEN** a new annotation snapshot omits a previously loaded text annotation, moves the same annotation id to a new location, or drops a duplicate old location
- **THEN** the old overlay key disappears synchronously from all loaded overlayers, stale payload-owner tracking clears or repoints, the Eraser cannot match that stale key, and `redraw()` does not resurrect it while search, ink, and selection keys remain untouched

### Requirement: Text-annotation epoch reset on book lifecycle
One private engine reset primitive SHALL run at `open()` before any await, in `destroy()`, and at `loadAnnotations`: remove loaded text overlay keys (never search/ink/selection keys), increment generation/invalidate older write/render/nav tokens, then clear erased ids, maps, section caches, populated and payload-owner tracking; return the generation. `loadAnnotations` resets before early returns and captures it; stale work SHALL NOT mutate new maps/overlays/store or redraw/comic-sync.

#### Scenario: New book open or destroy invalidates old-book work
- **WHEN** a pending write, render, self-heal, or navigation from an old book resolves after a new book open or destroy
- **THEN** it changes no map, overlay, or store state belonging to the new book and performs no redraw or comic sync

#### Scenario: Early-return load still resets the epoch
- **WHEN** `loadAnnotations` returns early because the view or book is absent
- **THEN** the epoch reset still increments generation, invalidates older tokens, clears erased ids, maps, section caches, populated-overlayer tracking, and payload-owner tracking before returning

### Requirement: Ink snapshot loading survives text epoch reset
Normal `loadAnnotations` SHALL still call `inkRenderer.loadInkAnnotations(fullSnapshot)` after the text epoch reset and before filtering/writing text maps, preserving ink reload, pending-refresh cancellation, layout/revision advance, cache clearing, and `renderedOverlayers` rebuild. Early returns after reset SHALL NOT reload ink, and reset SHALL NOT mutate ink snapshots, keys, or caches.

#### Scenario: Normal load reloads ink snapshot after text reset
- **WHEN** normal `loadAnnotations` runs with ink and text annotations while loaded sections exist
- **THEN** the text epoch reset removes only text overlay keys, then `loadInkAnnotations` receives the full snapshot, reloads ink, cancels pending refresh, advances layout/revision, clears ink caches, and rebuilds rendered overlays before text filtering and rendering

#### Scenario: Early-return reset leaves ink untouched
- **WHEN** `loadAnnotations` returns early because the view or book is absent while ink annotations and caches exist
- **THEN** the text epoch reset still runs, `loadInkAnnotations` is not called, and no ink snapshot, ink overlay key, cache, layout generation, or revision changes

### Requirement: Destroy resets text epoch before view teardown
`destroy()` SHALL run the private text epoch reset before closing, removing, or nulling `view` and before overlay/renderer teardown that could drop loaded overlayers, while `view.renderer.getContents()` is still available. It SHALL reset safely when view or book is absent, invalidate old-epoch work, leave ink to existing ink teardown, and keep final map/cache clears as idempotent fallback.

#### Scenario: Destroy removes text keys before view teardown
- **WHEN** `destroy()` runs with loaded sections, text overlays, and pending old-epoch writes, renders, or navigations
- **THEN** the text epoch reset removes text overlay keys from loaded overlayers before `view.close`/`view.remove`/`view = null`, increments generation, invalidates old work, and clears text maps/caches/owners while ink state is untouched by reset and later stale completions mutate nothing

#### Scenario: Destroy without view or book still resets safely
- **WHEN** `destroy()` runs while `view` or `book` is already absent
- **THEN** the text epoch reset still increments generation and invalidates old tokens without throwing, and the existing final clears remain harmless idempotent cleanup

### Requirement: Guarded draws resolve current content after awaiting
After the final await and liveness check, a guarded draw SHALL re-resolve current section content/overlayer/document, resolve the anchor, then call `overlayer.add`; it SHALL NOT reuse a pre-await overlayer or call `view.addAnnotation`/`draw-annotation`. Resolution/add/content/range failures skip only that draw quietly—no throw, navigation, scroll, store write, or cleanup—leaving siblings live; stale/erased draws mutate nothing, and only erasure/supersession makes `addHighlight` return `null`.

#### Scenario: Deferred draw targets replaced section content, not pre-await overlayer
- **WHEN** a guarded draw awaits and the resolved section's content or overlayer is replaced or unloaded before the draw completes
- **THEN** the stale pre-await overlayer receives no add, and if current content remains valid the overlay is added to the current loaded overlayer and document instead

#### Scenario: Resolution or overlay add failure skips that draw quietly
- **WHEN** navigation or anchor resolution throws/rejects or returns null, undefined, or a non-finite/non-negative-integer index, anchor is missing/non-function/throws or yields no range, or `overlayer.add` throws
- **THEN** only that draw is quietly skipped without an escaping throw, navigation, scrolling, store write, self-heal, or overlay cleanup, while other live annotations still render and `loadAnnotations` resolves

#### Scenario: Anchor fallback and missing current content skip without navigation
- **WHEN** the resolved section has no current content/overlayer, or a valid section's anchor is missing/fails and the `findRangeByText(doc, selectedText)` fallback finds no valid range after the final await
- **THEN** the guarded draw quietly skips, performs no overlay remove/add or map mutation, and does not navigate, scroll, self-heal, or write the store

#### Scenario: Ordinary draw failure does not cancel highlight creation
- **WHEN** `addHighlight`'s guarded draw skips quietly because navigation, anchor, or `overlayer.add` failed while its id stays live and its operation is not superseded
- **THEN** `addHighlight` returns the live annotation rather than `null`, whereas erasure or supersession returns `null`

### Requirement: New text annotations seed maps synchronously
`addHighlight` and new-id `addAnnotation` SHALL synchronously insert live text entries into `annotations` and, for a non-empty location, point `annotationLocations` at a deterministic live text annotation there before any await. While the target is live and current, an ordinary guard failure quiet-skips and keeps maps for later renders; only erasure or supersession prevents further map/overlay mutation (erasure removes it via the shared core; `addHighlight` returns `null`).

#### Scenario: Creation maps live before first await
- **WHEN** `addHighlight` or new-id `addAnnotation` starts a guarded draw that awaits navigation or anchor resolution
- **THEN** before the first await its live text entry is in `annotations` and, with a non-empty location, `annotationLocations` points to a deterministic live text annotation there, so Eraser or panel deletion can resolve and invalidate it while pending

#### Scenario: Deletion during pending creation prevents late seeding
- **WHEN** the target of a pending `addHighlight` or new-id `addAnnotation` is erased or panel-deleted during its guard await
- **THEN** the delayed completion re-adds nothing to `annotations`, `annotationLocations`, or overlays, `addHighlight` resolves `null`, and `addAnnotation` resolves quietly

#### Scenario: Ordinary guard failure keeps entry-seeded maps
- **WHEN** navigation, anchor, content, or `overlayer.add` resolution fails for a still-live current target of `addHighlight` or new-id `addAnnotation`
- **THEN** the draw quiet-skips but leaves the maps seeded at entry, a later render still draws the annotation, and `addHighlight` returns the live annotation

### Requirement: Guarded draw anchor validity
Guarded draws SHALL accept an anchor only when it is a non-null object with callable `getClientRects` and not a collapsed Range (`collapsed === true`); no `instanceof Range` check is allowed, so cross-realm Ranges, FB2/MOBI Element anchors, and test fakes count, and empty current rects are not alone invalid. A missing, non-function, throwing, or invalid anchor SHALL try same-predicate `findRangeByText`; only when both are invalid does the draw quietly skip.

#### Scenario: Cross-realm Range and Element anchors are valid
- **WHEN** an anchor yields a cross-realm `Range` or an FB2/MOBI `Element` with callable `getClientRects` and is not collapsed
- **THEN** the guarded draw accepts it even with empty current rects, and no `instanceof Range` check rejects it

#### Scenario: Collapsed or invalid anchor falls back to text
- **WHEN** the anchor is missing, not a function, throws, yields a collapsed `Range` (`collapsed === true`), or yields a non-object or object without callable `getClientRects`
- **THEN** the guarded draw tries `findRangeByText` with the same validity predicate and draws only if that fallback anchor is valid; otherwise it skips quietly

### Requirement: Render-time resilient text precheck
`renderAnnotationsForSection` SHALL keep its resilient precheck for live, current-token text annotations: if resolved section differs, the trimmed first 30 `selectedText` chars are in the loaded section's current doc, `findRangeByText` succeeds, and `view.getCFI(sectionIndex, range)` yields a valid new location, heal via shared same-id move rules before the guarded draw. Stale/erased/superseded targets change nothing. Guarded draw fallback still skips without cross-section search/self-heal.

#### Scenario: Resilient precheck self-heals a stale cross-section CFI
- **WHEN** a live text annotation's CFI resolves to a section other than the loaded section, the loaded section's current document contains the trimmed first 30 characters of its `selectedText`, `findRangeByText` succeeds, and `view.getCFI(sectionIndex, range)` yields a valid new location
- **THEN** it self-heals through the shared same-id location-move cleanup and owner rules before rendering at the healed location through guarded `overlayer.add`, never `view.addAnnotation`

#### Scenario: Stale or erased resilient precheck changes nothing
- **WHEN** the precheck runs after the target annotation was erased, its load generation or write token was superseded, or no valid range/location is produced
- **THEN** it changes no location, annotation map, overlay key, or store state, while the guarded draw independently draws an unchanged resolved location or quietly skips

### Requirement: Text-only goToAnnotation seeding
`goToAnnotation` SHALL seed `annotations`/`annotationLocations` only for a live `Text annotation` with a valid location. Non-text targets (bookmarks, ink, legacy drawings) SHALL keep existing navigation and section-refresh behavior without entering either map, self-healing, updating store location, or drawing themselves; generation/navigation guards still apply.

#### Scenario: Text target goToAnnotation seeds and renders through guarded draw
- **WHEN** `goToAnnotation` receives a live `Text annotation` with a valid location and its navigation is not superseded or invalidated
- **THEN** it seeds the text maps, navigates/self-heals as needed, and renders the target through guarded `overlayer.add`, never `view.addAnnotation`

#### Scenario: Bookmark or non-text goToAnnotation does not enter text maps
- **WHEN** reflow bookmark navigation from the Annotations panel calls `goToAnnotation` with a non-text bookmark, ink, or legacy drawing target
- **THEN** existing navigation and section refresh proceed under current generation/navigation guards, but neither `annotations` nor `annotationLocations` contains the target, its store location is not updated, and no guarded draw runs for it

### Requirement: Successful location changes clean old overlay keys
Successful `selfHealAnnotation` or other same-id location changes SHALL, before writing new-location maps or store location, remove the old-location map entry and the old overlay key from all loaded overlayers only when no other live text annotation occupies that exact old location; a live sibling SHALL keep or synchronously regain its payload and payload-owner tracking SHALL update. The guarded draw SHALL add only the new location. Stale or erased self-heal SHALL change nothing.

#### Scenario: Successful self-heal removes the old overlay key
- **WHEN** `selfHealAnnotation` or a same-id location change succeeds while no other live text annotation occupies the old exact location
- **THEN** the old-location map entry and old overlay key are removed before new-location maps are written, and the new location renders and is erasable

#### Scenario: Successful location change preserves a live sibling payload
- **WHEN** a successful same-id location change leaves an exact old location occupied by another live text annotation
- **THEN** the old overlay key and the sibling's color and text payload remain, restored synchronously on every loaded overlayer holding that key when the moved id owned the payload with owner tracking updated, and only the moved annotation renders at its new location

#### Scenario: Stale self-heal changes no maps or overlay
- **WHEN** self-heal or a location change resolves after its target was erased or invalidated
- **THEN** it changes no annotation map, overlay key, or store location

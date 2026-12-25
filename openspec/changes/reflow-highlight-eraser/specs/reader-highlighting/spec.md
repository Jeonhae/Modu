# Spec Delta

## ADDED Requirements

### Requirement: Live-target resolver for highlight mutations
Color, delete, existing-highlight dictionary/popover, Add Note SHALL resolve before any field precheck: `editingHighlightId`, `activeAnnotation`, then a fresh `findAnnotationForSelection(getBookAnnotations(activeDocId), selectedCfi, selectedText)` match, taking first live `Text annotation`. Refresh `editingHighlightId`, `activeAnnotation`, `selectedCfi`, `selectedText`, `editingNote`, and `pendingHighlightColor` from it; skip stale candidates; no-op if none. Pinned targets resolve only by id.

#### Scenario: Existing-highlight mutations bind the resolved annotation id
- **WHEN** a color change, deletion, popover-target, or dictionary-target resolves for an existing highlight, even when `editingHighlightId` is absent, including dictionary word lookups
- **THEN** the target resolves in priority order from `editingHighlightId`, `activeAnnotation`, or a fresh current-store `findAnnotationForSelection` match, skipping stale candidates, UI and operations use the fresh record's color/text/selection fields, and operations are invalidated if that annotation is erased or superseded

#### Scenario: Resolved target refreshes stale UI fields
- **WHEN** the resolver finds a live highlight by editing id or active annotation while `selectedCfi` or `selectedText` is empty or stale
- **THEN** `editingHighlightId` is normalized to the resolved id, popover current color, bound NoteEditor quoted text, dictionary initial word, and mutations use the fresh store record fields

#### Scenario: Popover Copy and Define resolve fresh target text
- **WHEN** Copy or Define runs from an existing-highlight popover after `selectedCfi` or `selectedText` became stale
- **THEN** the action resolves the live target first, Copy uses fresh `selectedText`, Define captures fresh annotation id and initial word, and null resolution no-ops without copying or looking up stale text; selection-bubble Define/Copy bypass this resolver

#### Scenario: Pinned bound note save does not fall through
- **WHEN** an existing-highlight Add Note editor saves after its bound target is erased or is no longer a live text annotation
- **THEN** Save resolves only the pinned id, finds it dead, and aborts without active-target or selection fallback or recreation

#### Scenario: Stale resolver candidates are skipped with fresh store fields
- **WHEN** the recorded `editingHighlightId` or `activeAnnotation` is no longer a live text annotation in the current store while a later resolver candidate is live, or an existing-highlight color/delete mutation resolves
- **THEN** stale candidates are skipped to bind the first live annotation id using fresh store record fields, and if no candidate is live the caller no-ops without reading stale local state

### Requirement: Add Note editor target binding
Opening Add Note SHALL record bound mode with the first live resolved text annotation id, or new-highlight mode with no bound target and stale popover fields cleared. Erasure closes a bound editor; its Save uses only the pinned id, aborts if dead, and never falls back to active or selection. A new-highlight editor stays open when another annotation—including a later matching highlight—is erased; Save never retargets from local state, only merging current-store targets or creating a record.

#### Scenario: Bound editor follows its resolved existing target
- **WHEN** Add Note opens while a live text annotation matches the selection even though `editingHighlightId` is absent or stale, and that annotation is later erased before Save
- **THEN** the editor is bound to that annotation with its pinned id, fresh quoted text, initial note, and pending color, stale popover fields are cleared or replaced, erasure closes it and discards the draft, and Save cannot recreate or fall back to active or the selection

#### Scenario: True new-highlight Save after erasure creates a new record
- **WHEN** Add Note opens in new-highlight mode because no live annotation resolves, stale popover target fields are cleared, a highlight matching that selection appears after open and is erased while the editor stays open, and the user then explicitly saves a note
- **THEN** Save does not revive the erased id or retarget from mutable local annotations, it merges only current-store merge targets or creates a new annotation, and the erasure itself saved or created nothing

### Requirement: Highlight-tool selection branch and creation guards
Highlight-tool handleTextSelected SHALL resolve a fresh live text annotation before the duplicate guard: if found it opens the popover through a token-bumping action and clears selection without merging or touching the guard; otherwise it occupies the guard and creates via nullable addHighlight or merge. Post-await popover close or selection clear requires current registration, live target, unchanged UI token, and matching current-document selection identity.

#### Scenario: Existing highlight opens popover without duplicate guard
- **WHEN** the highlight tool receives a selection matching a live text annotation in a fresh store snapshot, including within the 500 ms duplicate-creation window
- **THEN** it opens HighlightPopover through the token-bumping action and clears the document selection, without merging and without reading or writing the duplicate-creation guard

#### Scenario: New selection registers and creates once
- **WHEN** the highlight tool receives a selection with no live matching highlight and the duplicate guard does not suppress it
- **THEN** it occupies the guard and registers selection identity plus any current-store merge target ids, creating through nullable addHighlight or merge; a cancelled merge aborts without fallback or UI reset and an ordinary guard failure still completes live creation UI

#### Scenario: Stale selection completion does not close a newer popover or selection
- **WHEN** a highlight-tool creation awaits and meanwhile the selection changes, another popover opens, the document switches, or the operation is superseded
- **THEN** the stale continuation cannot close the newer popover, clear the newer selection, or advance the UI token, even if its created annotation remains live

### Requirement: New-highlight note save creation and UI guard
New-highlight `handleSaveNote` SHALL pre-generate one id, register selection identity/generated id/merge ids, synchronously write store/local annotation, then call engine `addAnnotation` (not `addHighlight`), whose maps seed before its await. Final editor reset/selection clear SHALL require current registration, live target, same document, and UI token; erasure/supersession during the await SHALL skip UI effects, while ordinary guard failure with live current target completes them.

#### Scenario: New-highlight Save persists through generated-id addAnnotation
- **WHEN** new-highlight Save has no merge target and creates a note
- **THEN** it registers selection identity, generated id, and merge ids, writes the full store/local annotation while the starting document is active, calls engine `addAnnotation` (not `addHighlight`) which seeds text maps before its await, and the duplicate guard records the generated id

#### Scenario: Erasure during new-highlight Save engine await skips UI reset
- **WHEN** the just-created annotation is erased or the operation is superseded while engine `addAnnotation` awaits its guard
- **THEN** shared deletion removes store/map/overlay once, the delayed engine completion mutates nothing, and the stale continuation performs no editor close/reset or selection clear while the unbound new-highlight editor stays open with its draft

#### Scenario: Ordinary guard failure completes live new-highlight Save UI
- **WHEN** engine `addAnnotation` quiet-skips an ordinary navigation, anchor, or overlay failure while the created annotation is live, registration is current, and the starting document/UI token are unchanged
- **THEN** the store/map annotations remain live and the hook closes/resets the editor and clears the selection

#### Scenario: Merge outcome guards outer Save UI reset
- **WHEN** `mergeSelectionIntoHighlights` returns `cancelled`, `merged`, or `none` to the outer new-highlight Save
- **THEN** `cancelled` aborts without fallback creation, store/engine write, or UI reset; `merged` closes/resets UI only if outer registration, target liveness, document, and UI token are current; `none` enters the creation path

### Requirement: New-highlight empty-note Save and merge gating
New-highlight Save SHALL resolve current-store merge targets before gating on note content: with targets it SHALL merge even for an empty or whitespace-only note, preserve existing notes, apply passed color/location/text, and set type "highlight" when the final merged note is empty or "note" otherwise; only with no targets SHALL it create, where empty/whitespace note yields type "highlight" without noteContent.

#### Scenario: Empty-note Save merges existing targets
- **WHEN** new-highlight Save has current-store merge targets and an empty or whitespace-only note
- **THEN** merge runs regardless of the note being empty, existing notes survive, passed color/location/text apply, the final type is "highlight" when the merged note is empty or "note" otherwise, and no separate duplicate annotation is created

#### Scenario: Empty-note Save with no target creates plain highlight
- **WHEN** new-highlight Save has no merge targets and the note is empty or whitespace-only
- **THEN** it creates the generated-id annotation with type "highlight" and no noteContent, writes store/local state, calls engine addAnnotation, and records the duplicate-creation guard result

### Requirement: Session-scoped NoteEditor state
Every Add Note open or replacement SHALL allocate a fresh editor session, even for the same target or unchanged `initialNote`. Reader SHALL pass an explicit session key plus session-bound close/save callbacks; NoteEditor SHALL synchronously discard old draft, position, focus, and listeners, never render the prior draft, and bind Save and Ctrl+Enter to the current session. Stale session close/save SHALL no-op.

#### Scenario: Replacement session clears local draft immediately
- **WHEN** a new Add Note session replaces an open NoteEditor while `isOpen` stays true and `initialNote` is unchanged, or reopens after a discarded draft
- **THEN** the first render of the new session shows its fresh `initialNote`, position, and focus, never the old draft, and old listeners are gone

#### Scenario: Save uses only the current editor session
- **WHEN** the user commits with Save or Ctrl+Enter after a session switch while an old session callback or listener might remain
- **THEN** only the current session's pinned or new-highlight target is persisted, while a stale session save or close performs no store/engine write, UI close/reset, or selection clear

### Requirement: NoteEditor close resets target fields
Same-document NoteEditor close paths (successful Save completion, X, Escape, outside click, viewport tap, tool switch, stage-transform reset) SHALL use a token-bumping hook action that closes the editor, clears editingNote, editingHighlightId, activeAnnotation, selectedCfi, selectedText, pendingHighlightColor, and its target slot, and advances the UI token. Bound-mode close SHALL keep document selection; new-highlight close SHALL clear it; document switch/unmount follows document-keyed reset.

#### Scenario: Bound NoteEditor close clears fields but keeps selection
- **WHEN** a bound note editor is dismissed by X, Escape, outside click, viewport tap, tool switch, or stage-transform reset
- **THEN** the editor closes, editingNote, editingHighlightId, activeAnnotation, selectedCfi, selectedText, pendingHighlightColor, and its target slot clear, the UI token advances, and the document selection remains

#### Scenario: New-highlight NoteEditor close clears selection
- **WHEN** a true new-highlight note editor is dismissed by any same-document close path
- **THEN** the editor closes, all transient target fields and its selection request slot clear, the UI token advances, and the document selection clears

#### Scenario: Closed editor target no longer matches later erasure cleanup
- **WHEN** a note editor targeted annotation A, is normally closed, and annotation A is later erased or panel-deleted
- **THEN** cleanup finds no matching annotation-target slot, leaves the UI token unchanged, and does not clear unrelated selection or UI

### Requirement: In-flight edit cancellation by annotation target
Erasure cleanup SHALL cancel in-flight note-save, color-change, popover-deletion, highlight-creation, merge, and existing-highlight dictionary lookup for the erased annotation; selection identity cancels only operations that create or mutate an annotation. Stale continuations SHALL NOT perform duplicate deletions, post-await store/engine writes, UI resets, or selection clears. A newer same-target operation SHALL supersede the older one; unrelated edits with unchanged UI context SHALL continue.

#### Scenario: Erasure cancels in-flight edits and immediate recreation
- **WHEN** a note save, color change, highlight creation, or merge whose targets (selection identity, generated annotation id, or merge ids) include the erased annotation is still in flight, or an existing-highlight dictionary lookup target is erased, when the Eraser removes it, or the same selection is highlighted again immediately within the duplicate-creation window
- **THEN** the stale continuation aborts before any post-await store/engine/state write, UI reset, or selection clear, the erased annotation stays gone without partial merge writes, dictionary stale results do not overwrite the current lookup state, and the new highlight is created rather than treated as a duplicate

#### Scenario: Selection-bubble dictionary survives matching annotation erasure
- **WHEN** a selection-bubble dictionary lookup is in flight while the Eraser removes an annotation matching that selection identity
- **THEN** annotation erasure does not cancel the lookup, its guarded result/error/loading writes and UI remain intact, and only a newer lookup or UI-context transition supersedes it

#### Scenario: Erased merge target aborts the outer creation or note save
- **WHEN** a highlight merge target is erased while the merge awaits text resolution and an outer highlight creation or new-highlight note save is waiting on that merge
- **THEN** the merge returns cancelled and the outer operation aborts with no fallback annotation creation, store/engine write, or UI reset

#### Scenario: Newer same-target operation supersedes older UI work
- **WHEN** a second color, note, popover-delete, or dictionary operation starts for the same target before the first finishes
- **THEN** the older continuation's post-await work is rejected and it cannot close the newer popover, clear the newer selection, duplicate a store delete or tombstone, or overwrite newer dictionary result/error/loading state

#### Scenario: Popover deletion erased while awaiting engine removal
- **WHEN** a popover deletion awaits engine removal and the Eraser or cleanup erases the target or supersedes the operation before it continues
- **THEN** it performs no duplicate store deletion, local-state write, tombstone, or UI close, and does not close newer UI

#### Scenario: Unrelated in-flight edit survives erasure
- **WHEN** a note save, color change, or dictionary lookup for one annotation is in flight while the Eraser removes a different annotation
- **THEN** the unrelated edit continues to completion, keeps its own UI reset and selection behavior, and is not cancelled by the other annotation's cleanup

#### Scenario: Merge supersession or UI-context change aborts outer work
- **WHEN** a merge's registration is superseded or its UI-interaction context changes while `resolveCfiText` is pending and an outer highlight creation or new-highlight note save awaits it
- **THEN** the merge returns cancelled and the outer operation aborts with no fallback creation, store/engine write, or UI reset

### Requirement: UI-context and target-key guards for async annotation UI
Async annotation operations SHALL use document-namespaced target keys, bind a resolved highlight id across dictionary lookups, and require current registration, live store targets, and an unchanged UI-context token before UI writes or resets. Store/engine writes follow liveness; operations capture the token after synchronous setup, document switches reset old UI/selection, and local-state writes require the starting document active.

#### Scenario: Dictionary lookup from an existing highlight retains its annotation target
- **WHEN** a dictionary is opened from a live highlight and the user looks up subsequent words while that highlight remains live
- **THEN** every lookup is bound to that highlight's annotation id, and erasing or superseding that target invalidates the lookup before it can update shared dictionary state

#### Scenario: UI-context change rejects stale UI effects
- **WHEN** an operation for annotation A awaits while the user opens a popover for B, switches the active editing target, switches dictionary context, clears the selection, closes UI by changing tool, unmounts the hook, or switches documents without erasing A or starting a same-target operation
- **THEN** A's stale continuation does not close B's popover, clear B's selection, or overwrite shared dictionary result/error/loading; an operation whose registration is still current and target live still completes its store/engine persistence, while unrelated operations with unchanged UI context still perform their own UI resets and selection clears

#### Scenario: Document switch protects new local annotation state
- **WHEN** an old-document operation finishes after `activeDocId` switched to a different document
- **THEN** it cannot call `setAnnotations` for the new document, the old document's transient UI, dictionary state, and selection were reset at the switch, and any permitted old-document persistence is still governed by target liveness

#### Scenario: Confirm-delete token change does not block store deletion
- **WHEN** `handleDeleteFromColorPicker` awaits engine removal while confirmation's delayed close fires and advances the UI-context token before the await completes, with registration current and target still a live text annotation
- **THEN** it still performs one store removal, local-state filter, and tombstone, and performs no UI close/reset or selection clear of its own, so it cannot close or clear newer UI because its UI token changed

### Requirement: Session-scoped delayed UI close
HighlightPopover close timing SHALL be session-scoped: each open starts a fresh session, pending timers clear on early close/unmount, and delayed `onClose` acts only while its captured session is current. Delete/Copy handlers do not close or reset UI; the component's scheduled close owns UI close/reset/selection clear, while store deletion/tombstone stay gated by registration and target liveness. Stale delayed closes SHALL NOT dismiss newer UI or clear selection.

#### Scenario: Confirm-delete finishes before the close timer
- **WHEN** `handleDeleteFromColorPicker` finishes its engine await before HighlightPopover's 150ms close timer, while confirmation has already requested that close
- **THEN** it performs one store removal, local-state filter, and tombstone with no UI close/reset/selection clear of its own, and the timer closes only that session if still current

#### Scenario: Copy and delete handlers leave closing to the component
- **WHEN** the user invokes Copy or confirms Delete from HighlightPopover
- **THEN** Copy copies fresh text or no-ops without stale lookup, Delete performs store deletion/local filter/tombstone under registration and liveness, neither calls a close/reset action, and the component's session-bound scheduled close owns closing even when Copy resolves null

#### Scenario: Late close timer does not dismiss newer UI
- **WHEN** a popover close timer from an old session fires after a new popover, dictionary, note editor, or selection opened in another session
- **THEN** the stale `onClose` is ignored, the new UI and selection remain, and no transient reset, token advance, or selection clear occurs

#### Scenario: Early or same-target reopen invalidates a pending close
- **WHEN** the hook closes or replaces a popover before its scheduled close timer fires, including replacement while `isOpen` stays true with unchanged color, or reopens the same annotation id
- **THEN** the prior timer is cancelled or stale, the replacement resets its open/closing/delete-confirm state, and the stale close cannot close or reset the replacement session

### Requirement: Session-bound native delete confirmation
Deleting from HighlightPopover SHALL capture the current UI session at click. After confirmation resolves, deletion and scheduled close SHALL run only if still mounted and that session remains current; stale or duplicate confirmation SHALL perform no store/engine write, UI close/reset, selection clear, token advance, or new timer. Closing, replacement, erasure cleanup, document switch, and unmount SHALL invalidate pending confirmation.

#### Scenario: Confirmed Delete in the current session runs once
- **WHEN** a Delete click waits for native confirmation and that session remains mounted and current when it resolves
- **THEN** it performs one deletion and the component's session-bound scheduled close runs once, with no duplicate close/reset

#### Scenario: Stale or duplicate Delete confirmation no-ops
- **WHEN** a native confirmation resolves after close, session replacement, erasure cleanup, document switch, or unmount, or a second Delete click occurs while confirmation is pending
- **THEN** the stale or duplicate confirmation performs no deletion, timer scheduling, UI close/reset, selection clear, or token advance, and cleanup invalidates the pending continuation

#### Scenario: Inline Delete follows the same session rules
- **WHEN** the web inline Delete confirmation is invoked or cancelled while the session is replaced
- **THEN** replacement resets the confirm panel, and stale confirmation cannot delete or close the replacement session

### Requirement: Session-synchronous popover render and position
Each HighlightPopover open or replacement SHALL initialize fresh local position, color, closing, and delete-confirm state before first commit, for example by keyed remount on the explicit session id, so no prior-session state flashes. Position calculation SHALL capture its session and cancel pending RAFs on dependency, session, close, or unmount changes; a stale frame SHALL not write position state.

#### Scenario: Replacement first commit uses fresh popover state
- **WHEN** a new popover session replaces an open session while `isOpen` stays true or reopens the same target
- **THEN** the first committed render uses the new position, color, open/closing, and delete-confirm state without showing old animation, confirmation, or coordinates

#### Scenario: Stale position frames do not move newer UI
- **WHEN** a position RAF was queued before a close, session replacement, dependency change, or unmount
- **THEN** it is cancelled or ignored unless its captured session remains current and open, and it cannot write stale coordinates

### Requirement: Session-bound color activation
HighlightPopover color choices, including numeric shortcuts, SHALL bind to the UI session and target slot captured at synchronous activation, never callback execution time. Pending delayed color callbacks SHALL clear on session change, close, or unmount; stale callbacks SHALL NOT update color/store/local state, close or reset UI, clear selection, or advance the UI token. Every popover/dictionary instance, including PDF dictionary, SHALL receive an explicit session key.

#### Scenario: Stale color callback after session change does nothing
- **WHEN** the user selects a color by click or numeric shortcut and, before any delayed callback runs, the popover closes, another or the same target opens, another UI opens, or the document/tool switches or the component unmounts
- **THEN** the callback is cancelled or stale, color and store/local state do not change, newer UI and selection remain, and no UI token advances

#### Scenario: Current session color activation targets only its captured target
- **WHEN** color activation runs while its captured session and target slot remain current, whether called synchronously or through a guarded delayed callback
- **THEN** it updates only that captured target and closes only its captured session, and never falls back to a newer active target or selection

#### Scenario: Pending color callbacks clear on session lifecycle changes
- **WHEN** a popover session changes, closes early, or unmounts while a delayed color callback is pending
- **THEN** the component cancels that pending callback and clears its action state so no late frame can apply color or close UI

### Requirement: Token-bumping UI actions advance the UI context
All Reader UI transitions SHALL use hook-owned actions; raw setters SHALL NOT be returned or called outside the hook. The UI-context token SHALL advance on user/lifecycle actions: text/PDF selection or clear, highlight activation, stage-transform reset, popover/note-editor/dictionary/selection open/close/Back/mode/lookup transitions, document switch, unmount, tool-driven UI close, and matching-target erasure cleanup. Guarded dictionary result/error/loading/saved writes SHALL NOT advance it.

#### Scenario: Unmatched erasure cleanup preserves UI context
- **WHEN** the Eraser removes annotation B while an in-flight operation for unrelated annotation A awaits, and B matches no current annotation-target UI slot
- **THEN** cleanup invalidates B's operation registrations without advancing the UI-context token, and A completes its own UI reset and selection clear under its unchanged context

#### Scenario: Selection and stage-transform transitions advance the UI context
- **WHEN** the user opens a new selection, activates a highlight, or resets stage transform while an annotation operation awaits
- **THEN** those hook actions advance the UI-context token, and the stale operation performs no UI writes, resets, selection clear, or shared dictionary state write

#### Scenario: PDF selection and dictionary transitions advance the UI context
- **WHEN** the user creates or clears a PDF selection, opens or closes a selection bubble, switches dictionary Back/mode, or starts a dictionary word lookup while an annotation operation awaits
- **THEN** the corresponding hook action advances the UI-context token, and the stale operation performs no UI writes, resets, selection clear, or shared dictionary state write

#### Scenario: Dictionary state commits do not change the UI context
- **WHEN** an in-flight dictionary lookup commits result, error, loading, or saved state while another unrelated annotation operation awaits
- **THEN** those guarded writes do not advance the UI-context token and do not prevent the unrelated operation with unchanged UI context from completing its own UI reset and selection clear

### Requirement: Merge targets revalidate fresh records after resolve
`mergeSelectionIntoHighlights` SHALL accept the hook's once-captured target ids without rescanning (late matches are not added), join its parent lineage, and after `resolveCfiText` re-read each id from the store: each must be a live `Text annotation` at its captured location with current registration/UI context, else return `cancelled` with no writes. It SHALL merge from fresh records—not pre-await snapshots—keeping passed color and location/text, then commit synchronously without awaits.

#### Scenario: Merge revalidates fresh targets after resolve
- **WHEN** `resolveCfiText` awaits while a captured merge target gains a newer note or color update and remains live at the same location
- **THEN** merge re-reads fresh store records, preserves that concurrent update in merged base/notes, applies the passed color and resolved location/text, and synchronously commits rest removals and base update before any guarded draw

#### Scenario: Erased, non-text, or moved merge target cancels before writes
- **WHEN** a captured merge target is erased, becomes non-text, or moves from its captured location during the `resolveCfiText` await, or registration/UI context changes
- **THEN** merge returns `cancelled` with no store, local-state, engine, or UI writes and no partial removals, and any outer creation or note save aborts without fallback

#### Scenario: Late matching highlight is not absorbed into the merge
- **WHEN** a new highlight matching the merge selection appears during the `resolveCfiText` await
- **THEN** the captured target set stays unchanged, only captured targets are merged and removed, and the late highlight remains untouched

### Requirement: Merge registration lineage and rest cleanup
A merge SHALL NOT supersede the registration of the parent creation or Save invoking it; parent currency SHALL include its current child merge registration. Erasing any merge target SHALL cancel both merge and parent; only an unrelated newer operation on a shared target key supersedes them. Merge rest removal SHALL NOT invoke erasure cleanup, close UI, clear selection, or advance the UI token, and SHALL clear lastCreatedHighlightRef/lastHighlightCreationRef when they recorded a removed rest id.

#### Scenario: Successful merge does not supersede its parent registration
- **WHEN** a merge started by a highlight-tool creation or new-highlight Save completes while no unrelated newer operation targets the same keys
- **THEN** the child merge shares the parent lineage without superseding the parent registration, and after the merged result the parent still completes its UI reset or selection clear under the unchanged UI token

#### Scenario: Erasing a merge target cancels parent and child
- **WHEN** any captured merge target is erased while merge resolution is pending
- **THEN** both the merge and its invoking parent creation or Save cancel, with no fallback creation, store/engine write, or UI reset

#### Scenario: Unrelated newer operation supersedes parent and child
- **WHEN** an unrelated newer operation starts on a shared merge-target key while the parent and child await
- **THEN** the child merge returns cancelled and the parent aborts without fallback creation, store/engine write, or UI reset

#### Scenario: Merge rest removal preserves outer Save UI reset
- **WHEN** a merge removes rest annotations synchronously and its outer new-highlight Save then completes against live current targets and unchanged registration/UI token
- **THEN** rest removal performs no erasure cleanup, UI close, selection clear, or UI token advance, and the outer Save still resets UI

#### Scenario: Removed rest releases creation guard references
- **WHEN** a merge removes a rest annotation whose id was recorded in lastCreatedHighlightRef or lastHighlightCreationRef
- **THEN** that reference clears or resets so a later creation or erasure is not stuck on the merged-away id, while stale continuations remain blocked by target liveness and registrations

### Requirement: Panel text deletion cleanup
Panel deletion SHALL call Reader `onDelete` once before write; fallback no-ops absent ids. Owner checks fresh store: absent ids no-op; reflow present `Text annotation`: sync core, one delete/filter/tombstone, hook cleanup; others get same delete/tombstone; PDF only its owner; ink/PDF skip absent ids. Matching UI closes/discards drafts/invalidates ops; applies layer selection rule (bound NoteEditor keeps selection; clearing layers clear only owned selection); unrelated UI/popover close stay.

#### Scenario: Panel deletion closes matching bound UI and cancels work
- **WHEN** Annotations panel deletes a reflow store-present text annotation whose current popover, existing-highlight dictionary, or bound note editor slot matches, including an unsaved note draft or pending save/lookup
- **THEN** the panel calls `onDelete` once before mutating the store, the shared sync core runs, one store deletion/filter and tombstone occur, cleanup closes that matching UI, resets transient fields, discards the draft, applies that UI's selection rule (a bound note editor keeps selection; clearing layers clear only the still-matching owned selection), advances the UI token, and invalidates target operations so stale continuations write nothing

#### Scenario: Panel deletion leaves unrelated UI unchanged
- **WHEN** Annotations panel deletes a reflow text annotation while a popover, bound editor, or dictionary targets another live annotation, or a true new-highlight editor or selection-bubble dictionary is open
- **THEN** only the deleted id's operation registrations invalidate and its store deletion/tombstone occurs; unrelated targeting UI, drafts, selection-bubble dictionary, and UI token stay unchanged

#### Scenario: Panel deletion of non-text records performs one deletion
- **WHEN** Annotations panel deletes a reflow store-present bookmark or other non-text record while the mounted owner is present
- **THEN** the panel delegates once before mutation, the owner performs exactly one store deletion/filter/tombstone, and the text engine sync core and hook cleanup do not run

#### Scenario: Panel deletion of PDF records stays on the PDF owner
- **WHEN** Annotations panel deletes a store-present PDF text highlight or note, or a PDF ink record, while the mounted owner is present
- **THEN** the user action is delegated once before mutation and routed only to the PDF owner, which performs its single-owner deletion/tombstone and never runs the reflow text engine sync core or hook cleanup

#### Scenario: Panel deletion of absent ids and callback-absent fallback no-ops
- **WHEN** Annotations panel deletes an id absent from the current store snapshot via the Reader owner or panel-local fallback, including via an ink or PDF owner; or deletes a present record with no `onDelete` callback mounted
- **THEN** absent ids create no store deletion/filter/tombstone/history, text engine sync core, or hook cleanup; without a callback the panel removes a present record once locally without hook cleanup, while present owner-routed records keep their existing single-owner deletion path and one tombstone

#### Scenario: Popover and color-picker delete keep session close ownership
- **WHEN** HighlightPopover Delete or `handleDeleteFromColorPicker` deletes a text annotation, including before or after its close timer
- **THEN** the handler performs no extra hook cleanup, UI close/reset, or token advance of its own, and the component's session-bound scheduled close remains the only close for that session

### Requirement: Owner deletion absent-id guards
Every user ink/PDF deletion entry point—including panel routing, direct PDF eraser/text-note/bookmark callbacks, and direct ink eraser callbacks shared by reflowable books and CBZ/CBR comics—SHALL inspect the fresh store snapshot once before any store, history, or tombstone write. An absent id SHALL no-op; a present record gets one store deletion/filter/tombstone and, when ink, one history from the fresh record. Raw Undo/Redo mutation callbacks stay unguarded.

#### Scenario: Repeated direct PDF eraser hits stay single-owner
- **WHEN** PDF eraser pointermove emits `onAnnotationRemove` repeatedly for the same store-present ink stroke or highlight before React re-renders
- **THEN** each owner callback checks the fresh store once; the first deletes/filters once and writes one tombstone (plus one ink history when ink), and every later callback for the now-absent id no-ops with no duplicate store deletion, tombstone, or history

#### Scenario: Direct ink/PDF callbacks for absent ids no-op
- **WHEN** a direct `PDFAnnotationLayer` eraser/text-note/bookmark callback or a direct ink eraser callback shared by reflowable books and CBZ/CBR comics arrives for an id absent from the fresh store snapshot
- **THEN** no store deletion/filter, tombstone, or history runs, and text engine sync core and hook UI cleanup still do not run

#### Scenario: Raw Undo/Redo mutation stays unguarded
- **WHEN** History Undo/Redo invokes the raw `applyInkAnnotationRemove` mutation during restoration
- **THEN** the raw mutation keeps its existing behavior and does not apply the owner-level absent-id guard or record a new history entry

### Requirement: Duplicate-creation guard lifecycle
The 500 ms same-selection duplicate-creation guard SHALL record the selection key and attempt, the owning operation registration, and the created or merged annotation id on completion. Cleanup SHALL reset it when the erased id matches the recorded result id or the invalidated operation matches that selection key and attempt. Stale continuations SHALL NOT recreate or reactivate the guard; only a still-current failed operation SHALL release its own in-flight guard.

#### Scenario: Erased merge target releases outer creation guard
- **WHEN** a merge target is erased during `resolveCfiText` so the merge cancels an outer highlight creation and the same selection is highlighted again immediately
- **THEN** the matching selection key/attempt resets the guard and the retry creates a highlight rather than being suppressed

#### Scenario: Erasing a just-created highlight releases the guard
- **WHEN** a created or merged highlight is erased within the 500 ms suppression window and the original selection is highlighted again
- **THEN** the recorded result annotation id resets the guard so the new highlight is not treated as a duplicate

#### Scenario: Stale continuation cannot reactivate the guard
- **WHEN** a stale creation or save continuation finishes after its operation was invalidated
- **THEN** it does not write, extend, or reactivate the duplicate-creation guard, and only a failed operation whose own registration is still current releases its in-flight guard

### Requirement: Targeting UI open exclusivity and fresh highlight popover
UI open/close and dictionary-mode actions SHALL be token-bumping and exclusive: opening HighlightPopover, NoteEditor, dictionary, or selection bubble synchronously closes conflicting UI, clears its slot/session. Bound existing-highlight dictionary shares the popover annotation slot; selection-bubble dictionary keeps only its request slot. Highlight-tool hit of a live highlight SHALL open that popover with fields refreshed from the fresh record, without touching the duplicate guard.

#### Scenario: Opening one targeting UI closes its conflicting UI
- **WHEN** HighlightPopover, NoteEditor, dictionary, or selection bubble opens while another targeting UI is active with a draft, pending callback, or session
- **THEN** the conflicting UI closes synchronously, its target slot and session clear, and stale callbacks from that session cannot target or close the replacement

#### Scenario: Bound dictionary shares the annotation slot while selection-bubble keeps only its request slot
- **WHEN** an existing-highlight dictionary opens from or replaces the target popover, or selection-bubble dictionary replaces an annotation dictionary
- **THEN** the bound dictionary shares the popover annotation target slot and stays tied to that annotation, while selection-bubble dictionary clears the annotation slot and retains only its selection request slot

#### Scenario: Highlight tool opens a fresh popover for an existing live highlight
- **WHEN** the highlight tool receives a selection matching a live highlight, including within the duplicate-creation window, while stale popover fields or another targeting UI exist
- **THEN** the token-bumping open action closes conflicting UI, refreshes editing fields, session, color, and position from the fresh record, opens HighlightPopover, and clears selection without reading or writing the duplicate guard or merging

### Requirement: Tool and document switch close targeting UI
Tool switch/exit SHALL call a token-bumping hook close action synchronously, closing popover/NoteEditor/dictionary, discarding drafts, clearing slots/fields, and applying layer selection rules (bound NoteEditor keeps selection, new-highlight/popover clear it). Viewport tap/Escape SHALL dispatch the open UI's close action. Document switch/unmount SHALL clear old-document UI/selection state and guard refs via document-keyed reset without touching the new document; old continuations cannot write.

#### Scenario: Tool switch or exit closes UI and applies its selection rule
- **WHEN** the user switches tools or exits annotation mode while HighlightPopover, a bound NoteEditor, a new-highlight NoteEditor, or dictionary is open
- **THEN** the explicit hook action closes all targeting UI, discards an unsaved draft, clears slots and transient fields, keeps selection for a bound NoteEditor, and clears selection for a new-highlight editor or popover

#### Scenario: Viewport tap or Escape closes the actual open UI
- **WHEN** the user taps the viewport or presses Escape while a bound NoteEditor, new-highlight NoteEditor, popover, or dictionary is open
- **THEN** dismissal follows existing layer priority and dispatches that UI's close action, keeping selection for a bound NoteEditor and clearing it for a new-highlight editor or popover rather than always calling one generic popover close

#### Scenario: Document switch or unmount clears old UI, state, and guards
- **WHEN** the active document changes or the hook unmounts while old-document targeting UI, drafts, dictionary state, selection, or an in-flight duplicate-creation guard exists
- **THEN** the reset closes all targeting UI (including a bound NoteEditor), discards drafts, clears old transient/dictionary/selection state and target slots without touching the new document, advances the UI token, clears guard references for that document, and prevents old-document continuations from writing guards or the new document's local annotation state

### Requirement: Merge target capture and parent lineage
Hook SHALL capture fresh merge target ids once synchronously at start and pass that unchanged set to mergeSelectionIntoHighlights, which SHALL NOT rescan. Parent SHALL register selection identity, any pre-generated Save id, and those ids; child merge SHALL join, not supersede, that lineage. On success the pre-generated id SHALL not enter store/engine/guard (guard records the merged base id); only none creates with it. Target erasure or unrelated newer shared-key work cancels parent and child.

#### Scenario: One target capture feeds parent and child merge
- **WHEN** highlight creation or new-highlight Save starts with existing merge targets and a late matching highlight appears before resolution
- **THEN** the hook captures the merge target id set once, registers those ids with the parent, passes the unchanged set to mergeSelectionIntoHighlights, and the late highlight stays outside the merge

#### Scenario: Merge success does not use the pre-generated Save id
- **WHEN** new-highlight Save has captured merge targets and pre-generates an id before calling merge
- **THEN** on merged outcome the pre-generated id is not written to store, engine, or duplicate guard, the guard records the merged base id, and only a none outcome creates with the pre-generated id and records it

#### Scenario: Erasure or unrelated new operation cancels the lineage
- **WHEN** any captured merge target is erased or an unrelated newer operation starts on a shared target key while parent and child merge await
- **THEN** the child merge returns cancelled and the parent aborts without fallback creation, store/engine write, or UI reset

### Requirement: Duplicate guard writes separate from UI effects
Guard recording of created/merged id and failed-operation in-flight release require only owning registration current, target live, and starting document active; UI token and selection need not match. UI token/selection changes SHALL block only UI close/reset/selection-clear effects. Document switch/unmount SHALL clear lastHighlightCreationRef including in-flight and remove lastCreatedHighlightRef not belonging to the active document; old continuations SHALL not write either guard.

#### Scenario: UI change still permits persistence and guard completion
- **WHEN** a creation finishes with its owning registration current, created target live, and starting document still active after the UI token or selection changed
- **THEN** it completes its store/engine persistence and records the created id in the duplicate guard, while the UI token or selection mismatch blocks only popover close, UI reset, or selection clear

#### Scenario: Document switch or unmount blocks old guard writes
- **WHEN** the active document switches or the hook unmounts while a creation or failed shared-selection retry is in flight
- **THEN** duplicate-guard and lastCreatedHighlightRef references are cleared, the old continuation writes neither guard, and a new-document creation can proceed immediately without old-document suppression

#### Scenario: Failed live operation releases its in-flight guard despite UI change
- **WHEN** a still-registered operation with a live target fails after its UI token changed while the starting document remains active
- **THEN** it releases its own in-flight duplicate-creation guard without performing a UI reset or selection clear, while a stale or dead-target failure leaves the guard untouched

### Requirement: Single-flight NoteEditor Save
Each NoteEditor session SHALL run at most one Save at a time: while a Save promise is pending, further Save or Ctrl+Enter calls in that session SHALL be ignored at entry without merge, creation, duplicate-guard write, UI-token advance, or selection change. The lock SHALL clear when that Save settles or the session closes/resets, so an erasure/supersession that leaves a new-highlight editor open allows retry and a replacement session can save.

#### Scenario: Duplicate Save in the current session is ignored
- **WHEN** a Save promise is pending for the current NoteEditor session and the Save button or Ctrl+Enter invokes Save again
- **THEN** the second call is ignored at entry without merge, creation, duplicate-guard write, UI-token advance, or selection change, and only the first Save settles the session

#### Scenario: A canceled Save leaves the open editor retryable
- **WHEN** a new-highlight Save skips UI effects because its target was erased or its registration was superseded while the editor stays open
- **THEN** the lock clears when that Save settles, a later Save starts a new operation, the stale first continuation remains a no-op, and a replacement editor session can save independently

### Requirement: Ownership-scoped selection during targeting UI transitions
Closing targeting UI SHALL clear only the selection owned by that UI/session, never a newer selection installed after close. Selection-driven opens (new text/PDF selection, SelectionBubble, highlight activation) SHALL close conflicting UI and clear its old selection before installing/accepting the new one; the final UI owns the rule: SelectionBubble keeps the new selection, highlight activation/existing-hit popover clears it; non-selection closes apply the open layer's rule.

#### Scenario: Closing old UI does not clear a newer selection
- **WHEN** an old popover or new-highlight NoteEditor is open and a new non-highlight text or PDF selection installs SelectionBubble
- **THEN** conflicting UI closes before the new selection is accepted, old-close clearing touches only the old selection, and the new selection survives in DOM/engine with SelectionBubble retaining it

#### Scenario: Highlight activation clears the final selection
- **WHEN** highlight activation or a highlight-tool existing hit opens HighlightPopover while old targeting UI or an existing selection is present
- **THEN** conflicting UI closes, the popover opens with fresh fields, and the current selection is cleared after the transition

#### Scenario: Non-selection closes apply the actual open layer rule
- **WHEN** viewport tap, Escape, or a tool/document close dismisses the actual open UI
- **THEN** a bound NoteEditor keeps the selection, a new-highlight editor or popover clears it, and no blanket clear runs after a newer selection was installed

### Requirement: Registered target keys and result liveness
Target registration and result liveness are distinct. Creation or new-highlight Save SHALL register selection identity, pre-generated Save id, and captured merge ids for cancellation/supersession; pre-generated id is reserved, not required live on merge success. Pre-commit merge targets SHALL be live at captured locations; post-commit guard/UI checks need the merged base or created id live, registration current, and starting doc active (UI token for UI effects); removed rest ids do not veto.

#### Scenario: Merged Save completes without the pre-generated id in the store
- **WHEN** new-highlight Save pre-generates an id, merges captured targets, and removes rest targets
- **THEN** the pre-generated id never enters store, engine, or guard, the guard records the merged base id, the live returned base satisfies result checks, and UI reset completes without removed rest ids vetoing

#### Scenario: Created Save requires the created id live
- **WHEN** a none outcome synchronously writes its generated annotation and that id is erased before async completion
- **THEN** guard and UI completion skip because the result annotation is not live, while an ordinary live result continues

#### Scenario: Pre-commit captures still require every merge target live
- **WHEN** any captured merge target is erased, becomes non-text, or moves before commit
- **THEN** merge returns cancelled even though the pre-generated Save id was only reserved and never required live, with no writes or UI reset

### Requirement: Unified tool transition reset
All Reader activeTool changes SHALL pass through one transition helper that, when the effective next tool differs, synchronously invokes the hook's token-bumping close/reset action exactly once with selectTool, covering tool callbacks, dismiss exit, applyAnnotationUiState and togglePanel tool resets, presentation/speed-read/immersion exits; an unchanged tool (such as toggle-settings) SHALL NOT reset targeting UI.

#### Scenario: Panel or tool action resets exactly once
- **WHEN** the highlight tool has targeting UI open and togglePanel or applyAnnotationUiState computes a different activeTool, such as opening TOC and resetting to none
- **THEN** the single transition helper invokes the hook close/reset action synchronously exactly once with selectTool, closing UI, discarding drafts, clearing fields, and applying the closed layer's selection rule

#### Scenario: Unchanged tool leaves targeting UI open
- **WHEN** toggle-settings or another action leaves activeTool unchanged while a popover or editor is open
- **THEN** no tool-transition reset runs, UI remains open, and the UI token does not advance

#### Scenario: Dismiss and mode exits use the same helper
- **WHEN** Escape/Android-back exits the tool or presentation, speed-read, or immersion mode exits an active tool with targeting UI open
- **THEN** the same helper resets targeting UI once per effective tool change and never relies on a passive activeTool effect

### Requirement: Document-keyed reset and owner-scoped guard refs
Document switch/unmount SHALL reset via a document-keyed UI boundary or render-phase reset, not passive effect, so old popover, NoteEditor draft, dictionary, or selection never renders under a new document. Reset SHALL synchronously clear targets, drafts, dictionary/selection state, registrations, and guard refs; PDF selection resets per document. lastCreatedHighlightRef SHALL record docId and clear when that owner differs from the active document; old continuations check current ownership.

#### Scenario: First render under a new document shows no old UI
- **WHEN** activeDocId switches with an old popover, NoteEditor draft, dictionary, or selection open, including PDF-to-PDF selection
- **THEN** document-keyed or render-phase reset clears all old UI, drafts, selection, targets, and registrations before new-document render, first render shows none of them, and PDF selection is null

#### Scenario: lastCreatedHighlightRef owner and old continuation
- **WHEN** a document switch occurs while lastCreatedHighlightRef records the old docId and an old async continuation resolves
- **THEN** reset clears the ref because its owner differs, the old continuation checks current document ownership and cannot write guards, local state, or lastCreatedHighlightRef for the new document, and new-document creation proceeds immediately

#### Scenario: Same-document reset retains the ref owner
- **WHEN** a reset runs while activeDocId equals lastCreatedHighlightRef.docId
- **THEN** the ref is not cleared solely by that reset, while unmount or a different-owner switch still clears it and old continuations remain stale

### Requirement: Explicit hard close outside tool changes
`exitAnnotationMode` (presentation, speed-read, immersion entry included) SHALL run one token-bumping hard close whenever any targeting UI or annotation panel state is open, even when activeTool is none, deduplicated with tool resets. Non-menu Reader panels SHALL close all targeting UI; menu opens close only SelectionBubble. Passive activeTool/activePanel cleanups and stage-transform raw sets SHALL be replaced by hook actions, and onTextSelectionCleared SHALL use them.

#### Scenario: Mode entry with activeTool already none closes targeting UI once
- **WHEN** activeTool is none while a popover, NoteEditor draft, dictionary, or SelectionBubble is open and presentation, speed-read, or immersion mode is entered
- **THEN** one token-bumping hard close closes every targeting UI, discards the draft, applies each closing layer's selection rule, and advances the token once, with no duplicate reset when a tool transition also occurs

#### Scenario: Panel, menu, stage-transform, and selection-clear notifications route through hook actions
- **WHEN** a non-menu Reader panel opens with activeTool already none and targeting UI open, the menu opens with SelectionBubble open, stage-transform fires while a bound NoteEditor or new-highlight editor/popover/bubble is open, or the engine reports selection cleared
- **THEN** non-menu panels close all targeting UI, menu closes only SelectionBubble, stage-transform closes each open layer through per-layer actions (bound editor keeps selection; new-highlight editor/popover/bubble clear owned selection), onTextSelectionCleared closes only the matching bubble through a token-bumping action, and no passive activeTool/activePanel effect or raw setter performs closing

### Requirement: Selections without a bubble retain the new selection
Over-limit selections and selections arriving under pen/eraser SHALL close conflicting targeting UI without clearing the new selection, leaving engine/DOM selection retained with no SelectionBubble or popover. SelectionBubble close, Define, Copy, and Back SHALL clear only that bubble's owned selection. Selection-driven closes SHALL reset old UI state only and never call global clearSelection or removeAllRanges after a newer selection is accepted.

#### Scenario: Over-limit text or PDF selection preserves the new selection
- **WHEN** an old popover or NoteEditor is open and the user creates a reflow or PDF selection over the bubble character limit
- **THEN** conflicting targeting UI closes without clearing the new selection, no SelectionBubble or popover appears, and the engine or DOM selection remains retained

#### Scenario: Pen or eraser selection opens no bubble and clears nothing
- **WHEN** a text or PDF selection event arrives while pen or eraser is active
- **THEN** no SelectionBubble or popover opens and the new selection is not cleared, with any stale targeting UI handled by its closing layer rule

#### Scenario: SelectionBubble actions clear only the bubble-owned selection
- **WHEN** SelectionBubble is closed by viewport tap, Escape/back, panel/mode/tool/document switch, Define, Copy, or Back, including after a newer selection exists
- **THEN** only a selection still matching the bubble's captured identity/range is cleared, a newer selection survives, and stale callbacks cannot clear it

### Requirement: PDF selection ownership and DOM clearing
PDF selection SHALL carry document-scoped identity and notify the hook synchronously on appear, replace, collapse, or clear to advance the UI token. Owned clears SHALL remove DOM ranges only while the current range matches the closed UI/session identity; otherwise reset UI only. readerRef.clearSelection and clearPdfSelection clear no PDF ranges; lookups, closes, delayed callbacks SHALL NOT clear newer ranges. PDF SelectionBubble SHALL join all targeting close paths including viewport tap/back.

#### Scenario: PDF selection transitions advance the token synchronously
- **WHEN** a PDF text selection appears, is replaced, collapses, or clears, including through `usePdfTextSelection` or an equivalent synchronous wrapper
- **THEN** the hook selection-change action advances the UI token synchronously and stale annotation operations cannot write UI or clear the newer selection

#### Scenario: Owned PDF clear removes only a matching DOM range
- **WHEN** a selection-clearing PDF popover, new-highlight NoteEditor, or SelectionBubble closes while its captured PDF selection is still the current window selection, or a newer PDF selection has replaced it
- **THEN** in the first case the owned clear removes the DOM range and clears UI state, in the second case only old UI state resets and the newer DOM range remains untouched, and a bound NoteEditor close keeps selection

#### Scenario: Stale lookup or delayed close cannot wipe a newer PDF selection
- **WHEN** a dictionary lookup, delayed popover close, or stale session callback resolves after a newer PDF selection exists
- **THEN** no global removeAllRanges or readerRef.clearSelection path clears the newer range, and PDF SelectionBubble closes through owned actions for viewport tap, Escape/back, panel/mode/tool/document close, and shouldForceViewportTap

#### Scenario: Forced PDF viewport tap closes bubble while selection remains
- **WHEN** the PDF SelectionBubble is open over a non-collapsed PDF DOM selection and the user taps the viewport
- **THEN** Reader's force predicate includes `pdfSelection`, `PDFReader` forwards it to `PDFJsEngine`, the forced tap bypasses `PDFJsEngine`'s active-selection early return, and Reader closes the bubble through its owned selection action

#### Scenario: Delayed PDF highlight selection clear checks captured identity
- **WHEN** `PDFAnnotationLayer` schedules its post-highlight selection clear and a newer PDF selection exists when it fires, or the layer unmounts/switches document/mode first
- **THEN** the timer is cancelled on teardown, and otherwise DOM ranges clear only while the current selection still matches the captured range/identity

#### Scenario: PDF-to-PDF document switch clears old selection ownership
- **WHEN** activeDocId switches between PDF documents while an old PDF selection bubble or popover is open
- **THEN** old PDF selection state and owned range are discarded without touching the new document's DOM selection, and old selectionchange callbacks no-op by ownership

### Requirement: Document-keyed annotation controller reset
Document switch and unmount SHALL reset annotation controller document-local activeTool, panelOpen, and undo/redo history through the document-keyed boundary or a controller subtree keyed by activeDocId, before the new document's first render, so no old tool or panel reaches newly mounted reflow/PDF engines. The passive activeDocId reset effect SHALL NOT be authoritative; old-document undo/redo or controller callbacks SHALL check ownership before writing.

#### Scenario: First new-document render has no old tool or panel
- **WHEN** activeDocId switches while the old document had eraser, pen, or highlight active, an annotation panel open, undo history, or targeting UI open
- **THEN** before the first new-document render activeTool is none, panel is closed, history is cleared, targeting UI/selection are reset, and the newly mounted reflow/PDF engine receives none and new-document state rather than the old tool

#### Scenario: Old controller actions cannot write into the new document
- **WHEN** an old-document undo/redo or controller async callback resolves after the switch
- **THEN** it checks document ownership and cannot write the new document's controller state, tool, panel, or history, and the switch performs one render-bound reset with no duplicate passive reset

### Requirement: Reader close actions replace raw note-editor setters
Reader's separate closeNoteEditor helper and raw setShowNoteEditor/setEditingNote or other raw transient setters SHALL be removed. NoteEditor onClose, dismissAnnotationLayer, viewport tap, and hook close actions SHALL bind to the same current-session token-bumping close action clearing all transient fields, target slot, and draft under the layer selection rule; stale session callbacks and component scheduled closes SHALL no-op without state writes or selection clearing.

#### Scenario: Every NoteEditor close route shares one current-session action
- **WHEN** X, Escape, Android back, viewport tap, panel/tool/document close, or successful Save closes a bound or new-highlight NoteEditor
- **THEN** Reader invokes the same hook current-session close action, clearing all transient fields, target slot, session, and draft, applying bound keep-selection versus new-highlight clear-selection, and advancing the token once with no raw setter path

#### Scenario: Stale session or component close cannot alter newer UI
- **WHEN** a stale NoteEditor onClose callback or scheduled close timer fires after a replacement session opened, or an old Save/delete completes after close
- **THEN** it no-ops without writing editor fields, closing the replacement UI, or clearing a newer selection

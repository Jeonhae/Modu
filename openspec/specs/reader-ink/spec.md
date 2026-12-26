# reader-ink Specification

## Purpose
Lets readers write and draw freely on book pages in every supported format,
with a single top-bar pen entry, reflow-safe anchoring for reflowable books,
page-level anchoring for fixed-layout books, and persistent synced ink strokes.

## Requirements

### Requirement: Unified top-bar annotation panel

Every opened book SHALL show a split top-bar annotation control: a primary tool button that toggles the active annotation tool and a separate settings control that opens the unified annotation panel. The panel SHALL provide Pen, Eraser, six colors, three stroke widths, Undo, and Redo, organized in Mode, Color, Thickness, and History groups, with format-specific tools preserved: reflowable text formats show Highlighter using the existing `Highlight` label/title, CBZ/CBR comics omit Highlighter, and PDFs keep Highlight and Text note tools. The legacy bottom-right PDF floating toolbar SHALL not be shown.

#### Scenario: Open the panel in a reflowable book

- **WHEN** the reader opens an EPUB and the user activates the top-bar `Annotation settings` control
- **THEN** the annotation panel opens with Mode showing Pen, Eraser, and Highlight; Color showing six colors; Thickness showing three widths; and History showing Undo and Redo
- **AND** opening the panel does not itself activate Pen unless a tool is chosen or the primary tool control is clicked

#### Scenario: Primary tool control activates Pen without requiring the panel

- **WHEN** the reader opens an EPUB with no active annotation tool and the user clicks the primary top-bar tool control
- **THEN** Pen becomes active and drawing mode is on while panel visibility remains independent

#### Scenario: PDF panel preserves existing tools

- **WHEN** the reader opens a PDF and opens the annotation panel
- **THEN** the panel shows Pen, Eraser, Highlight, and Text in Mode, along with Color, Thickness, History, and Page navigation
- **AND** the bottom-right PDF floating toolbar is not shown

### Requirement: Responsive and accessible annotation panel

The annotation panel SHALL be a non-modal dialog labelled `Annotation settings` using the shared floating-panel presentation: top-right desktop sheet, narrow-viewport bottom sheet, opaque surface, square corners, no shadow, and no interactive backdrop. It SHALL follow the project design system with accessible labels, keyboard-reachable controls, wrapping/scrolling, and an X close control named `Close annotation settings`.

#### Scenario: Narrow viewport panel remains usable

- **WHEN** the reader opens the annotation panel on a narrow phone viewport with PDF tools or reflowable Highlighter visible
- **THEN** every Mode, Color, Thickness, History, Page, and close control is reachable inside the viewport via wrapping or scrolling without covering the close affordance
- **AND** the panel leaves a non-interactive view of the book visible so page gestures are not blocked by a backdrop

#### Scenario: Keyboard and screen-reader access

- **WHEN** a user navigates the top-bar split control and annotation panel with a keyboard or screen reader
- **THEN** the primary tool control, settings control, every tool, color, thickness, history, page, and close control has a unique accessible name, current state, and keyboard-activated action
- **AND** the top-bar controls expose the active tool state and panel expanded state

### Requirement: Tool state and drawing mode

The annotation panel SHALL track one active tool independently from panel visibility. Only Pen and Eraser SHALL enter drawing mode, suppressing text selection, tap-to-turn, and swipe-to-turn; closing the panel SHALL NOT deactivate the active tool. Reflowable Highlighter SHALL remain a text-selection tool that creates highlights directly, and PDF Highlight and Text SHALL keep their selection and click behaviors. The top-bar primary tool control SHALL present the active tool's icon, label, and active state and SHALL return to no active tool when activated again.

#### Scenario: Drawing mode suspends reading gestures

- **WHEN** Pen or Eraser is active and the user drags across text or swipes toward a page edge
- **THEN** no text is selected and the page does not turn or scroll from that gesture

#### Scenario: Panel visibility does not change the active tool

- **WHEN** Pen or Eraser is active and the user closes or reopens the annotation settings panel
- **THEN** the same tool remains active and drawing-mode suppression remains in effect
- **AND** drawing can continue whether the panel is shown or hidden

#### Scenario: PDF Highlight and Text keep their behavior

- **WHEN** the PDF panel has Highlight active and the user selects text, or has Text active and the user clicks a page location
- **THEN** the existing PDF highlight capture or text-note editor behavior runs

#### Scenario: Reflowable Highlighter stays a text-selection tool

- **WHEN** the reflowable Mode group has Highlight active and the user selects text
- **THEN** a highlight is created directly with the active highlight color rather than entering drawing mode or opening a selection color popup

### Requirement: Exiting drawing mode and annotation panel

Closing the annotation panel with its close control SHALL close only the panel and keep the active tool. Window Escape, iframe Escape, Android back, and the top-bar Back action SHALL dismiss one annotation layer per activation in order: an open annotation panel, then the color picker, note editor, or selection bubble, then an active annotation tool to none, before other reader panels or leaving the reader. Activating the primary top-bar tool control again or switching to a non-drawing tool SHALL exit drawing mode. Exiting drawing mode SHALL remove all drawing-mode selection, touch-action, and pointer suppression from section content and restore the pre-existing inline effective values and priorities, treating Chromium/WebView2 `user-select` and `-webkit-user-select` as one logical property (canonical property spelling is acceptable for alias restoration), so mouse, touch, and keyboard selection work again. Opening another reader panel or entering immersion reading, speed reader, or PDF presentation mode SHALL exit drawing mode and close the annotation panel; the transient More menu itself is not a reader panel/mode, and its items follow the More menu overlay requirement.

#### Scenario: Escape or Android back exits annotation controls first

- **WHEN** the annotation panel is open and the user presses Escape or Android back
- **THEN** the first press closes the annotation panel while keeping the active tool instead of leaving the reader
- **AND** when the panel is already closed with a tool active, the next press exits the active tool to none and restores normal reading gestures before any reader exit

#### Scenario: Done or selecting another tool restores text selection

- **WHEN** the annotation panel is open in Pen or Eraser mode and the user selects Highlight or another non-drawing tool
- **THEN** drawing-mode selection and pointer suppression is removed from the section document
- **AND** a mouse drag immediately selects text and produces the normal selection/highlighting result instead of drawing ink or doing nothing
- **AND** closing the panel alone with the close control keeps the active tool and drawing-mode suppression in effect

#### Scenario: Close control keeps the active tool

- **WHEN** the annotation panel is open while Pen or Eraser is active and the user activates the X close control named `Close annotation settings`
- **THEN** the panel closes while the active tool and its top-bar highlighted state remain active
- **AND** drawing-mode suppression remains in effect

#### Scenario: Escape or Android back has two-stage exit behavior

- **WHEN** the annotation panel is open and the user presses Escape or Android back
- **THEN** the panel closes first while the active tool remains active
- **AND** when the panel is already closed with an active tool, the next Escape or Android back exits the tool to none and restores normal reading gestures before leaving the reader

#### Scenario: Popovers dismiss before the active tool

- **WHEN** the annotation panel is closed with an annotation tool active and the color picker, note editor, or selection bubble is open
- **THEN** Escape, Android back, or the top-bar Back action closes that popover first while keeping the tool active
- **AND** the next dismissal exits the active tool before any reader navigation or exit

#### Scenario: Top-bar Back dismisses annotation layers before leaving the reader

- **WHEN** the annotation panel or an active annotation tool is present and the user activates the top-bar Back action
- **THEN** that Back activation closes or exits only the current annotation layer following the shared dismissal order
- **AND** a subsequent Back activation continues to the next layer, and only after no annotation layer remains does Back leave the reader
- **AND** normal reading gestures are restored when the active tool exits

#### Scenario: Top-bar toggle exits drawing mode

- **WHEN** Pen or Eraser is active and the user clicks the primary top-bar tool control again
- **THEN** the active tool returns to none, the top-bar highlight clears, and a mouse drag immediately selects text and produces the normal selection/highlighting result instead of drawing ink or doing nothing

#### Scenario: Switching to a non-drawing tool restores text selection

- **WHEN** the annotation panel is open in Pen or Eraser mode and the user selects Highlight or another non-drawing tool
- **THEN** drawing-mode selection and pointer suppression is removed from the section document
- **AND** the new tool becomes the active tool while the panel remains open

#### Scenario: Chromium/WebView2 style alias is not restored as a selection block

- **WHEN** drawing mode writes and then restores selection-style overrides in a Chromium/WebView2 section document where `user-select` and `-webkit-user-select` refer to the same property
- **THEN** after exit neither the inline style nor computed style for the section `html` or `body` remains `user-select: none` from drawing-mode suppression
- **AND** drawing-mode `selectstart`, `dragstart`, click, pointer, and touch listeners are detached and normal selection is available

#### Scenario: Pre-existing inline style and priority are restored exactly

- **WHEN** a section element has pre-existing inline `touch-action`, `user-select`, or `-webkit-user-select` declarations (with or without `!important`) before Pen/Eraser is activated
- **THEN** exiting drawing mode restores those original effective values and priorities on the canonical/logical property without leaving an alias value of `none`
- **AND** a touch-action or selection style introduced by the selection controller while drawing mode was active is adopted and restored instead of overwritten or lost

#### Scenario: Prefixed-only inline user-select restores its effective value

- **WHEN** a section element has only an inline `-webkit-user-select: text` declaration (with or without `!important`) and Pen suppresses selection through the standard alias
- **THEN** after exit the effective `user-select` value and priority match the original declaration and computed selection is available
- **AND** restoring the canonical alias spelling instead of the original prefixed field name is acceptable

#### Scenario: Repeated suppression apply and tool switching preserve the original snapshot

- **WHEN** Pen is active while sections load or the user switches between Pen and Eraser multiple times before exiting to a non-drawing tool
- **THEN** suppression remains active during drawing mode and repeated apply calls do not overwrite the saved original values with `none`
- **AND** the final exit restores the original inline styles and detaches all drawing-mode listeners

#### Scenario: Newly loaded sections while drawing are suppressed and cleaned on exit

- **WHEN** a new section document loads while Pen or Eraser is active
- **THEN** that section receives the drawing-mode selection/touch/pointer suppression
- **AND** exiting drawing mode removes the suppression and listeners from that section as well

#### Scenario: Opening another panel or reader mode exits drawing mode

- **WHEN** drawing mode is active and the user opens TOC, Search, Settings, immersion reading, speed reader, or PDF presentation mode
- **THEN** drawing mode and the annotation panel close and the requested panel or mode opens
- **AND** normal text selection is restored in the reader

### Requirement: Annotation panel visibility

Reader chrome SHALL remain visible and SHALL not auto-hide whenever the annotation panel is open or any annotation tool (including Highlight and Text) is active, including with the panel closed. Chrome visibility, inset computation, viewport tap handling, Android back, and panel switching SHALL account for independent panel and active-tool state.

#### Scenario: PDF Highlight panel stays visible after auto-hide delay

- **WHEN** the annotation panel is open with PDF Highlight active and the toolbar auto-hide delay elapses
- **THEN** the top bar and annotation panel remain visible and the Highlight tool stays usable

#### Scenario: Reflowable Highlight panel stays visible after auto-hide delay

- **WHEN** the annotation panel is open with reflowable Highlighter active and the toolbar auto-hide delay elapses
- **THEN** the top bar and annotation panel remain visible and the Highlighter tool stays usable

#### Scenario: Viewport tap does not strand the open panel

- **WHEN** the annotation panel is open and the user taps the page viewport outside the panel
- **THEN** the reader does not auto-hide the top bar/panel leaving the active tool without its exit control; explicit top-bar tool toggle, settings control, close control, Escape, and Android back paths remain available

#### Scenario: Active tool with closed panel keeps chrome pinned

- **WHEN** Highlight or Text is active and the annotation panel is closed, and the user taps the page viewport or a chrome hide condition fires
- **THEN** the top bar remains visible with the active tool's top-bar control available
- **AND** the tap performs the page's normal selection or reading action without hiding the exit control

### Requirement: Drawing-mode pointer input and lifecycle
In drawing mode, dragging with a mouse, finger, or stylus on the book content SHALL draw a freehand stroke committed on pointer lift. For reflowable formats, drawing and erasing SHALL be captured and handled by the parent-document input surface rather than section-iframe pointer listeners or iframe pointer capture. Only one active pointer at a time SHALL draw; additional pointers SHALL be ignored. Pointer cancellation, lost pointer capture, focus loss, or any page/chapter/layout/rotation change, section replacement, or mode exit during an active stroke SHALL discard the unfinished stroke; transient pointer leave/out events during captured input SHALL NOT cancel a pen gesture.

#### Scenario: Draw with mouse or touch
- **WHEN** drawing mode is active and the user drags a mouse, finger, or stylus across a page
- **THEN** a freehand stroke appears along the drag path and is committed when the pointer lifts

#### Scenario: Extra pointers and cancellation
- **WHEN** a second pointer touches while a stroke is being drawn or the active pointer is cancelled, loses capture, or the window loses focus
- **THEN** the second pointer does not draw and a cancelled/lost-capture/unfocused unfinished stroke is discarded

#### Scenario: Mid-stroke navigation or layout change cancels the stroke
- **WHEN** the page turns, a section loads, the window resizes, page rotation/layout changes, or drawing mode exits while a stroke is in progress
- **THEN** the unfinished stroke is discarded and no partial ink annotation is committed

#### Scenario: Reflow pen input stays in the parent document
- **WHEN** reflowable content is in Pen or Eraser drawing mode and the user draws or erases with a pen
- **THEN** pointer capture and gesture handling occur on the parent-document input surface
- **AND** the section iframe receives no pen pointer listeners or iframe pointer capture
- **AND** the stroke preview, commit, or erasure completes normally

#### Scenario: Transient pointer leave does not cancel a captured pen stroke
- **WHEN** a pen gesture is captured on the reflow input surface and transient pointerout or pointerleave events occur while pen contact continues
- **THEN** the unfinished pen stroke is not discarded and drawing or erasing continues

#### Scenario: Repeated pen drawing survives tool switching
- **WHEN** the user draws and erases with a pen over an extended session and switches among annotation tools
- **THEN** reflow pen drawing and erasing remain responsive without restarting Modu or changing Wacom/Windows Ink settings

### Requirement: Primary-pointer drawing only
Only the primary pointer button (button 0) SHALL draw. Right-click, pen barrel buttons, or long-press context menus SHALL not create strokes. The drawing surface SHALL suppress context menus and text selection while drawing mode is active. In external reflow mode, a pen pointer accepted and normalized to `isPrimary: true` by the reflow pointer router SHALL satisfy the downstream primary-pointer check for drawing and erasing; comic/fixed-layout input and direct/fallback pointer input retain the existing `isPrimary` primary-pointer guard.

#### Scenario: Secondary input does not draw
- **WHEN** drawing mode is active and the user right-clicks, presses a pen barrel button, or long-presses on the page
- **THEN** no ink stroke is created and no context menu or text selection appears from that input

### Requirement: Stroke boundaries and navigation in drawing mode
Strokes SHALL be clipped to the section/page where drawing began and SHALL not auto-scroll while drawing. Page navigation through the bottom progress bar, keyboard, and navigation controls SHALL remain available without leaving drawing mode.

#### Scenario: Stroke boundary and navigation
- **WHEN** a stroke reaches the edge of its section or page, or the user operates the progress bar, keyboard, or navigation buttons while drawing mode is active
- **THEN** the stroke stays clipped to its starting section/page without auto-scrolling, and navigation changes location while drawing mode remains active

### Requirement: Drawing-mode navigation controls
While drawing mode is active, reflowable books SHALL keep the bottom `ReaderNavbar` visible and not auto-hidden. Fixed-layout/PDF books SHALL provide compact Prev/Next page controls and a current-page indicator in the annotation panel that remain usable during drawing mode. Keyboard navigation SHALL continue to work. These controls SHALL navigate without exiting drawing mode.

#### Scenario: Touch page turn in reflowable drawing mode
- **WHEN** drawing mode is active on a reflowable book on a touch device and the user operates the visible bottom progress/navigation bar
- **THEN** the book navigates to the requested page/section while drawing mode remains active

#### Scenario: PDF/comic page turn from the annotation panel
- **WHEN** drawing mode is active on a PDF or comic on a touch device and the user taps Prev/Next in the annotation panel
- **THEN** the reader moves to the adjacent page and the panel page indicator updates without exiting drawing mode

#### Scenario: Narrow viewport keeps navigation controls reachable
- **WHEN** the annotation panel is open on a narrow viewport with fixed-layout navigation controls
- **THEN** the Prev/Next and page indicator remain reachable within the responsive panel layout

### Requirement: Ink tools, colors, widths, and minimum length
New strokes SHALL use the currently selected color and one of six colors and three widths. Pressure SHALL NOT change stroke appearance. Strokes too short to be a mark SHALL be discarded.

#### Scenario: Selected color and width apply to new strokes
- **WHEN** the user selects a color and width and draws a new stroke
- **THEN** the new stroke is rendered in that color and width
- **AND** previously drawn strokes keep their own colors and widths

#### Scenario: Pressure does not alter stroke appearance
- **WHEN** a stroke is drawn with a pressure-sensitive pointer
- **THEN** the stroke appearance matches the selected width and is unaffected by pressure values

#### Scenario: Short stroke is discarded
- **WHEN** the user taps or drags a distance too short to be a mark
- **THEN** no ink annotation is committed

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

### Requirement: Session ink history and shortcuts
Undo and Redo SHALL cover every ink change in the current reading session, including erasing previously saved strokes and deleting ink from the reader annotations panel, and SHALL survive exiting/re-entering drawing mode and page/chapter changes. History SHALL clear when the book closes. Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z or Ctrl+Y SHALL undo/redo when focus is not in a text field.

#### Scenario: Undo and redo ink operations
- **WHEN** the user draws, erases strokes, or deletes an ink entry from the annotations panel in the current session and invokes Undo and Redo
- **THEN** ink operations are reversed and reapplied in their original order
- **AND** a deleted ink stroke can be undone and restored under its original annotation id

#### Scenario: History survives mode changes and clears on book close
- **WHEN** the user hides and reopens the panel, turns pages, or changes chapters, and later closes the book
- **THEN** history remains available until the book closes and is empty in the next book session

#### Scenario: Keyboard shortcuts respect text editing
- **WHEN** focus is not in a text input or note editor and the user presses Ctrl/Cmd+Z or Ctrl/Cmd+Shift+Z/Ctrl+Y
- **THEN** ink undo/redo runs
- **WHEN** focus is in a text input
- **THEN** the ink history is not invoked

### Requirement: Undo restoration and deletion tombstones
Restoring an undone ink stroke SHALL reuse its original annotation id, clear or supersede the local deletion tombstone, and set `updatedAt` strictly newer than the deletion timestamp (incrementing by 1ms on a same-millisecond tie, since sync merges let deletion win ties). Sync merge SHALL honor the restored record over the older deletion.

#### Scenario: Undo restore survives local hydration and sync
- **WHEN** an ink stroke is erased, its deletion tombstone is recorded, and the user immediately undoes the erase
- **THEN** the stroke is restored locally with a strictly newer timestamp, the tombstone no longer prunes it, and a paired device converges on the restored stroke

#### Scenario: Same-millisecond undo beats the tombstone
- **WHEN** undo occurs in the same millisecond as the erase deletion timestamp
- **THEN** the restored record uses a timestamp incremented past the deletion stamp and sync resolves it as restored rather than deleted

### Requirement: Tool defaults, preferences, and normal-mode ink
Ink SHALL default to blue color and medium width. Selections of ink color and width SHALL persist across books and app restarts through the existing settings persistence. Outside drawing and erasing modes, ink SHALL be visual-only: it SHALL not intercept pointer events, open menus, or change normal reading interactions.

#### Scenario: Default ink style
- **WHEN** a user opens the pen panel for the first time with no stored preference
- **THEN** the ink color is blue and the width is medium

#### Scenario: Ink preferences persist
- **WHEN** the user selects another ink color or width and reopens another book or restarts the app
- **THEN** the previously selected ink color and width remain selected

#### Scenario: Ink is non-interactive in normal reading mode
- **WHEN** no drawing or erasing mode is active and the user taps or drags over existing ink
- **THEN** the ink does not open a menu or intercept the reading gesture

### Requirement: Ink preference storage and settings schema
Ink color, ink width, and highlight color preferences SHALL be optional fields in `readerSettings` with defaults and migration compatibility. `ReaderSettingsSchema` SHALL accept and preserve these fields during sync validation. A peer predating these fields may strip the preference without affecting ink or highlight annotation data.

#### Scenario: Settings sync validation preserves ink preferences
- **WHEN** settings containing ink color and width preferences pass through sync validation or reload
- **THEN** the preferences remain present with their selected values

#### Scenario: Settings sync validation preserves highlight color preference
- **WHEN** settings containing the highlight color preference pass through sync validation or reload
- **THEN** the highlight color preference remains present with its selected value

#### Scenario: Existing settings migrate to defaults
- **WHEN** a user with settings persisted before this change upgrades and has no stored color preferences
- **THEN** the ink color defaults to blue, width defaults to medium, and highlight color defaults to yellow without losing other reader settings

### Requirement: Tool color swatch routing
Six shared color swatches SHALL route to the active colorable tool: Pen and PDF Text note use the persisted ink color preference (default blue); PDF Highlight and reflowable Highlighter use a separate persisted highlight color preference (default yellow). Ink and highlight color categories remember their own values (Pen/PDF Text share ink; Highlight tools share highlight); clicking a swatch changes only the active category's color, and Eraser disables or hides swatches.

#### Scenario: Swatches follow the active PDF tool
- **WHEN** the user switches between Pen, Text, Highlight, and Eraser in the PDF panel and selects a swatch
- **THEN** the selected color updates only the active color category's color, the other color category keeps its own remembered value (Pen/Text share ink; Highlight tools share highlight), and Eraser disables or hides the swatches without changing colors

#### Scenario: Reflowable swatches update ink color
- **WHEN** the user selects a swatch while Pen is active in a reflowable book
- **THEN** the ink color preference updates and persists across books/restarts

#### Scenario: Reflowable swatches update highlight color independently
- **WHEN** the user selects a swatch while Highlighter is active in a reflowable book
- **THEN** the highlight color preference updates and persists across books/restarts without changing the ink color

### Requirement: Ink sampling bounds and width levels
Ink strokes SHALL discard paths shorter than roughly 2 CSS px, simplify and quantize committed points, and keep at most 1024 sampling points per stroke by further simplification rather than truncating the stroke. The three width levels SHALL correspond to roughly 1.5 / 3 / 5 CSS px scaled with content zoom.

#### Scenario: Dense stroke stays bounded
- **WHEN** a user draws a very long dense stroke that would exceed 1024 raw samples
- **THEN** the committed stroke is simplified to at most 1024 points while retaining its overall path shape

#### Scenario: Width levels scale with content
- **WHEN** the user selects thin, medium, or thick width and zooms or changes layout scale
- **THEN** the stroke uses the corresponding width level scaled consistently with the content

### Requirement: Reflow-safe text anchoring for reflowable books
For reflowable formats, every sampled stroke point SHALL anchor to the nearest text character position plus an offset relative to that character's box. Font, zoom, margin, window-size, pagination, or scroll-mode changes SHALL relocate each point with its anchored text position.

#### Scenario: Reflow keeps ink beside its text
- **WHEN** a user writes beside or across a passage in an EPUB and then changes font size or window width so the text wraps and repaginates
- **THEN** every point of the stroke is relocated with its anchored text position and the stroke follows the reflowed text

### Requirement: Fallback anchoring for non-text areas
Stroke points over blank space, images, or other non-text content SHALL anchor to the nearest paragraph or content block plus an offset relative to the block box. When no text or content block is available, points SHALL anchor to the section content flow. These anchors SHALL relocate points with the anchored block or section after layout changes.

#### Scenario: Ink in blank space or over an image follows the nearest block
- **WHEN** a user draws in a page margin or over an illustration
- **THEN** the stroke anchors to the nearest paragraph or content block plus its offset and moves with that block when layout changes

#### Scenario: Section without text uses section fallback
- **WHEN** a user draws in a section that contains no text or content block
- **THEN** the stroke anchors to the section content flow and is redrawn relative to that section after layout changes

### Requirement: Ink stays with its source section
Reflowable ink strokes SHALL remain attached to the section where drawing began when navigating, leaving, returning, or reopening the book.

#### Scenario: Strokes stay with their source section
- **WHEN** the user turns pages, leaves the section, and returns or reopens the book
- **THEN** the stroke appears only in its anchored section and is absent from other sections

### Requirement: Format classification
Ink anchoring SHALL follow the project's existing format classification: PDF, CBZ, and CBR use page/image anchoring; EPUB, MOBI, AZW, AZW3, FB2, and RSS articles use reflow content anchoring. Pre-paginated EPUB is a documented known limitation and continues through the reflow path in this change.

#### Scenario: PDF and comic use page anchoring while EPUB uses content anchoring
- **WHEN** the reader opens a PDF or CBZ/CBR and an EPUB under the same build
- **THEN** PDF/CBZ/CBR strokes are stored with page-relative coordinates and EPUB strokes are stored with per-point content anchors

### Requirement: Fixed-layout page anchoring
For PDFs and CBZ/CBR comics, strokes SHALL anchor to their page/comic page image with page-relative coordinates. Zoom, rotation, presentation mode, page layout, and comic paged/scroll display changes SHALL transform strokes with the page or image without moving them to another page. Comic scroll mode SHALL anchor each stroke to its comic page image in continuous scroll.

#### Scenario: Zoom and rotation preserve page placement
- **WHEN** a user draws on a PDF or paged comic and then zooms, rotates, or changes presentation mode
- **THEN** strokes remain attached to the same page and appear at the corresponding transformed page positions

#### Scenario: Comic scroll mode anchors to page images
- **WHEN** a user draws on a comic page in continuous scroll mode and then resizes the window or switches between scroll and paged display
- **THEN** each stroke remains anchored to its original comic page image and is redrawn relative to that image

#### Scenario: Page-level isolation
- **WHEN** strokes exist on multiple fixed-layout pages
- **THEN** each page renders only the strokes anchored to that page

### Requirement: PDF canonical page coordinates and legacy scope
New PDF ink SHALL be stored in canonical unrotated page coordinates and converted to and from the current page rotation and scale during drawing and rendering. Only new PDF ink uses this canonical model. Legacy PDF Highlight, TextNote, and `drawingData` records SHALL keep existing layer-coordinate behavior and rotation limitations documented.

#### Scenario: New PDF ink survives rotation changes
- **WHEN** a user draws PDF ink and then rotates the page or changes zoom/presentation mode
- **THEN** the new ink is transformed with the canonical page coordinates and stays at the same logical page position

#### Scenario: Legacy PDF ink rotation is best-effort
- **WHEN** a book contains legacy `drawingData` ink and the page rotation changes
- **THEN** the legacy stroke is still rendered from its stored page coordinates without data loss and the rotation limitation is documented

### Requirement: PDF annotation tool parity
The unified panel SHALL preserve existing PDF Highlight and Text note behavior, including editing flows, and PDF Highlight SHALL use the shared persisted highlight color preference (default yellow) across books and restarts, after the bottom-right floating toolbar is retired.

#### Scenario: PDF highlight from unified panel
- **WHEN** a user selects the Highlight tool in the PDF panel and selects text on a page
- **THEN** the selection is saved and rendered as a PDF highlight using the persisted highlight color preference

#### Scenario: PDF text note from unified panel
- **WHEN** a user selects the Text tool in the PDF panel and places a note on a page
- **THEN** the note can be entered, saved, reopened for editing, and rendered as before

#### Scenario: PDF Highlight color preference persists
- **WHEN** the user changes the highlight color with PDF Highlight active and reopens another book or restarts the app
- **THEN** PDF Highlight and reflowable Highlighter use that persisted highlight color without changing the ink color

### Requirement: Ink excluded from text-only surfaces
Ink records (including legacy PDF `drawing` annotations) SHALL be a distinct ink category, not text highlights or notes in text-only surfaces. Daily Review, Workbench highlight cards, statistics note/color counts, text share, and Markdown/vault export SHALL exclude ink. Ink SHALL be excluded from text highlight rendering and location indexes.

#### Scenario: Daily Review excludes ink
- **WHEN** a book contains ink strokes and text highlights/notes
- **THEN** Daily Review selects cards only from text highlights and notes, never from ink strokes

#### Scenario: Statistics and Workbench exclude ink
- **WHEN** ink strokes exist alongside text annotations
- **THEN** statistics note/color counts and Workbench text-annotation lists do not include ink strokes

#### Scenario: Markdown export excludes ink
- **WHEN** a vault/Markdown export runs for a book containing ink strokes
- **THEN** no freehand placeholder line or ink stroke is written to the Markdown output

#### Scenario: Legacy PDF drawings follow the ink rules
- **WHEN** a book has legacy `pdfAnnotationType: "drawing"` strokes
- **THEN** they are rendered as ink and excluded from text-only surfaces in the same way as new ink records

#### Scenario: Ink excluded from text annotation indexes and merge flows
- **WHEN** the reader builds `annotationsByLocation`, merges selections, or loads text highlights for a book containing both ink and text annotations
- **THEN** ink records are omitted from those text annotation indexes, merge flows, and highlight rendering paths

### Requirement: Reader annotations panel Ink tab
The reader annotations panel SHALL include a dedicated **Ink** tab alongside Bookmarks and Highlights. Ink entries SHALL be compact rows with a color swatch, Ink label, chapter/page location, date, Jump, and Delete; the first version SHALL not render stroke thumbnail previews.

#### Scenario: Reader panel lists ink and can jump/delete
- **WHEN** a user opens the reader annotations panel for a book with ink strokes
- **THEN** each stroke appears in the Ink tab as a compact Ink entry with color, location, date, jump, and delete controls and no stroke thumbnail

### Requirement: Ink entry navigation
Jumping to an Ink entry SHALL use a dedicated ink navigation path: PDFs jump to their page, comics jump to their anchored comic page/section, and reflowable books jump to the first anchor CFI/section. Ink navigation SHALL not fall back to searching placeholder text. `location` SHALL remain a compatibility field and ink SHALL not enter text highlight location indexes.

#### Scenario: Reflowable Ink jump does not search placeholder text
- **WHEN** the user jumps to an ink entry in a reflowable book
- **THEN** the reader navigates using the stroke's anchor CFI/section and does not run a full-text search for `"Freehand annotation"`

#### Scenario: PDF and comic Ink jump uses page identity
- **WHEN** the user jumps to an ink entry in a PDF or CBZ/CBR comic
- **THEN** the reader opens the stroke's PDF page or comic page/section identity

### Requirement: Ink persistence and sync
Ink strokes SHALL persist across app restarts and sync between paired devices through a versioned additive `ink` payload. Erased strokes SHALL propagate as deletion and SHALL not resurrect on later sync.

#### Scenario: Restart restores ink
- **WHEN** a user draws strokes, closes the app, and reopens the same book
- **THEN** the strokes are restored in the same content positions and with their colors and widths

#### Scenario: Cross-device sync recalculates anchors
- **WHEN** ink drawn on one device syncs to another paired device with a different viewport or font layout
- **THEN** the receiving device renders each stroke at the position computed from its content anchors rather than copying screen coordinates

#### Scenario: Erased stroke stays deleted
- **WHEN** a stroke is erased on one device and the deletion syncs to a peer
- **THEN** the stroke is removed on the peer and is not resurrected by a later sync

### Requirement: Legacy and mixed-version ink compatibility
New PDF strokes SHALL dual-write legacy `pdfAnnotationType: "drawing"` and `drawingData` fields plus the versioned payload so older peers render them. Reflowable ink SHALL keep legacy-visible note fields alongside the additive payload. Existing annotations SHALL remain readable and an unaware peer SHALL preserve unsupported ink records while syncing.

#### Scenario: Legacy PDF peer still renders PDF ink
- **WHEN** a new PDF stroke is synced to a peer running a build that only understands legacy PDF drawings
- **THEN** the peer renders the stroke from the dual-written legacy fields while new clients use the versioned payload

#### Scenario: New clients render dual-written PDF ink once
- **WHEN** a new PDF stroke contains both legacy `drawingData` and versioned `ink` fields
- **THEN** this build renders the stroke once preferring the versioned `ink` payload and does not draw a duplicate legacy stroke

#### Scenario: Legacy data and unaware peers preserve ink
- **WHEN** existing annotations load or sync with a peer that does not support ink
- **THEN** existing annotations are unchanged and unsupported ink records are preserved rather than dropped or converted into a different annotation

### Requirement: Live reader annotation state sync
While a book or RSS article is open, ink changes from drawing, erasing, Undo/Redo, the Ink tab, or incoming device sync SHALL update the reader's rendered ink, PDF annotations, annotation panel, and engine state without reopening the document. State sync SHALL use `activeDocId` (a book id or `rss:{articleId}`) and engine updates SHALL add, remove, or update affected strokes incrementally where possible rather than requiring a full reload.

#### Scenario: Remote sync updates ink while reading
- **WHEN** an ink stroke is added or erased on a paired device and syncs while the book or RSS article is open
- **THEN** the stroke appears or disappears in the open reader immediately without closing or reopening the document

#### Scenario: Ink tab delete and undo update the open page
- **WHEN** the user deletes an ink entry from the Ink tab or undoes that deletion while the relevant page/chapter is open
- **THEN** the rendered ink updates immediately and the panel entry list stays consistent with the store

### Requirement: Rapid erase then undo sync consistency
When an ink stroke is erased and quickly undone before or during sync provisioning, Undo SHALL cancel or supersede pending tombstone writes/purge effects for that annotation so the restored record remains locally and on peers, while non-undone deletions stay deleted.

#### Scenario: Undo before sync provisioning
- **WHEN** the user erases an ink stroke and undoes it before the debounced sync write or provisioning runs
- **THEN** the stroke remains in local storage and sync does not send or keep a deletion that removes it

#### Scenario: Undo during or after sync
- **WHEN** the erase tombstone was already queued or synced and the user undoes the erase
- **THEN** the restored record with its newer timestamp wins over the tombstone locally and on peers and is not purged from the sync document

### Requirement: RSS article ink support
RSS articles (synthetic EPUB rendered under `activeDocId = rss:{articleId}`) SHALL support ink with the same save, reopen, Ink tab, jump, delete, sync, and live-update behavior as library books.

#### Scenario: Draw and reopen ink on an RSS article
- **WHEN** the user draws ink while reading an RSS article, leaves the reader, and opens the same article again
- **THEN** the ink is restored in the article's anchored content positions

#### Scenario: RSS article Ink tab navigation and live deletion
- **WHEN** the user opens the Ink tab for an RSS article or the article's ink is deleted/undone while open
- **THEN** entries jump to the anchored article position and the open article updates immediately

### Requirement: Backup and schema preservation
`.theorem-backup` export/restore and sync schema validation SHALL preserve ink records including additive `ink` fields. Restoring an older backup without ink records SHALL remain compatible.

#### Scenario: Backup round-trip preserves ink
- **WHEN** a library containing ink strokes is exported to `.theorem-backup` and restored
- **THEN** the restored annotations include the ink records with their colors, widths, and anchor payloads intact

#### Scenario: Older backup restores without ink
- **WHEN** a backup created before this change is restored
- **THEN** existing highlights, notes, bookmarks, and legacy PDF drawings restore normally without requiring ink fields

### Requirement: Forward-compatible unknown or malformed ink
Records with an unknown `ink.version`, missing required fields, or unparseable anchor payloads SHALL be preserved unchanged through sync, backup, and store writes, skipped safely for ink rendering without failing other annotations, and never overwritten or downgraded to another annotation type.

#### Scenario: Unknown ink version is preserved and skipped
- **WHEN** a record with a future `ink.version` syncs or loads in this build
- **THEN** the raw annotation JSON is preserved through sync/backup and ink rendering skips it without an error while other annotations render normally

#### Scenario: Malformed ink does not break the book
- **WHEN** a record has a malformed or incomplete ink payload
- **THEN** the book opens and all other annotations render normally, and the malformed record is retained unchanged for later builds

### Requirement: Browser mode support
The shared frontend ink implementation SHALL work in browser mode with the existing browser local persistence, including drawing, erasing, and restoring after reload. Cross-device sync SHALL remain Tauri-only.

#### Scenario: Draw and reload in browser mode
- **WHEN** a user draws ink in browser mode and reloads the book
- **THEN** the stroke is restored from browser local persistence

#### Scenario: No device sync in browser mode
- **WHEN** ink is edited in browser mode
- **THEN** no Tauri sync commands or cross-device sync are attempted

### Requirement: Top-bar annotation tool toggle and settings entry

The reader top bar SHALL provide a primary control that toggles the active annotation tool (default Pen when none is active) and reflects its icon, label, and state, plus a separate settings control that opens or closes annotation settings without changing the active tool and shows an active visual state while the panel is open. Accessible names SHALL be distinct from panel Mode labels and other top-bar controls.

#### Scenario: Clicking the primary tool control toggles Pen mode

- **WHEN** no annotation tool is active and the user clicks the primary top-bar tool control
- **THEN** Pen becomes the active tool, the control shows an active Pen tool state, and drawing mode is on
- **AND** clicking the primary control again exits to no active tool, clears the highlighted state, and restores normal reading and selection gestures

#### Scenario: Settings control toggles the panel independently of the active tool

- **WHEN** Pen is active (or no tool is active) and the user clicks the adjacent `Annotation settings` control
- **THEN** the annotation settings panel opens or closes at the same active tool state
- **AND** the control shows its active visual state while the panel is open and clears it when the panel closes
- **AND** closing the panel does not deactivate Pen or any other active tool

#### Scenario: Top-bar active state follows the selected tool

- **WHEN** the user selects Eraser, Highlight, or Text in the annotation panel's Mode group
- **THEN** the primary top-bar control reflects that active tool with its matching `Eraser tool`, `Highlight tool`, or `Text tool` icon, accessible name, and active state, distinct from the panel Mode button's short label
- **AND** clicking the primary control exits that tool to no active tool without changing panel visibility

#### Scenario: Alternate settings entries remain available

- **WHEN** the user opens annotation settings from the mobile menu or uses the right-click/long-press shortcut on the primary tool control
- **THEN** the mobile menu item shows `Annotation settings` with accessible name `Open annotation settings`, and the annotation settings panel toggles without changing the active tool
- **AND** right-click/long-press prevents its native context menu and a long-press does not also trigger the primary tool toggle

### Requirement: More menu overlay preserves annotation state

The reader More menu SHALL be a transient overlay: opening or closing it SHALL NOT close the annotation panel or change the active annotation tool. Within the More menu, `Open annotation settings` SHALL toggle the panel without changing the active tool; TOC, Search, Settings, Bookmarks, Info, Immersion Reading, Speed Read, and Present SHALL close the panel and exit the active tool; Fullscreen and Print SHALL leave annotation panel and active-tool state unchanged.

#### Scenario: Opening the More menu does not exit an active tool

- **WHEN** Pen or another annotation tool is active and the user opens the mobile More menu
- **THEN** the active tool, its drawing-mode state, and annotation panel visibility remain unchanged
- **AND** choosing `Open annotation settings` toggles the annotation settings panel without changing the active tool

#### Scenario: Choosing another More menu panel exits annotation mode

- **WHEN** an annotation tool is active and the user chooses TOC, Search, Settings, Bookmarks, Info, Immersion Reading, Speed Read, or Present from the More menu
- **THEN** the annotation panel closes, the active tool returns to none, and the requested panel or mode opens

#### Scenario: Fullscreen and Print preserve annotation state

- **WHEN** an annotation tool is active (with or without the annotation panel open) and the user chooses Fullscreen or Print from the More menu
- **THEN** the active tool and annotation panel visibility remain unchanged

### Requirement: Annotation panel presentation

The annotation panel SHALL be a non-modal dialog (`role="dialog"`, `aria-label="Annotation settings"`, no `aria-modal`) using the shared floating-panel/reader-sheet presentation: desktop top-right floating sheet with floating-panel tokens, narrow-viewport bottom sheet, opaque reader surface, two-pixel border, square corners, and no shadow. It SHALL NOT render an interactive full-screen backdrop, and while closed it SHALL be hidden from assistive technology and non-focusable.

#### Scenario: Desktop panel uses the Reading Settings floating-sheet position and style

- **WHEN** the annotation panel is open on a desktop-width viewport
- **THEN** it appears at the top-right floating-panel offset and width with the shared border and reader surface tokens
- **AND** it does not cover the center of the reading page with a 48rem-wide centered panel

#### Scenario: Narrow viewport panel uses the bottom-sheet layout

- **WHEN** the annotation panel is open on a narrow phone viewport
- **THEN** it presents as a bottom sheet within the viewport, with all controls reachable by scrolling or wrapping and the close control always available

#### Scenario: Panel remains non-modal over the page

- **WHEN** the annotation panel is open in Pen, Eraser, Highlight, or Text mode
- **THEN** it is exposed as a non-modal dialog without `aria-modal` and without an interactive full-screen backdrop intercepting book pointer events
- **AND** the user can draw, select text, or highlight directly on the page while the panel remains open

#### Scenario: Closed panel is removed from focus and the accessibility tree

- **WHEN** the annotation panel is closed
- **THEN** its dialog is hidden from assistive technology and its controls are inert and not focusable
- **AND** the panel can reopen with the same shared transition without leaving stale tab stops

### Requirement: Mobile annotation panel navigation clearance

On narrow viewports, while Pen or Eraser drawing mode is active in a reflowable book, the annotation panel's bottom sheet SHALL leave the bottom `ReaderNavbar` visible and reachable rather than covering it.

#### Scenario: Narrow drawing-mode panel keeps ReaderNavbar reachable

- **WHEN** Pen or Eraser is active in a reflowable book on a narrow viewport and the annotation panel is open
- **THEN** the bottom `ReaderNavbar` remains visible and clickable below the sheet
- **AND** the sheet's bottom offset or maximum height keeps its controls scrollable within the remaining viewport

### Requirement: Annotation panel groups

The annotation panel content SHALL be ordered as Mode, Color, Thickness, History, and (when applicable) a final Page group inside the scrollable body. Controls SHALL use Reading Settings-style bordered grids while preserving format tool availability, color/width disabling and routing, undo/redo, and reachable Prev/Next controls. When no tool is active, Color and Thickness SHALL be disabled while History and Page remain usable.

#### Scenario: Panel content appears in the required groups

- **WHEN** the annotation panel is open
- **THEN** the controls are grouped in order with Mode first, Color second, Thickness third, History next, and Page last when applicable
- **AND** PDF/comic page navigation appears in the bottom Page group after History, and unavailable format-specific tools are omitted

#### Scenario: Grouped controls preserve existing tool restrictions

- **WHEN** Eraser is active in the Color group or Highlight/Text is active in the Thickness group
- **THEN** the inapplicable group's controls are disabled while Undo/Redo and applicable controls remain usable
- **AND** color choices continue routing to the persisted ink or highlight color category for the active tool

#### Scenario: No active tool disables Color and Thickness

- **WHEN** the annotation panel is open with no active annotation tool
- **THEN** no Mode button is pressed, all Color and Thickness controls are disabled, and no swatch is marked selected
- **AND** History and fixed-layout Page controls remain usable

### Requirement: Annotation tool icon cursors on book content

The book content area SHALL show the active annotation tool's icon cursor instead of the hover-target cursor while a tool is active: Pen, Eraser, and Highlight where available, and PDF Text in PDFs. Reflowable content (including RSS), PDF, and comic content SHALL use the same icon set with native fallbacks (`crosshair`, `text`, or `copy`). Reader chrome, panels, popovers, scrollbars, and space outside content SHALL keep normal cursors, and inactive-tool hover cursors SHALL remain unchanged.

#### Scenario: Reflowable tool cursor overrides hover targets

- **WHEN** Pen, Eraser, or Highlighter is active in a reflowable book or RSS article and the pointer moves over text, a link, an existing highlight, or blank page content
- **THEN** the content area shows that tool's icon cursor rather than the text, pointer, or default hover-target cursor
- **AND** moving onto reader chrome, the annotation panel, a popover, or a scrollbar shows the normal cursor for that element
- **AND** closing the annotation panel while the tool remains active keeps the tool icon cursor

#### Scenario: PDF tools show their icon cursors over the page

- **WHEN** Pen, Eraser, Highlight, or Text is active in a PDF and the pointer moves over a PDF page
- **THEN** the page shows the matching Pen, Eraser, Highlight, or Text note icon cursor over the entire page surface, including over page text while PDF Highlight remains a text-selection tool (the link layer is disabled while any annotation tool is active)
- **AND** the area outside the PDF page, the toolbar, the annotation panel, the note editor panel (`default`) with its textarea (`text`) and Cancel/Save buttons (`pointer`), existing text-note markers (`pointer`), and other chrome keep their normal cursors

#### Scenario: Comic tools show their icon cursors over comic pages

- **WHEN** Pen or Eraser is active in a CBZ/CBR comic and the pointer moves over a comic page in paged or continuous scroll display
- **THEN** the comic page shows the matching Pen or Eraser icon cursor
- **AND** space outside the comic page (including blank scroll-viewport space beyond the pages) and all reader chrome keep their normal cursors
- **AND** unloaded comic page placeholders and failed-page retry controls keep their normal cursors

#### Scenario: Inactive tools leave existing cursors unchanged

- **WHEN** no annotation tool is active and the pointer moves over a link, selectable text, or blank content in a reflowable book, PDF, or comic
- **THEN** the existing pointer, text, or default cursor behavior is unchanged

#### Scenario: Native keyword fallback backs each icon cursor

- **WHEN** an icon cursor cannot be displayed as an image cursor
- **THEN** Pen and Eraser fall back to `crosshair`, Highlight falls back to `text`, and PDF Text falls back to `copy`

### Requirement: Annotation tool cursor hotspots align with their action points

Each annotation tool icon cursor's hotspot SHALL coincide with that tool's action point: the Pen tip, Eraser leading corner, Highlight working edge, or PDF Text note anchor.

#### Scenario: Tool icon hotspots align with their action points

- **WHEN** an annotation tool is active and the pointer rests at the icon cursor's hotspot
- **THEN** the cursor's visual anchor coincides with the point where the tool draws, erases, selects, or places a note
- **AND** nudging icon geometry does not change the action point relative to the hotspot

### Requirement: Annotation tool cursor restoration and surface lifecycle

Switching tools SHALL replace the content cursor with the newly active tool's icon cursor immediately. Exiting the active tool SHALL restore the pre-existing content cursors, including PDF text and link cursors and comic page inline cursors, without leaving a tool icon behind. Newly loaded sections, PDF pages, or comic pages while a tool is active SHALL receive that active tool cursor, and evicted or unloaded comic pages SHALL not retain or corrupt inline cursor styles.

#### Scenario: Switching tools replaces the cursor without a stale icon

- **WHEN** the active annotation tool changes from Pen to Eraser, from Pen or Eraser to Highlight or Text, from Highlight to Text or from Text to Highlight, or from Highlight or Text to Pen or Eraser
- **THEN** the content cursor immediately becomes the newly active tool's icon cursor
- **AND** the previous tool's icon cursor is not left on the annotation layer, page containers, text layers, note controls/markers, the PDF page-container Highlight attribute or custom property, or comic pages

#### Scenario: Exiting the tool restores pre-existing cursors

- **WHEN** an annotation tool exits to no active tool
- **THEN** reflowable content returns to pointer, text, or default hover cursors, PDF text spans and links return to their text and pointer cursors with no page-wide highlight cursor remaining, and comic pages regain their pre-existing inline cursor values and priorities
- **AND** no tool icon cursor remains visible on book content

#### Scenario: Reflow sections loaded while a tool is active receive its cursor

- **WHEN** Pen, Eraser, or Highlighter is active and a reflowable section loads or is replaced, including across loading/error state changes
- **THEN** the reflow input surface keeps the active tool's icon cursor rather than reverting to a hover-target or default cursor
- **AND** switching tools or exiting the tool updates or restores the cursor without leaving a stale icon

#### Scenario: PDF pages mounted while a tool is active receive its cursor

- **WHEN** Pen, Eraser, Highlight, or Text is active and a PDF page mounts or scrolls into view from virtualization
- **THEN** that page surface shows the active tool's icon cursor
- **AND** switching or exiting the tool updates or restores every mounted PDF page surface without leaving a stale icon

#### Scenario: Comic pages loaded while a tool is active receive its cursor

- **WHEN** Pen or Eraser is active and a new comic page loads, scrolls into the active surface, or reopens after eviction
- **THEN** that comic page receives the current active tool's icon cursor
- **AND** a comic page evicted or unloaded from the active surface has its original cursor restored, including its persistent page placeholder and any detached image element, and does not leak the tool cursor onto other pages
- **AND** an unloaded page placeholder or failed-page retry control does not receive the tool cursor, reopening the page after eviction reapplies the active tool cursor, and tearing down the comic strip/session restores all tracked cursors

#### Scenario: Repeated comic tool switches preserve the original cursor

- **WHEN** a comic page has a pre-existing inline cursor value before Pen is activated and the user switches among Pen and Eraser several times before exiting to no active tool
- **THEN** the final exit restores the original cursor value and priority rather than a previously written Pen or Eraser cursor
- **AND** a page or image with no pre-existing inline cursor returns to not carrying an inline cursor override

### Requirement: Panel-aligned annotation tool cursor glyphs

While an annotation tool is active over book content where available, its cursor SHALL use a 32×32 canvas with an unfilled outline matching the panel tool (pencil, eraser, highlighter, or `T`). Outline paths SHALL use ink (`#141416`) and paper (`#f7f7f2`), use `fill="none"`, and each glyph path SHALL be drawn once in the paper halo pass and once in the ink pass; lime (`#c6f135`) SHALL appear only in Pen/Eraser/Highlight action dots, and PDF Text SHALL use ink and paper only with no dot.

#### Scenario: Each active tool shows its panel-aligned outline cursor

- **WHEN** Pen, Eraser, or Highlight is active over reflowable book or RSS content, Pen, Eraser, Highlight, or PDF Text is active over a PDF page, or Pen or Eraser is active over a comic page
- **THEN** the cursor shows the corresponding annotation-panel outline motif on a 32×32 canvas with `fill="none"` outline paths, each path copied once into the halo pass and once into the ink pass, round caps/joins, all 5px paper halo paths drawn before all 2.25px ink paths, and no gradients or filters
- **AND** Pen, Eraser, and Highlight draw, after the outline, three concentric filled action-dot circles in order — paper r=3.0, ink r=2.2, lime r=1.3 — centred on their hotspot, filled respectively with paper, ink, and lime; the action-dot circles are the only filled elements and use `stroke="none"`
- **AND** PDF Text uses ink and paper only and shows a plain outline `T` with no action dot

#### Scenario: Panel-aligned glyphs stay legible over page content

- **WHEN** the pointer moves over light, sepia, dark, or image page backgrounds at 100%, 150%, or 200% display scaling
- **THEN** the halo, dark stroke, and any action dot keep the glyph distinguishable from the page without relying on the page theme
- **AND** the unfilled glyph does not cover page text, and the Highlight glyph remains compact above the text line

### Requirement: Annotation cursor footprint stays inside its canvas

Every annotation tool cursor's complete footprint, including the 5px halo and any action dot, SHALL remain inside the 32×32 canvas with at least 2px of transparent margin on every side and no edge clipping.

#### Scenario: Cursor glyph stays unclipped inside the 32×32 canvas

- **WHEN** any annotation tool cursor is rendered over book content
- **THEN** the complete glyph, its 5px halo, and any action dot stay inside the 32×32 canvas within `[2, 30] × [2, 30]` without touching the canvas edge
- **AND** PDF Text's dot-free `T` keeps the same transparent margin

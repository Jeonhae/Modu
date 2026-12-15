# Spec Delta

## Purpose

Lets readers write and draw freely on book pages in every supported format,
with a single top-bar pen entry, reflow-safe anchoring for reflowable books,
page-level anchoring for fixed-layout books, and persistent synced ink strokes.

## ADDED Requirements

### Requirement: Unified top-bar annotation panel
Every opened book SHALL show a Pen button in the reader top bar. Clicking it SHALL open a unified annotation panel with Pen, Eraser, six colors, three stroke widths, Undo, and Redo. On PDFs the panel SHALL also show the existing Highlight and Text note tools, and the legacy bottom-right PDF floating toolbar SHALL not be shown.

#### Scenario: Open the panel in a reflowable book
- **WHEN** the reader opens an EPUB and the user clicks the top-bar Pen button
- **THEN** the annotation panel shows Pen, Eraser, six colors, three widths, Undo, and Redo
- **AND** the Pen tool is active and drawing mode is on

#### Scenario: PDF panel preserves existing tools
- **WHEN** the reader opens a PDF and the user clicks the top-bar Pen button
- **THEN** the annotation panel shows Pen, Eraser, six colors, three widths, Undo, Redo, Highlight, and Text
- **AND** the bottom-right PDF floating toolbar is not shown

### Requirement: Responsive and accessible annotation panel
The annotation panel SHALL follow the project design system: shared `src/ui` components, design tokens, safe-area and z-index tokens, no rounded corners or bold weights, and accessible labels. On narrow viewports controls SHALL wrap or scroll without leaving the screen, and all controls SHALL be keyboard reachable with clear focus and exit behavior.

#### Scenario: Narrow viewport panel remains usable
- **WHEN** the reader opens the annotation panel on a narrow phone viewport with PDF tools visible
- **THEN** every tool, color, width, history, and close control is reachable inside the viewport via wrapping or scrolling without covering the exit affordance

#### Scenario: Keyboard and screen-reader access
- **WHEN** a user navigates the annotation panel with a keyboard or screen reader
- **THEN** each control has an accessible name, current state, and keyboard-activated action, and Escape/Done exits cleanly

### Requirement: Tool state and drawing mode
The annotation panel SHALL track one active tool. Only Pen and Eraser SHALL enter drawing mode, suppressing text selection, tap-to-turn, and swipe-to-turn. PDF Highlight and Text SHALL keep their selection and click behaviors.

#### Scenario: Drawing mode suspends reading gestures
- **WHEN** Pen or Eraser is active and the user drags across text or swipes toward a page edge
- **THEN** no text is selected and the page does not turn or scroll from that gesture

#### Scenario: PDF Highlight and Text keep their behavior
- **WHEN** the PDF panel has Highlight active and the user selects text, or has Text active and the user clicks a page location
- **THEN** the existing PDF highlight capture or text-note editor behavior runs

### Requirement: Exiting drawing mode and annotation panel
Escape or Android back SHALL close the active tool/panel before leaving the reader. Opening another reader panel or entering immersion reading, speed reader, or PDF presentation mode SHALL exit drawing mode and close the annotation panel.

#### Scenario: Escape or Android back exits annotation controls first
- **WHEN** drawing mode or the annotation panel is active and the user presses Escape or Android back
- **THEN** the active tool/panel closes instead of leaving the reader
- **AND** normal reading gestures are restored

#### Scenario: Opening another panel or reader mode exits drawing mode
- **WHEN** drawing mode is active and the user opens TOC, Search, Settings, immersion reading, speed reader, or PDF presentation mode
- **THEN** drawing mode and the annotation panel close and the requested panel or mode opens

### Requirement: Annotation panel visibility
While the annotation panel is open, including when PDF Highlight or Text is active and drawing mode is off, the reader top bar and annotation panel SHALL remain visible and SHALL not auto-hide. Chrome visibility, inset computation, viewport tap handling, Android back, and panel switching SHALL account for the open annotation panel state.

#### Scenario: PDF Highlight panel stays visible after auto-hide delay
- **WHEN** the annotation panel is open with PDF Highlight active and the toolbar auto-hide delay elapses
- **THEN** the top bar and annotation panel remain visible and the Highlight tool stays usable

#### Scenario: Viewport tap does not strand the open panel
- **WHEN** the annotation panel is open and the user taps the page viewport outside the panel
- **THEN** the reader does not auto-hide the top bar/panel leaving the active tool without its exit control; explicit Pen/Done/Escape/Android back exit paths remain available

### Requirement: Drawing-mode pointer input and lifecycle
In drawing mode, dragging with a mouse, finger, or stylus on the book content SHALL draw a freehand stroke committed on pointer lift. Only one active pointer at a time SHALL draw; additional pointers SHALL be ignored. Pointer cancellation, pointer leave, focus loss, or any page/chapter/layout/rotation change or mode exit during an active stroke SHALL discard the unfinished stroke.

#### Scenario: Draw with mouse or touch
- **WHEN** drawing mode is active and the user drags a mouse, finger, or stylus across a page
- **THEN** a freehand stroke appears along the drag path and is committed when the pointer lifts

#### Scenario: Extra pointers and cancellation
- **WHEN** a second pointer touches while a stroke is being drawn or the active pointer is cancelled, leaves the surface, or the window loses focus
- **THEN** the second pointer does not draw and a cancelled/left/unfocused unfinished stroke is discarded

#### Scenario: Mid-stroke navigation or layout change cancels the stroke
- **WHEN** the page turns, a section loads, the window resizes, page rotation/layout changes, or drawing mode exits while a stroke is in progress
- **THEN** the unfinished stroke is discarded and no partial ink annotation is committed

### Requirement: Primary-pointer drawing only
Only the primary pointer button (button 0) SHALL draw. Right-click, pen barrel buttons, or long-press context menus SHALL not create strokes. The drawing surface SHALL suppress context menus and text selection while drawing mode is active.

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

### Requirement: Eraser behavior by format
On PDFs, the Eraser SHALL preserve legacy behavior: remove highlights, ink strokes, and text notes touched by a click or drag. On reflowable books, the Eraser SHALL remove only ink strokes, never splitting a stroke; text highlights and notes keep their existing popup/panel deletion with confirmation. Ink erasing SHALL be an undoable session operation.

#### Scenario: PDF Eraser keeps legacy mark deletion
- **WHEN** the PDF Eraser is active and the user clicks or drags across highlights, ink strokes, or text notes
- **THEN** each touched mark is removed as under the previous PDF toolbar behavior

#### Scenario: Reflowable Eraser removes only ink strokes
- **WHEN** the reflowable Eraser is active and the user clicks or drags across ink strokes and text highlights
- **THEN** the touched ink strokes are removed whole and text highlights or notes are not deleted by the Eraser

#### Scenario: Eraser drag uses pointer capture across the surface
- **WHEN** the Eraser is active and the user drags across multiple ink strokes and near the page/surface edge
- **THEN** the drag keeps erasing touched strokes while captured and never creates an ink stroke; an unfinished Pen stroke still cancels on pointercancel/leave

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
Ink color and width preferences SHALL be optional fields in `readerSettings` with defaults and migration compatibility. `ReaderSettingsSchema` SHALL accept and preserve these fields during sync validation. A peer predating these fields may strip the preference without affecting ink annotation data.

#### Scenario: Settings sync validation preserves ink preferences
- **WHEN** settings containing ink color and width preferences pass through sync validation or reload
- **THEN** the preferences remain present with their selected values

#### Scenario: Existing settings migrate to defaults
- **WHEN** a user with settings persisted before this change upgrades and has no stored ink preference
- **THEN** the ink color defaults to blue and width defaults to medium without losing other reader settings

### Requirement: Tool color swatch routing
Six color swatches SHALL route to the active colorable tool: Pen and PDF Text note use the persisted ink color preference (default blue), PDF Highlight uses the existing highlight color (default yellow), and Eraser disables or hides swatches.

#### Scenario: Swatches follow the active PDF tool
- **WHEN** the user switches between Pen, Text, Highlight, and Eraser in the PDF panel and selects a swatch
- **THEN** the selected color updates the active colorable tool's color and Eraser disables or hides the swatches without changing colors

#### Scenario: Reflowable swatches update ink color
- **WHEN** the user selects a swatch while Pen is active in a reflowable book
- **THEN** the ink color preference updates and persists across books/restarts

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
The unified panel SHALL preserve existing PDF Highlight and Text note behavior, including their colors and editing flows, after the bottom-right floating toolbar is retired.

#### Scenario: PDF highlight from unified panel
- **WHEN** a user selects the Highlight tool in the PDF panel and selects text on a page
- **THEN** the selection is saved and rendered as a PDF highlight with the previously available color behavior

#### Scenario: PDF text note from unified panel
- **WHEN** a user selects the Text tool in the PDF panel and places a note on a page
- **THEN** the note can be entered, saved, reopened for editing, and rendered as before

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

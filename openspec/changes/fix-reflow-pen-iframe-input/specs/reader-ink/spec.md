# Spec Delta

## MODIFIED Requirements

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

### Requirement: Eraser behavior by format
On PDFs, the Eraser SHALL preserve legacy behavior: remove highlights, ink strokes, and text notes touched by a click or drag. On reflowable books, the Eraser SHALL remove only ink strokes, never splitting a stroke; text highlights and notes keep their existing HighlightPopover deletion with confirmation. Ink erasing SHALL be an undoable session operation. Eraser drags SHALL use pointer capture on the active input surface, which is the parent-document input surface for reflowable content.

#### Scenario: PDF Eraser keeps legacy mark deletion
- **WHEN** the PDF Eraser is active and the user clicks or drags across highlights, ink strokes, or text notes
- **THEN** each touched mark is removed as under the previous PDF toolbar behavior

#### Scenario: Reflowable Eraser removes only ink strokes
- **WHEN** the reflowable Eraser is active and the user clicks or drags across ink strokes and text highlights
- **THEN** the touched ink strokes are removed whole and text highlights or notes are not deleted by the Eraser

#### Scenario: Eraser drag uses pointer capture across the surface
- **WHEN** the Eraser is active and the user drags across multiple ink strokes and near the page/surface edge
- **THEN** the drag keeps erasing touched strokes while captured on the active input surface and never creates an ink stroke; an unfinished Pen stroke still cancels on pointercancel, lost pointer capture, or true window deactivation

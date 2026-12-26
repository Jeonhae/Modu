# reader-highlighting Specification

## Purpose
Defines how readers create and manage text highlights in reflowable books while keeping ordinary text selection aligned with PDF behavior.

## Requirements

### Requirement: Reflowable Highlighter availability and scope

The annotation panel SHALL provide a Highlighter tool for reflowable text formats: EPUB, MOBI, AZW, AZW3, FB2, and RSS articles. The tool SHALL use the existing `Highlight` button label with title `Highlight text`. CBZ/CBR comics SHALL NOT show a Highlighter, PDF SHALL retain its existing Highlight and Text tools, and Text notes SHALL remain PDF-only.

#### Scenario: Reflowable text exposes Highlighter

- **WHEN** the reader opens a reflowable text format and opens the annotation settings panel
- **THEN** the panel shows the Highlighter tool in Mode alongside Pen and Eraser, Color swatches, Thickness widths, History Undo and Redo, and the `Close annotation settings` control

#### Scenario: Comics omit Highlighter

- **WHEN** the reader opens a CBZ or CBR comic and opens the annotation settings panel
- **THEN** the panel shows no Highlighter tool

#### Scenario: PDF tools remain unchanged

- **WHEN** the reader opens a PDF and opens the annotation settings panel
- **THEN** the panel retains its existing Highlight and Text tools in Mode alongside Pen and Eraser, Color swatches, Thickness widths, History Undo and Redo, Page controls, and the `Close annotation settings` control

### Requirement: Highlighter creates highlights directly

With Highlighter active, choosing a color or the current `highlightColor` preference (yellow when unset) and completing a settled reflowable text selection (mouse/pen release, touch settle, or keyboard end) SHALL create and render a highlight directly without a popup. Highlighter SHALL remain active and SHALL NOT be limited by the ordinary bubble cap; existing CFI anchoring, merge, persistence, sync, and deletion rules SHALL apply.

#### Scenario: Default color highlights selected text

- **WHEN** Highlighter is active with no stored highlight color preference and the user drags over text and releases
- **THEN** the selected text is highlighted in yellow without a selection color popup

#### Scenario: Chosen color and consecutive highlights

- **WHEN** the user chooses a highlight color, creates a highlight, and then selects another passage without closing the panel
- **THEN** each new highlight uses the active highlight color and the Highlighter remains active

#### Scenario: Adjacent selection merges with existing highlight

- **WHEN** a Highlighter selection overlaps or touches an existing highlight under the current merge rules
- **THEN** the selection follows the existing highlight merge behavior rather than creating a duplicate annotation

#### Scenario: Selection inside an existing highlight does not duplicate

- **WHEN** a Highlighter selection lies entirely inside an existing highlight
- **THEN** no duplicate highlight is created and the existing highlight remains the editing target through HighlightPopover

#### Scenario: Empty or collapsed non-highlight selection creates nothing

- **WHEN** Highlighter is active and the user clicks on non-highlight or empty text without dragging, collapses the selection, or selects only whitespace
- **THEN** no highlight is created and no HighlightPopover opens for that selection
- **AND** a primary click on an existing highlight still follows existing-highlight management

#### Scenario: Touch selection creates one highlight after settling

- **WHEN** the user creates a text selection with touch handles while Highlighter is active and the selection settles
- **THEN** exactly one highlight is created for the settled selection

#### Scenario: Overlong selection still highlights

- **WHEN** Highlighter is active and the user drags over text longer than the ordinary selection-bubble character cap and releases
- **THEN** the highlight is created with the active highlight color

#### Scenario: Highlight persists and reopens

- **WHEN** a Highlighter-created highlight is persisted and the book is reopened
- **THEN** the highlight is restored with its text anchor and color

### Requirement: Ordinary reflow selection matches PDF behavior
When Highlighter, Pen, and Eraser are inactive, ordinary text selection in reflowable text SHALL show the same lightweight Copy/Define selection bubble as PDF text selection, including touch/keyboard selection settling and the same selection-length cap. It SHALL NOT open a highlight color popup or create a highlight, and Pen/Eraser drawing mode SHALL continue to suppress text selection.

#### Scenario: Selection bubble replaces the highlight color popup
- **WHEN** the user drags to select text in a reflowable book with Highlighter inactive
- **THEN** a selection bubble offering Copy and Define appears without color swatches or Add Note
- **AND** no highlight is created

#### Scenario: Copy and Define actions work from the bubble
- **WHEN** the user chooses Copy or Define from the reflowable selection bubble
- **THEN** Copy writes the selected text to the clipboard and dismisses the bubble, or Define opens the dictionary view inside HighlightPopover for the selected text and dismisses the bubble

#### Scenario: Dictionary view closes without exposing highlight actions
- **WHEN** dictionary lookup is open from a reflowable selection bubble
- **THEN** Back and close both dismiss HighlightPopover and return to the reading/selection view without showing color swatches or Add Note from an ordinary selection

#### Scenario: Touch and keyboard selections use the same lifecycle
- **WHEN** the user finishes a text selection with touch handles or keyboard selection keys
- **THEN** the same Copy/Define bubble appears once the selection settles or key selection ends, positioned like the PDF selection bubble

#### Scenario: Overlong selection does not show the bubble
- **WHEN** the selected reflowable text exceeds the PDF selection-length cap while Highlighter is inactive
- **THEN** the Copy/Define bubble is not shown and no highlight is created

#### Scenario: Active tools suppress the ordinary selection bubble
- **WHEN** Highlighter is active and the user drags over text, or Pen/Eraser is active
- **THEN** Highlighter creates a highlight directly or drawing mode suppresses selection, and the ordinary Copy/Define bubble does not appear

### Requirement: Existing highlight management by primary click
When Pen/Eraser drawing mode is inactive, left-clicking an existing reflow highlight with a mouse or tapping it on touch SHALL open the existing `HighlightPopover` for that highlight without creating a new highlight; when Highlighter is active, a primary click without dragging also opens the popover. The popover SHALL support changing color, Copy, Add Note, Define, and Delete with the same behavior as the existing popover.

#### Scenario: Primary click opens HighlightPopover
- **WHEN** the user left-clicks an existing reflow highlight without dragging, or taps it on touch, with Pen/Eraser inactive or Highlighter active
- **THEN** the existing `HighlightPopover` opens for that highlight with its current color selected
- **AND** no new highlight is created

#### Scenario: Drag selection across a highlight does not open the popover
- **WHEN** the user drags a text selection across an existing highlight
- **THEN** `HighlightPopover` does not open and the active selection flow applies instead: Highlighter creates or merges a highlight, or ordinary mode shows the Copy/Define bubble

#### Scenario: Drawing mode does not open the popover
- **WHEN** Pen or Eraser is active and the user interacts with an existing highlight
- **THEN** drawing, erasing, or selection suppression behavior applies and `HighlightPopover` does not open

#### Scenario: Recolor updates the existing highlight
- **WHEN** the user selects a different color in `HighlightPopover`
- **THEN** the existing highlight's color updates and the rendered highlight reflects the new color

#### Scenario: Highlight actions remain consistent
- **WHEN** the user chooses Copy, Add Note, Define, or Delete from `HighlightPopover`
- **THEN** the same Copy, note editor, dictionary lookup, or confirmed deletion behavior as the existing popover runs for that highlight

#### Scenario: Dictionary Back from an existing highlight returns to actions
- **WHEN** the user chooses Define from an existing highlight's `HighlightPopover`, then chooses Back or close in the dictionary view
- **THEN** Back returns to the highlight actions view for that highlight, while close dismisses `HighlightPopover`

### Requirement: Context menu remains suppressed
Right-clicking reflowable text or highlights SHALL NOT open `HighlightPopover` or a native platform context menu; context-menu suppression SHALL remain effective on the active reflow input surface as well as in section content. Existing-highlight management SHALL be triggered only by primary click or touch tap, except a Highlighter-mode selection wholly inside an existing highlight, which keeps that highlight as the editing target.

#### Scenario: Secondary click opens no menu
- **WHEN** the user right-clicks reflowable text or an existing highlight
- **THEN** no `HighlightPopover` and no native context menu appear
- **AND** the existing selection or reading state is not changed into an editing state

#### Scenario: Context menu suppression survives parent-document input ownership
- **WHEN** the user right-clicks reflowable text or an existing highlight while the parent-document reflow input surface owns content input
- **THEN** the active input surface suppresses the native context menu and no ink stroke or selection gesture starts
- **AND** the secondary click does not alter an existing selection or open HighlightPopover

### Requirement: Reflow Highlighter pen input isolation

In reflowable formats, Highlighter pen and mouse selections SHALL be handled by the parent-document reflow input surface without delivering pen pointer events to or capturing pointers inside section iframes. Switching from Pen or Eraser to Highlighter SHALL keep pen highlighting usable without restarting Modu, while direct highlight creation, merge, color, popover, and touch/keyboard selection behavior remain unchanged.

#### Scenario: Highlighter pen selection works after drawing

- **WHEN** the user draws or erases with a pen in reflowable content and then switches to Highlighter and drags over text with the pen
- **THEN** the selection is handled by the parent-document input surface without pen pointer events or pointer capture in the section iframe
- **AND** exactly one highlight is created for the settled selection with the active highlight color and no selection color popup
- **AND** Modu does not need to be restarted

#### Scenario: Highlighter pen selection keeps existing merge and popover behavior

- **WHEN** the user selects with a pen over an existing reflow highlight while Highlighter is active
- **THEN** the existing selection overlap and inside-highlight rules apply
- **AND** the selection does not trigger a different input path or duplicate highlight behavior

#### Scenario: Highlighter existing-highlight activation remains available

- **WHEN** the user primarily clicks or taps an existing reflow highlight without dragging while Highlighter is active or inactive
- **THEN** the existing HighlightPopover opens for that highlight through overlayer hit-testing
- **AND** no new highlight is created and dragging across the highlight does not open the popover

#### Scenario: Highlighter with Windows Ink enabled remains usable

- **WHEN** a Wacom pen operates with Windows Ink enabled and the user highlights reflowable text with the pen
- **THEN** Highlighter selection works without requiring driver or Windows Ink setting changes

### Requirement: Highlight editing flows remain unchanged outside Eraser cleanup
Highlight popover, NoteEditor, and Annotations panel flows SHALL keep their existing editing and confirmation behavior. Eraser cleanup SHALL only close a popover or note editor targeting an erased annotation without clearing the current selection; non-Eraser deletion SHALL keep single-target behavior without duplicate sweeping. No annotation schema or sync protocol SHALL change.

#### Scenario: Non-Eraser highlight deletion is unchanged
- **WHEN** a user deletes a highlight through HighlightPopover or the Annotations panel without the Eraser
- **THEN** the existing confirmation and single-target deletion flow is used and unrelated duplicate records are not swept

#### Scenario: Eraser closes the matching open highlight UI
- **WHEN** the Eraser removes the annotation currently targeted by the open highlight popover or note editor
- **THEN** the matching UI closes, its unsaved draft is discarded, the current selection is preserved, and reopening it later cannot revive the erased annotation because the store record is gone

#### Scenario: Eraser does not dismiss unrelated highlight UI
- **WHEN** a highlight popover or note editor targets a different annotation, or a new-highlight editor has no bound existing annotation, while the Eraser removes another annotation
- **THEN** that unrelated UI and draft stay open

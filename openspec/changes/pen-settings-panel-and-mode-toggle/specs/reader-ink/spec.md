# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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

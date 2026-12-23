# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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

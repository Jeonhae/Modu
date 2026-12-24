# Spec Delta

## MODIFIED Requirements

### Requirement: Reflow hover cursor and cursor auto-hide parity

The reflow input surface SHALL maintain hover cursor and cursor auto-hide behavior equivalent to reader content: when no annotation tool is active, pointer cursor over links/buttons and text cursor in text-selection contexts; when Pen, Eraser, or Highlighter is active, the active tool's icon cursor over content, overriding all hover-target cursors, with its native keyword fallback (`crosshair` for Pen/Eraser, `text` for Highlighter) and a hotspot coinciding with the tool's action point; and cursor auto-hide state matching reader settings. Cursor state SHALL update on hover target changes, tool/flow changes, and surface state changes without requiring iframe pointer events.

#### Scenario: Hover targets update the surface cursor

- **WHEN** the pointer moves over a link or button, over selectable text in selection mode with no tool active, or over content with Pen/Eraser/Highlighter active
- **THEN** the reflow input surface shows pointer, text, or the active tool's icon cursor with its native fallback respectively
- **AND** moving away restores the appropriate cursor state
- **AND** switching tools or exiting the active tool replaces the cursor immediately without leaving a stale tool cursor
- **AND** the tool icon's hotspot coincides with the pen tip, eraser corner, or highlighter working edge

#### Scenario: Cursor auto-hide remains consistent

- **WHEN** the reader's cursor auto-hide setting is enabled and the user moves or rests the pointer over reflow content
- **THEN** the surface cursor follows the same auto-hide/show timing and restoration behavior as reader content
- **AND** hiding sets the cursor to `none`, while showing, moving, or changing tool or surface state restores the current tool icon cursor or hover-target cursor
- **AND** tool, flow, or loading/error state changes do not leave a stale hidden cursor

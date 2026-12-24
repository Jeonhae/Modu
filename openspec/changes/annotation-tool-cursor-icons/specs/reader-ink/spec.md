# Spec Delta

## ADDED Requirements

### Requirement: Panel-aligned annotation tool cursor glyphs

While active over book content, annotation-tool cursors SHALL show an unfilled outline matching their panel tool: pencil, eraser, highlighter, or `T`. Glyphs SHALL use only ink (`#141416`), paper (`#f7f7f2`), and lime (`#c6f135`), with a wide light halo behind a thinner dark stroke and no fill, gradients, or shadows. Pen, Eraser, and Highlight SHALL mark the action point with a concentric light/dark-ringed lime dot; PDF Text SHALL use ink and paper only, with no dot.

#### Scenario: Each active tool shows its panel-aligned outline cursor

- **WHEN** Pen, Eraser, Highlight, or PDF Text is active and the pointer is over reflowable, PDF, or comic page content
- **THEN** the cursor shows the corresponding annotation-panel outline motif with no interior fill, using only the ink, paper, and lime palette, with a wide light outer halo behind a thinner dark inner stroke and no gradients or shadows
- **AND** Pen, Eraser, and Highlight include a compact concentric action dot with a light outer ring, dark middle ring, and lime core
- **AND** PDF Text uses ink and paper only and shows a plain outline `T` with no action dot

#### Scenario: Panel-aligned glyphs stay legible over page content

- **WHEN** the pointer moves over light, sepia, dark, or image page backgrounds at 100%, 150%, or 200% display scaling
- **THEN** the halo, dark stroke, and any action dot keep the glyph distinguishable from the page without relying on the page theme
- **AND** the unfilled glyph does not cover page text, and the Highlight glyph remains compact above the text line

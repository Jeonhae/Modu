# Spec Delta

## ADDED Requirements

### Requirement: Panel-aligned annotation tool cursor glyphs

While an annotation tool is active over book content where available, its cursor SHALL use a 32×32 canvas with an unfilled outline matching the panel tool (pencil, eraser, highlighter, or `T`). Outline paths SHALL use ink (`#141416`) and paper (`#f7f7f2`), use `fill="none"`, and each glyph path SHALL be drawn once in the paper halo pass and once in the ink pass; lime (`#c6f135`) SHALL appear only in Pen/Eraser/Highlight action dots, and PDF Text SHALL use ink and paper only with no dot.

#### Scenario: Each active tool shows its panel-aligned outline cursor

- **WHEN** Pen, Eraser, or Highlight is active over reflowable book or RSS content, Pen, Eraser, Highlight, or PDF Text is active over a PDF page, or Pen or Eraser is active over a comic page
- **THEN** the cursor shows the corresponding annotation-panel outline motif on a 32×32 canvas with `fill="none"` outline paths, each path copied once into the halo pass and once into the ink pass, round caps/joins, all 5px paper halo paths drawn before all 2.25px ink paths, and no gradients or filters
- **AND** Pen, Eraser, and Highlight draw, after the outline, three concentric filled action-dot circles in order — paper r=3.0, ink r=2.2, lime r=1.3 — centred on their hotspot; the action-dot circles are the only filled elements and use `stroke="none"`
- **AND** PDF Text uses ink and paper only and shows a plain outline `T` with no action dot

#### Scenario: Panel-aligned glyphs stay legible over page content

- **WHEN** the pointer moves over light, sepia, dark, or image page backgrounds at 100%, 150%, or 200% display scaling
- **THEN** the halo, dark stroke, and any action dot keep the glyph distinguishable from the page without relying on the page theme
- **AND** the unfilled glyph does not cover page text, and the Highlight glyph remains compact above the text line

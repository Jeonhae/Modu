# Spec Delta

## ADDED Requirements

### Requirement: Panel-aligned annotation tool cursor glyphs

While an annotation tool is active over book content, its cursor SHALL use the same unfilled outline motif as the corresponding annotation-panel tool: pencil for Pen, eraser for Eraser, highlighter for Highlight, and `T` for PDF Text. Each glyph SHALL use only Modu's ink, paper, and lime colours, with a wide light halo behind a thinner dark inner stroke, transparent interior, and no gradients, shadows, or extra decoration.

#### Scenario: Each active tool shows its panel-aligned outline cursor

- **WHEN** Pen, Eraser, Highlight, or PDF Text is active and the pointer is over reflowable, PDF, or comic page content
- **THEN** the cursor shows the corresponding annotation-panel outline motif with no interior fill, using only the ink, paper, and lime colours, with a wide light outer halo behind a thinner dark inner stroke
- **AND** Pen, Eraser, and Highlight include a compact lime action dot ringed in dark and light
- **AND** PDF Text shows a plain outline `T` with no accent dot

#### Scenario: Panel-aligned glyphs stay legible over page content

- **WHEN** the pointer moves over light, sepia, dark, or image page backgrounds at 100%, 150%, or 200% display scaling
- **THEN** the halo, dark stroke, and any action dot keep the glyph distinguishable from the page without relying on the page theme
- **AND** the unfilled glyph does not cover page text, and the Highlight glyph remains compact above the text line

### Requirement: Action points and native fallbacks stay aligned

Pen, Eraser, and Highlight SHALL mark their action point with a compact concentric dot centred on the existing hotspot: a light outer ring, a dark middle ring, and a lime core. PDF Text SHALL have no action dot and SHALL anchor its outline `T` at the hotspot. The rest of the cursor contract SHALL remain unchanged.

#### Scenario: Action markers and native fallbacks stay aligned

- **WHEN** the pointer rests at the active cursor's hotspot
- **THEN** the Pen, Eraser, or Highlight action dot coincides with the point where the tool draws, erases, or selects, and the PDF Text `T` anchor coincides with where the note is placed
- **AND** the hotspots remain `(6, 26)` for Pen, Eraser, and Highlight and `(5, 5)` for PDF Text
- **AND** the native keyword fallbacks remain `crosshair` for Pen and Eraser, `text` for Highlight, and `copy` for PDF Text

### Requirement: Existing cursor behavior remains unchanged

The cursor redesign SHALL NOT change tool mappings, cursor scope, restoration, auto-hide behavior, or preferences.

#### Scenario: Existing cursor behavior is unchanged by the glyph redesign

- **WHEN** tools switch, exit, pages load or are evicted, reflow or PDF state changes, or reflow cursor auto-hide runs
- **THEN** existing tool mappings, content-only cursor scope, original-cursor restoration, reflow auto-hide timing, PDF Text note-control cursors, comic page-only cursor scope, and the absence of a precise-crosshair preference remain unchanged

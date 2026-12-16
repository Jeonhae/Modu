# reflow-ink-anchoring Specification

## Purpose
Defines how freehand ink in reflowable books stays attached to its text, text blocks, media boxes, and content flow across font-size, geometric stage Zoom, line-height, reflow, pagination, and resizing changes through versioned, scale-independent base-coordinate anchors.

## Requirements

### Requirement: Versioned reflow ink anchor coordinates
Reflowable version 2 ink SHALL use explicit anchor kinds: `text` with `dxEm`/`dyEm`, `block` for text/flow blocks with `dxEm`/`dyEm`, `box` for replaced/media blocks with `fx`/`fy`, and `section` with `fx`/`fy`.

#### Scenario: Text anchor stores em offsets
- **WHEN** a reflowable stroke point is anchored to a text character
- **THEN** the stored anchor has `kind: "text"`, the character CFI, and `dxEm`/`dyEm` offsets relative to that character's computed font size

#### Scenario: Text block anchor stores em offsets
- **WHEN** a reflowable stroke point falls back to a text or flow content block
- **THEN** the stored anchor has `kind: "block"`, the block locator, and `dxEm`/`dyEm` offsets relative to the block's computed font size and box origin

#### Scenario: Media box anchor stores normalized box fractions
- **WHEN** a reflowable stroke point falls back to a replaced/media block such as an image, picture, SVG, canvas, or video
- **THEN** the stored anchor has `kind: "box"`, the block locator, and `fx`/`fy` normalized offsets relative to the block box, including values outside 0..1 when the point lies outside the box

#### Scenario: Section anchor uses content-flow box
- **WHEN** a reflowable v2 stroke point falls back to the section because no text or content block is available
- **THEN** the anchor uses `kind: "section"` with finite `fx`/`fy` normalized against the section's content-flow box, not the paginated viewport box, and values outside 0..1 are preserved when the point lies in a margin

#### Scenario: Legacy v1 section anchor behavior is preserved
- **WHEN** a version 1 reflow section anchor is generated or resolved
- **THEN** it continues using the legacy root/body viewport box and clamps `fx`/`fy` to 0..1 so existing v1 section fallback ink does not move after upgrade

### Requirement: Text strokes follow font size and zoom changes
Text-anchored reflow ink SHALL resolve `dxEm`/`dyEm` against the anchored element's current computed font size, with a finite document or engine fallback when computed style is unavailable.

#### Scenario: Font size change scales text ink
- **WHEN** a user draws a text-anchored stroke at font size 18 and then changes the font size to 36
- **THEN** each point's offset from its anchored glyph scales by approximately two and the stroke keeps its shape and relative placement

#### Scenario: Reader zoom change scales text ink
- **WHEN** a user draws a text-anchored stroke and then changes reader zoom
- **THEN** each point's offset from its anchored glyph scales with the effective content scale

#### Scenario: Computed font-size fallback
- **WHEN** the anchored element's computed font size is unavailable or non-positive
- **THEN** resolution falls back to the document root or engine content scale and still produces finite scaled points

### Requirement: Line-height and vertical origin stability
Text vertical anchors SHALL use a browser-verified glyph-relative origin, such as a baseline/em box or a leading-compensated origin, so line-height or leading changes do not shift ink away from its anchored glyphs.

#### Scenario: Line-height change keeps ink attached to glyphs
- **WHEN** a user changes line spacing or line-height after drawing text-anchored ink
- **THEN** the ink remains aligned with the same glyphs rather than moving by the leading difference

#### Scenario: Vertical origin is verified in a real browser
- **WHEN** the vertical-origin strategy is implemented
- **THEN** real-browser measurements of range/glyph geometry across font-size and line-height changes confirm the chosen origin before regression tests lock it in

### Requirement: Text block, media box, and content-flow geometry follow layout
Text block anchors SHALL resolve against the block's computed font size and origin, media/box anchors SHALL resolve against current box dimensions, and section anchors SHALL resolve against the current content-flow box.

#### Scenario: Text block rewrap scales with font
- **WHEN** a stroke falls back to a text block and the paragraph wraps to more lines after a font-size or window-width change
- **THEN** its em offsets scale with the block's font size and origin instead of stretching with the paragraph's total height

#### Scenario: Media or image resize follows current box
- **WHEN** an anchored media block changes width or height because of responsive layout, window resize, flow change, or pagination
- **THEN** box points are recomputed from the current block box using their stored `fx`/`fy` fractions

#### Scenario: Reflow and pagination relocate strokes
- **WHEN** font size, zoom, line-height, window size, flow, or content layout changes cause text to wrap or repaginate
- **THEN** loaded reflow strokes are re-resolved against fresh DOM geometry and redrawn with updated positions and sizes

#### Scenario: Section fallback follows content flow
- **WHEN** a section without text or content blocks changes layout or pagination
- **THEN** its section-anchored strokes move and scale with the current content-flow box instead of staying at the old page position

### Requirement: Reflow stroke width and geometry scaling contract
Reflow stroke width SHALL scale with the reader's global content scale (`effectiveFontSize / 18`, where `effectiveFontSize = fontSize * zoom`). Geometry uses anchored element/box scale; reflow Zoom SHALL behave like an equivalent font-size change, scaling the measure cap with effective font size. When actual column width can scale with the measure cap, inherited text geometry and width scale together; viewport-constrained paged or scroll layouts may rewrap. Fixed-pixel publisher elements keep global width scaling as a documented boundary.

#### Scenario: Width and path scale together for inherited text
- **WHEN** font size or Zoom changes in a layout where actual column width can scale with the measure cap for a visible stroke anchored to normal reader-inherited text
- **THEN** rendered stroke width and path geometry update together using the same effective content scale, without double-scaling

#### Scenario: Fixed-pixel publisher text boundary
- **WHEN** `forcePublisherStyles` leaves an anchored element at a fixed pixel font size while the reader scale changes
- **THEN** path geometry stays anchored to the element's actual size and stroke width follows the documented global reader content scale

#### Scenario: Zoom matches equivalent font-size ink behavior
- **WHEN** the user changes Layout Zoom for a visible reflow stroke in any flow or viewport
- **THEN** resolved stroke geometry and width match an equivalent font-size change, including reflow line wraps in viewport-constrained paged layouts, without a Zoom-only deformation

#### Scenario: Settings-driven Zoom redraws against settled layout
- **WHEN** the user changes Zoom through reader settings
- **THEN** the stroke is resolved after effective typography and measure cap are applied and is redrawn once without stale geometry

### Requirement: Coalesced reflow redraw and bounded measurement
A font-size, zoom, or style change SHALL resolve each visible reflow section once against settled layout geometry and reuse computed font-size/box measurements within a resolution pass.

#### Scenario: Rapid style changes coalesce redraws
- **WHEN** the user drags the font-size or zoom control through several values
- **THEN** visible sections are not resolved twice by redundant immediate and animation-frame render paths for the same change, and the final layout settles on fresh geometry

#### Scenario: Dense stroke measurement stays bounded
- **WHEN** a visible section contains a dense stroke at the 1024-point cap or multiple strokes sharing anchors
- **THEN** computed font-size and box measurements are reused within the resolution pass rather than queried redundantly per point

### Requirement: New reflow strokes use version 2 only
All newly committed reflow ink SHALL be written as version 2. Version 1 reflow ink SHALL remain readable legacy data and test fixtures only, rendered with its original pixel semantics and never silently rewritten.

#### Scenario: New drawing writes v2
- **WHEN** a user draws a new stroke in any reflowable format
- **THEN** the committed ink payload has `version: 2` and uses v2 text, block, box, or section anchors

#### Scenario: Legacy v1 reflow ink remains readable
- **WHEN** a book contains a version 1 reflow ink record
- **THEN** it renders with its legacy pixel-offset behavior and is not rewritten to version 2

### Requirement: Backward-compatible version handling
The reader SHALL render supported v1 page/reflow and v2 reflow ink, preserve unknown or unsupported ink versions verbatim, and never downgrade, overwrite, or resurrect records during sync, merge, or restore.

#### Scenario: V2 ink preserved by older or unknown clients
- **WHEN** a version 2 reflow ink record passes through an older client, sync, SQLite persistence, schema validation, or backup/restore
- **THEN** the raw ink payload is preserved verbatim and the unsupported renderer skips it safely without blocking other annotations

#### Scenario: Mixed versions do not overwrite or resurrect records
- **WHEN** v1, v2, and unknown-version reflow ink records coexist during sync, merge, or restore
- **THEN** each record is retained with its original payload and deletion/restoration rules remain unchanged

### Requirement: Version 2 reflow ink feature parity
Version 2 reflow ink SHALL work with erasing, Ink-tab navigation and deletion, Undo/Redo, page navigation, and section-return rendering using the resolved scaled geometry.

#### Scenario: Eraser hits scaled v2 strokes
- **WHEN** the user erases a v2 stroke after a font-size, zoom, line-height, or reflow change
- **THEN** hit-testing uses the currently resolved scaled points and whole-stroke deletion behaves as with v1 ink

#### Scenario: Ink tab and history work with v2
- **WHEN** the user jumps to, deletes, or undoes/redoes a v2 ink entry after layout changes
- **THEN** navigation reaches the current anchored location and deletion/restoration updates the open page through the existing history path

#### Scenario: Box-only v2 stroke navigates via its block locator
- **WHEN** a v2 reflow stroke's first anchor is `kind: "box"` with a media block locator
- **THEN** its navigation target uses that locator as a CFI target instead of degrading to a section-only fallback

#### Scenario: Returning to a section redraws v2 ink
- **WHEN** the user leaves and returns to a section containing v2 ink after changing layout or font settings
- **THEN** the ink is resolved and redrawn at its current scaled positions

### Requirement: Page ink compatibility remains unchanged
Fixed-layout PDF and comic page ink SHALL keep their existing version 1 normalized page/image coordinate format and zoom/rotation behavior; only reflowable ink changes in this capability.

#### Scenario: PDF and comic ink remain unaffected
- **WHEN** a user opens a PDF or CBZ/CBR comic with page ink and zooms, rotates, resizes, or switches comic flow
- **THEN** the existing normalized page-coordinate rendering and width scaling behavior remains in effect

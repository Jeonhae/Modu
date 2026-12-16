# Spec Delta

## MODIFIED Requirements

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

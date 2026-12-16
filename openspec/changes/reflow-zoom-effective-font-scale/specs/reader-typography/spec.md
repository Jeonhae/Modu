# Spec Delta

## Purpose

Defines how reflowable reader typography combines font size and Layout Zoom into one effective
text scale that drives rendered text, the reflow measure cap, and navigation without changing
fixed-layout or persisted-format contracts.

## ADDED Requirements

### Requirement: Unified reflow effective typography scale
In reflowable books, reader `fontSize` and Layout `zoomPercent` SHALL combine into one effective typography scale: `effectiveFontSize = fontSize * zoomMultiplier`, where `zoomMultiplier = zoomPercent / 100`. Section text and the reflow `measureCap` (`max-inline-size = max(480, effectiveFontSize * 40)` pixels) SHALL derive from `effectiveFontSize`. Fixed-layout formats SHALL keep their independent zoom and CSS font-size behavior.

#### Scenario: Equivalent font size and Zoom match
- **WHEN** one reader configuration uses font size 27 at 100% Zoom and another uses font size 18 at 150% Zoom with the same layout, viewport, and flow
- **THEN** both produce the same effective font size, measure cap, reflow line breaks, v2 ink geometry, and ink width scale

#### Scenario: Zoom scales measure cap with text
- **WHEN** a reflow reader at font size 18 changes Layout Zoom from 100% to 150%
- **THEN** the effective font size changes from 18 to 27 and the reflow measure cap changes from 720px to 1080px

#### Scenario: Small effective sizes keep the minimum measure cap
- **WHEN** the computed `effectiveFontSize * 40` is below 480
- **THEN** the reflow measure cap remains clamped to 480px

#### Scenario: Viewport-constrained layout matches equivalent font size
- **WHEN** a paged or scroll viewport constrains the actual column width and the user changes Zoom
- **THEN** the resulting effective typography, line wrapping, and ink resolution match an equivalent font-size change, even if reflow changes line breaks

#### Scenario: Fixed-layout zoom and CSS remain independent
- **WHEN** a fixed-layout format (PDF or CBZ/CBR comic) changes zoom
- **THEN** its existing CSS font-size and page/zoom attribute behavior is unchanged and does not use the reflow effective typography scale

### Requirement: Single source and application order for typography
Generated reflow reader CSS and inline section-document typography SHALL use the same `effectiveFontSize` without multiplying Zoom twice. Renderer layout attributes that trigger reflow columnization SHALL be applied after loaded section documents receive the updated `effectiveFontSize`. Fixed-layout generated CSS SHALL NOT apply the reflow `zoomMultiplier`.

#### Scenario: Generated CSS and inline font size agree
- **WHEN** a reflow reader applies any valid font-size and Zoom combination
- **THEN** the generated document CSS and the inline section root font-size resolve to the same effective CSS pixel size without double multiplication

#### Scenario: Zoom updates typography before paginator layout
- **WHEN** a settings-driven Zoom change updates loaded section documents and renderer layout attributes
- **THEN** paginator reflow/columnization runs with the new effective font size and measure cap rather than the previous font size

#### Scenario: Newly loaded sections inherit effective typography before first layout
- **WHEN** a reflow section loads while the reader has a non-default font size or Zoom
- **THEN** its first layout uses the current effective font size and measure cap

#### Scenario: Fixed-layout generated CSS excludes reflow multiplier
- **WHEN** generated styles are built for a fixed-layout format at any Zoom
- **THEN** the fixed-layout HTML font-size behavior remains unchanged and is not multiplied by the reflow effective font size

### Requirement: Settled coalesced refresh for typography changes
Font-size or Zoom changes while a reader engine is live SHALL be applied once by the authoritative runtime settings path using the final effective typography and measure cap; visible reflow ink SHALL resolve once against settled layout geometry. Rapid slider changes SHALL coalesce to the final layout without stale-font redraws or duplicate resolution.

#### Scenario: Settings-driven Zoom refresh settles once
- **WHEN** the user changes Layout Zoom through reader settings
- **THEN** the update applies final effective typography and measure cap before ink resolution, and visible reflow strokes are resolved once against that settled layout

#### Scenario: Rapid font-size or Zoom dragging coalesces
- **WHEN** the user drags the font-size or Zoom control through several values
- **THEN** ink resolution and overlayer redraw occur against the final settled layout rather than once per intermediate value

#### Scenario: Scroll navigation distance follows effective typography
- **WHEN** the user changes font size or Zoom in scroll mode
- **THEN** the scroll page-step distance scales with the resulting effective font size

#### Scenario: Flow switch clamp uses effective typography
- **WHEN** a reader at scroll Zoom 50% switches to paged mode and the existing minimum Zoom clamp applies 100%
- **THEN** effective typography, measure cap, scroll distance, and ink resolution use the clamped Zoom exactly once

### Requirement: Reflow typography compatibility boundaries
Unifying reflow font size and Zoom SHALL NOT change persisted reader settings fields, existing Zoom clamping boundaries, v2 ink payload or anchor schemas, v1 legacy ink rendering, sync/backup formats, or fixed-layout/page ink coordinate contracts. Existing persisted settings SHALL be interpreted with the unified formula without migration.

#### Scenario: Existing settings load without migration
- **WHEN** a reader with persisted `fontSize` and `zoom` values opens a book after this change
- **THEN** the values are used directly in the effective typography formula without a schema or settings migration

#### Scenario: Legacy and fixed-layout ink contracts remain intact
- **WHEN** v1 reflow ink or fixed-layout/page ink is rendered after this change
- **THEN** its legacy coordinate semantics and fixed-layout zoom behavior remain unchanged

#### Scenario: Publisher fixed-pixel boundary remains explicit
- **WHEN** `forcePublisherStyles` keeps an anchored element at a fixed pixel font size while font size or Zoom changes
- **THEN** its path geometry stays tied to actual element size while stroke width continues to follow the global effective typography scale

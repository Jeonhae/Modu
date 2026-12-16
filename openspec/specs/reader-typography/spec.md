# reader-typography Specification

## Purpose
Defines how reflowable reader font size drives reflow typography independently from geometric Layout Zoom, which magnifies the reading stage without changing line breaks or pagination.

## Requirements

### Requirement: Reflow typography derives from font size only
In reflowable books, reader `fontSize` SHALL determine section text, generated CSS, inline section
root font-size, and the reflow `measureCap` (`max-inline-size = max(480, fontSize * 40)` pixels)
without applying Layout Zoom. Layout Zoom SHALL NOT contribute to reflow typography, line wrapping,
or pagination. Supported fixed-layout PDF/CBZ/CBR formats SHALL keep their existing zoom and CSS
font-size behavior.

#### Scenario: Zoom leaves typography and reflow unchanged
- **WHEN** a reflow reader at font size 18 changes Layout Zoom from 100% to 150%
- **THEN** the reflow font size stays 18px, the measure cap stays 720px, and base line wrapping and pagination are unchanged while the stage scales geometrically to 1.5x

#### Scenario: Font size updates typography and measure cap together
- **WHEN** a reflow reader changes font size from 18 to 27 at any Layout Zoom
- **THEN** section text and generated CSS change from 18px to 27px and the reflow measure cap changes from 720px to 1080px exactly once

#### Scenario: Small font sizes keep the minimum measure cap
- **WHEN** the computed `fontSize * 40` is below 480
- **THEN** the reflow measure cap remains clamped to 480px regardless of Layout Zoom

#### Scenario: Viewport-constrained layout is unaffected by Zoom
- **WHEN** a paged or scroll viewport constrains the actual column width and the user changes Layout Zoom
- **THEN** base line wrapping, column width, and pagination stay unchanged and only rendered stage scale changes

#### Scenario: Fixed-layout PDF/CBZ/CBR zoom and CSS remain independent
- **WHEN** a PDF or CBZ/CBR comic changes zoom
- **THEN** its existing CSS font-size, page layout, and page/zoom attribute behavior is unchanged and does not use reflow typography

### Requirement: Font-size-only typography source and application order
Generated reflow reader CSS and inline section-document typography SHALL use the same base
`fontSize` without applying Layout Zoom. Renderer layout attributes that trigger columnization
SHALL be applied after loaded section documents receive updated base typography. Layout Zoom SHALL
update only the geometric stage and SHALL NOT regenerate typography CSS or columnize.

#### Scenario: Generated CSS and inline font size agree at any Zoom
- **WHEN** a reflow reader applies any valid font-size and Layout Zoom combination
- **THEN** the generated document CSS and inline section root font-size both resolve to base font-size CSS pixels without multiplying Zoom while stage scale is applied separately

#### Scenario: Font-size change updates typography before paginator layout
- **WHEN** a settings-driven font-size change updates loaded section documents and renderer layout attributes
- **THEN** paginator reflow/columnization runs with the new base font size and measure cap rather than the previous font size

#### Scenario: Layout Zoom leaves documents and columnization untouched
- **WHEN** a settings-driven Layout Zoom change occurs on a live reflow reader
- **THEN** loaded section root font-size, generated CSS, measure cap, and paginator columns remain unchanged and only the stage transform and viewport extent update

#### Scenario: Newly loaded sections inherit base typography before first layout
- **WHEN** a reflow section loads while the reader has a non-default font size or Layout Zoom
- **THEN** its first layout uses the current base font size and measure cap, and the existing stage transform applies visually to the section

#### Scenario: Fixed-layout generated CSS excludes reflow typography
- **WHEN** generated styles are built for a supported fixed-layout PDF/CBZ/CBR format at any zoom
- **THEN** its fixed-layout HTML font-size and zoom behavior remains unchanged and is not multiplied by reflow font size or stage scale

### Requirement: Settled coalesced font-size refresh
Font-size changes while a reader engine is live SHALL be applied once by the authoritative runtime
settings path using the final base typography and measure cap; visible reflow ink SHALL resolve
once against settled layout geometry. Rapid font-size changes SHALL coalesce to the final layout
without stale-font redraws. Rapid Layout Zoom changes SHALL update only stage scale and scroll
extent without reflow or duplicate anchor resolution.

#### Scenario: Settings-driven font-size refresh settles once at any Zoom
- **WHEN** the user changes reflow font size through reader settings at any Zoom
- **THEN** the update applies final base typography and measure cap before ink resolution, visible strokes resolve once against settled layout, and the stage scale stays unchanged

#### Scenario: Rapid font-size dragging coalesces
- **WHEN** the user drags the font-size control through several values while Zoom is not 100%
- **THEN** pagination and ink resolution occur against the final settled layout rather than once per intermediate value

#### Scenario: Rapid Layout Zoom dragging scales without reflow redraws
- **WHEN** the user drags the Layout Zoom control through several values
- **THEN** stage scale and scroll extents follow the final value without regenerating typography CSS, columnizing, resolving anchors, or redrawing ink

#### Scenario: Scroll navigation distance follows base typography and stage scale
- **WHEN** the user changes font size or Layout Zoom in scroll mode
- **THEN** base page-step distance scales with base font size and visual movement scales with geometric stage Zoom exactly once

#### Scenario: Flow switch clamp updates stage scale once
- **WHEN** a reader at scroll Zoom 50% switches to paged mode and the existing minimum Zoom clamp applies 100%
- **THEN** base typography, measure cap, and ink geometry stay unchanged and the stage scale becomes 1.0x exactly once

### Requirement: Typography compatibility and migration boundaries
Separating reflow font size from geometric Layout Zoom SHALL NOT change persisted reader settings
fields or existing Zoom clamping boundaries, v2 ink payload or anchor schemas, v1 legacy ink
rendering, sync/backup formats, or supported fixed-layout page-ink coordinate contracts. Existing
persisted settings SHALL load without migration; `zoom` now scales the stage geometrically instead
of multiplying typography.

#### Scenario: Existing settings load without migration
- **WHEN** a reader with persisted `fontSize` and `zoom` values opens a book after this change
- **THEN** the values load directly without a schema or settings migration, with `fontSize` driving reflow typography and `zoom` driving the geometric stage scale

#### Scenario: Legacy and fixed-layout ink contracts remain intact
- **WHEN** v1 reflow ink or fixed-layout PDF/CBZ/CBR page ink is rendered after this change
- **THEN** v1 reflow pixel-offset semantics and PDF/CBZ/CBR zoom and page-ink coordinate behavior remain unchanged

#### Scenario: Sync and backup preserve settings and ink
- **WHEN** reader settings and v1/v2 ink records pass through sync validation or backup/restore
- **THEN** their payloads and schemas remain unchanged and no data is rewritten for Zoom semantics

#### Scenario: Publisher fixed-pixel boundary remains explicit
- **WHEN** `forcePublisherStyles` keeps an anchored element at a fixed pixel font size while font size or Zoom changes
- **THEN** its base path geometry stays tied to actual element size, base stroke width follows the font-size scale, and geometric Zoom scales path and width together once

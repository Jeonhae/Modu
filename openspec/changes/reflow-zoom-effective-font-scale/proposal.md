# Proposal

## Why

Reflow reader Layout Zoom currently scales only the iframe root font-size, while the reflow measure
cap (`max-inline-size`) is computed from the base font size alone. Increasing Zoom therefore changes
the line measure, rewraps and repaginates text, and mixes incompatible coordinate scales in v2
reflow ink (glyph-relative em offsets, block/content-flow fractions, and a zoom-scaled stroke
width). Changing the font size appears correct because it scales both text and the measure cap;
changing Zoom visibly deforms strokes. Reflow Zoom and font size should share one effective
typography scale.

## What Changes

- Define one reflow effective typography scale for the reader:
  `effectiveFontSize = fontSize * zoomMultiplier` (where `zoomMultiplier` is `zoomPercent / 100`),
  with finite positive input sanitization, fixed defaults, 4-decimal precision, and a shared
  measure cap `measureCap = max(480, effectiveFontSize * 40)`.
- Use `effectiveFontSize` consistently for reflow iframe root font-size, the reader measure cap,
  generated reader CSS, ink width scale (`effectiveFontSize / 18`), and scroll navigation distance.
- Remove the duplicate font-size multiplication where generated CSS applies `--reader-zoom` while
  the engine also sets an inline root font-size; both consume the same computed effective value.
- Apply document typography/styles before renderer layout attributes that trigger synchronous
  paginator rendering. Make `handleExternalStyleChange` the authoritative runtime settings
  application path (including layout) and narrow the React viewport effect to initial-open/plumbing
  responsibilities so settings-driven Zoom and font-size changes finish with one coalesced ink
  refresh against settled layout.
- Equalize Zoom with equivalent font-size behavior: in viewport-constrained paged or scroll
  layouts, Zoom may still reflow text just as an equivalent font-size change does. Strict
  fixed-line-break geometric zoom in paged mode is out of scope and would be a separate change.
- Preserve existing settings fields, v2 ink payloads, sync/backup formats, and v1 legacy ink
  semantics; no migration or new ink version is introduced. Keep the existing Type → Size and
  Layout → Zoom control names, ranges, and persisted fields unchanged; documentation-only wording
  explains their shared effective typography scale.
- Isolate fixed-layout formats (PDF and CBZ/CBR comics; pre-paginated EPUB remains on the
  documented reflow path) in both renderer attributes and generated CSS so their CSS font-size and
  `zoom` attribute behavior remain unchanged.
- Add unit, engine, ink regression, documentation, and where supported real-browser E2E coverage.

## Capabilities

### New Capabilities
- `reader-typography`: unified reflow typography scaling for font size and Layout Zoom, including
  effective font size, measure cap, settings application order, and fixed-layout separation.

### Modified Capabilities
- `reflow-ink-anchoring`: Zoom changes must match equivalent font-size behavior through the same
  effective typography/layout scale; width and geometry use the same content scale without a
  Zoom-only deformation, with settings-driven settled redraw expectations.

## Impact

- Reader code: `src/features/reader/lib/reader-typography.ts` (new pure helper),
  `src/features/reader/engines/foliate-styles.ts`,
  `src/features/reader/engines/foliate-engine.ts`,
  `src/features/reader/engines/foliate-ink-core.ts`, and any renderer/interaction fallback that
  consumes the global ink scale; `ReaderViewport` settings-effect plumbing.
- Reader behavior: reflow Layout Zoom now behaves like an equivalent font-size change and updates
  text and measure cap together; persisted `fontSize`/`zoom` values keep their meaning and need no
  data migration. In viewport-constrained paged layouts, reflow line breaks can still change just
  as they do with font-size changes. Fixed-layout/PDF/comic zoom behavior is unchanged.
- Tests and docs: new typography tests, settings-driven Zoom regression tests, v2 ink equivalence
  regressions, fixed-layout CSS regressions, E2E scenario updates, `docs/reader.md`, user
  reading/ink docs, `docs/annotations.md`, `docs/modules.md`, and `CHANGELOG.md`.

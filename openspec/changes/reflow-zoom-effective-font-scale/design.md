# Design

## Context

See `proposal.md` — Why. In the current reflow path:

- `applyRendererLayoutAttributes` computes `max-inline-size` from `currentSettings.fontSize`
  only (`max(480, fontSize * 40)`), so Layout Zoom does not affect the measure cap.
- `applyZoomToDocument` sets the section root `font-size` to `baseFontSize * zoom_level`, while
  generated CSS also multiplies `currentSettings.fontSize` by `--reader-zoom`. Both values are
  intended to match, but the duplication risk is unnecessary.
- `handleExternalStyleChange` applies renderer layout attributes before `applyZoomSync`, and
  `paginator` renders synchronously from `max-inline-size` changes. Settings-driven Zoom therefore
  can trigger layout work with the previous font size. The React `ReaderViewport` effect also
  calls `setZoom`/`applyTheme`/`setLayout`; Zoom's `setZoom` is usually a no-op because
  `handleExternalStyleChange` already updated the engine zoom, while font-size changes get an
  extra `applyTheme` invalidation. `handleExternalStyleChange` currently does not sync
  `this.layout`.
- Reflow ink width uses `inkRenderScale(zoom, fontSize) = zoom * fontSize / 18`, while v2
  geometry uses computed font sizes, block rects, media box fractions, and content-flow box
  fractions. A font-only Zoom changes the measure cap and line wrapping without changing those
  boxes by the same scale.

## Canonical terms

- `fontSize`: persisted base reader font size in CSS pixels (`readerSettings.fontSize`, default 18).
- `zoomPercent`: persisted Layout Zoom percentage (`readerSettings.zoom`, 100 = 100%, 150 = 150%).
- `zoomMultiplier`: internal multiplier (`zoomPercent / 100`, 1 = 100%), matching engine
  `zoom_level`.
- `effectiveFontSize`: `fontSize * zoomMultiplier` in CSS pixels.
- `measureCap`: the reflow `max-inline-size` attribute value,
  `max(480, effectiveFontSize * 40)` pixels.
- `columnWidth`: the actual reflow column width computed by the paginator from viewport size,
  column divisor, and gap. `measureCap` is a cap/column-divisor input, not always `columnWidth`.

## Goals / Non-Goals

**Goals:**

- Make reflow `fontSize` and Layout Zoom one effective typography scale used consistently by
  section text, the measure cap, generated CSS, ink width, and scroll distance.
- Ensure settings-driven typography changes apply before columnization and end in one coalesced
  ink refresh against settled layout.
- Make `handleExternalStyleChange` the single authoritative runtime settings application path and
  narrow the React `ReaderViewport` effect to initial-open/plumbing responsibilities.
- Keep reflow-only changes isolated from fixed-layout CSS and fixed-layout/comic zoom behavior.
- Keep the change backwards-compatible for settings, ink payloads, sync/backup, and legacy ink.

**Non-Goals:**

- No whole-page transform/CSS-zoom implementation that guarantees fixed line breaks across Zoom
  in paged mode.
- No changes to fixed-layout PDF or CBZ/CBR comic zoom/page-ink coordinate behavior; pre-paginated
  EPUB remains on the documented reflow path and is not newly supported as fixed layout.
- No v1 ink migration or rewrite; no v2 schema or settings field changes.
- No removal, renaming, range change, or redesign of the Type → Size and Layout → Zoom UI
  controls in this change; only documentation wording clarifies their shared effective typography
  scale.

## Decisions

### 1. One pure reflow typography calculation

Add a pure helper module `src/features/reader/lib/reader-typography.ts` as the only place that
combines base font size and Zoom:

- `effectiveFontSize = sanitizeFontSize(fontSize) * sanitizeZoomMultiplier(zoomMultiplier)`.
- Sanitize finite positive values only; non-positive/non-finite/missing inputs fall back to
  `18` and `1`. Do not introduce new upper-bound clamping in the helper; existing UI
  (`clampReaderZoomByFlow`), engine (`clampZoomLevel`), and settings normalization remain the
  clamping owners.
- Round to 4 decimal places for stable CSS strings, DOM comparison, and cache keys.
- `measureCap = max(480, effectiveFontSize * 40)` preserves the existing 40em measure and 480px
  floor, now based on effective typography. It remains a cap/divisor input, not a claim about
  actual `columnWidth`.

Alternative: keep direct multiplication at each site. Rejected because the current bug came from
one site (`max-inline-size`) using only base font size while another used zoom. A single helper
makes the invariant explicit and testable.

### 2. Apply effective typography uniformly in reflow only

- `applyRendererLayoutAttributes`: for reflow formats, compute `max-inline-size` from
  `measureCap`; fixed-layout formats retain their existing `max-inline-size` and `zoom` attribute
  behavior.
- `applyZoomToDocument`: set the section root `font-size` to the helper's effective value. Keep
  `--reader-zoom` only as a compatibility/diagnostic custom property if needed; it must not be
  multiplied a second time by generated CSS.
- `buildFoliateStyles`: receive the effective typography value and an explicit fixed-layout flag
  (or equivalent format/flow context) so reflow CSS writes the effective `html` font-size once,
  while fixed-layout/comic CSS keeps its existing base font-size behavior without applying
  `zoomMultiplier`. `computeFoliateCssKey` already includes `zoomLevel`, so CSS cache invalidation
  stays correct.
- `applyZoomSync`'s idempotency comparison uses the same formatted effective font-size string, not
  a separately recomputed expression.
- `getInkRenderScale` and `inkRenderScale` use the same effective scale (`effectiveFontSize / 18`).
  Keep the exported `inkRenderScale(zoom, fontSize)` API behavior compatible while routing its math
  through the shared helper. Renderer/interaction fallback font size remains
  `renderScale * DEFAULT_INK_FONT_SIZE` (effective CSS pixels), so v2 creation and resolution agree.
- `getScrollDistance` uses `effectiveFontSize * lineHeight * 3`, so scroll page-step distance
  follows the same typography scale. This is an intentional consistency change, covered by tests.

Alternative: express Zoom as CSS `transform: scale(...)`. Rejected for this change because it is
a different UX (fixed layout/panning) and a much larger paginator/hit-testing change. The chosen
model makes Zoom equivalent to an equivalent font-size change in the current reflow paradigm.

### 3. Paged-mode limitation and ink acceptance

`paginator.js` computes:

```js
const divisor = Math.min(maxColumnCount, Math.ceil(size / maxInlineSize));
const columnWidth = (size / divisor) - gap;
```

`measureCap` affects the divisor/column-count thresholds and the container max width, but in a
viewport-constrained paged layout where `divisor` and container size are unchanged, actual
`columnWidth` may not scale with Zoom. Text can still rewrap and glyph-relative ink follows the
rewrapped glyphs, exactly as it does for an equivalent font-size change at the same viewport.
This change therefore promises:

- Zoom produces the same effective typography, measure-cap, layout, ink geometry, and width as an
  equivalent font-size change for the same layout/viewport/flow.
- When actual `columnWidth` can scale with `measureCap` (for example scroll where `measureCap`
  fits the viewport, or unconstrained paged layouts), inherited-text geometry and width scale
  together and strokes retain their shape.
- In viewport-constrained paged or scroll layouts (including scroll when `measureCap` exceeds the
  viewport width), reflow may change line wrapping and glyph-relative stroke shape, matching
  font-size behavior. A strict fixed-line-break geometric page zoom/panning mode is a separate
  non-goal.

### 4. Apply typography before columnization and make one settings path authoritative

- Make `handleExternalStyleChange` the authoritative runtime application path for settings while
  a reader engine is live: synchronize theme, flow, layout, zoom, and effective typography, apply
  section-document typography/styles before renderer layout attributes that synchronously render
  paginator columns, then schedule one coalesced ink refresh.
- Narrow the React `ReaderViewport` settings effect so it handles initial-open state/plumbing and
  does not duplicate `setZoom`/`applyTheme` runtime application already performed by
  `handleExternalStyleChange`; ensure `setLayout`/`setFlow`/`setMargins` initialization paths still
  work and that initial open with non-default `fontSize`/`zoom` is covered by tests.
- Use the existing `shouldInvalidateForPagination` compensation when async font/layout settling
  changes pagination after the first pass.
- Ensure the final ink refresh runs after effective typography + measure are applied, and that a
  stale scheduled frame cannot draw against an older generation.

Alternative: simply add a second delayed redraw for Zoom, mirroring `applyTheme`. Rejected as a
workaround: it would mask ordering bugs and still leave `measureCap` inconsistent; centralizing the
settings application removes the Zoom/font-size asymmetry.

### 5. Preserve compatibility boundaries

- Persisted settings schema and semantics remain `fontSize` (base) and `zoom` (percent); existing
  values are interpreted by the unified formula with no migration. The two UI controls remain for
  now (different ranges/flows), even though both contribute to effective font size.
- v2 ink anchors and payload schema are unchanged. Existing v2 strokes re-resolve against the
  corrected effective typography; old clients still preserve-but-skip them.
- v1 reflow ink keeps its frozen pixel-offset and section clamp behavior; it is not migrated or
  rewritten.
- Fixed-layout PDF/comic zoom/page-ink coordinates and generated CSS stay untouched; explicit
  fixed-layout branching is required in both `buildFoliateStyles` and
  `applyRendererLayoutAttributes`.

### 6. Verification strategy

- Vitest provides deterministic formula, settings-order, fixed-layout CSS isolation, and v2 ink
  equivalence coverage for both scroll and viewport-constrained paged/scroll layouts.
- Real-browser E2E adds one scroll-mode equivalence check comparing Zoom 150% at font size 18
  against font size 27 at Zoom 100% (resolved font size, reading measure/column width, rendered
  ink bounds, and stored v2 geometry). Paged constrained-viewport equivalence remains in Vitest so
  the untested-on-Windows E2E harness does not accumulate brittle comparisons.
- Existing E2E platform and `foliate:check` host limitations are recorded in verification notes;
  native Linux execution remains required before release/tagging.

## Risks / Trade-offs

- **[Paged viewport-constrained shape changes] → Mitigation**: document and test that Zoom matches
  equivalent font-size reflow behavior; do not claim fixed line breaks; add tests for both scroll
  and constrained paged viewports. Keep strict geometric zoom out of scope.
- **[Pagination/column-count changes at Zoom thresholds] → Mitigation**: `measureCap` participates
  in column divisor selection, so high Zoom may change column count or page breaks. Cover paged and
  scroll flows in unit/E2E tests, document the behavior, and validate on supported real WebView.
- **[Fixed-layout double zoom] → Mitigation**: pass explicit fixed-layout context to
  `buildFoliateStyles` and keep fixed-layout CSS/attribute behavior unchanged; add regression tests
  for fixed-layout HTML font-size + `zoom` attribute.
- **[Floating-point string drift] → Mitigation**: round effective font size consistently and use
  the same formatter in CSS, inline style, `applyZoomSync` comparison, and cache keys; test 110%
  and other decimal Zoom steps.
- **[Settings application duplication] → Mitigation**: centralize in `handleExternalStyleChange`
  including layout sync; narrow the `ReaderViewport` effect; add tests for settings-driven Zoom,
  font-size, layout, flow clamp (scroll 50% → paged 100%), and initial open with non-default
  values.
- **[Leftover `--reader-zoom` consumers] → Mitigation**: audit all references; keep the property
  only as a non-multiplying marker if retained. Remove double application from generated CSS.
- **[Fixed-pixel publisher boundary] → Mitigation**: preserve the documented `forcePublisherStyles`
  test: path geometry follows fixed element size while width follows global effective scale.
- **[E2E cannot run on Windows host] → Mitigation**: run unit/engine suites and static E2E checks
  locally; run `pnpm e2e reflow-ink-scaling` on the supported Linux WebView harness before release,
  and document the environment limitation in verification notes.

## Migration Plan

No data or settings migration is required. Deploy code, tests, and documentation together; old
settings values continue to load. Rollback is safe because no persisted format, annotation schema,
or sync protocol changes. Existing v1/v2 records remain valid under both old and new builds; only
runtime reflow zoom layout and v2 ink rendering behavior changes.

## Open Questions

None for this change. Keeping two separate UI controls is accepted for now; consolidating or
renaming Layout Zoom in the settings UI can be a later product decision without changing the
effective typography contract.

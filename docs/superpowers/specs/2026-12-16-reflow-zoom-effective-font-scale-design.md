# Reflow Zoom Effective Font Scale Design

Date: 2026-12-16

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/reflow-zoom-effective-font-scale/`

## Context

Reflowable reader Layout Zoom currently scales only the iframe root `font-size`. The reflow
measure cap (`max-inline-size`) is computed from the base `currentSettings.fontSize` alone
(`max(480, fontSize * 40)`), so changing Zoom changes line wrapping and pagination without
changing the measure cap by the same scale.

V2 reflow ink uses glyph-relative em offsets, block/content-flow fractions, and a zoom-scaled
stroke width. Changing font size works because it scales both text and the measure cap; changing
Zoom mixes incompatible coordinate scales and visibly deforms strokes.

In addition:

- `applyZoomToDocument` sets section root `font-size` to `baseFontSize * zoom_level`, while
  generated CSS also multiplies `currentSettings.fontSize` by `--reader-zoom`.
- `handleExternalStyleChange` applies renderer layout attributes before `applyZoomSync`, and
  `paginator` renders synchronously from `max-inline-size` changes.
- The React `ReaderViewport` settings effect also calls `setZoom`/`applyTheme`/`setLayout`.
  Zoom's `setZoom` is normally a no-op because `handleExternalStyleChange` already updated the
  engine zoom, while font-size changes get an extra `applyTheme` invalidation.
  `handleExternalStyleChange` does not currently synchronize `this.layout`.

## Scope

Confirmed scope followed from the committed OpenSpec change:

- Unify reflow Layout Zoom with font size into one effective typography scale.
- Make Zoom behave like an equivalent font-size change for the same layout/viewport/flow.
- Keep the existing Type → Size and Layout → Zoom control names, ranges, and persisted fields.
- Do not add whole-page transform/CSS zoom that preserves fixed line breaks.
- Do not change fixed-layout PDF/CBZ/CBR CSS/zoom/page-ink behavior. Pre-paginated EPUB remains on
  the documented reflow path.
- Do not change settings schema, v2 ink payload/anchor schema, v1 legacy ink behavior, or
  sync/backup formats. No migration is required.

## Canonical Terms

- `fontSize`: base reader font size in CSS pixels (`readerSettings.fontSize`, default `18`).
- `zoomPercent`: persisted Layout Zoom percentage (`readerSettings.zoom`, 100 = 100%).
- `zoomMultiplier`: internal multiplier `zoomPercent / 100` (1 = 100%), matching engine
  `zoom_level`.
- `effectiveFontSize`: `fontSize * zoomMultiplier` in CSS pixels.
- `measureCap`: the reflow `max-inline-size` attribute value,
  `max(480, effectiveFontSize * 40)` pixels.
- `columnWidth`: the actual reflow column width calculated by the paginator from viewport size,
  column divisor, and gap. `measureCap` is a cap/divisor input, not always `columnWidth`.

## Architecture and Module Boundaries

### Pure typography helper

Add `src/features/reader/lib/reader-typography.ts` as the only place that combines base font size
and Zoom:

- `resolveEffectiveReaderFontSize(fontSize, zoomMultiplier)`:
  - finite positive input sanitization only; missing/non-positive/non-finite values fall back to
    `18` and `1`;
  - no new upper-bound clamp (existing UI `clampReaderZoomByFlow`, engine `clampZoomLevel`, and
    settings normalization remain the clamping owners);
  - round to 4 decimal places for stable CSS strings, DOM comparisons, and cache keys.
- `resolveReaderMeasureCap(effectiveFontSize)`: `max(480, effectiveFontSize * 40)`.

Data flow:

```text
ReaderSettings(fontSize, zoomPercent)
  -> zoomMultiplier = zoomPercent / 100
  -> effectiveFontSize = fontSize * zoomMultiplier
       +-> reflow section root font-size (applyZoomToDocument / applyZoomSync)
       +-> reflow generated CSS html font-size (buildFoliateStyles)
       +-> measureCap -> renderer max-inline-size (applyRendererLayoutAttributes)
       +-> ink width scale = effectiveFontSize / 18 (inkRenderScale)
       +-> scroll page-step distance = effectiveFontSize * lineHeight * 3
```

### Wiring boundaries

- `applyRendererLayoutAttributes`: reflow `max-inline-size` uses `measureCap`; fixed-layout
  formats retain existing `max-inline-size` and `zoom` attribute behavior.
- `applyZoomToDocument`: sets section root `font-size` to `effectiveFontSize`. `--reader-zoom`
  may remain as a compatibility/diagnostic custom property but must not be multiplied again by
  generated CSS.
- `buildFoliateStyles`: receives effective typography and explicit fixed-layout context so reflow
  CSS writes `effectiveFontSize` once, while fixed-layout/comic CSS keeps its existing base
  font-size behavior without applying `zoomMultiplier`. `computeFoliateCssKey` already includes
  `zoomLevel`.
- `applyZoomSync`: idempotency comparison uses the same formatted effective font-size string.
- `inkRenderScale` / `getInkRenderScale`: use the effective scale (`effectiveFontSize / 18`) while
  keeping the exported `inkRenderScale(zoom, fontSize)` API compatible. Renderer/interaction
  fallback font size remains `renderScale * DEFAULT_INK_FONT_SIZE` in effective CSS pixels.
- `getScrollDistance`: uses `effectiveFontSize * lineHeight * 3`.

### Paged-mode limitation and ink acceptance

`paginator.js` computes:

```js
const divisor = Math.min(maxColumnCount, Math.ceil(size / maxInlineSize));
const columnWidth = (size / divisor) - gap;
```

`measureCap` affects divisor/column-count thresholds and container max width, but in a
viewport-constrained paged layout where `divisor` and container size stay unchanged, actual
`columnWidth` may not scale with Zoom. Text can still rewrap and glyph-relative ink follows the
rewrapped glyphs, exactly as it does for an equivalent font-size change at the same viewport.

The change therefore promises:

- Zoom matches an equivalent font-size change for effective typography, measure cap, layout, ink
  geometry, and width in the same layout/viewport/flow.
- When actual `columnWidth` can scale with `measureCap` (for example scroll where `measureCap`
  fits the viewport, or unconstrained layouts), inherited-text geometry and width scale together
  and strokes retain their shape.
- In viewport-constrained paged or scroll layouts (including scroll when `measureCap` exceeds
  viewport width), reflow may change line wrapping and glyph-relative stroke shape, matching
  font-size behavior. Strict fixed-line-break geometric zoom is a separate non-goal.

## Settings Application and Refresh Ordering

### Single authoritative settings path

`handleExternalStyleChange()` is the authoritative runtime settings application path while a
reader engine is live:

```text
applyReaderStyles(settings)
  -> notifyEnginesOfStyleChange()
  -> handleExternalStyleChange()
       1. sync theme / flow / layout / zoom_level and derived typography
       2. update loaded section documents' root font-size to effectiveFontSize
       3. apply renderer layout attributes (max-inline-size = measureCap)
          so paginator render sees the new font and measure together
       4. apply generated reader CSS
       5. trigger one coalesced ink refresh with generation guard
```

The React `ReaderViewport` runtime settings effect is narrowed:

- keep initial `open(...)` and open-flow plumbing;
- do not duplicate `setZoom` / `applyTheme` runtime application already covered by
  `handleExternalStyleChange`;
- keep public engine methods (`setLayout`, `setFlow`, `setZoom`, `applyTheme`, etc.) for
  initialization, gestures, tests, or explicit callers;
- initial open uses current `fontSize` / `zoom` so the first layout is correct.

### Timing and errors

- Effective typography and measure cap are ready before paginator columnization.
- Async layout settling (for example comic flow switch or font load) uses existing
  `shouldInvalidateForPagination` compensation.
- One final ink resolution per generation; stale scheduled frames are skipped by generation guard.
- Rapid font-size/Zoom slider updates coalesce onto the final settled layout.
- Flow switches clamp Zoom first (`scroll 50% -> paged 100%`) and then compute effective
  typography once.
- Invalid helper inputs fall back to `18` / `1`; no new clamp is introduced.
- Audit all `--reader-zoom` consumers; generated CSS must not multiply twice.
- Fixed-layout formats are isolated in both renderer attributes and generated CSS.
- v1 legacy ink, v2 anchor/schema, settings schema, sync/backup formats, and fixed-layout/page ink
  contracts stay unchanged.

## Testing and Verification Strategy

### Unit tests

`tests/reader-typography.test.ts`:

- `18 * 1.5 === 27 * 1`; stable 4-decimal rounding for values such as 110%.
- Missing/non-positive/non-finite fallbacks to `18` / `1`.
- No new upper-bound clamp.
- `measureCap`: 18 -> 720, 27 -> 1080, 480 floor.
- `inkRenderScale` equals `effectiveFontSize / 18`.

### Style and engine tests

- `applyRendererLayoutAttributes`: 18/100% -> 720px, 18/150% -> 1080px, 24/100% -> 960px,
  480px floor, fixed-layout unchanged.
- `buildFoliateStyles`: reflow HTML font-size equals `effectiveFontSize`; CSS and inline root
  font-size agree; no `--reader-zoom` double multiplication; decimal Zoom stable; fixed-layout
  CSS font-size unchanged.
- `applyZoomToDocument` / `applyZoomSync`: effective root font-size applied and idempotent.
- `getScrollDistance` scales with `effectiveFontSize * lineHeight * 3`.
- `forcePublisherStyles` fixed-pixel boundary regression remains explicit.
- Settings path tests through `updateReaderSettings` / `applyReaderStyles` /
  `handleExternalStyleChange`:
  - Zoom, font-size, layout, and flow updates apply through the authoritative path;
  - no paginator render uses the previous font;
  - initial open with non-default `fontSize` / `zoom` in paged and scroll;
  - scroll 50% -> paged 100% clamp applies once;
  - rapid slider changes coalesce to one settled ink resolution;
  - existing ReaderViewport/ink wiring tests remain valid after narrowing runtime effect.

### V2 ink equivalence regressions

- `tests/foliate-ink-render.test.ts` / `tests/foliate-ink-engine-modules.test.ts`:
  - text, block, box, section, and mixed v2 strokes: `fontSize 18 + Zoom 150%` equals
    `fontSize 27 + Zoom 100%` for resolved points, width, and render result;
  - scroll and viewport-constrained paged behavior matches equivalent font-size behavior;
  - when actual column width scales, geometry and width scale together without deformation;
  - existing v1 legacy ink, sync/restore, PDF/comic/fixed-layout ink tests remain intact.

### Real-browser E2E and gates

- Update `e2e/specs/reflow-ink-scaling.test.mjs`:
  - add scroll-mode equivalence check: Zoom 150% + font size 18 vs Zoom 100% + font size 27,
    comparing resolved font size, reading measure/column width, rendered ink bounds, and stored
    v2 geometry;
  - keep paged constrained-viewport equivalence in Vitest;
  - update existing measure/zoom expectations.
- Verify with `node --check`, E2E helper/list checks, and `pnpm e2e reflow-ink-scaling` where the
  supported Linux harness is available. Windows host limitation must be recorded, not hidden.
- Integration gates: `pnpm typecheck`, `pnpm check:design`, targeted suites, full `pnpm test`,
  `pnpm build`, `openspec validate reflow-zoom-effective-font-scale --strict`; Rust gates only if
  Rust files change; `pnpm foliate:check` when available or record host limitation with no runtime
  file changes.

## Risks and Trade-offs

- **Paged viewport-constrained shape changes** -> document and test equivalence to font-size
  behavior; do not promise fixed line breaks.
- **Pagination/column-count changes at Zoom thresholds** -> cover paged/scroll in unit/E2E tests
  and document behavior.
- **Fixed-layout double zoom** -> explicit fixed-layout context in generated CSS and renderer
  attributes, plus regression tests.
- **Floating-point drift** -> single formatter/rounding used by CSS, inline style, sync
  comparison, and cache keys.
- **Settings application duplication** -> authoritative `handleExternalStyleChange` including
  layout sync; narrow ReaderViewport runtime effect; test initial open, flow clamp, and rapid
  updates.
- **Leftover `--reader-zoom` consumers** -> audit all references; keep only as non-multiplying
  marker if retained.
- **Windows E2E/foliate:check limitations** -> record explicitly; run native E2E on Linux before
  release.

## Migration Plan

No data or settings migration is required. Deploy code, tests, and documentation together. Rollback
is safe because no persisted format, annotation schema, or sync protocol changes. Existing v1/v2
records remain valid; only runtime reflow zoom layout and v2 ink rendering behavior change.

## Approved Decisions

- Follow the committed OpenSpec change strictly.
- Implement Approach 1: centralized pure helper + targeted wiring + authoritative settings path.
- Equalize Zoom with equivalent font-size behavior; accept reflow in viewport-constrained
  paged/scroll layouts; strict geometric zoom is out of scope.
- Isolate fixed-layout CSS and renderer attributes; pre-paginated EPUB remains reflow-limited.
- Keep UI controls and persisted fields unchanged.
- `handleExternalStyleChange` authoritative; narrow ReaderViewport runtime effect.
- Helper sanitizes positive finite inputs with `18`/`1` fallbacks, 4-decimal rounding, no new
  upper-bound clamp; include `getScrollDistance`.
- E2E covers scroll equivalence; paged constrained equivalence is covered in Vitest.

# Design: Reflow Ink Scale Normalization (`reflow-ink-scale-normalization`)

Date: 2026-12-16
Status: Approved for implementation planning
OpenSpec change: `openspec/changes/reflow-ink-scale-normalization/`
Implementation approach: **Approach 2 — independent v2 reflow anchor module with frozen v1 legacy path**

## 1. Overview and Goals

EPUB/reflowable ink currently stores text and block offsets as absolute CSS pixels. Changing
font size or reader zoom moves each anchor's glyph/block origin but leaves the offset
unchanged, deforming and misplacing strokes while stroke width scales through
`inkRenderScale(zoom, fontSize)`. This change introduces a versioned v2 reflow payload with
scale-independent anchors, isolated v2 implementation, frozen v1 legacy rendering, coalesced
redraws, and real-browser/E2E coverage.

The product requirements and compatibility contract live in the OpenSpec change:

- `openspec/changes/reflow-ink-scale-normalization/proposal.md`
- `openspec/changes/reflow-ink-scale-normalization/specs/reflow-ink-anchoring/spec.md`
- `openspec/changes/reflow-ink-scale-normalization/design.md`
- `openspec/changes/reflow-ink-scale-normalization/tasks.md`

This Superpowers design fixes the implementation architecture and the browser-measured
geometry rules used to build the implementation plan.

### Goals

- Make reflow ink geometry scale with font size, reader zoom, line-height, reflow,
  pagination, responsive media boxes, and content-flow changes.
- Distinguish text/flow block anchors from media/box anchors.
- Keep v1 rendering and unknown-version storage behavior unchanged.
- Keep production reflow writes v2-only and preserve v1 as legacy read/test fixtures.
- Coalesce style-change redraws and reuse measurements in a resolution pass.
- Add deterministic Vitest regressions, Rust raw-payload preservation coverage, browser-mode
  coverage, and a tracked real E2E EPUB scenario.

### Non-Goals

- Changing PDF or comic `page` ink (`version: 1`) storage or rendering.
- Changing ink color/width UI, drawing gestures, eraser semantics, or theme/reader layout.
- Migrating, rewriting, or providing a UI re-anchor tool for existing v1 strokes.
- Older clients rendering v2 reflow ink or dual-writing legacy pixel fields.
- Adding `GLOSSARY.md`/`docs/adr/` or a new browser-test framework.

## 2. Browser Characterization Findings

A local Chrome headless probe measured DOM `Range.getBoundingClientRect()` behavior for the
vertical-origin and content-flow decisions. The results are the locked design facts:

- **Range rects are glyph boxes, not line boxes.** At 18px Arial, range height stayed about
  `20.444px` for line-height 1.0, 1.6, and 3.0. The range top moved relative to the element
  top with the leading (about `-1.333px`, `4px`, and `16.444px` respectively), following the
  glyph box.
- **No leading compensation is needed.** Storing `dyEm` relative to the `Range rect top` and
  scaling by computed font size keeps text ink attached to the glyph box across line-height
  changes.
- **Computed font-size is the right text multiplier.** At 18px to 36px, glyph height scaled
  about `20.444px -> 40px`; using `computed font-size` (18 -> 36) gives a stable uniform em
  scale without per-character glyph-width distortion.
- **RTL and vertical writing use measured DOM rects successfully.** RTL range `left` is the
  visual left coordinate; `vertical-rl` swaps the rect axes (width is the font box height,
  height is the character advance). The em formula uses the same measured rect origin.
- **Multi-column content-flow range spans overflowing columns.** In a 420px-wide,
  multi-column container, `Range.selectNodeContents(container).getBoundingClientRect()`
  returned about `850px` wide while the container rect was `420px`; the range top is the first
  glyph box top. This confirms using a body-content range for v2 content-flow section boxes
  and excluding the paginated container/root viewport box.

## 3. Architecture and Module Boundaries

```text
core/types + ink-annotation + ink-navigation
        |
        |  payload version checks / validation / navigation
        v
+-----------------------------+
| v1 legacy path (frozen)     |
| ink-anchors.ts              |
+-----------------------------+
              |
              +-------------------------------+
                                              v
                            +----------------------------------+
                            | v2 reflow anchor module (new)    |
                            | reflow-ink-v2.ts                 |
                            | - computed font-size measure     |
                            | - text / block em create/resolve |
                            | - box normalized create/resolve  |
                            | - content-flow section box       |
                            | - per-pass measurement caches    |
                            +----------------------------------+
                                              |
                                              v
+--------------------------------------------------------------------+
| foliate-ink-core / foliate-ink-render-cache / foliate-ink-interaction |
| - version dispatch to v1 or v2 strategy                             |
| - new strokes construct v2 only                                     |
| - layout generation / signatures / coalesced refresh                |
+--------------------------------------------------------------------+
```

### 3.1 `src/features/reader/lib/ink-anchors.ts` (v1 frozen)

- Keep existing v1 create/resolve APIs and behavior unchanged.
- v1 text/block pixel offsets, v1 section viewport box and clamp-to-`[0,1]` remain as-is.
- Do not add v2 branches into this file.

### 3.2 New `src/features/reader/lib/reflow-ink-v2.ts`

Owns only v2 reflow geometry:

- `computed font-size` lookup chain and fallbacks;
- `text` and `block` em anchor creation/resolution;
- media element classification and `box` normalized anchor creation/resolution;
- v2 content-flow section box measurement and unclamped section fractions;
- per-resolution-pass measurement cache interface (`Element -> number`,
  `Element -> Box`, `Document -> Box | null`).

No React or `FoliateEngine` dependency. Inputs are `Document`, `Window`/`view`, section
index, points, and a resolution context. Pure helpers stay unit-testable in jsdom with
mocked layout APIs, while the real browser measurements above define the expected rules.

### 3.3 `src/features/reader/engines/foliate-ink-core.ts`

- Keep existing v1 helpers and rendering/test helpers.
- Add v2 payload builders/anchor dispatch; production reflow builders emit v2 only.
- Update `getReflowInkLocation`: `text -> cfi`, `block` or `box -> locator`,
  `section -> section:{index}`.
- Keep v1 records readable through the legacy path.

### 3.4 `src/features/reader/engines/foliate-ink-render-cache.ts`

- Dispatch `resolvePointsForAnnotation` by payload version.
- v2 uses the new measurement cache; caches invalidate with layout generation.
- `annotationSignature` recognizes v1/v2 fields in a version-aware way.
- Coalesce style-change refresh to a single post-layout animation-frame pass; preserve
  synchronous behavior for explicit actions such as `setZoomLevel` (using generation guards
  to avoid duplicate resolution of the same layout).

### 3.5 `src/features/reader/engines/foliate-ink-interaction.ts`

- `finishPenStroke` calls the v2 anchor creation flow and commits a v2 payload.
- Pointer lifecycle, preview (current CSS-pixel drawing space), simplification, and
  Undo/Redo callbacks stay unchanged. Anchors are generated on pointer-up.

### 3.6 Core validation and navigation

- `src/core/types/index.ts`: add v2 reflow types alongside v1 page/reflow types.
- `src/core/lib/ink-annotation.ts`: version-aware validation/helpers; v1 page/reflow and v2
  reflow are supported; unknown/malformed payloads are unrenderable but preserved.
- `src/core/lib/ink-navigation.ts`: treat `kind: "box"` like `block` for CFI/locator
  navigation.

## 4. Data Model

```ts
interface InkReflowPayloadV2 {
  version: 2;
  kind: "reflow";
  color: HighlightColor;
  widthLevel: InkWidthLevel;
  sectionIndex: number;
  points: InkPointAnchorV2[];
}

type InkPointAnchorV2 =
  | { kind: "text"; cfi: string; dxEm: number; dyEm: number }
  | { kind: "block"; locator: string; dxEm: number; dyEm: number }
  | { kind: "box"; locator: string; fx: number; fy: number }
  | { kind: "section"; fx: number; fy: number };
```

- `InkPagePayload` remains `version: 1`; v2 is reflow-only.
- `dxEm`/`dyEm` and `fx`/`fy` must be finite; out-of-box values are allowed and not
  clamped.
- Quantize em/fractions to five decimal places.
- `kind: "box"` uses media element classification: `img`, `picture`, `svg`, `canvas`,
  `video` (add `video` to block candidate matching if needed). `figure`/`figcaption` and
  normal flow elements (`p`, `div`, headings, lists, etc.) remain `kind: "block"`.
- All new reflow strokes write v2 only. v1 builders remain explicit legacy/test fixture
  helpers and are never called by production interaction.

## 5. Anchor Creation Flow

At pointer-up, after existing simplification (2px minimum length, 0.75px tolerance, 1024
point cap) in section-local CSS pixels:

1. **Text anchor**
   - Find caret with `caretPositionFromPoint` (fallback `caretRangeFromPoint`) and expand to
     a single-character range.
   - Measure the range glyph box.
   - Read the anchored element's computed font size (`textNode.parentElement`, fallback root
     computed style, then engine `contentScale * 18`).
   - Compute `dxEm = (x - rect.left) / fontPx`, `dyEm = (y - rect.top) / fontPx`.
   - Generate the single-character CFI through `view.getCFI`.

2. **Block / box anchor** when text anchoring is unavailable
   - Prefer `elementsFromPoint`/`elementFromPoint` nearest matching block; otherwise use the
     existing nearest-block scan.
   - Require positive finite rect width/height.
   - Media tags (`img`, `picture`, `svg`, `canvas`, `video`) -> `kind: "box"` with normalized
     `fx = (x - rect.left) / rect.width`, `fy = (y - rect.top) / rect.height`.
   - Other flow blocks -> `kind: "block"` with block element computed font size and
     `dxEm/dyEm` relative to the block rect left/top.
   - Locator CFI remains `Range.selectNodeContents(element)` + `view.getCFI`.

3. **Section fallback**
   - Measure the v2 content-flow box: body-content range first, fallback body rect, then root
     rect; if none valid, drop the point.
   - Store finite unclamped `fx = (x - box.left) / box.width`, `fy = (y - box.top) / box.height`.

4. **Error handling / commit**
   - Any exception, non-finite value, zero-size rect, or unresolvable CFI skips only that
     point.
   - Fewer than two valid anchors -> do not create the annotation.
   - Build the legacy-visible envelope (`type: "note"`, placeholder selected text, color,
     location) and preserve existing chapter metadata enrichment, sync, tombstone, and
     Undo/Redo flows.

## 6. Anchor Resolution and Rendering Flow

Each visible section resolves once per layout generation after invalidation:

- **text**: resolve CFI range, expand/prepare single-character range, measure rect, read
  current computed font size of the anchored element (root fallback, then
  `context.contentScale * 18`), then:
  ```text
  x = rect.left + dxEm * fontPx
  y = rect.top  + dyEm * fontPx
  ```
- **block**: locate block element, measure current border box and computed font size, apply
  em offsets from box left/top.
- **box**: locate media element, measure current rect; map `fx`/`fy` across width/height;
  skip point if dimensions are invalid.
- **section**: use v2 content-flow box and unclamped `fx`/`fy`. This helper is used only by
  the v2 path.
- Keep the existing cross-section guard, per-point skip, and minimum-two-points-to-draw
  behavior.

### Width and geometry contract

- Width remains `INK_WIDTH_VALUES[widthLevel] * inkRenderScale(zoomLevel, fontSize)`.
- Geometry scales with the actual anchored element/box size. Inherited reader text makes
  geometry and width scale by the same factor.
- With `forcePublisherStyles`, a fixed-pixel publisher element may keep geometry while width
  follows global reader content scale; this is an explicit documented and tested boundary.
- No double-scaling: v2 resolution outputs overlay CSS pixels; the overlayer only writes the
  SVG path.

### Measurement caches and lifecycle

Renderer owns a library v2 measurement cache bound to `layoutGeneration`:

- `WeakMap<Element, number>` for computed font size (including fallback result);
- `WeakMap<Element, Box>` for block/media rects;
- `WeakMap<Document, Box | null>` for content-flow section box;
- Existing `resolvedPointsCache` remains keyed by annotation id + generation + section/doc.

`invalidateLayout` clears these caches and increments generation. Within one layout pass the
same element/document measurement is not repeated. Style-change invalidation schedules one
post-layout refresh rather than immediate + scheduled duplicate rendering; explicit actions
that need synchronous refresh keep the existing behavior with generation checks. Section
load, resize/container observer, and pagination-signature changes invalidate and re-resolve;
ordinary page turns within unchanged pagination do not.

## 7. Compatibility and Error Handling

- **v1 frozen**:
  - v1 text/block keep raw `dx`/`dy` addition;
  - v1 section keeps legacy root/body viewport box and clamp-to-`[0,1]` generation/resolution;
  - v1 render/signature/cache paths stay separate from v2.
- **v2 write boundary**: production writes v2 only; older clients/unknown renderers preserve
  raw JSON but skip rendering; no automatic migration, rewrite, downgrade, or dual-write.
- **Unknown/malformed payloads**: preserved verbatim through Zod pass-through, Rust
  `RawValue` sync groups, SQLite JSON, and backups; renderers skip safely without affecting
  other annotations.
- **Navigation**: `getInkLocationTarget` maps `kind: "box"` and `kind: "block"` to their
  locator CFI; box-only strokes do not degrade to section-only navigation.
- **Errors**:
  - computed style missing/throwing/non-positive -> root -> engine content-scale fallback;
  - range/element measurement throwing or zero-sized or cross-section -> skip that point;
  - section range -> body rect -> root rect -> drop point if none valid;
  - resolver errors never escape to break other annotations.

## 8. Testing and Verification Strategy

### Unit tests (`tests/reflow-ink-v2.test.ts`)

- text/block em creation and resolution: 18 -> 36 font size, zoom 1.0 -> 1.5/2.0, nested
  element computed font size, computed-style fallback chain.
- line-height 1.0/1.6/3.0 keeps glyph attachment through range rect top.
- media box classification (`img`, `picture`, `svg`, `canvas`, `video`), `figure` as text
  block, responsive box resize, zero-size skip.
- v2 content-flow section box with multi-column range, body/root fallback, unclamped finite
  fractions; v1 legacy section box + clamp unchanged.
- RTL, vertical-rl, five-decimal quantization, out-of-box offsets, non-finite skip, fewer
  than two points, measurement cache reuse/invalidation.

### Validation, navigation, backup compatibility

- `tests/ink-annotation.test.ts`: v1/v2 validation, box anchors, malformed v2, unknown v3
  preserved and unrenderable.
- `tests/ink-navigation.test.ts`: v2 box/text/block/section navigation targets.
- `tests/ink-backup-compat.test.ts`: mixed v1/v2/unknown schema and backup round-trips.
- Rust `sync_annotations`/sync tests: v2 and unknown ink raw payloads preserved through
  annotation groups and deletion/tombstone logic; no Rust production format change.

### Renderer and interaction regressions

- `tests/foliate-ink-render.test.ts`, `tests/foliate-ink-engine-modules.test.ts`,
  `tests/ink-integration.test.tsx`, `tests/ink-browser.test.tsx`:
  - font size/zoom/line-height geometry and width contract, including `forcePublisherStyles`
    fixed-pixel boundary and no double-scaling;
  - block/box/section layout changes, v1 section placement unchanged;
  - single coalesced resolution per style change and cached measurements;
  - no re-resolution on page turns;
  - eraser hit-testing after scale/layout changes, Ink-tab Jump/Delete, Undo/Redo, section
    return redraw, browser-mode reload.

### Real browser and E2E

- The one-time Chrome-headless measurements above are recorded in this design and encoded in
  unit tests; no standalone Chrome probe script or new browser-test framework is added.
- Add a tracked real Chromium/Tauri EPUB E2E scenario under `e2e/specs/` using the existing
  E2E harness:
  - paged and scrolled layouts;
  - draw over text, change font size, zoom, and line-height;
  - resize the window, exercise image/media box fallback, repaginate and turn pages;
  - verify strokes remain attached and proportionally sized.
- Run the E2E spec where the existing harness is supported; document environment-only
  limitations in verification notes rather than substituting mocks for real E2E results.

### Quality gates

- `pnpm typecheck`
- `pnpm test`
- `pnpm check:design`
- `pnpm build`
- `cargo fmt --check`, `cargo clippy --all-features --all-targets -- -D warnings`,
  `cargo test --workspace --lib --tests` when Rust test files change.
- `pnpm foliate:check` only if foliate runtime files change (not expected).
- Relevant `pnpm e2e` spec where the environment can run it.

## 9. Migration, Rollback, and Documentation

- No SQLite schema migration or sync protocol bump; backup archive format unchanged.
- v1 ink remains readable and unchanged; new strokes write v2 only.
- Older clients preserve v2 raw JSON and skip rendering; documented in `docs/sync.md`,
  `docs/user/highlights-and-notes.md`, and `CHANGELOG.md`.
- No v1-to-v2 migration UI or batch re-anchor.
- Rollback: older code skips v2 rendering while preserving records; v1 records continue
  working; no data corruption or downgrade.
- Update `docs/reader.md` and `docs/sync.md` for v2 anchor kinds, em/box/content-flow
  semantics, vertical-origin rule, width contract, and v1 legacy limitation.

## 10. Implementation Order

1. **Types, validation, compatibility foundation**
   - `src/core/types/index.ts`, `src/core/lib/ink-annotation.ts`,
     `src/core/lib/ink-navigation.ts`
   - `tests/ink-annotation.test.ts`, `tests/ink-navigation.test.ts`,
     `tests/ink-backup-compat.test.ts`
   - Rust raw-preservation tests
2. **Independent v2 anchor module**
   - `src/features/reader/lib/reflow-ink-v2.ts`
   - `tests/reflow-ink-v2.test.ts`
3. **Renderer, interaction, and coalesced refresh**
   - `foliate-ink-core.ts`, `foliate-ink-render-cache.ts`,
     `foliate-ink-interaction.ts`, `foliate-engine.ts`
   - focused renderer/integration/browser tests and `docs/reader.md`, `docs/sync.md`
4. **Real E2E, user docs, and full gates**
   - `e2e/specs/` EPUB ink scaling scenario
   - `docs/user/highlights-and-notes.md`, `CHANGELOG.md`
   - full web/Rust gates

Each stage runs its own tests and lands atomic commits by concern; tests and documentation
are not deferred to a final catch-all group.

## 11. Risks and Mitigations

- **Old clients do not render new EPUB ink** -> Confirmed tradeoff; raw v2 payload preserved
  by sync/backup; documented in sync/user docs/changelog.
- **Existing v1 strokes still exhibit the original scaling bug** -> v1 cannot recover
  creation-time scale; documented as legacy, redraw only, no automatic migration.
- **Per-point computed-style lookups could be expensive** -> Per-pass `WeakMap` caches and
  coalesced refresh; deterministic call-count tests plus dense-stroke benchmark notes without
  flaky wall-clock CI gates.
- **Browser range/leading differences across engines** -> Chrome headless measurements locked
  in design and unit tests; existing E2E harness verifies real Tauri/WebView behavior.
- **Fixed-pixel publisher styles diverge geometry and width** -> Explicit documented
  `forcePublisherStyles` boundary with regression test; global width contract preserved.
- **Async layout settlement after style change** -> Coalesced animation-frame/relocate
  invalidation, no fixed sleeps; generation guards prevent duplicate resolution.
- **Windows cannot run full native E2E locally** -> Add spec for existing Linux harness and
  clearly report unverified local Tauri E2E portions; do not claim real E2E passed from mocks.

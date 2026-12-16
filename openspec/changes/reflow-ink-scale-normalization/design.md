# Design

## Context

See `proposal.md` for the motivation. The current reflow path has these constraints:

- `ink-anchors.ts` generates v1 text/block anchors as CSS-pixel offsets (`dx`/`dy`) from the measured glyph/block box. Font-size and zoom changes move the box origin but not the offset, deforming strokes.
- `FoliateInkRenderer` already invalidates caches and redraws on zoom, style, resize, load, and pagination changes, but `invalidateLayout()` currently triggers an immediate render and schedules another animation-frame refresh. Stroke width already scales through `inkRenderScale(zoomLevel, fontSize)`.
- Sync stores annotation JSON opaquely; the TypeScript schema keeps `ink` as an unknown value; backups preserve SQLite bytes. Unknown ink versions are preserved but skipped by renderers.
- PDF and comic page ink already use normalized page/image coordinates and scale correctly; they are outside this change.
- The user confirmed the compatibility tradeoff: new v2 reflow records are preserved but skipped by older builds, without dual-writing legacy pixel fields. New reflow strokes write v2 only; v1 is read-only legacy data/test fixtures.

## Goals / Non-Goals

**Goals:**

- Make reflow ink geometry scale correctly with font size, reader zoom, line-height, reflow, pagination, responsive block resizing, and content-flow changes.
- Distinguish text blocks from media boxes instead of treating every block as a normalized rectangle.
- Keep width scaling on the documented global reader content-scale contract and verify the fixed-pixel publisher-style boundary.
- Coalesce style-change redraws against settled layout geometry and avoid redundant per-point measurement work.
- Preserve v1 rendering and all unknown-version storage behavior.
- Add explicit real-browser/E2E and peripheral ink-surface regressions.

**Non-Goals:**

- Changing PDF or comic page-coordinate storage or rendering.
- Changing ink stroke-width levels, color handling, drawing gestures, eraser behavior, or UI.
- Migrating or rewriting existing v1 strokes; their creation-time scale and font metrics were never stored.
- Backfilling old clients to render v2 records, or dual-writing legacy v1 pixel fields.
- Adding stroke editing, moving, or scaling tools.
- Adding a user-facing v1-to-v2 migration/re-anchor UI, or introducing `GLOSSARY.md`/`docs/adr/` for these terms; terminology stays in the OpenSpec design/spec and user documentation.

## Decisions

### 1. Version 2 reflow payload with explicit anchor kinds

Add a reflow-only v2 payload:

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

`InkPagePayload` stays at `version: 1`; only reflow payloads gain v2. Explicit `dxEm`/`dyEm` names prevent v1 pixel offsets and v2 em offsets from being accidentally interchanged. The schema uses the independent `kind: "box"` for media/replaced blocks; `kind: "block"` is reserved for text/flow blocks.

Media/box classification is by replaced/media element kind (`img`, `picture`, `svg`, `canvas`, and `video` if selected), not by whether the element contains text. `figure` remains a text/flow block because it can contain captions and surrounding text; the nearest element under the point is preferred so a point directly on an image resolves to the `img` element's box.

Alternative considered: add optional scale fields to v1 while keeping `dx`/`dy` as CSS pixels. Rejected because it would keep a pixel-based coordinate model in new data, require carrying a creation-time scale on every record, and not solve block/image geometry as cleanly.

### 2. Text anchors and text block anchors use computed font-size em offsets

Text anchor creation:

```text
fontPx = computed font size of the anchored text element
dxEm = (point.x - glyphRect.left) / fontPx
dyEm = (point.y - glyphRect.top) / fontPx
```

Text block anchor creation:

```text
fontPx = computed font size of the block element
dxEm = (point.x - blockRect.left) / fontPx
dyEm = (point.y - blockRect.top) / fontPx
```

Resolution:

```text
rect = measure the CFI target range or block element
fontPx = current computed font size of the same anchored element
point.x = rect.left + dxEm * fontPx
point.y = rect.top  + dyEm * fontPx
```

The anchored element is derived from the text node's parent element (or the nearest element ancestor) for text anchors, and from the block element for block anchors. Reading computed style makes headings, nested inline spans, publisher styles, and `forcePublisherStyles` scale according to what actually renders rather than assuming the global settings value.

Fallback chain when computed style is unavailable, empty, non-finite, or non-positive (for example in jsdom mocks): root element computed font size, then the engine's current effective content scale multiplied by the default 18 px base. The resolver context receives the current content scale from the renderer host.

Offsets are not clamped; points may remain outside the glyph/block box. Quantization uses five decimal places for em and normalized fractions. Line-height/leading behavior is handled by the verified vertical-origin decision below rather than multiplying by line-height.

Alternative considered: normalize text offsets by glyph-range width/height. Rejected because character widths vary by glyph and font; per-character ratio scaling would distort strokes unevenly when fonts or family styles change. Computed font size gives a uniform text scale. Alternative for text blocks: normalizing by the whole paragraph box was rejected because paragraph height changes when text wraps; a point near the first line would stretch toward the bottom of the paragraph.

### 3. Text vertical origin must be verified against real browser range geometry

The current v1 resolver uses `Range.getBoundingClientRect().top` directly. Before implementing v2 vertical em offsets, run a real-browser characterization fixture (Chromium/Tauri WebView and Chrome headless) across:

- font sizes 18/24/32/36 px;
- multiple line-heights (for example 1.0, 1.6, 3.0) at the same font size;
- distinct fonts and variable/webfont metrics after `document.fonts.ready`;
- horizontal, RTL, and vertical writing;
- paged multi-column and scrolled mode content ranges.

The fixture records whether Range rects represent glyph boxes or line boxes including leading. If range rect top/height includes line-height leading, v2 must derive a stable glyph-relative vertical origin (for example from font baseline/ascent metrics or a leading-compensated offset) and store `dyEm` relative to that origin. If range rects are already glyph-relative, retain rect top and document the measured rule. The chosen origin is fixed in `ink-anchors.ts`, covered by mock tests matching the measured rule, and locked by real-browser/E2E tests. No timing sleeps or guessed metrics are allowed.

Alternative considered: leave line-height behavior implicit and only fix font-size/zoom. Rejected because regular readers change line spacing and the same anchor geometry must remain attached to glyphs.

### 4. Media/box anchors use normalized box fractions

Media/box creation:

```text
fx = (point.x - blockRect.left) / blockRect.width
fy = (point.y - blockRect.top) / blockRect.height
```

Resolution uses the current box rect:

```text
point.x = blockRect.left + fx * blockRect.width
point.y = blockRect.top  + fy * blockRect.height
```

Fractions are not clamped to 0..1; a stroke drawn beside an image remains outside by the same relative amount. Normalizing by box dimensions makes illustrations, figures, and responsive media follow their current size, including window resizing and layout changes.

Width/height are required to be positive and finite to create or resolve a box anchor; otherwise the point falls through to section anchoring or is skipped. Text/flow blocks use `kind: "block"` em offsets, not box fractions; this prevents text wrapping from stretching fallback strokes with paragraph height.

### 5. Version-aware section anchors: legacy v1 vs content-flow v2

v2 section anchors resolve against the actual content flow, not `documentElement`'s paginated viewport box. In paged mode, `documentElement` is constrained to one column/page; in scrolled mode, its body/content extent represents the flow.

Implementation approach:

- Create a range over the body contents (`selectNodeContents(doc.body)`) and measure its bounding rect for v2, matching the range-based extent the Foliate paginator already uses for pagination; verify the multi-column width/height result in the browser characterization fixture.
- Fall back to `body.getBoundingClientRect()`, then `documentElement` when range measurement is unavailable or zero-sized (for example in jsdom).
- Use the same v2 helper at generation and resolution so both sides agree on the reference box.
- Preserve RTL/vertical writing coordinates as measured DOM rects.
- v2 section fractions are not clamped: finite `fx`/`fy` values outside `[0,1]` remain valid so strokes in a section's blank margins are not collapsed onto the content edge.
- v1 section anchors keep the legacy root/body viewport box and the legacy clamp-to-`[0,1]` generation/resolution behavior; do not change shared helpers in a way that moves existing v1 section fallback ink after upgrade. Split the box provider/clamp behavior by payload version and test both paths.

`fx`/`fy` normalization and quantization semantics stay the same within each version; the v2 change makes the reference box follow content flow across pagination.

### 6. Width and geometry scaling contract

`widthLevel` continues to resolve through `inkRenderScale(zoomLevel, fontSize)` (`zoom * fontSize / 18`), and the renderer continues to scale paths against fresh layout geometry. Geometry uses the anchored element/box's actual measured scale, while stroke width follows the reader's global content scale. This matches the existing contract that the three width levels scale with content zoom and avoids double-scaling paths and strokes.

When reader-controlled text inherits the root font size (the normal case), geometry and width scale by the same factor. With `forcePublisherStyles`, an element with a fixed publisher pixel font size may keep its geometry while the reader global width scale changes; this is an explicit documented boundary and must have a test. No new width fields are added to v2. A single stroke may cross elements with different font sizes, so per-anchor width scaling is rejected as inconsistent.

### 7. Coalesced redraw and measurement reuse

`invalidateLayout()` must not resolve every visible section twice for one style change. Change the style-change path so invalidation increments the layout generation once and schedules a single animation-frame refresh after styles have been applied, or otherwise coalesces the immediate and scheduled refreshes by generation/version. Existing relocate/pagination invalidation still triggers if layout settles asynchronously.

Within one resolution pass, cache:

- computed font size per anchored element/document;
- block/media box rect per locator/document;
- section content-flow box per document;
- resolved point lists per annotation/current `(layout generation, section, document)` as today.

Use the existing per-annotation point cap and whole-section resolution scope. Add deterministic tests that count resolution/measurement work across a style change and a dense 1024-point or multi-stroke section, and record dense-stroke/multi-stroke benchmark notes in the change; do not gate CI on flaky absolute wall-clock milliseconds.

### 8. Legacy v1, v2 writes, and unknown-version handling

- `isSupportedInkPayload` accepts supported v1 page/reflow payloads and v2 reflow payloads; point validation is version-aware.
- New reflow payload builders emit v2 only. v1 reflow payload construction remains available only as explicit legacy/test fixture support (or existing v1 fixtures are kept as static legacy records); no production path writes new v1 reflow ink.
- v1 reflow anchors keep the legacy `dx`/`dy` pixel resolver, legacy section viewport box, and legacy section clamp behavior.
- v2 reflow anchors use the new em/box/content-flow resolver and unclamped section fractions.
- Unknown versions (including v2 seen by older builds) remain preserved verbatim through Zod pass-through, Rust `RawValue` sync, SQLite storage, and backups, and are skipped by unsupported renderers.
- No automatic rewrite or downgrade of v1 to v2 occurs. Add Rust annotation sync/sync-group preservation coverage for v2 alongside existing unknown-version tests.
- Ink signatures and render caches include version-aware anchor fields so v2 changes are not treated as unchanged or dropped.
- Peripheral behavior has parity: eraser hit-testing uses resolved scaled points, Ink-tab Jump/Delete/Undo/Redo use existing navigation/history paths, and returning to a section redraws v2 ink. `getReflowInkLocation` and `getInkLocationTarget` recognize `kind: "box"` locators so box-only strokes keep a navigable CFI/locator location instead of degrading to `section:` fallback.

### 9. Testing and E2E coverage

Required coverage:

- Anchor-generation tests for text/text-block em offsets, media box fractions, computed font-size fallback, out-of-box values, v2 content-flow section boxes with unclamped fractions, legacy v1 viewport section boxes with clamp preservation, vertical origin, and five-decimal quantization.
- Resolution tests where glyph/block boxes, computed font sizes, line-heights, and text rects change, including 18 -> 36 font size and zoom 100 -> 150/200, asserting proportional point movement and unchanged v1 legacy section placement.
- Renderer tests asserting path geometry and stroke width behavior, including the `forcePublisherStyles` fixed-pixel boundary, no double scaling, one coalesced resolution per style change, bounded measurement reuse, and no page-turn thrash.
- Compatibility tests for v1 legacy rendering, v2 validation/round-trip, unknown-version preservation, sync/backup survival, mixed v1/v2 records, and Rust raw-payload preservation.
- Peripheral tests for eraser hit-testing, Ink-tab navigation/deletion, Undo/Redo, page navigation, and returning to a section with v2 ink.
- A tracked real Chromium/Tauri EPUB E2E scenario under `e2e/specs/` using the existing E2E harness (not a new browser-test framework): draw over text, change font size and zoom in paged and scroll layouts, change line-height, resize the window, exercise an image/media block fallback, repaginate/turn pages, and confirm strokes remain attached and proportionally sized. Keep local Chrome-headless characterization/mock coverage independent of the Tauri harness, and note any environment-only E2E limitation in task notes.

#### Performance verification notes

Deterministic call-count coverage replaces wall-clock CI gates:

- `tests/reflow-ink-v2.test.ts`: a dense 1024-point stroke mixing two text blocks and one media box resolves 1024 finite points with exactly 2 `getComputedStyle` calls (one per text block) and one `getBoundingClientRect` measurement per unique element (3 total). A second 1024-point pass in the same layout reuses the shared `ReflowV2MeasurementCache` with no additional measurements; clearing the cache causes exactly one fresh measurement per unique element. A multi-stroke pass of three distinct 1024-point payloads sharing one cache performs the same 2 computed-style and 3 unique-element rect measurements total (bounded per unique element, not per point or per stroke).
- `tests/foliate-ink-engine-modules.test.ts`: three 1024-point v2 annotations sharing block and media anchors rendered through `FoliateInkRenderer` measure each unique anchored element once per layout generation (2 ink-element computed-style calls, 3 rect measurements). A repeated forced render in the same generation performs no extra measurements or redraws; an explicit invalidation performs exactly one fresh measurement per unique element and redraws changed strokes; two scheduled invalidations coalesce into one animation frame that likewise adds exactly one measurement per unique element with no duplicate stroke redraw when geometry is unchanged.
- No wall-clock millisecond threshold is asserted in CI.

### 10. Migration and rollout

1. Add v2 types, validation, and schema/signature handling while keeping v1 support.
2. Run the real-browser characterization fixture for vertical text origin and content-flow box geometry; record findings in `design.md`.
3. Update anchor generation/resolution and pass current content-scale fallback through the renderer host.
4. Update renderer signatures/cache, coalesce style-change invalidation, and make interaction payload construction emit v2.
5. Add peripheral parity, compatibility, Rust raw-preservation, real browser, and E2E tests; update docs/user docs/changelog; run full web and Rust gates.
6. Rollback: older code skips v2 rendering while preserving records; v1 records remain readable. No data conversion or schema migration is required.

## Risks / Trade-offs

- **Old clients do not render new EPUB ink** → Confirmed tradeoff; records are preserved verbatim by sync/backup, and documentation/release notes call out that v2 reflow ink requires updated clients. v1 records remain visible.
- **Computed style calls per point may be expensive for dense strokes** → Cache computed font sizes per anchor element/document within a resolution pass; add deterministic measurement-count tests and a dense-stroke regression.
- **Range measurement for whitespace/zero-size glyphs can fail** → Keep the existing text -> block -> box -> section fallback and skip only unresolvable points; tests cover zero/empty rects.
- **Text-block em offsets still follow the block origin rather than a specific line** → Points over text use character anchors; block fallback is for non-text/margin gaps and now avoids stretching with paragraph height. If future requirement demands per-line blank-gap anchoring, that would be a separate line-anchor feature.
- **Media box fractions distort when a media element resizes non-uniformly** → This follows the media element's current box and is the intended semantic for box anchors; text anchors remain the primary path over text.
- **Existing v1 strokes still exhibit the original scaling bug** → Document that v1 lacks creation-time scale and is not migrated automatically; users can erase/redraw them, and future editing tools could offer explicit re-anchoring.
- **Browser Range/leading behavior differs across engines** → Resolve by measuring Chromium/WebView with the characterization fixture before coding the vertical origin; encode the measured rule in tests and E2E rather than guessing.
- **Layout may not be settled immediately after a style change** → Use coalesced animation-frame/relocate invalidation and verify with real browser tests; avoid fixed timing sleeps.
- **Older backups containing unknown fields** → Preserve raw JSON; no destructive parse or rewrite on load.

## Open Questions

None. The compatibility direction (v2 preserved and skipped by older clients, no dual-write), the independent `kind: "box"` schema shape, media element list, deterministic performance checks, existing E2E harness placement, no v1 migration UI, and term-document placement are confirmed.

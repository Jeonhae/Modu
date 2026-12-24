# Annotation Tool Cursor Icons — Precision Ink Design

**Date:** 2026-12-24  
**Status:** Approved for implementation planning  
**Superpowers design:** `docs/superpowers/specs/2026-12-24-annotation-tool-cursor-icons-design.md`  
**Normative OpenSpec change:** `openspec/changes/annotation-tool-cursor-icons/` (`proposal.md`, `design.md`, `specs/reader-ink/spec.md`, `tasks.md`)  
**Related historical record (do not edit):** `openspec/changes/archive/**`, `docs/superpowers/specs/2026-12-24-annotation-tool-cursors-design.md`, `docs/superpowers/plans/2026-12-24-annotation-tool-cursors.md`

This document records the approved brainstorming design for replacing the active annotation-tool cursors with Precision Ink outline glyphs derived from the annotation panel's Lucide icons. The OpenSpec change remains the normative contract; this doc is the standalone Superpowers design artifact for planning and implementation. Where this summary and the OpenSpec artifacts differ, fix the documents rather than improvising during implementation.

## Context

`src/features/reader/lib/annotation-tool-cursors.ts` is the single source of truth for the four active-tool cursors: Pen, Eraser, Highlight, and PDF Text. It emits 32×32 inline-SVG data URLs, action-point hotspots, native keyword fallbacks, final CSS cursor strings, and the reflow/PDF/comic tool mappings. All reader surfaces call `annotationToolCursorCss(tool)` and must keep their pointer routing, cursor scope, restoration, and auto-hide behavior unchanged.

The current cursor artwork is bespoke filled shapes: a crosshair-tipped pencil, a solid eraser block, a chisel marker, and a sticky-note mark. The annotation panel (`ReaderAnnotationPanel.tsx`) instead uses Lucide outline icons (`lucide-react` 1.77.0): `Pencil`, `Eraser`, `Highlighter`, and `Type`. The redesign makes the cursor echo the panel motif while staying legible on light, sepia, dark, and image backgrounds at 32×32.

The earlier `annotation-tool-cursors` change and its OpenSpec/historical records describe the old filled cursors and stay untouched as history. This change is `annotation-tool-cursor-icons`.

## Goals and non-goals

**Goals**

- Make each active-tool cursor immediately recognizable as the outline counterpart of its annotation-panel icon.
- Draw unfilled outline glyphs using only ink `#141416`, paper `#f7f7f2`, and accent lime `#c6f135`; lime is reserved for Pen/Eraser/Highlight action-dot cores, and PDF Text uses ink and paper only.
- Keep the 32×32 canvas, fixed hotspots, native fallbacks, resolver API, content-only scope, and every surface's existing cursor lifecycle unchanged.
- Keep cursor payloads inline, dependency-free at runtime, and static (encoded once at module load).

**Non-goals**

- No change to pointer routing, drawing/erasing/selection/note placement, input handling, PDF/comic integration, reflow auto-hide behavior or settings UI, touch behavior, or content-area cursor scope.
- No new preference, precise-crosshair setting, theme-reactive/dynamic cursor generation, persisted data, sync, backup format, or CSP change.
- No runtime rendering of React icon components or loading `lucide-react` into the cursor module.
- No new static cursor assets under `public/`; inline data URLs must keep working in section iframes and shadow roots.

## Approved architecture and approach

### Module and surface contract

- Keep `ANNOTATION_TOOL_CURSORS`, `annotationToolCursorCss`, the mapping helpers, the CSS format (`url("data:image/svg+xml,...") x y, fallback`), 32×32 dimensions, and `encodeURIComponent` unchanged.
- Rename the existing `ANNOTATION_CURSOR_FILL` export to `ANNOTATION_CURSOR_HALO` (same paper color; not a new design-system token). Keep `ANNOTATION_CURSOR_OUTLINE` and `ANNOTATION_CURSOR_ACCENT` (equal to `DEFAULT_ACCENT_COLOR`).
- Interpolate all SVG strokes and fills from `ANNOTATION_CURSOR_HALO`, `ANNOTATION_CURSOR_OUTLINE`, and `ANNOTATION_CURSOR_ACCENT` in the cursor module rather than duplicating literal hex strings.
- Surface modules continue to call the resolver. Do not change `PDFAnnotationLayer.tsx`, `PdfPageCanvas.tsx`, `pdfjs-engine.css`, reflow bridge/surface/engine, or comic interaction code.
- No surface module imports `ANNOTATION_CURSOR_FILL`; only the cursor module, its tests, `vite.config.ts` legal-comment retention, docs/changelog, and this change's artifacts are in scope.

### Chosen geometry route: all precomputed 32×32 path constants

Use precomputed transformed Lucide path data in 32×32 canvas coordinates for all four glyphs. The emitted markup has no `<g>` elements and no path `transform` attributes, `stroke-width` attributes are literally `5` and `2.25`, and paths are direct `<svg>` children. The OpenSpec/test contract still specifies how a hypothetical `<g transform>` route must be validated, and tests must exercise rejection of forbidden transform/group markup with synthetic negative fixtures even though the emitted cursors are precomputed.

Rejected alternatives:

- Keeping source `d` with `<g transform>` groups works but adds group parsing, effective-width scaling, and layout constraints; it is retained only as an allowed fallback contract.
- A mixed route (precomputed regular glyphs plus `<g matrix>` for Eraser) would split the markup model and test paths for no visual gain.
- Runtime rendering of React icon components or importing `lucide-react` into the cursor module would grow startup/runtime dependencies and cannot produce a static standalone image data URL without extra work.

### Free icon source and licensing

- Use the `lucide-react` 1.77.0 source paths for `Pencil`, `Eraser`, `Highlighter`, and `Type` embedded as constants in the cursor module. Do not import `lucide-react` at runtime or add dependencies/assets.
- Lucide is ISC; `Type` derives from Feather under MIT. Preserve the complete `node_modules/lucide-react/LICENSE` text verbatim in a raw legal comment above the path constants:
  - Opening line exactly `/*! lucide-react 1.77.0` (one space between `/*!` and `lucide-react`).
  - The LICENSE text starts on the next line, copied verbatim without per-line `*` prefixes.
  - End with the LICENSE text's final newline immediately followed by `*/`.
  - Include the Lucide ISC copyright (`Copyright (c) 2026 Lucide Icons and Contributors`), the Feather-derived icon list and headings, and the Feather MIT section (`Copyright (c) 2013-present Cole Bemis`).
- Verify the notice by normalizing both the extracted comment and `node_modules/lucide-react/LICENSE` from CRLF to LF, removing the exact prefix `/*! lucide-react 1.77.0\n` from the comment and the final `*/` delimiter, ignoring at most one trailing LF on both sides, and comparing the remaining text character-for-character.
- Vite 8's default minified build sets `output.comments.legal` to `false`. Add `build.rolldownOptions.output.comments = { legal: true }` in `vite.config.ts` alongside the existing `build.rolldownOptions.output.manualChunks(id)` without replacing or altering `manualChunks`. Do not rely on the deprecated `legalComments`, which `comments.legal` overrides.
- If the 700 kB startup budget is exceeded, replace global legal-comment retention with a targeted Vite plugin that injects only the cursor notice into its chunk; do not add a separate notice file.

## Geometry contract

### Source paths and anchors

All four Lucide path sets remain complete and unmodified in geometry: only uniform scaling and translation, except Eraser may rotate/reflect its complete two-path set. Never trim, replace, simplify, or drop any path or detail. Path counts: Pen 2, Eraser 2, Highlight 2, PDF Text 3.

| Tool | Lucide icon | Source anchor → hotspot | Allowed adaptation |
| --- | --- | --- | --- |
| Pen | `Pencil` | Rounded lower-left tip near `(2.0, 21.6)` → `(6, 26)` | Uniform scale/translate only |
| Eraser | `Eraser` | Fixed base-line endpoint `(21, 21)` → `(6, 26)` | Complete two-path set, including mid-body divider; uniform similarity including rotation/reflection |
| Highlight | `Highlighter` | Working-edge vertex `(3, 20)` → `(6, 26)` | Uniform scale/translate only |
| PDF Text | `Type` | Top-left bbox corner `(4, 4)` → `(5, 5)` | Uniform scale/translate only |

Eraser may not rotate/reflect a subset: both Lucide paths and the mid-body divider stay, with the source endpoint exactly mapped to `(6, 26)`. Its direction-cone width at `(21, 21)` is at least `95.77°` (no source point can be simultaneously min-x and max-y under a uniform similarity transform), so align the visible lower-left leading edge by requiring the transformed centerline bbox lower-left `(xmin, ymax)` to stay within 1 canvas px of `(6, 26)` on each axis. The anchor dot must not move; only glyph geometry/transform adapts.

### Size and footprint

- Keep the 32×32 root and `viewBox="0 0 32 32"`.
- Centerline path bbox largest dimension: 20–21 px for Pen/Eraser/Highlight and 20–22 px for PDF Text (measured before stroke width).
- Complete footprint = centerline bbox expanded outward by 2.5 px on all sides, unioned with the action-dot circle bbox `[cx−3, cy−3, cx+3, cy+3]` for Pen/Eraser/Highlight (none for PDF Text).
- The complete footprint must lie inside `[2, 30] × [2, 30]`, leaving at least 2 px transparent margin on every side with no edge clipping.
- Do not use a fragile SVG arc/curve bbox parser in Vitest. Record in a geometry comment above the path constants, per glyph: (a) source icon/file identity and 24×24 anchor mapping to hotspot; (b) implemented uniform similarity transform (`s`, `tx`, `ty`, plus rotation/reflection matrix for Eraser) and finite-decimal rounding precision; (c) centerline bbox `[xmin, ymin, xmax, ymax]` and largest dimension (plus Eraser bbox lower-left and x/y deviations from `(6, 26)`, each ≤1 px); (d) complete footprint bbox as defined above with bounds inside `[2, 30] × [2, 30]`; (e) exact segment/arc/curve extrema computation method and result derived from implemented paths/transform.

### Source fidelity

Verify each glyph's effective geometry (each outline path `d` after any `<g>` effective transform) by inverse-transforming with the recorded uniform similarity back to the 24×24 source frame, and compare to the Lucide 1.77.0 source in the same path count/order:

- Before comparison, expand implicit repeated coordinate pairs after `M`/`m` per SVG path grammar into their implied move/line segments (for example Pencil's `m15 5 4 4`, Highlighter's `m9 11-6 6` and `m22 12-4.6 4.6`, and Eraser's `m5.082 11.09 8.828 8.828` are each a move segment plus a line segment). Do not require implicit shorthand to be preserved.
- Every resulting source segment must correspond one-to-one to an inverse-transformed segment of the same kind (move/line/arc/close), allowing only geometry-preserving command-spelling normalization: relative/absolute forms and collinear `H`/`V`/`L` spellings (rotating/reflecting Eraser turns `M21 21H8` into `V`/`L`/`l` forms).
- Every endpoint, control point, arc radius/rotation, large-arc flag, sweep flag, and close operation must match within the recorded finite-decimal rounding tolerance (at most 0.01 canvas px, equivalent to at most 0.01/s source units). Include both complete Eraser paths and its mid-body divider; reject trimming, replacement, extra segment, dropped path, or any other command change.
- If a `<g transform>` is retained, its outline path `d` attributes must equal the Lucide source paths verbatim and effective geometry is obtained via the group transform. For Eraser reflection, a precomputed reflected path flips arc sweep flags in `d`; a reflecting `<g matrix>` keeps source `d` unchanged and the reflection is accounted for when inverse-transforming and restoring/verifying flags.
- Record source icon/file identity, representation, normalization method, verification method, tolerance, and result in the geometry comment or task 2.1 evidence.

## Rendering contract

- Palette only: ink `#141416` (main glyph stroke, middle action-dot ring), paper `#f7f7f2` (halo, outer action-dot ring), accent lime `#c6f135` (action-dot core only).
- Draw every glyph as two **global** passes over its path set, never interleaved per path:
  1. All paper halo copies first at effective width 5 px.
  2. All ink copies second at effective width 2.25 px.
- Every outline path has `fill="none"`, `stroke-linecap="round"`, `stroke-linejoin="round"`, and only these attributes: `d`, `fill`, `stroke`, `stroke-width`, `stroke-linecap`, `stroke-linejoin`. Paths are direct root children (no `<g>`, no path `transform`) in the chosen precomputed route. The last halo path must appear before the first ink path for every multi-path glyph.
- Do not use gradients, `<filter>`, `<mask>`, `<clipPath>`, `<defs>`, `<text>`, or `<use>`, and no `opacity`/`stroke-opacity`/`fill-opacity`, `style`, `filter`, `mask`, or `clip-path` attributes.
- Pen, Eraser, and Highlight draw three stacked filled circles after all ink paths, in paper → ink → lime order, with `stroke="none"`, canvas `cx=hotspot.x`, `cy=hotspot.y` at `(6, 26)`:
  1. paper outer `r=3.0`;
  2. ink middle `r=2.2`;
  3. lime core `r=1.3`.
- Action-dot circles are the only filled elements, use only attributes `cx`, `cy`, `r`, `fill`, `stroke`, are direct children of the `<svg>` root with no transform-carrying ancestor, have `fill` equal to `ANNOTATION_CURSOR_HALO`, `ANNOTATION_CURSOR_OUTLINE`, and `ANNOTATION_CURSOR_ACCENT` respectively, and stay within `[2, 30] × [2, 30]`.
- PDF Text contains no circles, no action dot, no accent/lime color, and no `#c6f135`; its dot-free outline `T` uses ink and paper only.
- The 5 px halo behind the 2.25 px ink gives a light outer edge that blends on light paper and lifts the dark outline on dark/image pages while keeping the interior unfilled so upcoming text stays visible.

## Testing contract

Update `tests/annotation-tool-cursors.test.ts` while keeping existing validity, hotspot, fallback, mapping, size, and encoding assertions. Tests must assert:

- Four valid 32×32 encoded data URLs with explicit dimensions, no raw `#` in the CSS/data URL; decoded SVGs use `#141416` and `#f7f7f2`, and Pen/Eraser/Highlight also use `#c6f135`, while PDF Text contains neither `#c6f135` nor any lime/accent color.
- Exact element/attribute allowlist: only `<svg>` root (attributes limited to `xmlns`, `width`, `height`, `viewBox`), optional `<g>` groups (only valid `transform`; at most two; containing only outline paths), outline `<path>` elements, and action-dot `<circle>` elements; no forbidden elements/attributes/styles.
- Halo effective width 5 before ink effective width 2.25; with no transform literal widths `5` and `2.25`; if a `<g transform>` is retained, valid transform grammar only (`translate(tx ty) scale(s)` with finite tx/ty and positive uniform s, or `matrix(a b c d e f)` with finite parameters defining `s = sqrt(a²+b²) > 0`, `a²+b² = c²+d² = s²`, `ac+bd = 0` within tolerance), effective width = attribute × s, Pen/Highlighter/PDF Text only `matrix(s 0 0 s tx ty)` with s>0, only Eraser may rotate/reflect via matrix (`det = ±s²`; do not require `a>0` or `det>0` for Eraser), and reject any other transform syntax.
- Exact path counts per pass 2/2/2/3 and total outline paths 4/4/4/6; exact circle counts 3/3/3/0; all outline paths have `fill="none"` and ink/paper stroke per pass; paired halo/ink paths have identical `d` and identical effective transforms; global halo-before-ink order; circles appear after all ink paths/groups.
- If groups are present: either one `<g>` containing all outline paths of both passes in global pass order, or two `<g>` groups where first contains only all halo paths and second only all ink paths with identical effective transforms, no outline path outside/mixed; with no `<g>`, all outline paths are direct root children; circles always direct root children after paths/groups.
- Lime appears only on the lime action-dot circle for Pen/Eraser/Highlight and nowhere in PDF Text; action-dot circles have exact radii 3.0/2.2/1.3, exact order/colors, `stroke="none"`, `cx`/`cy` equal to hotspot, and no transform-carrying ancestor.
- Assert exported constants: `ANNOTATION_CURSOR_HALO` = `#f7f7f2`, `ANNOTATION_CURSOR_OUTLINE` = `#141416`, `ANNOTATION_CURSOR_ACCENT` equals `DEFAULT_ACCENT_COLOR`; replace the old all-tools `expect(svg).toContain(DEFAULT_ACCENT_COLOR)` assertion with the per-tool check.
- In addition to emitted cursors, exercise transform/group validation helpers against synthetic negative markup rejecting malformed/forbidden transform syntax, non-uniform scaling, rotated/reflected matrices on Pen/Highlighter/PDF Text, invalid scale/orthogonality/determinant parameters, extra transform concatenation, and malformed group layouts (more than two groups, wrong halo/ink membership/order, paths outside/mixed between groups, non-path group children, extra group attributes, different effective transforms on two groups, action-dot circle with transform-carrying ancestor), proving rejection guards even when emitted cursors are precomputed direct paths without `<g>`.

Test-first sequence (task 1.1): first rename the constant and update existing test interpolation imports, then update tests for the Precision Ink contract. Verify the new visual assertions fail against the current filled glyphs for the expected reason while mapping/fallback assertions still pass. Do not weaken, delete, or loosen existing assertions to make tests pass; fix implementation code if a test fails. Existing surface cursor tests compare against `annotationToolCursorCss(...)` and stay unchanged.

## Documentation contract

Update these seven cursor docs consistently with the implementation:

- `docs/reader.md`, `docs/annotations.md`, and the unreleased `CHANGELOG.md` entry: technical Precision Ink scheme — unfilled panel-aligned outline glyphs in ink/paper/lime (PDF Text ink/paper only, no lime), all 5 px halo paths behind all 2.25 px ink paths, ~6 px three-ring lime action dots in paper → ink → lime order for Pen/Eraser/Highlight, dot-free PDF Text `T`, unchanged hotspots/fallbacks/scope/lifecycle/auto-hide, and existing 32×32 Windows limitation.
- `docs/modules.md`: update module-summary parenthetical to mention the Precision Ink inline-SVG cursor definitions without duplicating details. After the `pnpm build` measurement in task 1.2 or 2.1, record the observed uncompressed startup JS size and re-check the startup-budget paragraph's approximate startup JS size against it. If the observed value differs by more than 10 kB from the documented approximation, update the approximation to the observed size rounded to the nearest 10 kB (noting legal-comment retention where helpful); differences of 10 kB or less may keep the existing approximation. `scripts/check-startup-bundle.mjs` still guards the 700 kB budget.
- `docs/user/highlights-and-notes.md` and `docs/user/annotate-pdfs.md`: describe only visible appearance — panel-aligned outline glyphs in the ink/paper/lime palette, a light halo behind the dark outline, a small lime action dot for Pen/Eraser/Highlight, and a plain ink/paper-only PDF Text `T` with no lime or action dot — without pixel-level stroke widths, radii, or canvas measurements; keep behavior, fallback, scope, and 32×32 limitation notes.
- `docs/testing-e2e.md` manual checklist rows 1–2: describe panel-aligned outline glyphs, halo, action-dot proportions, eraser leading-edge alignment (its anchor dot on the visible lower-left leading edge and recorded centerline bbox lower-left within 1 px of `(6, 26)` on each axis), and highlighter occlusion for both PDF Highlight and reflowable/RSS Highlighter over long English/CJK/RTL lines. In row 1 retain hotspot/action-coordinate agreement, light/sepia/dark themes, light/dark page-image backgrounds, and 100%/150%/200% scaling legibility; confirm PDF Text is a plain ink/paper-only `T` with no lime or action dot, every glyph's halo/action dot stays fully inside 32×32 without clipping and with transparent margin, and each glyph reads proportionate to its panel icon (fills most of the canvas without crowding/tiny look, visible transparent margin). Keep rows 1–2 appearance wording qualitative: never write exact 5 px/2.25 px/~6 px measurements there (tests and geometry evidence assert those); only 32×32 containment/transparent margin, Eraser 1 px bbox/anchor tolerance, hotspot/action-coordinate agreement, and fallback keywords remain numeric checks. Leave rows 3–6 behavior wording intact.
- Update the stale non-checklist reflow tool-switching item 3 in `docs/testing-e2e.md` and the reflow cursor paragraph in `docs/reader.md`; verify the seven updated docs no longer describe old glyph art (for example “two-tone”, “Pen crosshair center”, “Highlight chisel edge”, or a “sticky-note mark”), while retaining legitimate `crosshair`/`copy` fallback keywords and no-precise-crosshair preference/setting statements.
- Do not edit archived `openspec/changes/archive/**`, historical `docs/superpowers/**`, or unrelated historical docs while checking.

## Verification and integration

- Follow the OpenSpec tasks: 1.1 rename + test contract (expected red), 1.2 paths, legal notice, build config + focused tests, 1.3 docs, 2.1 full gates and evidence, 2.2 manual Windows/WebView2 verification.
- Task 2.1 runs the full repository gates in `AGENTS.md` order: `cargo fmt --check`; `cargo clippy --all-features --all-targets -- -D warnings`; `cargo test --workspace --lib --tests`; `pnpm install --frozen-lockfile`; `pnpm typecheck`; `pnpm check:design`; `pnpm test`; `pnpm build`. If `dist/` is absent in a fresh checkout, run a preliminary `pnpm build` before clippy (the `e2e` feature embeds `dist/`) and still finish with the full ordered gate run.
- Build/legal verification: confirm the built asset/chunk containing `annotation-tool-cursors.ts` preserves the notice block with exact ISC/MIT copyright lines, original headings `The following Lucide icons are derived from the Feather project:` and `The MIT License (MIT) (for the icons listed above)`, contiguous Feather-list segment `triangle, tv, type, upload`, and permission-body key sentences `Permission to use, copy, modify, and/or distribute this software` and `Permission is hereby granted, free of charge`; record that asset filename and read `dist/index.html`'s preload list to confirm no reader or heavy engine became a startup dependency.
- Legal-notice scan evidence: scan `dist/assets/*.js`; count each comment block containing `@license` or `/*!` as one preserved legal notice; record total notice count, uncompressed UTF-8 byte size of those comment blocks, groups of identical LF-normalized comment text appearing at least twice with copies/extra-copy count/bytes, and scanned asset filenames. Evidence only; it does not replace the 700 kB startup-budget check.
- Geometry/evidence verification: confirm the geometry comment records all fields in the Geometry contract; confirm longest centerline dimension ranges, Eraser bbox deviations ≤1 px, footprint within `[2, 30] × [2, 30]`, exact-extrema method/results, and that recorded numbers match implemented transforms. Confirm source fidelity per the Geometry contract, including implicit-pair expansion, command normalization, full Eraser paths/divider, flags/tolerance, and representation/normalization/verification records.
- Validator negative fixtures: confirm the explicit negative fixtures reject the forbidden transform/group cases listed above, independent of whether emitted cursors use `<g>`.
- Notice check is one-time verification; any future build/minifier or legal-comment configuration change must re-verify the preserved cursor notice.
- Baseline/diff scope: before starting task 1.1, record the commit or working-tree baseline including any pre-existing dirty paths/state. In task 2.1 re-check the full implementation diff against that baseline (`git diff --name-only <base>` covering tasks 1.1–1.3 plus uncommitted changes, excluding recorded pre-existing dirty changes) contains no changes outside the cursor module, cursor tests, `vite.config.ts` (only `build.rolldownOptions.output.comments`/targeted cursor-notice plugin), docs/changelog, and this change's artifacts. Do not require the pre-existing dirty working tree to become clean; never stage or commit unrelated local changes.
- Manual verification remains evidence-only. On Windows/WebView2, verify updated glyphs across reflowable formats/RSS, PDFs, CBZ/CBR comics (Paged/Scroll), light/sepia/dark themes, light/dark page images, 100%/150%/200% scaling: match panel outline motif/colors (PDF Text ink/paper only, no action dot), halo/outline/three-ring action dot clarity and proportion, 32×32 containment/transparent margin, Pen/Eraser/Highlight action-point and PDF Text anchor agreement with click/draw coordinates, Eraser anchor alignment with recorded bbox within 1 px each axis, Highlighter minimal occlusion over English/CJK/RTL lines, and fallbacks `crosshair`/`crosshair`/`text`/`copy`. Record commit SHA, app version/build type, Windows/WebView2 version, scaling, themes, fixtures, tester/date, and pass/fail evidence in `docs/testing-e2e.md`; mark rows 5–6 blocked on a release-only build and never mark unobserved rows passed.

## Risks and rollback

- **Lucide line faint on busy images** → double-stroke halo, ink stroke, and round caps/joins; tests and manual checklist verify colors/strokes/order/legibility.
- **Action dot ring legibility** → chosen radii 3.0/2.2/1.3 give distinct paper/ink/lime layers; tests assert exact circles/radii/order and manual checks verify at 100% scaling.
- **Eraser alignment** → complete two-path set only, fixed endpoint map, bbox tolerance ≤1 px; never trim or move hotspot.
- **Highlighter occlusion/footprint** → compact unfilled glyph above/right of working edge; verify across PDF and reflowable/RSS long lines.
- **PDF Text anchor without accent** → plain ink/paper `T` top-left at `(5, 5)`; verify note placement against anchor.
- **Legal notice/startup budget** → complete verbatim notice in raw `/*! */` comment, `output.comments = { legal: true }`, scan evidence, 700 kB budget with targeted plugin fallback only if exceeded; update `docs/modules.md` approximation if >10 kB away.
- **Preserving dirty worktree** → baseline record + diff audit; no stash, no unrelated staging/commits.

No persisted data, settings, annotation, or sync migration is required. Reverting the cursor module, its tests, `vite.config.ts` legal-comment configuration (or targeted plugin), and the updated docs restores the previous filled cursors completely. Manual Windows/WebView2 checklist rows remain unpassed until observed and recorded.

# Design

## Context

See `proposal.md` for motivation. `src/features/reader/lib/annotation-tool-cursors.ts` is already the single source of truth for the four active-tool cursors: it produces 32×32 inline-SVG data URLs, hotspots, native fallbacks, final CSS cursor values, and the reflow/PDF/comic tool mappings. All reader surfaces consume `annotationToolCursorCss(tool)` without building cursor strings locally, so their pointer routing, scope, restoration, and auto-hide behavior are independent of the glyph artwork.

The annotation panel (`ReaderAnnotationPanel.tsx`) uses Lucide outline icons (`lucide-react` 1.77.0): `Pencil` for Pen, `Eraser` for Eraser, `Highlighter` for Highlight, and `Type` for PDF Text. Lucide icons are 24×24 `fill="none"` paths with a 2px round-cap/round-join stroke. The current cursor glyphs are bespoke filled/illustrated shapes that do not share this visual language.

The agreed direction is **Precision Ink**: cursor-adapted Lucide geometry drawn in the existing ink/paper/lime cursor palette, with a double-stroke contrast halo and a concentric hotspot dot. It keeps the panel-icon motif recognisable without naively scaling 16px panel icons or introducing another icon library.

## Goals / Non-Goals

**Goals:**

- Make each active-tool cursor immediately recognizable as the cursor counterpart of its annotation-panel icon.
- Keep the glyph legible on light, sepia, dark, and image page backgrounds without filling the interior or hiding upcoming text.
- Use only the existing cursor palette — ink (`#141416`), paper (`#f7f7f2`), and accent lime (`#c6f135`); lime is reserved for the action-dot core on Pen, Eraser, and Highlight, and PDF Text uses ink and paper only. Add no gradients, shadows, translucency, or extra decoration.
- Preserve the 32×32 canvas, fixed hotspots, native fallbacks, resolver API, and every surface's existing cursor lifecycle.
- Keep cursor payloads inline, dependency-free at runtime, and as small as practical.

**Non-Goals:**

- No change to pointer routing, drawing/erasing/selection/note placement, PDF/comic integration, reflow auto-hide behavior or settings UI, touch behavior, or content-area cursor scope.
- No new preference, precise-crosshair setting, theme-reactive/dynamic cursor generation, persisted data, sync, or CSP change.
- No runtime rendering of React icon components or loading of `lucide-react` into the cursor module.
- No new static cursor assets in `public/` (inline data URLs must continue to work in section iframes and shadow roots).

## Decisions

### Free icon source: keep Lucide's panel geometry

Use the `lucide-react` 1.77.0 source paths for `Pencil`, `Eraser`, `Highlighter`, and `Type`, embedded as constants in `annotation-tool-cursors.ts` inside the existing 32×32 SVG root. Do not import `lucide-react` or render React components for the cursor: an image cursor must be a standalone SVG data URL, a runtime dependency would grow the cursor path and startup chunk, and the geometry is fixed.

Lucide is free for commercial use under the ISC licence (preserve the copyright and permission notice), and `Type` derives from Feather under the MIT licence. No paid icons, new packages, or downloaded assets are required. Other free libraries were reviewed and rejected for this change:

| Library | Licence | Why not selected |
| --- | --- | --- |
| **Lucide** | ISC; `Type` derives from Feather MIT | Already used by the annotation panel; exact `Pencil`/`Eraser`/`Highlighter`/`Type` glyphs; 24×24 unfilled round-cap outline style is the natural cursor source. **Selected.** |
| Tabler Icons | MIT | Strong outline set, but not the panel's icon family; switching would expand scope to the panel or create a visual mismatch. |
| Phosphor Icons | MIT (open-source core) | More rounded and available in several weights, but also outside the current panel dependency and would require matching panel changes. |
| Material Symbols | Apache-2.0 | Complete set, but heavier and more solid-looking than the existing thin panel outlines; adds a licence notice and dependency for no visual match. |
| Bootstrap Icons | MIT | Designed on a 16×16 filled-path grid; direct scaling to a 32×32 outline cursor is less natural. |
| Font Awesome Free | CC BY 4.0 icons; many Regular styles Pro | Requires attribution and leans solid; poor fit for a three-tone outline cursor. |

Add a source comment above the path constants using legal-comment syntax (`/*! ... */` or `/** ... @license ... */`) containing the complete Lucide ISC licence text with its copyright line (`Copyright (c) 2026 Lucide Icons and Contributors`) and the complete Feather MIT licence text with its copyright line (`Copyright (c) 2013-present Cole Bemis`) for `Type`, copied from `node_modules/lucide-react/LICENSE` and referencing `lucide-react` 1.77.0. Do not replace the notices with a one-line attribution. Vite 8's default minified build sets `output.comments.legal` to `false`, so configure `build.rolldownOptions.output.comments = { legal: true }` (not the deprecated `legalComments`, which `comments.legal` overrides) to keep inline legal comments rather than adding a separate notice file; after `pnpm build`, verify both copyright lines and licence keywords are present in `dist/assets/*.js`. Global legal-comment retention preserves every module's `@license` or `/*!` comment without deduplication, including the many `lucide-react` icon headers, so also inspect `dist/assets/*.js` and record the observed duplicate third-party notice count and size in verification evidence; global retention is accepted as long as the uncompressed startup JS stays within its 700 kB budget. Only if that 700 kB budget is exceeded, replace global retention with a targeted Vite plugin that injects only the cursor notice into its chunk rather than adding a separate notice file. Do not add a dependency or runtime fetch.

### Precision Ink geometry and optical sizing

Keep the existing 32×32 transparent canvas and `viewBox="0 0 32 32"`. Fit each 24×24 path set so its path bounding box's largest dimension is roughly 20–21px for Pen/Eraser/Highlight and 20–22px for PDF Text, measured on the path centerline before stroke width; the other dimension follows the geometry. The final footprint including the 5px halo and action dot SHALL lie within `[2, 30] × [2, 30]`, leaving at least 2px of transparent margin on every side of the 32×32 canvas. Because the fixed `(6, 26)` and `(5, 5)` anchors deduct the 2.5px halo radius and 2px margin, the maximum path extent from the anchor is about 21.5px for Pen/Eraser/Highlight and 22.5px for PDF Text. Do not mechanically scale the 16px panel rendering: translate and scale each set so the tool's action point lands on its existing hotspot. Prefer precomputed path data in 32×32 coordinates; if a `<g transform="translate(...) scale(...)">` is retained instead, divide both stroke widths by the transform scale so the rendered widths stay 5px and 2.25px. The generated data URL stays static and encoded once at module load.

| Tool | Panel icon | Source anchor → hotspot | Cursor glyph / allowed adaptation | Action marker | Fallback |
| --- | --- | --- | --- | --- | --- |
| Pen | `Pencil` | Rounded lower-left tip corner near `(2.0, 21.6)` in the 24×24 source → `(6, 26)` | 45° outline pencil; body extends up/right, retaining the tail divider but dropping unnecessary detail | ~6px three-circle action dot centered at the tip | `crosshair` |
| Eraser | `Eraser` | Cursor-adapted lower-left leading corner → `(6, 26)`; the original path's lower-left extremes are diagonal and cannot serve as a single anchor, so rotation/reflection and/or trimming that keeps the Lucide eraser motif is allowed to make a visible leading corner the unique lower-left extreme | Slanted outline eraser; keep the mid-body divider | ~6px three-circle action dot at the leading corner | `crosshair` |
| Highlight | `Highlighter` | Lower-left working-edge vertex `(3, 20)` in the 24×24 source → `(6, 26)` | Compact outline highlighter with its body above/right of the text line | ~6px three-circle action dot at the working edge | `text` |
| PDF Text | `Type` | Top-left bounding-box corner `(4, 4)` of the `T` → `(5, 5)` | Plain outline `T` | None | `copy` |

Hotspots remain the fixed values above; any visual alignment nudge or Eraser adaptation is applied to the glyph geometry/transform, not to the hotspot/fallback contract. Verify after each transform that the glyph paths, 5px halo, and action dot all stay within `[2, 30] × [2, 30]`; record each glyph's final source anchor/transform, path-centerline bounding box, and maximum footprint including the 5px halo in a comment above the path constants in `annotation-tool-cursors.ts`.

### Three-colour palette and double-stroke halo

Use only this cursor palette:

| Token / role | Colour | Use |
| --- | --- | --- |
| Ink outline (app dark base) | `#141416` | Main glyph stroke, middle action-dot ring |
| Paper halo (existing cursor constant) | `#f7f7f2` | Wide outer glyph halo, outer action-dot ring |
| Accent lime (`DEFAULT_ACCENT_COLOR`) | `#c6f135` | Action-dot core only; the single saturated element |

`#f7f7f2` is the renamed existing `ANNOTATION_CURSOR_FILL` constant (`ANNOTATION_CURSOR_HALO`), not a separate design-system token; `#141416` is the app dark base and `#c6f135` comes from `DEFAULT_ACCENT_COLOR`. Pen, Eraser, and Highlight use all three colours (lime only as the action-dot core); PDF Text uses ink and paper only, with no lime.

Render the whole glyph as two passes over its path set, with every path copy using `fill="none"`, `stroke-linecap="round"`, and `stroke-linejoin="round"`:

1. First output the wider light halo copy of **every** path in the icon — `ANNOTATION_CURSOR_HALO` (`#f7f7f2`, replacing the old fill constant) at 5px stroke width.
2. Then output the thinner dark ink copy of **every** path in the icon — `ANNOTATION_CURSOR_OUTLINE` (`#141416`) at 2.25px stroke width.

Do not interleave halo and ink per path: Pencil, Eraser, and Highlighter each have two paths and Type has three; paths cross or meet, so a later path's halo would paint over an earlier path's ink if the passes were interleaved. Precompute the transformed path data into 32×32 canvas coordinates so `stroke-width="5"` and `stroke-width="2.25"` are literal canvas pixels; any retained `<g transform>` SHALL compensate stroke widths by the inverse scale and be verified in tests.

The 2.25px ink stroke gives the 32px cursor enough weight while keeping the Lucide line character; the 5px paper halo creates a light outer edge around it. On light paper the halo blends in and leaves a clean ink outline; on dark pages and images the halo lifts the outline off the background. The unfilled interior avoids covering page text or reading as a white sticker. Duplicating the path is simpler and more portable than SVG filters or `paint-order` tricks, which may rasterize inconsistently in cursor images.

Rejected alternatives: raw Lucide strokes without a halo (too thin/faint at 32px on varied page backgrounds), solid white-filled outlines (occludes text and looks like a system sticker), simple scaling of panel icons without hotspot alignment, and the current filled illustrations (disconnected from the panel). Theme-reactive SVG colours were rejected because external cursor images cannot resolve document CSS variables and would need regeneration on theme changes.

### Concentric lime action dots for Pen, Eraser, and Highlight

Replace the old crosshair and interior accent shapes with one concentric dot centred on the hotspot for Pen, Eraser, and Highlight. Draw it after all ink paths so it sits on top, using three stacked filled circles in this order with `stroke="none"` and canvas coordinates `cx=hotspot.x`, `cy=hotspot.y` outside any glyph transform:

1. Paper outer circle: radius `3.0` (`#f7f7f2`) — ~6px total diameter.
2. Ink middle ring: radius `2.2` (`#141416`).
3. Lime core: radius `1.3` (`#c6f135`, the accent colour token used by the cursor module).

The ink and paper rings keep the lime core visible on both light and dark backgrounds, while the lime core marks exactly where the tool draws, erases, or selects. It is the only saturated colour in these three cursors. PDF Text keeps no dot: a text note is anchored from its top-left corner rather than dragged along a point, and the panel's `Type` icon is purely typographic. Its outline `T` alone marks the anchor at `(5, 5)`.

### Rationale from comparable tools and platform guidance

- **Desktop pointer standards:** Windows and macOS pointers rely on a contrasting outer edge around a dark body so they remain visible on changing backgrounds, and custom cursors are designed on a small pixel grid (commonly 32×32) with a keyword fallback. The paper halo/ink stroke pair and the mandatory native fallback follow that practice.
- **Precision drawing tools:** Excalidraw, Zotero, draw.io, and note/PDF apps commonly use crosshairs or small dots for drawing tools because they avoid covering content; users also complain when crosshairs are too large or cursors disappear against light or dark pages. The compact unfilled glyph plus the small hotspot dot aims for that precision without a full-page crosshair.
- **Annotation-panel consistency:** Note and PDF tools consistently use outline pencil, eraser, highlighter, and `T` metaphors in their panels, while their page cursors often do not echo them. Matching the panel motif gives immediate tool recognition; the Precision Ink adjustments make it work as a 32×32 cursor rather than a scaled-down panel icon.

### Module and surface contract

Keep `ANNOTATION_TOOL_CURSORS`, `annotationToolCursorCss`, the mapping helpers, CSS string format (`url("data:image/svg+xml,...") x y, fallback`), 32×32 dimensions, and `encodeURIComponent` encoding unchanged. The fill constant is renamed to `ANNOTATION_CURSOR_HALO`; no surface module imports it, so only the cursor module, its tests, and the legal-comment retention setup in `vite.config.ts` (`build.rolldownOptions.output.comments`, or a targeted cursor-notice plugin if the 700 kB startup budget is exceeded) need updating. Surface modules continue to call the resolver, so no changes are needed in `PDFAnnotationLayer.tsx`, `PdfPageCanvas.tsx`, `pdfjs-engine.css`, reflow bridge/surface/engine, or comic interaction code.

Update `tests/annotation-tool-cursors.test.ts` to assert the new Precision Ink visual contract while keeping the existing validity, hotspot, fallback, mapping, size, and encoding assertions: all four data URLs encode valid 32×32 SVGs with explicit dimensions and contain no raw `#` in the encoded CSS/data URL (the decoded SVG uses the hex colours `#141416`, `#f7f7f2`, and `#c6f135`); every glyph includes both `ANNOTATION_CURSOR_HALO` (`#f7f7f2`) and `ANNOTATION_CURSOR_OUTLINE` (`#141416`) on `fill="none"` outline paths with round caps/joins, no gradients/filters, and halo stroke width 5 drawn before ink stroke width 2.25 (effective canvas pixels if a scaled group is used); assert that each glyph's halo pass and ink pass have the same number of paths in the same order with identical `d` attributes, and that the global pass order puts the last halo path before the first ink path for every multi-path glyph; every outline path's `stroke` is only `ANNOTATION_CURSOR_HALO` or `ANNOTATION_CURSOR_OUTLINE`; lime appears only on the lime action-dot circle for Pen/Eraser/Highlight and nowhere in PDF Text; action-dot circles are the only filled elements, use `stroke="none"`, have `cx`/`cy` equal to their hotspot, and appear after all ink paths in paper → ink → lime order; Pen/Eraser/Highlight contain the three stacked action-dot circles — paper r=3.0, ink r=2.2, lime r=1.3 — and include the lime accent `ANNOTATION_CURSOR_ACCENT` (still equal to `DEFAULT_ACCENT_COLOR`), with the outer circle staying within `[2, 30] × [2, 30]`; PDF Text contains no accent colour and no action dot, using ink and paper only; all hotspots and fallbacks remain unchanged and within bounds. Explicitly replace the old all-tools assertion that every SVG contains `DEFAULT_ACCENT_COLOR` with this per-tool check. Do not add a fragile SVG arc/curve bbox parser test in Vitest; the complex glyph boundary calculation is evidenced by the recorded geometry comment above the path constants and the manual checklist. Existing surface cursor tests compare against `annotationToolCursorCss(...)`, so they continue to cover lifecycle behavior without edits.

### Documentation and verification

Describe the technical Precision Ink cursor scheme — unfilled panel-aligned outline glyphs in the ink/paper/lime palette (PDF Text uses ink and paper only, no lime), all 5px halo paths behind all 2.25px ink paths, the ~6px three-ring lime action dot in paper → ink → lime order, and dot-free PDF Text `T` — in `docs/reader.md`, `docs/annotations.md`, and the unreleased `CHANGELOG.md` entry, while keeping the existing behavior, fallbacks, content scope, and 32×32 accessibility limitation notes; update only the module-summary parenthetical in `docs/modules.md` to mention the Precision Ink inline-SVG cursor definitions without duplicating details. In the user-facing guides `docs/user/highlights-and-notes.md` and `docs/user/annotate-pdfs.md`, describe only the visible appearance — panel-aligned outline glyphs in the ink/paper/lime palette, a light halo behind the dark outline, a small lime action dot for Pen/Eraser/Highlight, and a plain PDF Text `T` with no dot — without pixel-level stroke widths, radii, or canvas measurements, while keeping their behavior, fallback, scope, and 32×32 limitation notes. Update `docs/testing-e2e.md` checklist rows 1–2 to ask for the panel-aligned outline glyphs, halo, action-dot proportions, eraser leading-corner alignment, and highlighter occlusion check; in row 1 retain the existing hotspot/action-coordinate agreement and light/sepia/dark background and 100%/150%/200% scaling legibility checks, and confirm PDF Text shows only the ink/paper plain outline `T` with no lime or action dot and that every glyph's halo and action dot stay fully inside the 32×32 canvas without edge clipping and with transparent margin; keep checklist rows 3–6 behavior wording intact. Also update the stale non-checklist cursor description in `docs/testing-e2e.md` reflow tool-switching item 3 and the reflow cursor paragraph in `docs/reader.md`, and verify that the seven updated cursor docs (`docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, and `CHANGELOG.md`) no longer describe the old glyph art (for example “two-tone”, “Pen crosshair center”, “Highlight chisel edge”, or a “sticky-note mark”), while retaining legitimate `crosshair`/`copy` fallback keywords and the no-precise-crosshair preference/setting statements; do not edit archived `openspec/changes/archive/**`, historical `docs/superpowers/**`, or unrelated historical docs while checking. Manual verification remains evidence-only: keep the archived `annotation-tool-cursors` record intact, record new evidence only in `docs/testing-e2e.md`, and do not claim the existing NOT EXECUTED rows or blocked rows 5–6 passed without observing them on Windows/WebView2.

## Risks / Trade-offs

- **Lucide line still faint on busy page images** → Every glyph includes the 5px paper halo, 2.25px ink stroke, and round caps/joins; tests assert the colours, stroke attributes, drawing order, and unfilled rendering, and the manual checklist checks light/sepia/dark/image backgrounds and 100%/150%/200% scaling. Tuning those values later requires updating tests and this design, but never the hotspots or resolver API.
- **Action dot has only an ~0.8–0.9px ring at 100% scaling** → The chosen radii (`3.0`/`2.2`/`1.3`) keep the dot compact at ~6px while retaining distinct paper, ink, and lime layers; tests assert all three circles centred on the hotspot with the exact radii, and manual verification checks legibility at 100% scaling. Lime appears only in the small core so it does not dominate the glyph on bright pages.
- **Eraser leading-corner alignment is visually ambiguous** → Allow rotation/reflection and/or trimming of the Lucide eraser motif so a visible leading corner is the glyph's unique lower-left extreme at `(6, 26)` while the footprint including halo and dot stays inside `[2, 30] × [2, 30]`; record the adapted transform and verify click/drag coordinates agree with the visible corner during manual verification. Adjust glyph geometry only, never the fixed hotspot.
- **Highlighter occlusion or oversized footprint** → Scale/place the highlighter body above and to the right of the lower-left working edge, keep the glyph compact and unfilled, and verify long English/CJK/RTL selection on white, sepia, and dark pages.
- **PDF Text anchor with no accent dot** → Keep the `T`'s top-left at `(5, 5)` and verify note placement agrees with that anchor; the removed sticky-note/accent styling matches the panel's `Type` icon.
- **Old test assertions encode bespoke shapes** → Update only the visual assertions in `tests/annotation-tool-cursors.test.ts`; do not weaken validity, hotspot, fallback, mapping, or surface lifecycle assertions, and do not touch behavioral tests that already compare against the shared resolver.
- **Licence obligations for copied geometry** → Include the complete Lucide ISC and Feather MIT licence texts with copyright lines in a legal-comment block, configure `build.rolldownOptions.output.comments = { legal: true }` to keep inline legal comments through Vite 8's minified build (not the deprecated `legalComments`), and verify `dist/assets/*.js` contains the copyright lines and licence keywords after `pnpm build` rather than adding a notice file. Global retention keeps per-module third-party legal headers without deduplication (notably many `lucide-react` icon headers), which is accepted while the uncompressed startup JS stays within its 700 kB budget; record the observed duplicate-header count and size in verification evidence. Only if that 700 kB budget is exceeded, replace global retention with a targeted Vite plugin that injects only the cursor notice into its chunk rather than adding a separate notice file. No dependency or asset changes are needed.
- **Windows high-contrast/large-pointer users** → Existing limitation remains documented and unchanged: custom 32×32 cursors do not follow Windows pointer schemes; native keyword fallbacks remain the accessible fallback.

## Migration Plan

No persisted data, settings, annotation, or sync migration is required. Reverting the cursor module, its test updates, the `vite.config.ts` legal-comment configuration (or targeted cursor-notice plugin), and documentation restores the previous artwork completely. The implementation updates docs and the manual checklist alongside the glyph change, verifies `tests/annotation-tool-cursors.test.ts` plus the focused reflow/PDF/comic cursor tests and the project gates, and leaves the Windows/WebView2 checklist rows unpassed until someone runs and records the actual observation.

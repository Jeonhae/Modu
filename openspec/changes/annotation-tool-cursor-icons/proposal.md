# Proposal

## Why

Active annotation tools currently show bespoke, filled cursor glyphs — a crosshair-tipped pencil, a solid eraser block, a chisel marker, and a sticky-note mark — that do not match the outline icons used for the same tools in the annotation panel. Readers see two different visual languages for one tool set. The cursors should echo the panel's icon outlines while remaining clearly legible at 32×32 on light, sepia, dark, and image backgrounds.

## What Changes

- Redesign the four shared cursor glyphs — Pen, Eraser, Highlight, and PDF Text — as cursor-adapted outline versions of their annotation panel icons.
- Draw each glyph as unfilled outline strokes using only the existing ink/paper/lime cursor palette — ink `#141416`, paper `#f7f7f2`, and accent lime `#c6f135` — with a wide light outer halo behind a thinner dark inner line, so the icon reads on any page background without filling over page text. Lime is reserved for the action-dot core on Pen, Eraser, and Highlight.
- Give Pen, Eraser, and Highlight a compact concentric lime action dot at the hotspot, ringed in dark and light; give PDF Text a plain outline `T` anchored at its top-left corner using only ink and paper, with no lime or accent dot.
- Keep the 32×32 SVG data-URL format, existing hotspots (`(6, 26)` for Pen/Eraser/Highlight and `(5, 5)` for PDF Text), native keyword fallbacks (`crosshair`/`crosshair`/`text`/`copy`), tool mappings, content-only scope, tool-switch/exit/load/eviction restoration, reflow auto-hide, and the absence of a precise-crosshair preference unchanged.
- Keep the free, open-source Lucide geometry embedded in the shared cursor module with the complete `node_modules/lucide-react/LICENSE` text copied verbatim (Lucide ISC, the Feather-derived icon list, and Feather MIT, with their copyright lines); do not render lucide icons at runtime or add dependencies, assets, preferences, persistence, sync, or CSP changes.
- Update cursor tests and documentation, including the manual Windows/WebView2 checklist and user-facing cursor notes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `reader-ink`: Active annotation tool cursor glyphs on book content adopt the annotation panel's outline icon style with a contrast halo and lime action dots; hotspots, fallbacks, scope, and lifecycle behavior remain unchanged.

## Impact

Affected frontend code: `src/features/reader/lib/annotation-tool-cursors.ts` and `vite.config.ts` (only legal-comment retention via `build.rolldownOptions.output.comments`, or a targeted cursor-notice plugin if the 700 kB startup budget is exceeded); cursor tests under `tests/`; documentation in `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, and `CHANGELOG.md`.

No interaction routing, annotation data, input handling, Rust/backend, dependency, CSP, persisted/settings schema, or sync/backup format changes. Touch behavior has no cursor and is unchanged.

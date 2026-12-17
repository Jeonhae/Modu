# Reader Scrollbar Gutter Design

Date: 2026-12-17

Status: Approved design, ready for implementation planning

OpenSpec change: `openspec/changes/reader-scrollbar-gutter/`

The normative product behavior, proposal, and task breakdown live in the OpenSpec change:

- `openspec/changes/reader-scrollbar-gutter/proposal.md`
- `openspec/changes/reader-scrollbar-gutter/specs/reader-viewport/spec.md`
- `openspec/changes/reader-scrollbar-gutter/design.md`
- `openspec/changes/reader-scrollbar-gutter/tasks.md`

This document captures the approved Superpowers design rationale and planning boundaries and
points to those artifacts rather than duplicating the full specification.

## Context

In Scroll mode, the reader shows an asymmetric vertical rail or border along the right edge that
does not appear in Paged mode. The outer `ReaderViewport` shell receives the shared
`.scrollbar-solid` utility and `overflow: auto`, which reserves an 8px `scrollbar-gutter`/track
(and a `border-right` fallback on engines without stable gutters). The real vertical scrolling is
owned by the format's content scroller:

- reflowable formats: the Foliate paginator shadow-DOM `#container`, which already styles a 5px
  scrollbar with a transparent track and `scrollbar-gutter: stable`;
- CBZ/CBR comic Scroll mode: the `ComicStrip` shadow-DOM `.strip` scroller.

`ReaderViewport` is shared by all non-PDF formats, including reflowable books, comic Scroll mode,
and fixed-layout EPUB. The duplicated scroll-container/gutter setup produces the right-edge
defect.

The current evidence is mode-level (Scroll has the rail, Paged does not). Before implementation,
the root cause must be confirmed in real Windows WebView2: removing the outer shell's
`.scrollbar-solid` and outer scroll-container behavior must make the rail disappear while the
inner scrollbar thumb remains. If it does not, implementation pauses and the design is revisited.

## Scope

- Apply to all non-PDF reading formats rendered through `ReaderViewport` (reflowable books,
  comic Scroll mode, fixed-layout EPUB).
- In Scroll mode, the outer `.reader-viewport` shell keeps only its base viewport classes (no
  `scrollbar-solid`, no `custom-scrollbar`) and uses `overflow: hidden`.
- Paged mode keeps its existing `custom-scrollbar` class and `overflow: hidden` behavior.
- Keep the reflow paginator `#container` 5px scrollbar, transparent track, and stable 5px
  transparent gutter unchanged; keep `ComicStrip`'s `.strip` scroller unchanged.
- Keep `.scrollbar-solid` and its WebKitGTK fallback unchanged for non-reader surfaces (library,
  shelves, feeds, catalogs, PDF reader, article reader, main app scroll).
- Accept and document the approximately 8px Scroll content width increase and resulting possible
  line-wrap/scroll-extent changes; preserve reading position/CFI/progress restoration.
- Update `tests/scrollbar-shared.test.ts`, add a ReaderViewport DOM regression test, update
  `docs/reader.md` and the unreleased `CHANGELOG.md` entry.

Not in scope: changing paginator or ComicStrip scrollbar styling, changing shared scrollbar
utility or other surfaces, changing Paged layout, persisted settings, sync payloads, database
schema, Tauri commands, Layout Zoom geometry, or logical viewport measurement contracts.

## Approaches Considered

### A. Outer shell becomes a pure non-scrolling frame (selected)

Scroll mode outer `.reader-viewport` drops scrollbar utility classes and uses `overflow: hidden`;
the content scroller remains the sole scrolling surface. This matches the actual scroll ownership,
removes the source of the gutter/fallback border, and leaves other surfaces untouched. Trade-off:
Scroll content widens by about 8px and may reflow slightly, requiring reading-position verification.

### B. Override outer CSS only

Keep `.scrollbar-solid` on the outer shell and override it with `scrollbar-gutter: auto`,
transparent track, and no fallback border. Smaller CSS diff, but the outer element still carries
misleading scroll-container semantics, the WebKitGTK fallback still needs special-casing, and the
single-owner model stays unclear. Rejected.

### C. Move solid scrollbar styling into the paginator

Apply the solid rail styling to the content scroller. Rejected because the confirmed outcome is to
keep the existing thin 5px inner scrollbar rather than introduce a solid rail, and it expands
cross-engine scrollbar styling risk.

## Decisions

1. **Pre-flight runtime gate**: Confirm the painting layer in real Windows WebView2 Scroll mode
   before editing code; the implementation agent may launch `pnpm dev:tauri` and pause for human
   visual confirmation when automation cannot verify pixels.
2. **Outer shell state**: Scroll outer uses only base `reader-viewport` classes + `overflow:
   hidden`; Paged keeps existing `custom-scrollbar` + `overflow: hidden`.
3. **Single scroller ownership**: `paginator #container` owns reflow scrolling; `ComicStrip .strip`
   owns comic scrolling; the outer shell never owns a scrollbar.
4. **Shared utility untouched**: `.scrollbar-solid`, WebKitGTK fallback, and non-reader surfaces
   keep their existing behavior and regression assertions.
5. **Width change accepted**: Removing the outer 8px gutter widens Scroll content by about 8px;
   verify saved-position/CFI/progress restore, TOC/search jumps, selection, and ink alignment.
6. **Tests**: Update `tests/scrollbar-shared.test.ts` and add a ReaderViewport DOM regression test
   (for example `tests/reader-viewport-scrollbar.test.tsx`) covering Scroll/Paged class and
   overflow state plus mode switching; keep source assertions for non-reader surfaces; verify in
   real WebView2 and Linux WebKitGTK where available.
7. **Docs travel with code**: Update `docs/reader.md` and `CHANGELOG.md`; record any unverified
   WebKitGTK result explicitly.

## Error Handling and Rollback

- Pre-flight conclusion that the rail is not caused by the outer shell shell stops implementation
  before edits and returns the design to review.
- If an engine depends on outer overflow behavior, keep the outer shell non-scrolling and fix the
  specific engine behavior rather than restoring its scrollbar gutter.
- No persisted data or migration is involved. Rollback restores the Scroll-mode outer class and
  overflow and reverts the focused tests and documentation.

## Verification

- `pnpm typecheck`, `pnpm check:design`, `pnpm test`, and `pnpm build` pass.
- Real Windows WebView2 checks: Scroll mode has no outer right-edge rail/border; inner 5px thumb
  remains on a transparent track with stable transparent gutter; content width increases about
  8px without stale offsets; wheel, trackpad, touch, keyboard, progress/reading-position/CFI
  restore, TOC/search jumps, Layout Zoom 50%-200%, selection, and ink overlays remain correct.
- Comic Scroll mode retains its own `.strip` scroller and scrollbar with no outer rail; Paged mode
  is unchanged; non-reader `.scrollbar-solid` surfaces remain unchanged.
- Linux WebKitGTK Scroll/Paged and fallback-border behavior verified where available; otherwise
  recorded as unverified in implementation verification notes.

## Open Questions

None.

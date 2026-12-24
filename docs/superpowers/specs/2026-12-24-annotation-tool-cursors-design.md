# Annotation Tool Cursors Design

Date: 2026-12-24

Status: Design baseline reviewed in OpenSpec; awaiting Superpowers spec approval

OpenSpec change: `openspec/changes/annotation-tool-cursors/`

Normative product behavior, specs, technical design, and task breakdown live in the
OpenSpec change:

- `openspec/changes/annotation-tool-cursors/proposal.md`
- `openspec/changes/annotation-tool-cursors/specs/reader-ink/spec.md`
- `openspec/changes/annotation-tool-cursors/specs/reflow-input/spec.md`
- `openspec/changes/annotation-tool-cursors/design.md`
- `openspec/changes/annotation-tool-cursors/tasks.md`

This document captures the approved Superpowers brainstorming rationale, implementation
approach, and module boundaries. Where this document and the OpenSpec change disagree, fix
the disagreement rather than diverging silently.

## Context

When an annotation tool is active, reading surfaces currently show generic or misleading
cursors:

- Reflowable books (EPUB, MOBI, AZW, AZW3, FB2, and RSS articles) use `crosshair` for Pen
  and Eraser and `text` for Highlighter on the parent-document `ReflowInputSurface`; the
  desired cursor is computed by `ReflowInputBridge.getCursorForTarget` and reapplied by
  `FoliateEngine`, with existing auto-hide writing `none` and restoring on activity.
- PDFs show `crosshair` for Pen, `copy` for Text, and `not-allowed` for Eraser as Tailwind
  classes on `PDFAnnotationLayer`; Highlight and no-tool modes leave that layer
  `pointer-events: none`, so the visible cursor comes from `.textLayer` text spans and
  `.pdf-link` boxes in `pdfjs-engine.css`. Text notes, including the note editor panel,
  render inside `PDFAnnotationLayer`.
- Comics show no tool-specific cursor. `FoliateInkInteractionController` manages comic
  drawing style snapshots on engine-provided surface elements: the paged iframe
  `documentElement`/`body`, and the continuous-scroll `.strip` shadow root's page and image
  elements. `FoliateInkRenderer` also constructs a fallback `ComicPageSurface` for direct
  renderer hosts.

Readers cannot tell which tool is armed at a glance, and PDF Eraser's `not-allowed` cursor
suggests the action is forbidden. A tool-specific cursor on actionable book content makes
the active tool recognizable without changing pointer routing, selection, drawing, or
click behavior.

The app CSP already permits `img-src data:`, and there are no cursor assets in `public/`.
The supported runtime is Windows WebView2/Chromium 138 baseline. Chromium/Firefox cap
cursor images at 128x128 and recommend 32x32; custom CSS cursors do not follow Windows
pointer size, color, or high-contrast pointer schemes.

## Scope

### In scope

- Add four fixed 32x32 annotation tool icon cursors (Pen, Eraser, Highlight, PDF Text) as
  inline SVG data URLs with explicit hotspots and native CSS keyword fallbacks, produced by
  one shared pure TypeScript resolver.
- Show the active tool icon cursor only while a tool is active and the pointer is over
  actionable book content on reflowable, PDF, and CBZ/CBR comic surfaces.
- Apply the tool cursor on the reflow input surface, replacing hover-target cursors while
  active and preserving existing hover cursors, auto-hide behavior, and restoration.
- Apply tool cursors on PDF pages for Pen, Eraser, Text, and Highlight while keeping PDF
  Highlight a text-selection tool; preserve normal cursors on chrome, controls, note
  markers, note editor fields, and space outside the page.
- Apply Pen/Eraser cursors to paged and continuous-scroll comic page/image surfaces only,
  never to the `.strip` scroll viewport, blank tail, unloaded placeholders, or retry
  controls, with exact original-cursor restoration across switches, eviction, reload, and
  teardown.
- Update tests, reader/annotation/module docs, the manual E2E cursor checklist, user
  guides, and `CHANGELOG.md`; document the Windows accessibility limitation and verify it
  manually.

### Out of scope

- No "precise crosshair" preference, settings schema field, or user-facing toggle; the
  shared resolver is the single extension point for a later setting.
- No theme-reactive or dynamically generated SVG cursors, brush-size outline cursors,
  animated cursors, or hiding the cursor while drawing.
- No new cursor auto-hide behavior for PDF or comic surfaces; only existing reflow
  auto-hide remains.
- No changes to touch behavior, inactive-tool hover cursors, pointer routing, selection
  behavior, drawing behavior, click behavior, or the foliate-js submodule.
- No persisted annotation, reader settings, sync protocol, backup format, Rust/backend, or
  CSP changes.

## Approved Implementation Approach

Choose **one shared cursor registry plus targeted per-surface application**:

1. A single pure TypeScript module defines all four cursor SVG data URLs, hotspots,
   fallback keywords, final CSS values, and tool/mode mapping helpers. Every surface calls
   this module instead of building cursor strings locally. **Selected.**
2. Use static SVG files in `public/` referenced by URL: simpler authoring, but relative URL
   resolution differs across the main document, section iframes, and shadow roots, and it
   adds asset requests and first-hover decode latency. Rejected.
3. Put cursor strings in global CSS keyed on reader/surface state: would duplicate tool
   definitions across CSS and TypeScript and risk leaking onto panels, popovers, and blank
   comic scroller space. Rejected.
4. Build a transparent cursor overlay element above content: would compete with existing
   input surfaces, iframe/shadow documents, and pointer routing. Rejected.

Existing design alternatives also settled:

- **Inline SVG data URLs** are used because the same cursor value must work inside the
  main document, section iframes, and shadow roots. `encodeURIComponent`-safe encoding
  avoids raw `#` characters that would truncate data URLs.
- **Comic cursor snapshots** use a dedicated per-session write-once original-cursor map,
  separate from the existing `suppressStyle` `styles` map. Reusing `suppressStyle` would
  treat a previously written Pen cursor as the new "original" value on a Pen-to-Eraser
  switch.
- **PDF Highlight** uses a page-container attribute and scoped CSS inheritance rather than
  `pointer-events` on the annotation layer or `pointermove` cursor updates, so native text
  selection is not interrupted and exiting Highlight restores cursors declaratively.

## Architecture and Module Boundaries

```text
Shared resolver
  src/features/reader/lib/annotation-tool-cursors.ts
    - AnnotationCursorTool
    - four SVG cursor definitions + hotspots + fallbacks + final CSS strings
    - DEFAULT_ACCENT_COLOR-derived accent, shared outline/fill constants
    - reflow/PDF/comic mapping helpers

Reflow
  src/features/reader/engines/reflow-input-bridge.ts
  src/features/reader/engines/reflow-input-surface.ts
  src/features/reader/engines/foliate-engine.ts

PDF
  src/features/reader/engines/pdf/PdfPageCanvas.tsx
  src/features/reader/components/PDFAnnotationLayer.tsx
  src/features/reader/engines/pdfjs-engine.css

Comics
  src/features/reader/engines/foliate-ink-core.ts
  src/features/reader/engines/foliate-ink-render-cache.ts
  src/features/reader/engines/foliate-ink-interaction.ts
  src/features/reader/engines/foliate-engine.ts
  src/features/reader/engines/comic-strip.ts
```

### Shared cursor definition module

`src/features/reader/lib/annotation-tool-cursors.ts` is the only producer of custom cursor
CSS for all three surfaces. It exports:

- `AnnotationCursorTool = "pen" | "eraser" | "highlight" | "text"`.
- A frozen definition per tool containing the inline SVG, an integer hotspot `{ x, y }`
  inside the 32x32 canvas, a native fallback keyword, and the prebuilt CSS cursor value:
  - Pen -> fallback `crosshair`
  - Eraser -> fallback `crosshair` (replaces PDF's `not-allowed`)
  - Highlight -> fallback `text`
  - PDF Text -> fallback `copy`
- `annotationToolCursorCss(tool)`.
- `annotationCursorToolForReflowTool(tool)` (`pen` -> `pen`, `eraser` -> `eraser`,
  `highlighter` -> `highlight`, `none` -> `null`).
- `annotationCursorToolForPdfMode(mode)` (`pen` -> `pen`, `erase` -> `eraser`,
  `highlight` -> `highlight`, `text` -> `text`, otherwise `null`; the PDF mode union is
  `"none" | "highlight" | "pen" | "text" | "erase"`).
- A comic tool mapping (`pen`/`eraser`, otherwise none).

Each SVG root includes `xmlns="http://www.w3.org/2000/svg"`,
`viewBox="0 0 32 32"`, and explicit `width="32" height="32"`, and is encoded once into a
`data:image/svg+xml,...` URL with `encodeURIComponent` (or equivalent safe encoding
leaving no raw `#` from hex colors). The final CSS value is
`url("data:image/svg+xml,...") <x> <y>, <fallback>`. SVG strings are generated once at
module load and reused by every surface.

Colors: the lime accent comes from `DEFAULT_ACCENT_COLOR` in
`src/core/lib/design-tokens.ts` (`#c6f135`); the dark outline is a shared `#141416` constant
in the cursor module, with shared fill/geometry constants. Unit tests assert the accent
matches `DEFAULT_ACCENT_COLOR`. Colors are emitted as literal SVG values because an external
SVG cursor image cannot resolve document CSS variables.

The module uses inline SVG constants and is allowed to contain raw hex color literals; the
design-rule scanner's raw-hex check only scans `.tsx` files.

### Icon geometry and hotspots

All four cursors use a high-contrast two-tone solid style: near-white fill, 2px `#141416`
outline, square corners, and a small `DEFAULT_ACCENT_COLOR` accent strictly in the interior
(lime fails contrast on light surfaces and is never used as the boundary).

| Tool | Shape | Hotspot | Notes |
| --- | --- | --- | --- |
| Pen | Diagonal pencil body extending up-right from the working tip, with a crosshair centered on the tip | Crosshair center (6, 26) | Crosshair arms have dark outline and light core so the ink point stays visible on any page background; body does not intersect the arms |
| Eraser | Angled rectangular eraser block with a sharp leading lower-left corner | Leading corner (6, 26) | No crosshair; the sharp corner is the exact erase point |
| Highlight | Chisel-tip highlighter marker with the working edge at lower-left and body angled above the text line | Working edge (6, 26) | No crosshair; visual footprint compact (~22-24px), body above/right of baseline to limit occlusion of upcoming characters |
| PDF Text | Sticky-note/`T` mark | Top-left anchor (5, 5) | No crosshair; marks where the text note is placed |

Coordinates may be nudged during visual verification without changing behavior or specs, as
long as the hotspot stays inside the canvas and continues to coincide with the drawn action
point.

### Reflow integration

Tool cursor values from the resolver replace the keyword-only tool mapping in:

- `ReflowInputBridge.getCursorForTarget`: map the active reflow tool through
  `annotationCursorToolForReflowTool` and return `annotationToolCursorCss`; hover-target
  logic (`pointer`/`text`/`default`) is unchanged when no tool is active.
- `FoliateEngine.toolCursorForActiveTool`: same helper mapping for
  `reflowDesiredCursor`, so existing auto-hide logic works unchanged (hiding writes `none`;
  showing/resetting writes `reflowDesiredCursor`; tool/flow/section/loading callbacks
  reappear/reset the cursor).
- `ReflowInputSurface.setToolCursor`: uses the same helpers instead of duplicating
  pen/eraser/highlighter branches. `setCursor` continues writing the final CSS value.

`ReflowInputCursor` widens from a keyword union to `string`, because
`element.style.cursor` accepts composed `url(...), keyword` values and the engine stores
and reapplies one desired value. Existing tests asserting `crosshair`/`text` for tool
cursors must assert the resolved shared CSS value (or its icon URL and fallback suffix);
native hover cursor assertions stay keywords. Reflow Highlighter remains a text-selection
tool: only the cursor changes. Existing cursor auto-hide timing is unchanged, including
restoring the active tool cursor after hiding.

### PDF integration

**Pen, Eraser, Text.** Replace hard-coded `cursor-crosshair`/`cursor-copy`/`cursor-not-allowed`
classes on `PDFAnnotationLayer` with an inline cursor from the shared resolver only when
the current mode is `pen`, `erase`, or `text`; clear the inline cursor for `none` and
`highlight`, leaving Highlight solely to the page-container attribute/CSS below. The layer
keeps its existing pointer-events and touch behavior. Because the layer covers the whole
`.pdf-page-container`, the icon applies across the page surface including margins.

In Text mode, existing text-note markers (`pointerEvents: "auto"`, clickable to open a
note) and the note editor render inside this layer:

- existing text-note markers -> `pointer`
- note editor panel container -> `default`
- note editor textarea -> `text`
- Cancel/Save buttons -> `pointer`

These child cursors override inheritance from the annotation layer so the note icon applies
to the page rather than to note markers or editing controls.

**Highlight.** The annotation layer stays `pointer-events: none`. `PdfPageCanvas` marks
the `.pdf-page-container` with a highlight cursor attribute and custom property while
`annotationMode === "highlight"`, and `pdfjs-engine.css` scopes an override:

```css
.pdf-page-container[data-annotation-cursor="highlight"] {
    cursor: var(--pdf-annotation-tool-cursor);
}
.pdf-page-container[data-annotation-cursor="highlight"] :is(
    .textLayer,
    .textLayer span,
    .textLayer br,
    .textLayer .endOfContent,
    .pdf-link
) {
    cursor: inherit !important;
}
```

`.textLayer` (which covers the page and receives pointer events) and its text spans
inherit the icon cursor from the page container while native text selection remains
intact. `PDFLinkLayer` renders only when `annotationMode === "none"` (link handlers are
enabled only then), so `.pdf-link` boxes are absent while any annotation tool is active;
the `.pdf-link` selector is defensive only. Removing the attribute and custom property on
mode change restores the original `cursor: text`, `cursor: pointer`, and default rules.
The override is scoped to the page container's text/link layers, so reader chrome and the
annotation panel outside the page are unaffected; the note editor exists only in Text
mode, when this attribute is absent. Newly mounted or virtualized PDF pages read the
current `annotationMode` prop and receive the active Highlight attribute/custom property
immediately.

### Comic integration

`FoliateInkInteractionController` already owns comic drawing style lifecycle and now also
owns comic cursors:

- Add a required `cursorElements: Element[]` field to `ComicPageSurface` in
  `foliate-ink-core.ts`.
- `FoliateEngine.getComicInkSurfaces()` populates `cursorElements` with only loaded page
  cursor targets: paged iframe `documentElement`/`body` (the iframe is sized to the page
  viewport), and continuous-scroll `page`/`image` elements (page and image bounds coincide;
  only loaded images produce surfaces). **Never include the `.strip` scroller** in
  `cursorElements`, even though it remains in `styleElements` for
  `touch-action`/`user-select` suppression; writing a tool cursor there would cover the
  full scroll viewport and blank tail. `FoliateInkInteractionController` reads
  `cursorElements` rather than guessing from `styleElements` or sniffing `.strip` classes.
- `FoliateInkRenderer.createFallbackComicSurface()` in `foliate-ink-render-cache.ts` also
  populates `cursorElements` with `doc.documentElement`/`doc.body`, keeping the required
  interface field type-safe for all constructors. Only engine surfaces reach the
  interaction controller.
- Cursors use a **dedicated per-session original-cursor snapshot map**, separate from the
  `styles` map used for `touch-action`/`user-select`:
  - Apply only when `host.isComic?.() === true` and the session is an active comic
    drawing session (Pen/Eraser), iterating that session's matching comic surface
    `cursorElements`. Reflow iframe sessions and non-comic document sessions never receive
    cursor declarations.
  - First time an element is touched, record its current inline `cursor` value and
    priority once. Later calls (including Pen-to-Eraser switches) overwrite only the
    applied cursor with `!important`; never read the applied tool cursor back as the
    original value.
  - On tool switch, update every tracked element to the new tool cursor. On tool exit,
    session detach, or element eviction from the active surface set, restore each tracked
    element's recorded original value/priority (or remove the declaration when there was
    none) and delete the snapshot. Restore alongside existing drawing style restoration
    (`restoreDrawingStyles` / `restoreElementDrawingStyles`) and prune evicted elements
    alongside the style-pruning loop.
  - Newly loaded paged comic iframes and scroll pages that appear while a tool is active go
    through the same session sync and receive the active tool cursor. `ComicStrip` eviction
    removes the image, replaces the `.page` children, deletes the document, and dispatches
    a synchronous `unload`; the engine's `unload` handler runs `syncLoadedDocuments()` so
    the still-present `.page` placeholder and detached image restore from their snapshots
    in the same task. Reopening records fresh originals and reapplies the active tool
    cursor. `ComicStrip.destroy()` and book-open teardown do not emit `unload`; restoration
    there relies on the existing session detach/restore path (`detachAllSessions` / session
    cleanup).
  - Unloaded `.page` placeholders and failed-page retry controls never receive the tool
    cursor. The retry button lives inside the `modu-comic-strip` shadow root where the
    global `button { cursor: pointer }` rule does not reach; add `cursor: pointer` to the
    strip's `.page button` shadow style so the retry control keeps a real normal pointer
    cursor consistent with app buttons.
  - Paged fixed-layout renderers dispatch `load` but no `unload`; page changes are covered
    by `load -> syncLoadedDocuments()` cleanup and close/destroy by session detach. Comic
    cursor logic is guarded to comic sessions; `isComic` maps to `isComicInkContext()`,
    and Foliate handles CBZ/CBR among fixed-layout formats (PDF does not use Foliate).

## Data Flows and State Transitions

- **Reflow**: active tool changes -> `FoliateEngine` recomputes `reflowDesiredCursor` ->
  `ReflowInputSurface.setCursor` writes the shared icon cursor; hover moves call
  `getCursorForTarget`; existing auto-hide writes `none` and restores the desired cursor
  on activity; tool exit restores hover-target cursors.
- **PDF tools**: mode changes -> `PdfPageCanvas` sets/removes the Highlight attribute and
  custom property on each page container -> CSS inheritance updates text/link descendants;
  `PDFAnnotationLayer` independently sets/clears its inline cursor for Pen/Erase/Text and
  keeps Text-only note controls explicitly styled.
- **Comic**: tool activation/style sync -> `FoliateInkInteractionController` applies
  cursor to `cursorElements` with write-once snapshots -> Pen/Eraser switches overwrite
  applied cursor only -> section load/eviction sync adds or restores targets -> tool exit,
  session detach, or destroy restores originals.

## Error Handling and Fallbacks

- Every cursor value ends with its native keyword fallback: `crosshair` for Pen and
  Eraser, `text` for Highlight, `copy` for PDF Text, so the cursor remains usable if an
  image cursor cannot be displayed.
- Cursor data URLs include explicit dimensions, `xmlns`, a 32x32 `viewBox`, and safe
  encoding so Chromium/WebView2 parses and renders the SVG image cursor instead of
  silently falling back.
- On restore, each tracked element's recorded inline value/priority is reapplied, or the
  inline declaration is removed when there was none.
- No annotation, persistence, sync, or input error paths change; cursor failures degrade
  only the cursor visual to its native fallback.

## Testing and Verification

- **Resolver tests** (`tests/annotation-tool-cursors.test.ts`): decode each SVG data URL
  to valid XML whose root is `<svg>` with `xmlns="http://www.w3.org/2000/svg"`, explicit
  `width="32"`/`height="32"`, and 32x32 viewBox; final CSS URL has no raw `#`; each hotspot
  is inside the canvas and defined as the tool's action point; accent matches
  `DEFAULT_ACCENT_COLOR`; fallbacks are `crosshair`/`crosshair`/`text`/`copy`; every
  tool/mode maps correctly including inactive states, the reflow tool-name mapping, and the
  comic mapping. DOM/XML tests use `// @vitest-environment jsdom` where needed.
- **Reflow tests** (`tests/reflow-input-bridge.test.ts`,
  `tests/reflow-input-surface.test.ts`, `tests/reflow-input-engine.test.tsx`): tool
  cursors use resolved icon values with fallback suffixes; switches replace the cursor
  immediately; newly loaded/replaced sections and loading/error state changes keep the
  active tool cursor; tool exit restores hover cursors; auto-hide writes `none` and
  restores the active tool cursor.
- **PDF tests** (`tests/pdf-ink-layer.test.tsx` or focused
  `tests/pdf-annotation-cursors.test.tsx`, `tests/pdf-text-selection.test.ts`): Pen, Erase,
  and Text show icon cursors on the annotation layer; switches update or clear inline
  cursor; Highlight/none leave annotation-layer inline `cursor` empty; Text note markers
  and Cancel/Save assert `pointer`, editor panel `default`, textarea `text`, overriding
  layer inheritance; Highlight selection still captures text; Highlight↔Text switches
  remove page-container attribute/custom property without stale icons; text/link cursors
  return after exiting Highlight; newly mounted/virtualized pages receive active cursor and
  restore after exit; chrome/popovers keep normal cursors.
- **Comic tests** (`tests/comic-ink-flow.test.tsx` or focused
  `tests/comic-tool-cursors.test.tsx`, `tests/comic-ink-coordinates.test.ts`): paged
  iframe and scroll page/image receive tool cursors; `.strip` scroller and blank scroll
  tail keep normal cursors; unloaded placeholders and failed-page retry controls never
  receive tool cursor (retry keeps shadow `pointer`); Pen↔Eraser switches update; existing
  inline cursor values/priorities restore exactly on exit; elements without inline cursor
  lose override; newly loaded/evicted pages restore/apply without leaks, including the
  persistent `.page` placeholder and detached image on synchronous `unload` sync; reopening
  reapplies active tool cursor; session detach/destroy/book-open teardown restores tracked
  cursors; reflow/non-comic sessions remain untouched.
- **Integration gates**: `pnpm test`, `pnpm typecheck`, `pnpm check:design`, `pnpm build`;
  docs cross-checked against implementation/tests.
- **Manual verification (Windows/WebView2)**: reflowable EPUB/MOBI/AZW/AZW3/FB2 and RSS
  articles, PDF, and CBZ/CBR (paged and continuous scroll), on light/sepia/dark reader
  themes, light and dark PDF page image content, at 100%/150%/200% display scaling:
  cursors legible at the hotspot and hotspots coincide with action points (cursor placement and
  click/draw coordinates agree); Highlight selection remains usable with minimal occlusion
  across long English, CJK, and RTL lines; switches (including PDF Highlight↔Text) and
  exit restore pre-existing cursors; newly loaded reflow sections/PDF pages/comic pages
  while active receive current cursor; chrome/panels/popovers/scrollbars keep normal
  cursors; comic blank space/unloaded placeholders/retry keep normal cursors; PDF Text note
  controls show `pointer`/`default`/`text` as specified; reflow auto-hide still works;
  blocked image cursors fall back to native keywords; Windows large-pointer and
  high-contrast pointer settings confirm the fixed 32x32 icons and documented limitation.
- **Documentation updates**: `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`
  (shared cursor module), `docs/testing-e2e.md` (tool-switching item 3 and cursor item 6),
  `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, unreleased
  `CHANGELOG.md`; remove stale `docs/reader.md` item 10 ("Canvas Theme Filters") claiming
  `.pdf-theme-dark`/`.pdf-theme-sepia` recolor PDF pages and renumber the list.

## Risks and Trade-offs

- **Text occlusion during Highlight selection:** compact glyph with body angled above the
  line and chisel edge on the hotspot; manual verification selects across long English,
  CJK, and RTL lines. If still obstructive, the highlighter glyph can be slimmed further
  without changing specs or hotspots.
- **Cursor image decode/CSP failure:** every cursor ends with a native keyword fallback;
  unit tests decode the SVG data URL and assert explicit dimensions, viewBox, in-bounds
  hotspot, and fallback suffix. SVG constants are tiny and generated once, so first-hover
  cost is negligible; CSP already allows `data:` images.
- **Accessibility: custom CSS cursors ignore Windows pointer scaling/color schemes:** 32x32
  double-tone high-contrast icons remain legible across themes; fallbacks stay precise;
  the registry remains the single extension point for a future precise-cursor preference.
  The limitation is documented in `docs/reader.md` and user guides and manually checked,
  not hidden.
- **PDF Highlight override leaking or breaking selection:** scoped to the page container
  attribute and text/link descendants, present only while Highlight is active; tests cover
  entering/exiting/switching modes, Highlight↔Text, selection capture, newly mounted
  pages, text-mode controls, and chrome/popovers.
- **Comic cursor corruption on tool switching or page eviction:** dedicated write-once
  snapshots with explicit update/prune/restore over engine-provided `cursorElements`;
  tests cover pre-existing values/priorities, elements without inline cursor,
  Pen->Eraser->exit switches, section load while active, evicted placeholders and detached
  images on synchronous unload sync, reopened pages, unloaded placeholders and retry
  controls, `.strip` exclusion, teardown, and non-comic isolation.
- **Stale cursor after page load/layout change:** reflow already reapplies desired cursor;
  PDF container attributes follow React mode props and newly mounted pages read active
  mode; comic sessions reapply on new page/image surfaces. Tests assert no stale icon after
  exit or section replacement.

## Migration Plan

No persisted data, settings, or protocol migration is required. Reverting the frontend
changes fully rolls the feature back. Implementation ships code, tests, documentation,
manual E2E checklist, user guides, and unreleased changelog updates together, and verifies
on Windows/WebView2 across the surfaces, themes, scaling, input types, transitions, and
highlight selection cases listed above.

## Open Questions

None. All design decisions and validation requirements are resolved in the OpenSpec change.

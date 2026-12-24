# Design

## Context

See `proposal.md` for motivation. The three reading surfaces currently control their cursors in different layers, which determines where the icon cursor must be applied and restored:

- **Reflowable books** use the parent-document `ReflowInputSurface`, a transparent layer above Foliate content. Its inline `cursor` is the only visible cursor over the reading area. `FoliateEngine` computes a desired cursor from the active tool and the hover target via `ReflowInputBridge.getCursorForTarget`, reapplies it on tool/surface/state changes, and already auto-hides by setting `cursor: none` and restoring the desired cursor on activity. `setReflowActiveTool` handles Pen/Eraser/Highlighter; `setInkDrawing` handles Pen/Eraser/none for all formats including comics.
- **PDF** cursors are currently Tailwind classes on `PDFAnnotationLayer` for Pen (`crosshair`), Text (`copy`), and Erase (`not-allowed`). In Highlight and no-tool modes that layer is `pointer-events: none`, so the visible cursor belongs to `.textLayer` spans (`cursor: text`) and `.pdf-link` boxes (`cursor: pointer`) defined in `pdfjs-engine.css`. Each page is rendered by `PdfPageCanvas` inside `.pdf-page-container`; the text note editor renders inside `PDFAnnotationLayer` when Text mode places a note.
- **Comics** use `FoliateInkInteractionController` drawing sessions. `FoliateEngine.getComicInkSurfaces()` exposes `styleElements` per surface: the paged iframe `documentElement`/`body`, or the continuous-scroll page, image, and scroller elements in the `modu-comic-strip` shadow root (the scroller participates in drawing-style suppression only; cursor targets are page/image elements). The surface also carries a dedicated `cursorElements` list containing only the page/image cursor targets (paged `documentElement`/`body`; continuous-scroll `page`/`image`), never the `.strip` scroller. `FoliateInkRenderer` (`foliate-ink-render-cache.ts`) also constructs a `ComicPageSurface` in `createFallbackComicSurface()` for direct renderer hosts, so that fallback must carry the same `cursorElements` shape (`doc.documentElement`/`doc.body`) even though only the engine surfaces reach the interaction controller. Drawing sessions snapshot inline `touch-action` and `user-select` through `suppressStyle` and restore them on tool exit, page eviction, or session detach.
- The app CSP already permits `img-src data:`; `src-tauri/tauri.conf.json` needs no change. There are no cursor assets in `public/`. The supported runtime is Windows WebView2/Chromium (138 baseline). Chromium/Firefox cap cursor images at 128×128 and recommend 32×32; custom CSS cursors do not follow Windows pointer size, color, or high-contrast pointer schemes.

## Goals / Non-Goals

**Goals:**

- Keep one source of truth for the four cursor definitions (SVG, hotspot, fallback keyword, and final CSS cursor value).
- Apply tool icon cursors over actionable book content on reflowable, PDF, and comic surfaces without changing pointer routing, selection, drawing, or click behavior.
- Restore the exact pre-existing cursor state on tool switch/exit, page load/eviction, PDF Highlight exit, and reflow auto-hide transitions.
- Remain legible on white, sepia (`#f4ecd8`), and dark page backgrounds and minimize text occlusion while Highlight is selecting text.

**Non-Goals:**

- No user preference, settings schema field, or "precise crosshair" toggle in this change.
- No theme-reactive/dynamically generated SVG cursors, brush-size outline cursors, animated cursors, or hiding the cursor while drawing.
- No new cursor auto-hide behavior for PDF or comic surfaces; existing reflow auto-hide only.
- No changes to touch behavior, inactive-tool hover cursors, the foliate-js submodule, persisted annotations, or sync.

## Decisions

### Shared cursor registry (`src/features/reader/lib/annotation-tool-cursors.ts`)

A single helper module is the only producer of custom cursor CSS for all three surfaces. It exports:

- `AnnotationCursorTool = "pen" | "eraser" | "highlight" | "text"`.
- A frozen definition per tool containing the inline SVG, a hotspot `{ x, y }`, a native fallback keyword, and the prebuilt CSS cursor value:
  - Pen → fallback `crosshair`
  - Eraser → fallback `crosshair` (replaces PDF's current `not-allowed`, matching the chosen icon)
  - Highlight → fallback `text`
  - PDF Text → fallback `copy`
- Small pure helpers used by the surfaces: `annotationToolCursorCss(tool)`, `annotationCursorToolForReflowTool(tool)` (`pen`→`pen`, `eraser`→`eraser`, `highlighter`→`highlight`, `none`→`null`), `annotationCursorToolForPdfMode(mode)` (`pen`→`pen`, `erase`→`eraser`, `highlight`→`highlight`, `text`→`text`, otherwise `null`), and a comic tool mapping (`pen`/`eraser`, otherwise none).

Each SVG has `xmlns="http://www.w3.org/2000/svg"`, `viewBox="0 0 32 32"`, and **explicit** root `width="32" height="32"`, and is encoded once into a `data:image/svg+xml,...` URL with `encodeURIComponent` (or equivalent safe encoding that leaves no raw `#` from hex colours) so Chromium/WebView2 parses and renders the image cursor instead of silently falling back to the keyword. The final CSS value is of the form `url("data:image/svg+xml,...") <x> <y>, <fallback>`, with integer CSS-pixel hotspots inside the 32×32 bounds. The SVG is generated once at module load; all surfaces reuse the same constant strings.

Color sourcing: the lime accent is taken from `DEFAULT_ACCENT_COLOR` in `src/core/lib/design-tokens.ts` (`#c6f135`), and the dark outline is a shared constant (`#141416`) in the cursor module; geometry and fill colors are shared constants too. Unit tests assert the accent matches `DEFAULT_ACCENT_COLOR`. The constants are still emitted as literal values inside the SVG because an external SVG cursor image cannot resolve document CSS variables.

Why data URLs rather than files in `public/`: the same cursor value must apply inside section iframes (comic paged mode) and shadow roots (comic scroll mode) as well as the main document; inline data URLs avoid relative-path resolution, asset fetching, and first-hover decode latency, and are already permitted by CSP. Why not CSS variables inside the SVG: an external SVG cursor image cannot resolve document CSS tokens, so the outline/fill colors and lime accent are inlined from those shared constants.

### Icon geometry and hotspots

All four use the agreed double-tone solid style: near-white fill, 2px `#141416` outline (shared outline constant), and a small accent from `DEFAULT_ACCENT_COLOR` (`#c6f135`) strictly in the interior (lime fails contrast on light surfaces and is never used as the boundary).

| Tool | Shape | Hotspot | Notes |
| --- | --- | --- | --- |
| Pen | Diagonal pencil body extending up-right from the working tip, with a crosshair centered on the tip | Crosshair center (6, 26) | Crosshair arms have a dark outline and light core so the exact ink point stays visible on any page background; the body does not intersect the arms |
| Eraser | Angled rectangular eraser block with a sharp leading lower-left corner | Leading corner (6, 26) | No crosshair; the sharp corner is the exact erase point |
| Highlight | Chisel-tip highlighter marker with the working edge at lower-left and body angled above the text line | Working edge (6, 26) | No crosshair; visual footprint kept compact (~22–24 px) within the 32×32 canvas, body above/right of the baseline so selecting left-to-right text does not cover upcoming characters on the same line |
| PDF Text | Sticky-note/`T` mark | Top-left anchor (5, 5) | No crosshair; marks where the text note will be placed |

The proposed hotspots are shared by the three point tools at the lower-left working corner, which keeps the glyph out of the content immediately to the right of the pointer. Exact coordinates can be nudged during visual verification without changing any behavior or specs, as long as the hotspot stays within the canvas and continues to coincide with the drawn action point.

Alternatives considered: full-size 32px illustrations (rejected for highlighter text occlusion), Lucide linear icons (too faint at cursor scale), theme-colored cursors (extra theme synchronization for little benefit). Brush-size outlines were rejected because stroke widths are only 1.5/3/5 CSS px and would be smaller than the icon.

### Reflow integration

Tool cursor values from the registry replace the current keyword-only tool mapping in:

- `ReflowInputBridge.getCursorForTarget`: maps the active reflow tool through `annotationCursorToolForReflowTool` and returns `annotationToolCursorCss` for the resulting Pen/Eraser/Highlight tool; hover-target logic (`pointer`/`text`/`default`) is unchanged when no tool is active.
- `FoliateEngine.toolCursorForActiveTool`: same helper mapping for `reflowDesiredCursor`, so the existing auto-hide logic works unchanged — hiding sets `none`; showing/resetting writes `reflowDesiredCursor`; tool/flow/section/loading callbacks reappear/reset the cursor.
- `ReflowInputSurface.setToolCursor`: uses the same helpers instead of duplicating the pen/eraser/highlighter branches. `setCursor` continues to write the final CSS value.

`ReflowInputCursor` widens from a keyword union to `string` because `element.style.cursor` accepts composed `url(...), keyword` values and the engine stores and reapplies one desired value regardless of whether it is a keyword or a tool cursor. Tests that currently assert `crosshair`/`text` for tool cursors must assert the resolved shared CSS value (or its icon URL + fallback suffix); native hover cursor assertions stay as keywords. Reflow Highlighter remains a text-selection tool: only the cursor changes.

### PDF integration

**Pen, Eraser, Text.** Replace the `cursor-crosshair`/`cursor-copy`/`cursor-not-allowed` classes on `PDFAnnotationLayer` with an inline cursor from the shared resolver only when the current mode is `pen`, `erase`, or `text`; clear the inline cursor for `none` and `highlight` (Highlight is handled only by the page-container attribute/CSS below, and the layer keeps `pointer-events: none` with no tool cursor) while preserving the layer's existing pointer-events and touch behavior. The layer covers the whole `.pdf-page-container`, so the icon cursor applies across the page surface including margins. In Text mode, existing text-note marker buttons (`pointerEvents: "auto"` and clickable to open their note) and the note editor render inside this layer: give existing note markers `pointer`, the editor panel container `default`, its textarea `text`, and its Cancel/Save buttons `pointer` so the note icon applies to the page rather than to note markers or editing controls. Add tests asserting these child cursors override inheritance from the layer.

**Highlight.** The annotation layer stays `pointer-events: none`. Instead, `PdfPageCanvas` marks the page container with a highlight cursor attribute and CSS custom property while `annotationMode === "highlight"`, and `pdfjs-engine.css` scopes an override to that container:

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

This makes `.textLayer` (which covers the page and receives pointer events) and its text spans inherit the icon cursor from the page container, while leaving native text selection intact. The link layer is rendered only when `annotationMode === "none"` (`PDFLinkLayer` is disabled while any annotation tool is active), so `.pdf-link` boxes are absent during Highlight and the `.pdf-link` entry is defensive only. Removing the attribute/property on mode change restores the original `cursor: text`, `cursor: pointer`, and default rules. The selector is limited to the page container's text/link layers, so reader chrome and the annotation panel outside the page are unaffected; the note editor exists only in Text mode, when this attribute is absent. Newly mounted/virtualized PDF pages read the current `annotationMode` prop and receive the active Highlight attribute/custom property immediately.

Why not pointer-events on the annotation layer or pointermove-driven cursor updates: both would compete with native PDF text selection, and CSS inheritance restores the original cursor declaratively and immediately on mode changes. Why not global CSS keyed on a reader root: it could leak onto panels/popovers and would not follow each page's mode lifecycle cleanly.

### Comic integration

`FoliateInkInteractionController` already owns comic drawing style lifecycle, so it also owns comic cursors. Cursors need a **dedicated snapshot map per session**, separate from the `styles` map used for `touch-action`/`user-select`:

- When `applyDrawingStyles(session)` runs for an active comic drawing session (Pen/Eraser), guard cursor application on `host.isComic?.() === true` and iterate each matching comic surface's `cursorElements` for that session. Reflow iframe sessions and any non-comic document session must never receive cursor declarations; only comic surface cursor elements do.
- For each target element, the first time it is touched by the cursor logic record its current inline `cursor` value and priority once. On later calls (including Pen↔Eraser switches), overwrite only the applied cursor with the current tool's CSS value using `!important`; never read the currently applied tool cursor back as the "original" value.
- On tool switch, update every tracked element to the new tool cursor. On tool exit, session detach, or element eviction from the active surface set, restore each element's recorded original value/priority (or remove the declaration when there was none) and delete the cursor snapshot. Restore cursor snapshots wherever existing drawing style snapshots are restored (`restoreDrawingStyles` / `restoreElementDrawingStyles` call sites), and prune evicted elements alongside the current style-pruning loop.
- Newly loaded paged comic iframes and scroll pages that appear while a tool is active go through the same session sync and receive the active tool cursor. Cursor targets are loaded page/image surfaces only: an unloaded `.page` placeholder and a failed-page retry button never receive the tool cursor. The retry button is inside the `modu-comic-strip` shadow root, where the global `button { cursor: pointer }` rule does not reach; give the strip's `.page button` shadow style `cursor: pointer` so the retry control keeps a real normal `pointer` cursor consistent with app buttons, while remaining outside the tool cursor targets. Continuous-scroll eviction removes the image and replaces the page's children **before** dispatching `unload`; the synchronous `unload` handler runs the same session sync/prune pass, restoring the still-present `.page` placeholder and the detached image element from their write-once snapshots in the same task, before paint. Reopening the page records fresh originals and reapplies the active tool cursor. `ComicStrip.destroy()`/book-open teardown does not emit `unload`, so cursor restoration there relies on the existing session detach/restore path (`detachAllSessions` / session cleanup).
- Add `ComicPageSurface.cursorElements` in `foliate-ink-core.ts`, populated by `getComicInkSurfaces()`: paged iframe `documentElement`/`body` (the iframe is sized to the page viewport), and continuous-scroll `page`/`image` elements; populate the same `cursorElements` fields in `foliate-ink-render-cache.ts`'s `createFallbackComicSurface()` (`doc.documentElement`/`doc.body`) so the required interface field stays type-safe for all constructors. **Never include the `.strip` scroller in `cursorElements`** even though it remains in `styleElements` for `touch-action`/`user-select` suppression: writing the tool cursor there would cover the full scroll viewport and the blank tail beyond the last page, violating the requirement that space outside the page keeps normal cursors. `FoliateInkInteractionController` reads `cursorElements` rather than guessing the subset from `styleElements` or sniffing `.strip` classes. No new style injection or vendor runtime changes are needed beyond the retry-button shadow cursor rule.

Why not extend `suppressStyle`: that helper treats a value changed by "another owner" as the new restore value, which would turn a Pen cursor into the saved original on a Pen→Eraser switch. A separate map with write-once original capture and explicit update/restore avoids that trap. Why not a separate transparent cursor overlay: comic input and page recycling already run through these surface elements and iframe/shadow documents, where inline element styles are the reliable mechanism.

## Risks / Trade-offs

- **Text occlusion during Highlight selection** → Compact glyph with the body angled above the line and the chisel edge on the hotspot; manual verification selects across long English, CJK, and RTL lines. If still obstructive, the highlighter glyph can be slimmed further without changing specs or hotspots.
- **Cursor image decode/CSP failure** → Every cursor ends with a native keyword fallback (`crosshair`/`text`/`copy`); unit tests decode the SVG data URL and assert explicit `width`/`height`, 32×32 viewBox, in-bounds hotspot, and fallback suffix. The SVG is a tiny constant generated once at module load, so first-hover cost is negligible.
- **Accessibility: custom CSS cursors ignore Windows pointer scaling/color schemes** → 32×32 double-tone high-contrast icons remain legible across themes; fallbacks stay precise; the registry is the single extension point for a future precise-cursor preference. This limitation is documented in `docs/reader.md` and the user guides and manually checked, not hidden.
- **PDF Highlight override leaking or breaking selection** → Override is scoped to `.pdf-page-container[data-annotation-cursor="highlight"]` and only `.textLayer`/`.pdf-link` descendants (`.pdf-link` is defensive; link boxes are absent while tools are active); it is only present while Highlight is active, and tests cover entering/exiting/switching modes including Highlight↔Text (removing the container attribute/custom property and annotation-layer cursor with no stale icon), text selection still capturing, newly mounted PDF pages, note markers/Cancel/Save `pointer`, editor panel `default`, textarea `text` in Text mode, and chrome/popovers unaffected.
- **Comic cursor corruption on tool switching or page eviction** → Separate write-once original-cursor snapshots per session with explicit update/prune/restore over engine-provided `cursorElements`; tests cover pre-existing inline values/priorities, elements without inline cursor, Pen→Eraser→exit switches, section load while active, evicted persistent `.page` placeholders and detached images restoring on the synchronous unload sync, reopened pages reapplying the active tool cursor, unloaded placeholders/failed-page retry controls not receiving the tool cursor (retry button keeps the shadow `pointer` cursor), scroll page/image receiving the cursor while the `.strip` scroller and blank tail keep normal cursors, session detach/destroy/book-open teardown, and non-comic sessions remaining untouched.
- **Stale cursor after page load/layout change** → Reflow already reapplies the desired cursor on tool/flow/section/loading/error changes; PDF container attributes follow React mode props and newly mounted pages read the active mode; comic sessions reapply on new page/image surfaces. Tests assert no stale icon after exit or section replacement.

## Migration Plan

No persisted data, settings, or protocol migration is required; reverting the frontend changes fully rolls the feature back. Implementation updates the reader/annotation/module docs (`docs/reader.md`, `docs/annotations.md`, `docs/modules.md`), the manual E2E cursor checklist (`docs/testing-e2e.md`), the user-facing highlight/PDF guides (`docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`), and the unreleased `CHANGELOG.md` entry alongside code and tests, and removes the stale `docs/reader.md` "Canvas Theme Filters" item claiming `.pdf-theme-dark`/`.pdf-theme-sepia` recolor PDF pages (the filters were removed and PDF pages render as the file draws them), then verifies on Windows/WebView2 across reflowable EPUB/MOBI/AZW/AZW3/FB2 and RSS articles, PDF over light and dark page image content, and CBZ/CBR in paged and continuous-scroll modes, on light, sepia, and dark reader themes and at 100%/150%/200% display scaling, mouse and Wacom hover, tool/page/theme transitions, and long English, CJK, and RTL highlight selection.

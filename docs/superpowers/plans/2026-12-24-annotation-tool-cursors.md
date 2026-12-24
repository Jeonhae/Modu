# Annotation Tool Cursors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a tool-specific 32×32 icon cursor only over actionable content for the active annotation tool on reflowable books/RSS, PDFs, and CBZ/CBR comics, with exact action-point hotspots, native fallbacks, scoped normal cursors on chrome/controls, and complete restoration across tool switches, new pages, eviction, and teardown.

**Architecture:** One pure TypeScript resolver (`src/features/reader/lib/annotation-tool-cursors.ts`) owns the four inline-SVG cursor data URLs, hotspots, fallbacks, final CSS strings, and tool mappings. Reflow, PDF, and comic surfaces consume that resolver; no surface builds cursor strings locally. Reflow reuses its existing parent-document surface and auto-hide flow, PDF combines annotation-layer inline cursors with page-scoped Highlight CSS, and comics keep a dedicated per-session write-once original-cursor snapshot map inside `FoliateInkInteractionController`, separate from `suppressStyle`.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Zustand 5, Vitest + jsdom, Tauri 2, Foliate reader runtime, PDF.js legacy build.

**Spec:** `openspec/changes/annotation-tool-cursors/` (normative), with approved rationale in `docs/superpowers/specs/2026-12-24-annotation-tool-cursors-design.md`.

## Files and Responsibilities

- Create `src/features/reader/lib/annotation-tool-cursors.ts`: resolver, SVG cursor definitions, hotspots, fallbacks, CSS values, reflow/PDF/comic mappings.
- Modify `src/features/reader/engines/reflow-input-surface.ts`: widen `ReflowInputCursor` and use the resolver in `setToolCursor`.
- Modify `src/features/reader/engines/reflow-input-bridge.ts`: resolve tool cursors in `getCursorForTarget`.
- Modify `src/features/reader/engines/foliate-engine.ts`: resolve reflow tool cursor; populate comic `cursorElements`; no `.strip` cursor target.
- Modify `src/features/reader/engines/foliate-ink-core.ts`: required `ComicPageSurface.cursorElements`.
- Modify `src/features/reader/engines/foliate-ink-render-cache.ts`: populate `cursorElements` in `createFallbackComicSurface()`.
- Modify `src/features/reader/engines/foliate-ink-interaction.ts`: per-session comic cursor snapshot/apply/prune/restore lifecycle.
- Modify `src/features/reader/engines/comic-strip.ts`: shadow `.page button` keeps `cursor: pointer`.
- Modify `src/features/reader/components/PDFAnnotationLayer.tsx`: inline icon cursor for Pen/Erase/Text; clear for none/Highlight; Text note control cursors.
- Modify `src/features/reader/engines/pdf/PdfPageCanvas.tsx`: Highlight attribute and custom property on `.pdf-page-container`.
- Modify `src/features/reader/engines/pdfjs-engine.css`: scoped Highlight cursor inheritance.
- Create/update tests: `tests/annotation-tool-cursors.test.ts`, `tests/reflow-input-bridge.test.ts`, `tests/reflow-input-surface.test.ts`, `tests/reflow-input-engine.test.tsx`, `tests/pdf-ink-layer.test.tsx`, `tests/pdf-page-cursor.test.tsx`, `tests/comic-ink-flow.test.tsx`, `tests/foliate-ink-engine-modules.test.ts`.
- Update docs and release notes: `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, `CHANGELOG.md`.

---

## Task 1: Shared annotation cursor resolver and SVG definitions

**Files:**
- Create: `src/features/reader/lib/annotation-tool-cursors.ts`
- Create: `tests/annotation-tool-cursors.test.ts`

- [ ] **Step 1: Write the failing resolver test**

Create `tests/annotation-tool-cursors.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DEFAULT_ACCENT_COLOR } from "../src/core/lib/design-tokens";
import {
    ANNOTATION_CURSOR_ACCENT,
    ANNOTATION_CURSOR_OUTLINE,
    ANNOTATION_CURSOR_SIZE,
    ANNOTATION_TOOL_CURSORS,
    annotationCursorToolForComicTool,
    annotationCursorToolForPdfMode,
    annotationCursorToolForReflowTool,
    annotationToolCursorCss,
    type AnnotationCursorTool,
} from "../src/features/reader/lib/annotation-tool-cursors";

const tools: AnnotationCursorTool[] = ["pen", "eraser", "highlight", "text"];

function decodeCursorSvg(css: string): string {
    const match = /^url\("data:image\/svg\+xml,([^"]+)"\) \d+ \d+, (?:crosshair|text|copy)$/.exec(css);
    expect(match).not.toBeNull();
    return decodeURIComponent(match![1]);
}

describe("shared annotation tool cursors", () => {
    it("defines four valid 32x32 SVG cursor data URLs with explicit dimensions and no raw hash", () => {
        for (const tool of tools) {
            const definition = ANNOTATION_TOOL_CURSORS[tool];
            const css = annotationToolCursorCss(tool);
            expect(css).toBe(definition.css);
            expect(css).not.toContain("#");
            expect(css).toContain("data:image/svg+xml,");
            const svg = decodeCursorSvg(css);
            const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
            expect(parsed.querySelector("parsererror")).toBeNull();
            const root = parsed.documentElement;
            expect(root.localName).toBe("svg");
            expect(root.namespaceURI).toBe("http://www.w3.org/2000/svg");
            expect(root.getAttribute("width")).toBe("32");
            expect(root.getAttribute("height")).toBe("32");
            expect(root.getAttribute("viewBox")).toBe("0 0 32 32");
            expect(svg).toContain(ANNOTATION_CURSOR_OUTLINE);
            expect(svg).toContain(DEFAULT_ACCENT_COLOR);
        }
    });

    it("uses the approved action-point hotspots and native fallbacks", () => {
        expect(ANNOTATION_CURSOR_SIZE).toBe(32);
        expect(ANNOTATION_CURSOR_OUTLINE).toBe("#141416");
        expect(ANNOTATION_CURSOR_ACCENT).toBe(DEFAULT_ACCENT_COLOR);
        expect(ANNOTATION_TOOL_CURSORS.pen.hotspot).toEqual({ x: 6, y: 26 });
        expect(ANNOTATION_TOOL_CURSORS.eraser.hotspot).toEqual({ x: 6, y: 26 });
        expect(ANNOTATION_TOOL_CURSORS.highlight.hotspot).toEqual({ x: 6, y: 26 });
        expect(ANNOTATION_TOOL_CURSORS.text.hotspot).toEqual({ x: 5, y: 5 });
        expect(ANNOTATION_TOOL_CURSORS.pen.fallback).toBe("crosshair");
        expect(ANNOTATION_TOOL_CURSORS.eraser.fallback).toBe("crosshair");
        expect(ANNOTATION_TOOL_CURSORS.highlight.fallback).toBe("text");
        expect(ANNOTATION_TOOL_CURSORS.text.fallback).toBe("copy");
        for (const tool of tools) {
            const { hotspot } = ANNOTATION_TOOL_CURSORS[tool];
            expect(Number.isInteger(hotspot.x)).toBe(true);
            expect(Number.isInteger(hotspot.y)).toBe(true);
            expect(hotspot.x).toBeGreaterThanOrEqual(0);
            expect(hotspot.y).toBeGreaterThanOrEqual(0);
            expect(hotspot.x).toBeLessThan(32);
            expect(hotspot.y).toBeLessThan(32);
            expect(annotationToolCursorCss(tool).endsWith(`, ${ANNOTATION_TOOL_CURSORS[tool].fallback}`)).toBe(true);
        }
    });

    it("maps reflow, PDF, and comic tools including inactive states", () => {
        expect(annotationCursorToolForReflowTool("pen")).toBe("pen");
        expect(annotationCursorToolForReflowTool("eraser")).toBe("eraser");
        expect(annotationCursorToolForReflowTool("highlighter")).toBe("highlight");
        expect(annotationCursorToolForReflowTool("none")).toBeNull();
        expect(annotationCursorToolForPdfMode("pen")).toBe("pen");
        expect(annotationCursorToolForPdfMode("erase")).toBe("eraser");
        expect(annotationCursorToolForPdfMode("highlight")).toBe("highlight");
        expect(annotationCursorToolForPdfMode("text")).toBe("text");
        expect(annotationCursorToolForPdfMode("none")).toBeNull();
        expect(annotationCursorToolForComicTool("pen")).toBe("pen");
        expect(annotationCursorToolForComicTool("eraser")).toBe("eraser");
        expect(annotationCursorToolForComicTool("none")).toBeNull();
    });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run:

```bash
pnpm test tests/annotation-tool-cursors.test.ts
```

Expected: FAIL resolving `../src/features/reader/lib/annotation-tool-cursors` (module does not exist yet).

- [ ] **Step 3: Create the shared resolver**

Create `src/features/reader/lib/annotation-tool-cursors.ts`:

```ts
import { DEFAULT_ACCENT_COLOR } from "../../../core/lib/design-tokens";

export type AnnotationCursorTool = "pen" | "eraser" | "highlight" | "text";
export type AnnotationCursorFallback = "crosshair" | "text" | "copy";
export type ReflowAnnotationTool = "none" | "pen" | "eraser" | "highlighter";
export type PdfAnnotationMode = "none" | "highlight" | "pen" | "text" | "erase";
export type ComicAnnotationTool = "none" | "pen" | "eraser";

export const ANNOTATION_CURSOR_SIZE = 32;
export const ANNOTATION_CURSOR_OUTLINE = "#141416";
export const ANNOTATION_CURSOR_FILL = "#f7f7f2";
export const ANNOTATION_CURSOR_ACCENT = DEFAULT_ACCENT_COLOR;

export interface AnnotationCursorHotspot {
    x: number;
    y: number;
}

export interface AnnotationToolCursorDefinition {
    readonly tool: AnnotationCursorTool;
    readonly svg: string;
    readonly hotspot: AnnotationCursorHotspot;
    readonly fallback: AnnotationCursorFallback;
    readonly css: string;
}

const svgRoot = (body: string): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">${body}</svg>`;

function createCursor(
    tool: AnnotationCursorTool,
    body: string,
    hotspot: AnnotationCursorHotspot,
    fallback: AnnotationCursorFallback,
): AnnotationToolCursorDefinition {
    const svg = svgRoot(body);
    const encoded = encodeURIComponent(svg);
    return Object.freeze({
        tool,
        svg,
        hotspot: Object.freeze({ ...hotspot }),
        fallback,
        css: `url("data:image/svg+xml,${encoded}") ${hotspot.x} ${hotspot.y}, ${fallback}`,
    });
}

export const ANNOTATION_TOOL_CURSORS: Readonly<Record<AnnotationCursorTool, AnnotationToolCursorDefinition>> =
    Object.freeze({
        pen: createCursor(
            "pen",
            `<path d="M12 21L25 8L28 11L15 24Z" fill="${ANNOTATION_CURSOR_FILL}" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="2" stroke-linejoin="miter"/>` +
            `<path d="M23 10L25 8L28 11L26 13Z" fill="${ANNOTATION_CURSOR_ACCENT}" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="1.5" stroke-linejoin="miter"/>` +
            `<path d="M2 26H11M6 21V31" fill="none" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="4"/>` +
            `<path d="M2 26H11M6 21V31" fill="none" stroke="${ANNOTATION_CURSOR_FILL}" stroke-width="1.5"/>`,
            { x: 6, y: 26 },
            "crosshair",
        ),
        eraser: createCursor(
            "eraser",
            `<path d="M6 26L17 11L29 15L19 29Z" fill="${ANNOTATION_CURSOR_FILL}" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="2" stroke-linejoin="miter"/>` +
            `<path d="M18 16L23 18L20 23L15 21Z" fill="${ANNOTATION_CURSOR_ACCENT}" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="1.5" stroke-linejoin="miter"/>`,
            { x: 6, y: 26 },
            "crosshair",
        ),
        highlight: createCursor(
            "highlight",
            `<path d="M6 26L11 18L24 12L29 17L13 25Z" fill="${ANNOTATION_CURSOR_FILL}" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="2" stroke-linejoin="miter"/>` +
            `<path d="M20 15L24 17L21 22L17 20Z" fill="${ANNOTATION_CURSOR_ACCENT}" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="1.5" stroke-linejoin="miter"/>`,
            { x: 6, y: 26 },
            "text",
        ),
        text: createCursor(
            "text",
            `<path d="M5 5H23L29 11V27H5Z" fill="${ANNOTATION_CURSOR_FILL}" stroke="${ANNOTATION_CURSOR_OUTLINE}" stroke-width="2" stroke-linejoin="miter"/>` +
            `<path d="M23 8L26 11H23Z" fill="${ANNOTATION_CURSOR_ACCENT}"/>` +
            `<path d="M10 11H21V15H17V23H14V15H10Z" fill="${ANNOTATION_CURSOR_OUTLINE}"/>`,
            { x: 5, y: 5 },
            "copy",
        ),
    });

export function annotationToolCursorCss(tool: AnnotationCursorTool): string {
    return ANNOTATION_TOOL_CURSORS[tool].css;
}

export function annotationCursorToolForReflowTool(tool: ReflowAnnotationTool): AnnotationCursorTool | null {
    if (tool === "pen" || tool === "eraser") return tool;
    if (tool === "highlighter") return "highlight";
    return null;
}

export function annotationCursorToolForPdfMode(mode: PdfAnnotationMode): AnnotationCursorTool | null {
    if (mode === "pen" || mode === "highlight" || mode === "text") return mode;
    if (mode === "erase") return "eraser";
    return null;
}

export function annotationCursorToolForComicTool(tool: ComicAnnotationTool): AnnotationCursorTool | null {
    return tool === "pen" || tool === "eraser" ? tool : null;
}
```

- [ ] **Step 4: Run the resolver test**

Run:

```bash
pnpm test tests/annotation-tool-cursors.test.ts
```

Expected: PASS (three tests).

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/lib/annotation-tool-cursors.ts tests/annotation-tool-cursors.test.ts
git commit -s -m "feat(reader): add shared annotation tool cursor definitions" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: one commit containing only the resolver and its test.

---

## Task 2: Reflow tool cursors

**Files:**
- Modify: `src/features/reader/engines/reflow-input-surface.ts`
- Modify: `src/features/reader/engines/reflow-input-bridge.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `tests/reflow-input-bridge.test.ts`
- Modify: `tests/reflow-input-surface.test.ts`
- Modify: `tests/reflow-input-engine.test.tsx`

- [ ] **Step 1: Update reflow tests to expect resolved cursor values**

In `tests/reflow-input-bridge.test.ts`, add near the imports:

```ts
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
```

Change the expectations in `chooses cursors for tools and target kinds` to:

```ts
        expect(cursors).toEqual([
            "pointer",
            "text",
            "default",
            annotationToolCursorCss("pen"),
            annotationToolCursorCss("eraser"),
            annotationToolCursorCss("highlight"),
            "default",
        ]);
```

In `tests/reflow-input-surface.test.ts`, add:

```ts
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
```

Change the tool assertions in `applies cursor, touch action, and tool cursors` to:

```ts
        surface.setToolCursor("pen");
        expect(surface.element.style.cursor).toBe(annotationToolCursorCss("pen"));
        surface.setToolCursor("eraser");
        expect(surface.element.style.cursor).toBe(annotationToolCursorCss("eraser"));
        surface.setToolCursor("highlighter");
        expect(surface.element.style.cursor).toBe(annotationToolCursorCss("highlight"));
        surface.setToolCursor("none");
        expect(surface.element.style.cursor).toBe("default");
```

Leave the initial native `setCursor` loop (`default`, `pointer`, `text`, `crosshair`, `none`) unchanged.

In `tests/reflow-input-engine.test.tsx`, add near the imports:

```ts
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";

const PEN_CURSOR = annotationToolCursorCss("pen");
const HIGHLIGHT_CURSOR = annotationToolCursorCss("highlight");
```

Apply these exact expectation updates:

1. In the test starting `mounts the surface inside the layer mount...`:

```ts
            h.engine.setInkDrawing({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
            expect(surface.style.cursor).toBe(PEN_CURSOR);
            h.engine.setReflowActiveTool("highlighter");
            expect(surface.style.cursor).toBe(HIGHLIGHT_CURSOR);
            h.engine.setReflowActiveTool("none");
            expect(surface.style.cursor).toBe("default");
```

2. In the test starting `auto-hides and restores the surface cursor after 1000ms inactivity...`, replace every `expect(surface.style.cursor).toBe("crosshair")` with `expect(surface.style.cursor).toBe(PEN_CURSOR)`. Keep every hover `expect(surface.style.cursor).toBe("text")` and every hide `expect(surface.style.cursor).toBe("none")` unchanged. This includes the section-replacement assertion near the end of that test where Pen remains active.

3. In the test starting `controls cursor auto-hide through the explicit engine API...`, keep the hover `text` and hide `none` assertions unchanged.

- [ ] **Step 2: Run the reflow tests to verify failure**

Run:

```bash
pnpm test tests/reflow-input-bridge.test.ts tests/reflow-input-surface.test.ts tests/reflow-input-engine.test.tsx
```

Expected: FAIL with tool cursor assertions receiving bare `"crosshair"` / `"text"` instead of the shared `url("data:image/svg+xml,...") ...` values.

- [ ] **Step 3: Widen the cursor type and use the resolver in the surface**

In `src/features/reader/engines/reflow-input-surface.ts`, replace the `ReflowInputCursor` union with:

```ts
export type ReflowInputCursor = string;
```

Add the import:

```ts
import { annotationCursorToolForReflowTool, annotationToolCursorCss } from "../lib/annotation-tool-cursors";
```

Replace `setToolCursor` with:

```ts
    setToolCursor(tool: "none" | "pen" | "eraser" | "highlighter"): void {
        const cursorTool = annotationCursorToolForReflowTool(tool);
        this.setCursor(cursorTool ? annotationToolCursorCss(cursorTool) : "default");
    }
```

- [ ] **Step 4: Use the resolver in the bridge**

In `src/features/reader/engines/reflow-input-bridge.ts`, add:

```ts
import {
    annotationCursorToolForReflowTool,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";
```

Replace the first two lines of `getCursorForTarget`:

```ts
        if (activeTool === "pen" || activeTool === "eraser") return "crosshair";
        if (activeTool === "highlighter") return "text";
```

with:

```ts
        const toolCursor = annotationCursorToolForReflowTool(activeTool);
        if (toolCursor) return annotationToolCursorCss(toolCursor);
```

Keep the hover-target branches (`interactive`/`highlight` -> `pointer`, `text` -> `text`, otherwise `default`) unchanged.

- [ ] **Step 5: Use the resolver in the Foliate engine**

In `src/features/reader/engines/foliate-engine.ts`, add:

```ts
import {
    annotationCursorToolForReflowTool,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";
```

Replace `toolCursorForActiveTool()` with:

```ts
    private toolCursorForActiveTool(): ReflowInputCursor {
        const tool = annotationCursorToolForReflowTool(this.reflowActiveTool);
        return tool ? annotationToolCursorCss(tool) : 'default';
    }
```

Leave `applyReflowCursor`, `setReflowDesiredCursor`, `showReflowCursor`, `hideReflowCursor`, `resetReflowCursorAutoHide`, and the section/loading/error call sites unchanged so the existing auto-hide flow now stores and restores the resolved icon value.

- [ ] **Step 6: Run the reflow tests**

Run:

```bash
pnpm test tests/reflow-input-bridge.test.ts tests/reflow-input-surface.test.ts tests/reflow-input-engine.test.tsx
```

Expected: PASS for all three files.

- [ ] **Step 7: Commit**

```bash
git add src/features/reader/engines/reflow-input-surface.ts src/features/reader/engines/reflow-input-bridge.ts src/features/reader/engines/foliate-engine.ts tests/reflow-input-bridge.test.ts tests/reflow-input-surface.test.ts tests/reflow-input-engine.test.tsx
git commit -s -m "feat(reader): show tool cursors on reflow content" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: one commit for reflow cursor integration and its tests.

---

## Task 3: PDF annotation layer and Text note control cursors

**Files:**
- Modify: `src/features/reader/components/PDFAnnotationLayer.tsx`
- Modify: `tests/pdf-ink-layer.test.tsx`

- [ ] **Step 1: Add failing PDF layer cursor tests**

In `tests/pdf-ink-layer.test.tsx`, add near the imports:

```ts
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
```

Before the closing `});` of the main `describe`, add:

```ts
    it("uses shared icon cursors on the PDF annotation layer and clears them outside point tools", () => {
        const harness = renderLayer({ mode: "pen" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("pen"));
        harness.rerender({ mode: "erase" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("eraser"));
        harness.rerender({ mode: "text" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("text"));
        harness.rerender({ mode: "highlight" });
        expect(harness.layer.style.cursor).toBe("");
        harness.rerender({ mode: "pen" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("pen"));
        harness.rerender({ mode: "none" });
        expect(harness.layer.style.cursor).toBe("");
    });

    it("keeps pointer/default/text cursors on PDF text-note controls", () => {
        const textNote = annotation({
            id: "note-cursor-1",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "textNote",
            textNoteContent: "My note",
            noteContent: "My note",
            selectedText: "My note",
            color: "blue",
            rect: { x: 200, y: 300, width: 18, height: 18 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ mode: "text", annotations: [textNote] });
        const marker = harness.container.querySelector<HTMLButtonElement>('button[title="My note"]');
        expect(marker).toBeTruthy();
        expect(marker!.style.cursor).toBe("pointer");
        act(() => { marker!.click(); });
        const textarea = harness.container.querySelector<HTMLTextAreaElement>("textarea");
        expect(textarea).toBeTruthy();
        const panel = textarea!.parentElement as HTMLElement;
        expect(panel.style.cursor).toBe("default");
        expect(textarea!.style.cursor).toBe("text");
        const buttons = Array.from(harness.container.querySelectorAll<HTMLButtonElement>("button"));
        const cancel = buttons.find((button) => button.textContent === "Cancel");
        const save = buttons.find((button) => button.textContent === "Save");
        expect(cancel).toBeTruthy();
        expect(save).toBeTruthy();
        expect(cancel!.style.cursor).toBe("pointer");
        expect(save!.style.cursor).toBe("pointer");
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("text"));
    });
```

- [ ] **Step 2: Run the PDF layer tests to verify failure**

Run:

```bash
pnpm test tests/pdf-ink-layer.test.tsx
```

Expected: FAIL because the layer still has bare/incorrect cursors and note controls do not set the required pointer/default/text cursors.

- [ ] **Step 3: Apply the shared resolver and control cursors in `PDFAnnotationLayer`**

In `src/features/reader/components/PDFAnnotationLayer.tsx`, add:

```ts
import {
    annotationCursorToolForPdfMode,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";
```

Inside the component, before `return (`:

```ts
    const toolCursor = annotationCursorToolForPdfMode(mode);
    const toolCursorCss = toolCursor ? annotationToolCursorCss(toolCursor) : undefined;
```

Replace the layer `div` opening props with:

```tsx
        <div
            ref={layerRef}
            className={cn(
                "absolute inset-0 z-20",
                (mode === "pen" || mode === "text" || mode === "erase") && "touch-none",
                (mode === "pen" || mode === "erase") && "select-none",
                (mode === "none" || mode === "highlight") && "pointer-events-none",
            )}
            style={toolCursorCss ? { cursor: toolCursorCss } : undefined}
            onContextMenu={handleLayerContextMenu}
            onDragStart={handleLayerDragStart}
            onPointerDown={handleLayerPointerDown}
            onPointerMove={handleLayerPointerMove}
            onPointerUp={handleLayerPointerUp}
            onPointerCancel={handleLayerPointerCancel}
            onPointerLeave={handleLayerPointerLeave}
            onLostPointerCapture={handleLayerLostPointerCapture}
        >
```

Keep the existing pointer handlers, canvas, and `pointer-events` behavior unchanged.

In the existing text-note marker button style object, add:

```tsx
                                cursor: "pointer",
```

In the text-note editor panel `div` style object, add:

```tsx
                        cursor: "default",
```

In the editor `<textarea>` style object, add:

```tsx
                            cursor: "text",
```

In both the Cancel and Save button style objects, add:

```tsx
                                cursor: "pointer",
```

Do not add any cursor declarations to highlight/ink rendering or canvas elements.

- [ ] **Step 4: Run the PDF layer tests**

Run:

```bash
pnpm test tests/pdf-ink-layer.test.tsx
```

Expected: PASS, including the new cursor tests and existing ink/note tests.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/components/PDFAnnotationLayer.tsx tests/pdf-ink-layer.test.tsx
git commit -s -m "feat(reader): add icon cursors to PDF annotation tools" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: one commit for PDF layer cursors and note-control cursors.

---

## Task 4: PDF Highlight page-scoped cursor

**Files:**
- Modify: `src/features/reader/engines/pdf/PdfPageCanvas.tsx`
- Modify: `src/features/reader/engines/pdfjs-engine.css`
- Create: `tests/pdf-page-cursor.test.tsx`

- [ ] **Step 1: Write the failing page/cursor DOM and CSS test**

Create `tests/pdf-page-cursor.test.tsx`:

```tsx
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";
import { PageCanvas } from "../src/features/reader/engines/pdf/PdfPageCanvas";
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
import type { Annotation } from "../src/core/types";

// @ts-expect-error React 19 act environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

function makePage(pageNumber = 99): PDFPageProxy {
    return {
        pageNumber,
        rotate: 0,
        getViewport: ({ scale }: { scale: number }) => ({
            width: 600 * scale,
            height: 800 * scale,
            scale,
        }),
        cleanup: vi.fn(),
    } as unknown as PDFPageProxy;
}

function renderCanvas(mode: "none" | "highlight" | "pen" | "text" | "erase", pageNumber = 99) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const render = (nextMode: typeof mode, nextPageNumber = pageNumber) => {
        act(() => {
            root.render(
                <PageCanvas
                    page={makePage(nextPageNumber)}
                    scale={1}
                    rotation={0}
                    isRenderActive={false}
                    getRenderPriority={() => 1}
                    annotations={[] as Annotation[]}
                    annotationMode={nextMode}
                    highlightColor="yellow"
                    penColor="blue"
                    penWidth={3}
                    enableTextLayer={false}
                    preferSharpCanvas={false}
                    reduceRenderQuality={false}
                    snapCssToPixels={false}
                    useStreamTextLayer={false}
                    calibrateTextLayerWidths={false}
                />,
            );
        });
    };
    render(mode);
    return {
        root,
        container,
        rerender(modeNext: typeof mode, nextPageNumber = pageNumber) {
            render(modeNext, nextPageNumber);
        },
    };
}

beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
    });
});

afterEach(() => {
    while (roots.length) act(() => roots.pop()!.unmount());
    document.body.innerHTML = "";
    document.head.querySelectorAll("style[data-pdf-cursor-test]").forEach((style) => style.remove());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("PDF highlight page cursor", () => {
    it("marks only highlight-mode page containers and clears the attribute and custom property on switch", () => {
        const highlightCss = annotationToolCursorCss("highlight");
        const harness = renderCanvas("highlight");
        const page = harness.container.querySelector<HTMLElement>(".pdf-page-container")!;
        expect(page.dataset.annotationCursor).toBe("highlight");
        expect(page.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe(highlightCss);

        harness.rerender("text");
        expect(page.hasAttribute("data-annotation-cursor")).toBe(false);
        expect(page.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe("");

        harness.rerender("highlight");
        expect(page.dataset.annotationCursor).toBe("highlight");
        expect(page.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe(highlightCss);

        const next = renderCanvas("highlight", 100);
        const nextPage = next.container.querySelector<HTMLElement>(".pdf-page-container")!;
        expect(nextPage.dataset.annotationCursor).toBe("highlight");
        expect(nextPage.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe(highlightCss);
        next.rerender("none");
        expect(nextPage.hasAttribute("data-annotation-cursor")).toBe(false);
        expect(nextPage.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe("");
    });

    it("inherits the highlight cursor through text/link layer CSS and restores native cursors after exit", () => {
        const css = readFileSync(resolve("src/features/reader/engines/pdfjs-engine.css"), "utf-8");
        const style = document.createElement("style");
        style.dataset.pdfCursorTest = "true";
        style.textContent = css;
        document.head.appendChild(style);
        const page = document.createElement("div");
        page.className = "pdf-page-container";
        page.dataset.annotationCursor = "highlight";
        page.style.setProperty("--pdf-annotation-tool-cursor", annotationToolCursorCss("highlight"));
        const textLayer = document.createElement("div");
        textLayer.className = "textLayer";
        const span = document.createElement("span");
        span.textContent = "Selectable";
        const br = document.createElement("br");
        const endOfContent = document.createElement("div");
        endOfContent.className = "endOfContent";
        textLayer.append(span, br, endOfContent);
        const link = document.createElement("a");
        link.className = "pdf-link";
        const outside = document.createElement("div");
        outside.className = "reader-chrome cursor-auto";
        page.append(textLayer, link);
        document.body.append(page, outside);

        expect(getComputedStyle(textLayer).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(span).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(br).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(endOfContent).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(link).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(outside).cursor).toBe("auto");

        page.removeAttribute("data-annotation-cursor");
        page.style.removeProperty("--pdf-annotation-tool-cursor");
        expect(getComputedStyle(span).cursor).toBe("text");
        expect(getComputedStyle(link).cursor).toBe("pointer");
    });
});
```

- [ ] **Step 2: Run the page cursor test to verify failure**

Run:

```bash
pnpm test tests/pdf-page-cursor.test.tsx
```

Expected: FAIL because `.pdf-page-container` has no Highlight attribute/custom property and the CSS override does not exist.

- [ ] **Step 3: Mark the PDF page container while Highlight is active**

In `src/features/reader/engines/pdf/PdfPageCanvas.tsx`, add:

```ts
import { annotationToolCursorCss } from "../../lib/annotation-tool-cursors";
```

Immediately after the `shouldRender` declaration, add:

```ts
    useLayoutEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        if (annotationMode === "highlight") {
            container.dataset.annotationCursor = "highlight";
            container.style.setProperty("--pdf-annotation-tool-cursor", annotationToolCursorCss("highlight"));
        } else {
            delete container.dataset.annotationCursor;
            container.style.removeProperty("--pdf-annotation-tool-cursor");
        }
    }, [annotationMode]);
```

Do not change the `PDFAnnotationLayer` props or Highlight's `pointer-events: none` behavior.

- [ ] **Step 4: Add scoped Highlight CSS**

In `src/features/reader/engines/pdfjs-engine.css`, directly after the `.pdf-page-container` rule, add:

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

Keep the existing `.textLayer :is(span, br)` `cursor: text` and `.pdf-link` `cursor: pointer` rules unchanged so they take over again once the attribute is removed. The `.pdf-link` selector here is defensive only because the link layer is absent while annotation tools are active.

- [ ] **Step 5: Run PDF cursor and selection tests**

Run:

```bash
pnpm test tests/pdf-page-cursor.test.tsx tests/pdf-text-selection.test.ts tests/pdf-ink-layer.test.tsx
```

Expected: PASS for all three files.

- [ ] **Step 6: Commit**

```bash
git add src/features/reader/engines/pdf/PdfPageCanvas.tsx src/features/reader/engines/pdfjs-engine.css tests/pdf-page-cursor.test.tsx
git commit -s -m "feat(reader): scope PDF highlight cursor to page content" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: one commit for PDF Highlight page scope and its tests.

---

## Task 5: Comic cursor targets and session lifecycle

**Files:**
- Modify: `src/features/reader/engines/foliate-ink-core.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/engines/foliate-ink-render-cache.ts`
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`
- Modify: `src/features/reader/engines/comic-strip.ts`
- Modify: `tests/comic-ink-flow.test.tsx`
- Modify: `tests/foliate-ink-engine-modules.test.ts`

- [ ] **Step 1: Add failing comic cursor tests**

In `tests/foliate-ink-engine-modules.test.ts`, in the test starting `applies/restores drawing styles and commits anchored pen strokes through the renderer`, set original non-comic cursor declarations before configuring Pen:

```ts
        doc.documentElement.style.setProperty("cursor", "text");
        doc.body.style.setProperty("cursor", "zoom-in");
```

After configuring Pen and asserting drawing styles, add:

```ts
        expect(doc.documentElement.style.cursor).toBe("text");
        expect(doc.body.style.cursor).toBe("zoom-in");
```

After configuring `{ tool: "none" }` and restoring drawing styles, add:

```ts
        expect(doc.documentElement.style.cursor).toBe("text");
        expect(doc.body.style.cursor).toBe("zoom-in");
```

In `tests/comic-ink-flow.test.tsx`, add near the imports:

```ts
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
```

Add these tests inside the paged comic `describe` (`comic fixed-layout page ink rendering`), before its closing `});`:

```ts
    it("applies comic cursors to paged page roots, updates on tool switch, and restores originals", () => {
        const { engine, contents } = makePagedComic();
        const doc = contents[0].doc;
        doc.body.style.setProperty("cursor", "grab", "important");
        const pen = annotationToolCursorCss("pen");
        const eraser = annotationToolCursorCss("eraser");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(doc.documentElement.style.getPropertyValue("cursor")).toBe(pen);
            expect(doc.documentElement.style.getPropertyPriority("cursor")).toBe("important");
            expect(doc.body.style.getPropertyValue("cursor")).toBe(pen);
            expect(doc.body.style.getPropertyPriority("cursor")).toBe("important");

            engine.setInkDrawing({ tool: "eraser", bookId: "book-1" });
            expect(doc.documentElement.style.getPropertyValue("cursor")).toBe(eraser);
            expect(doc.body.style.getPropertyValue("cursor")).toBe(eraser);

            engine.setInkDrawing({ tool: "none" });
            expect(doc.documentElement.style.getPropertyValue("cursor")).toBe("");
            expect(doc.body.style.getPropertyValue("cursor")).toBe("grab");
            expect(doc.body.style.getPropertyPriority("cursor")).toBe("important");

            // Re-enter Pen, then tear the engine down: destroy must restore the originals.
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(doc.body.style.getPropertyValue("cursor")).toBe(pen);
        } finally {
            engine.destroy();
        }
        expect(doc.documentElement.style.getPropertyValue("cursor")).toBe("");
        expect(doc.body.style.getPropertyValue("cursor")).toBe("grab");
        expect(doc.body.style.getPropertyPriority("cursor")).toBe("important");
    });

    it("applies the active cursor to a newly loaded paged comic document and restores on teardown", () => {
        const { engine, contents } = makePagedComic();
        const pen = annotationToolCursorCss("pen");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(contents[0].doc.documentElement.style.getPropertyValue("cursor")).toBe(pen);
            const nextDoc = document.implementation.createHTMLDocument("comic-page-1-new");
            nextDoc.body.innerHTML = '<img src="blob:comic-new">';
            const nextImage = nextDoc.querySelector("img") as HTMLImageElement;
            mockRect(nextImage, { left: 10, top: 20, width: 200, height: 300 });
            mockRect(nextDoc.documentElement, { left: 0, top: 0, width: 400, height: 800 });
            contents.push({
                index: 1,
                doc: nextDoc,
                image: nextImage,
                content: { index: 1, doc: nextDoc },
            });
            (engine as unknown as { handleComicSurfaceChange(index?: number): void }).handleComicSurfaceChange(1);
            expect(nextDoc.documentElement.style.getPropertyValue("cursor")).toBe(pen);
            expect(nextDoc.body.style.getPropertyValue("cursor")).toBe(pen);
            engine.setInkDrawing({ tool: "none" });
            expect(nextDoc.documentElement.style.getPropertyValue("cursor")).toBe("");
            expect(nextDoc.body.style.getPropertyValue("cursor")).toBe("");
        } finally {
            engine.destroy();
        }
    });
```

Add these tests inside the continuous-scroll comic `describe` (`comic continuous scroll page ink`), before its closing `});`:

```ts
    it("applies scroll comic cursors only to page/image surfaces and keeps the strip scroller clean", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const scroller = strip.shadowRoot.querySelector<HTMLElement>(".strip")!;
        images[0].style.setProperty("cursor", "zoom-in", "important");
        pages[0].style.setProperty("cursor", "default");
        const { engine } = makeScrollEngine({ pages, images });
        const pen = annotationToolCursorCss("pen");
        const eraser = annotationToolCursorCss("eraser");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(pages[0].style.getPropertyValue("cursor")).toBe(pen);
            expect(images[0].style.getPropertyValue("cursor")).toBe(pen);
            expect(pages[1].style.getPropertyValue("cursor")).toBe(pen);
            expect(images[1].style.getPropertyValue("cursor")).toBe(pen);
            expect(scroller.style.getPropertyValue("cursor")).toBe("");

            engine.setInkDrawing({ tool: "eraser", bookId: "book-1" });
            expect(pages[0].style.getPropertyValue("cursor")).toBe(eraser);
            expect(images[0].style.getPropertyValue("cursor")).toBe(eraser);
            expect(scroller.style.getPropertyValue("cursor")).toBe("");

            engine.setInkDrawing({ tool: "none" });
            expect(images[0].style.getPropertyValue("cursor")).toBe("zoom-in");
            expect(images[0].style.getPropertyPriority("cursor")).toBe("important");
            expect(pages[0].style.getPropertyValue("cursor")).toBe("default");
            expect(pages[1].style.getPropertyValue("cursor")).toBe("");
            expect(images[1].style.getPropertyValue("cursor")).toBe("");
            expect(scroller.style.getPropertyValue("cursor")).toBe("");
            const shadowStyle = strip.shadowRoot.querySelector("style")?.textContent ?? "";
            expect(shadowStyle).toMatch(/\.page button\s*\{[^}]*cursor:\s*pointer/);
        } finally {
            engine.destroy();
        }
    });

    it("prunes evicted scroll cursors, reapplies on reload, and restores on destroy", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const { engine } = makeScrollEngine({ pages, images });
        const oldImage = images[0];
        const pen = annotationToolCursorCss("pen");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(oldImage.style.getPropertyValue("cursor")).toBe(pen);
            expect(pages[0].style.getPropertyValue("cursor")).toBe(pen);

            oldImage.remove();
            pages[0].replaceChildren();
            strip.dispatchEvent(new CustomEvent("unload", { detail: { index: 0 } }));
            expect(oldImage.style.getPropertyValue("cursor")).toBe("");
            expect(pages[0].style.getPropertyValue("cursor")).toBe("");
            const interaction = (engine as unknown as {
                inkInteraction: { comicScopeSessions: Map<EventTarget, { cursors: Map<Element, unknown> }> };
            }).inkInteraction;
            const cursorKeys = Array.from(interaction.comicScopeSessions.get(strip.shadowRoot)!.cursors.keys());
            expect(cursorKeys.includes(oldImage)).toBe(false);

            const newImage = document.createElement("img");
            newImage.alt = "Comic page 1 reloaded";
            mockRect(newImage, { left: 0, top: 10, width: 300, height: 400 });
            pages[0].appendChild(newImage);
            strip.dispatchEvent(new CustomEvent("load", { detail: { index: 0, image: newImage } }));
            expect(newImage.style.getPropertyValue("cursor")).toBe(pen);
            expect(pages[0].style.getPropertyValue("cursor")).toBe(pen);
            expect(cursorKeys.includes(newImage)).toBe(false); // cursorKeys was captured before reload
            const reloadedKeys = Array.from(interaction.comicScopeSessions.get(strip.shadowRoot)!.cursors.keys());
            expect(reloadedKeys.includes(newImage)).toBe(true);
        } finally {
            engine.destroy();
        }
        expect(pages[0].style.getPropertyValue("cursor")).toBe("");
    });
```

The line `expect(cursorKeys.includes(newImage)).toBe(false)` intentionally asserts the captured snapshot from before reload does not mutate; the following `reloadedKeys` assertion proves the new image was tracked.

- [ ] **Step 2: Run the comic tests to verify failure**

Run:

```bash
pnpm test tests/comic-ink-flow.test.tsx tests/foliate-ink-engine-modules.test.ts
```

Expected: FAIL because `ComicPageSurface.cursorElements` does not exist and comic drawing sessions never apply/restore cursors; the shadow retry rule also lacks `cursor: pointer`.

- [ ] **Step 3: Add `cursorElements` to comic surfaces**

In `src/features/reader/engines/foliate-ink-core.ts`, extend `ComicPageSurface`:

```ts
    /** Elements whose touch-action/user-select are suppressed while drawing. */
    styleElements: Element[];
    /** Elements that receive the active comic tool cursor; never the scroll scroller. */
    cursorElements: Element[];
```

In `src/features/reader/engines/foliate-engine.ts`, in the paged-comic surface construction, after the `styleElements` declarations add:

```ts
            const cursorElements: Element[] = [];
            if (doc.documentElement) cursorElements.push(doc.documentElement);
            if (doc.body) cursorElements.push(doc.body);
```

Pass `cursorElements` into that surface object immediately after `styleElements,`.

In the continuous-scroll surface construction, after the existing `styleElements` block add:

```ts
            const cursorElements: Element[] = [];
            if (page && typeof (page as unknown as { style?: unknown }).style === 'object') {
                cursorElements.push(page);
            }
            if (image && typeof (image as unknown as { style?: unknown }).style === 'object') {
                cursorElements.push(image);
            }
```

Pass `cursorElements` into the scroll surface object immediately after `styleElements,`. Do not add `scroller` to `cursorElements`; keep it in `styleElements` for drawing style suppression only.

In `src/features/reader/engines/foliate-ink-render-cache.ts`, in `createFallbackComicSurface()` after its `styleElements` block add:

```ts
        const cursorElements: Element[] = [];
        if (doc.documentElement) cursorElements.push(doc.documentElement);
        if (doc.body) cursorElements.push(doc.body);
```

Pass `cursorElements,` into the returned fallback surface object immediately after `styleElements,`.

- [ ] **Step 4: Apply, prune, and restore comic cursors in the interaction controller**

In `src/features/reader/engines/foliate-ink-interaction.ts`, add:

```ts
import {
    annotationCursorToolForComicTool,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";
```

Add a snapshot interface near `InkStyleSnapshot`:

```ts
interface InkCursorSnapshot {
    value: string;
    priority: string;
}
```

Extend `InkDocSession`:

```ts
    styles: Map<Element, Map<string, InkStyleSnapshot>>;
    /** Original inline cursor declarations for comic page targets only. */
    cursors: Map<Element, InkCursorSnapshot>;
```

Initialize `cursors: new Map(),` alongside every `styles: new Map(),` (both `ensureReflowExternalSession()` and `createScopeSession()`).

At the end of `applyDrawingStyles(session)`, just after the `for (const element of elements)` style suppression loop, add:

```ts
        this.applyComicToolCursors(session);
```

Insert these methods immediately after `applyDrawingStyles` and before `restoreElementDrawingStyles`:

```ts
    private applyComicToolCursors(session: InkDocSession): void {
        if (this.host.isComic?.() !== true) {
            this.restoreComicToolCursors(session);
            return;
        }
        const cursorTool = annotationCursorToolForComicTool(this.tool);
        if (!cursorTool || !this.isDrawingSupported()) {
            this.restoreComicToolCursors(session);
            return;
        }
        const cursor = annotationToolCursorCss(cursorTool);
        const targets = new Set<Element>();
        for (const surface of this.getComicSurfaces()) {
            if (!surface || surface.eventRoot !== session.scopeTarget) continue;
            for (const element of surface.cursorElements) {
                if (element) targets.add(element);
            }
        }
        for (const [element, snapshot] of Array.from(session.cursors.entries())) {
            if (targets.has(element)) continue;
            this.restoreElementComicCursor(element, snapshot);
            session.cursors.delete(element);
        }
        for (const element of targets) {
            const style = (element as HTMLElement).style;
            if (!style) continue;
            if (!session.cursors.has(element)) {
                session.cursors.set(element, {
                    value: style.getPropertyValue("cursor"),
                    priority: style.getPropertyPriority("cursor"),
                });
            }
            try {
                style.setProperty("cursor", cursor, "important");
            } catch {
                // Ignore unsupported style properties on minimal test DOMs.
            }
        }
    }

    private restoreElementComicCursor(element: Element, snapshot: InkCursorSnapshot): void {
        const style = (element as HTMLElement).style;
        if (!style) return;
        try {
            if (snapshot.value) {
                style.setProperty("cursor", snapshot.value, snapshot.priority);
            } else {
                style.removeProperty("cursor");
            }
        } catch {
            // Ignore restore errors on detached elements.
        }
    }

    private restoreComicToolCursors(session: InkDocSession): void {
        for (const [element, snapshot] of session.cursors) {
            this.restoreElementComicCursor(element, snapshot);
        }
        session.cursors.clear();
    }
```

Update `restoreDrawingStyles(session)` to restore cursors alongside styles:

```ts
    private restoreDrawingStyles(session: InkDocSession): void {
        for (const [element, properties] of session.styles) {
            this.restoreElementDrawingStyles(element, properties);
        }
        session.styles.clear();
        this.restoreComicToolCursors(session);
    }
```

The dedicated `session.cursors` map is write-once per element: Pen↔Eraser calls only overwrite the applied cursor, never the saved original. Pruning uses the active `surface.cursorElements` set, so evicted `.page`/images restore immediately on synchronous `unload` sync. `detachDocSession`, `detachComicScopeSession`, `detachAllDocSessions`, `detachAllComicScopeSessions`, `detachAllSessions`, and `destroy()` already call `restoreDrawingStyles`, so teardown and tool exit restore cursors automatically. Non-comic sessions never receive cursor declarations because of the host guard and because only comic surfaces provide `cursorElements`.

- [ ] **Step 5: Give the comic-strip retry button a normal pointer cursor**

In `src/features/reader/engines/comic-strip.ts`, change the shadow stylesheet line containing `.page button` to:

```ts
            .page button { position:absolute; inset:40% 10%; color:inherit; background:transparent; cursor:pointer; }`;
```

The retry button is not in `cursorElements`, so it never receives a tool cursor; this restores the normal pointer cursor that the global `button` rule cannot supply across the shadow boundary.

- [ ] **Step 6: Run comic cursor tests**

Run:

```bash
pnpm test tests/comic-ink-flow.test.tsx tests/foliate-ink-engine-modules.test.ts tests/comic-ink-coordinates.test.ts
```

Expected: PASS for all three files.

- [ ] **Step 7: Commit**

```bash
git add src/features/reader/engines/foliate-ink-core.ts src/features/reader/engines/foliate-engine.ts src/features/reader/engines/foliate-ink-render-cache.ts src/features/reader/engines/foliate-ink-interaction.ts src/features/reader/engines/comic-strip.ts tests/comic-ink-flow.test.tsx tests/foliate-ink-engine-modules.test.ts
git commit -s -m "feat(reader): add scoped comic tool cursors" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: one commit for comic cursor lifecycle and tests.

---

## Task 6: Documentation, user guides, E2E checklist, and changelog

**Files:**
- Modify: `docs/reader.md`
- Modify: `docs/annotations.md`
- Modify: `docs/modules.md`
- Modify: `docs/testing-e2e.md`
- Modify: `docs/user/highlights-and-notes.md`
- Modify: `docs/user/annotate-pdfs.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Update `docs/reader.md` reflow cursor wording, shared cursor subsection, PDF/comic notes, and stale PDF list**

In the `**Focus, cursor and auto-hide.**` paragraph, replace the sentence:

```markdown
Hover hit-testing is
animation-frame coalesced, ignores touch hover and active input, and sets the surface cursor
to `pointer` over links/highlights, `text` over text (and Highlighter), `crosshair` for
Pen/Eraser, or `default` over blank space.
```

with:

```markdown
Hover hit-testing is
animation-frame coalesced, ignores touch hover and active input, and sets the surface cursor
to `pointer` over links/highlights, `text` over text, or `default` over blank space when no
tool is active. While a tool is active the surface uses the shared inline-SVG icon cursor
from `reader/lib/annotation-tool-cursors.ts` — Pen crosshair, Eraser leading corner,
Highlighter chisel edge — with native fallbacks `crosshair`/`crosshair`/`text`, then returns
to hover cursors when the tool exits.
```

Directly after the `### Unified panel and controller` paragraph (before `### Reflow anchors, rendering and coordinate space`), insert:

```markdown
### Annotation tool cursors

`src/features/reader/lib/annotation-tool-cursors.ts` is the sole resolver for the four
32×32 two-tone inline-SVG cursors (light fill, `#141416` outline, small lime accent from
`DEFAULT_ACCENT_COLOR`) and their action-point hotspots and native fallbacks: Pen (crosshair
center `(6, 26)`, fallback `crosshair`), Eraser (leading corner `(6, 26)`, fallback
`crosshair`), Highlight (compact chisel edge `(6, 26)`, fallback `text`), and PDF Text
(top-left anchor `(5, 5)`, fallback `copy`). The resolver also owns reflow/PDF/comic tool
mappings and final CSS values; no surface builds cursor strings locally. Inline SVG data
URLs use safe encoding with no raw `#`, so the same value works in the main document,
section iframes, and shadow roots.

Reflow writes the icon cursor on the parent-document surface while Pen, Eraser, or
Highlighter is active, including newly loaded/replaced sections and loading/error resets,
and restores hover cursors on tool exit; existing auto-hide still writes `none` then restores
the active icon. PDF Pen/Eraser/Text set the annotation-layer inline cursor (replacing the old
Eraser `not-allowed`) and clear it for `none`/Highlight; Highlight is scoped to
`.pdf-page-container[data-annotation-cursor="highlight"]` and inherits through `.textLayer`
while text selection remains native, with the link layer absent while tools are active.
Text mode keeps existing note markers and Cancel/Save `pointer`, the editor panel `default`,
and its textarea `text`. Newly mounted or virtualized PDF pages receive the active mode's
cursor immediately and restore after exit. Comic Pen/Eraser cursors are owned by comic
drawing sessions only: paged iframe `documentElement`/`body` and continuous-scroll loaded
page/image elements receive the icon, never the `.strip` scroller, blank tail, unloaded
placeholders, or failed-page retry controls (whose shadow `.page button` keeps `pointer`).
A per-session write-once snapshot map preserves original inline cursor values/priorities
across Pen↔Eraser switches and restores them on eviction, reload, tool exit, session detach,
and teardown. Chrome, panels, popovers, scrollbars, and space outside the page keep normal
cursors. Custom 32×32 cursors do not follow Windows pointer size, color, or high-contrast
pointer schemes; the native keyword fallback remains usable. No precise-crosshair preference
is added.
```

In the `### Comic page ink (paged and continuous scroll)` section, after the sentence ending `the separate PDF annotation layer is unchanged.` add:

```markdown
While comic Pen or Eraser is active, the same drawing session also applies the shared icon
cursor only to loaded paged page roots and scroll page/image elements, with native fallback
and exact restoration on switches, eviction/reload, session detach, and teardown; the `.strip`
scroller, blank tail, unloaded placeholders, and failed-page retry controls keep normal
cursors.
```

Immediately after the PDF ink paragraph (the paragraph beginning `PDF ink uses canonical unrotated page coordinates`, before `### Browser mode and sync`), add a new paragraph:

```markdown
While PDF Pen/Eraser/Text/Highlight is active, the page content shows the corresponding
shared icon cursor: Pen/Eraser/Text on the annotation layer and Highlight via the
page-container attribute and scoped CSS inheritance. Reader chrome, panels, popovers, note
markers, and editor controls keep their own normal cursors; PDF Text note markers and
Cancel/Save use `pointer`, the editor panel `default`, and the textarea `text`.
```

In the PDF rendering numbered list, delete item 10:

```markdown
10. **Canvas Theme Filters**: Dark mode (`.pdf-theme-dark` with CSS invert and hue rotation) and Sepia mode (`.pdf-theme-sepia` with warm tint) apply seamless eye-comfort filters to fixed-layout PDF canvases without re-rasterizing vector layers.
```

Renumber the remaining items so `**Logical Page Labels**` becomes item 10 and `**Rich Metadata**` becomes item 11.

- [ ] **Step 2: Update `docs/annotations.md`**

Insert after the `### Creating a Highlight (PDF)` block (before `### Freehand ink (PDF)`):

```markdown
### Annotation tool cursors

Active annotation tools show a shared 32×32 two-tone icon cursor only over actionable
content: Pen has a crosshair centered at the working tip `(6, 26)`, Eraser a sharp leading
corner `(6, 26)`, Highlight a compact chisel edge `(6, 26)` kept above the text line, and
PDF Text a top-left anchor `(5, 5)`. Each cursor ends with its native fallback (`crosshair`,
`crosshair`, `text`, `copy`). Reflowable books/RSS use the parent input surface and keep
existing hover cursors, auto-hide, and restoration; PDF Pen/Eraser/Text use the annotation
layer inline cursor, PDF Highlight uses a page-container attribute and scoped CSS
inheritance through `.textLayer` (the link layer is absent during tools), and comic
Pen/Eraser cursors apply only to paged page roots and loaded continuous-scroll page/image
elements. Chrome, panels, popovers, scrollbars, outside-page space, comic `.strip`/blank
tail/unloaded placeholders/retry controls keep normal cursors. PDF Text note markers and
Cancel/Save use `pointer`, the editor panel `default`, and the textarea `text`. Restoration
covers tool switches, tool exit, newly loaded/replaced reflow sections and PDF pages, comic
eviction/reload, session detach, and teardown without changing persisted annotations or input
routing. Custom 32×32 cursors do not follow Windows pointer size, color, or high-contrast
pointer schemes; the native fallback remains usable. There is no precise-crosshair setting.
```

- [ ] **Step 3: Update the shared module map in `docs/modules.md`**

In the Reader paragraph, replace:

```markdown
`reader/lib/annotation-panel.ts`, `reader/lib/annotation-normalize.ts`,
```

with:

```markdown
`reader/lib/annotation-panel.ts`, `reader/lib/annotation-tool-cursors.ts` (shared 32×32 inline-SVG cursor definitions, action-point hotspots, native fallbacks, and reflow/PDF/comic tool mappings), `reader/lib/annotation-normalize.ts`,
```

- [ ] **Step 4: Update the E2E checklist in `docs/testing-e2e.md`**

Replace item 3 (`**Tool switching:**`) with:

```markdown
3. **Tool switching:** cycle Pen -> Eraser -> Highlighter -> ordinary selection (and back)
   repeatedly without restart; confirm the reflow surface immediately switches among the
   shared Pen crosshair, Eraser leading-corner, and Highlighter chisel icon cursor values,
   each ending with its native fallback, and returns to pointer/text/default hover cursors
   when no tool is active. Drawing and selection paths must not interfere, and iframe text
   selection remains usable after leaving Pen (both standalone and after opening/closing
   `Annotation settings`).
```

Replace item 6 (`**Cursor hover and auto-hide:**`) with:

```markdown
6. **Cursor hover and auto-hide:** hover links, highlights, text, and blank space and
   confirm inactive pointer/text/default cursors and active shared icon cursors. Verify
   the 32×32 icon hotspots align with action points and that PDF Highlight stays usable over
   the page text/link layer, PDF Text note markers/Cancel/Save show `pointer`, the editor
   panel `default`, and the textarea `text`, and comic paged/scroll page/image targets carry
   the icon while `.strip`, blank tail, unloaded placeholders, and retry controls keep
   normal cursors. Verify the current limitation: `ReaderSettings` has no cursor-autohide
   field, so auto-hide is off by default; when testing the API/attribute path
   (`setReflowCursorAutoHide` or the view's `autohide-cursor` attribute), confirm the cursor
   hides as `none` after 1000 ms of inactivity and returns as the active icon on
   hover/input/tool/flow changes.
```

Add a new subsection immediately before `### Browser and Android WebView touch/stylus regression`:

```markdown
### Annotation tool cursor manual checklist (Windows/WebView2)

> **Status: NOT EXECUTED.** Record commit SHA, app version/build type, Windows/WebView2
> version, display scaling, reader themes, fixture files, tester/date, and pass/fail
> evidence after running this checklist on the release desktop build. Do not mark a row
> passed without observing it.

Run on the desktop app (Windows/WebView2) across reflowable EPUB/MOBI/AZW/AZW3/FB2 and RSS
articles, PDFs, and CBZ/CBR comics in both Paged and Scroll modes, on light, sepia, and dark
reader themes, over light and dark PDF page images, at 100%, 150%, and 200% display scaling.

1. **Icon appearance and hotspots:** confirm Pen/Eraser/Highlight/PDF Text show their shared
   32×32 two-tone icon cursors at the action hotspot; drawing/click coordinates agree with
   the Pen crosshair center, Eraser leading corner, Highlight chisel edge, and PDF Text
   top-left anchor respectively. Confirm each icon is legible on light, sepia, and dark
   backgrounds and at all three display scalings.
2. **Highlight selection usability:** with PDF Highlight active, drag-select long English,
   CJK, and RTL text lines; confirm selection still commits highlights and the compact
   highlighter glyph above the line causes minimal occlusion of upcoming text.
3. **Switches, exit, and new pages:** switch every tool pair (including PDF
   Highlight↔Text) and exit to no tool; confirm cursors update immediately and pre-existing
   cursors restore. While a tool is active, load a new reflow section, mount virtualized PDF
   pages, and load/evict/reload comic pages; confirm each new target gets the active cursor
   and restored targets do not retain a stale icon.
4. **Content-only scope:** confirm reader chrome, toolbar/annotation panels, popovers,
   scrollbars, and space outside the page keep normal cursors. In continuous-scroll comics,
   confirm the `.strip` scroller, blank tail, unloaded page placeholders, and failed-page
   retry controls keep normal cursors, with retry showing a normal `pointer`; in PDFs,
   confirm Text note markers/Cancel/Save show `pointer`, editor panel `default`, and
   textarea `text`.
5. **Reflow auto-hide:** on the API/attribute path, confirm the cursor hides to `none` after
   1000 ms of inactivity and restores the active icon on hover/input/tool/flow changes.
6. **Fallback and accessibility:** simulate/block a data-URL image cursor and confirm each
   tool falls back to its native keyword (`crosshair`/`crosshair`/`text`/`copy`). With
   Windows large-pointer and high-contrast pointer settings, confirm the custom icons remain
   fixed at 32×32 and legible, the native fallback remains usable, and the documented
   limitation holds. Confirm there is no precise-crosshair preference in the UI.
```

- [ ] **Step 5: Add user-guide cursor sections**

In `docs/user/highlights-and-notes.md`, immediately before `## Mark up a PDF`, insert:

```markdown
## What cursor shows the active tool?

While Pen, Eraser, or Highlight is active, the pointer over book, article, PDF, or loaded
comic content shows that tool's icon cursor. Panels, toolbar controls, scrollbars, and space
outside the page keep normal cursors. PDF Text shows its note cursor over page content,
while existing note markers and Cancel/Save show the normal pointer, the note editor panel
shows the default arrow, and the text field shows the text cursor. Comic Pen/Eraser show
the icon only over loaded comic pages; blank space, unloaded pages, and failed-page retry
buttons keep normal cursors. Exiting the tool restores your previous cursor.

Each icon has a native fallback if the image cursor cannot be drawn. Custom 32×32 cursors
do not follow Windows pointer size, color, or high-contrast pointer schemes, so they remain
fixed at 32×32; the native fallback remains usable. This change adds no precise-crosshair
setting.
```

In `docs/user/annotate-pdfs.md`, immediately before `## How do I highlight text in a PDF?`, insert:

```markdown
## What cursor shows the active PDF tool?

With Pen, Eraser, or Text active, the pointer over the page shows that tool's icon cursor;
Highlight shows its icon over the page's selectable text area. The old Eraser blocked cursor
is replaced by the shared Eraser icon. Existing text-note markers and Cancel/Save show the
normal pointer, the note editor panel shows the default arrow, and its text field shows the
text cursor. Reader chrome, panels, popovers, buttons, and space outside the page keep their
normal cursors.

Each icon includes a native fallback if the image cursor cannot be drawn. Custom 32×32
cursors do not follow Windows pointer size, color, or high-contrast pointer schemes, so they
remain fixed at 32×32; the native fallback remains usable. There is no precise-crosshair
preference.
```

- [ ] **Step 6: Add the unreleased changelog entry**

In `CHANGELOG.md`, under `## [Unreleased]` -> `### Changed`, add before the `**Annotation panel controls**` bullet:

```markdown
- **Annotation tool cursors** — Active Pen/Eraser/Highlight/PDF Text tools now show shared 32×32 two-tone inline-SVG cursors with action-point hotspots and native keyword fallbacks on reflowable book/RSS content, PDF pages, and loaded comic pages. Chrome, panels, popovers, scrollbars, outside-page space, comic blank tail/unloaded placeholders/retry controls, and PDF Text note controls keep normal cursors (note markers and Cancel/Save `pointer`, editor `default`, textarea `text`); cursors restore across switches, exit, new pages, eviction/reload, and teardown, and PDF Eraser no longer shows `not-allowed`. Custom 32×32 cursors do not follow Windows pointer size, color, or high-contrast pointer schemes while native fallbacks remain usable; no precise-crosshair preference, persisted/settings/sync/backup format, or CSP change.
```

- [ ] **Step 7: Verify docs contain required coverage and no stale claim**

Run:

```bash
rg -n "precise-crosshair|high-contrast pointer|Canvas Theme Filters|not-allowed|annotation-tool-cursors" docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md CHANGELOG.md
```

Expected: the new cursor resolver/limitation/no-precise-setting text appears in the updated docs, and `Canvas Theme Filters` appears nowhere. `not-allowed` may appear only in historical/change wording explicitly saying it was replaced, not as current behavior.

- [ ] **Step 8: Commit**

```bash
git add docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md CHANGELOG.md
git commit -s -m "docs(reader): document annotation tool cursors" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: one documentation/changelog commit, with no source changes.

---

## Task 7: Integration gates and manual verification record

**Files:**
- No expected source changes; update only the manual checklist status/evidence in `docs/testing-e2e.md` if the desktop run is actually executed.

- [ ] **Step 1: Run focused cursor and surface regression tests**

Run:

```bash
pnpm test tests/annotation-tool-cursors.test.ts tests/reflow-input-bridge.test.ts tests/reflow-input-surface.test.ts tests/reflow-input-engine.test.tsx tests/pdf-ink-layer.test.tsx tests/pdf-page-cursor.test.tsx tests/pdf-text-selection.test.ts tests/comic-ink-flow.test.tsx tests/comic-ink-coordinates.test.ts tests/foliate-ink-engine-modules.test.ts
```

Expected: all listed test files PASS.

- [ ] **Step 2: Run the repository quality gates on the final implementation commit**

Run `pnpm build` once first only if `dist/` is absent (so the `e2e` feature compiles for clippy). Then run the AGENTS.md gate sequence in this order from the repository root, without overlapping gate scripts:

```bash
(cd src-tauri && cargo fmt --check)
(cd src-tauri && cargo clippy --all-features --all-targets -- -D warnings)
(cd src-tauri && cargo test --workspace --lib --tests)
pnpm install --frozen-lockfile
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
```

Expected: format check has no diff, clippy has zero warnings, all Rust tests pass, `pnpm install --frozen-lockfile` succeeds, `pnpm typecheck` exits 0, `pnpm check:design` reports no new violation, `pnpm test` passes the full suite, and `pnpm build` succeeds within the startup bundle budget and runs the PDF.js import guard. No Rust code, lockfile dependency, or `foliate-js-runtime` patch changes are part of this plan; these runs confirm the workspace gates remain clean.

- [ ] **Step 3: Execute the manual Windows/WebView2 cursor checklist**

Run the checklist added in `docs/testing-e2e.md` under `### Annotation tool cursor manual checklist (Windows/WebView2)` on the real desktop build. Record the host/app/fixture details and pass/fail evidence, or leave the checklist marked `NOT EXECUTED` and report the missing manual verification explicitly if the environment has no runnable desktop app. Do not claim manual success without observed evidence.

- [ ] **Step 4: Commit any verification-record update**

If the manual checklist status/evidence was updated:

```bash
git add docs/testing-e2e.md
git commit -s -m "docs(testing): record annotation tool cursor verification" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: a docs-only commit, or no commit if the checklist remains `NOT EXECUTED`.

---

## Self-Review

- Resolver is the sole source of the four cursor URLs, hotspots, fallbacks, and mappings; tests cover XML validity, namespace, explicit dimensions, viewBox, safe encoding, accent token equality, exact hotspots, fallbacks, and every mapping.
- Reflow uses the resolver everywhere tool cursor strings are produced; inactive hover cursors, auto-hide `none`, loading/error reappearance, section replacement, and exit restoration are covered.
- PDF Pen/Erase/Text set the layer inline cursor and clear it for `none`/Highlight; Text note markers/Cancel/Save are `pointer`, editor panel `default`, textarea `text`; Highlight is page-container-scoped with link layer defensive-only; newly mounted pages receive active mode state and restore.
- Comic surfaces require `cursorElements` in the engine and fallback renderer; paged and scroll cursor targets exclude `.strip`/placeholders/retry; the per-session cursor map is separate from `suppressStyle` and handles Pen↔Eraser, eviction, synchronous unload sync, reload, teardown, and non-comic isolation; retry button gets shadow `pointer`.
- Docs cover behavior, restoration, content scope, PDF Text controls, fallbacks, Windows accessibility limitation, absence of precise-crosshair preference, shared module map, E2E checklist, user guides, changelog, and stale Canvas Theme Filters removal.
- No persisted data, settings, sync protocol, backup format, CSP, Rust, or `foliate-js` runtime changes are included. All commits are atomic and include only the files for their concern.

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-24-annotation-tool-cursors.md`.

Two execution options:

1. **Subagent-Driven (recommended):** dispatch a fresh subagent per task, review each task between steps, and use the implementation workflow with review checkpoints.
2. **Inline Execution:** execute tasks in this session using the executing-plans workflow, with checkpoints for review.

Do not start implementation until the user explicitly selects an option or asks to apply.

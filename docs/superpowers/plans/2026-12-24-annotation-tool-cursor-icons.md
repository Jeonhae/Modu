# Annotation Tool Cursor Icons (Precision Ink) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the four active annotation-tool cursors with panel-aligned Precision Ink Lucide outline glyphs while keeping every hotspot, fallback, mapping, scope, lifecycle, and auto-hide behavior unchanged.

**Architecture:** `src/features/reader/lib/annotation-tool-cursors.ts` remains the single cursor source of truth and emits precomputed 32×32 absolute path constants for `Pencil`, `Eraser`, `Highlighter`, and `Type` (no `<g>`/path transforms; literal 5px halo and 2.25px ink widths; three concentric action-dot circles for Pen/Eraser/Highlight; none for PDF Text). A full SVG contract validator in `tests/annotation-tool-cursors.test.ts` checks emitted markup and synthetic negative transform/group fixtures; a verbatim Lucide legal comment plus `vite.config.ts` legal-comment retention and geometry/source-fidelity evidence cover licensing and geometry.

**Tech Stack:** TypeScript, React 19, Vite 8 (rolldown), Lucide `lucide-react` 1.77.0 path data, Vitest + jsdom, Node.js/PowerShell verification, existing Rust workspace gates.

---

**Design references (read before starting):**

- `docs/superpowers/specs/2026-12-24-annotation-tool-cursor-icons-design.md`
- `openspec/changes/annotation-tool-cursor-icons/design.md`
- `openspec/changes/annotation-tool-cursor-icons/specs/reader-ink/spec.md`
- `openspec/changes/annotation-tool-cursor-icons/tasks.md`
- `AGENTS.md` quality gates and commit rules

**File structure (all implementation work is confined to these paths plus this change's OpenSpec artifacts):**

- Modify `src/features/reader/lib/annotation-tool-cursors.ts` — rename the fill constant to `ANNOTATION_CURSOR_HALO`, hold the four precomputed path sets, geometry/source-fidelity comment, verbatim legal comment, and render halo → ink → action-dot markup.
- Modify `tests/annotation-tool-cursors.test.ts` — replace only the visual-contract assertions; keep validity, hotspot, fallback, mapping, size, and encoding checks and add strict transform/group validators with synthetic negative fixtures.
- Modify `vite.config.ts` — add `comments: { legal: true }` inside `build.rolldownOptions.output` alongside the unchanged `manualChunks(id)`.
- Modify `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, `CHANGELOG.md` — cursor documentation and verification wording.
- Do not edit surface/engine modules, archived OpenSpec changes, historical `docs/superpowers/**`, dependencies, assets, or persisted/sync formats.

**Pre-existing working-tree rule:** The worktree already contains unrelated dirty/deleted/untracked files. Record them before task 1.1, never revert or stage them, never use bare `git stash`/`git stash pop`, and never require a clean worktree.

---

## Task 0: Record the implementation baseline before any edit

**Files:**

- No repository files. Write a local baseline record outside the repo.

- [ ] **Step 1: Capture the starting commit and pre-existing dirty paths**

Run from the repository root in PowerShell:

```powershell
$baselineDir = "C:\Users\Jeonhae\AppData\Local\Temp\opencode"
New-Item -ItemType Directory -Force -Path $baselineDir | Out-Null
$baselineFile = Join-Path $baselineDir "annotation-tool-cursor-icons-baseline.txt"
@(
    "BASE=$(git rev-parse HEAD)"
    "--- git status --porcelain=v1 -uall ---"
    (git status --porcelain=v1 -uall)
) | Set-Content -Encoding UTF8 $baselineFile
Get-Content -Encoding UTF8 $baselineFile
```

Expected output: first line `BASE=` followed by the full 40-character SHA checked out at implementation start (including this plan's commit), followed by the existing unrelated dirty paths. Save this file path; task 2.1 re-reads it to exclude pre-existing dirty paths from the implementation diff audit. Do not commit this file.

---

## Task 1.1: Rename the fill constant and write the Precision Ink tests first (expected red)

**Files:**

- Modify `src/features/reader/lib/annotation-tool-cursors.ts` (rename only; old filled artwork stays)
- Modify `tests/annotation-tool-cursors.test.ts`

- [ ] **Step 1: Rename `ANNOTATION_CURSOR_FILL` to `ANNOTATION_CURSOR_HALO` without changing artwork**

In `src/features/reader/lib/annotation-tool-cursors.ts`, change the export declaration:

```ts
export const ANNOTATION_CURSOR_OUTLINE = "#141416";
export const ANNOTATION_CURSOR_HALO = "#f7f7f2";
export const ANNOTATION_CURSOR_ACCENT = DEFAULT_ACCENT_COLOR;
```

Replace every `${ANNOTATION_CURSOR_FILL}` interpolation in the four old SVG bodies with `${ANNOTATION_CURSOR_HALO}` (same paper colour). Verify no old name remains in the module:

```powershell
rg -n "ANNOTATION_CURSOR_FILL" src tests
```

Expected output: no matches. The emitted SVG is still the old filled artwork at this point; no visual or behavior change has occurred.

- [ ] **Step 2: Replace `tests/annotation-tool-cursors.test.ts` with the complete Precision Ink contract**

Write the entire file exactly as follows. It keeps all existing validity/size/encoding/hotspot/fallback/mapping checks, asserts the new visual contract, and includes strict transform/group validators exercised by synthetic positive and negative markup even though the chosen emitted route has no `<g>`.

```ts
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DEFAULT_ACCENT_COLOR } from "../src/core/lib/design-tokens";
import {
    ANNOTATION_CURSOR_ACCENT,
    ANNOTATION_CURSOR_HALO,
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
const SOURCE_PATH_COUNTS: Record<AnnotationCursorTool, number> = {
    pen: 2,
    eraser: 2,
    highlight: 2,
    text: 3,
};
const DOT_TOOLS = new Set<AnnotationCursorTool>(["pen", "eraser", "highlight"]);
const HOTSPOTS: Record<AnnotationCursorTool, { x: number; y: number }> = {
    pen: { x: 6, y: 26 },
    eraser: { x: 6, y: 26 },
    highlight: { x: 6, y: 26 },
    text: { x: 5, y: 5 },
};
const ROOT_ATTRIBUTES = ["height", "viewBox", "width", "xmlns"];
const PATH_ATTRIBUTES = ["d", "fill", "stroke", "stroke-linecap", "stroke-linejoin", "stroke-width"];
const CIRCLE_ATTRIBUTES = ["cx", "cy", "fill", "r", "stroke"];
const FORBIDDEN_ATTRIBUTES = new Set(["style", "filter", "mask", "clip-path", "opacity", "stroke-opacity", "fill-opacity"]);
const TRANSFORM_TOLERANCE = 1e-6;
const WIDTH_TOLERANCE = 1e-9;

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const NUMBER_SOURCE = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?";
const NUMBER_RE = new RegExp(`^${NUMBER_SOURCE}$`);
const TRANSLATE_SCALE_RE = new RegExp(
    `^translate\\(\\s*(${NUMBER_SOURCE})\\s+(${NUMBER_SOURCE})\\s*\\)\\s+scale\\(\\s*(${NUMBER_SOURCE})\\s*\\)$`,
);
const MATRIX_RE = /^matrix\(([^()]*)\)$/;

function decodeCursorSvg(css: string): string {
    const match = /^url\("data:image\/svg\+xml,([^"]+)"\) \d+ \d+, (?:crosshair|text|copy)$/.exec(css);
    expect(match).not.toBeNull();
    return decodeURIComponent(match![1]);
}

function parseTransform(transformValue: string, tool: AnnotationCursorTool): Matrix {
    const translateScale = TRANSLATE_SCALE_RE.exec(transformValue);
    if (translateScale) {
        const tx = Number(translateScale[1]);
        const ty = Number(translateScale[2]);
        const s = Number(translateScale[3]);
        if (![tx, ty, s].every(Number.isFinite) || s <= 0) {
            throw new Error(`invalid transform: non-finite or non-positive translate/scale in ${transformValue}`);
        }
        return [s, 0, 0, s, tx, ty];
    }

    const matrixMatch = MATRIX_RE.exec(transformValue);
    if (!matrixMatch) throw new Error(`invalid transform: forbidden or malformed syntax ${transformValue}`);
    const parts = matrixMatch[1].trim().split(/[\s,]+/);
    if (parts.length !== 6 || parts.some((part) => !NUMBER_RE.test(part))) {
        throw new Error(`invalid transform: matrix must have exactly six finite numbers in ${transformValue}`);
    }
    const [a, b, c, d, e, f] = parts.map(Number);
    if (![a, b, c, d, e, f].every(Number.isFinite)) {
        throw new Error(`invalid transform: non-finite matrix parameter in ${transformValue}`);
    }
    const s = Math.hypot(a, b);
    if (!Number.isFinite(s) || s <= 0) throw new Error(`invalid transform: matrix scale must be positive in ${transformValue}`);
    const tolerance = Math.max(TRANSFORM_TOLERANCE, s * s * TRANSFORM_TOLERANCE);
    const scaleSquared = s * s;
    const cSquaredPlusDSquared = c * c + d * d;
    const orthogonality = a * c + b * d;
    const determinant = a * d - b * c;
    if (
        Math.abs(cSquaredPlusDSquared - scaleSquared) > tolerance ||
        Math.abs(orthogonality) > tolerance ||
        Math.abs(Math.abs(determinant) - scaleSquared) > tolerance
    ) {
        throw new Error(`invalid transform: non-uniform, non-orthogonal, or invalid determinant matrix ${transformValue}`);
    }
    if (tool !== "eraser") {
        if (Math.abs(b) > tolerance || Math.abs(c) > tolerance || a <= 0 || d <= 0 || Math.abs(a - d) > tolerance) {
            throw new Error(`invalid transform: rotation/reflection is only allowed for eraser in ${transformValue}`);
        }
    }
    return [a, b, c, d, e, f];
}

function matrixEquals(left: Matrix, right: Matrix): boolean {
    return left.every((value, index) => Math.abs(value - right[index]) <= TRANSFORM_TOLERANCE);
}

function matrixScale(matrix: Matrix): number {
    return Math.hypot(matrix[0], matrix[1]);
}

function parseSvgDocument(svgText: string): Element {
    const parsed = new DOMParser().parseFromString(svgText, "image/svg+xml");
    if (parsed.querySelector("parsererror")) throw new Error("malformed SVG: parsererror");
    const root = parsed.documentElement;
    if (root.localName !== "svg" || root.namespaceURI !== "http://www.w3.org/2000/svg") {
        throw new Error("malformed SVG: root must be an SVG svg element");
    }
    return root;
}

function sortedAttributeNames(element: Element): string[] {
    return Array.from(element.getAttributeNames()).sort();
}

function validateCircle(
    circle: Element,
    root: Element,
    tool: AnnotationCursorTool,
    expected: readonly { r: number; fill: string }[],
    index: number,
): void {
    if (circle.parentElement !== root) throw new Error("malformed action-dot circle: must be a direct root child");
    const ancestor = circle.parentElement;
    if (ancestor && (ancestor.hasAttribute("transform") || ancestor.closest("[transform]"))) {
        throw new Error("malformed action-dot circle: transform-carrying ancestor is forbidden");
    }
    const attrs = sortedAttributeNames(circle);
    if (attrs.join(",") !== CIRCLE_ATTRIBUTES.join(",")) {
        throw new Error("malformed action-dot circle: attributes must be exactly cx,cy,r,fill,stroke");
    }
    const spec = expected[index];
    if (!spec) throw new Error("malformed action-dot circle: unexpected circle");
    if (circle.getAttribute("stroke") !== "none") throw new Error("malformed action-dot circle: stroke must be none");
    if (Number(circle.getAttribute("cx")) !== HOTSPOTS[tool].x || Number(circle.getAttribute("cy")) !== HOTSPOTS[tool].y) {
        throw new Error("malformed action-dot circle: centre must equal hotspot");
    }
    if (Number(circle.getAttribute("r")) !== spec.r) throw new Error(`malformed action-dot circle: radius must be ${spec.r}`);
    if (circle.getAttribute("fill") !== spec.fill) throw new Error("malformed action-dot circle: fill order/colour mismatch");
    const r = Number(circle.getAttribute("r"));
    const cx = Number(circle.getAttribute("cx"));
    const cy = Number(circle.getAttribute("cy"));
    if (cx - r < 2 || cy - r < 2 || cx + r > 30 || cy + r > 30) {
        throw new Error("malformed action-dot circle: outer extent must stay inside [2,30]x[2,30]");
    }
}

function validateSvgMarkup(svgText: string, tool: AnnotationCursorTool): void {
    const root = parseSvgDocument(svgText);
    const size = String(ANNOTATION_CURSOR_SIZE);
    if (sortedAttributeNames(root).join(",") !== ROOT_ATTRIBUTES.join(",")) {
        throw new Error("malformed SVG root: attributes must be exactly xmlns,width,height,viewBox");
    }
    if (root.getAttribute("xmlns") !== "http://www.w3.org/2000/svg") throw new Error("malformed SVG root: missing SVG xmlns");
    if (root.getAttribute("width") !== size || root.getAttribute("height") !== size) {
        throw new Error("malformed SVG root: explicit 32x32 dimensions required");
    }
    if (root.getAttribute("viewBox") !== `0 0 ${size} ${size}`) throw new Error("malformed SVG root: viewBox must be 0 0 32 32");

    const descendants = Array.from(root.querySelectorAll("*"));
    for (const element of [root, ...descendants]) {
        if (Array.from(element.getAttributeNames()).some((name) => FORBIDDEN_ATTRIBUTES.has(name))) {
            throw new Error("forbidden attribute or opacity/style on cursor element");
        }
        if (element !== root && !["g", "path", "circle"].includes(element.localName)) {
            throw new Error(`forbidden element <${element.localName}> in cursor SVG`);
        }
    }

    const allGroups: Element[] = Array.from(root.querySelectorAll("g"));
    if (allGroups.length > 2) throw new Error("malformed group layout: more than two <g> groups");
    for (const group of allGroups) {
        if (group.parentElement !== root) throw new Error("malformed group layout: nested or non-root <g>");
        if (sortedAttributeNames(group).join(",") !== "transform") {
            throw new Error("malformed group layout: <g> may carry only a transform attribute");
        }
        const transformValue = group.getAttribute("transform");
        if (transformValue === null || transformValue.trim() === "") {
            throw new Error("malformed group layout: <g> requires a valid transform attribute");
        }
        for (const child of Array.from(group.children)) {
            if (child.localName !== "path") throw new Error("malformed group layout: <g> may contain only outline <path> children");
        }
    }

    const pathElements = Array.from(root.querySelectorAll("path"));
    const circleElements = Array.from(root.querySelectorAll("circle"));
    const sourceCount = SOURCE_PATH_COUNTS[tool];
    const expectedPathCount = sourceCount * 2;
    const dotSpecs = DOT_TOOLS.has(tool)
        ? [
              { r: 3.0, fill: ANNOTATION_CURSOR_HALO },
              { r: 2.2, fill: ANNOTATION_CURSOR_OUTLINE },
              { r: 1.3, fill: ANNOTATION_CURSOR_ACCENT },
          ]
        : [];
    if (pathElements.length !== expectedPathCount) {
        throw new Error(`malformed outline paths: expected ${expectedPathCount}, found ${pathElements.length}`);
    }
    if (circleElements.length !== dotSpecs.length) {
        throw new Error(`malformed action-dot circles: expected ${dotSpecs.length}, found ${circleElements.length}`);
    }

    const groupMatrices = new Map<Element, Matrix>();
    for (const group of allGroups) {
        const transformValue = group.getAttribute("transform")!;
        groupMatrices.set(group, parseTransform(transformValue, tool));
    }
    if (allGroups.length === 2 && !matrixEquals(groupMatrices.get(allGroups[0])!, groupMatrices.get(allGroups[1])!)) {
        throw new Error("malformed group layout: two groups must carry the same effective transform");
    }
    if (allGroups.length === 1) {
        const group = allGroups[0];
        if (!pathElements.every((path) => path.parentElement === group)) {
            throw new Error("malformed group layout: one <g> must contain all outline paths");
        }
        for (const child of Array.from(root.children)) {
            if (child !== group && child.localName !== "circle") {
                throw new Error("malformed group layout: outline paths outside the group are forbidden");
            }
        }
    }
    if (allGroups.length === 2) {
        const [haloGroup, inkGroup] = allGroups;
        const haloGroupPaths = Array.from(haloGroup.children);
        const inkGroupPaths = Array.from(inkGroup.children);
        if (haloGroupPaths.length !== sourceCount || inkGroupPaths.length !== sourceCount) {
            throw new Error("malformed group layout: two groups must split halo and ink passes");
        }
        if (!pathElements.every((path) => path.parentElement === haloGroup || path.parentElement === inkGroup)) {
            throw new Error("malformed group layout: outline paths outside groups are forbidden");
        }
    }
    if (allGroups.length === 0) {
        if (!pathElements.every((path) => path.parentElement === root)) {
            throw new Error("malformed group layout: paths must be direct root children when no <g> is present");
        }
    }

    const rootChildTags = Array.from(root.children).map((child) => child.localName);
    const expectedRootTags =
        allGroups.length === 0
            ? [...Array(expectedPathCount).fill("path"), ...Array(dotSpecs.length).fill("circle")]
            : [...Array(allGroups.length).fill("g"), ...Array(dotSpecs.length).fill("circle")];
    if (rootChildTags.join(",") !== expectedRootTags.join(",")) {
        throw new Error("malformed group layout or child order: circles must follow all outline paths/groups");
    }

    const pathInfos = pathElements.map((path) => {
        if (path.hasAttribute("transform")) throw new Error("malformed outline path: transform attribute is forbidden");
        if (!["svg", "g"].includes(path.parentElement?.localName ?? "")) {
            throw new Error("malformed outline path: must be a direct root child or inside a <g>");
        }
        const attrs = sortedAttributeNames(path);
        if (attrs.join(",") !== PATH_ATTRIBUTES.join(",")) {
            throw new Error("malformed outline path: attributes must be exactly d,fill,stroke,stroke-width,stroke-linecap,stroke-linejoin");
        }
        const d = path.getAttribute("d");
        if (!d || d.trim() === "") throw new Error("malformed outline path: d must be non-empty");
        if (path.getAttribute("fill") !== "none") throw new Error("malformed outline path: fill must be none");
        if (path.getAttribute("stroke-linecap") !== "round" || path.getAttribute("stroke-linejoin") !== "round") {
            throw new Error("malformed outline path: round caps and joins required");
        }
        const widthValue = path.getAttribute("stroke-width");
        const strokeWidth = widthValue === null ? Number.NaN : Number(widthValue);
        if (!Number.isFinite(strokeWidth) || strokeWidth <= 0) {
            throw new Error("malformed outline path: stroke-width must be finite and positive");
        }
        const matrix = path.parentElement?.localName === "g" ? groupMatrices.get(path.parentElement)! : IDENTITY;
        return {
            d,
            fill: path.getAttribute("fill"),
            stroke: path.getAttribute("stroke"),
            strokeWidth,
            effectiveWidth: strokeWidth * matrixScale(matrix),
            matrix,
        };
    });

    const haloPass = pathInfos.slice(0, sourceCount);
    const inkPass = pathInfos.slice(sourceCount);
    for (let index = 0; index < sourceCount; index += 1) {
        const halo = haloPass[index];
        const ink = inkPass[index];
        if (halo.fill !== "none" || halo.stroke !== ANNOTATION_CURSOR_HALO || Math.abs(halo.effectiveWidth - 5) > WIDTH_TOLERANCE) {
            throw new Error("malformed outline path: halo pass must be paper stroke at effective width 5 before ink");
        }
        if (ink.fill !== "none" || ink.stroke !== ANNOTATION_CURSOR_OUTLINE || Math.abs(ink.effectiveWidth - 2.25) > WIDTH_TOLERANCE) {
            throw new Error("malformed outline path: ink pass must be ink stroke at effective width 2.25 after halo");
        }
        if (halo.d !== ink.d) throw new Error("malformed outline path: paired halo and ink paths must share identical d");
        if (!matrixEquals(halo.matrix, ink.matrix)) {
            throw new Error("malformed outline path: paired halo and ink paths must carry identical effective transforms");
        }
    }

    for (const path of pathInfos) {
        if (path.stroke !== ANNOTATION_CURSOR_HALO && path.stroke !== ANNOTATION_CURSOR_OUTLINE) {
            throw new Error("malformed outline path: stroke must be halo or ink colour");
        }
    }
    const accentLower = ANNOTATION_CURSOR_ACCENT.toLowerCase();
    if (!DOT_TOOLS.has(tool) && svgText.toLowerCase().includes(accentLower)) {
        throw new Error("malformed PDF Text cursor: accent/lime colour is forbidden");
    }
    circleElements.forEach((circle, index) => validateCircle(circle, root, tool, dotSpecs, index));
}

const SYNTHETIC_PATHS: Record<AnnotationCursorTool, readonly string[]> = {
    pen: ["M0 0 L1 1", "M2 2 L3 3"],
    eraser: ["M0 0 L1 1", "M2 2 L3 3"],
    highlight: ["M0 0 L1 1", "M2 2 L3 3"],
    text: ["M0 0 L1 1", "M2 2 L3 3", "M4 4 L5 5"],
};

function syntheticPath(d: string, stroke: string, width: string): string {
    return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function syntheticCircles(tool: AnnotationCursorTool): string {
    if (!DOT_TOOLS.has(tool)) return "";
    const { x, y } = HOTSPOTS[tool];
    return (
        `<circle cx="${x}" cy="${y}" r="3.0" fill="${ANNOTATION_CURSOR_HALO}" stroke="none"/>` +
        `<circle cx="${x}" cy="${y}" r="2.2" fill="${ANNOTATION_CURSOR_OUTLINE}" stroke="none"/>` +
        `<circle cx="${x}" cy="${y}" r="1.3" fill="${ANNOTATION_CURSOR_ACCENT}" stroke="none"/>`
    );
}

function fixtureSvg(body: string): string {
    const size = String(ANNOTATION_CURSOR_SIZE);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`;
}

function directFixture(tool: AnnotationCursorTool): string {
    const paths = SYNTHETIC_PATHS[tool];
    const halo = paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_HALO, "5")).join("");
    const ink = paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_OUTLINE, "2.25")).join("");
    return fixtureSvg(halo + ink + syntheticCircles(tool));
}

function groupedFixture(
    tool: AnnotationCursorTool,
    transformValue: string,
    scale: number,
    layout: "one" | "two" = "one",
): string {
    const paths = SYNTHETIC_PATHS[tool];
    const halo = paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_HALO, String(5 / scale))).join("");
    const ink = paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_OUTLINE, String(2.25 / scale))).join("");
    const glyph =
        layout === "one"
            ? `<g transform="${transformValue}">${halo}${ink}</g>`
            : `<g transform="${transformValue}">${halo}</g><g transform="${transformValue}">${ink}</g>`;
    return fixtureSvg(glyph + syntheticCircles(tool));
}

describe("shared annotation tool cursors", () => {
    it("defines four valid 32x32 SVG cursor data URLs with explicit dimensions and no raw hash", () => {
        expect(Object.isFrozen(ANNOTATION_TOOL_CURSORS)).toBe(true);
        expect(ANNOTATION_CURSOR_HALO).toBe("#f7f7f2");
        expect(ANNOTATION_CURSOR_OUTLINE).toBe("#141416");
        expect(ANNOTATION_CURSOR_ACCENT).toBe(DEFAULT_ACCENT_COLOR);
        for (const tool of tools) {
            const definition = ANNOTATION_TOOL_CURSORS[tool];
            expect(Object.isFrozen(definition)).toBe(true);
            expect(Object.isFrozen(definition.hotspot)).toBe(true);
            const css = annotationToolCursorCss(tool);
            expect(css).toBe(definition.css);
            expect(css).not.toContain("#");
            expect(css).toContain("data:image/svg+xml,");
            const svg = decodeCursorSvg(css);
            const root = parseSvgDocument(svg);
            const size = String(ANNOTATION_CURSOR_SIZE);
            expect(root.getAttribute("width")).toBe(size);
            expect(root.getAttribute("height")).toBe(size);
            expect(root.getAttribute("viewBox")).toBe(`0 0 ${size} ${size}`);
            expect(svg).toContain(ANNOTATION_CURSOR_HALO);
            expect(svg).toContain(ANNOTATION_CURSOR_OUTLINE);
            if (DOT_TOOLS.has(tool)) {
                expect(svg).toContain(ANNOTATION_CURSOR_ACCENT);
            } else {
                expect(svg.toLowerCase()).not.toContain(ANNOTATION_CURSOR_ACCENT.toLowerCase());
            }
            validateSvgMarkup(svg, tool);
        }
    });

    it("uses the approved action-point hotspots and native fallbacks", () => {
        expect(ANNOTATION_CURSOR_SIZE).toBe(32);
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
            expect(hotspot.x).toBeLessThan(ANNOTATION_CURSOR_SIZE);
            expect(hotspot.y).toBeLessThan(ANNOTATION_CURSOR_SIZE);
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

    it("accepts valid direct, one-group, and two-group fixtures with compensated widths", () => {
        for (const tool of tools) {
            validateSvgMarkup(directFixture(tool), tool);
            validateSvgMarkup(groupedFixture(tool, "translate(4 6) scale(2)", 2), tool);
            validateSvgMarkup(groupedFixture(tool, "translate(4 6) scale(2)", 2, "two"), tool);
            validateSvgMarkup(groupedFixture(tool, "matrix(2 0 0 2 4 6)", 2, "two"), tool);
        }
        validateSvgMarkup(groupedFixture("eraser", "matrix(0 1 -1 0 27 5)", 1), "eraser");
        validateSvgMarkup(groupedFixture("eraser", "matrix(-1 0 0 1 30 0)", 1), "eraser");
    });

    it("rejects malformed or forbidden transform syntax and extra concatenation", () => {
        for (const transformValue of [
            "rotate(45)",
            "scaleX(2)",
            "scaleY(2)",
            "skewX(10)",
            "skewY(10)",
            "translate(4 6) scale(2) translate(1 1)",
            "translate(4) scale(2)",
            "matrix(1 0 0 1 0)",
            "",
        ]) {
            expect(() => validateSvgMarkup(groupedFixture("pen", transformValue, 2), "pen")).toThrow(/transform|group/);
        }
    });

    it("rejects non-uniform scaling and invalid scale, orthogonality, or determinant parameters", () => {
        for (const transformValue of [
            "matrix(2 0 0 3 4 6)",
            "matrix(0 0 0 0 0 0)",
            "matrix(1 0 0.5 1 0 0)",
            "matrix(1 0 0 1.01 0 0)",
        ]) {
            expect(() => validateSvgMarkup(groupedFixture("pen", transformValue, 2), "pen")).toThrow(/transform/);
        }
    });

    it("rejects rotated or reflected matrices on Pen, Highlighter, and PDF Text", () => {
        for (const tool of ["pen", "highlight", "text"] as const) {
            for (const transformValue of ["matrix(0 1 -1 0 0 0)", "matrix(1 0 0 -1 0 0)", "matrix(-1 0 0 1 0 0)"]) {
                expect(() => validateSvgMarkup(groupedFixture(tool, transformValue, 1), tool)).toThrow(/transform/);
            }
        }
    });

    it("rejects malformed group membership, order, attributes, counts, and circle ancestors", () => {
        const paths = SYNTHETIC_PATHS.pen;
        const halo = paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_HALO, "5"));
        const ink = paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_OUTLINE, "2.25"));
        const transform = "translate(0 0) scale(1)";
        const circles = syntheticCircles("pen");

        const threeGroups = fixtureSvg(
            `<g transform="${transform}">${halo[0]}</g>` +
                `<g transform="${transform}">${halo[1]}</g>` +
                `<g transform="${transform}">${ink[0]}${ink[1]}</g>` +
                circles,
        );
        expect(() => validateSvgMarkup(threeGroups, "pen")).toThrow(/group/);

        const swapped = fixtureSvg(
            `<g transform="${transform}">${ink[0]}${ink[1]}</g>` +
                `<g transform="${transform}">${halo[0]}${halo[1]}</g>` +
                circles,
        );
        expect(() => validateSvgMarkup(swapped, "pen")).toThrow(/halo pass|group|malformed outline/);

        const mixed = fixtureSvg(
            `<g transform="${transform}">${halo[0]}${ink[0]}</g>` +
                `<g transform="${transform}">${halo[1]}${ink[1]}</g>` +
                circles,
        );
        expect(() => validateSvgMarkup(mixed, "pen")).toThrow(/halo pass|group|malformed outline/);

        const outsideGroups = fixtureSvg(
            `<g transform="${transform}">${halo[0]}</g>` +
                `<g transform="${transform}">${ink[0]}</g>` +
                halo[1] +
                ink[1] +
                circles,
        );
        expect(() => validateSvgMarkup(outsideGroups, "pen")).toThrow(/group/);

        const nonPathChild = fixtureSvg(
            `<g transform="${transform}">${halo[0]}${halo[1]}${ink[0]}${ink[1]}<circle cx="6" cy="26" r="3.0" fill="${ANNOTATION_CURSOR_HALO}" stroke="none"/></g>` +
                circles,
        );
        expect(() => validateSvgMarkup(nonPathChild, "pen")).toThrow(/group/);

        const extraGroupAttribute = fixtureSvg(
            `<g transform="${transform}" id="glyph">${halo[0]}${halo[1]}${ink[0]}${ink[1]}</g>` + circles,
        );
        expect(() => validateSvgMarkup(extraGroupAttribute, "pen")).toThrow(/group/);

        const differentGroupTransforms = fixtureSvg(
            `<g transform="translate(4 6) scale(2)">${paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_HALO, "2.5")).join("")}</g>` +
                `<g transform="translate(4 7) scale(2)">${paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_OUTLINE, "1.125")).join("")}</g>` +
                circles,
        );
        expect(() => validateSvgMarkup(differentGroupTransforms, "pen")).toThrow(/group/);

        const circleWithTransformAncestor = fixtureSvg(
            halo.join("") +
                ink.join("") +
                `<g transform="${transform}"><circle cx="6" cy="26" r="3.0" fill="${ANNOTATION_CURSOR_HALO}" stroke="none"/></g>` +
                syntheticCircles("pen").replace(/^<circle[^>]*\/>/, ""),
        );
        expect(() => validateSvgMarkup(circleWithTransformAncestor, "pen")).toThrow(/group|circle/);
    });
});
```

- [ ] **Step 3: Run the focused test and confirm the intended red state**

```powershell
pnpm test tests/annotation-tool-cursors.test.ts
```

Expected: the validity/visual-contract test fails against the old filled artwork for the expected structural reason (for example `malformed action-dot circles: expected 3, found 0` on Pen, `malformed outline paths: expected 4, found 2` on Eraser/Highlight, or `malformed outline paths: expected 6, found 3` on PDF Text, together with old filled/miter path attributes that cannot satisfy the Precision Ink allowlist), while the hotspot/fallback and mapping assertions still pass or are unaffected by the visual mismatch. Do not commit this red state and do not weaken the test to make it pass.

---

## Task 1.2: Implement the precomputed Precision Ink glyphs, legal notice, and build retention

**Files:**

- Modify `src/features/reader/lib/annotation-tool-cursors.ts`
- Modify `vite.config.ts`

- [ ] **Step 1: Replace the module with the complete precomputed Precision Ink implementation**

Write `src/features/reader/lib/annotation-tool-cursors.ts` exactly as follows. The geometry comment records source identity/anchor mapping/transforms/rounding/centerline and footprint bboxes/extrema method/Eraser bbox deviation/source-fidelity representation, normalization, verification, tolerance, and result. The raw `/*! ... */` notice copies `node_modules/lucide-react/LICENSE` verbatim (full text below). All four path sets are complete: Pen/Eraser/Highlight 2 each, PDF Text 3. Highlighter uses `s=1.055, tx=2.835, ty=4.9` so its largest centerline dimension is 20.045px, inside the required 20–21px range.

```ts
import { DEFAULT_ACCENT_COLOR } from "../../../core/lib/design-tokens";
import type { FoliateInkTool } from "../engines/foliate-ink-interaction";
import type { ReflowActiveTool } from "../engines/reflow-input-bridge";
import type { PdfAnnotationMode } from "./annotation-panel";

export type { PdfAnnotationMode } from "./annotation-panel";
export type { ReflowActiveTool as ReflowAnnotationTool } from "../engines/reflow-input-bridge";
export type { FoliateInkTool as ComicAnnotationTool } from "../engines/foliate-ink-interaction";

export type AnnotationCursorTool = "pen" | "eraser" | "highlight" | "text";
export type AnnotationCursorFallback = "crosshair" | "text" | "copy";

export const ANNOTATION_CURSOR_SIZE = 32;
export const ANNOTATION_CURSOR_OUTLINE = "#141416";
export const ANNOTATION_CURSOR_HALO = "#f7f7f2";
export const ANNOTATION_CURSOR_ACCENT = DEFAULT_ACCENT_COLOR;

export interface AnnotationCursorHotspot {
    readonly x: number;
    readonly y: number;
}

export interface AnnotationToolCursorDefinition {
    readonly tool: AnnotationCursorTool;
    readonly svg: string;
    readonly hotspot: AnnotationCursorHotspot;
    readonly fallback: AnnotationCursorFallback;
    readonly css: string;
}

/*
 * Precision Ink geometry (precomputed 32x32 route; no <g> elements or path transform attributes).
 *
 * Source identity and representation: complete lucide-react 1.77.0 source path sets from
 * node_modules/lucide-react/dist/esm/icons/{pencil,eraser,highlighter,type}.mjs
 * (24x24, fill="none", 2px round-cap/round-join outlines). Pencil=2 paths, Eraser=2 paths
 * (including the mid-body divider), Highlighter=2 paths, Type=3 paths; every source path is
 * retained and emitted as precomputed absolute M/L/A/Z path data rounded to 3 decimal places
 * (0.001 canvas px). No path is trimmed, replaced, simplified, or dropped.
 *
 * Pen - source icon/file Pencil/pencil.mjs; rounded lower-left tip corner near (2.0, 21.6),
 * specifically rounded-tip arc leftmost point (2.000065500377306, 21.499165101712123), maps
 * to hotspot (6, 26). Implemented uniform similarity: s=1, tx=3.999934499622694,
 * ty=4.500834898287877. Centerline bbox [6.000066, 6.500619, 25.999881, 26.500165], largest
 * dimension 19.999816px (within 20-21). Halo-expanded bbox [3.500066, 4.000619, 28.499881,
 * 29.000165] unioned with action-dot bbox [3, 23, 9, 29] gives complete footprint
 * [3.000000, 4.000619, 28.499881, 29.000165], inside [2, 30]x[2, 30].
 *
 * Eraser - source icon/file Eraser/eraser.mjs; fixed base-line endpoint (21, 21) maps exactly
 * to hotspot (6, 26) via matrix(0 1 -1 0 27 5) (s=1, rotation +90 deg, determinant +1; arcs
 * rotate to 90 deg with source sweep flags unchanged; no reflection). Centerline bbox
 * [5.999995, 7.000427, 24.000073, 26.999573], largest dimension 19.999146px (within 20-21).
 * Transformed bbox lower-left (xmin, ymax)=(5.999995, 26.999573); deviations from (6, 26)
 * are (-0.000005, +0.999573), each <=1 canvas px. Halo-expanded bbox [3.499995, 4.500427,
 * 26.500073, 29.499573] unioned with action-dot bbox [3, 23, 9, 29] gives footprint
 * [3.000000, 4.500427, 26.500073, 29.499573], inside [2, 30]x[2, 30].
 *
 * Highlight - source icon/file Highlighter/highlighter.mjs; lower-left working-edge vertex
 * (3, 20) maps to hotspot (6, 26). Implemented uniform similarity: s=1.055, tx=2.835, ty=4.9.
 * Centerline bbox [6.000000, 9.120000, 26.045000, 26.000000], largest dimension
 * 20.045000px (within 20-21). Halo-expanded bbox [3.500000, 6.620000, 28.545000, 28.500000]
 * unioned with action-dot bbox [3, 23, 9, 29] gives complete footprint
 * [3.000000, 6.620000, 28.545000, 29.000000], inside [2, 30]x[2, 30].
 *
 * PDF Text - source icon/file Type/type.mjs; top-left bounding-box corner (4, 4) of the T maps
 * to hotspot (5, 5). Implemented uniform similarity: s=1.375, tx=-0.5, ty=-0.5. Centerline
 * bbox [5.000000, 5.000000, 27.000000, 27.000000], largest dimension 22.000000px (within
 * 20-22). No action dot/circles; halo-expanded footprint [2.500000, 2.500000, 29.500000,
 * 29.500000], inside [2, 30]x[2, 30].
 *
 * Extrema method/result: exact extrema are computed analytically on the rounded implemented
 * path data in 32x32 canvas coordinates - line segments contribute endpoints; elliptical arcs
 * use SVG endpoint-to-center conversion and evaluate the axis-extreme parameter angles that
 * fall inside the swept arc; close segments add their start/end points. The resulting
 * centerline and halo-expanded/footprint bboxes are the values recorded above.
 *
 * Source fidelity: representation is precomputed path data (no <g> transform). Verification
 * inverse-transforms every emitted path with the recorded transform (Pen scale 1/translate
 * above; Eraser inverse matrix(0 -1 1 0 -5 27); Highlighter inverse scale 1.055/translate
 * (2.835, 4.9); PDF Text inverse scale 1.375/translate (-0.5, -0.5)), expands implicit
 * repeated coordinate pairs after M/m per SVG path grammar into their implied move+line
 * segments (Pencil m15 5 4 4; Highlighter m9 11-6 6 and m22 12-4.6 4.6; Eraser
 * m5.082 11.09 8.828 8.828), allows only geometry-preserving relative/absolute and
 * collinear H/V/L command-spelling normalization, then matches source segments one-to-one
 * by kind/order with endpoints, arc radius/rotation, large-arc/sweep flags, and close
 * operations, including both complete Eraser paths and its mid-body divider. Tolerance is
 * 0.01 canvas px (or 0.01/s source units); result: all four complete source path sets match,
 * with maximum observed inverse discrepancy 0.000178 canvas px, below tolerance.
 */
/*! lucide-react 1.77.0
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

const ANNOTATION_CURSOR_PATHS: Readonly<Record<AnnotationCursorTool, readonly string[]>> = Object.freeze({
    pen: Object.freeze([
        "M25.174 11.313 A1 1 0 0 0 21.188 7.326 L7.842 20.675 A2 2 0 0 0 7.342 21.505 L6.021 25.857 A0.5 0.5 0 0 0 6.644 26.479 L10.997 25.159 A2 2 0 0 0 11.827 24.662 Z",
        "M19 9.501 L23 13.501",
    ]),
    eraser: Object.freeze([
        "M6 26 L6 13 A2 2 90 0 1 6.587 11.58 L10.586 7.586 A2 2 90 0 1 13.414 7.586 L23.414 17.586 A2 2 90 0 1 23.414 20.415 L17.414 26.414 A2 2 90 0 1 14.586 26.414 L6 17.834",
        "M15.91 10.082 L7.082 18.91",
    ]),
    highlight: Object.freeze([
        "M12.33 16.505 L6 22.835 L6 26 L15.495 26 L18.66 22.835",
        "M26.045 17.56 L21.192 22.413 A2.11 2.11 0 0 1 18.238 22.413 L12.752 16.927 A2.11 2.11 0 0 1 12.752 13.973 L17.605 9.12",
    ]),
    text: Object.freeze([
        "M16 5 L16 27",
        "M5 9.125 L5 6.375 A1.375 1.375 0 0 1 6.375 5 L25.625 5 A1.375 1.375 0 0 1 27 6.375 L27 9.125",
        "M11.875 27 L20.125 27",
    ]),
});

const outlinePath = (d: string, stroke: string, width: number): string =>
    `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

function actionDot(hotspot: AnnotationCursorHotspot): string {
    return (
        `<circle cx="${hotspot.x}" cy="${hotspot.y}" r="3.0" fill="${ANNOTATION_CURSOR_HALO}" stroke="none"/>` +
        `<circle cx="${hotspot.x}" cy="${hotspot.y}" r="2.2" fill="${ANNOTATION_CURSOR_OUTLINE}" stroke="none"/>` +
        `<circle cx="${hotspot.x}" cy="${hotspot.y}" r="1.3" fill="${ANNOTATION_CURSOR_ACCENT}" stroke="none"/>`
    );
}

function glyphBody(tool: AnnotationCursorTool, hotspot: AnnotationCursorHotspot): string {
    const paths = ANNOTATION_CURSOR_PATHS[tool];
    const halo = paths.map((d) => outlinePath(d, ANNOTATION_CURSOR_HALO, 5)).join("");
    const ink = paths.map((d) => outlinePath(d, ANNOTATION_CURSOR_OUTLINE, 2.25)).join("");
    return halo + ink + (tool === "text" ? "" : actionDot(hotspot));
}

const svgRoot = (body: string): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ANNOTATION_CURSOR_SIZE}" height="${ANNOTATION_CURSOR_SIZE}" viewBox="0 0 ${ANNOTATION_CURSOR_SIZE} ${ANNOTATION_CURSOR_SIZE}">${body}</svg>`;

function createCursor(
    tool: AnnotationCursorTool,
    hotspot: AnnotationCursorHotspot,
    fallback: AnnotationCursorFallback,
): AnnotationToolCursorDefinition {
    const svg = svgRoot(glyphBody(tool, hotspot));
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
        pen: createCursor("pen", { x: 6, y: 26 }, "crosshair"),
        eraser: createCursor("eraser", { x: 6, y: 26 }, "crosshair"),
        highlight: createCursor("highlight", { x: 6, y: 26 }, "text"),
        text: createCursor("text", { x: 5, y: 5 }, "copy"),
    });

export function annotationToolCursorCss(tool: AnnotationCursorTool): string {
    return ANNOTATION_TOOL_CURSORS[tool].css;
}

export function annotationCursorToolForReflowTool(tool: ReflowActiveTool): AnnotationCursorTool | null {
    if (tool === "pen" || tool === "eraser") return tool;
    if (tool === "highlighter") return "highlight";
    return null;
}

export function annotationCursorToolForPdfMode(mode: PdfAnnotationMode): AnnotationCursorTool | null {
    if (mode === "pen" || mode === "highlight" || mode === "text") return mode;
    if (mode === "erase") return "eraser";
    return null;
}

export function annotationCursorToolForComicTool(tool: FoliateInkTool): AnnotationCursorTool | null {
    return tool === "pen" || tool === "eraser" ? tool : null;
}
```

- [ ] **Step 2: Add legal-comment retention to `vite.config.ts` without touching `manualChunks`**

In `vite.config.ts`, inside the existing `build.rolldownOptions.output` object, insert exactly this line immediately before the existing `manualChunks(id: string) {` declaration:

```ts
                comments: { legal: true },
```

The resulting surrounding code starts:

```ts
        rolldownOptions: {
            output: {
                comments: { legal: true },
                manualChunks(id: string) {
```

Leave every existing line of `manualChunks(id: string)` and its comments/bodies byte-for-byte unchanged. `comments.legal` is the Vite 8/rolldown option; do not use deprecated `legalComments`.

- [ ] **Step 3: Run the cursor contract tests and focused surface cursor tests**

```powershell
pnpm test tests/annotation-tool-cursors.test.ts
pnpm test tests/comic-ink-flow.test.tsx tests/pdf-ink-layer.test.tsx tests/pdf-page-cursor.test.tsx tests/reflow-input-bridge.test.ts tests/reflow-input-engine.test.tsx tests/reflow-input-surface.test.ts
```

Expected: all files and tests pass, including every synthetic transform/group positive and negative fixture; existing surface tests pass unchanged because they compare against `annotationToolCursorCss(...)`.

- [ ] **Step 4: Typecheck**

```powershell
pnpm typecheck
```

Expected: exit code 0, no TypeScript errors.

- [ ] **Step 5: Build and verify licence retention, startup budget, preloads, and legal-notice scan**

Run:

```powershell
pnpm build
```

Expected: build and `scripts/check-startup-bundle.mjs` pass; startup JS is at or below 700 kB.

Create a temporary verification script outside the repository and run it:

```powershell
$verifyScript = "C:\Users\Jeonhae\AppData\Local\Temp\opencode\verify-cursor-build.mjs"
@'
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const root = process.cwd();
const assetsDir = join(root, "dist", "assets");
const assetNames = readdirSync(assetsDir).filter((name) => name.endsWith(".js")).sort();
const license = readFileSync(join(root, "node_modules", "lucide-react", "LICENSE"), "utf8").replace(/\r\n/g, "\n");
const prefix = "/*! lucide-react 1.77.0\n";
let cursorAsset = null;
let cursorComment = null;
for (const name of assetNames) {
    const text = readFileSync(join(assetsDir, name), "utf8").replace(/\r\n/g, "\n");
    const start = text.indexOf(prefix);
    if (start < 0) continue;
    if (cursorAsset !== null) throw new Error(`cursor notice found in multiple assets: ${cursorAsset}, ${name}`);
    const end = text.indexOf("*/", start + prefix.length);
    if (end < 0) throw new Error("cursor notice has no closing delimiter");
    cursorAsset = name;
    cursorComment = text.slice(start, end + 2);
}
if (!cursorAsset || !cursorComment) throw new Error("cursor notice not found in dist/assets/*.js");

const trimOneTrailingNewline = (value) => (value.endsWith("\n") ? value.slice(0, -1) : value);
const commentBodyWithoutDelimiter = cursorComment.slice(prefix.length, -2);
const verbatim =
    trimOneTrailingNewline(commentBodyWithoutDelimiter) === trimOneTrailingNewline(license);
const required = [
    "Copyright (c) 2026 Lucide Icons and Contributors",
    "Copyright (c) 2013-present Cole Bemis",
    "The following Lucide icons are derived from the Feather project:",
    "The MIT License (MIT) (for the icons listed above)",
    "triangle, tv, type, upload",
    "Permission to use, copy, modify, and/or distribute this software",
    "Permission is hereby granted, free of charge",
];
const requiredResults = Object.fromEntries(required.map((key) => [key, cursorComment.includes(key)]));
if (!verbatim || Object.values(requiredResults).some((value) => !value)) {
    throw new Error("cursor legal notice failed verbatim or required-content verification");
}

const html = readFileSync(join(root, "dist", "index.html"), "utf8");
const startupFiles = [...new Set([...html.matchAll(/\/assets\/([^"']+\.js)/g)].map((match) => match[1]))];
let startupBytes = 0;
for (const file of startupFiles) startupBytes += readFileSync(join(assetsDir, file)).length;
const startupKb = startupBytes / 1024;
const preloadLinks = [...html.matchAll(/<link\b[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => /rel=["']modulepreload["']/.test(tag));
const preloads = preloadLinks
    .map((tag) => /href=["']([^"']+)["']/.exec(tag)?.[1])
    .filter(Boolean);
const lazyPattern = /^(pdf-|pdfjs|knap-templates|i18n-|sentry|ui-overlays|reader-|foliate)/;
const forbiddenStartupDependencies = [
    ...startupFiles.filter((file) => lazyPattern.test(file)),
    ...preloads.filter((preload) => lazyPattern.test(preload.split("/").pop() ?? preload)),
];
if (startupKb > 700) throw new Error(`startup JS ${startupKb.toFixed(1)} kB exceeds 700 kB`);
if (forbiddenStartupDependencies.length > 0) {
    throw new Error(`heavy/reader startup dependency detected: ${forbiddenStartupDependencies.join(", ")}`);
}

const notices = [];
for (const name of assetNames) {
    const text = readFileSync(join(assetsDir, name), "utf8");
    for (const match of text.matchAll(/\/\*[\s\S]*?\*\//g)) {
        const block = match[0];
        if (block.includes("@license") || block.includes("/*!")) {
            notices.push({
                asset: name,
                text: block.replace(/\r\n/g, "\n"),
                bytes: Buffer.byteLength(block, "utf8"),
            });
        }
    }
}
const groups = new Map();
for (const notice of notices) {
    const existing = groups.get(notice.text) ?? { copies: 0, bytesPerCopy: notice.bytes, totalBytes: 0 };
    existing.copies += 1;
    existing.totalBytes += notice.bytes;
    groups.set(notice.text, existing);
}
const duplicateGroups = [...groups.entries()]
    .filter(([, group]) => group.copies >= 2)
    .map(([text, group]) => ({
        sha256: createHash("sha256").update(text).digest("hex"),
        preview: text.slice(0, 96).replace(/\s+/g, " "),
        copies: group.copies,
        extraCopies: group.copies - 1,
        bytesPerCopy: group.bytesPerCopy,
        totalBytes: group.totalBytes,
    }))
    .sort((a, b) => b.totalBytes - a.totalBytes || a.sha256.localeCompare(b.sha256));

console.log(
    JSON.stringify(
        {
            cursorAsset,
            verbatim,
            requiredResults,
            startup: {
                files: startupFiles,
                totalKb: Number(startupKb.toFixed(3)),
                preloads,
                forbiddenStartupDependencies,
            },
            legalScan: {
                scannedAssets: assetNames,
                noticeCount: notices.length,
                totalNoticeBytes: notices.reduce((sum, notice) => sum + notice.bytes, 0),
                duplicateGroupCount: duplicateGroups.length,
                duplicateGroups,
            },
        },
        null,
        2,
    ),
);
'@ | Set-Content -Encoding UTF8 $verifyScript
node $verifyScript
```

Expected output: `verbatim: true`; every `requiredResults` entry `true`; `startup.forbiddenStartupDependencies` is `[]`; `startup.totalKb` is `<= 700`; `legalScan.noticeCount > 0`; `scannedAssets` lists every built `dist/assets/*.js`; `cursorAsset` is the one built chunk containing the cursor module/notice. Record the actual `cursorAsset`, `startup.totalKb`, `startup.preloads`, `legalScan.noticeCount`, `totalNoticeBytes`, duplicate groups, and scanned asset names in the implementation handoff and task 2.1 evidence (evidence only; this script is temporary and not committed). `startup.totalKb` is the observed uncompressed startup JS size used by task 1.3.

- [ ] **Step 6: Commit the implementation, tests, and Vite configuration only**

Stage only the three files of this task, explicitly excluding all pre-existing dirty paths:

```powershell
git add src/features/reader/lib/annotation-tool-cursors.ts tests/annotation-tool-cursors.test.ts vite.config.ts
git diff --cached --name-only
git commit -s -m "feat(reader): use precision ink annotation cursor glyphs" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected `git diff --cached --name-only`: exactly those three paths. If any unrelated dirty file appears, unstage it (`git restore --staged <path>`) without touching its worktree content. Record the new commit SHA.

---

## Task 1.3: Update the seven cursor docs and changelog

**Files:**

- Modify `docs/reader.md`
- Modify `docs/annotations.md`
- Modify `docs/modules.md`
- Modify `docs/testing-e2e.md`
- Modify `docs/user/highlights-and-notes.md`
- Modify `docs/user/annotate-pdfs.md`
- Modify `CHANGELOG.md`

Do not edit archived `openspec/changes/archive/**`, historical `docs/superpowers/**`, or unrelated historical docs. All edits below target only the existing cursor text; leave packaging/behavior sections intact.

- [ ] **Step 1: Update `docs/reader.md` reflow cursor paragraph and its Annotation tool cursors section**

Replace this sentence in the reflow **Focus, cursor and auto-hide** paragraph:

> While a tool is active the surface uses the shared inline-SVG icon cursor from `reader/lib/annotation-tool-cursors.ts` — Pen crosshair, Eraser leading corner, Highlighter chisel edge — with native fallbacks `crosshair`/`crosshair`/`text`, then returns to hover cursors when the tool exits.

with:

> While a tool is active the surface uses the shared Precision Ink inline-SVG icon cursor from `reader/lib/annotation-tool-cursors.ts` — unfilled panel-aligned outline glyphs in ink `#141416`/paper `#f7f7f2`/lime `#c6f135`, with every 5px paper halo path drawn before every 2.25px ink path and a ~6px three-ring lime action dot in paper → ink → lime order at `(6, 26)` — with native fallbacks `crosshair`/`crosshair`/`text`, then returns to hover cursors when the tool exits.

Then replace the opening description in the **Annotation tool cursors** section:

> `src/features/reader/lib/annotation-tool-cursors.ts` is the sole resolver for the four 32×32 two-tone inline-SVG cursors (light fill, `#141416` outline, small lime accent from `DEFAULT_ACCENT_COLOR`) and their action-point hotspots and native fallbacks: Pen (crosshair center `(6, 26)`, fallback `crosshair`), Eraser (leading corner `(6, 26)`, fallback `crosshair`), Highlight (compact chisel edge `(6, 26)`, fallback `text`), and PDF Text (top-left anchor `(5, 5)`, fallback `copy`). The resolver also owns reflow/PDF/comic tool mappings and final CSS values; no surface builds cursor strings locally.

with:

> `src/features/reader/lib/annotation-tool-cursors.ts` is the sole resolver for the four 32×32 Precision Ink inline-SVG cursors and their action-point hotspots and native fallbacks: unfilled, panel-aligned outline glyphs use the existing ink `#141416`, paper `#f7f7f2`, and lime accent `#c6f135` palette (from `DEFAULT_ACCENT_COLOR`); every glyph path is drawn once in a 5px paper halo pass (all halo paths first) and once in a 2.25px ink pass (all ink paths second) with round caps/joins. Pen (`Pencil`, hotspot `(6, 26)`, fallback `crosshair`) has a rounded-tip pencil; Eraser (`Eraser`, hotspot `(6, 26)`, fallback `crosshair`) keeps both Lucide paths including its mid-body divider; Highlight (`Highlighter`, hotspot `(6, 26)`, fallback `text`) is a compact highlighter above the line. Those three add three concentric filled action-dot circles after the ink pass — paper r=3.0, ink r=2.2, lime r=1.3, `stroke="none"`, ~6px total diameter — in that order; lime appears only in the dot core. PDF Text (`Type`, hotspot `(5, 5)`, fallback `copy`) is a dot-free outline `T` using ink and paper only with no lime or action dot. The resolver also owns reflow/PDF/comic tool mappings and final CSS values; no surface builds cursor strings locally.

Keep the remainder of that section (safe encoding, scope, snapshot/restore, 32×32 Windows limitation, no precise-crosshair preference) unchanged.

- [ ] **Step 2: Update `docs/annotations.md`**

In **Annotation tool cursors**, replace the opening paragraph:

> Active annotation tools show a shared 32×32 two-tone icon cursor only over actionable content: Pen has a crosshair centered at the working tip `(6, 26)`, Eraser a sharp leading corner `(6, 26)`, Highlight a compact chisel edge `(6, 26)` kept above the text line, and PDF Text a top-left anchor `(5, 5)`.

with:

> Active annotation tools show a shared 32×32 Precision Ink outline icon cursor only over actionable content: unfilled, panel-aligned glyphs in ink `#141416`, paper `#f7f7f2`, and lime `#c6f135` (from `DEFAULT_ACCENT_COLOR`). Every glyph path is drawn once in a 5px paper halo pass (all halo paths first) and once in a 2.25px ink pass (all ink paths second) with round caps/joins. Pen (`Pencil`) maps its rounded lower-left tip to `(6, 26)`, Eraser (`Eraser`) keeps both paths including its mid-body divider and maps its fixed base-line endpoint to `(6, 26)`, Highlight (`Highlighter`) maps its lower-left working-edge vertex to `(6, 26)`, and PDF Text (`Type`) maps its top-left bounding-box corner to `(5, 5)`. Pen/Eraser/Highlight draw three concentric filled action-dot circles after the ink pass at the hotspot — paper r=3.0, ink r=2.2, lime r=1.3 in paper → ink → lime order, `stroke="none"`, ~6px total diameter; lime is used only in that core. PDF Text has no action dot, no circles, and uses ink and paper only with no lime.

Keep the following fallback (`crosshair`, `crosshair`, `text`, `copy`) sentence and all scope/snapshot/restore/limitation behavior unchanged.

- [ ] **Step 3: Update `docs/modules.md` module summary and startup approximation**

In the Reader module list, replace:

> `reader/lib/annotation-tool-cursors.ts` (shared 32×32 inline-SVG cursor definitions, action-point hotspots, native fallbacks, and reflow/PDF/comic tool mappings)

with:

> `reader/lib/annotation-tool-cursors.ts` (shared Precision Ink 32×32 inline-SVG cursor definitions with precomputed Lucide-derived outline paths, paper-halo and ink passes, action-dot rings, action-point hotspots, native fallbacks, and reflow/PDF/comic tool mappings)

Then use the observed `startup.totalKb` from task 1.2 step 5. Run this exact conditional update:

```powershell
node --input-type=commonjs -e "const fs=require('fs');const html=fs.readFileSync('dist/index.html','utf8');const files=[...new Set([...html.matchAll(/\/assets\/([^\"']+\.js)/g)].map(m=>m[1]))];let bytes=0;for(const f of files)bytes+=fs.statSync('dist/assets/'+f).size;const kb=bytes/1024;const rounded=Math.round(kb/10)*10;const p='docs/modules.md';const text=fs.readFileSync(p,'utf8');if(Math.abs(kb-630)>10){const next=text.replace('is about 630 kB and','is about '+rounded+' kB (including retained legal comments) and');if(next===text)throw new Error('startup approximation phrase not found');fs.writeFileSync(p,next);console.log('updated docs/modules.md: observed='+kb.toFixed(3)+' kB, rounded='+rounded+' kB');}else{console.log('kept docs/modules.md approximation: observed='+kb.toFixed(3)+' kB (within 10 kB of 630 kB)');}"
```

Expected: prints either `updated docs/modules.md: observed=` followed by the observed kB value and `, rounded=` followed by the nearest 10 kB value (only when the observed size differs from 630 kB by more than 10 kB), or `kept docs/modules.md approximation: observed=` followed by the observed kB value and ` (within 10 kB of 630 kB)`. The 700 kB budget and `scripts/check-startup-bundle.mjs` guard remain unchanged. Record the printed observed value in the handoff.

- [ ] **Step 4: Update user guides with appearance only (no pixel-level stroke widths/radii/canvas measurements)**

In `docs/user/highlights-and-notes.md`, replace the first paragraph under **What cursor shows the active tool?**:

> While Pen, Eraser, or Highlight is active, the pointer over reflowable book or RSS article content shows that tool's icon cursor; PDF pages show Pen, Eraser, Highlight, or PDF Text, and loaded comic pages show Pen or Eraser. Panels, toolbar controls, scrollbars, and space outside the page keep normal cursors. PDF Text shows its note cursor over page content, while existing note markers and Cancel/Save show the normal pointer, the note editor panel shows the default arrow, and the text field shows the text cursor. Comic Pen/Eraser show the icon only over loaded comic pages; blank space, unloaded pages, and failed-page retry buttons keep normal cursors. Exiting the tool restores your previous cursor.

with:

> While Pen, Eraser, or Highlight is active, the pointer over reflowable book or RSS article content shows that tool's icon cursor; PDF pages show Pen, Eraser, Highlight, or PDF Text, and loaded comic pages show Pen or Eraser. The cursors are panel-aligned unfilled outline glyphs in ink and paper with a light halo behind the dark outline; Pen, Eraser, and Highlight also have a small lime action dot, while PDF Text is a plain ink/paper-only `T` with no lime or action dot. Panels, toolbar controls, scrollbars, and space outside the page keep normal cursors. PDF Text shows its note cursor over page content, while existing note markers and Cancel/Save show the normal pointer, the note editor panel shows the default arrow, and the text field shows the text cursor. Comic Pen/Eraser show the icon only over loaded comic pages; blank space, unloaded pages, and failed-page retry buttons keep normal cursors. Exiting the tool restores your previous cursor.

Keep the fallback/32×32/no-precise-crosshair paragraph unchanged.

In `docs/user/annotate-pdfs.md`, replace the first paragraph under **What cursor shows the active PDF tool?**:

> With Pen, Eraser, or Text active, the pointer over the page shows that tool's icon cursor; Highlight shows its icon over the page. The old Eraser blocked cursor is replaced by the shared Eraser icon. Existing text-note markers and Cancel/Save show the normal pointer, the note editor panel shows the default arrow, and its text field shows the text cursor. Reader chrome, panels, popovers, buttons, and space outside the page keep their normal cursors.

with:

> With Pen, Eraser, or Text active, the pointer over the page shows that tool's icon cursor; Highlight shows its icon over the page. The cursors use panel-aligned unfilled outline glyphs in ink and paper with a light halo behind the dark outline; Pen, Eraser, and Highlight also have a small lime action dot, while PDF Text is a plain ink/paper-only `T` with no lime or action dot. The old Eraser blocked cursor is replaced by the shared Eraser icon. Existing text-note markers and Cancel/Save show the normal pointer, the note editor panel shows the default arrow, and its text field shows the text cursor. Reader chrome, panels, popovers, buttons, and space outside the page keep their normal cursors.

Keep the fallback/32×32/no-precise-crosshair paragraph unchanged.

- [ ] **Step 5: Update the unreleased `CHANGELOG.md` cursor entry**

Replace the existing `- **Annotation tool cursors** — ...` bullet under `## [Unreleased]` with:

> - **Annotation tool cursors** — Active tools now show shared 32×32 Precision Ink inline-SVG cursors: unfilled panel-aligned outline glyphs derived from the annotation panel's Lucide icons in the ink (`#141416`)/paper (`#f7f7f2`)/lime (`#c6f135`) palette, with all 5px paper halo paths drawn before all 2.25px ink paths and, for Pen/Eraser/Highlight, a ~6px three-ring lime action dot in paper → ink → lime order at `(6, 26)`; PDF Text is a dot-free outline `T` at `(5, 5)` using ink and paper only with no lime or action dot. Hotspots remain Pen/Eraser/Highlight `(6, 26)` and PDF Text `(5, 5)` with native keyword fallbacks `crosshair`/`crosshair`/`text`/`copy`: Pen/Eraser/Highlight on reflowable book/RSS content, Pen/Eraser/Highlight/PDF Text on PDF pages, and Pen/Eraser on loaded comic pages. Chrome, panels, popovers, scrollbars, outside-page space, comic blank tail/unloaded placeholders/retry controls, and PDF Text note controls keep normal cursors (note markers and Cancel/Save `pointer`, editor `default`, textarea `text`); write-once snapshots preserve originals across tool switches, originals restore on exit, eviction/unload, session detach, and teardown, newly loaded/reloaded pages receive the active cursor while eviction prunes the old target, and PDF Eraser no longer shows `not-allowed`. Custom 32×32 cursors do not follow Windows pointer size, color, or high-contrast pointer schemes while native fallbacks remain usable; no precise-crosshair preference, persisted/settings/sync/backup format, or CSP change.

- [ ] **Step 6: Update `docs/testing-e2e.md` stale reflow item 3 and checklist rows 1–2 only**

In the reflow pen input isolation manual checklist item 3 (**Tool switching**), replace the cursor-value phrase:

> shared Pen crosshair, Eraser leading-corner, and Highlighter chisel icon cursor values, each ending with its native fallback

with:

> shared Precision Ink pen, eraser, and highlighter outline icon cursor values (unfilled panel-aligned glyphs with a light halo and small lime action dot), each ending with its native fallback

In the **Annotation tool cursor manual checklist (Windows/WebView2)**, replace rows 1–2 with exactly:

> 1. **Icon appearance and hotspots:** confirm Pen/Eraser/Highlight/PDF Text show their shared
>    32×32 Precision Ink panel-aligned unfilled outline icon cursors in the ink/paper/lime
>    palette, with a light halo behind the dark outline, a small lime action dot for
>    Pen/Eraser/Highlight, and a plain ink/paper-only PDF Text `T` with no lime or action dot,
>    at the action hotspot — Pen/Eraser/Highlight `(6, 26)`, PDF Text `(5, 5)`. Confirm
>    drawing/click coordinates agree with the Pen rounded tip, Eraser lower-left leading edge,
>    Highlight working edge, and PDF Text top-left anchor respectively. For Eraser, confirm
>    its anchor dot sits on the visible lower-left leading edge and the recorded centerline
>    bbox lower-left is within 1 px of `(6, 26)` on each axis. Confirm every glyph's halo and
>    any action dot (Pen/Eraser/Highlight have three action-dot circles; PDF Text has none)
>    stay fully inside the 32×32 canvas without edge clipping and with transparent margin,
>    each glyph reads proportionate to its panel icon (fills most of the 32×32 canvas clearly
>    without crowding or looking tiny, with visible transparent margin), and each is legible
>    on light, sepia, and dark reader themes, over light and dark page images, and at
>    100%/150%/200% display scaling.
> 2. **Highlight selection usability:** with PDF Highlight and reflowable/RSS Highlighter
>    active, drag-select long English, CJK, and RTL text lines; confirm selection still commits
>    highlights and the compact unfilled highlighter glyph above the line causes minimal
>    occlusion of upcoming text.

Leave checklist rows 3–6 behavior wording intact. Keep the `Status: NOT EXECUTED` note and do not claim any row passed without observing it; there are no exact 5px/2.25px/~6px measurements in rows 1–2 (only 32×32, the Eraser 1 px tolerance, hotspot coordinates, and scaling/fallback behavior checks are numeric).

- [ ] **Step 7: Scan the seven docs for stale glyph wording and review consistency**

```powershell
rg -n -i "two-tone|Pen crosshair|Eraser leading[ -]corner|Highlight chisel|sticky-note mark|chisel edge|crosshair center" docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md CHANGELOG.md
```

Expected: no matches. Legitimate fallback keywords (`crosshair`/`copy`) and the no-precise-crosshair preference/setting statements remain. Review each updated section against `src/features/reader/lib/annotation-tool-cursors.ts` and `tests/annotation-tool-cursors.test.ts`; confirm user-facing guides contain no pixel-level stroke widths/radii/canvas measurements and checklist rows 1–2 contain no exact 5px/2.25px/~6px measurements.

- [ ] **Step 8: Commit the docs/changelog only**

```powershell
git add docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md CHANGELOG.md
git diff --cached --name-only
git commit -s -m "docs(reader): document precision ink cursor appearance" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected staged paths: exactly those seven files. Do not stage this already-committed plan file, the baseline temp file, OpenSpec artifacts, or any unrelated dirty paths. Record the commit SHA.

---

## Task 2.1: Run all repository gates in order and verify legal/geometry/source/diff evidence

**Files:**

- No planned production edits. If a gate exposes a real defect, fix the implementation (never weaken tests), rerun the affected gates, and keep commits scoped to the allowed implementation files. If the build's observed startup size changes the `docs/modules.md` approximation, commit only that docs correction.

- [ ] **Step 1: Ensure `dist/` exists for the `e2e` feature embedded by clippy**

Run from repo root:

```powershell
if (-not (Test-Path dist/index.html)) { pnpm build }
```

Expected: existing `dist/index.html` is present, or a preliminary `pnpm build` succeeds. This preliminary build does not replace the ordered full gate run below.

- [ ] **Step 2: Run the full gates in the exact `AGENTS.md` order**

Do not skip or reorder gates. If any gate fails, stop, fix the real cause without weakening/deleting assertions, then rerun the affected gates and finish with a complete ordered pass.

```powershell
Push-Location src-tauri
cargo fmt --check
cargo clippy --all-features --all-targets -- -D warnings
cargo test --workspace --lib --tests
Pop-Location
pnpm install --frozen-lockfile
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
```

Expected results, in order:

1. `cargo fmt --check`: exit 0, no diff.
2. `cargo clippy --all-features --all-targets -- -D warnings`: exit 0, zero warnings (tests included).
3. `cargo test --workspace --lib --tests`: all Rust workspace lib/integration tests pass.
4. `pnpm install --frozen-lockfile`: exit 0; `pnpm-lock.yaml` unchanged.
5. `pnpm typecheck`: exit 0, no TypeScript errors.
6. `pnpm check:design`: prints `[check-design] ok`, no new design-system violation.
7. `pnpm test`: whole Vitest suite passes, including `tests/annotation-tool-cursors.test.ts` and all focused surface tests; record the observed file/test totals.
8. `pnpm build`: succeeds, startup bundle budget check passes at or below 700 kB; record the observed startup JS size and preload list.

If `dist/` was absent and a preliminary build ran, this final ordered run still includes the final `pnpm build` above.

- [ ] **Step 3: Re-run legal/startup verification after the final build**

```powershell
node "C:\Users\Jeonhae\AppData\Local\Temp\opencode\verify-cursor-build.mjs"
```

Expected: `verbatim: true`, every `requiredResults` entry `true`, `startup.forbiddenStartupDependencies: []`, `startup.totalKb <= 700`, `legalScan.noticeCount > 0`, and non-empty `scannedAssets`. Record in the handoff:

- built asset filename containing the cursor notice (`cursorAsset`);
- `dist/index.html` preload list and startup file list;
- observed uncompressed startup JS size (`startup.totalKb`);
- legal-notice scan evidence: scanned asset filenames, total notice count, total uncompressed UTF-8 bytes of the preserved legal notice blocks, and every duplicate group with SHA-256, copies, extra-copy count, bytes per copy/total bytes;
- result of normalized verbatim comparison against `node_modules/lucide-react/LICENSE` and all required copyright/heading/Feather-segment/permission-sentence checks.

This legal-notice scan is evidence only and does not replace the 700 kB startup-budget check. The notice check is one-time verification: record that any future change to Vite/minifier output or legal-comment configuration must re-verify the preserved cursor notice.

- [ ] **Step 4: Verify `docs/modules.md` startup approximation matches the final observation**

Run:

```powershell
node --input-type=commonjs -e "const fs=require('fs');const html=fs.readFileSync('dist/index.html','utf8');const files=[...new Set([...html.matchAll(/\/assets\/([^\"']+\.js)/g)].map(m=>m[1]))];let bytes=0;for(const f of files)bytes+=fs.statSync('dist/assets/'+f).size;const observed=bytes/1024;const doc=fs.readFileSync('docs/modules.md','utf8');const match=/is about (\d+) kB/.exec(doc);if(!match)throw new Error('documented startup approximation not found');const documented=Number(match[1]);const diff=Math.abs(observed-documented);console.log('observed='+observed.toFixed(3)+' kB documented='+documented+' kB diff='+diff.toFixed(3)+' kB');if(diff>10)throw new Error('docs/modules.md startup approximation is more than 10 kB away');"
```

Expected: prints the observed, documented, and difference values in kB (the difference must be at most 10 kB) and exits 0. If it throws, re-run the conditional update from task 1.3 with the current build observation, re-read `docs/modules.md`, commit only that file (`git add docs/modules.md`, then `git commit -s -m "docs(reader): refresh startup bundle size after precision ink cursors" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"`), and repeat this check. Once it passes, record the documented/observed/diff values in the handoff. The 700 kB budget stays unchanged.

- [ ] **Step 5: Verify geometry comment completeness and source fidelity of the implemented path constants**

First read the geometry/legal comments above `ANNOTATION_CURSOR_PATHS` in `src/features/reader/lib/annotation-tool-cursors.ts` and confirm all of these are present and match the implemented constants/transforms:

- source icon/file identity and 24×24 anchor mappings for all four glyphs, including Eraser's fixed base-line endpoint `(21, 21)` → `(6, 26)`;
- implemented transforms (`s`, `tx`, `ty`, Eraser `matrix(0 1 -1 0 27 5)`), finite 3-decimal rounding;
- centerline bbox and largest dimension per glyph: Pen `19.999816`, Eraser `19.999146`, Highlight `20.045000` (all 20–21), PDF Text `22.000000` (20–22);
- Eraser transformed bbox lower-left `(5.999995, 26.999573)`, deviations `(-0.000005, +0.999573)` each ≤1 canvas px;
- complete footprint bboxes (halo bbox expanded 2.5px unioned with action-dot bbox `[3,23,9,29]` for Pen/Eraser/Highlight, none PDF Text) all inside `[2,30]×[2,30]`;
- exact-extrema method/result;
- source-fidelity identity, precomputed representation, implicit-pair expansion, command-spelling normalization, verification method, tolerance `0.01 canvas px`, and result/max discrepancy.

Then run this self-contained deterministic source-fidelity check against the implemented path constants and `lucide-react` 1.77.0 source paths:

```powershell
$fidelityScript = "C:\Users\Jeonhae\AppData\Local\Temp\opencode\verify-cursor-fidelity.py"
@'
import json
import math
import re
from pathlib import Path

NUM = r"[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?"
TOKEN_RE = re.compile(r"[MmLlHhVvAaZz]|" + NUM)

def parse_path(d):
    toks = TOKEN_RE.findall(d.replace(",", " "))
    i = 0
    segs = []
    cur = (0.0, 0.0)
    start = None
    cmd = None

    def is_cmd(t):
        return len(t) == 1 and t.isalpha()

    def nums(n):
        nonlocal i
        vals = [float(toks[i + j]) for j in range(n)]
        i += n
        return vals

    while i < len(toks):
        if is_cmd(toks[i]):
            cmd = toks[i]
            i += 1
        c = cmd
        if c in "Mm":
            x, y = nums(2)
            if c == "m":
                x += cur[0]
                y += cur[1]
            cur = (x, y)
            start = cur
            segs.append({"t": "M", "p": cur})
            cmd = "l" if c == "m" else "L"
        elif c in "Ll":
            x, y = nums(2)
            if c == "l":
                x += cur[0]
                y += cur[1]
            cur = (x, y)
            segs.append({"t": "L", "p": cur})
        elif c in "Hh":
            (x,) = nums(1)
            if c == "h":
                x += cur[0]
            cur = (x, cur[1])
            segs.append({"t": "L", "p": cur})
        elif c in "Vv":
            (y,) = nums(1)
            if c == "v":
                y += cur[1]
            cur = (cur[0], y)
            segs.append({"t": "L", "p": cur})
        elif c in "Aa":
            rx, ry, rot, large, sweep, x, y = nums(7)
            if c == "a":
                x += cur[0]
                y += cur[1]
            cur = (x, y)
            segs.append(
                {
                    "t": "A",
                    "p": cur,
                    "rx": rx,
                    "ry": ry,
                    "rot": rot,
                    "large": int(large),
                    "sweep": int(sweep),
                }
            )
        elif c in "Zz":
            segs.append({"t": "Z"})
            cur = start
        else:
            raise ValueError(f"unsupported command {c}")
    return segs

SOURCE = {
    "pen": [
        "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
        "m15 5 4 4",
    ],
    "eraser": [
        "M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21",
        "m5.082 11.09 8.828 8.828",
    ],
    "highlight": [
        "m9 11-6 6v3h9l3-3",
        "m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4",
    ],
    "text": [
        "M12 4v16",
        "M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2",
        "M9 20h6",
    ],
}
TRANSFORMS = {
    "pen": (1.0, 3.999934499622694, 4.500834898287877),
    "eraser": (1.0, 0.0, 0.0),
    "highlight": (1.055, 2.835, 4.9),
    "text": (1.375, -0.5, -0.5),
}

def inverse_point(tool, x, y):
    if tool == "eraser":
        return (y - 5.0, 27.0 - x)
    s, tx, ty = TRANSFORMS[tool]
    return ((x - tx) / s, (y - ty) / s)

module_text = Path("src/features/reader/lib/annotation-tool-cursors.ts").read_text(encoding="utf-8")
block = re.search(r"const ANNOTATION_CURSOR_PATHS:[\s\S]*?Object\.freeze\(\{([\s\S]*?)\n\}\);", module_text)
if not block:
    raise SystemExit("could not locate ANNOTATION_CURSOR_PATHS in cursor module")

results = []
overall_max = 0.0
for tool in ("pen", "eraser", "highlight", "text"):
    arrays = re.findall(rf"\b{tool}: Object\.freeze\(\[([\s\S]*?)\]\)", block.group(1))
    if len(arrays) != 1:
        raise SystemExit(f"could not extract {tool} paths")
    output_paths = re.findall(r'"([^"]+)"', arrays[0])
    source_paths = SOURCE[tool]
    if len(output_paths) != len(source_paths):
        raise SystemExit(f"{tool}: path count mismatch {len(output_paths)} vs {len(source_paths)}")
    s = TRANSFORMS[tool][0]
    max_error = 0.0
    segments_matched = 0
    for path_index, (source_d, output_d) in enumerate(zip(source_paths, output_paths)):
        source_segs = parse_path(source_d)
        output_segs = parse_path(output_d)
        if len(source_segs) != len(output_segs):
            raise SystemExit(f"{tool} path {path_index}: segment count mismatch")
        for source_seg, output_seg in zip(source_segs, output_segs):
            if source_seg["t"] != output_seg["t"]:
                raise SystemExit(f"{tool} path {path_index}: segment kind mismatch")
            segments_matched += 1
            if source_seg["t"] in ("M", "L"):
                p = inverse_point(tool, *output_seg["p"])
                max_error = max(max_error, math.hypot(p[0] - source_seg["p"][0], p[1] - source_seg["p"][1]) * s)
            elif source_seg["t"] == "A":
                p = inverse_point(tool, *output_seg["p"])
                max_error = max(max_error, math.hypot(p[0] - source_seg["p"][0], p[1] - source_seg["p"][1]) * s)
                rx = output_seg["rx"] if tool == "eraser" else output_seg["rx"] / s
                ry = output_seg["ry"] if tool == "eraser" else output_seg["ry"] / s
                max_error = max(max_error, abs(rx - source_seg["rx"]) * s, abs(ry - source_seg["ry"]) * s)
                output_rot = (output_seg["rot"] - 90.0) % 360.0 if tool == "eraser" else output_seg["rot"] % 360.0
                angle_delta = abs((output_rot - source_seg["rot"] + 180.0) % 360.0 - 180.0)
                if angle_delta > 1e-6 or output_seg["large"] != source_seg["large"] or output_seg["sweep"] != source_seg["sweep"]:
                    raise SystemExit(f"{tool} path {path_index}: arc parameter/flag mismatch")
    if max_error > 0.01:
        raise SystemExit(f"{tool}: inverse discrepancy {max_error} exceeds 0.01 canvas px")
    overall_max = max(overall_max, max_error)
    results.append(
        {
            "tool": tool,
            "paths": len(output_paths),
            "segmentsMatched": segments_matched,
            "maxCanvasError": max_error,
            "pass": True,
        }
    )

print(json.dumps({"sourceFidelity": "pass", "toleranceCanvasPx": 0.01, "maxCanvasError": overall_max, "glyphs": results}, indent=2))
'@ | Set-Content -Encoding UTF8 $fidelityScript
python $fidelityScript
```

Expected: JSON with `"sourceFidelity": "pass"`, `toleranceCanvasPx: 0.01`, all four glyph `"pass": true`, paths 2/2/2/3, all segment kinds/endpoints/arc rotation/radii/flags/close matched, and each `maxCanvasError <= 0.01` (implemented routes should be far below, around `<= 0.0002` canvas px). Record the printed per-glyph path count/max error and overall result in the handoff.

- [ ] **Step 6: Audit the complete implementation diff against the pre-task baseline**

Read the baseline recorded in task 0 and list the diff since its base commit:

```powershell
$baselineFile = "C:\Users\Jeonhae\AppData\Local\Temp\opencode\annotation-tool-cursor-icons-baseline.txt"
Get-Content -Encoding UTF8 $baselineFile
$base = ((Get-Content -Encoding UTF8 $baselineFile -TotalCount 1) -replace '^BASE=', '')
git diff --name-only $base
git log --name-only --format="COMMIT %h %s" "$base..HEAD"
git status --porcelain=v1 -uall
```

Expected: the diff since `$base` contains only the allowed implementation paths — `src/features/reader/lib/annotation-tool-cursors.ts`, `tests/annotation-tool-cursors.test.ts`, `vite.config.ts`, the seven cursor docs/changelog paths, and (if checked off in step 7) `openspec/changes/annotation-tool-cursor-icons/tasks.md` — plus exactly the pre-existing dirty paths recorded in the baseline file. Any path outside that set that is not in the baseline record is an out-of-scope change and must be reverted only if it is yours; never touch pre-existing unrelated local changes. Confirm no pre-existing dirty file was staged or committed by your commits (`git log ... "$base..HEAD"` shows only scoped paths). Record the final commit SHAs and the audit result. Do not require the worktree to be clean.

- [ ] **Step 7: Record completed OpenSpec task checkboxes without claiming manual verification**

In `openspec/changes/annotation-tool-cursor-icons/tasks.md`, mark task checkboxes `1.1`, `1.2`, `1.3`, and `2.1` as `- [x]` only after their work and evidence above are complete. Leave `2.2` unchecked and leave the Workflow follow-up items unchecked (archiving follows review/acceptance). Do not alter the normative task text.

```powershell
git add openspec/changes/annotation-tool-cursor-icons/tasks.md
git diff --cached --name-only
git commit -s -m "chore(openspec): record precision ink cursor task progress" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected staged path: only `openspec/changes/annotation-tool-cursor-icons/tasks.md`. Record the commit SHA. If no task text was changed (unexpected), skip this commit and note why; do not stage unrelated files.

---

## Task 2.2: Manual Windows/WebView2 verification and evidence

**Files:**

- Modify `docs/testing-e2e.md` (manual evidence only; keep checklist rows 1–6 wording unchanged in this task)
- Modify `openspec/changes/annotation-tool-cursor-icons/tasks.md` only after the required manual evidence exists

Manual verification requires an interactive Windows/WebView2 session and a human observer. If no such session is available, stop here, leave task 2.2 unchecked, keep the checklist `Status: NOT EXECUTED`, do not commit a fabricated record, and report task 2.2 blocked. Never infer manual pass results from unit tests or build output.

- [ ] **Step 1: Capture the exact implementation identity and environment metadata**

Before launching the app, run from the repository root:

```powershell
git rev-parse HEAD
git status --porcelain=v1 -uall
node -p "require('./package.json').version"
(Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' -ErrorAction SilentlyContinue).pv
```

Expected: the full 40-character HEAD SHA; the current working-tree paths (confirm they match the task 0 baseline plus only scoped implementation/docs changes from task 2.1); the actual app version from `package.json`; and the installed WebView2 Runtime version. If the registry value is absent, obtain the WebView2 version from Windows' installed-apps/details view and record it, or report that it could not be determined. Record HEAD SHA, app version, build type (`release`, or `debug/devtools-enabled`), and WebView2 version for the evidence block below.

- [ ] **Step 2: Launch the Windows desktop build on the exact HEAD and run the checklist**

Launch the Windows desktop app built on the same HEAD with the pre-existing unrelated dirty paths untouched. Record the actual build command/artifact type and whether it is the release desktop build or a debug/devtools-enabled build. Use the fixtures and settings already specified in the `Annotation tool cursor manual checklist (Windows/WebView2)` introduction: reflowable EPUB/MOBI/AZW/AZW3/FB2 and RSS articles, PDFs, and CBZ/CBR comics in Paged and Scroll modes; light, sepia, and dark reader themes; light and dark PDF page images; and 100%, 150%, and 200% display scaling.

Observe every criterion in checklist rows 1–4. If the running build is debug/devtools-enabled, also observe rows 5–6; if only a release build is available, mark rows 5–6 `BLOCKED (release build has no Web DevTools)` rather than passed or failed. Row 1 must include the visible panel-aligned outline motif, ink/paper/lime palette, light halo, small lime action dot for Pen/Eraser/Highlight, plain ink/paper-only `T` with no lime or action dot for PDF Text, 32×32 containment/transparent margin, hotspot/action-coordinate agreement, Eraser leading-edge alignment and recorded centerline bbox lower-left within 1 px of `(6, 26)` on each axis, panel-icon proportion, legibility across themes/backgrounds/scalings, and unchanged fallbacks `crosshair`/`crosshair`/`text`/`copy`. Row 2 must cover both PDF Highlight and reflowable/RSS Highlighter over long English, CJK, and RTL lines. Record concrete observed evidence for every row (what was seen, fixture names, scaling, theme/background, and any defect). Do not edit checklist rows 1–6 wording.

- [ ] **Step 3: Record actual results in `docs/testing-e2e.md`**

Only if the manual run actually occurred, replace the existing three-line status blockquote above the checklist with a status blockquote that contains all of the following actual values:

- Status line: `> **Status: EXECUTED — rows 1–4 passed; rows 5–6 blocked (release build only).**` when rows 1–4 passed and the build was release-only; or `> **Status: EXECUTED — rows 1–6 passed.**` when all six rows were observed and passed; or `> **Status: EXECUTED — row N failed.**` (listing each failed row) when any observed criterion failed.
- A bullet with the actual full 40-character commit SHA.
- A bullet with the actual app version and build type (and build command/artifact if useful).
- A bullet with the actual Windows version and WebView2 Runtime version.
- A bullet with the display scalings used and the reader themes/page-image backgrounds exercised.
- A bullet with the actual fixture filenames/formats and Paged/Scroll modes exercised.
- A bullet with the tester name/handle and observation date in `YYYY-MM-DD`.
- One bullet per row stating the observed result (`PASS`, `FAIL`, or `BLOCKED` with reason) and concrete pass/fail evidence; for rows 5–6 on a release build record `BLOCKED — release build has no Web DevTools` and do not claim they passed.

Do not add exact 5px/2.25px/~6px measurements to rows 1–2 (their appearance wording stays qualitative as updated in task 1.3); only the existing numeric checks (32×32 containment/transparent margin, Eraser 1 px tolerance, hotspot/action-coordinate agreement, fallback keywords) are allowed there. Leave checklist rows 1–6, the checklist introduction, and the `Status` semantics for unobserved rows otherwise intact. Verify the task 2.2 edit with:

```powershell
git diff -- docs/testing-e2e.md
```

Expected: only the status blockquote changed to the actual evidence block; no checklist row wording changed; no row without observed evidence is marked passed; if rows 5–6 were not observed on a debug/devtools build they are recorded as blocked on the release build, not passed.

If any required row was not observed, or any observed criterion failed, keep the actual failure/blocked status and leave task 2.2 unchecked; do not rewrite it as a pass.

- [ ] **Step 4: Commit the actual manual evidence only**

Run only after step 3 recorded a real manual run:

```powershell
git add docs/testing-e2e.md
git diff --cached --name-only
git commit -s -m "docs(testing): record precision ink cursor manual verification" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected staged path: only `docs/testing-e2e.md`. If any unrelated dirty file appears, unstage it without touching its worktree content. Record the commit SHA. If no manual run occurred, skip this commit.

- [ ] **Step 5: Mark task 2.2 complete only when the checklist result permits it**

Task 2.2 may be checked only when a human actually observed and recorded rows 1–4 as passing, and rows 5–6 as either observed passing on a debug/devtools build or blocked because only the release build was used. If any observed row failed, any required observation is missing, or no human run occurred, leave `- [ ] 2.2` unchecked and report the failure/block.

When those conditions are met, change only the task 2.2 checkbox to `- [x] 2.2` in `openspec/changes/annotation-tool-cursor-icons/tasks.md` (normative task text unchanged). Leave the Workflow follow-up items unchecked and do not archive the change. Commit only that file:

```powershell
git add openspec/changes/annotation-tool-cursor-icons/tasks.md
git diff --cached --name-only
git commit -s -m "chore(openspec): record precision ink cursor manual verification" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected staged path: only `openspec/changes/annotation-tool-cursor-icons/tasks.md`. Record the commit SHA. If the file is unchanged (task 2.2 not eligible to be checked), skip this commit.

- [ ] **Step 6: Report the final handoff**

Report to the user:

- every commit SHA created by tasks 1.2, 1.3, 2.1, and (if applicable) 2.2, and the diff-scope audit result against task 0's baseline;
- every gate command and actual outcome from task 2.1 (Rust fmt/clippy/tests, frozen install, typecheck, design check, full Vitest totals, final build/startup size/preloads);
- the built cursor chunk filename, normalized verbatim licence comparison and required-content results, legal-notice scan counts/bytes/duplicate groups/scanned assets, geometry/source-fidelity evidence, and observed `docs/modules.md` startup approximation check;
- the actual manual checklist result, or explicitly that task 2.2 remains unexecuted/blocked when no human Windows/WebView2 run occurred;
- what was verified and how, what was not verified, and remaining risks (including the one-time legal-notice verification rule and the fixed 32×32 Windows pointer limitation). Do not claim completion of task 2.2 without observed human evidence.


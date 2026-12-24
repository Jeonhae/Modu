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
const MATRIX_ARGUMENTS_RE = new RegExp(
    `^${NUMBER_SOURCE}(?:(?:\\s*,\\s*|\\s+)${NUMBER_SOURCE})*$`,
);
const MATRIX_SEPARATOR_RE = /\s*,\s*|\s+/;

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
    const argumentText = matrixMatch[1].trim();
    if (argumentText === "" || !MATRIX_ARGUMENTS_RE.test(argumentText)) {
        throw new Error(`invalid transform: matrix must have exactly six comma/whitespace-separated finite numbers in ${transformValue}`);
    }
    const parts = argumentText.split(MATRIX_SEPARATOR_RE);
    if (parts.length !== 6 || parts.some((part) => !NUMBER_RE.test(part))) {
        throw new Error(`invalid transform: matrix must have exactly six finite numbers in ${transformValue}`);
    }
    const [a, b, c, d, e, f] = parts.map(Number);
    if (![a, b, c, d, e, f].every(Number.isFinite)) {
        throw new Error(`invalid transform: non-finite matrix parameter in ${transformValue}`);
    }
    const s = Math.hypot(a, b);
    if (!Number.isFinite(s) || s <= 0) throw new Error(`invalid transform: matrix scale must be positive in ${transformValue}`);
    const scaleSquared = s * s;
    const tolerance = Math.max(TRANSFORM_TOLERANCE, scaleSquared * TRANSFORM_TOLERANCE);
    if (!Number.isFinite(scaleSquared) || !Number.isFinite(tolerance)) {
        throw new Error(`invalid transform: matrix scale overflow in ${transformValue}`);
    }
    const cSquaredPlusDSquared = c * c + d * d;
    const orthogonality = a * c + b * d;
    const determinant = a * d - b * c;
    if (![cSquaredPlusDSquared, orthogonality, determinant].every(Number.isFinite)) {
        throw new Error(`invalid transform: non-finite matrix derived value in ${transformValue}`);
    }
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
        throw new Error("malformed action-dot circle: attributes must be exactly cx,cy,fill,r,stroke");
    }
    const spec = expected[index];
    if (!spec) throw new Error("malformed action-dot circle: unexpected circle");
    if (circle.getAttribute("stroke") !== "none") throw new Error("malformed action-dot circle: stroke must be none");
    const r = Number(circle.getAttribute("r"));
    const cx = Number(circle.getAttribute("cx"));
    const cy = Number(circle.getAttribute("cy"));
    if (![cx, cy, r].every(Number.isFinite)) {
        throw new Error("malformed action-dot circle: centre and radius must be finite");
    }
    if (cx - r < 2 || cy - r < 2 || cx + r > 30 || cy + r > 30) {
        throw new Error("malformed action-dot circle: outer extent must stay inside [2,30]x[2,30]");
    }
    if (cx !== HOTSPOTS[tool].x || cy !== HOTSPOTS[tool].y) {
        throw new Error("malformed action-dot circle: centre must equal hotspot");
    }
    if (r !== spec.r) throw new Error(`malformed action-dot circle: radius must be ${spec.r}`);
    if (circle.getAttribute("fill") !== spec.fill) throw new Error("malformed action-dot circle: fill order/colour mismatch");
}

function validateSvgMarkup(svgText: string, tool: AnnotationCursorTool): void {
    const root = parseSvgDocument(svgText);
    const size = String(ANNOTATION_CURSOR_SIZE);
    if (sortedAttributeNames(root).join(",") !== ROOT_ATTRIBUTES.join(",")) {
        throw new Error("malformed SVG root: attributes must be exactly height,viewBox,width,xmlns");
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
            throw new Error("malformed outline path: attributes must be exactly d,fill,stroke,stroke-linecap,stroke-linejoin,stroke-width");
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

    it("emits direct ungrouped outline paths with literal halo and ink stroke widths", () => {
        for (const tool of tools) {
            const svg = decodeCursorSvg(annotationToolCursorCss(tool));
            const root = parseSvgDocument(svg);
            expect(root.querySelectorAll("g").length).toBe(0);
            expect(root.hasAttribute("transform")).toBe(false);
            expect(root.querySelectorAll("[transform]").length).toBe(0);
            const paths = Array.from(root.querySelectorAll("path"));
            const sourceCount = SOURCE_PATH_COUNTS[tool];
            expect(paths).toHaveLength(sourceCount * 2);
            for (const path of paths) {
                expect(path.parentElement).toBe(root);
                expect(path.hasAttribute("transform")).toBe(false);
            }
            for (const path of paths.slice(0, sourceCount)) {
                expect(path.getAttribute("stroke-width")).toBe("5");
            }
            for (const path of paths.slice(sourceCount)) {
                expect(path.getAttribute("stroke-width")).toBe("2.25");
            }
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
            const cursorCss = annotationToolCursorCss(tool);
            expect(cursorCss.endsWith(`, ${ANNOTATION_TOOL_CURSORS[tool].fallback}`)).toBe(true);
            const cssMatch = /^url\("data:image\/svg\+xml,[^"]+"\) (\d+) (\d+), (crosshair|text|copy)$/.exec(cursorCss);
            expect(cssMatch).not.toBeNull();
            expect(Number(cssMatch![1])).toBe(hotspot.x);
            expect(Number(cssMatch![2])).toBe(hotspot.y);
            expect(cssMatch![3]).toBe(ANNOTATION_TOOL_CURSORS[tool].fallback);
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
            "matrix(1,,0 0 1 0 0)",
            "matrix(,1 0 0 1 0 0)",
            "matrix(1 0 0 1 0 0,)",
            "matrix(1 0 0 1 0 0, )",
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
            "matrix(1e200 0 0 1e200 0 0)",
            "matrix(1 0 1e200 1 0 0)",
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

    it("rejects malformed SVG structure, attributes, passes, circles, and accent leakage with specific diagnostics", () => {
        const direct = directFixture("pen");
        const paths = SYNTHETIC_PATHS.pen;
        const reversedPasses = fixtureSvg(
            paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_OUTLINE, "2.25")).join("") +
                paths.map((d) => syntheticPath(d, ANNOTATION_CURSOR_HALO, "5")).join("") +
                syntheticCircles("pen"),
        );
        const pairedMismatch = direct.replace(
            `d="M0 0 L1 1" fill="none" stroke="${ANNOTATION_CURSOR_OUTLINE}"`,
            `d="M0 0 L1 2" fill="none" stroke="${ANNOTATION_CURSOR_OUTLINE}"`,
        );
        const cases: readonly {
            readonly name: string;
            readonly svg: string;
            readonly tool: AnnotationCursorTool;
            readonly error: RegExp;
        }[] = [
            {
                name: "malformed XML",
                svg: "<svg",
                tool: "pen",
                error: /malformed SVG: parsererror/,
            },
            {
                name: "wrong root element",
                svg: `<g xmlns="http://www.w3.org/2000/svg"/>`,
                tool: "pen",
                error: /malformed SVG: root must be an SVG svg element/,
            },
            {
                name: "root extra attribute",
                svg: direct.replace('viewBox="0 0 32 32">', 'viewBox="0 0 32 32" id="root">'),
                tool: "pen",
                error: /malformed SVG root: attributes must be exactly height,viewBox,width,xmlns/,
            },
            {
                name: "root transform attribute",
                svg: direct.replace('viewBox="0 0 32 32">', 'viewBox="0 0 32 32" transform="translate(0 0)">'),
                tool: "pen",
                error: /malformed SVG root: attributes must be exactly height,viewBox,width,xmlns/,
            },
            {
                name: "forbidden text element",
                svg: direct.replace("</svg>", "<text>ink</text></svg>"),
                tool: "pen",
                error: /forbidden element <text> in cursor SVG/,
            },
            {
                name: "forbidden defs element",
                svg: direct.replace("</svg>", "<defs></defs></svg>"),
                tool: "pen",
                error: /forbidden element <defs> in cursor SVG/,
            },
            {
                name: "forbidden style attribute",
                svg: direct.replace('r="3.0"', 'r="3.0" style="fill:red"'),
                tool: "pen",
                error: /forbidden attribute or opacity\/style on cursor element/,
            },
            {
                name: "forbidden opacity attribute",
                svg: direct.replace('r="3.0"', 'r="3.0" opacity="0.5"'),
                tool: "pen",
                error: /forbidden attribute or opacity\/style on cursor element/,
            },
            {
                name: "forbidden filter attribute",
                svg: direct.replace('r="3.0"', 'r="3.0" filter="url(#f)"'),
                tool: "pen",
                error: /forbidden attribute or opacity\/style on cursor element/,
            },
            {
                name: "path attribute allowlist mismatch",
                svg: direct.replace('d="M0 0 L1 1"', 'd="M0 0 L1 1" id="outline"'),
                tool: "pen",
                error: /malformed outline path: attributes must be exactly d,fill,stroke,stroke-linecap,stroke-linejoin,stroke-width/,
            },
            {
                name: "path non-none fill",
                svg: direct.replace('fill="none"', 'fill="red"'),
                tool: "pen",
                error: /malformed outline path: fill must be none/,
            },
            {
                name: "path bad stroke colour",
                svg: direct.replace(`stroke="${ANNOTATION_CURSOR_HALO}"`, 'stroke="#000000"'),
                tool: "pen",
                error: /malformed outline path: halo pass must be paper stroke at effective width 5 before ink/,
            },
            {
                name: "path invalid stroke width",
                svg: direct.replace('stroke-width="5"', 'stroke-width="0"'),
                tool: "pen",
                error: /malformed outline path: stroke-width must be finite and positive/,
            },
            {
                name: "path non-round linecap",
                svg: direct.replace('stroke-linecap="round"', 'stroke-linecap="butt"'),
                tool: "pen",
                error: /malformed outline path: round caps and joins required/,
            },
            {
                name: "path non-round linejoin",
                svg: direct.replace('stroke-linejoin="round"', 'stroke-linejoin="miter"'),
                tool: "pen",
                error: /malformed outline path: round caps and joins required/,
            },
            {
                name: "paired halo/ink path d mismatch",
                svg: pairedMismatch,
                tool: "pen",
                error: /malformed outline path: paired halo and ink paths must share identical d/,
            },
            {
                name: "reversed halo/ink order",
                svg: reversedPasses,
                tool: "pen",
                error: /malformed outline path: halo pass must be paper stroke at effective width 5 before ink/,
            },
            {
                name: "circle count mismatch",
                svg: direct.replace(/<circle[^>]*\/>/, ""),
                tool: "pen",
                error: /malformed action-dot circles: expected 3, found 2/,
            },
            {
                name: "circle attribute allowlist mismatch",
                svg: direct.replace('r="3.0"', 'r="3.0" id="dot"'),
                tool: "pen",
                error: /malformed action-dot circle: attributes must be exactly cx,cy,fill,r,stroke/,
            },
            {
                name: "circle bad stroke",
                svg: direct.replace(
                    `r="3.0" fill="${ANNOTATION_CURSOR_HALO}" stroke="none"`,
                    `r="3.0" fill="${ANNOTATION_CURSOR_HALO}" stroke="red"`,
                ),
                tool: "pen",
                error: /malformed action-dot circle: stroke must be none/,
            },
            {
                name: "circle bad centre",
                svg: direct.replace(`cx="6" cy="26" r="3.0"`, `cx="7" cy="26" r="3.0"`),
                tool: "pen",
                error: /malformed action-dot circle: centre must equal hotspot/,
            },
            {
                name: "circle bad radius",
                svg: direct.replace('r="3.0"', 'r="2.5"'),
                tool: "pen",
                error: /malformed action-dot circle: radius must be 3/,
            },
            {
                name: "circle fill order mismatch",
                svg: direct.replace(
                    `r="3.0" fill="${ANNOTATION_CURSOR_HALO}"`,
                    `r="3.0" fill="${ANNOTATION_CURSOR_OUTLINE}"`,
                ),
                tool: "pen",
                error: /malformed action-dot circle: fill order\/colour mismatch/,
            },
            {
                name: "circle outer extent overflow",
                svg: direct.replace('r="3.0"', 'r="40"'),
                tool: "pen",
                error: /malformed action-dot circle: outer extent must stay inside \[2,30\]x\[2,30\]/,
            },
            {
                name: "PDF Text accent leakage",
                svg: directFixture("text").replace("</svg>", `<!-- ${ANNOTATION_CURSOR_ACCENT} --></svg>`),
                tool: "text",
                error: /malformed PDF Text cursor: accent\/lime colour is forbidden/,
            },
        ];
        for (const { name, svg, tool, error } of cases) {
            expect(() => validateSvgMarkup(svg, tool), name).toThrow(error);
        }
    });
});

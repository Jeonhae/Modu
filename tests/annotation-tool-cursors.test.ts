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
        expect(Object.isFrozen(ANNOTATION_TOOL_CURSORS)).toBe(true);
        for (const tool of tools) {
            const definition = ANNOTATION_TOOL_CURSORS[tool];
            expect(Object.isFrozen(definition)).toBe(true);
            expect(Object.isFrozen(definition.hotspot)).toBe(true);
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
            const size = String(ANNOTATION_CURSOR_SIZE);
            expect(root.getAttribute("width")).toBe(size);
            expect(root.getAttribute("height")).toBe(size);
            expect(root.getAttribute("viewBox")).toBe(`0 0 ${size} ${size}`);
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
});

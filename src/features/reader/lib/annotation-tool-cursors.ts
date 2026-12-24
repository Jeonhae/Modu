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
export const ANNOTATION_CURSOR_FILL = "#f7f7f2";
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

const svgRoot = (body: string): string =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${ANNOTATION_CURSOR_SIZE}" height="${ANNOTATION_CURSOR_SIZE}" viewBox="0 0 ${ANNOTATION_CURSOR_SIZE} ${ANNOTATION_CURSOR_SIZE}">${body}</svg>`;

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

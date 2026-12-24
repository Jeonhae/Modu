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

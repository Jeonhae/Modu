/**
 * Pure coordinate helpers for page-anchored comic ink.
 *
 * Canonical comic ink stores normalized points in the unit square `[0, 1]`
 * relative to a page image's displayed rectangle (top-left origin, x right,
 * y down). `comicPointToPage` converts a CSS-pixel point in the same space as
 * `rect` (the section iframe document for paged comics, the reading viewport
 * for scroll comics) into normalized page coordinates; `pagePointToComic` is
 * its inverse for drawing paths/eraser hit-testing.
 *
 * Degenerate rectangles (zero/negative or non-finite dimensions) never produce
 * NaN/Infinity. Non-finite input coordinates are treated as the rectangle's
 * left/top edge (or 0 for the inverse) so callers always receive finite
 * numbers. Out-of-bounds points are intentionally preserved by the raw
 * conversion (useful for clipping decisions); use `clampComicPagePoint` when a
 * persisted normalized point must be constrained to the page box.
 */

export interface Rect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface Point {
    x: number;
    y: number;
}

function finiteNumber(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readRect(rect: Rect | null | undefined): Rect {
    return {
        left: finiteNumber(rect?.left),
        top: finiteNumber(rect?.top),
        width: finiteNumber(rect?.width),
        height: finiteNumber(rect?.height),
    };
}

/** Normalize a CSS-pixel point against a page image rectangle. */
export function comicPointToPage(point: Point, rect: Rect): Point {
    const box = readRect(rect);
    // Keep a positive denominator for zero/negative dimensions so the result
    // stays finite; non-finite input points map to the rect's left/top edge.
    const width = box.width > 0 ? box.width : 1;
    const height = box.height > 0 ? box.height : 1;
    const x = finiteNumber(point?.x, box.left);
    const y = finiteNumber(point?.y, box.top);
    return {
        x: (x - box.left) / width,
        y: (y - box.top) / height,
    };
}

/** Convert a normalized page point `[0, 1]` back into display CSS pixels. */
export function pagePointToComic(point: Point, rect: Rect): Point {
    const box = readRect(rect);
    const width = box.width > 0 ? box.width : 0;
    const height = box.height > 0 ? box.height : 0;
    const x = finiteNumber(point?.x);
    const y = finiteNumber(point?.y);
    return {
        x: box.left + x * width,
        y: box.top + y * height,
    };
}

/** Clamp a normalized page point to the unit square, dropping non-finite values. */
export function clampComicPagePoint(point: Point): Point {
    const clamp = (value: number) => {
        if (!Number.isFinite(value)) return 0;
        return Math.min(1, Math.max(0, value));
    };
    return { x: clamp(finiteNumber(point?.x)), y: clamp(finiteNumber(point?.y)) };
}

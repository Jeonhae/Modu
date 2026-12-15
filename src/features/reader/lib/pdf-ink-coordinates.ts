export interface Point {
    x: number;
    y: number;
}

export interface PageSize {
    width: number;
    height: number;
}

export interface ViewportSize {
    scaledWidth: number;
    scaledHeight: number;
}

export type PageRotation = 0 | 90 | 180 | 270;

/**
 * Canonical page ink coordinates are normalized against the unrotated PDF page
 * (top-left origin, x right, y down), matching PDF.js's unrotated viewport.
 * Display coordinates are layer-local viewport units at the current total
 * rotation (which equals `page.getViewport({ scale: PDF_TO_CSS_UNITS }).width`
 * and `.height`; the layer stores `(client - rect) / zoomScale`).
 *
 * PDF.js `PageViewport` transformation check for a page of unrotated display
 * size W × H (W = pageWidth * scale, H = pageHeight * scale):
 *   rotation 0:   display = (nx * W, ny * H)
 *   rotation 90:  display = ((1 - ny) * H, nx * W)
 *   rotation 180: display = ((1 - nx) * W, (1 - ny) * H)
 *   rotation 270: display = (ny * H, (1 - nx) * W)
 * For 90/270 the rotated viewport dimensions are H × W (`scaledWidth` = H,
 * `scaledHeight` = W). `viewBox` origin and `userUnit` cancel out because both
 * the canonical and display coordinates are normalized/relative to the page.
 */
export function normalizePageRotation(rotation: number): PageRotation {
    if (!Number.isFinite(rotation)) {
        return 0;
    }
    const normalized = ((rotation % 360) + 360) % 360;
    if (normalized === 90 || normalized === 180 || normalized === 270) {
        return normalized;
    }
    return 0;
}

/** Rotated viewport dimensions for an unrotated page size in the same units. */
export function rotatedViewportSize(page: PageSize, rotation: number): ViewportSize {
    const normalized = normalizePageRotation(rotation);
    if (normalized === 90 || normalized === 270) {
        return { scaledWidth: page.height, scaledHeight: page.width };
    }
    return { scaledWidth: page.width, scaledHeight: page.height };
}

/** Convert canonical unrotated page coordinates [0..1] to display coordinates. */
export function canonicalPointToDisplay(
    point: Point,
    viewport: ViewportSize,
    rotation: number,
): Point {
    const normalized = normalizePageRotation(rotation);
    const width = Number.isFinite(viewport.scaledWidth) ? viewport.scaledWidth : 0;
    const height = Number.isFinite(viewport.scaledHeight) ? viewport.scaledHeight : 0;
    switch (normalized) {
        case 90:
            return { x: (1 - point.y) * width, y: point.x * height };
        case 180:
            return { x: (1 - point.x) * width, y: (1 - point.y) * height };
        case 270:
            return { x: point.y * width, y: (1 - point.x) * height };
        default:
            return { x: point.x * width, y: point.y * height };
    }
}

/** Convert display coordinates for the current rotation to canonical page [0..1]. */
export function displayPointToCanonical(
    point: Point,
    viewport: ViewportSize,
    rotation: number,
): Point {
    const normalized = normalizePageRotation(rotation);
    const width = Number.isFinite(viewport.scaledWidth) && viewport.scaledWidth > 0
        ? viewport.scaledWidth
        : 1;
    const height = Number.isFinite(viewport.scaledHeight) && viewport.scaledHeight > 0
        ? viewport.scaledHeight
        : 1;
    const x = Number.isFinite(point.x) ? point.x : 0;
    const y = Number.isFinite(point.y) ? point.y : 0;
    switch (normalized) {
        case 90:
            return { x: y / height, y: 1 - x / width };
        case 180:
            return { x: 1 - x / width, y: 1 - y / height };
        case 270:
            return { x: 1 - y / height, y: x / width };
        default:
            return { x: x / width, y: y / height };
    }
}

export function clampCanonicalPoint(point: Point): Point {
    const clamp = (value: number) => {
        if (!Number.isFinite(value)) {
            return 0;
        }
        return Math.min(1, Math.max(0, value));
    };
    return { x: clamp(point.x), y: clamp(point.y) };
}

/**
 * Parse legacy PDF drawingData. A record with any malformed point is rejected
 * as a whole so filtering holes can never splice distant path segments into a
 * misleading straight line. Legacy points remain in their original layer-local
 * coordinates (never rotation-corrected).
 */
export function parseLegacyPdfDrawingPoints(drawingData: string | null | undefined): Point[] {
    if (typeof drawingData !== "string" || drawingData.trim().length === 0) {
        return [];
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(drawingData);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) {
        return [];
    }
    const points: Point[] = [];
    for (const item of parsed) {
        if (!item || typeof item !== "object") {
            return [];
        }
        const point = item as Record<string, unknown>;
        if (typeof point.x !== "number" || !Number.isFinite(point.x)
            || typeof point.y !== "number" || !Number.isFinite(point.y)) {
            return [];
        }
        points.push({ x: point.x, y: point.y });
    }
    return points;
}

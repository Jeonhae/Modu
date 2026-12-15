import { describe, expect, it } from "vitest";
import {
    canonicalPointToDisplay,
    clampCanonicalPoint,
    displayPointToCanonical,
    legacyPdfDrawingToPagePoints,
    normalizePageRotation,
    parseLegacyPdfDrawingPoints,
    rotatedViewportSize,
    type PageSize,
    type Point,
    type ViewportSize,
} from "../src/features/reader/lib/pdf-ink-coordinates";
import { viewRotation } from "../src/features/reader/engines/pdf-rotation";

const ROTATIONS = [0, 90, 180, 270] as const;

function rotatedViewport(page: PageSize, rotation: number): ViewportSize {
    const swap = normalizePageRotation(rotation) === 90 || normalizePageRotation(rotation) === 270;
    return {
        scaledWidth: swap ? page.height : page.width,
        scaledHeight: swap ? page.width : page.height,
    };
}

/**
 * Independent oracle copied from PDF.js `PageViewport`: maps PDF user-space
 * points through the same transform `page.getViewport()` produces, including
 * non-zero `viewBox` origins and `userUnit`.
 */
function pdfJsViewportOracle(
    page: { view: [number, number, number, number]; userUnit: number; rotate: number },
    scale: number,
    rotation: number,
) {
    const [x0, y0, x1, y1] = page.view;
    const s = scale * page.userUnit;
    const centerX = (x1 + x0) / 2;
    const centerY = (y1 + y0) / 2;
    let a: number;
    let b: number;
    let c: number;
    let d: number;
    const normalized = ((rotation % 360) + 360) % 360;
    switch (normalized) {
        case 180:
            a = -1; b = 0; c = 0; d = 1;
            break;
        case 90:
            a = 0; b = 1; c = 1; d = 0;
            break;
        case 270:
            a = 0; b = -1; c = -1; d = 0;
            break;
        case 0:
            a = 1; b = 0; c = 0; d = -1;
            break;
        default:
            throw new Error("bad rotation");
    }
    let offsetCanvasX: number;
    let offsetCanvasY: number;
    let width: number;
    let height: number;
    if (a === 0) {
        offsetCanvasX = Math.abs(centerY - y0) * s;
        offsetCanvasY = Math.abs(centerX - x0) * s;
        width = (y1 - y0) * s;
        height = (x1 - x0) * s;
    } else {
        offsetCanvasX = Math.abs(centerX - x0) * s;
        offsetCanvasY = Math.abs(centerY - y0) * s;
        width = (x1 - x0) * s;
        height = (y1 - y0) * s;
    }
    const tx = offsetCanvasX - a * s * centerX - c * s * centerY;
    const ty = offsetCanvasY - b * s * centerX - d * s * centerY;
    return {
        width,
        height,
        convertToViewportPoint(x: number, y: number): Point {
            return { x: a * s * x + c * s * y + tx, y: b * s * x + d * s * y + ty };
        },
    };
}

function canonicalToPdfPoint(
    point: Point,
    view: [number, number, number, number],
): Point {
    const [x0, y0, x1, y1] = view;
    return {
        x: x0 + point.x * (x1 - x0),
        y: y1 - point.y * (y1 - y0),
    };
}

describe("PDF canonical page coordinates", () => {
    it("round-trips canonical points through all rotations", () => {
        const page = { width: 600, height: 800 };
        const canonical = { x: 0.25, y: 0.75 };
        for (const rotation of ROTATIONS) {
            const viewport = rotatedViewport(page, rotation);
            const display = canonicalPointToDisplay(canonical, page, viewport, rotation);
            const back = displayPointToCanonical(display, page, viewport, rotation);
            expect(back.x).toBeCloseTo(canonical.x, 10);
            expect(back.y).toBeCloseTo(canonical.y, 10);
        }
    });

    it("maps normalized coordinates to the expected display corners for each rotation", () => {
        const page = { width: 600, height: 800 };
        const canonical = { x: 0.25, y: 0.5 };
        expect(canonicalPointToDisplay(canonical, page, { scaledWidth: 600, scaledHeight: 800 }, 0))
            .toEqual({ x: 150, y: 400 });
        expect(canonicalPointToDisplay(canonical, page, { scaledWidth: 800, scaledHeight: 600 }, 90))
            .toEqual({ x: 400, y: 150 });
        expect(canonicalPointToDisplay(canonical, page, { scaledWidth: 600, scaledHeight: 800 }, 180))
            .toEqual({ x: 450, y: 400 });
        expect(canonicalPointToDisplay(canonical, page, { scaledWidth: 800, scaledHeight: 600 }, 270))
            .toEqual({ x: 400, y: 450 });
    });

    it("normalizes negative and multi-turn rotations", () => {
        const page = { width: 600, height: 800 };
        const viewport90 = { scaledWidth: 800, scaledHeight: 600 };
        const point = { x: 0.2, y: 0.3 };
        expect(normalizePageRotation(-90)).toBe(270);
        expect(normalizePageRotation(450)).toBe(90);
        expect(normalizePageRotation(-360)).toBe(0);
        expect(canonicalPointToDisplay(point, page, { scaledWidth: 600, scaledHeight: 800 }, 360))
            .toEqual(canonicalPointToDisplay(point, page, { scaledWidth: 600, scaledHeight: 800 }, 0));
        expect(canonicalPointToDisplay(point, page, viewport90, -270))
            .toEqual(canonicalPointToDisplay(point, page, viewport90, 90));
    });

    it("derives rotated viewport dimensions from the unrotated page size", () => {
        const page = { width: 612, height: 792 };
        expect(rotatedViewportSize(page, 0)).toEqual({ scaledWidth: 612, scaledHeight: 792 });
        expect(rotatedViewportSize(page, 90)).toEqual({ scaledWidth: 792, scaledHeight: 612 });
        expect(rotatedViewportSize(page, 180)).toEqual({ scaledWidth: 612, scaledHeight: 792 });
        expect(rotatedViewportSize(page, 270)).toEqual({ scaledWidth: 792, scaledHeight: 612 });
        expect(rotatedViewportSize(page, -90)).toEqual({ scaledWidth: 792, scaledHeight: 612 });
    });

    it("matches PDF.js viewport transforms with intrinsic page rotation, viewBox offsets and userUnit", () => {
        const PDF_TO_CSS_UNITS = 96 / 72;
        const pages = [
            { width: 600, height: 800, view: [0, 0, 600, 800] as [number, number, number, number], userUnit: 1, rotate: 0 },
            { width: 600, height: 800, view: [10, 20, 610, 820] as [number, number, number, number], userUnit: 1, rotate: 90 },
            { width: 800, height: 400, view: [0, 0, 800, 400] as [number, number, number, number], userUnit: 2, rotate: 180 },
            { width: 300, height: 300, view: [-50, -25, 250, 275] as [number, number, number, number], userUnit: 0.5, rotate: 270 },
        ];
        const canonicalPoints = [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
            { x: 0.2, y: 0.7 },
            { x: 0.75, y: 0.1 },
        ];

        for (const fixture of pages) {
            for (const userRotation of ROTATIONS) {
                const totalRotation = viewRotation(fixture, userRotation);
                const pageSize: PageSize = {
                    width: fixture.width * PDF_TO_CSS_UNITS * fixture.userUnit,
                    height: fixture.height * PDF_TO_CSS_UNITS * fixture.userUnit,
                };
                const viewport = rotatedViewportSize(pageSize, totalRotation);
                const oracle = pdfJsViewportOracle(fixture, PDF_TO_CSS_UNITS, totalRotation);

                expect(viewport.scaledWidth).toBeCloseTo(oracle.width, 8);
                expect(viewport.scaledHeight).toBeCloseTo(oracle.height, 8);

                for (const canonical of canonicalPoints) {
                    const display = canonicalPointToDisplay(canonical, pageSize, viewport, totalRotation);
                    const pdfPoint = canonicalToPdfPoint(canonical, fixture.view);
                    const expected = oracle.convertToViewportPoint(pdfPoint.x, pdfPoint.y);
                    expect(display.x).toBeCloseTo(expected.x, 6);
                    expect(display.y).toBeCloseTo(expected.y, 6);

                    const roundTrip = displayPointToCanonical(display, pageSize, viewport, totalRotation);
                    expect(roundTrip.x).toBeCloseTo(canonical.x, 10);
                    expect(roundTrip.y).toBeCloseTo(canonical.y, 10);
                }
            }
        }
    });

    it("keeps a canonical point rotation-independent when displayed under different rotations", () => {
        const page = { width: 600, height: 800 };
        const canonical = { x: 0.4, y: 0.6 };
        const displays = ROTATIONS.map((rotation) => {
            const viewport = rotatedViewport(page, rotation);
            return canonicalPointToDisplay(canonical, page, viewport, rotation);
        });
        // Same canonical point maps to different display coords per rotation, and
        // each inverse returns the logical canonical location.
        expect(new Set(displays.map((point) => `${point.x},${point.y}`)).size).toBe(4);
        ROTATIONS.forEach((rotation, index) => {
            const viewport = rotatedViewport(page, rotation);
            const back = displayPointToCanonical(displays[index], page, viewport, rotation);
            expect(back.x).toBeCloseTo(canonical.x, 10);
            expect(back.y).toBeCloseTo(canonical.y, 10);
        });
    });

    it("handles landscape, square and zero-scale degenerate dimensions safely", () => {
        const landscape = { width: 800, height: 400 };
        for (const rotation of ROTATIONS) {
            const viewport = rotatedViewport(landscape, rotation);
            const display = canonicalPointToDisplay({ x: 0.25, y: 0.75 }, landscape, viewport, rotation);
            const back = displayPointToCanonical(display, landscape, viewport, rotation);
            expect(back.x).toBeCloseTo(0.25, 10);
            expect(back.y).toBeCloseTo(0.75, 10);
        }
        const square = { width: 500, height: 500 };
        const squareDisplay = canonicalPointToDisplay({ x: 0.1, y: 0.9 }, square, { scaledWidth: 500, scaledHeight: 500 }, 90);
        expect(squareDisplay.x).toBeCloseTo(50, 10);
        expect(squareDisplay.y).toBeCloseTo(50, 10);
        // Non-positive dimensions should not produce NaN/Infinity.
        const degenerate = displayPointToCanonical({ x: 0, y: 0 }, { width: 1, height: 1 }, { scaledWidth: 0, scaledHeight: 0 }, 0);
        expect(Number.isFinite(degenerate.x)).toBe(true);
        expect(Number.isFinite(degenerate.y)).toBe(true);
    });

    it("clamps canonical payload points to the unit square", () => {
        expect(clampCanonicalPoint({ x: -0.2, y: 0.5 })).toEqual({ x: 0, y: 0.5 });
        expect(clampCanonicalPoint({ x: 0.5, y: 1.7 })).toEqual({ x: 0.5, y: 1 });
        expect(clampCanonicalPoint({ x: Number.NaN, y: 0.5 })).toEqual({ x: 0, y: 0.5 });
    });

    it("reads legacy folder drawing data unchanged and tolerates malformed records", () => {
        const legacy = JSON.parse("[{\"x\":10,\"y\":20},{\"x\":30,\"y\":40}]") as Point[];
        expect(legacy).toEqual([{ x: 10, y: 20 }, { x: 30, y: 40 }]);
        expect(parseLegacyPdfDrawingPoints(JSON.stringify(legacy))).toEqual(legacy);
        expect(parseLegacyPdfDrawingPoints("not-json")).toEqual([]);
        expect(parseLegacyPdfDrawingPoints("{}")).toEqual([]);
        expect(parseLegacyPdfDrawingPoints("[{\"x\":1,\"y\":2},null,{\"x\":\"3\",\"y\":4},{\"x\":5,\"y\":6}]"))
            .toEqual([{ x: 1, y: 2 }, { x: 5, y: 6 }]);
        expect(parseLegacyPdfDrawingPoints(undefined)).toEqual([]);
        expect(parseLegacyPdfDrawingPoints("")).toEqual([]);
    });

    it("maps legacy layer points to normalized page coordinates at the historical scale", () => {
        const drawingData = "[{\"x\":10,\"y\":20},{\"x\":30,\"y\":40}]";
        expect(legacyPdfDrawingToPagePoints(drawingData, 2, 600, 800)).toEqual([
            { x: 20 / 600, y: 40 / 800 },
            { x: 60 / 600, y: 80 / 800 },
        ]);
        expect(legacyPdfDrawingToPagePoints("bad", 2, 600, 800)).toEqual([]);
        expect(legacyPdfDrawingToPagePoints(drawingData, 1, 0, 0)).toEqual([
            { x: 10, y: 20 },
            { x: 30, y: 40 },
        ]);
    });
});

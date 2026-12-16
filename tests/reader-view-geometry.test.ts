import { describe, expect, it } from "vitest";
import {
    basePointToVisualPoint,
    baseRectToVisualRect,
    visualPointToBasePoint,
} from "../src/features/reader/lib/reader-view-geometry";

describe("reader view geometry", () => {
    it("converts iframe-local rects to visual viewport coordinates once", () => {
        expect(baseRectToVisualRect(
            { left: 10, top: 20, width: 100, height: 50 },
            { left: 100, top: 50 },
            1.5,
        )).toEqual({ left: 115, top: 80, width: 150, height: 75 });
        expect(baseRectToVisualRect(
            { left: 10, top: 20, width: 100, height: 50 },
            { left: 100, top: 50 },
            1,
        )).toEqual({ left: 110, top: 70, width: 100, height: 50 });
    });

    it("round-trips base and visual points at fractional scale", () => {
        const origin = { left: 120, top: 40 };
        const visual = basePointToVisualPoint({ x: 30, y: 20 }, origin, 1.25);
        expect(visual).toEqual({ x: 157.5, y: 65 });
        expect(visualPointToBasePoint(visual, origin, 1.25)).toEqual({ x: 30, y: 20 });
    });

    it("sanitizes invalid geometry and scales", () => {
        expect(baseRectToVisualRect(
            { left: Number.NaN, top: 10, width: -4, height: Number.POSITIVE_INFINITY },
            { left: Number.NaN, top: 5 },
            0,
        )).toEqual({ left: 0, top: 15, width: 0, height: 0 });
        expect(basePointToVisualPoint({ x: 5, y: 6 }, { left: 10, top: 20 }, 0)).toEqual({ x: 15, y: 26 });
        expect(visualPointToBasePoint({ x: 15, y: 26 }, { left: 10, top: 20 }, 0)).toEqual({ x: 5, y: 6 });
    });
});

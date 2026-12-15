import { describe, expect, it } from "vitest";
import {
    clampComicPagePoint,
    comicPointToPage,
    pagePointToComic,
} from "../src/features/reader/lib/comic-ink-coordinates";

describe("comic page ink coordinates", () => {
    it("normalizes points relative to the page image rect", () => {
        const rect = { left: 10, top: 20, width: 200, height: 300 };
        expect(comicPointToPage({ x: 110, y: 170 }, rect)).toEqual({ x: 0.5, y: 0.5 });
        expect(pagePointToComic({ x: 0.5, y: 0.5 }, rect)).toEqual({ x: 110, y: 170 });
    });

    it("round-trips page points across different image rects", () => {
        const rects = [
            { left: 0, top: 0, width: 400, height: 600 },
            { left: 12.5, top: 40, width: 1000, height: 1500 },
            { left: -30, top: -20, width: 250, height: 125 },
        ];
        const points = [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
            { x: 0.25, y: 0.75 },
            { x: 0.1234, y: 0.9876 },
        ];
        for (const rect of rects) {
            for (const normalized of points) {
                const display = pagePointToComic(normalized, rect);
                const back = comicPointToPage(display, rect);
                expect(back.x).toBeCloseTo(normalized.x, 10);
                expect(back.y).toBeCloseTo(normalized.y, 10);
            }
        }
    });

    it("preserves out-of-bounds ratios and clamps explicitly when requested", () => {
        const rect = { left: 10, top: 20, width: 200, height: 300 };
        expect(comicPointToPage({ x: -40, y: 620 }, rect)).toEqual({ x: -0.25, y: 2 });
        expect(clampComicPagePoint({ x: -0.25, y: 2 })).toEqual({ x: 0, y: 1 });
        expect(clampComicPagePoint({ x: Number.NaN, y: Number.POSITIVE_INFINITY }))
            .toEqual({ x: 0, y: 0 });
        expect(clampComicPagePoint({ x: 0.4, y: 0.6 })).toEqual({ x: 0.4, y: 0.6 });
    });

    it("guards zero, negative and non-finite dimensions and coordinates", () => {
        for (const rect of [
            { left: 0, top: 0, width: 0, height: 0 },
            { left: 10, top: 20, width: -200, height: -300 },
            { left: Number.NaN, top: Number.POSITIVE_INFINITY, width: Number.NaN, height: -1 },
        ]) {
            const normalized = comicPointToPage({ x: 110, y: 170 }, rect);
            expect(Number.isFinite(normalized.x)).toBe(true);
            expect(Number.isFinite(normalized.y)).toBe(true);
            const display = pagePointToComic({ x: 0.5, y: 0.5 }, rect);
            expect(Number.isFinite(display.x)).toBe(true);
            expect(Number.isFinite(display.y)).toBe(true);
        }

        const rect = { left: 10, top: 20, width: 200, height: 300 };
        const badPoint = comicPointToPage(
            { x: Number.NaN, y: Number.POSITIVE_INFINITY },
            rect,
        );
        expect(badPoint).toEqual({ x: 0, y: 0 });
        const badDisplay = pagePointToComic(
            { x: Number.NaN, y: Number.NEGATIVE_INFINITY },
            rect,
        );
        expect(badDisplay).toEqual({ x: 10, y: 20 });
        // Zero-size rects map normalized coordinates to the top-left corner.
        expect(pagePointToComic({ x: 0.5, y: 0.5 }, { left: 7, top: 9, width: 0, height: 0 }))
            .toEqual({ x: 7, y: 9 });
    });
});

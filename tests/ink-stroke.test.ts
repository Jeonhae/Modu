import { describe, expect, it } from "vitest";
import {
    MAX_POINTS,
    MIN_STROKE_LENGTH,
    SIMPLIFY_TOLERANCE,
    quantize,
    simplifyStroke,
    strokeWidthForLevel,
} from "../src/features/reader/lib/ink-stroke";

describe("ink stroke processing", () => {
    it("discards strokes shorter than ~2 CSS px", () => {
        expect(MIN_STROKE_LENGTH).toBe(2);
        expect(simplifyStroke([{ x: 0, y: 0 }, { x: 1, y: 0 }])).toEqual([]);
    });

    it("caps dense strokes at 1024 points without truncating shape abruptly", () => {
        const points = Array.from({ length: 3000 }, (_, i) => ({ x: i * 0.75, y: Math.sin(i) * 4 }));
        const out = simplifyStroke(points);
        expect(out.length).toBeGreaterThan(1);
        expect(out.length).toBeLessThanOrEqual(1024);
        expect(out.at(-1)!.x).toBeCloseTo(points.at(-1)!.x, 2);
    });

    it("maps width levels to scaled CSS px", () => {
        expect([1, 2, 3].map((level) => strokeWidthForLevel(level as 1 | 2 | 3, 1))).toEqual([1.5, 3, 5]);
        expect(strokeWidthForLevel(2, 2)).toBe(6);
    });

    it("exports the processing constants", () => {
        expect(SIMPLIFY_TOLERANCE).toBe(0.75);
        expect(MAX_POINTS).toBe(1024);
    });

    it("returns an empty stroke for empty, single-point, or invalid input", () => {
        expect(simplifyStroke([])).toEqual([]);
        expect(simplifyStroke([{ x: 5, y: 5 }])).toEqual([]);
        expect(simplifyStroke(null as unknown as Array<{ x: number; y: number }>)).toEqual([]);
        expect(simplifyStroke([null as unknown as { x: number; y: number }])).toEqual([]);
    });

    it("drops non-finite points and keeps the remaining finite path", () => {
        expect(simplifyStroke([
            { x: 0, y: 0 },
            { x: Number.NaN, y: 1 },
            { x: 4, y: 0 },
            { x: 4, y: Number.POSITIVE_INFINITY },
        ])).toEqual([{ x: 0, y: 0 }, { x: 4, y: 0 }]);
        expect(simplifyStroke([
            { x: Number.NaN, y: 0 },
            { x: 0, y: Number.NaN },
        ])).toEqual([]);
    });

    it("uses total path length, not endpoint distance", () => {
        expect(simplifyStroke([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([]);
        expect(simplifyStroke([{ x: 0, y: 0 }, { x: 1.999, y: 0 }])).toEqual([]);
        // Endpoints are only 1.5 apart, but the polyline covers 4.5 CSS px.
        const loop = [{ x: 0, y: 0 }, { x: 1.5, y: 0 }, { x: 3, y: 0 }, { x: 1.5, y: 0 }];
        const out = simplifyStroke(loop);
        expect(out[0]).toEqual(loop[0]);
        expect(out.at(-1)).toEqual(loop.at(-1));
        expect(out.length).toBeGreaterThanOrEqual(2);
        // Exactly 2 CSS px is kept.
        expect(simplifyStroke([{ x: 0, y: 0 }, { x: 2, y: 0 }])).toEqual([
            { x: 0, y: 0 },
            { x: 2, y: 0 },
        ]);
    });

    it("discards strokes made only of duplicate points", () => {
        expect(simplifyStroke([
            { x: 3, y: 3 },
            { x: 3, y: 3 },
            { x: 3, y: 3 },
        ])).toEqual([]);
        expect(simplifyStroke([
            { x: 0, y: 0 },
            { x: 0, y: 0 },
            { x: 5, y: 0 },
            { x: 5, y: 0 },
        ])).toEqual([{ x: 0, y: 0 }, { x: 5, y: 0 }]);
    });

    it("removes collinear and sub-tolerance points while keeping sharp corners", () => {
        const collinear = Array.from({ length: 20 }, (_, i) => ({ x: i * 3, y: i * 3 }));
        expect(simplifyStroke(collinear)).toEqual([
            { x: 0, y: 0 },
            collinear[collinear.length - 1],
        ]);

        // A 0.7 px deviation is under the 0.75 px tolerance; 0.8 px is kept.
        expect(simplifyStroke([
            { x: 0, y: 0 },
            { x: 10, y: 0.7 },
            { x: 20, y: 0 },
        ])).toEqual([{ x: 0, y: 0 }, { x: 20, y: 0 }]);
        expect(simplifyStroke([
            { x: 0, y: 0 },
            { x: 10, y: 0.8 },
            { x: 20, y: 0 },
        ])).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0.8 }, { x: 20, y: 0 }]);

        expect(simplifyStroke([
            { x: 0, y: 0 },
            { x: 1, y: 0 },
            { x: 10, y: 0 },
            { x: 10, y: 10 },
            { x: 10, y: 20 },
        ])).toEqual([
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 10, y: 20 },
        ]);
    });

    it("preserves endpoints and does not mutate the input", () => {
        const input = [
            Object.freeze({ x: 1, y: 2 }),
            Object.freeze({ x: 4, y: 6 }),
            Object.freeze({ x: 8, y: 2 }),
            Object.freeze({ x: 12, y: 2 }),
        ];
        const snapshot = JSON.parse(JSON.stringify(input));
        const out = simplifyStroke(input);

        expect(out[0]).toEqual(input[0]);
        expect(out.at(-1)).toEqual(input.at(-1));
        expect(input).toEqual(snapshot);
        expect(out).not.toBe(input);
        expect(out[0]).not.toBe(input[0]);
        expect(out.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    });

    it("keeps up to 1024 genuine corners unchanged and simplifies beyond that", () => {
        // Large enough amplitude that every corner exceeds the tolerance.
        const sawtooth = (count: number) => Array.from({ length: count }, (_, i) => ({
            x: i * 10,
            y: i % 2 === 0 ? 0 : 4,
        }));

        const exact = sawtooth(MAX_POINTS);
        const kept = simplifyStroke(exact);
        expect(kept).toEqual(exact);

        const over = sawtooth(MAX_POINTS + 1);
        const capped = simplifyStroke(over);
        expect(capped.length).toBeLessThanOrEqual(MAX_POINTS);
        expect(capped.length).toBeGreaterThan(1);
        expect(capped[0]).toEqual(over[0]);
        expect(capped.at(-1)).toEqual(over[over.length - 1]);
    });

    it("preserves dense zigzag endpoints when capping", () => {
        const points = Array.from({ length: 5000 }, (_, i) => ({
            x: i * 0.5,
            y: i % 2 === 0 ? -8 : 8,
        }));
        const out = simplifyStroke(points);
        expect(out.length).toBeGreaterThan(1);
        expect(out.length).toBeLessThanOrEqual(MAX_POINTS);
        expect(out[0]).toEqual(points[0]);
        expect(out.at(-1)).toEqual(points[points.length - 1]);
    });

    it("guards invalid width scales and levels", () => {
        expect(strokeWidthForLevel(1, 0)).toBe(0);
        expect(strokeWidthForLevel(3, -2)).toBe(0);
        expect(strokeWidthForLevel(2, Number.NaN)).toBe(0);
        expect(strokeWidthForLevel(2, Number.POSITIVE_INFINITY)).toBe(0);
        expect(strokeWidthForLevel(9 as unknown as 1 | 2 | 3, 1)).toBe(0);
    });

    it("quantizes values to two decimals and maps non-finite input to zero", () => {
        expect(quantize(12.3456)).toBe(12.35);
        expect(quantize(-12.3456)).toBe(-12.35);
        expect(quantize(2)).toBe(2);
        expect(quantize(0.004)).toBe(0);
        expect(quantize(1e-9)).toBe(0);
        expect(Object.is(quantize(-0.004), 0)).toBe(true);
        expect(quantize(Number.NaN)).toBe(0);
        expect(quantize(Number.POSITIVE_INFINITY)).toBe(0);
        expect(quantize(Number.NEGATIVE_INFINITY)).toBe(0);
    });
});

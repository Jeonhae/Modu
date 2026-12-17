import { describe, expect, it } from "vitest";
import {
    DEFAULT_VIEW_SCALE,
    clampPanOffset,
    computePanBounds,
    formatStageTransform,
    normalizeViewScale,
    preserveFocalPan,
    resolveEraserTolerance,
    resolveKeyboardPanStep,
    resolveSafeDimension,
    resolveScaledFootprint,
    resolveViewScale,
} from "../src/features/reader/lib/reader-view-scale";

describe("reader view scale", () => {
    it("resolves and sanitizes persisted zoom percent", () => {
        expect(resolveViewScale(150)).toBe(1.5);
        expect(resolveViewScale(50)).toBe(0.5);
        expect(resolveViewScale(33.33333)).toBe(0.3333);
        expect(resolveViewScale(undefined)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(null)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(0)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(-50)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(Number.NaN)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(Number.POSITIVE_INFINITY)).toBe(DEFAULT_VIEW_SCALE);
    });

    it("normalizes already-multiplied engine zoom levels", () => {
        expect(normalizeViewScale(1.5)).toBe(1.5);
        expect(normalizeViewScale(0.5)).toBe(0.5);
        expect(normalizeViewScale(Number.NaN)).toBe(DEFAULT_VIEW_SCALE);
        expect(normalizeViewScale(-1)).toBe(DEFAULT_VIEW_SCALE);
    });

    it("formats identity versus scaled stage transforms", () => {
        expect(formatStageTransform(1)).toBe("none");
        expect(formatStageTransform(1.5)).toBe("scale(1.5)");
        expect(formatStageTransform(0.5)).toBe("scale(0.5)");
        expect(formatStageTransform(0)).toBe("none");
        expect(formatStageTransform(Number.NaN)).toBe("none");
    });

    it("computes finite scaled footprints and pan bounds", () => {
        expect(resolveScaledFootprint(1000, 500, 1.5)).toEqual({ width: 1500, height: 750 });
        expect(resolveScaledFootprint(0, 0, 1.5)).toEqual({ width: 0, height: 0 });
        expect(resolveScaledFootprint(Number.NaN, -1, 2)).toEqual({ width: 0, height: 0 });
        expect(computePanBounds(1000, 1000, 500, 400, 1.5)).toEqual({ maxX: 1000, maxY: 1100 });
        expect(computePanBounds(400, 300, 500, 400, 1.5)).toEqual({ maxX: 100, maxY: 50 });
        expect(computePanBounds(200, 100, 500, 400, 1)).toEqual({ maxX: 0, maxY: 0 });
        expect(computePanBounds(100, 100, Number.NaN, Number.NaN, 1)).toEqual({ maxX: 100, maxY: 100 });
    });

    it("guards scaled footprints and pan bounds against finite multiplication overflow", () => {
        expect(resolveScaledFootprint(Number.MAX_VALUE, Number.MAX_VALUE, 1.5)).toEqual({
            width: Number.MAX_VALUE,
            height: Number.MAX_VALUE,
        });
        expect(resolveScaledFootprint(Number.MAX_VALUE, 10, 1)).toEqual({
            width: Number.MAX_VALUE,
            height: 10,
        });
        const bounds = computePanBounds(
            Number.MAX_VALUE,
            Number.MAX_VALUE,
            500,
            400,
            1.5,
        );
        expect(bounds.maxX).toBe(Number.MAX_VALUE);
        expect(bounds.maxY).toBe(Number.MAX_VALUE);
        expect(Number.isFinite(bounds.maxX)).toBe(true);
        expect(Number.isFinite(bounds.maxY)).toBe(true);
    });

    it("clamps pan offsets to valid finite bounds", () => {
        expect(clampPanOffset(-10, 100)).toBe(0);
        expect(clampPanOffset(50, 100)).toBe(50);
        expect(clampPanOffset(150, 100)).toBe(100);
        expect(clampPanOffset(Number.NaN, 100)).toBe(0);
        expect(clampPanOffset(10, Number.NaN)).toBe(0);
    });

    it("preserves the content under a focal point after scale changes", () => {
        expect(preserveFocalPan({
            focalX: 250, focalY: 200, oldScale: 1, newScale: 2,
            oldPanX: 0, oldPanY: 0, baseWidth: 1000, baseHeight: 1000,
            viewportWidth: 500, viewportHeight: 400,
        })).toEqual({ panX: 250, panY: 200 });

        expect(preserveFocalPan({
            focalX: 0, focalY: 0, oldScale: 2, newScale: 1,
            oldPanX: 1500, oldPanY: 1600, baseWidth: 1000, baseHeight: 1000,
            viewportWidth: 500, viewportHeight: 400,
        })).toEqual({ panX: 500, panY: 600 });

        expect(preserveFocalPan({
            focalX: 0, focalY: 0, oldScale: 1, newScale: 2,
            oldPanX: 999999, oldPanY: -999999, baseWidth: 1000, baseHeight: 1000,
            viewportWidth: 500, viewportHeight: 400,
        })).toEqual({ panX: 1500, panY: 0 });
    });

    it("computes bounded keyboard pan steps and screen-constant eraser tolerance", () => {
        expect(resolveKeyboardPanStep(800)).toBe(80);
        expect(resolveKeyboardPanStep(120)).toBe(24);
        expect(resolveKeyboardPanStep(0)).toBe(24);
        expect(resolveKeyboardPanStep(Number.NaN)).toBe(24);
        expect(resolveEraserTolerance(12, 1)).toBe(12);
        expect(resolveEraserTolerance(12, 1.5)).toBe(8);
        expect(resolveEraserTolerance(12, 2)).toBe(6);
        expect(resolveEraserTolerance(12, 0)).toBe(12);
        expect(resolveEraserTolerance(Number.NaN, 1.5)).toBe(8);
    });

    it("keeps zero or invalid dimensions safe for empty/failed sections", () => {
        expect(resolveSafeDimension(360, 1)).toBe(360);
        expect(resolveSafeDimension(0, 1)).toBe(1);
        expect(resolveSafeDimension(-5, 1)).toBe(1);
        expect(resolveSafeDimension(Number.NaN, 1)).toBe(1);
        expect(resolveSafeDimension(Number.POSITIVE_INFINITY, 1)).toBe(1);
    });
});

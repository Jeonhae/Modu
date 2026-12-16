import { describe, expect, it } from "vitest";
import {
    computeInkOverlayOffset,
    inkOverlayContextFor,
} from "../src/features/reader/engines/foliate-ink-core";

describe("scaled reflow overlay coordinates", () => {
    it("normalizes transformed frame/overlay rects into overlay-local base coordinates", () => {
        expect(computeInkOverlayOffset({
            frameRect: { left: 150, top: 75 },
            overlayRect: { left: 100, top: 50 },
            viewScale: 1.5,
        })).toEqual({ dx: 33.333333333333336, dy: 16.666666666666668 });
    });

    it("keeps scale-one offsets identical to legacy behavior", () => {
        expect(computeInkOverlayOffset({
            frameRect: { left: 30, top: 40 },
            overlayRect: { left: 10, top: 5 },
        })).toEqual({ dx: 20, dy: 35 });
    });

    it("defaults and sanitizes overlay context view scale", () => {
        expect(inkOverlayContextFor(null, null)).toMatchObject({ viewScale: 1 });
        expect(inkOverlayContextFor(null, null, 1.5)).toMatchObject({ viewScale: 1.5 });
        for (const invalid of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(inkOverlayContextFor(null, null, invalid)).toMatchObject({ viewScale: 1 });
            expect(computeInkOverlayOffset({
                frameRect: { left: 30, top: 40 },
                overlayRect: { left: 10, top: 5 },
                viewScale: invalid,
            })).toEqual({ dx: 20, dy: 35 });
        }
    });
});

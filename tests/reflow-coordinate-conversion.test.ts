import { describe, expect, it } from "vitest";
import { computeInkOverlayOffset } from "../src/features/reader/engines/foliate-ink-core";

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
});

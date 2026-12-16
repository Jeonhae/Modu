import { describe, expect, it } from "vitest";
import {
    clampPanOffset,
    computePanBounds,
    preserveFocalPan,
    resolveKeyboardPanStep,
} from "../src/features/reader/lib/reader-view-scale";

describe("reflow Paged panning math", () => {
    it("bounds pan offsets by scaled logical footprint", () => {
        expect(computePanBounds(800, 600, 800, 600, 1.5)).toEqual({ maxX: 400, maxY: 300 });
        expect(clampPanOffset(500, 400)).toBe(400);
        expect(clampPanOffset(-1, 400)).toBe(0);
    });

    it("keeps focal content stable across scale transitions", () => {
        expect(preserveFocalPan({
            focalX: 400, focalY: 300, oldScale: 1, newScale: 1.5,
            oldPanX: 0, oldPanY: 0, baseWidth: 800, baseHeight: 600,
            viewportWidth: 800, viewportHeight: 600,
        })).toEqual({ panX: 200, panY: 150 });
        expect(resolveKeyboardPanStep(800)).toBe(80);
    });
});

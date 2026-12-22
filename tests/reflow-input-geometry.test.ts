import { describe, expect, it } from "vitest";
import {
    createReflowContentGeometry,
    isClientPointInsideGeometry,
    mapClientPointToSection,
} from "../src/features/reader/lib/reflow-input-geometry";

describe("reflow input geometry", () => {
    it("maps parent client coordinates through measured frame scale", () => {
        const geometry = createReflowContentGeometry({
            clientRect: { left: 100, top: 50, width: 600, height: 900 },
            sectionWidth: 400,
            sectionHeight: 600,
        });
        expect(geometry).toEqual({
            left: 100,
            top: 50,
            width: 600,
            height: 900,
            sectionWidth: 400,
            sectionHeight: 600,
            scale: 1.5,
        });
        expect(mapClientPointToSection(geometry!, 250, 200)).toEqual({ x: 100, y: 100 });
        expect(mapClientPointToSection(geometry!, 100, 50)).toEqual({ x: 0, y: 0 });
        expect(isClientPointInsideGeometry(geometry!, 100, 50)).toBe(true);
        expect(isClientPointInsideGeometry(geometry!, 99, 50)).toBe(false);
        expect(isClientPointInsideGeometry(geometry!, 700, 50)).toBe(false);
        expect(isClientPointInsideGeometry(geometry!, 100, 950)).toBe(false);
    });

    it("rejects malformed or non-positive geometry", () => {
        expect(createReflowContentGeometry({
            clientRect: { left: 0, top: 0, width: 0, height: 600 },
            sectionWidth: 400,
            sectionHeight: 600,
            fallbackScale: 1,
        })).toBeNull();
        expect(createReflowContentGeometry({
            clientRect: { left: 0, top: 0, width: 400, height: -1 },
            sectionWidth: 400,
            sectionHeight: 600,
        })).toBeNull();
        expect(createReflowContentGeometry({
            clientRect: { left: Number.NaN, top: 0, width: 400, height: 600 },
            sectionWidth: 400,
            sectionHeight: 600,
        })).toBeNull();
        expect(createReflowContentGeometry({
            clientRect: { left: 0, top: 0, width: 400, height: 600 },
            sectionWidth: 0,
            sectionHeight: 600,
        })).toBeNull();
        expect(createReflowContentGeometry({
            clientRect: { left: 0, top: 0, width: 400, height: 600 },
            sectionWidth: Number.POSITIVE_INFINITY,
            sectionHeight: 600,
        })).toBeNull();
        expect(createReflowContentGeometry({
            clientRect: { left: 0, top: 0, width: 400, height: 600 },
            sectionWidth: 400,
            sectionHeight: 0,
        })).toBeNull();
        expect(createReflowContentGeometry({
            clientRect: null as unknown as { left: number; top: number; width: number; height: number },
            sectionWidth: 400,
            sectionHeight: 600,
        })).toBeNull();
        expect(mapClientPointToSection(null, 10, 10)).toBeNull();
        expect(isClientPointInsideGeometry(null, 10, 10)).toBe(false);
    });

    it("falls back to a finite positive scale and rejects non-finite client points", () => {
        const geometry = createReflowContentGeometry({
            clientRect: { left: 10, top: 20, width: 400, height: 600 },
            sectionWidth: Number.MIN_VALUE,
            sectionHeight: 600,
            fallbackScale: 2,
        });
        expect(geometry?.scale).toBe(2);
        expect(mapClientPointToSection(geometry, 30, 60)).toEqual({ x: 10, y: 20 });
        const defaulted = createReflowContentGeometry({
            clientRect: { left: 10, top: 20, width: 400, height: 600 },
            sectionWidth: Number.MIN_VALUE,
            sectionHeight: 600,
            fallbackScale: Number.NaN,
        });
        expect(defaulted?.scale).toBe(1);
        expect(mapClientPointToSection(geometry, Number.NaN, 60)).toBeNull();
        expect(mapClientPointToSection(geometry, 30, Number.POSITIVE_INFINITY)).toBeNull();
        expect(isClientPointInsideGeometry(geometry, Number.NaN, 60)).toBe(false);
    });
});

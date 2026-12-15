// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Overlayer } from "../src/features/reader/foliate-js-runtime/overlayer.js";

type Point = { x: number; y: number };
type InkEntry = { points: Point[]; color: string; width: number };

type InkOverlayer = Overlayer & {
    element: SVGSVGElement;
    addInk(key: string, points: unknown, color: string, width: number): void;
    removeInk(key: string): void;
    clearInk(): void;
    redrawInk(resolve?: (key: string, entry: InkEntry) => unknown): void;
    setSelection(
        getRects: () => Array<{ left: number; top: number; width: number; height: number }>,
        color: string,
    ): void;
};

const makeOverlayer = () => new Overlayer() as InkOverlayer;
const inkPaths = (overlayer: InkOverlayer) =>
    Array.from(overlayer.element.querySelectorAll<SVGPathElement>("[data-ink-id]"));
const rectRange = (rect: { left: number; top: number; right: number; bottom: number }) => ({
    getClientRects: () => [{
        ...rect,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
    }],
});

describe("Overlayer ink layer", () => {
    it("adds and removes ink paths without registering them in range hitTest map", () => {
        const overlayer = makeOverlayer();
        expect(typeof overlayer.addInk).toBe("function");
        overlayer.addInk("ink-1", [{ x: 1, y: 1 }, { x: 5, y: 5 }], "blue", 3);
        expect(overlayer.hitTest({ x: 3, y: 3 })).toEqual([]);
        overlayer.removeInk("ink-1");
        expect(overlayer.element.querySelectorAll("[data-ink-id]").length).toBe(0);
    });

    it("adds multiple styled ink paths in a pointer-events-free group", () => {
        const overlayer = makeOverlayer();
        overlayer.addInk("ink-1", [{ x: 1, y: 2 }, { x: 3, y: 4 }], "blue", 3);
        overlayer.addInk("ink-2", [{ x: 5, y: 6 }, { x: 7, y: 8 }, { x: 9, y: 10 }], "#c6f135", 5);

        const paths = inkPaths(overlayer);
        expect(paths).toHaveLength(2);

        const first = paths[0];
        expect(first.getAttribute("data-ink-id")).toBe("ink-1");
        expect(first.getAttribute("d")).toBe("M 1 2 L 3 4");
        expect(first.getAttribute("fill")).toBe("none");
        expect(first.getAttribute("stroke")).toBe("blue");
        expect(first.getAttribute("stroke-width")).toBe("3");
        expect(first.getAttribute("stroke-linecap")).toBe("round");
        expect(first.getAttribute("stroke-linejoin")).toBe("round");

        const second = paths[1];
        expect(second.getAttribute("data-ink-id")).toBe("ink-2");
        expect(second.getAttribute("d")).toBe("M 5 6 L 7 8 L 9 10");
        expect(second.getAttribute("stroke")).toBe("#c6f135");
        expect(second.getAttribute("stroke-width")).toBe("5");

        const group = overlayer.element.querySelector<SVGGElement>("[data-ink-layer]");
        expect(group).not.toBeNull();
        expect(group?.getAttribute("pointer-events")).toBe("none");
        expect(group?.style.pointerEvents).toBe("none");
        expect(group?.querySelectorAll("[data-ink-id]")).toHaveLength(2);
    });

    it("replaces an existing stroke when adding the same key again", () => {
        const overlayer = makeOverlayer();
        overlayer.addInk("same", [{ x: 0, y: 0 }, { x: 1, y: 1 }], "red", 2);
        overlayer.addInk("same", [{ x: 2, y: 3 }, { x: 4, y: 5 }], "green", 4);

        const paths = inkPaths(overlayer);
        expect(paths).toHaveLength(1);
        expect(paths[0].getAttribute("d")).toBe("M 2 3 L 4 5");
        expect(paths[0].getAttribute("stroke")).toBe("green");
        expect(paths[0].getAttribute("stroke-width")).toBe("4");
    });

    it("removes missing keys safely and clears every ink path", () => {
        const overlayer = makeOverlayer();
        overlayer.addInk("ink-1", [{ x: 1, y: 1 }, { x: 2, y: 2 }], "blue", 3);
        overlayer.addInk("ink-2", [{ x: 3, y: 3 }, { x: 4, y: 4 }], "red", 2);

        expect(() => overlayer.removeInk("missing")).not.toThrow();
        expect(inkPaths(overlayer)).toHaveLength(2);

        overlayer.clearInk();
        expect(inkPaths(overlayer)).toHaveLength(0);
        expect(overlayer.element.querySelectorAll("[data-ink-layer]")).toHaveLength(1);

        overlayer.addInk("ink-3", [{ x: 5, y: 5 }, { x: 6, y: 6 }], "blue", 3);
        expect(inkPaths(overlayer)).toHaveLength(1);
    });

    it("skips malformed points and removes a replaced stroke that becomes invalid", () => {
        const overlayer = makeOverlayer();
        expect(() => {
            overlayer.addInk("empty", [], "blue", 3);
            overlayer.addInk("single", [{ x: 1, y: 2 }], "blue", 3);
            overlayer.addInk("not-array", "nope", "blue", 3);
            overlayer.addInk("all-bad", [null, { x: Number.NaN, y: 2 }, { x: 1, y: Infinity }], "blue", 3);
            overlayer.addInk("mixed", [
                { x: 1, y: 2 },
                null,
                { x: Number.NaN, y: 3 },
                { x: 4, y: 5 },
                { x: "6", y: 7 },
            ], "blue", 3);
        }).not.toThrow();
        const paths = inkPaths(overlayer);
        expect(paths).toHaveLength(1);
        expect(paths[0].getAttribute("data-ink-id")).toBe("mixed");
        expect(paths[0].getAttribute("d")).toBe("M 1 2 L 4 5");

        overlayer.addInk("mixed", [{ x: 9, y: 9 }], "blue", 3);
        expect(inkPaths(overlayer)).toHaveLength(0);
    });

    it("redraws stored ink points and lets a resolver recompute or drop strokes", () => {
        const overlayer = makeOverlayer();
        overlayer.addInk("a", [{ x: 1, y: 1 }, { x: 2, y: 2 }], "blue", 3);
        overlayer.addInk("b", [{ x: 3, y: 3 }, { x: 4, y: 4 }], "red", 2);

        const first = inkPaths(overlayer)[0];
        first.setAttribute("d", "stale");
        overlayer.redrawInk();
        expect(inkPaths(overlayer)[0]).toBe(first);
        expect(first.getAttribute("d")).toBe("M 1 1 L 2 2");

        const seen: Array<{ key: string; entry: InkEntry }> = [];
        overlayer.redrawInk((key, entry) => {
            seen.push({ key, entry });
            if (key === "a") return [{ x: 10, y: 11 }, { x: 12, y: 13 }];
            return null;
        });
        expect(seen).toHaveLength(2);
        expect(seen.find((item) => item.key === "a")?.entry).toEqual({
            points: [{ x: 1, y: 1 }, { x: 2, y: 2 }],
            color: "blue",
            width: 3,
        });
        expect(inkPaths(overlayer)).toHaveLength(1);
        expect(inkPaths(overlayer)[0].getAttribute("data-ink-id")).toBe("a");
        expect(inkPaths(overlayer)[0].getAttribute("d")).toBe("M 10 11 L 12 13");
        expect(inkPaths(overlayer)[0].getAttribute("stroke")).toBe("blue");

        // Recomputed points are stored for the next plain redraw.
        overlayer.redrawInk();
        expect(inkPaths(overlayer)[0].getAttribute("d")).toBe("M 10 11 L 12 13");

        // A resolver returning malformed points drops that stroke.
        overlayer.redrawInk(() => [{ x: 1, y: 1 }]);
        expect(inkPaths(overlayer)).toHaveLength(0);
    });

    it("keeps ink out of range hitTest and preserves highlights and selection through redraw", () => {
        const overlayer = makeOverlayer();
        const range = rectRange({ left: 0, top: 0, right: 20, bottom: 20 });
        overlayer.add("hl-1", range, Overlayer.highlight, { color: "yellow" });
        overlayer.addInk("ink-1", [{ x: 1, y: 1 }, { x: 8, y: 8 }], "blue", 3);

        expect(overlayer.hitTest({ x: 5, y: 5 })).toEqual(["hl-1", range]);
        expect(overlayer.element.querySelectorAll("[data-highlight]")).toHaveLength(1);

        overlayer.setSelection(() => [{ left: 2, top: 2, width: 10, height: 8 }], "red");
        overlayer.redraw();

        expect(inkPaths(overlayer)).toHaveLength(1);
        expect(overlayer.element.querySelectorAll("[data-highlight]")).toHaveLength(1);
        expect(overlayer.element.querySelectorAll("[data-selection]")).toHaveLength(1);
        expect(overlayer.hitTest({ x: 5, y: 5 })).toEqual(["hl-1", range]);

        const underline = Overlayer.underline(
            [{ left: 0, top: 0, right: 20, bottom: 20, width: 20, height: 20 } as DOMRect],
            { color: "red", width: 2 },
        );
        expect(underline.getAttribute("fill")).toBe("red");
        expect(underline.querySelectorAll("rect")).toHaveLength(1);
    });

    it("paints highlights below ink and active selection above ink across addInk, selection, and redraw", () => {
        const overlayer = makeOverlayer();
        const group = () => overlayer.element.querySelector<SVGGElement>("[data-ink-layer]")!;
        const highlights = () =>
            Array.from(overlayer.element.querySelectorAll<SVGGElement>("[data-highlight]"));
        const selection = () =>
            overlayer.element.querySelector<SVGGElement>("[data-selection]");

        const assertOrder = () => {
            const children = Array.from(overlayer.element.children);
            const groupIndex = children.indexOf(group());
            expect(groupIndex).toBeGreaterThan(-1);
            const ranges = highlights();
            expect(ranges.length).toBeGreaterThan(0);
            for (const range of ranges) {
                expect(children.indexOf(range)).toBeGreaterThan(-1);
                expect(children.indexOf(range)).toBeLessThan(groupIndex);
            }
            const selected = selection();
            expect(selected).not.toBeNull();
            expect(children.indexOf(selected!)).toBeGreaterThan(groupIndex);
        };

        overlayer.add("hl-1", rectRange({ left: 0, top: 0, right: 20, bottom: 20 }), Overlayer.highlight, { color: "yellow" });
        overlayer.setSelection(() => [{ left: 2, top: 2, width: 10, height: 8 }], "red");
        assertOrder();

        overlayer.addInk("ink-1", [{ x: 1, y: 1 }, { x: 8, y: 8 }], "blue", 3);
        assertOrder();

        // A highlight added after ink still inserts below the ink layer.
        overlayer.add("hl-2", rectRange({ left: 25, top: 0, right: 40, bottom: 20 }), Overlayer.highlight, { color: "green" });
        expect(highlights()).toHaveLength(2);
        assertOrder();

        overlayer.addInk("ink-2", [{ x: 3, y: 3 }, { x: 6, y: 6 }], "red", 2);
        overlayer.setSelection(() => [{ left: 5, top: 5, width: 4, height: 4 }], "blue");
        assertOrder();

        overlayer.redraw();
        expect(inkPaths(overlayer)).toHaveLength(2);
        assertOrder();

        overlayer.redrawInk();
        assertOrder();
    });

    it("paints search overlays above ink and below active selection before and after redraw/redrawInk", () => {
        const overlayer = makeOverlayer();
        const group = () => overlayer.element.querySelector<SVGGElement>("[data-ink-layer]")!;
        const searches = () =>
            Array.from(overlayer.element.children).filter((el) => el.getAttribute("stroke") === "orange");
        const highlight = () => overlayer.element.querySelector<SVGGElement>("[data-highlight]")!;
        const selection = () => overlayer.element.querySelector<SVGGElement>("[data-selection]")!;

        const assertOrder = () => {
            const children = Array.from(overlayer.element.children);
            const groupIndex = children.indexOf(group());
            const selectionIndex = children.indexOf(selection());
            expect(children.indexOf(highlight())).toBeGreaterThan(-1);
            expect(children.indexOf(highlight())).toBeLessThan(groupIndex);
            expect(searches().length).toBeGreaterThan(0);
            for (const search of searches()) {
                const searchIndex = children.indexOf(search);
                expect(searchIndex).toBeGreaterThan(groupIndex);
                expect(searchIndex).toBeLessThan(selectionIndex);
            }
            expect(selectionIndex).toBeGreaterThan(groupIndex);
        };

        overlayer.add("foliate-search:/6/2", rectRange({ left: 0, top: 0, right: 10, bottom: 10 }), Overlayer.outline, { color: "orange" });
        overlayer.add("hl-1", rectRange({ left: 15, top: 0, right: 25, bottom: 10 }), Overlayer.highlight, { color: "yellow" });
        overlayer.addInk("ink-1", [{ x: 1, y: 1 }, { x: 8, y: 8 }], "blue", 3);
        overlayer.setSelection(() => [{ left: 2, top: 2, width: 10, height: 8 }], "red");
        assertOrder();

        // Search added while selection is active must insert below selection.
        overlayer.add("foliate-search:/6/4", rectRange({ left: 30, top: 0, right: 40, bottom: 10 }), Overlayer.outline, { color: "orange" });
        expect(searches()).toHaveLength(2);
        assertOrder();

        overlayer.redraw();
        expect(searches()).toHaveLength(2);
        assertOrder();

        overlayer.add("foliate-search:/6/6", rectRange({ left: 45, top: 0, right: 55, bottom: 10 }), Overlayer.outline, { color: "orange" });
        expect(searches()).toHaveLength(3);
        assertOrder();

        overlayer.addInk("ink-2", [{ x: 3, y: 3 }, { x: 6, y: 6 }], "red", 2);
        assertOrder();

        overlayer.redrawInk();
        assertOrder();
    });
});

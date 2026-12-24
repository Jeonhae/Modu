// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
    ReflowInputBridge,
    type ReflowContentLayer,
    type ReflowPointTarget,
    type ReflowRendererLike,
} from "../src/features/reader/engines/reflow-input-bridge";
import type { ReflowInputCursor } from "../src/features/reader/engines/reflow-input-surface";
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";

function makeLayer(doc: Document, overlayer?: any): ReflowContentLayer {
    return {
        mount: document.createElement("div"),
        frame: document.createElement("iframe"),
        doc,
        index: 0,
        overlayer,
    };
}

function defineRect(element: Element, left: number, top: number, width: number, height: number): void {
    Object.defineProperty(element, "getBoundingClientRect", {
        configurable: true,
        value: () => new DOMRect(left, top, width, height),
    });
}

function defineSize(element: Element, width: number, height: number): void {
    Object.defineProperty(element, "clientWidth", { configurable: true, value: width });
    Object.defineProperty(element, "clientHeight", { configurable: true, value: height });
}

describe("reflow input bridge", () => {
    it("maps parent points and resolves interactive targets and cursor", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const link = doc.createElement("a");
        link.href = "/chapter";
        link.textContent = "link";
        doc.body.append(link);
        const frame = document.createElement("iframe");
        defineRect(frame, 100, 50, 600, 900);
        defineSize(frame, 400, 600);
        const mount = document.createElement("div");
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => ({ mount, frame, doc, index: 0 }),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1.5,
        });
        expect(bridge.sync()).toBe(true);
        expect(bridge.mapClientPoint(250, 200)).toEqual({
            layer: expect.objectContaining({ index: 0 }),
            point: { x: 100, y: 100 },
        });
        doc.elementFromPoint = vi.fn(() => link);
        const target = bridge.resolvePointTarget({ x: 100, y: 100 });
        expect(target).toMatchObject({ kind: "interactive", element: link });
        expect(bridge.getCursorForTarget(target)).toBe("pointer");
    });

    it("uses mount dimensions when frame dimensions are unavailable", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const frame = document.createElement("iframe");
        defineRect(frame, 10, 20, 600, 900);
        defineSize(frame, 0, 0);
        const mount = document.createElement("div");
        defineSize(mount, 400, 600);
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => ({ mount, frame, doc, index: 0 }),
                getScrollHost: () => null,
            }),
            getViewScale: () => 2,
        });
        expect(bridge.sync()).toBe(true);
        expect(bridge.getGeometry()).toMatchObject({
            left: 10,
            top: 20,
            sectionWidth: 400,
            sectionHeight: 600,
            scale: 1.5,
        });
        expect(bridge.mapClientPoint(160, 170)).toMatchObject({ point: { x: 100, y: 100 } });
    });

    it("refreshes geometry on every sync even when layer identity is unchanged", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const frame = document.createElement("iframe");
        defineRect(frame, 100, 50, 600, 900);
        defineSize(frame, 400, 600);
        const layer: ReflowContentLayer = {
            mount: document.createElement("div"),
            frame,
            doc,
            index: 0,
        };
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({ getContentLayer: () => layer }),
            getViewScale: () => 1,
        });
        expect(bridge.sync()).toBe(true);
        const version = bridge.getLayerVersion();
        expect(bridge.mapClientPoint(250, 200)).toEqual({ layer, point: { x: 100, y: 100 } });

        // Zoom changes the frame rect while the cached layer snapshot stays the same object.
        defineRect(frame, 0, 100, 800, 1200);
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayerVersion()).toBe(version);
        expect(bridge.getGeometry()).toMatchObject({
            left: 0,
            top: 100,
            width: 800,
            height: 1200,
            scale: 2,
        });
        expect(bridge.mapClientPoint(200, 300)).toEqual({ layer, point: { x: 100, y: 100 } });

        // Scroll/page transforms move the rect without invalidating the layer snapshot.
        defineRect(frame, -200, -300, 800, 1200);
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayerVersion()).toBe(version);
        expect(bridge.mapClientPoint(0, -100)).toEqual({ layer, point: { x: 100, y: 100 } });
    });

    it("recomputes geometry after an initial zero-size layout settles", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const frame = document.createElement("iframe");
        defineRect(frame, 100, 50, 600, 900);
        defineSize(frame, 0, 0);
        const mount = document.createElement("div");
        defineSize(mount, 0, 0);
        const layer: ReflowContentLayer = { mount, frame, doc, index: 0 };
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({ getContentLayer: () => layer }),
            getViewScale: () => 1,
        });
        expect(bridge.sync()).toBe(true);
        const version = bridge.getLayerVersion();
        expect(bridge.getGeometry()).toBeNull();
        expect(bridge.mapClientPoint(250, 200)).toBeNull();

        defineRect(frame, 0, 0, 800, 1200);
        defineSize(frame, 400, 600);
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayerVersion()).toBe(version);
        expect(bridge.getGeometry()).toMatchObject({
            left: 0,
            top: 0,
            width: 800,
            height: 1200,
            scale: 2,
        });
        expect(bridge.mapClientPoint(200, 200)).toEqual({ layer, point: { x: 100, y: 100 } });

        defineSize(frame, 0, 0);
        expect(bridge.sync()).toBe(false);
        expect(bridge.getGeometry()).toBeNull();
        expect(bridge.mapClientPoint(200, 200)).toBeNull();
    });

    it("rejects points outside geometry and when no layer is available", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const frame = document.createElement("iframe");
        defineRect(frame, 100, 50, 600, 900);
        defineSize(frame, 400, 600);
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => ({
                    mount: document.createElement("div"),
                    frame,
                    doc,
                    index: 0,
                }),
            }),
            getViewScale: () => 1,
        });
        expect(bridge.mapClientPoint(250, 200)).toBeNull();
        bridge.sync();
        expect(bridge.mapClientPoint(99, 50)).toBeNull();
        expect(bridge.mapClientPoint(100, 50)).toEqual({
            layer: expect.anything(),
            point: { x: 0, y: 0 },
        });
        expect(bridge.mapClientPoint(700, 50)).toBeNull();
        expect(bridge.mapClientPoint(700.001, 50)).toBeNull();
        expect(bridge.mapClientPoint(100, 950)).toBeNull();
        expect(bridge.mapClientPoint(100, 949.999)).not.toBeNull();
    });

    it("hit-tests overlayer highlights before DOM targets", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const range = doc.createRange();
        const overlayer = { hitTest: vi.fn(() => ["hl-1", range]) };
        doc.elementFromPoint = vi.fn(() => doc.body);
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => makeLayer(doc, overlayer),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1,
        });
        bridge.sync();
        expect(bridge.resolvePointTarget({ x: 10, y: 20 })).toMatchObject({
            kind: "highlight",
            highlight: ["hl-1", range],
        });
        expect(overlayer.hitTest).toHaveBeenCalledWith({ x: 10, y: 20 });
        expect(doc.elementFromPoint).not.toHaveBeenCalled();
        expect(bridge.getCursorForTarget({ kind: "highlight", highlight: ["hl-1", range] }))
            .toBe("pointer");
    });

    it("falls through when overlayer hit-test is empty, malformed, or throws", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const paragraph = doc.createElement("p");
        paragraph.textContent = "text";
        doc.body.append(paragraph);
        doc.elementFromPoint = vi.fn(() => paragraph);
        for (const hitTest of [
            () => [] as [],
            () => ["missing-range"] as unknown as [string, Range],
            () => {
                throw new Error("overlayer failed");
            },
        ]) {
            const layer = makeLayer(doc, { hitTest });
            const bridge = new ReflowInputBridge({
                getRenderer: () => ({ getContentLayer: () => layer }),
                getViewScale: () => 1,
            });
            bridge.sync();
            expect(bridge.resolvePointTarget({ x: 10, y: 20 })).toEqual({
                kind: "text",
                element: paragraph,
            });
            bridge.destroy();
        }
    });

    it("ignores foliate-search overlaps and falls through to DOM targets", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const paragraph = doc.createElement("p");
        paragraph.textContent = "text";
        doc.body.append(paragraph);
        const range = doc.createRange();
        const overlayer = { hitTest: vi.fn(() => ["foliate-search:term", range] as [string, Range]) };
        doc.elementFromPoint = vi.fn(() => paragraph);
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => makeLayer(doc, overlayer),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1,
        });
        bridge.sync();
        expect(bridge.resolvePointTarget({ x: 10, y: 20 })).toEqual({
            kind: "text",
            element: paragraph,
        });
        expect(overlayer.hitTest).toHaveBeenCalledWith({ x: 10, y: 20 });
        expect(doc.elementFromPoint).toHaveBeenCalledWith(10, 20);
    });

    it("returns blank for non-finite points without consulting overlayer or DOM", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const paragraph = doc.createElement("p");
        doc.body.append(paragraph);
        const overlayer = { hitTest: vi.fn(() => [] as []) };
        doc.elementFromPoint = vi.fn(() => paragraph);
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => makeLayer(doc, overlayer),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1,
        });
        bridge.sync();
        expect(bridge.resolvePointTarget({ x: Number.NaN, y: 1 })).toEqual({ kind: "blank" });
        expect(bridge.resolvePointTarget({ x: 1, y: Number.POSITIVE_INFINITY })).toEqual({ kind: "blank" });
        expect(bridge.resolvePointTarget(null as unknown as { x: number; y: number })).toEqual({ kind: "blank" });
        expect(overlayer.hitTest).not.toHaveBeenCalled();
        expect(doc.elementFromPoint).not.toHaveBeenCalled();
    });

    it("resolves text and blank targets and guards DOM hit-test failures", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const paragraph = doc.createElement("p");
        const span = doc.createElement("span");
        span.textContent = "inner";
        paragraph.append(span);
        doc.body.append(paragraph);
        doc.elementFromPoint = vi.fn(() => span);
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => makeLayer(doc),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1,
        });
        bridge.sync();
        expect(bridge.resolvePointTarget({ x: 1, y: 2 })).toEqual({
            kind: "text",
            element: span,
        });
        doc.elementFromPoint = vi.fn(() => doc.body);
        expect(bridge.resolvePointTarget({ x: 1, y: 2 })).toEqual({ kind: "blank" });
        doc.elementFromPoint = vi.fn(() => null);
        expect(bridge.resolvePointTarget({ x: 1, y: 2 })).toEqual({ kind: "blank" });
        doc.elementFromPoint = vi.fn(() => {
            throw new Error("hit test failed");
        });
        expect(bridge.resolvePointTarget({ x: 1, y: 2 })).toEqual({ kind: "blank" });
        bridge.destroy();
        expect(bridge.resolvePointTarget({ x: 1, y: 2 })).toEqual({ kind: "blank" });
    });

    it("chooses cursors for tools and target kinds", () => {
        const bridge = new ReflowInputBridge({
            getRenderer: () => null,
            getViewScale: () => 1,
        });
        const interactive: ReflowPointTarget = { kind: "interactive" };
        const text: ReflowPointTarget = { kind: "text" };
        const blank: ReflowPointTarget = { kind: "blank" };
        const cursors: ReflowInputCursor[] = [
            bridge.getCursorForTarget(interactive),
            bridge.getCursorForTarget(text),
            bridge.getCursorForTarget(blank),
            bridge.getCursorForTarget(interactive, "pen"),
            bridge.getCursorForTarget(text, "eraser"),
            bridge.getCursorForTarget(interactive, "highlighter"),
            bridge.getCursorForTarget(blank, "none"),
        ];
        expect(cursors).toEqual([
            "pointer",
            "text",
            "default",
            annotationToolCursorCss("pen"),
            annotationToolCursorCss("eraser"),
            annotationToolCursorCss("highlight"),
            "default",
        ]);
    });

    it("invalidates geometry when the layer changes or disappears", () => {
        let current: ReflowContentLayer | null = null;
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => current,
                getScrollHost: () => null,
            }),
            getViewScale: () => 1,
        });
        expect(bridge.sync()).toBe(false);
        expect(bridge.mapClientPoint(10, 10)).toBeNull();
        expect(bridge.getLayerVersion()).toBe(0);
        const initialNullLayerVersion = bridge.getLayerVersion();
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayerVersion()).toBe(initialNullLayerVersion);

        const first = makeLayer(document.implementation.createHTMLDocument("section"));
        current = first;
        expect(bridge.sync()).toBe(true);
        expect(bridge.sync()).toBe(false);
        const version = bridge.getLayerVersion();
        expect(version).toBeGreaterThan(initialNullLayerVersion);
        expect(bridge.getLayer()).toBe(first);

        current = null;
        expect(bridge.sync()).toBe(true);
        expect(bridge.getLayerVersion()).toBe(version + 1);
        expect(bridge.getLayer()).toBeNull();
        expect(bridge.getGeometry()).toBeNull();
        expect(bridge.mapClientPoint(10, 10)).toBeNull();
    });

    it("treats malformed content layer snapshots as absent", () => {
        let rawLayer: unknown = null;
        const renderer: ReflowRendererLike = { getContentLayer: () => rawLayer as ReflowContentLayer | null };
        const bridge = new ReflowInputBridge({
            getRenderer: () => renderer,
            getViewScale: () => 1,
        });
        expect(bridge.sync()).toBe(false);
        rawLayer = {};
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayer()).toBeNull();
        rawLayer = { mount: document.createElement("div") };
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayer()).toBeNull();
        rawLayer = { mount: document.createElement("div"), frame: "not-a-frame" };
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayer()).toBeNull();

        const valid: ReflowContentLayer = {
            mount: document.createElement("div"),
            frame: null,
            doc: null,
            index: null,
        };
        rawLayer = valid;
        expect(bridge.sync()).toBe(true);
        expect(bridge.getLayer()).toBe(valid);
        expect(bridge.getGeometry()).toBeNull();
    });

    it("syncs changes when getContentLayer is missing or throws safely", () => {
        let mode: "missing" | "throws" | "layer" = "missing";
        const layer = makeLayer(document.implementation.createHTMLDocument("section"));
        const bridge = new ReflowInputBridge({
            getRenderer: () => {
                if (mode === "missing") return {};
                if (mode === "throws") {
                    return {
                        getContentLayer: () => {
                            throw new Error("not ready");
                        },
                    };
                }
                return { getContentLayer: () => layer };
            },
            getViewScale: () => 1,
        });
        expect(bridge.sync()).toBe(false);
        mode = "throws";
        expect(bridge.sync()).toBe(false);
        mode = "layer";
        expect(bridge.sync()).toBe(true);
        expect(bridge.getLayer()).toBe(layer);
    });

    it("destroys the layer, geometry, and bumps the layer version", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const frame = document.createElement("iframe");
        defineRect(frame, 100, 50, 600, 900);
        defineSize(frame, 400, 600);
        const layer: ReflowContentLayer = {
            mount: document.createElement("div"),
            frame,
            doc,
            index: 0,
        };
        const nextLayer = makeLayer(doc);
        let current: ReflowContentLayer | null = layer;
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({ getContentLayer: () => current }),
            getViewScale: () => 1,
        });
        bridge.sync();
        const version = bridge.getLayerVersion();
        expect(bridge.mapClientPoint(250, 200)).not.toBeNull();
        bridge.destroy();
        expect(bridge.getLayer()).toBeNull();
        expect(bridge.getGeometry()).toBeNull();
        expect(bridge.getLayerVersion()).toBe(version + 1);
        expect(bridge.mapClientPoint(250, 200)).toBeNull();

        // The same snapshot is treated as a fresh layer after destroy.
        expect(bridge.sync()).toBe(true);
        expect(bridge.getLayer()).toBe(layer);
        expect(bridge.getLayerVersion()).toBe(version + 2);
        expect(bridge.getGeometry()).not.toBeNull();
        expect(bridge.mapClientPoint(250, 200)).not.toBeNull();
        expect(bridge.sync()).toBe(false);
        expect(bridge.getLayerVersion()).toBe(version + 2);

        current = nextLayer;
        bridge.destroy();
        expect(bridge.sync()).toBe(true);
        expect(bridge.getLayer()).toBe(nextLayer);
        expect(bridge.getLayerVersion()).toBe(version + 4);
    });

    it("survives a throwing renderer accessor and invalid renderer values", () => {
        const throwing = new ReflowInputBridge({
            getRenderer: () => {
                throw new Error("view unavailable");
            },
            getViewScale: () => 1,
        });
        expect(throwing.sync()).toBe(false);
        expect(throwing.getLayer()).toBeNull();
        expect(throwing.getGeometry()).toBeNull();
        expect(throwing.getLayerVersion()).toBe(0);
        expect(throwing.getScrollHost()).toBeNull();
        expect(throwing.scrollBy(1, 2)).toBe(false);

        let value: unknown = "not-a-renderer";
        const invalid = new ReflowInputBridge({
            getRenderer: () => value as ReflowRendererLike,
            getViewScale: () => 1,
        });
        expect(invalid.sync()).toBe(false);
        expect(invalid.getScrollHost()).toBeNull();
        expect(invalid.scrollBy(1, 2)).toBe(false);
        value = null;
        expect(invalid.sync()).toBe(false);
    });

    it("activates interactive elements via click and reports non-activatable targets", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const link = doc.createElement("a");
        link.href = "/chapter";
        doc.body.append(link);
        const click = vi.fn();
        link.click = click;
        const bridge = new ReflowInputBridge({
            getRenderer: () => null,
            getViewScale: () => 1,
        });
        expect(bridge.activateTarget({ kind: "interactive", element: link }, { x: 5, y: 6 }))
            .toBe(true);
        expect(click).toHaveBeenCalledTimes(1);
        expect(bridge.activateTarget({ kind: "interactive", element: null }, { x: 5, y: 6 }))
            .toBe(false);
        expect(bridge.activateTarget({ kind: "text", element: link }, { x: 5, y: 6 }))
            .toBe(false);
        expect(bridge.activateTarget({ kind: "blank" }, { x: 5, y: 6 })).toBe(false);

        const throwing = doc.createElement("button");
        throwing.click = () => {
            throw new Error("click failed");
        };
        expect(bridge.activateTarget({ kind: "interactive", element: throwing }, { x: 5, y: 6 }))
            .toBe(false);
    });

    it("dispatches a bubbling cancelable click when element.click is unavailable", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const link = doc.createElement("a");
        doc.body.append(link);
        Object.defineProperty(link, "click", { configurable: true, value: undefined });
        const received: MouseEvent[] = [];
        link.addEventListener("click", (event) => received.push(event as MouseEvent));
        const bridge = new ReflowInputBridge({
            getRenderer: () => null,
            getViewScale: () => 1,
        });
        expect(bridge.activateTarget(
            { kind: "interactive", element: link },
            { x: 12, y: 34 },
            { clientX: 250, clientY: 200 },
        )).toBe(true);
        expect(received).toHaveLength(1);
        expect(received[0].bubbles).toBe(true);
        expect(received[0].cancelable).toBe(true);
        expect(received[0].clientX).toBe(250);
        expect(received[0].clientY).toBe(200);

        expect(bridge.activateTarget(
            { kind: "interactive", element: link },
            { x: 12, y: 34 },
        )).toBe(true);
        expect(received).toHaveLength(2);
        expect(received[1].clientX).toBe(0);
        expect(received[1].clientY).toBe(0);

        const detached = { ownerDocument: null } as unknown as Element;
        expect(bridge.activateTarget({ kind: "interactive", element: detached }, { x: 1, y: 2 }))
            .toBe(false);
    });

    it("maps fallback click coordinates back through geometry when viewport is omitted", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const frame = document.createElement("iframe");
        defineRect(frame, 100, 50, 600, 900);
        defineSize(frame, 400, 600);
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => ({
                    mount: document.createElement("div"),
                    frame,
                    doc,
                    index: 0,
                }),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1.5,
        });
        expect(bridge.sync()).toBe(true);
        const link = document.createElement("a");
        Object.defineProperty(link, "click", { configurable: true, value: undefined });
        const received: MouseEvent[] = [];
        link.addEventListener("click", (event) => received.push(event as MouseEvent));

        expect(bridge.activateTarget(
            { kind: "interactive", element: link },
            { x: 100, y: 100 },
        )).toBe(true);
        expect(received).toHaveLength(1);
        expect(received[0]).toBeInstanceOf(MouseEvent);
        expect(received[0].clientX).toBe(250);
        expect(received[0].clientY).toBe(200);
    });

    it("delegates scroll host and scrollBy calls to the renderer", () => {
        const host = document.createElement("div");
        const scrollBy = vi.fn();
        let renderer: any = {
            getScrollHost: vi.fn(() => host),
            scrollBy,
        };
        const bridge = new ReflowInputBridge({
            getRenderer: () => renderer,
            getViewScale: () => 1,
        });
        expect(bridge.getScrollHost()).toBe(host);
        expect(bridge.scrollBy(10, -20)).toBe(true);
        expect(scrollBy).toHaveBeenCalledWith(10, -20);
        expect(bridge.scrollBy(Number.NaN, 1)).toBe(false);
        expect(bridge.scrollBy(1, Number.POSITIVE_INFINITY)).toBe(false);
        expect(bridge.scrollBy(1, Number.NEGATIVE_INFINITY)).toBe(false);
        expect(scrollBy).toHaveBeenCalledTimes(1);

        renderer = { getScrollHost: () => { throw new Error("gone"); } };
        expect(bridge.getScrollHost()).toBeNull();
        expect(bridge.scrollBy(1, 2)).toBe(false);

        renderer = {
            scrollBy: () => {
                throw new Error("scroll failed");
            },
        };
        expect(bridge.getScrollHost()).toBeNull();
        expect(bridge.scrollBy(1, 2)).toBe(false);

        renderer = null;
        expect(bridge.getScrollHost()).toBeNull();
        expect(bridge.scrollBy(1, 2)).toBe(false);
    });
});

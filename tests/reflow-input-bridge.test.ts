// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
    ReflowInputBridge,
    type ReflowContentLayer,
    type ReflowPointTarget,
} from "../src/features/reader/engines/reflow-input-bridge";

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
        expect(bridge.getCursorForTarget(interactive)).toBe("pointer");
        expect(bridge.getCursorForTarget(text)).toBe("text");
        expect(bridge.getCursorForTarget(blank)).toBe("default");
        expect(bridge.getCursorForTarget(interactive, "pen")).toBe("crosshair");
        expect(bridge.getCursorForTarget(text, "eraser")).toBe("crosshair");
        expect(bridge.getCursorForTarget(interactive, "highlighter")).toBe("text");
        expect(bridge.getCursorForTarget(blank, "none")).toBe("default");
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
        const layer = makeLayer(document.implementation.createHTMLDocument("section"));
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({ getContentLayer: () => layer }),
            getViewScale: () => 1,
        });
        bridge.sync();
        const version = bridge.getLayerVersion();
        bridge.destroy();
        expect(bridge.getLayer()).toBeNull();
        expect(bridge.getGeometry()).toBeNull();
        expect(bridge.getLayerVersion()).toBe(version + 1);
        expect(bridge.sync()).toBe(true);
        expect(bridge.getLayer()).toBe(layer);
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
        expect(received[1].clientX).toBe(12);
        expect(received[1].clientY).toBe(34);

        const detached = { ownerDocument: null } as unknown as Element;
        expect(bridge.activateTarget({ kind: "interactive", element: detached }, { x: 1, y: 2 }))
            .toBe(false);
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

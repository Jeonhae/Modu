// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReaderSettings } from "../src/core/types";
import { applyReaderStyles } from "../src/core/lib/design-tokens";
import { inkRenderScale } from "../src/features/reader/engines/foliate-ink-core";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";

const baseSettings: ReaderSettings = {
    theme: "dark",
    fontFamily: "original",
    fontSize: 18,
    lineHeight: 1.6,
    letterSpacing: 0,
    paragraphSpacing: 1,
    textAlign: "left",
    hyphenation: false,
    margins: 10,
    flow: "paged",
    layout: "auto",
    brightness: 100,
    fullscreen: false,
    pageAnimation: "slide",
    toolbarAutoHide: false,
    autoHideDelay: 5,
    zoom: 100,
    wordSpacing: 0,
    forcePublisherStyles: false,
    prefetchDistance: 1,
    enableAnimations: false,
    virtualScrolling: false,
    inkColor: "blue",
    inkWidth: 2,
};

function makeEngine(settings: ReaderSettings) {
    applyReaderStyles(settings);
    const engine = new FoliateEngine({});
    const doc = document.implementation.createHTMLDocument("section");
    const renderer = {
        getContents: () => [{ index: 0, doc, overlayer: null }],
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        setStyles: vi.fn(),
        render: vi.fn(),
        size: 100,
        pages: 1,
        viewSize: 100,
    };
    const view = Object.assign(new EventTarget(), {
        renderer,
        style: { setProperty: vi.fn() },
    });
    Object.assign(engine as object, { view, book: {} });
    return { engine, doc, renderer, view };
}

afterEach(() => {
    applyReaderStyles(baseSettings);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("effective reader typography engine integration", () => {
    it("applies rounded effective font size and keeps sync idempotent", () => {
        const { engine, doc } = makeEngine({ ...baseSettings, fontSize: 17, zoom: 110 });
        engine.setZoomLevel(1.1);
        expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18.7px");

        const setProperty = vi.spyOn(doc.documentElement.style, "setProperty");
        (engine as unknown as { applyZoomSync(): void }).applyZoomSync();
        expect(setProperty).not.toHaveBeenCalled();
    });

    it("scales scroll navigation distance with effective font size", () => {
        const { engine } = makeEngine(baseSettings);
        engine.setZoomLevel(1.5);
        const distance = (engine as unknown as { getScrollDistance(): number }).getScrollDistance();
        expect(distance).toBeCloseTo(27 * 1.6 * 3, 5);
    });

    it("keeps inkRenderScale equivalent to effective font size over 18", () => {
        expect(inkRenderScale(1, 18)).toBe(1);
        expect(inkRenderScale(1.5, 18)).toBe(1.5);
        expect(inkRenderScale(1, 27)).toBe(1.5);
        expect(inkRenderScale(1.1, 18)).toBeCloseTo(1.1, 5);
    });

    it("applies settings through handleExternalStyleChange before layout attributes and syncs layout", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const calls: string[] = [];
        const originalSetProperty = doc.documentElement.style.setProperty.bind(doc.documentElement.style);
        doc.documentElement.style.setProperty = ((property: string, value: string | null, priority?: string) => {
            calls.push(`style:${property}=${value}`);
            originalSetProperty(property, value, priority);
        }) as CSSStyleDeclaration["setProperty"];
        const setAttribute = vi.fn((name: string, value: string) => {
            calls.push(`attr:${name}=${value}`);
        });
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute,
            removeAttribute: vi.fn(),
            setStyles: vi.fn(),
            render: vi.fn(),
            size: 100,
            pages: 1,
            viewSize: 100,
        };
        const view = Object.assign(new EventTarget(), {
            renderer,
            style: { setProperty: vi.fn() },
        });
        Object.assign(engine as object, { view, book: {}, layout: "double" });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({
                ...baseSettings,
                layout: "single",
                flow: "paged",
                zoom: 150,
                fontSize: 18,
            });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("27px");
            expect(setAttribute).toHaveBeenCalledWith("max-inline-size", "1080px");
            expect(setAttribute).toHaveBeenCalledWith("max-column-count", "1");
            const styleIndex = calls.indexOf("style:font-size=27px");
            const attrIndex = calls.indexOf("attr:max-inline-size=1080px");
            expect(styleIndex).toBeGreaterThanOrEqual(0);
            expect(attrIndex).toBeGreaterThan(styleIndex);
        } finally {
            engine.destroy();
        }
    });

    it("applies flow-clamped Zoom before computing effective typography", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
            setStyles: vi.fn(),
            render: vi.fn(),
            size: 100,
            pages: 1,
            viewSize: 100,
        };
        const view = Object.assign(new EventTarget(), {
            renderer,
            style: { setProperty: vi.fn() },
        });
        Object.assign(engine as object, { view, book: {} });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, flow: "scroll", zoom: 50, fontSize: 18 });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("9px");
            applyReaderStyles({ ...baseSettings, flow: "paged", zoom: 50, fontSize: 18 });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
        } finally {
            engine.destroy();
        }
    });

    it("coalesces rapid settings Zoom changes to the final effective typography and ink redraw", async () => {
        const frames: FrameRequestCallback[] = [];
        const frame = vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        });
        vi.stubGlobal("requestAnimationFrame", frame);
        applyReaderStyles(baseSettings);
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        doc.body.innerHTML = "<p style='font-size:27px'>Hello</p>";
        const p = doc.querySelector("p") as HTMLElement;
        Object.defineProperty(p, "getBoundingClientRect", {
            configurable: true,
            value: () => ({
                left: 20,
                top: 40,
                width: 300,
                height: 120,
                right: 320,
                bottom: 160,
                x: 20,
                y: 40,
                toJSON: () => ({}),
            } as DOMRect),
        });
        const addInk = vi.fn();
        const overlayer = {
            addInk,
            removeInk: vi.fn(),
            clearInk: vi.fn(),
            redraw: vi.fn(),
            hitTest: vi.fn(() => []),
        };
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer }],
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
            setStyles: vi.fn(),
            render: vi.fn(),
            size: 100,
            pages: 1,
            viewSize: 100,
        };
        const view = Object.assign(new EventTarget(), {
            renderer,
            style: { setProperty: vi.fn() },
            resolveNavigation: () => ({ index: 0, anchor: () => p }),
        });
        Object.assign(engine as object, { view, book: {} });
        await engine.init(document.createElement("div"));
        try {
            await engine.addInkAnnotation({
                id: "zoom-coalesce",
                bookId: "book-1",
                type: "note",
                location: "block-cfi",
                selectedText: " ",
                color: "blue",
                createdAt: new Date(),
                ink: {
                    version: 2,
                    kind: "reflow",
                    color: "blue",
                    widthLevel: 2,
                    sectionIndex: 0,
                    points: [
                        { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 0.5 },
                        { kind: "block", locator: "block-cfi", dxEm: 2, dyEm: 0.5 },
                    ],
                },
            });
            expect(addInk).toHaveBeenCalledTimes(1);
            expect(addInk).toHaveBeenLastCalledWith(
                "zoom-coalesce",
                [{ x: 38, y: 49 }, { x: 56, y: 49 }],
                expect.any(String),
                3,
            );
            addInk.mockClear();

            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 110 });
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
            expect(frame).toHaveBeenCalledTimes(1);
            expect(frames).toHaveLength(1);
            expect(addInk).not.toHaveBeenCalled();
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("27px");
            const maxInlineSizeCalls = renderer.setAttribute.mock.calls.filter(
                ([name]) => name === "max-inline-size",
            );
            expect(maxInlineSizeCalls.at(-1)).toEqual(["max-inline-size", "1080px"]);

            frames[0](0);
            expect(addInk).toHaveBeenCalledTimes(1);
            expect(addInk).toHaveBeenLastCalledWith(
                "zoom-coalesce",
                [{ x: 47, y: 53.5 }, { x: 74, y: 53.5 }],
                expect.any(String),
                4.5,
            );
        } finally {
            engine.destroy();
        }
    });
});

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
});

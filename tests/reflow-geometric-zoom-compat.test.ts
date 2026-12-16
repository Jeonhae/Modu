// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyReaderStyles, getCurrentReaderSettings } from "../src/core/lib/design-tokens";
import { useSettingsStore } from "../src/core/store";
import type { ReaderSettings } from "../src/core/types";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import {
    applyRendererLayoutAttributes,
    buildFoliateStyles,
} from "../src/features/reader/engines/foliate-styles";
import { resolveEffectiveReaderSettings } from "../src/features/reader/lib/reader-effective-settings";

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

const originalSettings = getCurrentReaderSettings();
const originalStoreState = useSettingsStore.getState();

afterEach(() => {
    applyReaderStyles(originalSettings ?? baseSettings);
    useSettingsStore.setState(originalStoreState);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("geometric zoom compatibility boundaries", () => {
    it("keeps fixed-layout PDF/CBZ/CBR zoom attributes and CSS independent", () => {
        const renderer = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1.5,
            isFixedLayoutFormat: true,
            currentSettings: baseSettings,
        });
        expect(renderer.setAttribute).toHaveBeenCalledWith("zoom", "1.5");
        expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
        const fixedCss = buildFoliateStyles({
            currentSettings: { ...baseSettings, zoom: 150 },
            themeName: "dark",
            format: "pdf",
            flow: "paged",
            zoomLevel: 1.5,
            isFixedLayoutFormat: true,
        });
        const css = Array.isArray(fixedCss) ? fixedCss[1] : fixedCss;
        expect(css).toContain("var(--reader-zoom");
    });

    it("keeps synthetic RSS articles forced to scroll flow with persisted Zoom", () => {
        const raw = { ...baseSettings, flow: "paged" as const, zoom: 150 };
        expect(resolveEffectiveReaderSettings(raw, {
            isPdfFormat: false,
            isArticle: true,
            isMobileViewport: false,
        })).toMatchObject({ flow: "scroll", zoom: 150 });
    });

    it("applies the synthetic RSS article's forced scroll flow at 150% without scaling typography", async () => {
        const raw: ReaderSettings = {
            ...baseSettings,
            flow: "paged",
            layout: "auto",
            fontSize: 18,
            zoom: 150,
        };
        const effective = resolveEffectiveReaderSettings(raw, {
            isPdfFormat: false,
            isArticle: true,
            isMobileViewport: false,
        });
        useSettingsStore.setState({
            settings: { ...originalStoreState.settings, readerSettings: raw },
        });
        applyReaderStyles(raw);

        const doc = document.implementation.createHTMLDocument("article");
        const attributes = new Map<string, string>();
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute: vi.fn((name: string, value: string) => {
                attributes.set(name, value);
            }),
            removeAttribute: vi.fn((name: string) => {
                attributes.delete(name);
            }),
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
        const engine = new FoliateEngine({});
        Object.assign(engine as object, { view, book: {} });
        try {
            await engine.init(document.createElement("div"));
            useSettingsStore.getState().updateReaderSettings({}, effective);

            expect(useSettingsStore.getState().settings.readerSettings).toMatchObject({
                flow: "paged",
                layout: "auto",
                zoom: 150,
            });
            expect(attributes.get("flow")).toBe("scrolled");
            expect(attributes.get("view-scale")).toBe("1.5");
            expect(attributes.get("max-inline-size")).toBe("720px");
            expect(attributes.get("max-column-count")).toBe("1");
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
        } finally {
            engine.destroy();
        }
    });

    it("keeps empty/failed sections finite without throwing during zoom sync", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
            setStyles: vi.fn(),
            render: vi.fn(),
            size: 0,
            pages: 0,
            viewSize: 0,
        };
        const view = Object.assign(new EventTarget(), {
            renderer,
            style: { setProperty: vi.fn() },
            mediaOverlay: undefined,
        });
        Object.assign(engine as object, { view, book: {} });
        applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
        try {
            expect(() => (engine as unknown as { applyZoomSync(): void }).applyZoomSync()).not.toThrow();
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(Number.isFinite(engine.getViewScale())).toBe(true);
        } finally {
            engine.destroy();
            applyReaderStyles(baseSettings);
        }
    });
});

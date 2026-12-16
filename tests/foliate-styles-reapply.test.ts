// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { applyReaderStyles, getCurrentReaderSettings } from "../src/core/lib/design-tokens";
import type { ReaderSettings } from "../src/core/types";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import {
    applyRendererLayoutAttributes,
    buildFoliateStyles,
} from "../src/features/reader/engines/foliate-styles";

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

function makeRenderer() {
    const attributes = new Map<string, string>();
    const renderer = {
        setAttribute: vi.fn((name: string, value: string) => {
            attributes.set(name, value);
        }),
        removeAttribute: vi.fn((name: string) => {
            attributes.delete(name);
        }),
    };
    return { renderer, attributes };
}

function cssOf(result: ReturnType<typeof buildFoliateStyles>): string {
    return Array.isArray(result) ? result[1] : result;
}

// The reader re-applies its styles many times per open (settings, zoom, the
// first relocation). The paginator keeps whatever it was last given and
// applies it to every section document it loads afterwards, so a re-apply
// must hand over foliate's base sheet too, not only the second sheet. When it
// did not, sections loaded after a re-apply lost line height and
// orphans/widows, pages broke elsewhere and a saved position reopened one
// page early.
describe("FoliateEngine style re-application", () => {
    it("re-applies the same pair of sheets, base sheet included", async () => {
        const engine = new FoliateEngine({});
        const setStyles = vi.fn();
        const view = { renderer: { setStyles, setAttribute: vi.fn(), removeAttribute: vi.fn() }, style: { setProperty: vi.fn() } };
        Object.assign(engine as object, { view, book: {} });
        const apply = () => (engine as unknown as { applySettingsAsync(): Promise<void> }).applySettingsAsync();

        await apply();
        await apply();
        await apply();

        expect(setStyles).toHaveBeenCalledTimes(3);
        const [first, second, third] = setStyles.mock.calls.map(([styles]) => styles);
        expect(Array.isArray(first)).toBe(true);
        expect(first[0]).toMatch(/orphans/);
        expect(second).toEqual(first);
        expect(third).toEqual(first);
    });

    it("uses base typography for reflow max-inline-size and preserves fixed-layout attributes", () => {
        const { renderer, attributes } = makeRenderer();

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1,
            isFixedLayoutFormat: false,
            currentSettings: baseSettings,
        });
        expect(attributes.get("max-inline-size")).toBe("720px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1.5,
            isFixedLayoutFormat: false,
            currentSettings: baseSettings,
        });
        expect(attributes.get("max-inline-size")).toBe("720px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1,
            isFixedLayoutFormat: false,
            currentSettings: { ...baseSettings, fontSize: 27 },
        });
        expect(attributes.get("max-inline-size")).toBe("1080px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1,
            isFixedLayoutFormat: false,
            currentSettings: { ...baseSettings, fontSize: 24 },
        });
        expect(attributes.get("max-inline-size")).toBe("960px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "scroll",
            layout: "auto",
            zoomLevel: 0.5,
            isFixedLayoutFormat: false,
            currentSettings: { ...baseSettings, fontSize: 12 },
        });
        expect(attributes.get("max-inline-size")).toBe("480px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 2,
            isFixedLayoutFormat: true,
            currentSettings: baseSettings,
        });
        expect(attributes.get("max-inline-size")).toBe("720px");
        expect(attributes.get("zoom")).toBe("2");
    });

    it("handles falsy/invalid fontSize in reflow and preserves fixed-layout baseline", () => {
        const { renderer, attributes } = makeRenderer();

        for (const fontSize of [0, Number.NaN]) {
            applyRendererLayoutAttributes({
                renderer,
                flow: "paged",
                layout: "auto",
                zoomLevel: 1.5,
                isFixedLayoutFormat: false,
                currentSettings: { ...baseSettings, fontSize },
            });
            expect(attributes.get("max-inline-size")).toBe("720px");
        }

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 2,
            isFixedLayoutFormat: true,
            currentSettings: { ...baseSettings, fontSize: 24 },
        });
        expect(attributes.get("max-inline-size")).toBe("960px");
        expect(attributes.get("zoom")).toBe("2");

        for (const fontSize of [0, Number.NaN]) {
            applyRendererLayoutAttributes({
                renderer,
                flow: "paged",
                layout: "auto",
                zoomLevel: 2,
                isFixedLayoutFormat: true,
                currentSettings: { ...baseSettings, fontSize },
            });
            expect(attributes.get("max-inline-size")).toBe("720px");
        }

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 2,
            isFixedLayoutFormat: true,
            currentSettings: { ...baseSettings, fontSize: -4 },
        });
        expect(attributes.get("max-inline-size")).toBe("480px");
    });

    it("writes reflow base font size into generated CSS without zoom", () => {
        const reflowCss = cssOf(buildFoliateStyles({
            currentSettings: baseSettings,
            themeName: "dark",
            format: "epub",
            flow: "paged",
            zoomLevel: 1.5,
            isFixedLayoutFormat: false,
        }));
        expect(reflowCss).toMatch(/html\s*\{[\s\S]*font-size:\s*18px\s*!important/);
        expect(reflowCss).not.toContain("calc(18px * var(--reader-zoom");

        const baseFontCss = cssOf(buildFoliateStyles({
            currentSettings: { ...baseSettings, fontSize: 27 },
            themeName: "dark",
            format: "epub",
            flow: "paged",
            zoomLevel: 1,
            isFixedLayoutFormat: false,
        }));
        expect(baseFontCss).toMatch(/html\s*\{[\s\S]*font-size:\s*27px\s*!important/);
        expect(baseFontCss).not.toContain("calc(27px * var(--reader-zoom");

        const fixedCss = cssOf(buildFoliateStyles({
            currentSettings: baseSettings,
            themeName: "dark",
            format: "cbz",
            flow: "paged",
            zoomLevel: 1.5,
            isFixedLayoutFormat: true,
        }));
        expect(fixedCss).toMatch(/font-size:\s*calc\(18px \* var\(--reader-zoom, 1\)\)\s*!important/);
        expect(fixedCss).not.toMatch(/font-size:\s*27px\s*!important/);
    });

    it("falls back for invalid reflow fontSize, ignores decimal reflow zoom, and defaults optional params", () => {
        for (const fontSize of [0, Number.NaN]) {
            const css = cssOf(buildFoliateStyles({
                currentSettings: { ...baseSettings, fontSize },
                themeName: "dark",
                format: "epub",
                flow: "paged",
                zoomLevel: 1.5,
            }));
            expect(css).toMatch(/font-size:\s*18px\s*!important/);
        }

        const decimalCss = cssOf(buildFoliateStyles({
            currentSettings: baseSettings,
            themeName: "dark",
            format: "epub",
            flow: "paged",
            zoomLevel: 1.1,
        }));
        expect(decimalCss).toMatch(/font-size:\s*18px\s*!important/);
        expect(decimalCss).not.toContain("calc(18px * var(--reader-zoom");

        const defaultReflowCss = cssOf(buildFoliateStyles({
            currentSettings: baseSettings,
            themeName: "dark",
            format: "epub",
            flow: "paged",
        }));
        expect(defaultReflowCss).toMatch(/font-size:\s*18px\s*!important/);

        const defaultFixedCss = cssOf(buildFoliateStyles({
            currentSettings: { ...baseSettings, fontSize: 24 },
            themeName: "dark",
            format: "cbz",
            flow: "paged",
            zoomLevel: 2,
        }));
        expect(defaultFixedCss).toMatch(/font-size:\s*calc\(24px \* var\(--reader-zoom, 1\)\)\s*!important/);
        expect(defaultFixedCss).not.toMatch(/font-size:\s*48px\s*!important/);
    });

    it("updates view-scale without refreshing generated CSS or reflow max-inline-size when zoom level changes", async () => {
        const previousSettings = getCurrentReaderSettings() ?? baseSettings;
        applyReaderStyles(baseSettings);
        try {
            const engine = new FoliateEngine({});
            const doc = document.implementation.createHTMLDocument("section");
            const attributes = new Map<string, string>();
            const setAttribute = vi.fn((name: string, value: string) => {
                attributes.set(name, value);
            });
            const removeAttribute = vi.fn((name: string) => {
                attributes.delete(name);
            });
            const setStyles = vi.fn();
            const renderer = {
                getContents: () => [{ index: 0, doc, overlayer: null }],
                setStyles,
                setAttribute,
                removeAttribute,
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
            (engine as unknown as { applySettingsSync(): void }).applySettingsSync();
            setStyles.mockClear();
            setAttribute.mockClear();

            engine.setZoomLevel(1.5);
            await Promise.resolve();

            expect(setStyles).not.toHaveBeenCalled();
            expect(attributes.get("view-scale")).toBe("1.5");
            expect(attributes.get("max-inline-size")).toBe("720px");
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
        } finally {
            applyReaderStyles(previousSettings);
        }
    });
});

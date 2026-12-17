// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Annotation, ReaderSettings } from "../src/core/types";
import { applyReaderStyles, getCurrentReaderSettings } from "../src/core/lib/design-tokens";
import { useSettingsStore } from "../src/core/store";
import { inkRenderScale } from "../src/features/reader/engines/foliate-ink-core";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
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

function mixedV2PointsForFont(fontSize: number) {
    return [
        { x: 100 + 0.5 * fontSize, y: 80 - 0.25 * fontSize },
        { x: 20 + 1 * fontSize, y: 40 + 0.5 * fontSize },
        { x: 130, y: 250 },
        { x: 110, y: 95 },
    ];
}

function makeMixedV2Annotation(): Annotation {
    return {
        id: "v2-mixed",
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
                { kind: "text", cfi: "text-cfi", dxEm: 0.5, dyEm: -0.25 },
                { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 0.5 },
                { kind: "box", locator: "img-cfi", fx: 0.5, fy: 0.5 },
                { kind: "section", fx: 0.5, fy: 0.5 },
            ],
        },
    };
}

function installInkAnimationFrames() {
    const frames: FrameRequestCallback[] = [];
    let nextFrameId = 1;
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback);
        return nextFrameId++;
    });
    const cancelFrame = vi.fn();
    vi.stubGlobal("requestAnimationFrame", requestFrame);
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);
    return { frames, requestFrame, cancelFrame };
}

function installMixedAnchorMocks() {
    const getStyle = vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => {
        const fontSize = element?.ownerDocument?.documentElement?.style.getPropertyValue("font-size") || "18px";
        return { fontSize, getPropertyValue: () => "" } as unknown as CSSStyleDeclaration;
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        writable: true,
        value: () => ({
            left: 100,
            top: 80,
            width: 20,
            height: 30,
            right: 120,
            bottom: 110,
            x: 100,
            y: 80,
            toJSON: () => ({}),
        } as DOMRect),
    });
    return getStyle;
}

function makeInkFlowHarness(flow: ReaderSettings["flow"]) {
    const engine = new FoliateEngine({});
    const doc = document.implementation.createHTMLDocument("section");
    Object.defineProperty(doc, "defaultView", { configurable: true, value: window });
    doc.body.innerHTML = "<p>Hello</p><img id='pic'>";
    const p = doc.querySelector("p") as HTMLElement;
    const img = doc.querySelector("img") as HTMLElement;
    const text = p.firstChild as Text;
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
    Object.defineProperty(img, "getBoundingClientRect", {
        configurable: true,
        value: () => ({
            left: 30,
            top: 200,
            width: 200,
            height: 100,
            right: 230,
            bottom: 300,
            x: 30,
            y: 200,
            toJSON: () => ({}),
        } as DOMRect),
    });
    const strokes = new Map<string, { points: Array<{ x: number; y: number }>; width: number }>();
    const addInk = vi.fn((key: string, points: Array<{ x: number; y: number }>, _color: string, width: number) => {
        strokes.set(key, { points: points.map((point) => ({ ...point })), width });
    });
    const overlayer = { addInk, removeInk: vi.fn(), clearInk: vi.fn(), redraw: vi.fn(), hitTest: vi.fn(() => []) };
    const attributes = new Map<string, string>();
    const rendererState = { scrolled: flow === "scroll" };
    const renderer = {
        getContents: () => [{ index: 0, doc, overlayer }],
        setAttribute: vi.fn((name: string, value: string) => {
            attributes.set(name, value);
            if (name === "flow") rendererState.scrolled = value === "scrolled";
        }),
        removeAttribute: vi.fn((name: string) => {
            attributes.delete(name);
        }),
        setStyles: vi.fn(),
        render: vi.fn(),
        size: 400,
        pages: 2,
        viewSize: 800,
        get scrolled() {
            return rendererState.scrolled;
        },
    };
    const resolveNavigation = vi.fn((target: string) => {
        if (target === "text-cfi") {
            return {
                index: 0,
                anchor: (targetDoc: Document) => {
                    const range = targetDoc.createRange();
                    range.setStart(text, 0);
                    range.setEnd(text, 1);
                    return range;
                },
            };
        }
        if (target === "block-cfi") return { index: 0, anchor: () => p };
        if (target === "img-cfi") return { index: 0, anchor: () => img };
        return null;
    });
    const view = Object.assign(new EventTarget(), {
        renderer,
        style: { setProperty: vi.fn() },
        resolveNavigation,
        resolveCFI: vi.fn(),
        search: vi.fn(() => { throw new Error("search must not run"); }),
    });
    Object.assign(engine as object, { view, book: {} });
    const layoutSnapshot = () => ({
        rootFontSize: doc.documentElement.style.getPropertyValue("font-size"),
        maxInlineSize: attributes.get("max-inline-size"),
        flow: attributes.get("flow"),
        scrolled: renderer.scrolled,
    });
    return { engine, doc, strokes, addInk, overlayer, attributes, renderer, view, resolveNavigation, layoutSnapshot };
}

const rangeRectDescriptor = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");

afterEach(() => {
    applyReaderStyles(baseSettings);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (rangeRectDescriptor) Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeRectDescriptor);
    else delete (Range.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
});

describe("base reader typography engine integration", () => {
    it("applies base font size and keeps zoom sync idempotent", () => {
        const { engine, doc } = makeEngine({ ...baseSettings, fontSize: 17, zoom: 110 });
        engine.setZoomLevel(1.1);
        expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("17px");

        const setProperty = vi.spyOn(doc.documentElement.style, "setProperty");
        (engine as unknown as { applyZoomSync(): void }).applyZoomSync();
        expect(setProperty).not.toHaveBeenCalled();
    });

    it("keeps scroll navigation distance on base font size when Zoom changes", () => {
        const { engine } = makeEngine(baseSettings);
        engine.setZoomLevel(1.5);
        const distance = (engine as unknown as { getScrollDistance(): number }).getScrollDistance();
        expect(distance).toBeCloseTo(18 * 1.6 * 3, 5);
    });

    it("scales inkRenderScale by base font size over 18 and falls back for invalid inputs", () => {
        expect(inkRenderScale(18)).toBe(1);
        expect(inkRenderScale(27)).toBe(1.5);
        expect(inkRenderScale(36)).toBe(2);
        expect(inkRenderScale(0)).toBe(1);
        expect(inkRenderScale(-1)).toBe(1);
        expect(inkRenderScale(Number.NaN)).toBe(1);
    });

    it("isolates fixed-layout documents from reflow zoom and typography writes", () => {
        const { engine, doc, renderer } = makeEngine(baseSettings);
        (engine as unknown as { isFixedLayoutFormat: boolean }).isFixedLayoutFormat = true;
        const prepopulateFixedZoomStyles = () => {
            doc.documentElement.style.setProperty("transform", "scale(1.5)");
            doc.documentElement.style.setProperty("transform-origin", "0 0");
            doc.documentElement.style.setProperty("width", "100%");
            doc.documentElement.style.setProperty("zoom", "1.5");
            doc.documentElement.style.setProperty("font-size", "14px");
            doc.documentElement.style.setProperty("--reader-zoom", "1.25");
        };
        const expectFixedStylesRemovedWithoutReflowWrites = () => {
            expect(doc.documentElement.style.getPropertyValue("transform")).toBe("");
            expect(doc.documentElement.style.getPropertyValue("transform-origin")).toBe("");
            expect(doc.documentElement.style.getPropertyValue("width")).toBe("");
            expect(doc.documentElement.style.getPropertyValue("zoom")).toBe("");
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("14px");
            expect(doc.documentElement.style.getPropertyValue("--reader-zoom")).toBe("1.25");
        };
        try {
            prepopulateFixedZoomStyles();
            (engine as unknown as { applyZoomSync(): void }).applyZoomSync();
            expectFixedStylesRemovedWithoutReflowWrites();

            prepopulateFixedZoomStyles();
            engine.setZoomLevel(1.5);
            expectFixedStylesRemovedWithoutReflowWrites();
            expect(renderer.setAttribute.mock.calls.some(([name]) => name === "view-scale")).toBe(false);
        } finally {
            engine.destroy();
        }
    });

    it("corrects a stale base font size during zoom sync even when zoom already matches", () => {
        const { engine, doc } = makeEngine({ ...baseSettings, fontSize: 17, zoom: 110 });
        try {
            engine.setZoomLevel(1.1);
            const root = doc.documentElement;
            expect(root.style.getPropertyValue("font-size")).toBe("17px");
            root.style.setProperty("font-size", "18.700000000000003px", "important");
            const setProperty = vi.spyOn(root.style, "setProperty");
            setProperty.mockClear();

            (engine as unknown as { applyZoomSync(): void }).applyZoomSync();

            expect(setProperty).toHaveBeenCalledWith("font-size", "17px", "important");
            expect(root.style.getPropertyValue("font-size")).toBe("17px");
        } finally {
            engine.destroy();
        }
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
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
            expect(setAttribute).toHaveBeenCalledWith("view-scale", "1.5");
            expect(setAttribute).toHaveBeenCalledWith("max-column-count", "1");
            const styleIndex = calls.indexOf("style:font-size=18px");
            const attrIndex = calls.indexOf("attr:max-inline-size=720px");
            expect(styleIndex).toBeGreaterThanOrEqual(0);
            expect(attrIndex).toBeGreaterThan(styleIndex);
        } finally {
            engine.destroy();
        }
    });

    it("applies flow-clamped Zoom to view scale without changing base typography", async () => {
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
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(renderer.setAttribute).toHaveBeenCalledWith("view-scale", "0.5");
            applyReaderStyles({ ...baseSettings, flow: "paged", zoom: 50, fontSize: 18 });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(renderer.setAttribute).toHaveBeenCalledWith("view-scale", "1");
            expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
        } finally {
            engine.destroy();
        }
    });

    it("resolves effective settings for article, mobile, zoom clamping, and PDF contexts", () => {
        const raw: ReaderSettings = {
            ...baseSettings,
            flow: "paged",
            layout: "auto",
            fontSize: 18,
            zoom: 50,
        };
        expect(resolveEffectiveReaderSettings(raw, {
            isPdfFormat: false,
            isArticle: true,
            isMobileViewport: false,
        })).toMatchObject({ flow: "scroll", layout: "auto", zoom: 50 });

        expect(resolveEffectiveReaderSettings(raw, {
            isPdfFormat: false,
            isArticle: false,
            isMobileViewport: true,
        })).toMatchObject({ flow: "paged", layout: "single", zoom: 100 });

        expect(resolveEffectiveReaderSettings(raw, {
            isPdfFormat: false,
            isArticle: true,
            isMobileViewport: true,
        })).toMatchObject({ flow: "scroll", layout: "single", zoom: 50 });

        const untouched = resolveEffectiveReaderSettings(
            { ...baseSettings, flow: "paged", layout: "auto", zoom: 50 },
            { isPdfFormat: true, isArticle: true, isMobileViewport: true },
        );
        expect(untouched).toEqual({ ...baseSettings, flow: "paged", layout: "auto", zoom: 50 });
    });

    it("applies effective settings synchronously through updateReaderSettings while persisting raw values", async () => {
        const originalState = useSettingsStore.getState();
        const originalSettings = getCurrentReaderSettings();
        const rawSettings: ReaderSettings = {
            ...baseSettings,
            flow: "paged",
            layout: "auto",
            fontSize: 18,
            zoom: 100,
        };
        useSettingsStore.setState({
            settings: { ...originalState.settings, readerSettings: rawSettings },
        });
        applyReaderStyles(rawSettings);

        const doc = document.implementation.createHTMLDocument("section");
        const setAttribute = vi.fn();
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
        const engine = new FoliateEngine({});
        Object.assign(engine as object, { view, book: {} });
        try {
            await engine.init(document.createElement("div"));
            applyReaderStyles(rawSettings);
            setAttribute.mockClear();
            renderer.render.mockClear();

            const nextRaw: ReaderSettings = { ...rawSettings, fontSize: 24 };
            const effective = resolveEffectiveReaderSettings(nextRaw, {
                isPdfFormat: false,
                isArticle: true,
                isMobileViewport: true,
            });
            useSettingsStore.getState().updateReaderSettings({ fontSize: 24 }, effective);

            expect(useSettingsStore.getState().settings.readerSettings).toMatchObject({
                flow: "paged",
                layout: "auto",
                fontSize: 24,
                zoom: 100,
            });
            const setAttributeNames = setAttribute.mock.calls.map(([name]) => name);
            expect(setAttributeNames).toContain("flow");
            expect(setAttribute).toHaveBeenCalledWith("flow", "scrolled");
            expect(setAttribute).not.toHaveBeenCalledWith("flow", "paginated");
            expect(setAttribute).toHaveBeenCalledWith("max-column-count", "1");
            expect(setAttribute).not.toHaveBeenCalledWith("max-column-count", "2");
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("24px");
        } finally {
            engine.destroy();
            useSettingsStore.setState(originalState);
            applyReaderStyles(originalSettings ?? baseSettings);
        }
    });

    it("keeps rapid settings Zoom changes free of typography and ink redraw side effects", async () => {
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
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 100 });
            frames.splice(0).forEach((callback) => callback(0));
            frame.mockClear();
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
            const generation = engine.getInkLayoutGeneration();

            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 110 });
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
            expect(frame).not.toHaveBeenCalled();
            expect(frames).toHaveLength(0);
            expect(engine.getInkLayoutGeneration()).toBe(generation);
            expect(addInk).not.toHaveBeenCalled();
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(renderer.setAttribute).toHaveBeenCalledWith("view-scale", "1.5");
            const maxInlineSizeCalls = renderer.setAttribute.mock.calls.filter(
                ([name]) => name === "max-inline-size",
            );
            expect(maxInlineSizeCalls.at(-1)).toEqual(["max-inline-size", "720px"]);
        } finally {
            engine.destroy();
        }
    });

    it("cancels an active ink gesture on zoom-only settings without invalidating ink layout or redraw", async () => {
        const { frames } = installInkAnimationFrames();
        const harness = makeInkFlowHarness("paged");
        try {
            await harness.engine.init(document.createElement("div"));
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 100, flow: "paged" });
            frames.splice(0).forEach((callback) => callback(0));

            const onAdd = vi.fn();
            harness.engine.setInkDrawing({
                tool: "pen",
                color: "blue",
                widthLevel: 2,
                bookId: "book-1",
                onAdd,
            });
            const dispatch = (type: string, x: number, y: number, buttons: number) => {
                const event = new Event(type, { bubbles: true, cancelable: true });
                Object.defineProperties(event, {
                    clientX: { value: x },
                    clientY: { value: y },
                    pointerId: { value: 1 },
                    pointerType: { value: "mouse" },
                    button: { value: 0 },
                    buttons: { value: buttons },
                    isPrimary: { value: true },
                });
                harness.doc.dispatchEvent(event);
            };
            dispatch("pointerdown", 10, 20, 1);
            dispatch("pointermove", 30, 20, 1);
            expect(harness.addInk).toHaveBeenCalledWith(
                expect.any(String),
                [{ x: 10, y: 20 }, { x: 30, y: 20 }],
                expect.any(String),
                expect.any(Number),
            );

            const generation = harness.engine.getInkLayoutGeneration();
            harness.addInk.mockClear();
            harness.overlayer.removeInk.mockClear();
            harness.overlayer.redraw.mockClear();
            frames.length = 0;

            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150, flow: "paged" });

            expect(harness.attributes.get("view-scale")).toBe("1.5");
            expect(harness.engine.getInkLayoutGeneration()).toBe(generation);
            expect(frames).toHaveLength(0);
            expect(harness.addInk).not.toHaveBeenCalled();
            expect(harness.overlayer.redraw).not.toHaveBeenCalled();
            expect(harness.overlayer.removeInk).toHaveBeenCalledWith(
                expect.stringContaining("preview"),
            );

            dispatch("pointerup", 30, 20, 0);
            expect(onAdd).not.toHaveBeenCalled();
            expect(harness.engine.getInkAnnotations()).toEqual([]);
        } finally {
            harness.engine.destroy();
            frames.length = 0;
        }
    });

    it("keeps fixed-layout zoom invalidation separate from reflow view-scale", async () => {
        const harness = makeInkFlowHarness("paged");
        (harness.engine as unknown as { isFixedLayoutFormat: boolean }).isFixedLayoutFormat = true;
        try {
            await harness.engine.init(document.createElement("div"));
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 100, flow: "paged" });
            expect(harness.attributes.get("zoom")).toBe("fit-page");
            expect(harness.attributes.has("view-scale")).toBe(false);
            const generation = harness.engine.getInkLayoutGeneration();

            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150, flow: "paged" });

            expect(harness.attributes.get("zoom")).toBe("1.5");
            expect(harness.attributes.has("view-scale")).toBe(false);
            expect(harness.engine.getInkLayoutGeneration()).toBeGreaterThan(generation);
            expect(harness.engine.getViewScale()).toBe(1);
        } finally {
            harness.engine.destroy();
        }
    });

    it("swallows direct renderer view-scale failures without breaking zoom settings", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const setAttribute = vi.fn((name: string) => {
            if (name === "view-scale") throw new Error("detached renderer");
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
        Object.assign(engine as object, { view, book: {} });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 100 });
            expect(() => (engine as unknown as { applyRendererViewScale(): void }).applyRendererViewScale())
                .not.toThrow();
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
            expect(engine.getZoomLevel()).toBe(1.5);
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
        } finally {
            engine.destroy();
        }
    });

    it("redraws exactly once after a deterministic settings frame when base typography changes", async () => {
        const originalSettings = getCurrentReaderSettings();
        const { frames } = installInkAnimationFrames();
        const getStyle = installMixedAnchorMocks();
        const initialPoints = mixedV2PointsForFont(18);
        const zoomedPoints = mixedV2PointsForFont(27);
        try {
            for (const flow of ["paged", "scroll"] as const) {
                frames.length = 0;
                const harness = makeInkFlowHarness(flow);
                try {
                    await harness.engine.init(document.createElement("div"));
                    applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 100, flow });
                    expect(frames).toHaveLength(1);
                    frames.splice(0).forEach((callback) => callback(0));
                    await harness.engine.addInkAnnotation(makeMixedV2Annotation());
                    expect(harness.layoutSnapshot()).toEqual({
                        rootFontSize: "18px",
                        maxInlineSize: "720px",
                        flow: flow === "scroll" ? "scrolled" : "paginated",
                        scrolled: flow === "scroll",
                    });
                    expect(harness.addInk).toHaveBeenCalledTimes(1);
                    expect(harness.addInk).toHaveBeenLastCalledWith("v2-mixed", initialPoints, expect.any(String), 3);
                    expect(harness.strokes.get("v2-mixed")).toEqual({ points: initialPoints, width: 3 });

                    const generationBefore = harness.engine.getInkLayoutGeneration();
                    harness.addInk.mockClear();
                    harness.strokes.clear();

                    applyReaderStyles({ ...baseSettings, fontSize: 27, zoom: 100, flow });
                    expect(harness.engine.getInkLayoutGeneration()).toBeGreaterThan(generationBefore);
                    expect(harness.addInk).not.toHaveBeenCalled();
                    expect(harness.strokes.size).toBe(0);
                    expect(harness.layoutSnapshot()).toEqual({
                        rootFontSize: "27px",
                        maxInlineSize: "1080px",
                        flow: flow === "scroll" ? "scrolled" : "paginated",
                        scrolled: flow === "scroll",
                    });
                    expect(frames).toHaveLength(1);
                    const styleCallsBeforeFrame = getStyle.mock.calls.length;

                    frames.splice(0)[0](0);

                    expect(getStyle.mock.calls.length).toBeGreaterThan(styleCallsBeforeFrame);
                    expect(harness.addInk).toHaveBeenCalledTimes(1);
                    expect(harness.addInk).toHaveBeenLastCalledWith("v2-mixed", zoomedPoints, expect.any(String), 4.5);
                    expect(harness.strokes.get("v2-mixed")).toEqual({ points: zoomedPoints, width: 4.5 });
                    expect(harness.engine.getInkLayoutGeneration()).toBeGreaterThan(generationBefore);
                    expect(harness.view.search).not.toHaveBeenCalled();
                } finally {
                    harness.engine.destroy();
                    frames.length = 0;
                }
            }
        } finally {
            applyReaderStyles(originalSettings ?? baseSettings);
        }
    });

    it("keeps reflow font size and measure cap unchanged by Layout Zoom", async () => {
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
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 100 });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
            expect(renderer.setAttribute).toHaveBeenCalledWith("view-scale", "1");

            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(renderer.setAttribute).toHaveBeenLastCalledWith("view-scale", "1.5");
            expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
        } finally {
            engine.destroy();
        }
    });

    it("switches font-size and ink width to base font scale while Zoom stays view-only", async () => {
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
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
            const generation = engine.getInkLayoutGeneration();
            engine.setZoomLevel(2);
            expect(engine.getInkLayoutGeneration()).toBe(generation);
            expect(engine.getViewScale()).toBe(2);
            expect((engine as unknown as { getInkRenderScale(): number }).getInkRenderScale()).toBe(1);
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");

            applyReaderStyles({ ...baseSettings, fontSize: 36, zoom: 150 });
            expect((engine as unknown as { getInkRenderScale(): number }).getInkRenderScale()).toBe(2);
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("36px");
            expect(engine.getInkLayoutGeneration()).toBeGreaterThan(generation);
        } finally {
            engine.destroy();
        }
    });

    it("keeps getViewScale finite for zero, NaN, and fixed-layout zoom inputs", () => {
        const { engine, renderer } = makeEngine(baseSettings);
        try {
            engine.setZoomLevel(0);
            expect(engine.getViewScale()).toBe(1);
            expect(Number.isFinite(engine.getViewScale())).toBe(true);

            engine.setZoomLevel(Number.NaN);
            expect(engine.getViewScale()).toBe(1);
            expect(Number.isFinite(engine.getViewScale())).toBe(true);

            engine.setZoomLevel(Number.POSITIVE_INFINITY);
            expect(engine.getViewScale()).toBe(4);
            expect(Number.isFinite(engine.getViewScale())).toBe(true);

            renderer.setAttribute.mockClear();
            (engine as unknown as { isFixedLayoutFormat: boolean }).isFixedLayoutFormat = true;
            for (const zoom of [0, Number.NaN, 0.5, 1, 1.5, 2]) {
                engine.setZoomLevel(zoom);
                expect(engine.getViewScale()).toBe(1);
                expect(Number.isFinite(engine.getViewScale())).toBe(true);
            }
            expect(renderer.setAttribute.mock.calls.some(([name]) => name === "view-scale")).toBe(false);
        } finally {
            engine.destroy();
        }
    });

    it("updates fixed-layout zoom attribute on zoom-only settings changes", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const attributes = new Map<string, string>();
        const setAttribute = vi.fn((name: string, value: string) => {
            attributes.set(name, value);
        });
        const removeAttribute = vi.fn((name: string) => {
            attributes.delete(name);
        });
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute,
            removeAttribute,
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
        Object.assign(engine as object, {
            view,
            book: {},
            format: "pdf",
            isFixedLayoutFormat: true,
        });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, zoom: 100 });
            expect(attributes.get("zoom")).toBe("fit-page");

            applyReaderStyles({ ...baseSettings, zoom: 150 });
            expect(attributes.get("zoom")).toBe("1.5");

            applyReaderStyles({ ...baseSettings, zoom: 100 });
            expect(attributes.get("zoom")).toBe("fit-page");
            expect(setAttribute.mock.calls.some(([name]) => name === "view-scale")).toBe(false);
        } finally {
            engine.destroy();
        }
    });

    it("syncs a base layout change from applyTheme back through external style changes", async () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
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
        Object.assign(engine as object, { view, book: {}, layout: "auto" });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, layout: "auto" });
            expect(attributes.get("max-column-count")).toBe("2");

            engine.applyTheme({ layout: "single" });
            expect(frames.length).toBeGreaterThan(0);
            frames.splice(0).forEach((callback) => callback(0));
            expect(attributes.get("max-column-count")).toBe("1");

            applyReaderStyles({ ...baseSettings, layout: "auto" });
            expect(attributes.get("max-column-count")).toBe("2");
        } finally {
            engine.destroy();
        }
    });

    it("treats enableAnimations as a base style change", async () => {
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
            applyReaderStyles({ ...baseSettings, enableAnimations: false });
            expect(renderer.removeAttribute).toHaveBeenCalledWith("animated");
            renderer.setAttribute.mockClear();

            applyReaderStyles({ ...baseSettings, enableAnimations: true });
            expect(renderer.setAttribute).toHaveBeenCalledWith("animated", "");
        } finally {
            engine.destroy();
        }
    });

    it("syncs renderer flow back after setFlow and an external paged style change", async () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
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
        Object.assign(engine as object, { view, book: {} });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, flow: "paged" });
            expect(attributes.get("flow")).toBe("paginated");

            engine.setFlow("scroll");
            frames.splice(0).forEach((callback) => callback(0));
            expect(attributes.get("flow")).toBe("scrolled");

            applyReaderStyles({ ...baseSettings, flow: "paged" });
            expect(attributes.get("flow")).toBe("paginated");
        } finally {
            engine.destroy();
        }
    });

    it("syncs renderer columns back after setLayout and an external auto layout change", async () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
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
        Object.assign(engine as object, { view, book: {}, layout: "auto" });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, layout: "auto" });
            expect(attributes.get("max-column-count")).toBe("2");

            engine.setLayout("single");
            frames.splice(0).forEach((callback) => callback(0));
            expect(attributes.get("max-column-count")).toBe("1");

            applyReaderStyles({ ...baseSettings, layout: "auto" });
            expect(attributes.get("max-column-count")).toBe("2");
        } finally {
            engine.destroy();
        }
    });

    it("refreshes styles after setTheme and an external theme change back to the previous theme", async () => {
        const frames: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
            frames.push(callback);
            return frames.length;
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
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
        const cssOf = (result: string | [string, string]) => Array.isArray(result) ? result[1] : result;
        try {
            applyReaderStyles({ ...baseSettings, theme: "dark" });
            expect(renderer.setStyles).toHaveBeenCalled();
            const darkCss = cssOf(renderer.setStyles.mock.calls.at(-1)![0] as string | [string, string]);
            frames.splice(0).forEach((callback) => callback(0));
            renderer.setStyles.mockClear();

            engine.setTheme("light");
            frames.splice(0).forEach((callback) => callback(0));
            expect(renderer.setStyles).toHaveBeenCalled();
            const lightCss = cssOf(renderer.setStyles.mock.calls.at(-1)![0] as string | [string, string]);
            expect(lightCss).not.toBe(darkCss);
            renderer.setStyles.mockClear();

            applyReaderStyles({ ...baseSettings, theme: "dark" });
            expect(renderer.setStyles).toHaveBeenCalled();
            expect(cssOf(renderer.setStyles.mock.calls.at(-1)![0] as string | [string, string])).toBe(darkCss);
        } finally {
            engine.destroy();
        }
    });

    it("refreshes fixed-layout zoom attribute, CSS, and ink for applyTheme zoom", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const attributes = new Map<string, string>();
        const setAttribute = vi.fn((name: string, value: string) => {
            attributes.set(name, value);
        });
        const removeAttribute = vi.fn((name: string) => {
            attributes.delete(name);
        });
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute,
            removeAttribute,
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
        Object.assign(engine as object, {
            view,
            book: {},
            format: "pdf",
            isFixedLayoutFormat: true,
        });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, zoom: 100 });
            expect(attributes.get("zoom")).toBe("fit-page");
            renderer.setStyles.mockClear();
            const generation = engine.getInkLayoutGeneration();

            engine.applyTheme({ zoom: 150 });
            expect(attributes.get("zoom")).toBe("1.5");
            expect(renderer.setStyles).toHaveBeenCalled();
            const styles = renderer.setStyles.mock.calls.at(-1)![0] as string | [string, string];
            const css = Array.isArray(styles) ? styles[1] : styles;
            expect(css).toContain("calc(18px * var(--reader-zoom, 1))");
            expect(engine.getInkLayoutGeneration()).toBeGreaterThan(generation);
            expect(setAttribute.mock.calls.some(([name]) => name === "view-scale")).toBe(false);

            engine.applyTheme({ zoom: 100 });
            expect(attributes.get("zoom")).toBe("fit-page");
            expect(setAttribute.mock.calls.some(([name]) => name === "view-scale")).toBe(false);
        } finally {
            engine.destroy();
        }
    });
});

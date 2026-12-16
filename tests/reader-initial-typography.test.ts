// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Annotation, ReaderSettings } from "../src/core/types";
import { applyReaderStyles, getCurrentReaderSettings } from "../src/core/lib/design-tokens";
import { useSettingsStore } from "../src/core/store";

interface FakeFoliateViewShape {
    doc: Document;
    overlayer: {
        addInk: ReturnType<typeof vi.fn>;
        removeInk: ReturnType<typeof vi.fn>;
        clearInk: ReturnType<typeof vi.fn>;
        redraw: ReturnType<typeof vi.fn>;
        hitTest: ReturnType<typeof vi.fn>;
    };
    attributes: Map<string, string>;
    renderer: {
        setAttribute: (name: string, value: string) => void;
        removeAttribute: (name: string) => void;
        getContents: () => Array<{ index: number; doc: Document; overlayer: unknown }>;
        render: ReturnType<typeof vi.fn>;
    };
    goTo: ReturnType<typeof vi.fn>;
}

const mockState = vi.hoisted(() => ({
    views: [] as FakeFoliateViewShape[],
}));

vi.mock("../src/features/reader/foliate-js-runtime/view.js", () => {
    class FakeFoliateView extends HTMLElement {
        doc: Document;
        overlayer: FakeFoliateViewShape["overlayer"];
        attributes = new Map<string, string>();
        renderer: FakeFoliateViewShape["renderer"];
        history = { canGoBack: false, canGoForward: false, addEventListener: vi.fn() };
        mediaOverlay = undefined;

        constructor() {
            super();
            this.doc = document.implementation.createHTMLDocument("section");
            Object.defineProperty(this.doc, "defaultView", { configurable: true, value: window });
            this.doc.body.innerHTML = "<p>Hello</p><img id='pic'>";
            this.overlayer = {
                addInk: vi.fn(),
                removeInk: vi.fn(),
                clearInk: vi.fn(),
                redraw: vi.fn(),
                hitTest: vi.fn(() => []),
            };
            const attributes = this.attributes;
            this.renderer = {
                getContents: () => [{ index: 0, doc: this.doc, overlayer: this.overlayer }],
                setAttribute: (name: string, value: string) => {
                    attributes.set(name, value);
                },
                removeAttribute: (name: string) => {
                    attributes.delete(name);
                },
                setStyles: vi.fn(),
                render: vi.fn(),
                size: 400,
                pages: 1,
                viewSize: 800,
            };
            Object.defineProperty(this.renderer, "scrolled", {
                configurable: true,
                get: () => this.attributes.get("flow") === "scrolled",
            });
            mockState.views.push(this as unknown as FakeFoliateViewShape);
        }

        resolveNavigation(target: string) {
            if (target === "text-cfi") {
                const text = this.doc.querySelector("p")?.firstChild as Text | null;
                return {
                    index: 0,
                    anchor: (targetDoc: Document) => {
                        const range = targetDoc.createRange();
                        range.setStart(text ?? targetDoc.body, 0);
                        range.setEnd(text ?? targetDoc.body, 1);
                        return range;
                    },
                };
            }
            if (target === "block-cfi") {
                return { index: 0, anchor: () => this.doc.querySelector("p") };
            }
            if (target === "img-cfi") {
                return { index: 0, anchor: () => this.doc.querySelector("img") };
            }
            return null;
        }

        resolveCFI = vi.fn();
        getSectionFractions = () => [0, 1];
        open = vi.fn(async () => undefined);
        close = vi.fn();
        goTo = vi.fn(async () => {
            this.dispatchEvent(new CustomEvent("load", {
                detail: { doc: this.doc, index: 0 },
            }));
        });
    }
    if (!customElements.get("foliate-view")) {
        customElements.define("foliate-view", FakeFoliateView);
    }
    return {
        makeBook: vi.fn(async (file: File) => ({
            metadata: { title: file.name, author: "Author" },
            toc: [],
            sections: [{ id: "s0", linear: "yes", size: 100 }],
            destroy: vi.fn(),
        })),
        Overlayer: class {},
    };
});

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

function domRect(left: number, top: number, width: number, height: number): DOMRect {
    return {
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        x: left,
        y: top,
        toJSON: () => ({}),
    } as DOMRect;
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
        id: "initial-v2-mixed",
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

function installAnimationFrameQueue() {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrameId = 1;
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
        const id = nextFrameId++;
        frames.set(id, callback);
        return id;
    }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => {
        frames.delete(id);
    }));
    return {
        flush() {
            let guard = 0;
            while (frames.size > 0 && guard < 50) {
                guard += 1;
                const pending = Array.from(frames.entries());
                frames.clear();
                for (const [, callback] of pending) callback(0);
            }
        },
    };
}

const rangeRectDescriptor = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
const originalStoreState = useSettingsStore.getState();

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockState.views.length = 0;
    document.body.innerHTML = "";
    useSettingsStore.setState(originalStoreState);
    applyReaderStyles(baseSettings);
    if (rangeRectDescriptor) Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeRectDescriptor);
    else delete (Range.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
});

describe("initial open effective typography", () => {
    it.each([
        {
            name: "paged",
            flow: "paged" as const,
            layout: "auto" as const,
            fontSize: 24,
            zoom: 150,
            expectedFontSize: 24,
            expectedFlowAttribute: "paginated",
            expectedMeasureCap: "960px",
            expectedColumns: "2",
            expectedViewScale: "1.5",
            expectedInkWidth: 3 * (24 / 18),
        },
        {
            name: "scroll",
            flow: "scroll" as const,
            layout: "single" as const,
            fontSize: 18,
            zoom: 150,
            expectedFontSize: 18,
            expectedFlowAttribute: "scrolled",
            expectedMeasureCap: "720px",
            expectedColumns: "1",
            expectedViewScale: "1.5",
            expectedInkWidth: 3,
        },
    ])("applies effective typography and measure cap during initial $name open", async ({
        name,
        flow,
        layout,
        fontSize,
        zoom,
        expectedFontSize,
        expectedFlowAttribute,
        expectedMeasureCap,
        expectedColumns,
        expectedViewScale,
        expectedInkWidth,
    }) => {
        const { FoliateEngine } = await import("../src/features/reader/engines/foliate-engine");
        const originalSettings = getCurrentReaderSettings();
        const originalState = useSettingsStore.getState();
        const rawSettings: ReaderSettings = {
            ...baseSettings,
            flow,
            layout,
            fontSize,
            zoom,
        };
        useSettingsStore.setState({
            settings: { ...originalState.settings, readerSettings: rawSettings },
        });
        applyReaderStyles(rawSettings);

        const animationFrames = installAnimationFrameQueue();
        vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => {
            const ownerRoot = element?.ownerDocument?.documentElement;
            const cssFontSize = ownerRoot?.style.getPropertyValue("font-size") || "18px";
            return { fontSize: cssFontSize, getPropertyValue: () => "" } as unknown as CSSStyleDeclaration;
        });
        Object.defineProperty(Range.prototype, "getBoundingClientRect", {
            configurable: true,
            writable: true,
            value: () => domRect(100, 80, 20, 30),
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const engine = new FoliateEngine({});
        try {
            await engine.init(container);
            await engine.open(
                new Uint8Array(64).buffer,
                `initial-${name}.epub`,
                undefined,
                layout,
                undefined,
                flow,
                zoom,
                10,
                "epub",
            );
            animationFrames.flush();

            const view = mockState.views.at(-1);
            expect(view).toBeDefined();
            const doc = view!.doc;
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe(`${expectedFontSize}px`);
            expect(view!.attributes.get("flow")).toBe(expectedFlowAttribute);
            expect(view!.attributes.get("max-inline-size")).toBe(expectedMeasureCap);
            expect(view!.attributes.get("max-column-count")).toBe(expectedColumns);
            expect(view!.attributes.get("view-scale")).toBe(expectedViewScale);

            const p = doc.querySelector("p") as HTMLElement;
            const img = doc.querySelector("img") as HTMLElement;
            Object.defineProperty(p, "getBoundingClientRect", {
                configurable: true,
                value: () => domRect(20, 40, 300, 120),
            });
            Object.defineProperty(img, "getBoundingClientRect", {
                configurable: true,
                value: () => domRect(30, 200, 200, 100),
            });

            await engine.addInkAnnotation(makeMixedV2Annotation());
            expect(view!.overlayer.addInk).toHaveBeenCalledTimes(1);
            expect(view!.overlayer.addInk).toHaveBeenLastCalledWith(
                "initial-v2-mixed",
                mixedV2PointsForFont(expectedFontSize),
                expect.any(String),
                expectedInkWidth,
            );
        } finally {
            engine.destroy();
            useSettingsStore.setState(originalState);
            applyReaderStyles(originalSettings ?? baseSettings);
        }
    });

    it.each([
        {
            name: "missing",
            initialLocation: undefined,
            expectedGoTo: [{ index: 0, fraction: 0 }],
        },
        {
            name: "invalid",
            initialLocation: "not-a-valid-cfi",
            expectedGoTo: ["not-a-valid-cfi", { index: 0, fraction: 0 }],
        },
    ])("opens at the start with view-scale at zoom 150 when the saved location is $name", async ({
        name,
        initialLocation,
        expectedGoTo,
    }) => {
        const { FoliateEngine } = await import("../src/features/reader/engines/foliate-engine");
        const originalSettings = getCurrentReaderSettings();
        const originalState = useSettingsStore.getState();
        const rawSettings: ReaderSettings = {
            ...baseSettings,
            flow: "paged",
            layout: "auto",
            fontSize: 18,
            zoom: 150,
        };
        useSettingsStore.setState({
            settings: { ...originalState.settings, readerSettings: rawSettings },
        });
        applyReaderStyles(rawSettings);

        const animationFrames = installAnimationFrameQueue();
        vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => {
            const ownerRoot = element?.ownerDocument?.documentElement;
            const cssFontSize = ownerRoot?.style.getPropertyValue("font-size") || "18px";
            return { fontSize: cssFontSize, getPropertyValue: () => "" } as unknown as CSSStyleDeclaration;
        });

        const container = document.createElement("div");
        document.body.appendChild(container);
        const engine = new FoliateEngine({});
        try {
            await engine.init(container);
            await engine.open(
                new Uint8Array(64).buffer,
                `initial-${name}-location.epub`,
                initialLocation,
                "auto",
                undefined,
                "paged",
                150,
                10,
                "epub",
            );
            animationFrames.flush();

            const view = mockState.views.at(-1);
            expect(view).toBeDefined();
            expect(view!.doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(view!.attributes.get("flow")).toBe("paginated");
            expect(view!.attributes.get("max-inline-size")).toBe("720px");
            expect(view!.attributes.get("view-scale")).toBe("1.5");
            expect(view!.goTo.mock.calls).toEqual(expectedGoTo.map((target) => [target]));
        } finally {
            engine.destroy();
            useSettingsStore.setState(originalState);
            applyReaderStyles(originalSettings ?? baseSettings);
        }
    });
});

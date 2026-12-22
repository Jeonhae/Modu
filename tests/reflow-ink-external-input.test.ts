// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    FoliateInkInteractionController,
    type ReflowInkPointerInput,
} from "../src/features/reader/engines/foliate-ink-interaction";
import { INK_PREVIEW_KEY } from "../src/features/reader/engines/foliate-ink-core";
import {
    FoliateInkRenderer,
    type FoliateInkRenderHost,
} from "../src/features/reader/engines/foliate-ink-render-cache";

afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

interface RectInit {
    left: number;
    top: number;
    width: number;
    height: number;
}

function domRect(rect: RectInit): DOMRect {
    return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
    } as DOMRect;
}

function mockElementRect(element: Element, rect: RectInit): void {
    Object.defineProperty(element, "getBoundingClientRect", {
        configurable: true,
        writable: true,
        value: () => domRect(rect),
    });
}

function makeOverlayerMock() {
    const strokes = new Map<string, { points: Array<{ x: number; y: number }>; color: string; width: number }>();
    const addInk = vi.fn((key: string, points: Array<{ x: number; y: number }>, color: string, width: number) => {
        strokes.set(key, { points: points.map((point) => ({ ...point })), color, width });
    });
    const removeInk = vi.fn((key: string) => {
        strokes.delete(key);
    });
    return {
        overlayer: { addInk, removeInk, clearInk: vi.fn(), redraw: vi.fn(), hitTest: vi.fn(() => []) },
        addInk,
        removeInk,
        strokes,
    };
}

function makeSectionDoc(rect: RectInit = { left: 0, top: 0, width: 400, height: 800 }) {
    const doc = document.implementation.createHTMLDocument("section");
    Object.defineProperty(doc, "defaultView", { configurable: true, value: window });
    doc.body.innerHTML = "<p>Hello</p>";
    mockElementRect(doc.documentElement, rect);
    const paragraph = doc.querySelector("p") as HTMLParagraphElement;
    mockElementRect(paragraph, { left: 0, top: 0, width: 300, height: 120 });
    return { doc, paragraph };
}

function makeExternalHarness(options: { isComic?: boolean; isFixedLayout?: boolean } = {}) {
    const { doc, paragraph } = makeSectionDoc();
    const mock = makeOverlayerMock();
    const contents: Array<{ index: number; doc: Document; overlayer: unknown }> = [];
    const view = {
        renderer: { getContents: () => contents },
        getCFI: vi.fn(() => "block-cfi"),
        resolveNavigation: vi.fn(),
    };
    const renderHost: FoliateInkRenderHost = {
        getView: () => view,
        getBook: () => ({}),
        getRenderScale: () => 1,
    };
    const renderer = new FoliateInkRenderer(renderHost);
    const interaction = new FoliateInkInteractionController({
        getView: () => view,
        getRenderScale: () => 1,
        isFixedLayout: () => options.isFixedLayout ?? false,
        ...(options.isComic !== undefined ? { isComic: () => options.isComic! } : {}),
    }, renderer);
    const setCaptureSpies: Array<ReturnType<typeof vi.fn>> = [];
    for (const element of [doc.documentElement, doc.body, paragraph]) {
        const setPointerCapture = vi.fn();
        Object.defineProperty(element, "setPointerCapture", { configurable: true, value: setPointerCapture });
        Object.defineProperty(element, "releasePointerCapture", { configurable: true, value: vi.fn() });
        setCaptureSpies.push(setPointerCapture);
    }
    const attachContent = () => {
        contents.push({ index: 0, doc, overlayer: mock.overlayer });
    };
    return { interaction, renderer, doc, paragraph, mock, contents, view, setCaptureSpies, attachContent };
}

function handleInput(
    interaction: FoliateInkInteractionController,
    doc: Document,
    phase: ReflowInkPointerInput["phase"],
    overrides: Partial<ReflowInkPointerInput> = {},
): boolean {
    return interaction.handleReflowPointer({
        phase,
        pointerId: 7,
        pointerType: "pen",
        button: 0,
        isPrimary: true,
        clientX: 10,
        clientY: 20,
        doc,
        sectionIndex: 0,
        ...overrides,
    });
}

describe("reflow external ink pointer input", () => {
    it("draws and commits a reflow stroke with coalesced points without capturing iframe elements", () => {
        const harness = makeExternalHarness();
        harness.interaction.configure({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
        harness.attachContent();

        expect(handleInput(harness.interaction, harness.doc, "down", { clientX: 10, clientY: 20 })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(true);

        expect(handleInput(harness.interaction, harness.doc, "move", {
            clientX: 30,
            clientY: 20,
            coalesced: [{ x: 15, y: 20 }, { x: 20, y: 20 }],
        })).toBe(true);
        expect(harness.mock.addInk).toHaveBeenCalledWith(
            INK_PREVIEW_KEY,
            expect.any(Array),
            expect.any(String),
            expect.any(Number),
        );

        expect(handleInput(harness.interaction, harness.doc, "up", { clientX: 50, clientY: 20 })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(false);

        const annotations = harness.renderer.getAnnotations();
        expect(annotations).toHaveLength(1);
        expect(annotations[0].ink?.kind).toBe("reflow");
        expect(harness.doc.documentElement.style.getPropertyValue("touch-action")).toBe("");
        for (const spy of harness.setCaptureSpies) {
            expect(spy).not.toHaveBeenCalled();
        }
        harness.interaction.destroy();
    });

    it("clears the live preview without committing when the cancel phase arrives", () => {
        const harness = makeExternalHarness();
        harness.interaction.configure({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
        harness.attachContent();

        expect(handleInput(harness.interaction, harness.doc, "down", { clientX: 10, clientY: 20 })).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "move", {
            clientX: 30,
            clientY: 20,
            coalesced: [{ x: 15, y: 20 }, { x: 20, y: 20 }],
        })).toBe(true);
        expect(harness.mock.addInk).toHaveBeenCalledWith(
            INK_PREVIEW_KEY,
            expect.any(Array),
            expect.any(String),
            expect.any(Number),
        );

        expect(handleInput(harness.interaction, harness.doc, "cancel", { clientX: 25, clientY: 20 })).toBe(true);

        expect(harness.interaction.hasActiveGesture()).toBe(false);
        expect(harness.mock.removeInk).toHaveBeenCalledWith(INK_PREVIEW_KEY);
        expect(harness.renderer.getAnnotations()).toEqual([]);
        for (const spy of harness.setCaptureSpies) {
            expect(spy).not.toHaveBeenCalled();
        }
        harness.interaction.destroy();
    });

    it("routes external eraser input without capturing iframe elements", () => {
        const harness = makeExternalHarness();
        harness.interaction.configure({ tool: "eraser", color: "blue", widthLevel: 2, bookId: "book-1" });
        harness.attachContent();

        expect(handleInput(harness.interaction, harness.doc, "down", { pointerId: 8, clientX: 10, clientY: 20 })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "move", {
            pointerId: 8,
            clientX: 30,
            clientY: 20,
            coalesced: [{ x: 20, y: 20 }],
        })).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "up", { pointerId: 8, clientX: 50, clientY: 20 })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(false);
        for (const spy of harness.setCaptureSpies) {
            expect(spy).not.toHaveBeenCalled();
        }
        harness.interaction.destroy();
    });

    it("returns false for non-drawing tools, comics, and fixed-layout hosts", () => {
        const nonDrawing = makeExternalHarness();
        nonDrawing.attachContent();
        expect(handleInput(nonDrawing.interaction, nonDrawing.doc, "down")).toBe(false);
        expect(nonDrawing.interaction.hasActiveGesture()).toBe(false);

        const comic = makeExternalHarness({ isComic: true });
        comic.interaction.configure({ tool: "pen", bookId: "book-1" });
        comic.attachContent();
        expect(handleInput(comic.interaction, comic.doc, "down")).toBe(false);
        expect(comic.interaction.hasActiveGesture()).toBe(false);

        const fixedLayout = makeExternalHarness({ isFixedLayout: true });
        fixedLayout.interaction.configure({ tool: "pen", bookId: "book-1" });
        fixedLayout.attachContent();
        expect(handleInput(fixedLayout.interaction, fixedLayout.doc, "down")).toBe(false);
        expect(fixedLayout.interaction.hasActiveGesture()).toBe(false);

        nonDrawing.interaction.destroy();
        comic.interaction.destroy();
        fixedLayout.interaction.destroy();
    });
});

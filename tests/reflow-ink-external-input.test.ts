// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Annotation } from "../src/core/types";
import { INK_PLACEHOLDER_TEXT } from "../src/core/lib/ink-annotation";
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

function makeReflowAnnotation(id: string): Annotation {
    return {
        id,
        bookId: "book-1",
        type: "note",
        location: "section:0",
        selectedText: INK_PLACEHOLDER_TEXT,
        color: "blue",
        createdAt: new Date(2026, 11, 22, 12, 0, 0),
        ink: {
            version: 1,
            kind: "reflow",
            color: "blue",
            widthLevel: 2,
            sectionIndex: 0,
            points: [
                { kind: "section", fx: 0.1, fy: 0.125 },
                { kind: "section", fx: 0.75, fy: 0.125 },
            ],
        },
    };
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

function dispatchDomPointer(
    target: EventTarget,
    type: string,
    init: { pointerId?: number; clientX?: number; clientY?: number; button?: number; isPrimary?: boolean } = {},
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        pointerId: { value: init.pointerId ?? 7 },
        clientX: { value: init.clientX ?? 0 },
        clientY: { value: init.clientY ?? 0 },
        button: { value: init.button ?? 0 },
        isPrimary: { value: init.isPrimary ?? true },
    });
    target.dispatchEvent(event);
    return event;
}

describe("reflow external ink pointer input", () => {
    it("draws and commits coalesced section-local points while auto-enabling external mode", () => {
        const harness = makeExternalHarness();
        harness.attachContent();
        harness.interaction.configure({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
        // Default iframe mode initially attached styles. External input must
        // auto-enable and detach them before drawing.
        expect(harness.doc.documentElement.style.getPropertyValue("touch-action")).toBe("none");
        const addLocalStroke = vi.spyOn(harness.renderer, "addLocalStroke");

        expect(handleInput(harness.interaction, harness.doc, "down", { clientX: 10, clientY: 20 })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(true);
        expect(harness.doc.documentElement.style.getPropertyValue("touch-action")).toBe("");
        expect(harness.doc.body.style.getPropertyValue("user-select")).toBe("");

        expect(handleInput(harness.interaction, harness.doc, "move", {
            clientX: 30,
            clientY: 20,
            coalesced: [{ x: 15, y: 20 }, { x: 20, y: 20 }],
        })).toBe(true);
        expect(harness.mock.addInk).toHaveBeenCalledWith(
            INK_PREVIEW_KEY,
            [{ x: 10, y: 20 }, { x: 15, y: 20 }, { x: 20, y: 20 }],
            expect.any(String),
            expect.any(Number),
        );
        expect(harness.mock.strokes.get(INK_PREVIEW_KEY)?.points).toEqual([
            { x: 10, y: 20 },
            { x: 15, y: 20 },
            { x: 20, y: 20 },
        ]);

        expect(handleInput(harness.interaction, harness.doc, "up", { clientX: 50, clientY: 40 })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(false);

        expect(addLocalStroke).toHaveBeenCalledTimes(1);
        const [, seed] = addLocalStroke.mock.calls[0];
        expect(seed).toEqual({
            sectionIndex: 0,
            doc: harness.doc,
            points: [{ x: 10, y: 20 }, { x: 20, y: 20 }, { x: 50, y: 40 }],
        });

        const annotations = harness.renderer.getAnnotations();
        expect(annotations).toHaveLength(1);
        expect(annotations[0].ink?.kind).toBe("reflow");
        expect(harness.doc.documentElement.style.getPropertyValue("touch-action")).toBe("");
        for (const spy of harness.setCaptureSpies) {
            expect(spy).not.toHaveBeenCalled();
        }
        harness.interaction.destroy();
    });

    it("ignores parent capture pointer events for external strokes while window blur still cancels", () => {
        const harness = makeExternalHarness();
        harness.attachContent();
        harness.interaction.setExternalReflowInput(true);
        harness.interaction.configure({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
        const parentSurface = document.createElement("div");
        document.body.appendChild(parentSurface);

        expect(handleInput(harness.interaction, harness.doc, "down", { pointerId: 7, clientX: 10, clientY: 20 })).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "move", {
            pointerId: 7,
            clientX: 30,
            clientY: 20,
            coalesced: [{ x: 15, y: 20 }, { x: 20, y: 20 }],
        })).toBe(true);
        expect(harness.mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);

        const parentUp = dispatchDomPointer(parentSurface, "pointerup", {
            pointerId: 7,
            clientX: 50,
            clientY: 40,
            button: 0,
        });
        expect(parentUp.defaultPrevented).toBe(false);
        expect(harness.interaction.hasActiveGesture()).toBe(true);
        expect(harness.mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);

        expect(handleInput(harness.interaction, harness.doc, "up", {
            pointerId: 7,
            clientX: 50,
            clientY: 40,
        })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(false);
        const annotations = harness.renderer.getAnnotations();
        expect(annotations).toHaveLength(1);
        expect(annotations[0].ink?.kind).toBe("reflow");

        // Window blur still cancels an external gesture without committing.
        expect(handleInput(harness.interaction, harness.doc, "down", { pointerId: 9, clientX: 10, clientY: 20 })).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "move", {
            pointerId: 9,
            clientX: 30,
            clientY: 20,
            coalesced: [{ x: 15, y: 20 }, { x: 20, y: 20 }],
        })).toBe(true);
        expect(harness.mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);

        window.dispatchEvent(new Event("blur"));
        expect(harness.interaction.hasActiveGesture()).toBe(false);
        expect(harness.mock.strokes.has(INK_PREVIEW_KEY)).toBe(false);
        expect(handleInput(harness.interaction, harness.doc, "up", {
            pointerId: 9,
            clientX: 50,
            clientY: 40,
        })).toBe(true);
        expect(harness.renderer.getAnnotations()).toHaveLength(1);
        harness.interaction.destroy();
    });

    it("does not attach iframe listeners or styles when external input mode is enabled before configure", () => {
        const harness = makeExternalHarness();
        harness.attachContent();
        const docAdd = vi.spyOn(harness.doc, "addEventListener");
        const rootAdd = vi.spyOn(harness.doc.documentElement, "addEventListener");
        const bodyAdd = vi.spyOn(harness.doc.body, "addEventListener");

        harness.interaction.setExternalReflowInput(true);
        harness.interaction.configure({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });

        const iframeListenerTypes = new Set([
            "pointerdown",
            "pointermove",
            "pointerup",
            "pointercancel",
            "lostpointercapture",
            "pointerleave",
            "pointerout",
            "contextmenu",
            "selectstart",
            "dragstart",
            "click",
            "dblclick",
            "touchstart",
            "touchmove",
            "touchend",
            "touchcancel",
        ]);
        for (const spy of [docAdd, rootAdd, bodyAdd]) {
            const listened = spy.mock.calls.map(([type]) => String(type));
            expect(listened.filter((type) => iframeListenerTypes.has(type))).toEqual([]);
        }
        for (const element of [harness.doc.documentElement, harness.doc.body]) {
            expect(element.style.getPropertyValue("touch-action")).toBe("");
            expect(element.style.getPropertyValue("user-select")).toBe("");
            expect(element.style.getPropertyValue("-webkit-user-select")).toBe("");
        }

        expect(handleInput(harness.interaction, harness.doc, "down", { pointerId: 11, clientX: 10, clientY: 20 })).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "move", {
            pointerId: 11,
            clientX: 30,
            clientY: 20,
            coalesced: [{ x: 15, y: 20 }, { x: 20, y: 20 }],
        })).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "up", {
            pointerId: 11,
            clientX: 50,
            clientY: 40,
        })).toBe(true);
        expect(harness.renderer.getAnnotations()).toHaveLength(1);
        for (const spy of harness.setCaptureSpies) {
            expect(spy).not.toHaveBeenCalled();
        }
        harness.interaction.destroy();
    });

    it("detaches existing iframe reflow sessions and restores styles when external mode is enabled", () => {
        const harness = makeExternalHarness();
        harness.attachContent();
        harness.interaction.configure({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
        expect(harness.doc.documentElement.style.getPropertyValue("touch-action")).toBe("none");
        expect(harness.doc.body.style.getPropertyValue("user-select")).toBe("none");
        const docRemove = vi.spyOn(harness.doc, "removeEventListener");
        const rootRemove = vi.spyOn(harness.doc.documentElement, "removeEventListener");

        harness.interaction.setExternalReflowInput(true);
        for (const element of [harness.doc.documentElement, harness.doc.body]) {
            expect(element.style.getPropertyValue("touch-action")).toBe("");
            expect(element.style.getPropertyValue("user-select")).toBe("");
        }
        const removedTypes = new Set([
            ...docRemove.mock.calls.map(([type]) => String(type)),
            ...rootRemove.mock.calls.map(([type]) => String(type)),
        ]);
        for (const type of [
            "pointerdown",
            "pointermove",
            "pointerup",
            "pointercancel",
            "pointerleave",
            "pointerout",
            "click",
            "touchstart",
        ]) {
            expect(removedTypes.has(type), `removed ${type}`).toBe(true);
        }
        const iframeDown = dispatchDomPointer(harness.doc, "pointerdown", {
            pointerId: 12,
            clientX: 10,
            clientY: 20,
        });
        expect(iframeDown.defaultPrevented).toBe(false);
        expect(harness.interaction.hasActiveGesture()).toBe(false);

        harness.interaction.setExternalReflowInput(false);
        expect(harness.doc.documentElement.style.getPropertyValue("touch-action")).toBe("none");
        expect(harness.doc.body.style.getPropertyValue("user-select")).toBe("none");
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
            [{ x: 10, y: 20 }, { x: 15, y: 20 }, { x: 20, y: 20 }],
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

    it("removes a seeded reflow stroke through external eraser input without capturing iframe elements", () => {
        const harness = makeExternalHarness();
        harness.attachContent();
        harness.interaction.setExternalReflowInput(true);
        const onRemove = vi.fn();
        harness.interaction.configure({
            tool: "eraser",
            color: "blue",
            widthLevel: 2,
            bookId: "book-1",
            onRemove,
        });
        const annotation = makeReflowAnnotation("stroke-1");
        harness.renderer.addLocalStroke(annotation, {
            sectionIndex: 0,
            doc: harness.doc,
            points: [{ x: 40, y: 100 }, { x: 300, y: 100 }],
        });
        expect(harness.renderer.getAnnotations().map((entry) => entry.id)).toEqual(["stroke-1"]);
        harness.mock.addInk.mockClear();

        expect(handleInput(harness.interaction, harness.doc, "down", {
            pointerId: 8,
            clientX: 50,
            clientY: 100,
        })).toBe(true);
        expect(harness.interaction.hasActiveGesture()).toBe(true);
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove).toHaveBeenCalledWith(annotation);
        expect(harness.renderer.getAnnotations()).toEqual([]);
        expect(harness.mock.removeInk).toHaveBeenCalledWith("stroke-1");

        expect(handleInput(harness.interaction, harness.doc, "move", {
            pointerId: 8,
            clientX: 70,
            clientY: 100,
            coalesced: [{ x: 60, y: 100 }],
        })).toBe(true);
        expect(handleInput(harness.interaction, harness.doc, "up", {
            pointerId: 8,
            clientX: 90,
            clientY: 100,
        })).toBe(true);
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

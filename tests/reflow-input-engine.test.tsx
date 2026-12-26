// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import {
    INK_PREVIEW_KEY,
    buildReflowInkAnnotationV2,
} from "../src/features/reader/engines/foliate-ink-core";
import {
    SELECTION_CAPTURE_DELAY,
    SELECTION_TOUCH_SETTLE_DELAY,
} from "../src/features/reader/lib/selection-lifecycle";
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
import { isTextAnnotation } from "../src/core/lib/ink-annotation";
import type { Annotation } from "../src/core/types";

const PEN_CURSOR = annotationToolCursorCss("pen");
const HIGHLIGHT_CURSOR = annotationToolCursorCss("highlight");

function mockRect(element: Element, left: number, top: number, width: number, height: number) {
    Object.defineProperty(element, "getBoundingClientRect", {
        configurable: true,
        value: () => new DOMRect(left, top, width, height),
    });
}

function defineSize(element: Element, width: number, height: number) {
    Object.defineProperties(element, {
        clientWidth: { configurable: true, get: () => width },
        clientHeight: { configurable: true, get: () => height },
        offsetWidth: { configurable: true, get: () => width },
        offsetHeight: { configurable: true, get: () => height },
    });
}

function makeSelectionMock(doc: Document, textNode: Text) {
    let collapsed = true;
    let selected = "";
    const range = {
        startContainer: textNode,
        startOffset: 0,
        endContainer: textNode,
        endOffset: 5,
        cloneRange: () => range,
        getClientRects: () => [new DOMRect(10, 20, 30, 10)],
        getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        toString: () => selected,
    };
    const selection: any = {
        get isCollapsed() { return collapsed; },
        get rangeCount() { return collapsed ? 0 : 1; },
        toString: () => collapsed ? "" : selected,
        getRangeAt: () => range,
        setBaseAndExtent: vi.fn((baseNode: Node, baseOffset: number, extentNode: Node, extentOffset: number) => {
            if (baseNode && typeof (baseNode as Text).data === "string") {
                const start = Math.min(baseOffset, extentOffset);
                const end = Math.max(baseOffset, extentOffset);
                selected = (baseNode as Text).data.slice(start, end);
                collapsed = selected.length === 0;
                return;
            }
            selected = baseOffset === extentOffset ? "" : "selection";
            collapsed = selected.length === 0;
        }),
        removeAllRanges: vi.fn(() => { collapsed = true; selected = ""; }),
        addRange: vi.fn(),
    };
    Object.defineProperty(doc, "getSelection", { configurable: true, value: () => selection });
    const setSelection = (text: string) => {
        selected = text;
        collapsed = !text;
    };
    return { selection, range, setSelection };
}

function makeOverlayerMock() {
    const addInk = vi.fn();
    const removeInk = vi.fn();
    const hitTestPath = vi.fn(
        (_points: Array<{ x: number; y: number }>, _padding: number) => [] as string[],
    );
    const remove = vi.fn((_key: string) => {});
    const overlayer = {
        element: null,
        addInk,
        removeInk,
        clearInk: vi.fn(),
        redraw: vi.fn(),
        hitTest: vi.fn((_point: { x: number; y: number }) => [] as unknown[]),
        hitTestPath,
        remove,
    };
    return { overlayer, addInk, removeInk, hitTestPath, remove };
}

function makeTextAnnotation(
    id: string,
    location: string,
    overrides: Partial<Annotation> = {},
): Annotation {
    return {
        id,
        bookId: "book-1",
        type: "highlight",
        location,
        selectedText: "Hello",
        color: "yellow",
        createdAt: new Date(2026, 0, 1),
        ...overrides,
    };
}

function seedEngineAnnotations(engine: FoliateEngine, annotations: Annotation[]) {
    (engine as any).annotations = new Map(
        annotations.map((annotation) => [annotation.id, annotation]),
    );
    const locations = new Map<string, Annotation>();
    for (const annotation of annotations) {
        if (annotation.location && isTextAnnotation(annotation)) {
            locations.set(annotation.location, annotation);
        }
    }
    (engine as any).annotationLocations = locations;
}

function dispatchPointer(
    target: EventTarget,
    type: string,
    init: {
        clientX?: number;
        clientY?: number;
        pointerId?: number;
        pointerType?: string;
        button?: number;
        isPrimary?: boolean;
        timeStamp?: number;
        coalesced?: Array<{ x: number; y: number }>;
    } = {},
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        clientX: { value: init.clientX ?? 0 },
        clientY: { value: init.clientY ?? 0 },
        pointerId: { value: init.pointerId ?? 1 },
        pointerType: { value: init.pointerType ?? "pen" },
        button: { value: init.button ?? 0 },
        isPrimary: { value: init.isPrimary ?? true },
    });
    if (init.timeStamp !== undefined) {
        Object.defineProperty(event, "timeStamp", { configurable: true, value: init.timeStamp });
    }
    if (init.coalesced) {
        Object.defineProperty(event, "getCoalescedEvents", {
            configurable: true,
            value: () => init.coalesced!.map((point) => ({ clientX: point.x, clientY: point.y })),
        });
    }
    target.dispatchEvent(event);
    return event;
}

function stubImmediateFrames() {
    const raf = vi.fn((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
    });
    vi.stubGlobal("requestAnimationFrame", raf);
    return raf;
}

function installFrameQueue() {
    let nextId = 1;
    const frames = new Map<number, FrameRequestCallback>();
    const raf = vi.fn((callback: FrameRequestCallback) => {
        const id = nextId++;
        frames.set(id, callback);
        return id;
    });
    const caf = vi.fn((id: number) => {
        frames.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", caf);
    return {
        raf,
        caf,
        step(time = 0) {
            const callbacks = Array.from(frames.values());
            frames.clear();
            for (const callback of callbacks) callback(time);
        },
        clear() {
            frames.clear();
        },
        pending: () => frames.size,
    };
}

function dispatchWheel(target: EventTarget, deltaY: number) {
    const event = new Event("wheel", { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        deltaY: { value: deltaY },
        deltaX: { value: 0 },
        deltaMode: { value: 0 },
        ctrlKey: { value: false },
        metaKey: { value: false },
    });
    target.dispatchEvent(event);
    return event;
}

function makeEngineHarness(options: {
    flow?: "paged" | "scroll";
    html?: string;
} = {}) {
    const doc = document.implementation.createHTMLDocument("section");
    doc.body.innerHTML = options.html ?? "<p>Hello world</p>";
    const textNode = doc.querySelector("p")!.firstChild as Text;
    const { selection, range, setSelection } = makeSelectionMock(doc, textNode);
    const paragraph = doc.querySelector("p") as HTMLElement;
    mockRect(doc.documentElement, 0, 0, 400, 800);
    mockRect(paragraph, 0, 0, 300, 120);
    const win: any = Object.assign(new EventTarget(), { focus: vi.fn() });
    Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
    (doc as any).caretRangeFromPoint = vi.fn((x: number) => {
        const caret = doc.createRange();
        caret.setStart(textNode, x < 100 ? 0 : Math.min(5, textNode.data.length));
        caret.collapse(true);
        return caret;
    });
    (doc as any).elementFromPoint = vi.fn(() => paragraph);
    const { overlayer, addInk, removeInk, hitTestPath, remove } = makeOverlayerMock();
    const contents: Array<{ index: number; doc: Document; overlayer: any }> = [
        { index: 0, doc, overlayer },
    ];

    const container = document.createElement("div");
    document.body.appendChild(container);
    mockRect(container, 0, 0, 400, 800);

    const layerMount = document.createElement("div");
    document.body.appendChild(layerMount);
    mockRect(layerMount, 0, 0, 400, 800);
    const frame = document.createElement("iframe");
    layerMount.appendChild(frame);
    mockRect(frame, 20, 10, 400, 800);
    defineSize(frame, 400, 800);
    let layer: any = { mount: layerMount, frame, doc, index: 0, overlayer };

    const scrollHost = document.createElement("div");
    document.body.appendChild(scrollHost);
    Object.defineProperties(scrollHost, {
        scrollTop: { writable: true, configurable: true, value: 0 },
        scrollLeft: { writable: true, configurable: true, value: 0 },
    });

    const attributes = new Map<string, string>();
    const renderer = Object.assign(new EventTarget(), {
        getContents: () => contents,
        getContentLayer: () => layer,
        getScrollHost: () => scrollHost,
        setAttribute: vi.fn((name: string, value: string) => {
            attributes.set(name, String(value));
        }),
        removeAttribute: vi.fn((name: string) => {
            attributes.delete(name);
        }),
        hasAttribute: vi.fn((name: string) => attributes.has(name)),
        getAttribute: vi.fn((name: string) => attributes.get(name) ?? null),
        setZoomFocalPoint: vi.fn(),
        clearZoomFocalPoint: vi.fn(),
        scrollStageBy: vi.fn(),
        scrollBy: vi.fn((dx: number, dy: number) => {
            scrollHost.scrollLeft += dx;
            scrollHost.scrollTop += dy;
        }),
        updateExternalSelectionPointer: vi.fn(() => true),
        endExternalSelectionPointer: vi.fn(),
        applyExternalScrollProgress: vi.fn(() => true),
        handleExternalSwipe: vi.fn(() => false),
        render: vi.fn(),
    });
    const view = Object.assign(new EventTarget(), {
        renderer,
        next: vi.fn(async () => undefined),
        prev: vi.fn(async () => undefined),
        goTo: vi.fn(async () => undefined),
        goToFraction: vi.fn(async () => undefined),
        goLeft: vi.fn(async () => undefined),
        goRight: vi.fn(async () => undefined),
        resolveNavigation: vi.fn(),
        getCFI: vi.fn(() => "cfi-0"),
        close: vi.fn(),
        remove: vi.fn(),
    });

    const onTextSelected = vi.fn();
    const onViewportTap = vi.fn();
    const onHighlightActivated = vi.fn();
    const onZoomGestureChange = vi.fn();
    const onInkAdd = vi.fn();
    const engine = new FoliateEngine({
        onTextSelected,
        onViewportTap,
        onHighlightActivated,
        onZoomGestureChange,
    });
    Object.assign(engine as any, {
        view,
        book: { sections: [{ size: 0 }] },
        flow: options.flow ?? "paged",
        layout: "single",
        container,
        isFixedLayoutFormat: false,
        format: "epub",
    });
    (engine as any).setupEventListeners();
    engine.syncReflowInputSurface();
    const surface = () => layerMount.querySelector<HTMLElement>("[data-modu-reflow-input-surface]")
        ?? document.querySelector<HTMLElement>("[data-modu-reflow-input-surface]");
    const handlesLayer = () => document.querySelector<HTMLElement>("[aria-hidden='true'] > button")?.parentElement
        ?? null;
    const bridge = () => (engine as any).reflowInputBridge;
    const setLayer = (next: { doc: Document; frame: HTMLIFrameElement; mount: HTMLElement; overlayer?: any }) => {
        layer = { ...next, index: 1 };
        contents.splice(0, contents.length, { index: 1, doc: next.doc, overlayer: next.overlayer ?? overlayer });
    };
    return {
        engine,
        view,
        renderer,
        attributes,
        container,
        doc,
        win,
        layerMount,
        frame,
        layer,
        getLayer: () => layer,
        setLayer,
        scrollHost,
        overlayer,
        addInk,
        removeInk,
        hitTestPath,
        remove,
        selection,
        range,
        setSelection,
        contents,
        surface,
        handlesLayer,
        bridge,
        onTextSelected,
        onViewportTap,
        onHighlightActivated,
        onZoomGestureChange,
        onInkAdd,
        cleanup: () => {
            engine.destroy();
            layerMount.remove();
            scrollHost.remove();
            container.remove();
        },
    };
}

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
});

describe("runtime reflow input engine integration", () => {
    it("mounts the surface inside the layer mount, rebinds on section replacement, updates cursor/tool, and cleans up on destroy", () => {
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            expect(surface).not.toBeNull();
            expect(h.layerMount.contains(surface)).toBe(true);
            expect(surface.dataset.moduReflowInputSurface).toBe("true");
            expect(surface.style.touchAction).toBe("none");
            expect(surface.getAttribute("aria-hidden")).toBe("true");
            expect(surface.tabIndex).toBe(-1);
            expect(document.querySelectorAll("[data-modu-reflow-input-surface]")).toHaveLength(1);
            expect(h.engine.isReflowInputSurfaceActive()).toBe(true);

            const link = h.doc.createElement("a");
            link.href = "#target";
            link.textContent = "link";
            link.addEventListener("click", (event) => event.preventDefault());
            h.doc.body.appendChild(link);
            (h.doc as any).elementFromPoint = vi.fn(() => link);
            stubImmediateFrames();
            const pointerMove = new Event("pointermove", { bubbles: true });
            Object.defineProperties(pointerMove, {
                clientX: { value: 30 },
                clientY: { value: 30 },
                pointerId: { value: 1 },
                pointerType: { value: "mouse" },
            });
            surface.dispatchEvent(pointerMove);
            expect(surface.style.cursor).toBe("pointer");

            h.engine.setInkDrawing({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
            expect(surface.style.cursor).toBe(PEN_CURSOR);
            h.engine.setReflowActiveTool("highlighter");
            expect(surface.style.cursor).toBe(HIGHLIGHT_CURSOR);
            h.engine.setReflowActiveTool("none");
            expect(surface.style.cursor).toBe("default");

            const secondMount = document.createElement("div");
            document.body.appendChild(secondMount);
            mockRect(secondMount, 0, 0, 400, 800);
            const secondFrame = document.createElement("iframe");
            secondMount.appendChild(secondFrame);
            mockRect(secondFrame, 70, 40, 400, 800);
            defineSize(secondFrame, 400, 800);
            const secondDoc = document.implementation.createHTMLDocument("second");
            secondDoc.body.innerHTML = "<p>Second section</p>";
            const secondText = secondDoc.querySelector("p")!.firstChild as Text;
            makeSelectionMock(secondDoc, secondText);
            Object.defineProperty(secondDoc, "defaultView", { configurable: true, value: h.win });
            h.setLayer({ mount: secondMount, frame: secondFrame, doc: secondDoc, overlayer: h.overlayer });

            h.engine.syncReflowInputSurface();
            expect(h.layerMount.contains(surface)).toBe(false);
            expect(secondMount.contains(surface)).toBe(true);
            expect(h.bridge().getLayer()?.doc).toBe(secondDoc);
            expect(h.bridge().getGeometry()).toMatchObject({ left: 70, top: 40, scale: 1 });
            // Selection handle layer follows the new mount and no stale handles remain.
            expect(secondMount.querySelectorAll("button")).toHaveLength(0);

            h.engine.destroy();
            expect(secondMount.contains(surface)).toBe(false);
            expect(secondMount.querySelector("[data-modu-reflow-input-surface]")).toBeNull();
            expect((h.engine as any).reflowPointerRouter.target).toBeNull();
            expect((secondDoc as any).__modu_reflow_external_input).toBeUndefined();
            expect((h.engine as any).inkInteraction.externalReflowInput).toBe(false);
            expect((h.engine as any).selectionController.externalReflowInput).toBe(false);
        } finally {
            h.cleanup();
        }
    });

    it("draws an external pen stroke from the surface without iframe pointer listeners/capture or iframe styles", () => {
        const h = makeEngineHarness();
        try {
            const docAdd = vi.spyOn(h.doc, "addEventListener");
            const rootAdd = vi.spyOn(h.doc.documentElement, "addEventListener");
            const bodyAdd = vi.spyOn(h.doc.body, "addEventListener");
            const setCapture = vi.fn();
            for (const element of [h.doc.documentElement, h.doc.body]) {
                Object.defineProperty(element, "setPointerCapture", { configurable: true, value: setCapture });
            }
            h.engine.setInkDrawing({
                tool: "pen",
                color: "blue",
                widthLevel: 2,
                bookId: "book-1",
                onAdd: h.onInkAdd,
            });
            const surface = h.surface()!;
            const iframePointerTypes = new Set([
                "pointerdown", "pointermove", "pointerup", "pointercancel",
                "lostpointercapture", "pointerleave", "pointerout",
                "touchstart", "touchmove", "touchend", "touchcancel",
            ]);
            for (const spy of [docAdd, rootAdd, bodyAdd]) {
                const listened = spy.mock.calls.map(([type]) => String(type));
                expect(listened.filter((type) => iframePointerTypes.has(type))).toEqual([]);
            }

            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 7, clientX: 30, clientY: 30,
            });
            expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(true);
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen",
                pointerId: 7,
                clientX: 70,
                clientY: 50,
                coalesced: [{ x: 40, y: 35 }, { x: 60, y: 45 }],
            });
            expect(h.addInk).toHaveBeenCalledWith(
                INK_PREVIEW_KEY,
                [
                    { x: 10, y: 20 },
                    { x: 20, y: 25 },
                    { x: 40, y: 35 },
                ],
                expect.any(String),
                expect.any(Number),
            );
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 7, clientX: 90, clientY: 70,
            });
            expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(false);
            const annotations = h.engine.getInkAnnotations();
            expect(annotations).toHaveLength(1);
            expect(annotations[0].ink?.kind).toBe("reflow");
            expect(h.onInkAdd).toHaveBeenCalledTimes(1);
            expect(setCapture).not.toHaveBeenCalled();
            for (const element of [h.doc.documentElement, h.doc.body]) {
                expect(element.style.getPropertyValue("touch-action")).toBe("");
                expect(element.style.getPropertyValue("user-select")).toBe("");
            }

            // Window blur cancels an unfinished stroke without committing.
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 8, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 8, clientX: 60, clientY: 40,
            });
            window.dispatchEvent(new Event("blur"));
            expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(false);
            expect(h.removeInk).toHaveBeenCalledWith(INK_PREVIEW_KEY);
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 8, clientX: 90, clientY: 70,
            });
            expect(h.engine.getInkAnnotations()).toHaveLength(1);

            // pointercancel and lostpointercapture also discard unfinished strokes.
            for (const endEvent of ["pointercancel", "lostpointercapture"] as const) {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "pen", pointerId: 9, clientX: 30, clientY: 30,
                });
                dispatchPointer(surface, "pointermove", {
                    pointerType: "pen", pointerId: 9, clientX: 60, clientY: 40,
                });
                dispatchPointer(surface, endEvent, {
                    pointerType: "pen", pointerId: 9, clientX: 60, clientY: 40,
                });
                expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(false);
                expect(h.engine.getInkAnnotations()).toHaveLength(1);
            }
        } finally {
            h.cleanup();
        }
    });

    it("routes pen highlighter selection through the external selection controller with pointerType", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            h.engine.setReflowActiveTool("highlighter");
            const controller = (h.engine as any).selectionController;
            const beginSpy = vi.spyOn(controller, "beginExternalSelection");
            const updateSpy = vi.spyOn(controller, "updateExternalSelection");
            const endSpy = vi.spyOn(controller, "endExternalSelection");
            const surface = h.surface()!;

            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 3, clientX: 30, clientY: 30,
            });
            expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerId: 3,
                pointerType: "pen",
                sectionIndex: 0,
                x: 10,
                y: 20,
            }));
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 3, clientX: 130, clientY: 30,
            });
            expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({
                x: 110,
                y: 20,
                pointerType: "pen",
            }));
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 3, clientX: 130, clientY: 30,
            });
            expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "pen",
                x: 110,
                y: 20,
            }));
            expect(h.addInk).not.toHaveBeenCalled();
            vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 5);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                sectionIndex: 0,
                text: "Hello",
            });
        } finally {
            h.cleanup();
        }
    });

    it("keeps an external selection gesture on focus-transfer blur but cancels on true deactivation", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            h.engine.setReflowActiveTool("highlighter");
            const controller = (h.engine as any).selectionController;
            const cancelSpy = vi.spyOn(controller, "cancelExternalSelection");
            const surface = h.surface()!;
            (h.doc as any).hasFocus = () => true;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 20, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 20, clientX: 80, clientY: 30,
            });
            window.dispatchEvent(new Event("blur"));
            expect(cancelSpy).not.toHaveBeenCalled();
            expect(controller.updateExternalSelection({
                doc: h.doc, x: 100, y: 20, pointerType: "pen",
            })).toBe(true);
            (h.doc as any).hasFocus = () => false;
            window.dispatchEvent(new Event("blur"));
            expect(cancelSpy).toHaveBeenCalled();
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 20, clientX: 100, clientY: 30,
            });
            vi.advanceTimersByTime(500);
            expect(h.onTextSelected).not.toHaveBeenCalled();
        } finally {
            h.cleanup();
        }
    });

    it("starts touch selection on long press and commits once with pointerType touch", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            h.engine.setReflowActiveTool("none");
            const controller = (h.engine as any).selectionController;
            const beginSpy = vi.spyOn(controller, "beginExternalSelection");
            const endSpy = vi.spyOn(controller, "endExternalSelection");
            const surface = h.surface()!;

            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 4, clientX: 30, clientY: 30,
            });
            expect(beginSpy).not.toHaveBeenCalled();
            vi.advanceTimersByTime(200);
            expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerId: 4,
                pointerType: "touch",
                x: 10,
                y: 20,
            }));
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 4, clientX: 130, clientY: 30,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 4, clientX: 130, clientY: 30,
            });
            expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "touch",
            }));
            vi.advanceTimersByTime(300);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                sectionIndex: 0,
                text: "Hello",
            });
        } finally {
            h.cleanup();
        }
    });

    it("selects a word immediately on touch long-press and commits once on release without dragging", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 41, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            const selection = h.doc.getSelection();
            expect(selection).not.toBeNull();
            expect(selection?.isCollapsed).toBe(false);
            expect(selection?.rangeCount).toBeGreaterThan(0);
            expect(selection?.toString()).toBe("Hello");
            expect(h.onTextSelected).not.toHaveBeenCalled();

            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 41, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(300);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                sectionIndex: 0,
                text: "Hello",
            });
        } finally {
            h.cleanup();
        }
    });

    it("activates highlights via the overlayer hook and viewport taps on release", () => {
        const h = makeEngineHarness();
        try {
            const range = h.doc.createRange();
            range.setStart(h.doc.querySelector("p")!.firstChild as Text, 0);
            range.setEnd(h.doc.querySelector("p")!.firstChild as Text, 5);
            h.overlayer.hitTest.mockReturnValue(["annotation-1", range] as any);
            h.engine.loadAnnotations = h.engine.loadAnnotations.bind(h.engine);
            (h.engine as any).annotations = new Map([[
                "a1",
                {
                    id: "a1",
                    bookId: "book-1",
                    type: "highlight",
                    location: "annotation-1",
                    selectedText: "Hello",
                    color: "yellow",
                    createdAt: new Date(),
                },
            ]]);
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });
            expect(h.onHighlightActivated).toHaveBeenCalledTimes(1);
            expect(h.onViewportTap).not.toHaveBeenCalled();

            h.overlayer.hitTest.mockReturnValue([]);
            (h.doc as any).elementFromPoint = vi.fn(() => null);
            (h.engine as any)._lastAnnotationActivatedAt = 0;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 30, clientY: 30,
            });
            expect(h.onViewportTap).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
        }
    });

    it("cancels scroll momentum from wheel, keyboard, scrollbar/external scroll, new input, panel, navigation, blur, and destroy while ignoring self scroll", async () => {
        const raf = vi.fn(() => 1);
        const caf = vi.fn();
        vi.stubGlobal("requestAnimationFrame", raf);
        vi.stubGlobal("cancelAnimationFrame", caf);
        const h = makeEngineHarness({ flow: "scroll" });
        try {
            const surface = h.surface()!;
            const controller = (h.engine as any).reflowScrollController;
            const startMomentum = (pointerId: number) => {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 300, timeStamp: 1000,
                });
                dispatchPointer(surface, "pointermove", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 250, timeStamp: 1016,
                });
                dispatchPointer(surface, "pointermove", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 200, timeStamp: 1032,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 200, timeStamp: 1040,
                });
                expect(controller.hasMomentum()).toBe(true);
            };

            startMomentum(1);
            expect(h.scrollHost.scrollTop).toBe(50);
            // Our own scroll write is ignored, not treated as an external scroll.
            h.scrollHost.dispatchEvent(new Event("scroll"));
            expect(controller.hasMomentum()).toBe(true);

            dispatchWheel(surface, 10);
            expect(controller.hasMomentum()).toBe(false);

            startMomentum(2);
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown" }));
            expect(controller.hasMomentum()).toBe(false);

            startMomentum(3);
            h.scrollHost.scrollTop = 120;
            h.scrollHost.dispatchEvent(new Event("scroll"));
            expect(controller.hasMomentum()).toBe(false);

            startMomentum(4);
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 14, clientX: 100, clientY: 300,
            });
            expect(controller.hasMomentum()).toBe(false);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 14, clientX: 100, clientY: 300,
            });

            startMomentum(5);
            h.engine.cancelReflowInteractions("panel");
            expect(controller.hasMomentum()).toBe(false);

            startMomentum(6);
            await h.engine.next();
            expect(controller.hasMomentum()).toBe(false);

            startMomentum(7);
            window.dispatchEvent(new Event("blur"));
            expect(controller.hasMomentum()).toBe(false);

            startMomentum(8);
            h.engine.destroy();
            expect(controller.hasMomentum()).toBe(false);
            expect(controller.isActive()).toBe(false);
        } finally {
            h.cleanup();
        }
    });

    it("updates paged pinch focal geometry after a page transform and finalizes zoom on end", () => {
        const h = makeEngineHarness({ flow: "paged" });
        try {
            mockRect(h.container, 10, 20, 400, 800);
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100,
            });
            // Simulate a page/scroll transform changing the frame client rect;
            // focal coordinates stay relative to the container visual origin.
            mockRect(h.frame, 50, 30, 400, 800);
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 300, clientY: 100,
            });
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(190, 80, 2, true);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            expect(h.engine.getZoomLevel()).toBe(2);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(200, { x: 190, y: 80 });
            expect(h.renderer.setAttribute).toHaveBeenCalledWith("view-scale", "2");
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 300, clientY: 100,
            });
        } finally {
            h.cleanup();
        }
    });

    it("pans scroll flow by pinch midpoint delta and applies pinch scale and focal zoom", () => {
        const h = makeEngineHarness({ flow: "scroll" });
        try {
            mockRect(h.container, 5, 15, 400, 800);
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 240, clientY: 100,
            });
            expect(h.renderer.scrollBy).toHaveBeenCalledWith(-20, 0);
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(165, 85, 1.4, true);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            expect(h.engine.getZoomLevel()).toBeCloseTo(1.4);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(140, { x: 165, y: 85 });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 240, clientY: 100,
            });
        } finally {
            h.cleanup();
        }
    });

    it("pans the stage for paged zoomed single-finger touch drags with natural direction", () => {
        const h = makeEngineHarness({ flow: "paged" });
        try {
            h.engine.setZoomLevel(1.5);
            h.renderer.scrollStageBy.mockClear();
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 200, clientY: 100,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 160, clientY: 100,
            });
            expect(h.renderer.scrollStageBy).toHaveBeenLastCalledWith(40, 0, false);
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 180, clientY: 100,
            });
            expect(h.renderer.scrollStageBy).toHaveBeenLastCalledWith(-20, 0, false);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 180, clientY: 100,
            });
            expect(h.view.next).not.toHaveBeenCalled();
            expect(h.view.prev).not.toHaveBeenCalled();
            expect(h.onViewportTap).not.toHaveBeenCalled();
        } finally {
            h.cleanup();
        }
    });

    it("shows selection handles for touch selection, commits handle drags once, and cancels handle drags without committing", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 50, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            const layerMount = h.layerMount;
            const handles = layerMount.querySelectorAll<HTMLButtonElement>("button");
            expect(handles).toHaveLength(2);
            const startHandle = layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            const endHandle = layerMount.querySelector<HTMLButtonElement>('[data-role="end"]')!;
            expect(startHandle.style.left).toBe("30px");
            expect(startHandle.style.top).toBe("40px");
            expect(endHandle.style.left).toBe("60px");
            expect(endHandle.style.top).toBe("40px");
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 50, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            h.onTextSelected.mockClear();

            const controller = (h.engine as any).selectionController;
            const beginSpy = vi.spyOn(controller, "beginExternalSelection");
            const updateSpy = vi.spyOn(controller, "updateExternalSelection");
            const endSpy = vi.spyOn(controller, "endExternalSelection");

            dispatchPointer(startHandle, "pointerdown", {
                pointerType: "touch", pointerId: 5, clientX: 30, clientY: 40,
            });
            expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "touch",
                preserveSelection: true,
                anchorCaret: expect.objectContaining({ offset: 5 }),
            }));
            dispatchPointer(startHandle, "pointermove", {
                pointerType: "touch", pointerId: 5, clientX: 60, clientY: 40,
            });
            expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "touch",
                x: 40,
                y: 30,
            }));
            dispatchPointer(startHandle, "pointerup", {
                pointerType: "touch", pointerId: 5, clientX: 60, clientY: 40,
            });
            expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "touch",
            }));
            vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);

            // Cancel a second handle drag: no commit and handles clear.
            h.onTextSelected.mockClear();
            h.setSelection("Hello");
            h.doc.dispatchEvent(new Event("selectionchange"));
            const cancelHandle = layerMount.querySelector<HTMLButtonElement>('[data-role="end"]')!;
            expect(cancelHandle).not.toBeNull();
            dispatchPointer(cancelHandle, "pointerdown", {
                pointerType: "touch", pointerId: 6, clientX: 60, clientY: 40,
            });
            dispatchPointer(cancelHandle, "pointermove", {
                pointerType: "touch", pointerId: 6, clientX: 30, clientY: 40,
            });
            dispatchPointer(cancelHandle, "pointercancel", {
                pointerType: "touch", pointerId: 6, clientX: 30, clientY: 40,
            });
            vi.advanceTimersByTime(500);
            expect(h.onTextSelected).not.toHaveBeenCalled();
            expect(layerMount.querySelectorAll("button")).toHaveLength(0);
        } finally {
            h.cleanup();
        }
    });

    it("auto-hides and restores the surface cursor after 1000ms inactivity when autohide-cursor is set", () => {
        vi.useFakeTimers();
        stubImmediateFrames();
        const h = makeEngineHarness();
        try {
            let autohide = false;
            (h.view as any).hasAttribute = vi.fn((name: string) => name === "autohide-cursor" && autohide);
            const surface = h.surface()!;
            const hoverText = () => dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });

            // Without the view attribute the cursor never hides.
            hoverText();
            expect(surface.style.cursor).toBe("text");
            vi.advanceTimersByTime(5000);
            expect(surface.style.cursor).toBe("text");
            expect((h.engine as any).reflowCursorIdleTimer).toBeNull();

            autohide = true;
            hoverText();
            expect(surface.style.cursor).toBe("text");
            vi.advanceTimersByTime(999);
            expect(surface.style.cursor).toBe("text");
            vi.advanceTimersByTime(1);
            expect(surface.style.cursor).toBe("none");

            // Pointer movement restores the correct hover cursor and restarts the timer.
            hoverText();
            expect(surface.style.cursor).toBe("text");
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");

            // Tool/flow changes show the tool cursor and clear any idle timer.
            h.engine.setReflowActiveTool("pen");
            expect(surface.style.cursor).toBe(PEN_CURSOR);
            vi.advanceTimersByTime(2000);
            expect(surface.style.cursor).toBe(PEN_CURSOR);
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            h.engine.setFlow("scroll");
            expect(surface.style.cursor).toBe(PEN_CURSOR);

            // Loading/error disable resets and shows the cursor, then hides timer cleanly.
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            h.engine.setReflowInputEnabled(false);
            expect(surface.style.cursor).toBe(PEN_CURSOR);
            h.engine.setReflowInputEnabled(true);
            expect(surface.style.cursor).toBe(PEN_CURSOR);

            // Blur and visibility deactivation reset the cursor and clear the timer.
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            window.dispatchEvent(new Event("blur"));
            expect(surface.style.cursor).toBe(PEN_CURSOR);
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
            document.dispatchEvent(new Event("visibilitychange"));
            expect(surface.style.cursor).toBe(PEN_CURSOR);
            Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });

            // Section replacement resets cursor/timeout and has no stale hidden state.
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            const secondMount = document.createElement("div");
            document.body.appendChild(secondMount);
            mockRect(secondMount, 0, 0, 400, 800);
            const secondFrame = document.createElement("iframe");
            secondMount.appendChild(secondFrame);
            mockRect(secondFrame, 20, 10, 400, 800);
            defineSize(secondFrame, 400, 800);
            const secondDoc = document.implementation.createHTMLDocument("second-cursor");
            secondDoc.body.innerHTML = "<p>Second</p>";
            const secondText = secondDoc.querySelector("p")!.firstChild as Text;
            makeSelectionMock(secondDoc, secondText);
            Object.defineProperty(secondDoc, "defaultView", { configurable: true, value: h.win });
            h.setLayer({ mount: secondMount, frame: secondFrame, doc: secondDoc, overlayer: h.overlayer });
            h.engine.syncReflowInputSurface();
            expect(surface.style.cursor).toBe(PEN_CURSOR);

            // Destroy clears the idle timer.
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 50, clientY: 30,
            });
            expect((h.engine as any).reflowCursorIdleTimer).not.toBeNull();
            h.engine.destroy();
            expect((h.engine as any).reflowCursorIdleTimer).toBeNull();
        } finally {
            h.cleanup();
        }
    });

    it("hands focus from toolbar/panel buttons to content without cancelling the gesture", () => {
        const h = makeEngineHarness();
        const toolbarButton = document.createElement("button");
        document.body.appendChild(toolbarButton);
        try {
            toolbarButton.focus();
            expect(document.activeElement).toBe(toolbarButton);
            h.win.focus.mockImplementation(() => {
                // Simulate browsers that emit a parent-window blur during iframe focus handoff.
                window.dispatchEvent(new Event("blur"));
            });
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 1, clientX: 30, clientY: 30,
            });
            expect(h.win.focus).toHaveBeenCalledTimes(1);
            expect((h.engine as any).reflowSelectionPointer).not.toBeNull();
            const controller = (h.engine as any).selectionController;
            expect(controller.updateExternalSelection({
                doc: h.doc, x: 60, y: 20, pointerType: "pen",
            })).toBe(true);
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 1, clientX: 60, clientY: 30,
            });

            const link = h.doc.createElement("a");
            link.href = "#target";
            link.textContent = "link";
            link.addEventListener("click", (event) => event.preventDefault());
            const linkFocus = vi.spyOn(link, "focus");
            h.doc.body.appendChild(link);
            (h.doc as any).elementFromPoint = vi.fn(() => link);
            toolbarButton.focus();
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 2, clientX: 30, clientY: 30,
            });
            expect(linkFocus).toHaveBeenCalledWith({ preventScroll: true });
            expect((h.engine as any).pendingActivationTarget?.kind).toBe("interactive");
            dispatchPointer(surface, "pointerup", {
                pointerType: "mouse", pointerId: 2, clientX: 30, clientY: 30,
            });
            expect(document.activeElement).toBe(toolbarButton);
        } finally {
            toolbarButton.remove();
            h.cleanup();
        }
    });

    it("selects a word on double-click and a paragraph on triple-click and commits once", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            const click = () => {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
                });
            };

            click();
            click();
            vi.advanceTimersByTime(410);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                sectionIndex: 0,
                text: "Hello",
            });

            h.onTextSelected.mockClear();
            click();
            click();
            click();
            vi.advanceTimersByTime(410);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                sectionIndex: 0,
                text: "Hello world",
            });
        } finally {
            h.cleanup();
        }
    });

    it("toggles zoom around the container-relative tap focal point on touch double-tap without toggling chrome twice", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            mockRect(h.container, 15, 25, 400, 800);
            const cancelInteractions = vi.spyOn(h.engine, "cancelReflowInteractions");
            const surface = h.surface()!;
            const tap = () => {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "touch", pointerId: 1, clientX: 130, clientY: 70,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType: "touch", pointerId: 1, clientX: 130, clientY: 70,
                });
            };

            tap();
            expect(h.onViewportTap).toHaveBeenCalledTimes(1);
            expect(h.renderer.setZoomFocalPoint).not.toHaveBeenCalled();

            tap();
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(115, 45, 1.3, true);
            expect(h.engine.getZoomLevel()).toBeCloseTo(1.3);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(130, { x: 115, y: 45 });
            expect(h.onViewportTap).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected).not.toHaveBeenCalled();
            expect(cancelInteractions).not.toHaveBeenCalled();

            h.renderer.setZoomFocalPoint.mockClear();
            h.onZoomGestureChange.mockClear();
            tap();
            tap();
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(115, 45, 1, true);
            expect(h.engine.getZoomLevel()).toBe(1);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(100, { x: 115, y: 45 });
            expect(h.onViewportTap).toHaveBeenCalledTimes(2);
            expect(cancelInteractions).not.toHaveBeenCalled();
        } finally {
            h.cleanup();
        }
    });

    it("skips touch double-tap zoom when the tap activates an interactive or highlight target", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const link = h.doc.createElement("a");
            link.href = "#target";
            link.textContent = "link";
            link.addEventListener("click", (event) => event.preventDefault());
            h.doc.body.appendChild(link);
            (h.doc as any).elementFromPoint = vi.fn(() => link);
            const click = vi.fn();
            link.addEventListener("click", click);
            const surface = h.surface()!;
            const tap = () => {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "touch", pointerId: 1, clientX: 30, clientY: 30,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType: "touch", pointerId: 1, clientX: 30, clientY: 30,
                });
            };
            tap();
            tap();
            expect(h.renderer.setZoomFocalPoint).not.toHaveBeenCalled();
            expect(h.onZoomGestureChange).not.toHaveBeenCalled();
            expect(click).toHaveBeenCalledTimes(2);
            expect(h.onViewportTap).not.toHaveBeenCalled();
        } finally {
            h.cleanup();
        }
    });

    it("derives handle drag pointerType from pen and mouse handle events", () => {
        for (const pointerType of ["pen", "mouse"] as const) {
            vi.useFakeTimers();
            const h = makeEngineHarness();
            try {
                const surface = h.surface()!;
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "touch", pointerId: 51, clientX: 30, clientY: 30,
                });
                vi.advanceTimersByTime(200);
                dispatchPointer(surface, "pointerup", {
                    pointerType: "touch", pointerId: 51, clientX: 30, clientY: 30,
                });
                vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
                h.onTextSelected.mockClear();
                const handle = h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
                const controller = (h.engine as any).selectionController;
                const beginSpy = vi.spyOn(controller, "beginExternalSelection");
                const updateSpy = vi.spyOn(controller, "updateExternalSelection");
                const endSpy = vi.spyOn(controller, "endExternalSelection");
                dispatchPointer(handle, "pointerdown", {
                    pointerType, pointerId: 12, clientX: 30, clientY: 40,
                });
                expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({ pointerType }));
                dispatchPointer(handle, "pointermove", {
                    pointerType, pointerId: 12, clientX: 60, clientY: 40,
                });
                expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ pointerType }));
                dispatchPointer(handle, "pointerup", {
                    pointerType, pointerId: 12, clientX: 60, clientY: 40,
                });
                expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({ pointerType }));
                vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 5);
                expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            } finally {
                h.cleanup();
                vi.useRealTimers();
            }
        }
    });

    it("controls cursor auto-hide through the explicit engine API and view attribute", () => {
        vi.useFakeTimers();
        stubImmediateFrames();
        const h = makeEngineHarness();
        try {
            let attr = false;
            (h.view as any).hasAttribute = vi.fn((name: string) => name === "autohide-cursor" && attr);
            (h.view as any).setAttribute = vi.fn((name: string) => {
                if (name === "autohide-cursor") attr = true;
            });
            (h.view as any).removeAttribute = vi.fn((name: string) => {
                if (name === "autohide-cursor") attr = false;
            });
            const surface = h.surface()!;
            const hover = () => dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });

            h.engine.setReflowCursorAutoHide(true);
            expect(attr).toBe(true);
            hover();
            expect(surface.style.cursor).toBe("text");
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");

            h.engine.setReflowCursorAutoHide(false);
            expect(attr).toBe(false);
            expect(surface.style.cursor).not.toBe("none");
            hover();
            expect(surface.style.cursor).toBe("text");
            vi.advanceTimersByTime(2000);
            expect(surface.style.cursor).toBe("text");
        } finally {
            h.cleanup();
        }
    });

    it("keeps pending selection commits and scroll momentum across lostpointercapture after normal release", () => {
        vi.useFakeTimers();
        const selectionHarness = makeEngineHarness();
        try {
            const surface = selectionHarness.surface()!;
            const captured = new Set<number>();
            Object.defineProperties(surface, {
                setPointerCapture: {
                    configurable: true,
                    value: vi.fn((id: number) => { captured.add(id); }),
                },
                hasPointerCapture: {
                    configurable: true,
                    value: vi.fn((id: number) => captured.has(id)),
                },
                releasePointerCapture: {
                    configurable: true,
                    value: vi.fn((id: number) => {
                        if (!captured.delete(id)) return;
                        const event = new Event("lostpointercapture", { bubbles: true });
                        Object.defineProperty(event, "pointerId", { value: id });
                        surface.dispatchEvent(event);
                    }),
                },
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            const lost = new Event("lostpointercapture", { bubbles: true });
            Object.defineProperty(lost, "pointerId", { value: 1 });
            surface.dispatchEvent(lost);
            vi.advanceTimersByTime(500);
            expect(selectionHarness.onTextSelected).toHaveBeenCalledTimes(1);
        } finally {
            selectionHarness.cleanup();
            vi.useRealTimers();
        }

        const frames = installFrameQueue();
        const momentumHarness = makeEngineHarness({ flow: "scroll" });
        try {
            const surface = momentumHarness.surface()!;
            const controller = (momentumHarness.engine as any).reflowScrollController;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 300, timeStamp: 1000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 250, timeStamp: 1016,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 200, timeStamp: 1032,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 200, timeStamp: 1040,
            });
            expect(controller.hasMomentum()).toBe(true);
            const lost = new Event("lostpointercapture", { bubbles: true });
            Object.defineProperty(lost, "pointerId", { value: 2 });
            surface.dispatchEvent(lost);
            expect(controller.hasMomentum()).toBe(true);
            expect(frames.pending()).toBeGreaterThanOrEqual(1);
        } finally {
            momentumHarness.cleanup();
        }
    });

    it("resets the pointer router on external cancellation and accepts fresh pointerdowns", async () => {
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            const captured = new Set<number>();
            Object.defineProperties(surface, {
                setPointerCapture: {
                    configurable: true,
                    value: vi.fn((id: number) => { captured.add(id); }),
                },
                hasPointerCapture: {
                    configurable: true,
                    value: vi.fn((id: number) => captured.has(id)),
                },
                releasePointerCapture: {
                    configurable: true,
                    value: vi.fn((id: number) => {
                        if (!captured.delete(id)) return;
                        const event = new Event("lostpointercapture", { bubbles: true });
                        Object.defineProperty(event, "pointerId", { value: id });
                        surface.dispatchEvent(event);
                    }),
                },
            });
            const router = (h.engine as any).reflowPointerRouter;
            const down = (pointerId: number) => dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId, clientX: 30, clientY: 30,
            });

            down(1);
            expect(router.isActive()).toBe(true);
            expect(captured.has(1)).toBe(true);
            h.engine.setZoomLevel(1.5);
            expect(router.isActive()).toBe(false);
            expect((h.engine as any).reflowPointerRouter.pointers.size).toBe(0);
            expect(captured.size).toBe(0);

            down(2);
            expect(router.isActive()).toBe(true);
            h.engine.setReflowActiveTool("highlighter");
            expect(router.isActive()).toBe(false);

            down(3);
            expect(router.isActive()).toBe(true);
            await h.engine.next();
            expect(router.isActive()).toBe(false);

            down(4);
            expect(router.isActive()).toBe(true);
            h.engine.cancelReflowInteractions("panel");
            expect(router.isActive()).toBe(false);

            down(5);
            expect(router.isActive()).toBe(true);
            expect((h.engine as any).reflowSelectionPointer?.pointerId).toBe(5);
        } finally {
            h.cleanup();
        }
    });

    it("cancels momentum and refreshes handles on resize/orientationchange and ResizeObserver", async () => {
        const frames = installFrameQueue();
        let observerCallback: ResizeObserverCallback | null = null;
        class FakeResizeObserver {
            constructor(callback: ResizeObserverCallback) {
                observerCallback = callback;
            }
            observe() {}
            unobserve() {}
            disconnect() {}
        }
        vi.stubGlobal("ResizeObserver", FakeResizeObserver);
        const h = makeEngineHarness({ flow: "scroll" });
        try {
            await h.engine.init(h.layerMount);
            const surface = h.surface()!;
            const controller = (h.engine as any).reflowScrollController;
            const startMomentum = (pointerId: number) => {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 300, timeStamp: 1000,
                });
                dispatchPointer(surface, "pointermove", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 250, timeStamp: 1016,
                });
                dispatchPointer(surface, "pointermove", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 200, timeStamp: 1032,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType: "touch", pointerId, clientX: 100, clientY: 200, timeStamp: 1040,
                });
                expect(controller.hasMomentum()).toBe(true);
            };

            startMomentum(1);
            window.dispatchEvent(new Event("resize"));
            expect(controller.hasMomentum()).toBe(false);

            startMomentum(2);
            window.dispatchEvent(new Event("orientationchange"));
            expect(controller.hasMomentum()).toBe(false);

            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 52, clientX: 30, clientY: 30,
            });
            await new Promise((resolve) => setTimeout(resolve, 220));
            expect(h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!.style.left).toBe("30px");
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 52, clientX: 30, clientY: 30,
            });
            await new Promise((resolve) => setTimeout(resolve, 280));
            mockRect(h.frame, 60, 30, 400, 800);
            window.dispatchEvent(new Event("resize"));
            const refreshed = h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            expect(refreshed.style.left).toBe("70px");
            expect(refreshed.style.top).toBe("60px");

            startMomentum(3);
            expect(observerCallback).not.toBeNull();
            observerCallback!([] as ResizeObserverEntry[], h.engine as any);
            expect(controller.hasMomentum()).toBe(false);
            expect(frames.pending()).toBeGreaterThanOrEqual(0);
        } finally {
            h.cleanup();
        }
    });

    it("computes handle coordinates in mount-local space at scale with frame/mount insets", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            mockRect(h.layerMount, 20, 20, 600, 1200);
            mockRect(h.frame, 80, 50, 600, 1200);
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 53, clientX: 90, clientY: 80,
            });
            vi.advanceTimersByTime(200);
            expect((h.engine as any).reflowInputBridge.getGeometry()).toMatchObject({
                left: 80,
                top: 50,
                scale: 1.5,
            });
            const start = h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            const end = h.layerMount.querySelector<HTMLButtonElement>('[data-role="end"]')!;
            // base = (frameRect - mountRect) / scale = (60, 30) / 1.5 = (40, 20)
            // range rect is iframe-local CSS px: left 10, right 40, bottom 30
            expect(start.style.left).toBe("50px");
            expect(start.style.top).toBe("50px");
            expect(end.style.left).toBe("80px");
            expect(end.style.top).toBe("50px");
        } finally {
            h.cleanup();
        }
    });

    it("coalesces hover hit-testing to one animation frame, ignores touch hover, and skips hover during active input", () => {
        const frames = installFrameQueue();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            h.overlayer.hitTest.mockClear();
            (h.doc as any).elementFromPoint = vi.fn(() => h.doc.querySelector("p"));

            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 9, clientX: 30, clientY: 30,
            });
            expect(frames.raf).not.toHaveBeenCalled();
            expect(h.overlayer.hitTest).not.toHaveBeenCalled();

            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 50, clientY: 40,
            });
            expect(frames.raf).toHaveBeenCalledTimes(1);
            expect(h.overlayer.hitTest).not.toHaveBeenCalled();
            frames.step();
            expect(h.overlayer.hitTest).toHaveBeenCalledTimes(1);
            expect(h.overlayer.hitTest).toHaveBeenLastCalledWith({ x: 30, y: 30 });
            expect(surface.style.cursor).toBe("text");

            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 2, clientX: 30, clientY: 30,
            });
            h.overlayer.hitTest.mockClear();
            frames.clear?.();
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 2, clientX: 60, clientY: 40,
            });
            expect(h.overlayer.hitTest).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
        }
    });

    it("suppresses handle callbacks and refreshes while unmounting during teardown", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 54, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 54, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
            h.onTextSelected.mockClear();
            const startHandle = h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            const controller = (h.engine as any).selectionController;
            const cancelSpy = vi.spyOn(controller, "cancelExternalSelection");
            dispatchPointer(startHandle, "pointerdown", {
                pointerType: "touch", pointerId: 5, clientX: 30, clientY: 40,
            });
            expect((h.engine as any).reflowHandleDragDoc).toBe(h.doc);
            Object.assign(h.engine as any, { isFixedLayoutFormat: true });
            h.engine.syncReflowInputSurface();
            expect(cancelSpy).toHaveBeenCalledTimes(1);
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(0);
            vi.advanceTimersByTime(500);
            expect(h.onTextSelected).not.toHaveBeenCalled();
        } finally {
            h.cleanup();
            vi.useRealTimers();
        }
    });

    it("starts selection drags from existing highlights while taps still open the popover", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const range = h.doc.createRange();
            range.setStart(h.doc.querySelector("p")!.firstChild as Text, 0);
            range.setEnd(h.doc.querySelector("p")!.firstChild as Text, 5);
            h.overlayer.hitTest.mockReturnValue(["annotation-1", range] as any);
            (h.engine as any).annotations = new Map([[
                "a1",
                {
                    id: "a1",
                    bookId: "book-1",
                    type: "highlight",
                    location: "annotation-1",
                    selectedText: "Hello",
                    color: "yellow",
                    createdAt: new Date(),
                },
            ]]);
            const surface = h.surface()!;
            for (const pointerType of ["mouse", "pen"] as const) {
                h.onHighlightActivated.mockClear();
                h.onTextSelected.mockClear();
                dispatchPointer(surface, "pointerdown", {
                    pointerType, pointerId: 61, clientX: 30, clientY: 30,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType, pointerId: 61, clientX: 30, clientY: 30,
                });
                expect(h.onHighlightActivated).toHaveBeenCalledTimes(1);
                expect(h.onTextSelected).not.toHaveBeenCalled();

                h.onHighlightActivated.mockClear();
                h.setSelection("");
                dispatchPointer(surface, "pointerdown", {
                    pointerType, pointerId: 62, clientX: 30, clientY: 30,
                });
                dispatchPointer(surface, "pointermove", {
                    pointerType, pointerId: 62, clientX: 130, clientY: 30,
                });
                expect((h.engine as any).reflowSelectionPointer?.selectionStarted).toBe(true);
                dispatchPointer(surface, "pointerup", {
                    pointerType, pointerId: 62, clientX: 130, clientY: 30,
                });
                vi.advanceTimersByTime(50);
                expect(h.onHighlightActivated).not.toHaveBeenCalled();
                expect(h.onTextSelected).toHaveBeenCalledTimes(1);
                expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                    sectionIndex: 0,
                    text: "Hello",
                });
            }

            // Touch tap opens the highlight popover.
            h.onHighlightActivated.mockClear();
            h.onTextSelected.mockClear();
            h.setSelection("");
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 63, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 63, clientX: 30, clientY: 30,
            });
            expect(h.onHighlightActivated).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected).not.toHaveBeenCalled();

            // Touch long-press inside the highlight selects a word and commits it.
            h.onHighlightActivated.mockClear();
            h.onTextSelected.mockClear();
            h.setSelection("");
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 64, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            expect(h.doc.getSelection()?.isCollapsed).toBe(false);
            expect(h.doc.getSelection()?.toString()).toBe("Hello");
            expect(h.onHighlightActivated).not.toHaveBeenCalled();
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 64, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(300);
            expect(h.onHighlightActivated).not.toHaveBeenCalled();
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                sectionIndex: 0,
                text: "Hello",
            });
        } finally {
            h.cleanup();
        }
    });

    it("drives runtime external selection pointer hooks and clears them on release/cancel", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });
            expect(h.renderer.updateExternalSelectionPointer).toHaveBeenLastCalledWith(30, 30, "mouse");
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            expect(h.renderer.updateExternalSelectionPointer).toHaveBeenLastCalledWith(130, 30, "mouse");
            dispatchPointer(surface, "pointerup", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            expect(h.renderer.endExternalSelectionPointer).toHaveBeenCalled();
            vi.advanceTimersByTime(50);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            h.onTextSelected.mockClear();

            h.renderer.updateExternalSelectionPointer.mockClear();
            h.renderer.endExternalSelectionPointer.mockClear();
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            expect(h.renderer.updateExternalSelectionPointer).toHaveBeenLastCalledWith(30, 30, "touch");
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 130, clientY: 30,
            });
            expect(h.renderer.updateExternalSelectionPointer).toHaveBeenLastCalledWith(130, 30, "touch");
            h.engine.cancelReflowInteractions("panel");
            expect(h.renderer.endExternalSelectionPointer).toHaveBeenCalled();
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 130, clientY: 30,
            });
            vi.advanceTimersByTime(300);
            expect(h.onTextSelected).not.toHaveBeenCalled();
        } finally {
            h.cleanup();
        }
    });

    it("applies scroll progress once per animation frame and hands off once at the scroll boundary", async () => {
        const frames = installFrameQueue();
        const h = makeEngineHarness({ flow: "scroll" });
        try {
            const surface = h.surface()!;
            h.renderer.applyExternalScrollProgress.mockClear();
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 300, timeStamp: 1000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 250, timeStamp: 1016,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 200, timeStamp: 1032,
            });
            expect(h.renderer.applyExternalScrollProgress).not.toHaveBeenCalled();
            frames.step();
            expect(h.renderer.applyExternalScrollProgress).toHaveBeenCalledTimes(1);
            expect(h.renderer.applyExternalScrollProgress).toHaveBeenLastCalledWith(expect.objectContaining({
                top: 50,
                deltaY: 50,
            }));
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 200, timeStamp: 1040,
            });
        } finally {
            h.cleanup();
        }

        const boundaryFrames = installFrameQueue();
        const boundary = makeEngineHarness({ flow: "scroll" });
        try {
            let scrollTop = 100;
            Object.defineProperty(boundary.scrollHost, "scrollTop", {
                configurable: true,
                get: () => scrollTop,
                set: (value: number) => {
                    scrollTop = Math.max(0, Math.min(100, Number(value)));
                },
            });
            const secondMount = document.createElement("div");
            document.body.appendChild(secondMount);
            mockRect(secondMount, 0, 0, 400, 800);
            const secondFrame = document.createElement("iframe");
            secondMount.appendChild(secondFrame);
            mockRect(secondFrame, 20, 10, 400, 800);
            defineSize(secondFrame, 400, 800);
            const secondDoc = document.implementation.createHTMLDocument("boundary-second");
            secondDoc.body.innerHTML = "<p>Second section</p>";
            const secondText = secondDoc.querySelector("p")!.firstChild as Text;
            makeSelectionMock(secondDoc, secondText);
            Object.defineProperty(secondDoc, "defaultView", { configurable: true, value: boundary.win });
            let nextCalls = 0;
            boundary.view.next.mockImplementation(async () => {
                nextCalls += 1;
                boundary.setLayer({
                    mount: secondMount,
                    frame: secondFrame,
                    doc: secondDoc,
                    overlayer: boundary.overlayer,
                });
            });
            const surface = boundary.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 300, timeStamp: 2000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 250, timeStamp: 2016,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 200, timeStamp: 2032,
            });
            expect(nextCalls).toBe(1);
            await Promise.resolve();
            await Promise.resolve();
            expect(boundary.bridge().getLayer()?.doc).toBe(secondDoc);
            expect(secondMount.contains(boundary.surface()!)).toBe(true);
            expect((boundary.engine as any).reflowScrollController.isActive()).toBe(false);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 200, timeStamp: 2040,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 150, timeStamp: 2056,
            });
            boundaryFrames.step();
            expect(nextCalls).toBe(1);
            expect(boundary.view.next).toHaveBeenCalledTimes(1);
        } finally {
            boundary.cleanup();
        }
    });

    it("emits one stage-transform-start per pinch, paged pan, and wheel burst", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness({ flow: "paged" });
        try {
            const events: CustomEvent[] = [];
            h.container.addEventListener("stage-transform-start", (event) => {
                events.push(event as CustomEvent);
            });
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100,
            });
            expect(events).toHaveLength(1);
            expect(events[0].detail).toEqual({ reflowZoom: true });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 300, clientY: 100,
            });
            expect(events).toHaveLength(1);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 300, clientY: 100,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 3, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 4, clientX: 200, clientY: 100,
            });
            expect(events).toHaveLength(2);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 3, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 4, clientX: 200, clientY: 100,
            });

            h.engine.setZoomLevel(1.5);
            events.length = 0;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 5, clientX: 200, clientY: 100,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 5, clientX: 160, clientY: 100,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 5, clientX: 140, clientY: 100,
            });
            expect(events).toHaveLength(1);
            expect(events[0].detail).toEqual({ reflowZoom: true });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 5, clientX: 140, clientY: 100,
            });

            h.engine.setFlow("scroll");
            events.length = 0;
            dispatchWheel(surface, 10);
            dispatchWheel(surface, 10);
            expect(events).toHaveLength(1);
            expect(events[0].detail).toEqual({ reflowZoom: true });
            vi.advanceTimersByTime(200);
            dispatchWheel(surface, 10);
            expect(events).toHaveLength(2);
        } finally {
            h.cleanup();
        }
    });

    it("uses the runtime external swipe policy and clears external runtime mode on fixed layout", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness({ flow: "paged" });
        try {
            expect(h.attributes.has("external-reflow-input")).toBe(true);
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 200, clientY: 100,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 140, clientY: 100,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 140, clientY: 100,
            });
            expect(h.renderer.handleExternalSwipe).toHaveBeenCalledWith(expect.objectContaining({
                dx: -60,
                dy: 0,
            }));

            Object.assign(h.engine as any, { isFixedLayoutFormat: true });
            h.engine.syncReflowInputSurface();
            expect(h.attributes.has("external-reflow-input")).toBe(false);
        } finally {
            h.cleanup();
        }
    });

    it("keeps direct scroll drag and momentum active across progress relocate events", () => {
        const frames = installFrameQueue();
        const h = makeEngineHarness({ flow: "scroll" });
        try {
            const surface = h.surface()!;
            const now = vi.spyOn(performance, "now").mockReturnValue(1000);
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 300, timeStamp: 1000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 250, timeStamp: 1016,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 200, timeStamp: 1032,
            });
            expect((h.engine as any).reflowScrollController.isActive()).toBe(true);
            expect(h.scrollHost.scrollTop).toBe(50);
            frames.step(1032);
            expect(h.renderer.applyExternalScrollProgress).toHaveBeenCalledTimes(1);

            h.view.dispatchEvent(new CustomEvent("relocate", {
                detail: { reason: "scroll", index: 0, section: { current: 0, total: 1 }, fraction: 0.1 },
            }));
            expect((h.engine as any).reflowScrollController.isActive()).toBe(true);
            expect((h.engine as any).reflowTouchGesture?.scrolling).toBe(true);
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 150, timeStamp: 1048,
            });
            expect(h.scrollHost.scrollTop).toBe(100);
            frames.step(1048);

            now.mockReturnValue(1048);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 150, timeStamp: 1048,
            });
            expect((h.engine as any).reflowScrollController.hasMomentum()).toBe(true);
            h.view.dispatchEvent(new CustomEvent("relocate", {
                detail: { reason: "scroll", index: 0, section: { current: 0, total: 1 }, fraction: 0.12 },
            }));
            expect((h.engine as any).reflowScrollController.hasMomentum()).toBe(true);
            const beforeMomentum = h.scrollHost.scrollTop;
            frames.step(1064);
            expect(h.scrollHost.scrollTop).toBeGreaterThan(beforeMomentum);
        } finally {
            h.cleanup();
        }
    });

    it("ignores cross-axis clamp jitter and allows reversing at first/last section overscroll", () => {
        const frames = installFrameQueue();
        const h = makeEngineHarness({ flow: "scroll" });
        try {
            let scrollTop = 0;
            let scrollLeft = 0;
            Object.defineProperty(h.scrollHost, "scrollTop", {
                configurable: true,
                get: () => scrollTop,
                set: (value: number) => {
                    scrollTop = Math.min(100, Math.max(0, Number(value)));
                },
            });
            Object.defineProperty(h.scrollHost, "scrollLeft", {
                configurable: true,
                get: () => scrollLeft,
                set: (value: number) => {
                    scrollLeft = Math.min(0, Math.max(0, Number(value)));
                },
            });
            Object.assign(h.renderer, { scrollProp: "scrollTop", atStart: false, atEnd: false });
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 300, timeStamp: 1000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 140, clientY: 250, timeStamp: 1016,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 80, clientY: 200, timeStamp: 1032,
            });
            expect(h.scrollHost.scrollTop).toBe(50);
            expect(h.scrollHost.scrollLeft).toBe(0);
            expect(h.view.next).not.toHaveBeenCalled();
            expect(h.view.prev).not.toHaveBeenCalled();
            expect((h.engine as any).reflowScrollController.isActive()).toBe(true);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 80, clientY: 200, timeStamp: 1032,
            });

            h.engine.cancelReflowInteractions("deactivation");
            scrollTop = 100;
            Object.assign(h.renderer, { atStart: false, atEnd: true });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 300, timeStamp: 2000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 250, timeStamp: 2016,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 200, timeStamp: 2032,
            });
            expect(scrollTop).toBe(100);
            expect(h.view.next).not.toHaveBeenCalled();
            expect((h.engine as any).reflowScrollController.isActive()).toBe(true);
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 280, timeStamp: 2048,
            });
            expect(scrollTop).toBe(20);
            expect(h.view.next).not.toHaveBeenCalled();
            expect(h.view.prev).not.toHaveBeenCalled();
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 100, clientY: 280, timeStamp: 2048,
            });

            h.engine.cancelReflowInteractions("deactivation");
            scrollTop = 0;
            Object.assign(h.renderer, { atStart: true, atEnd: false });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 3, clientX: 100, clientY: 100, timeStamp: 3000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 3, clientX: 100, clientY: 150, timeStamp: 3016,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 3, clientX: 100, clientY: 200, timeStamp: 3032,
            });
            expect(scrollTop).toBe(0);
            expect(h.view.prev).not.toHaveBeenCalled();
            expect((h.engine as any).reflowTouchGesture?.scrolling).toBe(true);
            expect((h.engine as any).reflowScrollController.isActive()).toBe(true);
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 3, clientX: 100, clientY: 120, timeStamp: 3048,
            });
            expect((h.engine as any).reflowScrollController.isActive()).toBe(true);
            expect(scrollTop).toBe(80);
            expect(h.view.prev).not.toHaveBeenCalled();
            expect(h.view.next).not.toHaveBeenCalled();
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 3, clientX: 100, clientY: 120, timeStamp: 3048,
            });
            frames.step(3064);
        } finally {
            h.cleanup();
        }
    });

    it("tracks smoothed recent touch velocity for slow-hold flick and fast reversal", () => {
        const h = makeEngineHarness({ flow: "paged" });
        try {
            const surface = h.surface()!;
            h.renderer.handleExternalSwipe.mockClear();
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 300, clientY: 100, timeStamp: 1000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 290, clientY: 100, timeStamp: 1500,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 1, clientX: 280, clientY: 100, timeStamp: 1516,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 280, clientY: 100, timeStamp: 1516,
            });
            expect(h.renderer.handleExternalSwipe).toHaveBeenCalledTimes(1);
            const slowHold = h.renderer.handleExternalSwipe.mock.calls[0]![0];
            expect(slowHold).toMatchObject({ dx: -20, dy: 0 });
            expect(slowHold.velocityX).toBeCloseTo(0.4417, 3);
            expect(slowHold.velocityX).toBeGreaterThan(0.4);

            h.renderer.handleExternalSwipe.mockClear();
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 300, clientY: 100, timeStamp: 2000,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100, timeStamp: 2020,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 250, clientY: 100, timeStamp: 2030,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 2, clientX: 250, clientY: 100, timeStamp: 2030,
            });
            expect(h.renderer.handleExternalSwipe).toHaveBeenCalledTimes(1);
            const reversal = h.renderer.handleExternalSwipe.mock.calls[0]![0];
            expect(reversal).toMatchObject({ dx: -50, dy: 0 });
            expect(reversal.velocityX).toBeLessThan(0);
        } finally {
            h.cleanup();
        }
    });

    it("preserves external selection across same-section page relocations and cancels on section replacement", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 80, clientY: 30,
            });
            expect((h.engine as any).reflowSelectionPointer).not.toBeNull();
            h.renderer.updateExternalSelectionPointer.mockClear();
            h.renderer.endExternalSelectionPointer.mockClear();
            h.view.dispatchEvent(new CustomEvent("relocate", {
                detail: {
                    reason: "page",
                    section: { current: 0, total: 2 },
                    index: 0,
                    fraction: 0.3,
                    cfi: "cfi-0",
                },
            }));
            expect((h.engine as any).reflowSelectionPointer).not.toBeNull();
            expect(h.renderer.endExternalSelectionPointer).not.toHaveBeenCalled();
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            expect(h.renderer.updateExternalSelectionPointer).toHaveBeenLastCalledWith(130, 30, "mouse");
            dispatchPointer(surface, "pointerup", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            expect(h.renderer.endExternalSelectionPointer).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(50);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);

            h.onTextSelected.mockClear();
            h.renderer.endExternalSelectionPointer.mockClear();
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 2, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 2, clientX: 80, clientY: 30,
            });
            h.view.dispatchEvent(new CustomEvent("relocate", {
                detail: {
                    reason: "page",
                    section: { current: 1, total: 2 },
                    index: 1,
                    fraction: 0,
                    cfi: "cfi-1",
                },
            }));
            expect((h.engine as any).reflowSelectionPointer).toBeNull();
            expect(h.renderer.endExternalSelectionPointer).toHaveBeenCalled();
            vi.advanceTimersByTime(100);
            expect(h.onTextSelected).not.toHaveBeenCalled();

            h.renderer.endExternalSelectionPointer.mockClear();
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 3, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 3, clientX: 80, clientY: 30,
            });
            h.view.dispatchEvent(new CustomEvent("relocate", {
                detail: {
                    reason: "anchor",
                    section: { current: 0, total: 2 },
                    index: 0,
                    fraction: 0.1,
                    cfi: "cfi-0",
                },
            }));
            expect((h.engine as any).reflowSelectionPointer).toBeNull();
            expect(h.renderer.endExternalSelectionPointer).toHaveBeenCalled();
            vi.advanceTimersByTime(100);
            expect(h.onTextSelected).not.toHaveBeenCalled();
        } finally {
            h.cleanup();
        }
    });

    it("refreshes touch selection handles across same-section page relocations", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 10, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(2);
            expect(h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!.style.left)
                .toBe("30px");
            mockRect(h.frame, 60, 30, 400, 800);
            h.view.dispatchEvent(new CustomEvent("relocate", {
                detail: {
                    reason: "snap",
                    section: { current: 0, total: 1 },
                    index: 0,
                    fraction: 0.5,
                    cfi: "cfi-0",
                },
            }));
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(2);
            expect(h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!.style.left)
                .toBe("70px");
            expect(h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!.style.top)
                .toBe("60px");
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 10, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
        }
    });

    it("keeps one pinch baseline and stage notification when a third touch joins", () => {
        const h = makeEngineHarness({ flow: "paged" });
        try {
            const events: CustomEvent[] = [];
            h.container.addEventListener("stage-transform-start", (event) => {
                events.push(event as CustomEvent);
            });
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100,
            });
            expect(events).toHaveLength(1);
            const pinch = (h.engine as any).reflowPinch;
            expect(pinch.startDistance).toBe(100);
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 3, clientX: 300, clientY: 100,
            });
            expect(events).toHaveLength(1);
            expect((h.engine as any).reflowPinch).toBe(pinch);
            expect(pinch.startDistance).toBe(100);
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 3, clientX: 320, clientY: 100,
            });
            expect(events).toHaveLength(1);
            expect((h.engine as any).reflowPinch).toBe(pinch);
        } finally {
            h.cleanup();
        }
    });

    it("clears touch selection handles on keyboard interaction", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            h.view.dispatchEvent(new CustomEvent("load", { detail: { doc: h.doc, index: 0 } }));
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(2);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
            expect(h.layerMount.querySelectorAll("button").length).toBeGreaterThan(0);
            h.win.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true }));
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(0);
            expect((h.engine as any).reflowSelectionTouchSelection).toBe(false);
        } finally {
            h.cleanup();
        }
    });

    it("shows reader handles only for touch selection, clamps them inward, and keeps mouse selection handle-free", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 30,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(0);
            dispatchPointer(surface, "pointerup", {
                pointerType: "mouse", pointerId: 1, clientX: 130, clientY: 30,
            });
            vi.advanceTimersByTime(50);
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(0);

            h.range.getClientRects = () => [new DOMRect(380, 780, 30, 10)];
            h.range.getBoundingClientRect = () => new DOMRect(380, 780, 30, 10);
            h.setSelection("");
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            const start = h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            const end = h.layerMount.querySelector<HTMLButtonElement>('[data-role="end"]')!;
            expect(start.style.left).toBe("384px");
            expect(start.style.top).toBe("784px");
            expect(end.style.left).toBe("384px");
            expect(end.style.top).toBe("784px");
        } finally {
            h.cleanup();
        }
    });

    it("disables the surface while loading/error and disables reflow modes for fixed layout", () => {
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            h.engine.setReflowInputEnabled(false);
            expect(surface.style.pointerEvents).toBe("none");
            expect(h.engine.isReflowInputSurfaceActive()).toBe(false);
            h.engine.setReflowInputEnabled(true);
            expect(surface.style.pointerEvents).toBe("auto");

            Object.assign(h.engine as any, { isFixedLayoutFormat: true });
            h.engine.syncReflowInputSurface();
            expect(h.engine.isReflowInputSurfaceActive()).toBe(false);
            expect(document.querySelector("[data-modu-reflow-input-surface]")).toBeNull();
            expect((h.doc as any).__modu_reflow_external_input).toBeUndefined();
            expect((h.engine as any).inkInteraction.externalReflowInput).toBe(false);
        } finally {
            h.cleanup();
        }
    });

    it("draws and commits external ink from an idle non-primary pen across consecutive gestures", () => {
        const h = makeEngineHarness();
        try {
            h.engine.setInkDrawing({
                tool: "pen",
                color: "blue",
                widthLevel: 2,
                bookId: "book-1",
                onAdd: h.onInkAdd,
            });
            const surface = h.surface()!;
            for (const pointerId of [7, 8]) {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "pen", pointerId, clientX: 30, clientY: 30, isPrimary: false,
                });
                expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(true);
                dispatchPointer(surface, "pointermove", {
                    pointerType: "pen", pointerId, clientX: 70, clientY: 50, isPrimary: false,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType: "pen", pointerId, clientX: 90, clientY: 70, isPrimary: false,
                });
                expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(false);
            }
            expect(h.engine.getInkAnnotations()).toHaveLength(2);
            expect(h.onInkAdd).toHaveBeenCalledTimes(2);
        } finally {
            h.cleanup();
        }
    });

    it("erases an existing reflow stroke with an idle non-primary pen", () => {
        const h = makeEngineHarness();
        try {
            const onRemove = vi.fn();
            h.engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onRemove });
            const annotation = buildReflowInkAnnotationV2({
                id: "seed-stroke",
                bookId: "book-1",
                sectionIndex: 0,
                color: "blue",
                widthLevel: 2,
                points: [
                    { kind: "section", fx: 0.05, fy: 0.2 },
                    { kind: "section", fx: 0.35, fy: 0.2 },
                ],
            });
            expect(annotation).not.toBeNull();
            (h.engine as any).inkRenderer.addLocalStroke(annotation!, {
                sectionIndex: 0,
                doc: h.doc,
                points: [{ x: 20, y: 20 }, { x: 100, y: 20 }],
            });
            expect(h.engine.getInkAnnotations()).toHaveLength(1);

            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 9, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });

            expect(h.engine.getInkAnnotations()).toHaveLength(0);
            expect(onRemove).toHaveBeenCalledTimes(1);
            expect(onRemove.mock.calls[0][0].id).toBe("seed-stroke");
        } finally {
            h.cleanup();
        }
    });

    it("starts Highlight and ordinary selection from an idle non-primary pen", () => {
        vi.useFakeTimers();
        try {
            for (const tool of ["highlighter", "none"] as const) {
                const h = makeEngineHarness();
                try {
                    h.engine.setReflowActiveTool(tool);
                    const controller = (h.engine as any).selectionController;
                    const beginSpy = vi.spyOn(controller, "beginExternalSelection");
                    const updateSpy = vi.spyOn(controller, "updateExternalSelection");
                    const endSpy = vi.spyOn(controller, "endExternalSelection");
                    const surface = h.surface()!;

                    dispatchPointer(surface, "pointerdown", {
                        pointerType: "pen", pointerId: 31, clientX: 30, clientY: 30, isPrimary: false,
                    });
                    expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({
                        pointerId: 31,
                        pointerType: "pen",
                        sectionIndex: 0,
                        x: 10,
                        y: 20,
                    }));
                    dispatchPointer(surface, "pointermove", {
                        pointerType: "pen", pointerId: 31, clientX: 130, clientY: 30, isPrimary: false,
                    });
                    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({
                        pointerType: "pen",
                        x: 110,
                        y: 20,
                    }));
                    dispatchPointer(surface, "pointerup", {
                        pointerType: "pen", pointerId: 31, clientX: 130, clientY: 30, isPrimary: false,
                    });
                    expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({
                        pointerType: "pen",
                    }));
                    vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 5);
                    expect(h.onTextSelected).toHaveBeenCalledTimes(1);
                    expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                        sectionIndex: 0,
                        text: "Hello",
                    });
                } finally {
                    h.cleanup();
                }
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it("handles idle non-primary pen clicks as highlight activation and viewport taps", () => {
        const h = makeEngineHarness();
        try {
            const range = h.doc.createRange();
            range.setStart(h.doc.querySelector("p")!.firstChild as Text, 0);
            range.setEnd(h.doc.querySelector("p")!.firstChild as Text, 5);
            h.overlayer.hitTest.mockReturnValue(["annotation-1", range] as any);
            (h.engine as any).annotations = new Map([[
                "a1",
                {
                    id: "a1",
                    bookId: "book-1",
                    type: "highlight",
                    location: "annotation-1",
                    selectedText: "Hello",
                    color: "yellow",
                    createdAt: new Date(),
                },
            ]]);
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 41, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 41, clientX: 30, clientY: 30, isPrimary: false,
            });
            expect(h.onHighlightActivated).toHaveBeenCalledTimes(1);
            expect(h.onViewportTap).not.toHaveBeenCalled();

            h.overlayer.hitTest.mockReturnValue([]);
            (h.doc as any).elementFromPoint = vi.fn(() => null);
            (h.engine as any)._lastAnnotationActivatedAt = 0;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 42, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 42, clientX: 30, clientY: 30, isPrimary: false,
            });
            expect(h.onViewportTap).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
        }
    });

    it("ignores a second idle non-primary pen while another pen gesture is active", () => {
        const h = makeEngineHarness();
        try {
            h.engine.setInkDrawing({
                tool: "pen",
                color: "blue",
                widthLevel: 2,
                bookId: "book-1",
                onAdd: h.onInkAdd,
            });
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 61, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 62, clientX: 200, clientY: 300, isPrimary: false,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 62, clientX: 220, clientY: 320, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 62, clientX: 220, clientY: 320, isPrimary: false,
            });
            expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(true);
            expect(h.onInkAdd).not.toHaveBeenCalled();
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 61, clientX: 70, clientY: 50, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 61, clientX: 90, clientY: 70, isPrimary: false,
            });
            expect(h.engine.getInkAnnotations()).toHaveLength(1);
            expect(h.onInkAdd).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
        }
    });

    it("drags a visible touch-origin handle with an idle non-primary pen and commits via the non-touch delay", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 50, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(2);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 50, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            h.onTextSelected.mockClear();

            const startHandle = h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            expect(startHandle).not.toBeNull();
            const controller = (h.engine as any).selectionController;
            const beginSpy = vi.spyOn(controller, "beginExternalSelection");
            const updateSpy = vi.spyOn(controller, "updateExternalSelection");
            const endSpy = vi.spyOn(controller, "endExternalSelection");

            dispatchPointer(startHandle, "pointerdown", {
                pointerType: "pen", pointerId: 51, clientX: 30, clientY: 40, isPrimary: false,
            });
            expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "pen",
                preserveSelection: true,
                anchorCaret: expect.objectContaining({ offset: 5 }),
            }));
            dispatchPointer(startHandle, "pointermove", {
                pointerType: "pen", pointerId: 51, clientX: 60, clientY: 40, isPrimary: false,
            });
            expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "pen",
                x: 40,
                y: 30,
            }));
            expect(h.onTextSelected).not.toHaveBeenCalled();

            dispatchPointer(startHandle, "pointerup", {
                pointerType: "pen", pointerId: 51, clientX: 60, clientY: 40, isPrimary: false,
            });
            expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "pen",
            }));
            expect(h.onTextSelected).not.toHaveBeenCalled();
            vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY - 1);
            expect(h.onTextSelected).not.toHaveBeenCalled();
            vi.advanceTimersByTime(2);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
            vi.useRealTimers();
        }
    });
});

describe("reflow highlight eraser engine", () => {
    it("resolves exact loaded content, ignores missing or mismatched bridge layers without mutating state, and keeps ink erasing working", () => {
        const h = makeEngineHarness();
        try {
            const highlight = makeTextAnnotation("hl-a", "loc-a");
            seedEngineAnnotations(h.engine, [highlight]);
            h.overlayer.hitTestPath.mockReturnValue(["loc-a"]);

            const originalHitTestPath = h.overlayer.hitTestPath;
            (h.overlayer as any).hitTestPath = undefined;
            expect(h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            })).toEqual([]);
            expect(h.engine.getAnnotations()).toEqual([highlight]);
            (h.overlayer as any).hitTestPath = originalHitTestPath;

            const foreignDoc = document.implementation.createHTMLDocument("foreign");
            expect(h.engine.eraseReflowHighlights({
                doc: foreignDoc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            })).toEqual([]);
            expect(h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 2,
                points: [{ x: 10, y: 20 }],
            })).toEqual([]);
            expect(h.overlayer.hitTestPath).not.toHaveBeenCalled();
            expect(h.overlayer.remove).not.toHaveBeenCalled();
            expect(h.engine.getAnnotations()).toEqual([highlight]);
            expect((h.engine as any).annotationLocations.get("loc-a")).toBe(highlight);

            const removed = h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            });
            expect(removed).toEqual([highlight]);
            expect(h.overlayer.remove).toHaveBeenCalledWith("loc-a");

            const secondDoc = document.implementation.createHTMLDocument("second");
            secondDoc.body.innerHTML = "<p>Second</p>";
            const secondText = secondDoc.querySelector("p")!.firstChild as Text;
            makeSelectionMock(secondDoc, secondText);
            Object.defineProperty(secondDoc, "defaultView", { configurable: true, value: h.win });
            const secondOverlayer = makeOverlayerMock();
            h.setLayer({
                doc: secondDoc,
                frame: h.frame,
                mount: h.layerMount,
                overlayer: secondOverlayer.overlayer,
            });
            h.engine.syncReflowInputSurface();

            const untouched = makeTextAnnotation("hl-untouched", "loc-b");
            seedEngineAnnotations(h.engine, [untouched]);
            h.overlayer.hitTestPath.mockClear();
            h.overlayer.remove.mockClear();
            secondOverlayer.overlayer.hitTestPath.mockReturnValue(["loc-b"]);
            expect(h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            })).toEqual([]);
            expect(h.overlayer.hitTestPath).not.toHaveBeenCalled();
            expect(secondOverlayer.overlayer.hitTestPath).not.toHaveBeenCalled();
            expect(h.overlayer.remove).not.toHaveBeenCalled();
            expect(secondOverlayer.overlayer.remove).not.toHaveBeenCalled();
            expect((h.engine as any).annotations.get("hl-untouched")).toBe(untouched);
            expect((h.engine as any).annotationLocations.get("loc-b")).toBe(untouched);

            const stroke = buildReflowInkAnnotationV2({
                id: "second-stroke",
                bookId: "book-1",
                sectionIndex: 1,
                color: "blue",
                widthLevel: 2,
                points: [
                    { kind: "section", fx: 0.05, fy: 0.025 },
                    { kind: "section", fx: 0.25, fy: 0.025 },
                ],
            })!;
            (h.engine as any).inkRenderer.addLocalStroke(stroke, {
                sectionIndex: 1,
                doc: secondDoc,
                points: [{ x: 20, y: 20 }, { x: 100, y: 20 }],
            });
            const onRemove = vi.fn();
            h.engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onRemove });
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 9, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });
            expect(onRemove).toHaveBeenCalledTimes(1);
            expect(onRemove.mock.calls[0][0].id).toBe("second-stroke");
            expect(h.engine.getInkAnnotations()).toEqual([]);
        } finally {
            h.cleanup();
        }
    });

    it("falls back to the bridge layer only when doc and index both match and removes the key from loaded and bridge overlayers", () => {
        const h = makeEngineHarness();
        try {
            const otherDoc = document.implementation.createHTMLDocument("other-content");
            const otherOverlayer = makeOverlayerMock();
            const bridgeOverlayer = makeOverlayerMock();
            h.contents.splice(0, h.contents.length, {
                index: 0,
                doc: otherDoc,
                overlayer: otherOverlayer.overlayer,
            });
            const layer = h.getLayer();
            layer.doc = h.doc;
            layer.index = 0;
            layer.overlayer = bridgeOverlayer.overlayer;

            const highlight = makeTextAnnotation("hl-bridge", "loc-bridge");
            seedEngineAnnotations(h.engine, [highlight]);
            bridgeOverlayer.overlayer.hitTestPath.mockReturnValue(["loc-bridge"]);

            layer.index = 1;
            expect(h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            })).toEqual([]);
            expect(bridgeOverlayer.overlayer.hitTestPath).not.toHaveBeenCalled();

            layer.index = 0;
            layer.doc = otherDoc;
            expect(h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            })).toEqual([]);
            expect(bridgeOverlayer.overlayer.hitTestPath).not.toHaveBeenCalled();
            expect(otherOverlayer.overlayer.hitTestPath).not.toHaveBeenCalled();
            expect((h.engine as any).annotations.get("hl-bridge")).toBe(highlight);
            expect(bridgeOverlayer.overlayer.remove).not.toHaveBeenCalled();
            expect(otherOverlayer.overlayer.remove).not.toHaveBeenCalled();

            layer.doc = h.doc;
            layer.index = 0;
            const removed = h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            });
            expect(removed).toEqual([highlight]);
            expect(bridgeOverlayer.overlayer.hitTestPath).toHaveBeenCalledWith(
                [{ x: 10, y: 20 }],
                4,
            );
            expect(otherOverlayer.overlayer.hitTestPath).not.toHaveBeenCalled();
            expect(bridgeOverlayer.overlayer.remove).toHaveBeenCalledWith("loc-bridge");
            expect(otherOverlayer.overlayer.remove).toHaveBeenCalledWith("loc-bridge");
            expect(h.engine.getAnnotations()).toEqual([]);
        } finally {
            h.cleanup();
        }
    });

    it("computes path hit padding from matching bridge geometry scale and falls back to normalized view scale", () => {
        const capturePadding = (
            setup: (h: ReturnType<typeof makeEngineHarness>) => void,
            points = [{ x: 10, y: 20 }, { x: 30, y: 40 }],
        ): unknown => {
            const h = makeEngineHarness();
            try {
                setup(h);
                h.overlayer.hitTestPath.mockReturnValue([]);
                h.engine.eraseReflowHighlights({
                    doc: h.doc,
                    sectionIndex: 0,
                    points,
                });
                expect(h.overlayer.hitTestPath).toHaveBeenCalledTimes(1);
                expect(h.overlayer.hitTestPath.mock.calls[0][0]).toEqual(points);
                return h.overlayer.hitTestPath.mock.calls[0][1];
            } finally {
                h.cleanup();
            }
        };

        // Matching loaded content with a mismatched bridge uses view scale, not geometry scale.
        expect(capturePadding((h) => {
            mockRect(h.frame, 20, 10, 1600, 800);
            h.engine.syncReflowInputSurface();
            const layer = h.getLayer();
            layer.doc = document.implementation.createHTMLDocument("bridge-mismatch");
            layer.index = 7;
        })).toBe(4);

        // Bridge fallback uses the bridge geometry scale (4 / 4 = 1).
        expect(capturePadding((h) => {
            mockRect(h.frame, 20, 10, 1600, 800);
            h.engine.syncReflowInputSurface();
            h.contents.splice(0, h.contents.length, {
                index: 0,
                doc: document.implementation.createHTMLDocument("other-content"),
                overlayer: makeOverlayerMock().overlayer,
            });
        })).toBe(1);

        const baseHarness = makeEngineHarness();
        const baseGeometry = baseHarness.bridge().getGeometry()!;
        baseHarness.cleanup();
        const invalidGeometries: unknown[] = [
            null,
            { ...baseGeometry, scale: 0 },
            { ...baseGeometry, scale: -2 },
            { ...baseGeometry, scale: Number.NaN },
            { ...baseGeometry, scale: Number.POSITIVE_INFINITY },
        ];
        for (const geometry of invalidGeometries) {
            expect(capturePadding((h) => {
                h.contents.splice(0, h.contents.length, {
                    index: 0,
                    doc: document.implementation.createHTMLDocument("other-content"),
                    overlayer: makeOverlayerMock().overlayer,
                });
                (h.engine as any).zoom_level = 2;
                vi.spyOn(h.bridge(), "getGeometry").mockReturnValue(geometry as any);
            }), `geometry ${String((geometry as any)?.scale)}`).toBe(2);
        }
        expect(capturePadding((h) => {
            h.contents.splice(0, h.contents.length, {
                index: 0,
                doc: document.implementation.createHTMLDocument("other-content"),
                overlayer: makeOverlayerMock().overlayer,
            });
            (h.engine as any).zoom_level = Number.NaN;
            vi.spyOn(h.bridge(), "getGeometry").mockReturnValue({ ...baseGeometry, scale: 0 });
        })).toBe(4);
    });

    it("removes only exact-location live text duplicates, sorts removed records by id, and cleans every overlayer synchronously without redraw or view calls", () => {
        for (const reverse of [false, true]) {
            const h = makeEngineHarness();
            try {
                const secondDoc = document.implementation.createHTMLDocument("second");
                const secondOverlayer = makeOverlayerMock();
                h.contents.push({
                    index: 1,
                    doc: secondDoc,
                    overlayer: secondOverlayer.overlayer,
                });
                const inkSource = buildReflowInkAnnotationV2({
                    id: "ink-at-location",
                    bookId: "book-1",
                    sectionIndex: 0,
                    color: "blue",
                    widthLevel: 2,
                    points: [
                        { kind: "section", fx: 0.1, fy: 0.1 },
                        { kind: "section", fx: 0.2, fy: 0.2 },
                    ],
                })!;
                const definitions: Annotation[] = [
                    makeTextAnnotation("z-hl", "loc-a", { noteContent: "A note" }),
                    makeTextAnnotation("a-dup", "loc-a"),
                    makeTextAnnotation("m-note", "loc-a", { type: "note", noteContent: "Note" }),
                    makeTextAnnotation("b-hl", "loc-b"),
                    makeTextAnnotation("d-note", "loc-b", { type: "note" }),
                    makeTextAnnotation("prefix", "loc-a/suffix"),
                    makeTextAnnotation("bookmark", "loc-a", { type: "bookmark" }),
                    { ...inkSource, id: "x-ink", location: "loc-a" },
                    makeTextAnnotation("other", "loc-c"),
                ];
                const ordered = reverse ? [...definitions].reverse() : definitions;
                seedEngineAnnotations(h.engine, ordered);
                (h.engine as any).annotationLocations.set("unknown-key", ordered[0]);
                const deleteSpy = vi.spyOn((h.engine as any).annotationLocations, "delete");
                const addAnnotation = vi.fn(async () => undefined);
                const deleteAnnotation = vi.fn(async () => undefined);
                Object.assign(h.view, { addAnnotation, deleteAnnotation });
                const removeHighlightSpy = vi.spyOn(h.engine, "removeHighlight");

                h.overlayer.hitTestPath.mockReturnValue(["loc-b", "loc-a", "loc-a", "unknown-key"]);
                const result = h.engine.eraseReflowHighlights({
                    doc: h.doc,
                    sectionIndex: 0,
                    points: [{ x: 10, y: 20 }],
                });

                expect(Array.isArray(result)).toBe(true);
                expect(result.map((annotation) => annotation.id)).toEqual([
                    "a-dup",
                    "b-hl",
                    "d-note",
                    "m-note",
                    "z-hl",
                ]);
                expect(h.engine.getAnnotations().map((annotation) => annotation.id).sort()).toEqual([
                    "bookmark",
                    "other",
                    "prefix",
                    "x-ink",
                ]);
                expect((h.engine as any).annotationLocations.has("loc-a")).toBe(false);
                expect((h.engine as any).annotationLocations.has("loc-b")).toBe(false);
                expect((h.engine as any).annotationLocations.has("unknown-key")).toBe(true);
                expect(deleteSpy.mock.calls.map((call) => call[0]).sort()).toEqual(["loc-a", "loc-b"]);
                expect(h.overlayer.remove.mock.calls.map((call) => call[0]).sort()).toEqual(["loc-a", "loc-b"]);
                expect(secondOverlayer.overlayer.remove.mock.calls.map((call) => call[0]).sort()).toEqual(["loc-a", "loc-b"]);
                expect(h.overlayer.redraw).not.toHaveBeenCalled();
                expect(secondOverlayer.overlayer.redraw).not.toHaveBeenCalled();
                expect(addAnnotation).not.toHaveBeenCalled();
                expect(deleteAnnotation).not.toHaveBeenCalled();
                expect(removeHighlightSpy).not.toHaveBeenCalled();
            } finally {
                h.cleanup();
            }
        }
    });

    it("contains one overlayer remove failure and skips overlayers without remove while cleaning the rest", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const h = makeEngineHarness();
        try {
            const secondOverlayer = makeOverlayerMock();
            h.contents.push({
                index: 1,
                doc: document.implementation.createHTMLDocument("second"),
                overlayer: secondOverlayer.overlayer,
            });
            const missingRemove = makeOverlayerMock().overlayer as Record<string, unknown>;
            delete missingRemove.remove;
            h.contents.push({
                index: 2,
                doc: document.implementation.createHTMLDocument("third"),
                overlayer: missingRemove,
            });
            const highlight = makeTextAnnotation("hl-a", "loc-a");
            seedEngineAnnotations(h.engine, [highlight]);
            h.overlayer.remove.mockImplementationOnce(() => {
                throw new Error("remove failed");
            });
            h.overlayer.hitTestPath.mockReturnValue(["loc-a"]);

            const result = h.engine.eraseReflowHighlights({
                doc: h.doc,
                sectionIndex: 0,
                points: [{ x: 10, y: 20 }],
            });

            expect(result).toEqual([highlight]);
            expect(h.overlayer.remove).toHaveBeenCalledWith("loc-a");
            expect(secondOverlayer.overlayer.remove).toHaveBeenCalledWith("loc-a");
            expect((h.engine as any).annotations.has("hl-a")).toBe(false);
            expect((h.engine as any).annotationLocations.has("loc-a")).toBe(false);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(String(warn.mock.calls[0][0])).toContain("[foliate]");
        } finally {
            h.cleanup();
        }
    });

    it("erases touched ink and highlight text through the reflow eraser gesture without ink callbacks for text", () => {
        const h = makeEngineHarness();
        try {
            const onRemove = vi.fn();
            const onHighlightRemove = vi.fn();
            h.engine.setInkDrawing({
                tool: "eraser",
                bookId: "book-1",
                onRemove,
                onHighlightRemove,
            });
            const stroke1 = buildReflowInkAnnotationV2({
                id: "ink-1",
                bookId: "book-1",
                sectionIndex: 0,
                color: "blue",
                widthLevel: 2,
                points: [
                    { kind: "section", fx: 0.05, fy: 0.025 },
                    { kind: "section", fx: 0.25, fy: 0.025 },
                ],
            })!;
            const stroke2 = buildReflowInkAnnotationV2({
                id: "ink-2",
                bookId: "book-1",
                sectionIndex: 0,
                color: "blue",
                widthLevel: 2,
                points: [
                    { kind: "section", fx: 0.05, fy: 0.15 },
                    { kind: "section", fx: 0.25, fy: 0.15 },
                ],
            })!;
            (h.engine as any).inkRenderer.addLocalStroke(stroke1, {
                sectionIndex: 0,
                doc: h.doc,
                points: [{ x: 20, y: 20 }, { x: 100, y: 20 }],
            });
            (h.engine as any).inkRenderer.addLocalStroke(stroke2, {
                sectionIndex: 0,
                doc: h.doc,
                points: [{ x: 20, y: 120 }, { x: 100, y: 120 }],
            });
            seedEngineAnnotations(h.engine, [
                makeTextAnnotation("txt-z", "loc-a", { noteContent: "note" }),
                makeTextAnnotation("txt-a", "loc-a"),
                makeTextAnnotation("txt-keep", "loc-b"),
            ]);
            h.overlayer.hitTestPath.mockReturnValue(["loc-a"]);
            const surface = h.surface()!;

            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 9, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });

            expect(h.engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual(["ink-2"]);
            expect(onRemove).toHaveBeenCalledTimes(1);
            expect(onRemove.mock.calls[0][0].id).toBe("ink-1");
            expect(onHighlightRemove).toHaveBeenCalledTimes(1);
            expect(onHighlightRemove.mock.calls[0][0].map((annotation: Annotation) => annotation.id)).toEqual([
                "txt-a",
                "txt-z",
            ]);
            expect(h.engine.getAnnotations().map((annotation) => annotation.id)).toEqual(["txt-keep"]);
            expect(h.overlayer.hitTestPath).toHaveBeenCalledWith([{ x: 10, y: 20 }], 4);
            expect(h.overlayer.remove).toHaveBeenCalledWith("loc-a");
        } finally {
            h.cleanup();
        }
    });
});

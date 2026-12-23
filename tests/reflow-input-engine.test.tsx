// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import { INK_PREVIEW_KEY } from "../src/features/reader/engines/foliate-ink-core";
import {
    SELECTION_CAPTURE_DELAY,
    SELECTION_TOUCH_SETTLE_DELAY,
} from "../src/features/reader/lib/selection-lifecycle";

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
    const overlayer = {
        element: null,
        addInk,
        removeInk,
        clearInk: vi.fn(),
        redraw: vi.fn(),
        hitTest: vi.fn((_point: { x: number; y: number }) => [] as unknown[]),
    };
    return { overlayer, addInk, removeInk };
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
    const { overlayer, addInk, removeInk } = makeOverlayerMock();
    const contents: Array<{ index: number; doc: Document; overlayer: any }> = [
        { index: 0, doc, overlayer },
    ];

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

    const renderer = Object.assign(new EventTarget(), {
        getContents: () => contents,
        getContentLayer: () => layer,
        getScrollHost: () => scrollHost,
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        setZoomFocalPoint: vi.fn(),
        clearZoomFocalPoint: vi.fn(),
        scrollStageBy: vi.fn(),
        scrollBy: vi.fn((dx: number, dy: number) => {
            scrollHost.scrollLeft += dx;
            scrollHost.scrollTop += dy;
        }),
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
        container: layerMount.ownerDocument.body,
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
            expect(surface.style.cursor).toBe("crosshair");
            h.engine.setReflowActiveTool("highlighter");
            expect(surface.style.cursor).toBe("text");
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
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 2, clientX: 200, clientY: 100,
            });
            // Simulate a page/scroll transform changing the frame client rect.
            mockRect(h.frame, 50, 30, 400, 800);
            dispatchPointer(surface, "pointermove", {
                pointerType: "touch", pointerId: 2, clientX: 300, clientY: 100,
            });
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(150, 70, 2, true);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            expect(h.engine.getZoomLevel()).toBe(2);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(200, { x: 150, y: 70 });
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
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(150, 90, 1.4, true);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100,
            });
            expect(h.engine.getZoomLevel()).toBeCloseTo(1.4);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(140, { x: 150, y: 90 });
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

    it("shows selection handles, commits handle drags once, and cancels handle drags without committing", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            h.setSelection("Hello");
            h.doc.dispatchEvent(new Event("selectionchange"));
            const layerMount = h.layerMount;
            const handles = layerMount.querySelectorAll<HTMLButtonElement>("button");
            expect(handles).toHaveLength(2);
            const startHandle = layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            const endHandle = layerMount.querySelector<HTMLButtonElement>('[data-role="end"]')!;
            expect(startHandle.style.left).toBe("30px");
            expect(startHandle.style.top).toBe("40px");
            expect(endHandle.style.left).toBe("60px");
            expect(endHandle.style.top).toBe("40px");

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
            expect(surface.style.cursor).toBe("crosshair");
            vi.advanceTimersByTime(2000);
            expect(surface.style.cursor).toBe("crosshair");
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            h.engine.setFlow("scroll");
            expect(surface.style.cursor).toBe("crosshair");

            // Loading/error disable resets and shows the cursor, then hides timer cleanly.
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            h.engine.setReflowInputEnabled(false);
            expect(surface.style.cursor).toBe("crosshair");
            h.engine.setReflowInputEnabled(true);
            expect(surface.style.cursor).toBe("crosshair");

            // Blur and visibility deactivation reset the cursor and clear the timer.
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            window.dispatchEvent(new Event("blur"));
            expect(surface.style.cursor).toBe("crosshair");
            hoverText();
            vi.advanceTimersByTime(1000);
            expect(surface.style.cursor).toBe("none");
            Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
            document.dispatchEvent(new Event("visibilitychange"));
            expect(surface.style.cursor).toBe("crosshair");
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
            expect(surface.style.cursor).toBe("crosshair");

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

    it("toggles zoom around the tap focal point on touch double-tap without toggling chrome twice", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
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
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(110, 60, 1.3, true);
            expect(h.engine.getZoomLevel()).toBeCloseTo(1.3);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(130, { x: 110, y: 60 });
            expect(h.onViewportTap).toHaveBeenCalledTimes(1);
            expect(h.onTextSelected).not.toHaveBeenCalled();

            h.renderer.setZoomFocalPoint.mockClear();
            h.onZoomGestureChange.mockClear();
            tap();
            tap();
            expect(h.renderer.setZoomFocalPoint).toHaveBeenLastCalledWith(110, 60, 1, true);
            expect(h.engine.getZoomLevel()).toBe(1);
            expect(h.onZoomGestureChange).toHaveBeenLastCalledWith(100, { x: 110, y: 60 });
            expect(h.onViewportTap).toHaveBeenCalledTimes(2);
        } finally {
            h.cleanup();
        }
    });

    it("derives handle drag pointerType from pen and mouse handle events", () => {
        for (const pointerType of ["pen", "mouse"] as const) {
            vi.useFakeTimers();
            const h = makeEngineHarness();
            try {
                h.setSelection("Hello");
                h.doc.dispatchEvent(new Event("selectionchange"));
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
});

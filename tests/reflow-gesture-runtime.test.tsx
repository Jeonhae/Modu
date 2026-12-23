// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/features/reader/foliate-js-runtime/paginator.js";
import "../src/features/reader/foliate-js-runtime/view.js";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import { resolveKeyboardPanStep } from "../src/features/reader/lib/reader-view-scale";

const hookMocks = vi.hoisted(() => ({
    useDocumentReader: vi.fn(),
}));

vi.mock("../src/features/reader/hooks/useDocumentReader", () => ({
    useDocumentReader: hookMocks.useDocumentReader,
    default: hookMocks.useDocumentReader,
}));

import { ReaderViewport, type ReaderViewportHandle } from "../src/features/reader/components/ReaderViewport";
import { useSettingsStore } from "../src/core/store";
import { useReflowPanelCancellation } from "../src/features/reader/hooks/useReflowPanelCancellation";
import { SelectionBubble } from "../src/features/reader/components/SelectionBubble";

const iframeSrcDescriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src");

beforeEach(() => {
    Object.defineProperty(HTMLIFrameElement.prototype, "src", {
        configurable: true,
        get() {
            return iframeSrcDescriptor?.get?.call(this) ?? "";
        },
        set() {},
    });
});

afterEach(() => {
    if (iframeSrcDescriptor) {
        Object.defineProperty(HTMLIFrameElement.prototype, "src", iframeSrcDescriptor);
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
});

function createOpenPaginator(sections: any[] = []) {
    const paginator = document.createElement("foliate-paginator") as any;
    paginator.open({ dir: "ltr", sections, transformTarget: new EventTarget() });
    document.body.appendChild(paginator);
    return paginator;
}

function mockContainerGeometry(container: HTMLElement, width: number, height: number) {
    Object.defineProperties(container, {
        getBoundingClientRect: { configurable: true, value: () => new DOMRect(0, 0, width, height) },
        offsetWidth: { configurable: true, get: () => width },
        offsetHeight: { configurable: true, get: () => height },
        clientWidth: { configurable: true, get: () => width },
        clientHeight: { configurable: true, get: () => height },
    });
}

function mockViewGeometry(viewElement: HTMLElement, width: number, height: number) {
    Object.defineProperty(viewElement, "getBoundingClientRect", {
        configurable: true,
        value: () => new DOMRect(0, 0, width, height),
    });
}

function stageElements(frame: HTMLIFrameElement) {
    const viewElement = frame.parentElement as HTMLElement;
    const panStage = viewElement?.parentElement as HTMLElement;
    const scaleStage = panStage?.parentElement as HTMLElement;
    const container = scaleStage?.parentElement as HTMLElement;
    return { viewElement, panStage, scaleStage, container };
}

async function loadSection(
    paginator: any,
    index: number,
    options: {
        previousFrame?: HTMLIFrameElement;
        beforeLoad?: (doc: Document, frame: HTMLIFrameElement) => void;
    } = {},
) {
    const go = paginator.goTo({ index });
    let frame: HTMLIFrameElement | undefined;
    let doc: Document | undefined;
    for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        const currentDoc = paginator.getContents()[0]?.doc as Document | undefined;
        const candidate = currentDoc?.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
        if (candidate && candidate !== options.previousFrame && candidate.tagName === "IFRAME") {
            frame = candidate;
            doc = currentDoc;
            break;
        }
    }
    if (!frame || !doc) throw new Error("section view frame was not created");
    options.beforeLoad?.(doc, frame);
    frame.dispatchEvent(new Event("load"));
    await go;
    return { frame, doc };
}

function destroyPaginator(paginator: any) {
    try {
        paginator.destroy?.();
    } finally {
        paginator.remove();
    }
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
        step(time = 16) {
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

function touch(clientX: number, clientY: number) {
    return { clientX, clientY, screenX: clientX, screenY: clientY };
}

function dispatchTouch(
    target: EventTarget,
    type: string,
    touches: any[],
    changedTouches: any[] = touches,
    timeStamp: number = performance.now(),
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        touches: { value: touches },
        changedTouches: { value: changedTouches },
        timeStamp: { value: timeStamp },
    });
    target.dispatchEvent(event);
    return event;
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
    } = {},
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        clientX: { value: init.clientX ?? 0 },
        clientY: { value: init.clientY ?? 0 },
        pointerId: { value: init.pointerId ?? 1 },
        pointerType: { value: init.pointerType ?? "mouse" },
        button: { value: init.button ?? 0 },
        isPrimary: { value: init.isPrimary ?? true },
    });
    target.dispatchEvent(event);
    return event;
}

function selectParagraph(doc: Document) {
    const paragraph = doc.querySelector("p");
    if (!paragraph) throw new Error("missing paragraph");
    const selection = doc.getSelection();
    if (!selection) throw new Error("missing selection");
    const range = doc.createRange();
    range.selectNodeContents(paragraph);
    selection.removeAllRanges();
    selection.addRange(range);
    return selection;
}

describe("reflow paginator gesture runtime", () => {
    it("routes iframe touch drags once and cleans up listeners across section replacement and destroy", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const first = await loadSection(paginator, 0);
            const firstRefs = stageElements(first.frame);
            mockContainerGeometry(firstRefs.container, 400, 600);
            mockViewGeometry(firstRefs.viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();
            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (event: Event) => starts.push(event));

            dispatchTouch(first.doc.body, "touchstart", [touch(200, 100)]);
            const move = dispatchTouch(first.doc.body, "touchmove", [touch(160, 100)]);
            expect(move.defaultPrevented).toBe(true);
            // Local iframe delta (40) scales to a 60px visual stage pan at 150%.
            expect(paginator.getStagePan()).toEqual({ x: 60, y: 0 });
            expect(starts).toHaveLength(1);

            const second = await loadSection(paginator, 1, { previousFrame: first.frame });
            const secondRefs = stageElements(second.frame);
            mockContainerGeometry(secondRefs.container, 400, 600);
            mockViewGeometry(secondRefs.viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();
            const staleStartCount = starts.length;
            const stale = dispatchTouch(first.doc.body, "touchmove", [touch(100, 100)]);
            expect(stale.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(starts).toHaveLength(staleStartCount);

            dispatchTouch(second.doc.body, "touchstart", [touch(200, 100)]);
            const fresh = dispatchTouch(second.doc.body, "touchmove", [touch(170, 100)]);
            expect(fresh.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 45, y: 0 });

            paginator.destroy();
            const afterDestroy = dispatchTouch(second.doc.body, "touchmove", [touch(100, 100)]);
            expect(afterDestroy.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 45, y: 0 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("pans scaled iframe one-finger drags by visual delta without drift at 150% and 200%", async () => {
        for (const scale of [1.5, 2]) {
            const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
            try {
                const { frame, doc } = await loadSection(paginator, 0);
                const { container, viewElement } = stageElements(frame);
                mockContainerGeometry(container, 400, 600);
                mockViewGeometry(viewElement, 3000, 900);
                paginator.setAttribute("view-scale", String(scale));
                await paginator.scrollToAnchor(0);
                paginator.setStagePan(100, 100);
                Object.defineProperty(frame, "getBoundingClientRect", {
                    configurable: true,
                    value: () => {
                        const pan = paginator.getStagePan();
                        const match = viewElement.style.transform.match(
                            /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/,
                        );
                        const tx = match ? Number(match[1]) : 0;
                        const ty = match ? Number(match[2]) : 0;
                        return new DOMRect(
                            tx * scale - pan.x,
                            ty * scale - pan.y,
                            3000 * scale,
                            900 * scale,
                        );
                    },
                });
                const visualToClient = (x: number, y: number) => {
                    const frameRect = frame.getBoundingClientRect();
                    const containerRect = container.getBoundingClientRect();
                    return {
                        clientX: (x - (frameRect.left - containerRect.left)) / scale,
                        clientY: (y - (frameRect.top - containerRect.top)) / scale,
                        screenX: x + 500,
                        screenY: y + 300,
                    };
                };

                const start = visualToClient(200, 200);
                dispatchTouch(doc.body, "touchstart", [start]);
                const firstMove = dispatchTouch(doc.body, "touchmove", [visualToClient(170, 180)]);
                expect(firstMove.defaultPrevented, `scale ${scale}`).toBe(true);
                expect(paginator.getStagePan().x, `scale ${scale} first x`).toBeCloseTo(130, 5);
                expect(paginator.getStagePan().y, `scale ${scale} first y`).toBeCloseTo(120, 5);

                // The iframe moved after the first pan; the next touch coordinate
                // is relative to its new frame transform and must still pan by the
                // visual finger delta without compounding drift.
                dispatchTouch(doc.body, "touchmove", [visualToClient(150, 160)]);
                expect(paginator.getStagePan().x, `scale ${scale} second x`).toBeCloseTo(150, 5);
                expect(paginator.getStagePan().y, `scale ${scale} second y`).toBeCloseTo(140, 5);

                let visualX = 150;
                let visualY = 160;
                for (let step = 0; step < 3; step++) {
                    visualX -= 10;
                    visualY -= 5;
                    dispatchTouch(doc.body, "touchmove", [visualToClient(visualX, visualY)]);
                }
                expect(paginator.getStagePan().x, `scale ${scale} final x`).toBeCloseTo(180, 5);
                expect(paginator.getStagePan().y, `scale ${scale} final y`).toBeCloseTo(155, 5);
                dispatchTouch(doc.body, "touchend", [], [visualToClient(visualX, visualY)]);
            } finally {
                destroyPaginator(paginator);
            }
        }
    });

    it("pans scaled scroll-flow iframe drags by visual delta without drift", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 400, 1200);
            paginator.setAttribute("flow", "scrolled");
            const scale = 1.5;
            paginator.setAttribute("view-scale", String(scale));
            container.scrollLeft = 100;
            container.scrollTop = 50;
            Object.defineProperty(frame, "getBoundingClientRect", {
                configurable: true,
                value: () => new DOMRect(
                    -container.scrollLeft,
                    -container.scrollTop,
                    400 * scale,
                    1200 * scale,
                ),
            });
            const visualToClient = (x: number, y: number) => {
                const frameRect = frame.getBoundingClientRect();
                return {
                    clientX: (x - frameRect.left) / scale,
                    clientY: (y - frameRect.top) / scale,
                    screenX: x + 400,
                    screenY: y + 250,
                };
            };
            dispatchTouch(doc.body, "touchstart", [visualToClient(200, 200)]);
            dispatchTouch(doc.body, "touchmove", [visualToClient(170, 180)]);
            expect(container.scrollLeft).toBeCloseTo(130, 5);
            expect(container.scrollTop).toBeCloseTo(70, 5);
            dispatchTouch(doc.body, "touchmove", [visualToClient(150, 160)]);
            expect(container.scrollLeft).toBeCloseTo(150, 5);
            expect(container.scrollTop).toBeCloseTo(90, 5);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("tracks multi-move 100% paged iframe drags visually and snaps/turns in the right direction", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            await paginator.scrollToAnchor(0);
            paginator.resetStagePan();
            frames.clear();
            const parseTransform = () => {
                const match = viewElement.style.transform.match(
                    /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)/,
                );
                return { x: match ? Number(match[1]) : 0, y: match ? Number(match[2]) : 0 };
            };
            Object.defineProperty(frame, "getBoundingClientRect", {
                configurable: true,
                value: () => {
                    const { x, y } = parseTransform();
                    return new DOMRect(x, y, 3000, 900);
                },
            });
            const visualToClient = (x: number, y: number) => {
                const frameRect = frame.getBoundingClientRect();
                return {
                    clientX: x - frameRect.left,
                    clientY: y - frameRect.top,
                    screenX: x + 700,
                    screenY: y + 400,
                };
            };

            // Slow multi-move drag tracks the finger 1:1 and snaps back.
            dispatchTouch(doc.body, "touchstart", [visualToClient(200, 100)], undefined, 0);
            dispatchTouch(doc.body, "touchmove", [visualToClient(170, 100)], undefined, 500);
            expect(parseTransform().x).toBeCloseTo(-430, 5);
            dispatchTouch(doc.body, "touchmove", [visualToClient(150, 100)], undefined, 1000);
            expect(parseTransform().x).toBeCloseTo(-450, 5);
            dispatchTouch(doc.body, "touchend", [], [visualToClient(150, 100)], 1000);
            frames.step();
            expect(parseTransform().x).toBeCloseTo(-400, 5);
            expect(paginator.page).toBe(1);

            // Continuing left past 20% turns to the next page despite iframe
            // local coordinates shifting the other way as the frame moves.
            frames.clear();
            dispatchTouch(doc.body, "touchstart", [visualToClient(200, 100)], undefined, 0);
            dispatchTouch(doc.body, "touchmove", [visualToClient(150, 100)], undefined, 1000);
            expect(parseTransform().x).toBeCloseTo(-450, 5);
            dispatchTouch(doc.body, "touchmove", [visualToClient(100, 100)], undefined, 2000);
            expect(parseTransform().x).toBeCloseTo(-500, 5);
            dispatchTouch(doc.body, "touchend", [], [visualToClient(100, 100)], 2000);
            frames.step();
            expect(paginator.page).toBe(2);
            expect(parseTransform().x).toBeCloseTo(-800, 5);

            // Dragging right from page 2 turns back to page 1.
            frames.clear();
            dispatchTouch(doc.body, "touchstart", [visualToClient(200, 100)], undefined, 0);
            dispatchTouch(doc.body, "touchmove", [visualToClient(250, 100)], undefined, 1000);
            expect(parseTransform().x).toBeCloseTo(-750, 5);
            dispatchTouch(doc.body, "touchmove", [visualToClient(300, 100)], undefined, 2000);
            expect(parseTransform().x).toBeCloseTo(-700, 5);
            dispatchTouch(doc.body, "touchend", [], [visualToClient(300, 100)], 2000);
            frames.step();
            expect(paginator.page).toBe(1);
            expect(parseTransform().x).toBeCloseTo(-400, 5);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("snaps a 100% paged live drag to a valid page before starting a pinch", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            await paginator.scrollToAnchor(0);
            paginator.resetStagePan();
            frames.clear();
            const parseTransform = () => {
                const match = viewElement.style.transform.match(
                    /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)/,
                );
                return { x: match ? Number(match[1]) : 0, y: match ? Number(match[2]) : 0 };
            };
            Object.defineProperty(frame, "getBoundingClientRect", {
                configurable: true,
                value: () => {
                    const { x, y } = parseTransform();
                    return new DOMRect(x, y, 3000, 900);
                },
            });
            const visualToClient = (x: number, y: number) => {
                const frameRect = frame.getBoundingClientRect();
                return { clientX: x - frameRect.left, clientY: y - frameRect.top };
            };
            dispatchTouch(doc.body, "touchstart", [visualToClient(200, 100)], undefined, 0);
            dispatchTouch(doc.body, "touchmove", [visualToClient(150, 100)], undefined, 1000);
            expect(parseTransform().x).toBeCloseTo(-450, 5);

            // Adding a second finger mid-drag must first snap the live drag
            // back onto a valid page before entering the pinch gesture.
            dispatchTouch(
                doc.body,
                "touchstart",
                [visualToClient(150, 100), visualToClient(250, 100)],
                [visualToClient(250, 100)],
                1000,
            );
            expect(parseTransform().x).toBeCloseTo(-400, 5);
            expect(paginator.page).toBe(1);
            dispatchTouch(
                doc.body,
                "touchmove",
                [visualToClient(100, 100), visualToClient(300, 100)],
                undefined,
                1500,
            );
            frames.step();
            dispatchTouch(doc.body, "touchend", [], [visualToClient(300, 100)], 1500);
            expect(parseTransform().x).toBeCloseTo(-400, 5);
            expect(paginator.page).toBe(1);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("does not intercept single-finger touch panning in 100% scrolled flow", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 400, 1200);
            paginator.setAttribute("flow", "scrolled");
            const scrollBy = vi.fn();
            (container as any).scrollBy = scrollBy;
            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => starts.push(e));

            dispatchTouch(doc.body, "touchstart", [touch(200, 100)]);
            const nativeMove = dispatchTouch(doc.body, "touchmove", [touch(120, 40)]);
            expect(nativeMove.defaultPrevented).toBe(false);
            expect(scrollBy).not.toHaveBeenCalled();
            expect(starts).toHaveLength(0);
            dispatchTouch(doc.body, "touchend", [], [touch(120, 40)]);

            // At non-100% zoom the manual two-axis pan still owns the gesture.
            paginator.setAttribute("view-scale", "1.5");
            expect(starts).toHaveLength(1);
            starts.length = 0;
            dispatchTouch(doc.body, "touchstart", [touch(200, 100)]);
            const zoomedMove = dispatchTouch(doc.body, "touchmove", [touch(180, 100)]);
            expect(zoomedMove.defaultPrevented).toBe(true);
            expect(scrollBy).toHaveBeenCalledWith(30, 0);
            expect(starts).toHaveLength(1);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("turns pages only when a zoomed touch drag continues past the pan boundary", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            await paginator.scrollToAnchor(0);
            paginator.resetStagePan();
            paginator.setStagePan(200, 0);
            dispatchTouch(doc.body, "touchstart", [touch(250, 100)]);
            for (const x of [200, 150, 100]) {
                dispatchTouch(doc.body, "touchmove", [touch(x, 100)]);
            }
            expect(paginator.page).toBe(1);
            dispatchTouch(doc.body, "touchend", [], [touch(100, 100)]);
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(paginator.page).toBeGreaterThan(1);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("does not misclassify an 11-12px paged drag as a tap and snaps the page back", async () => {
        for (const distance of [11, 12]) {
            const frames = installFrameQueue();
            const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
            try {
                const { frame } = await loadSection(paginator, 0);
                const { container, viewElement } = stageElements(frame);
                mockContainerGeometry(container, 400, 600);
                mockViewGeometry(viewElement, 3000, 900);
                await paginator.scrollToAnchor(0);
                paginator.resetStagePan();
                frames.clear();
                const zooms: number[] = [];
                paginator.addEventListener("view-zoom-request", (e: any) => zooms.push(e.detail.zoomPercent));
                const initialTransform = viewElement.style.transform;

                dispatchTouch(paginator, "touchstart", [touch(200, 100)], undefined, 0);
                const move = dispatchTouch(
                    paginator,
                    "touchmove",
                    [touch(200 - distance, 100)],
                    undefined,
                    150,
                );
                expect(move.defaultPrevented, `distance ${distance}`).toBe(true);
                expect(viewElement.style.transform, `distance ${distance}`).not.toBe(initialTransform);
                dispatchTouch(
                    paginator,
                    "touchend",
                    [],
                    [touch(200 - distance, 100)],
                    150,
                );
                expect(zooms, `distance ${distance}`).toEqual([]);
                expect(frames.pending(), `distance ${distance}`).toBe(1);
                frames.step();
                expect(viewElement.style.transform, `distance ${distance}`).toBe(initialTransform);
            } finally {
                destroyPaginator(paginator);
            }
        }
    });

    it("coalesces pinch zoom requests with focal point and preserves focal content on scale change", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.resetStagePan();
            const requests: any[] = [];
            paginator.addEventListener("view-zoom-request", (e: any) => requests.push(e.detail));

            dispatchTouch(doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            dispatchTouch(doc.body, "touchmove", [touch(50, 100), touch(250, 100)]);
            dispatchTouch(doc.body, "touchmove", [touch(25, 100), touch(275, 100)]);
            expect(requests).toHaveLength(0);
            expect(frames.pending()).toBeGreaterThanOrEqual(1);
            frames.step();
            expect(requests).toHaveLength(1);
            expect(requests[0]).toMatchObject({
                zoomPercent: 250,
                focalX: 150,
                focalY: 100,
            });

            paginator.setAttribute("view-scale", "2.5");
            expect(paginator.getStagePan()).toEqual({ x: 225, y: 150 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("commits the final pinch zoom on touchend and omits cancelled pinch frames", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.resetStagePan();
            const requests: any[] = [];
            paginator.addEventListener("view-zoom-request", (e: any) => requests.push(e.detail));

            dispatchTouch(doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            dispatchTouch(doc.body, "touchmove", [touch(50, 100), touch(250, 100)]);
            dispatchTouch(doc.body, "touchend", [], [touch(50, 100)]);
            expect(requests).toHaveLength(1);
            expect(requests[0].zoomPercent).toBe(200);
            frames.step();
            expect(requests).toHaveLength(1);

            // Touchcancel discards the pending pinch frame and clears the gesture.
            dispatchTouch(doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            dispatchTouch(doc.body, "touchmove", [touch(50, 100), touch(250, 100)]);
            dispatchTouch(doc.body, "touchcancel", [], []);
            frames.step();
            expect(requests).toHaveLength(1);
            const afterCancel = dispatchTouch(doc.body, "touchmove", [touch(10, 10)]);
            expect(afterCancel.defaultPrevented).toBe(false);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("two-finger midpoint drag pans paged zoomed and scroll flow stages", async () => {
        const paged = createOpenPaginator([{ load: async () => "about:blank" }]);
        const scrolled = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const pagedLoaded = await loadSection(paged, 0);
            const pagedRefs = stageElements(pagedLoaded.frame);
            mockContainerGeometry(pagedRefs.container, 400, 600);
            mockViewGeometry(pagedRefs.viewElement, 3000, 900);
            paged.setAttribute("view-scale", "1.5");
            paged.setAttribute("ink-tool", "pen");
            paged.resetStagePan();
            const pagedStarts: Event[] = [];
            paged.addEventListener("stage-transform-start", (e: Event) => pagedStarts.push(e));
            const pagedRequests: any[] = [];
            paged.addEventListener("view-zoom-request", (e: any) => pagedRequests.push(e.detail));

            dispatchTouch(pagedLoaded.doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            const pagedMove = dispatchTouch(pagedLoaded.doc.body, "touchmove", [touch(80, 80), touch(180, 80)]);
            expect(pagedMove.defaultPrevented).toBe(true);
            expect(paged.getStagePan()).toEqual({ x: 30, y: 30 });
            expect(pagedStarts).toHaveLength(1);
            expect(pagedRequests).toEqual([]);
            dispatchTouch(pagedLoaded.doc.body, "touchend", [], [touch(80, 80)]);

            const scrolledLoaded = await loadSection(scrolled, 0);
            const scrolledRefs = stageElements(scrolledLoaded.frame);
            mockContainerGeometry(scrolledRefs.container, 400, 600);
            mockViewGeometry(scrolledRefs.viewElement, 400, 1200);
            scrolled.setAttribute("flow", "scrolled");
            const scrollBy = vi.fn();
            (scrolledRefs.container as any).scrollBy = scrollBy;
            const scrolledRequests: any[] = [];
            scrolled.addEventListener("view-zoom-request", (e: any) => scrolledRequests.push(e.detail));
            dispatchTouch(scrolledLoaded.doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            dispatchTouch(scrolledLoaded.doc.body, "touchmove", [touch(90, 90), touch(190, 90)]);
            expect(scrollBy).toHaveBeenCalledWith(10, 10);
            expect(scrolledRequests).toEqual([]);
        } finally {
            destroyPaginator(paged);
            destroyPaginator(scrolled);
        }
    });

    it("double tap carries focal point, suppresses zoom in Pen mode, and preserves focal content", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.resetStagePan();
            const requests: any[] = [];
            paginator.addEventListener("view-zoom-request", (e: any) => requests.push(e.detail));

            const first = touch(150, 100);
            dispatchTouch(paginator, "touchstart", [first]);
            dispatchTouch(paginator, "touchend", [], [first]);
            const second = touch(150, 100);
            dispatchTouch(paginator, "touchstart", [second]);
            dispatchTouch(paginator, "touchend", [], [second]);
            expect(requests).toHaveLength(1);
            expect(requests[0]).toMatchObject({
                zoomPercent: 130,
                focalX: 150,
                focalY: 100,
            });
            paginator.setAttribute("view-scale", "1.3");
            expect(paginator.getStagePan()).toEqual({ x: 45, y: 30 });

            paginator.setAttribute("view-scale", "1");
            paginator.setAttribute("ink-tool", "pen");
            requests.length = 0;
            const penTap = touch(150, 100);
            dispatchTouch(paginator, "touchstart", [penTap]);
            dispatchTouch(paginator, "touchend", [], [penTap]);
            dispatchTouch(paginator, "touchstart", [penTap]);
            dispatchTouch(paginator, "touchend", [], [penTap]);
            expect(requests).toEqual([]);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("preserves the focal content point when scaling scroll flow", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 400, 1200);
            Object.defineProperties(container, {
                scrollWidth: { configurable: true, get: () => 1000 },
                scrollHeight: { configurable: true, get: () => 1000 },
            });
            paginator.setAttribute("flow", "scrolled");
            container.scrollLeft = 100;
            container.scrollTop = 50;

            const tap = touch(150, 100);
            dispatchTouch(paginator, "touchstart", [tap]);
            dispatchTouch(paginator, "touchend", [], [tap]);
            dispatchTouch(paginator, "touchstart", [tap]);
            dispatchTouch(paginator, "touchend", [], [tap]);
            paginator.setAttribute("view-scale", "1.3");
            expect(container.scrollLeft).toBeCloseTo(175, 5);
            expect(container.scrollTop).toBeCloseTo(95, 5);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("auto-pans selection drags at viewport edges in both axes, continues, stops on release, and never auto-turns touch selection", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0, {
                beforeLoad: (d) => {
                    d.body.innerHTML = "<p>Select me please</p>";
                },
            });
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.setStagePan(100, 100);
            selectParagraph(doc);
            frames.clear();

            // Interior pointer does not start auto-pan.
            dispatchPointer(doc.body, "pointerdown", { clientX: 200, clientY: 200, pointerId: 1 });
            doc.dispatchEvent(new Event("selectionchange"));
            expect(frames.pending()).toBe(0);
            expect(paginator.getStagePan()).toEqual({ x: 100, y: 100 });

            // Bottom-right edge pans right/down continuously across frames.
            const edgeMove = dispatchPointer(doc.body, "pointermove", {
                clientX: 350,
                clientY: 500,
                pointerId: 1,
            });
            expect(edgeMove.defaultPrevented).toBe(false);
            expect(frames.pending()).toBe(1);
            frames.step();
            expect(paginator.getStagePan()).toEqual({ x: 124, y: 124 });
            expect(frames.pending()).toBe(1);
            frames.step();
            expect(paginator.getStagePan()).toEqual({ x: 148, y: 148 });

            // Moving inside stops the continuous loop; release also stops it.
            dispatchPointer(doc.body, "pointermove", { clientX: 200, clientY: 200, pointerId: 1 });
            expect(frames.pending()).toBe(0);
            const stoppedAt = paginator.getStagePan();
            frames.step();
            expect(paginator.getStagePan()).toEqual(stoppedAt);

            // Top-left edge pans in the opposite direction.
            dispatchPointer(doc.body, "pointermove", { clientX: 10, clientY: 10, pointerId: 1 });
            expect(frames.pending()).toBe(1);
            frames.step();
            expect(paginator.getStagePan()).toEqual({ x: 124, y: 124 });
            dispatchPointer(doc.body, "pointerup", { pointerId: 1 });
            expect(frames.pending()).toBe(0);
            frames.step();
            expect(paginator.getStagePan()).toEqual({ x: 124, y: 124 });

            // Touch selection handles at the pan boundary must never turn pages.
            paginator.setStagePan(200, 300);
            const nextSpy = vi.spyOn(paginator, "next");
            const prevSpy = vi.spyOn(paginator, "prev");
            dispatchPointer(doc.body, "pointerdown", {
                clientX: 200,
                clientY: 200,
                pointerId: 2,
                pointerType: "touch",
            });
            doc.dispatchEvent(new Event("selectionchange"));
            dispatchPointer(doc.body, "pointermove", {
                clientX: 500,
                clientY: 700,
                pointerId: 2,
                pointerType: "touch",
            });
            expect(frames.pending()).toBe(1);
            frames.step();
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });
            expect(frames.pending()).toBe(0);
            expect(nextSpy).not.toHaveBeenCalled();
            expect(prevSpy).not.toHaveBeenCalled();
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("uses iframe-local client coordinates for tap and pinch focal points with nonzero frame offsets and scale", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            Object.defineProperty(frame, "getBoundingClientRect", {
                configurable: true,
                value: () => new DOMRect(40, 20, 300, 150),
            });
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();
            const frames = installFrameQueue();
            const requests: any[] = [];
            paginator.addEventListener("view-zoom-request", (e: any) => requests.push(e.detail));

            // screenX/Y deliberately differ from iframe-local clientX/Y.
            const left = { clientX: 100, clientY: 100, screenX: 700, screenY: 500 };
            const right = { clientX: 200, clientY: 100, screenX: 900, screenY: 620 };
            dispatchTouch(doc.body, "touchstart", [left, right]);
            dispatchTouch(doc.body, "touchmove", [
                { clientX: 50, clientY: 100, screenX: 620, screenY: 500 },
                { clientX: 250, clientY: 100, screenX: 980, screenY: 620 },
            ]);
            frames.step();
            expect(requests).toHaveLength(1);
            expect(requests[0]).toMatchObject({
                zoomPercent: 300,
                focalX: 40 + 150 * 1.5,
                focalY: 20 + 100 * 1.5,
            });
            dispatchTouch(doc.body, "touchend", [], [right]);
            paginator.setAttribute("view-scale", "3");
            expect(paginator.getStagePan().x).toBeCloseTo(265, 5);
            expect(paginator.getStagePan().y).toBeCloseTo(170, 5);

            // Double-tap focal uses the same iframe-local client mapping.
            paginator.setAttribute("view-scale", "1");
            paginator.resetStagePan();
            requests.length = 0;
            frames.clear();
            const tap = { clientX: 150, clientY: 100, screenX: 900, screenY: 700 };
            dispatchTouch(doc.body, "touchstart", [tap]);
            dispatchTouch(doc.body, "touchend", [], [tap]);
            dispatchTouch(doc.body, "touchstart", [tap]);
            dispatchTouch(doc.body, "touchend", [], [tap]);
            expect(requests).toHaveLength(1);
            expect(requests[0]).toMatchObject({
                zoomPercent: 130,
                focalX: 40 + 150,
                focalY: 20 + 100,
            });
            paginator.setAttribute("view-scale", "1.3");
            expect(paginator.getStagePan().x).toBeCloseTo(57, 5);
            expect(paginator.getStagePan().y).toBeCloseTo(36, 5);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("does not emit or arm focal for pure two-finger translation and clears canceled pinch focal", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.setStagePan(80, 90);
            const requests: any[] = [];
            paginator.addEventListener("view-zoom-request", (e: any) => requests.push(e.detail));

            dispatchTouch(doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            const move = dispatchTouch(doc.body, "touchmove", [touch(120, 110), touch(220, 110)]);
            expect(move.defaultPrevented).toBe(true);
            frames.step();
            expect(requests).toEqual([]);
            expect(paginator.getStagePan()).toEqual({ x: 50, y: 75 });
            dispatchTouch(doc.body, "touchend", [], [touch(120, 110)]);
            frames.step();
            expect(requests).toEqual([]);

            // Subsequent settings-style scale change anchors the viewport
            // center instead of applying a stale pinch focal point.
            paginator.setAttribute("view-scale", "2");
            expect(paginator.getStagePan().x).toBeCloseTo(133.3333333333, 5);
            expect(paginator.getStagePan().y).toBeCloseTo(200, 5);
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.getStagePan().x).toBeCloseTo(50, 5);
            expect(paginator.getStagePan().y).toBeCloseTo(75, 5);

            // A pinch queued then canceled must also discard its pending focal.
            paginator.setStagePan(80, 90);
            dispatchTouch(doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            dispatchTouch(doc.body, "touchmove", [touch(50, 100), touch(250, 100)]);
            dispatchTouch(doc.body, "touchcancel", [], []);
            frames.step();
            expect(requests).toEqual([]);
            paginator.setAttribute("view-scale", "2");
            // Center anchoring (not the canceled 2x pinch focal) from 150%:
            // base center = ((200+80)/1.5, (300+90)/1.5).
            expect(paginator.getStagePan().x).toBeCloseTo(173.3333333333, 5);
            expect(paginator.getStagePan().y).toBeCloseTo(220, 5);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("rejects stale pending focal when a zoom request is clamped or results in a different scale", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            const requests: any[] = [];
            paginator.addEventListener("view-zoom-request", (e: any) => requests.push(e.detail));

            // Paged 100% pinching down requests 50%, which the app clamps to 100%.
            dispatchTouch(doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            dispatchTouch(doc.body, "touchmove", [touch(125, 100), touch(175, 100)]);
            frames.step();
            expect(requests).toHaveLength(1);
            expect(requests[0].zoomPercent).toBe(50);
            paginator.setAttribute("view-scale", "2");
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            dispatchTouch(doc.body, "touchend", [], []);

            // If the clamp is applied at the current scale before a later
            // scale change, no focal pan is carried into that later change.
            paginator.setAttribute("view-scale", "1");
            frames.clear();
            requests.length = 0;
            dispatchTouch(doc.body, "touchstart", [touch(100, 100), touch(200, 100)]);
            dispatchTouch(doc.body, "touchmove", [touch(125, 100), touch(175, 100)]);
            frames.step();
            expect(requests).toHaveLength(1);
            paginator.setAttribute("view-scale", "1");
            paginator.setAttribute("view-scale", "2");
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("suppresses a second stage-transform-start for a notified gesture whose scale was clamped", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();
            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => starts.push(e));

            // The outer pinch already emitted its signal. It requested 200%
            // but the app clamped the actual scale to 100%; no second signal.
            paginator.setZoomFocalPoint(150, 100, 2, true);
            paginator.setAttribute("view-scale", "1");
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(starts).toHaveLength(0);

            // Once the pending focal is cleared, a later settings zoom is a
            // fresh non-gesture transform and announces itself once.
            paginator.clearZoomFocalPoint();
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.getStagePan()).toEqual({ x: 100, y: 150 });
            expect(starts).toHaveLength(1);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("clears stale clamped focal on the next non-gesture settings scale and centers instead", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.resetStagePan();
            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => starts.push(e));

            // A target-aware focal applies when the requested scale arrives; a
            // later engine forward without a target keeps the armed target.
            paginator.setZoomFocalPoint(150, 100, 1.5);
            paginator.setZoomFocalPoint(120, 80);
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.getStagePan()).toEqual({ x: 60, y: 40 });
            expect(starts).toHaveLength(0);

            paginator.setAttribute("view-scale", "1");
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            starts.length = 0;

            // Outer pinch clamped to the current 100% target leaves a stale
            // focal; the next settings zoom must discard it, center-anchor and
            // announce its own transform start.
            paginator.setZoomFocalPoint(150, 100, 1);
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.getStagePan()).toEqual({ x: 100, y: 150 });
            expect(starts).toHaveLength(1);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("cleans up observer, scroll/load listeners, and pan scrollbar drag handlers on destroy", async () => {
        const originalResizeObserver = globalThis.ResizeObserver;
        const instances: Array<{ observed: Element[]; disconnected: boolean }> = [];
        class RecordingResizeObserver {
            observed: Element[] = [];
            disconnected = false;
            constructor() { instances.push(this); }
            observe(element: Element) { this.observed.push(element); }
            unobserve() {}
            disconnect() { this.disconnected = true; }
        }
        vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            const barX = container.querySelector("#pan-scrollbar-x") as HTMLElement;
            const barY = container.querySelector("#pan-scrollbar-y") as HTMLElement;
            Object.defineProperty(barX, "clientWidth", { configurable: true, value: 400 });
            Object.defineProperty(barY, "clientHeight", { configurable: true, value: 600 });
            const setCapture = vi.fn();
            const releaseCapture = vi.fn();
            (barX as any).setPointerCapture = setCapture;
            (barX as any).releasePointerCapture = releaseCapture;
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();
            const paginatorObserver = instances.find((instance) => instance.observed.includes(container));
            expect(paginatorObserver).toBeDefined();
            expect(paginatorObserver?.disconnected).toBe(false);

            const scrollEvents = vi.fn();
            paginator.addEventListener("scroll", scrollEvents);
            container.dispatchEvent(new Event("scroll"));
            expect(scrollEvents).toHaveBeenCalledTimes(1);

            dispatchPointer(barX, "pointerdown", { pointerId: 7, clientX: 100, clientY: 10 });
            expect(setCapture).toHaveBeenCalledWith(7);

            const freshDoc = document.implementation.createHTMLDocument("fresh");
            const freshAdd = vi.fn();
            freshDoc.addEventListener = freshAdd as unknown as Document["addEventListener"];

            paginator.destroy();
            expect(paginatorObserver?.disconnected).toBe(true);
            expect(releaseCapture).toHaveBeenCalledWith(7);

            container.dispatchEvent(new Event("scroll"));
            expect(scrollEvents).toHaveBeenCalledTimes(1);

            paginator.dispatchEvent(new CustomEvent("load", { detail: { doc: freshDoc } }));
            expect(freshAdd).not.toHaveBeenCalled();
            expect(() => paginator.dispatchEvent(new CustomEvent("relocate", {
                detail: { reason: "selection", range: null },
            }))).not.toThrow();

            const afterDestroyDown = dispatchPointer(barX, "pointerdown", {
                pointerId: 8,
                clientX: 100,
                clientY: 10,
            });
            expect(afterDestroyDown.defaultPrevented).toBe(false);
            expect(setCapture).toHaveBeenCalledTimes(1);
            paginator.setStagePan(0, 0);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
        } finally {
            destroyPaginator(paginator);
            vi.stubGlobal("ResizeObserver", originalResizeObserver);
        }
    });

    it("cancels a pending debounced scrolled relocation on destroy", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 400, 2400);
            paginator.setAttribute("flow", "scrolled");
            const relocates = vi.fn();
            paginator.addEventListener("relocate", relocates);
            vi.useFakeTimers();
            try {
                container.scrollTop = 300;
                container.dispatchEvent(new Event("scroll"));
                paginator.destroy();
                vi.advanceTimersByTime(300);
            } finally {
                vi.useRealTimers();
            }
            expect(relocates).not.toHaveBeenCalled();
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("stops selection edge auto-pan on missed release, blur, destroy, and section detach", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0, {
                beforeLoad: (d) => {
                    d.body.innerHTML = "<p>Select me please</p>";
                },
            });
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.setStagePan(100, 100);
            selectParagraph(doc);
            frames.clear();

            const startEdgePan = () => {
                dispatchPointer(doc.body, "pointerdown", {
                    clientX: 200,
                    clientY: 200,
                    pointerId: 21,
                });
                dispatchPointer(doc.body, "pointermove", {
                    clientX: 350,
                    clientY: 500,
                    pointerId: 21,
                });
                doc.dispatchEvent(new Event("selectionchange"));
                expect(frames.pending()).toBe(1);
            };

            // Released outside the iframe on the owner document.
            startEdgePan();
            frames.step();
            expect(paginator.getStagePan()).toEqual({ x: 124, y: 124 });
            document.dispatchEvent(new Event("pointerup"));
            expect(frames.pending()).toBe(0);
            const afterMissedRelease = paginator.getStagePan();
            frames.step();
            expect(paginator.getStagePan()).toEqual(afterMissedRelease);

            // Lost window focus stops the continuous loop as well.
            startEdgePan();
            window.dispatchEvent(new Event("blur"));
            expect(frames.pending()).toBe(0);

            // Destroy cancels a pending auto-pan frame.
            startEdgePan();
            paginator.destroy();
            expect(frames.pending()).toBe(0);
            const afterDestroy = paginator.getStagePan();
            frames.step();
            expect(paginator.getStagePan()).toEqual(afterDestroy);
        } finally {
            destroyPaginator(paginator);
        }

        // Replacing the section detaches the old selection listeners/frame.
        const detaching = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const first = await loadSection(detaching, 0, {
                beforeLoad: (d) => {
                    d.body.innerHTML = "<p>Select me please</p>";
                },
            });
            const refs = stageElements(first.frame);
            mockContainerGeometry(refs.container, 400, 600);
            mockViewGeometry(refs.viewElement, 3000, 900);
            detaching.setAttribute("view-scale", "1.5");
            detaching.setStagePan(100, 100);
            selectParagraph(first.doc);
            frames.clear();
            dispatchPointer(first.doc.body, "pointerdown", {
                clientX: 200,
                clientY: 200,
                pointerId: 22,
            });
            dispatchPointer(first.doc.body, "pointermove", {
                clientX: 350,
                clientY: 500,
                pointerId: 22,
            });
            first.doc.dispatchEvent(new Event("selectionchange"));
            expect(frames.pending()).toBe(1);
            const cancelCount = frames.caf.mock.calls.length;
            const second = await loadSection(detaching, 1, { previousFrame: first.frame });
            expect(frames.caf.mock.calls.length).toBeGreaterThan(cancelCount);
            // Ignore any frame scheduled by the new section's own load/scroll.
            frames.clear();
            const panAtDetach = detaching.getStagePan();
            frames.step();
            expect(detaching.getStagePan()).toEqual(panAtDetach);
            first.doc.dispatchEvent(new Event("selectionchange"));
            expect(frames.pending()).toBe(0);
            expect(second.frame).toBeTruthy();
        } finally {
            destroyPaginator(detaching);
        }
    });

    it("keeps an engine external selection live across a real paginator page turn and commits once", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        const engineContainer = document.createElement("div");
        document.body.appendChild(engineContainer);
        const onTextSelected = vi.fn();
        let engine: FoliateEngine | null = null;
        let forwardRelocate: ((event: Event) => void) | null = null;
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            Object.defineProperties(frame, {
                getBoundingClientRect: {
                    configurable: true,
                    value: () => new DOMRect(0, 0, 400, 600),
                },
                clientWidth: { configurable: true, get: () => 400 },
                clientHeight: { configurable: true, get: () => 600 },
            });
            await paginator.scrollToAnchor(0);
            doc.body.innerHTML = "<p>Drag boundary selection</p>";
            const paragraph = doc.querySelector("p")!;
            const textNode = paragraph.firstChild as Text;
            Object.defineProperty(paragraph, "getBoundingClientRect", {
                configurable: true,
                value: () => new DOMRect(0, 0, 400, 100),
            });
            (doc as any).elementFromPoint = vi.fn(() => paragraph);
            (doc as any).caretRangeFromPoint = vi.fn((x: number) => {
                const range = doc.createRange();
                range.setStart(textNode, x < 100 ? 0 : Math.min(4, textNode.data.length));
                range.collapse(true);
                return range;
            });

            const view = Object.assign(new EventTarget(), {
                renderer: paginator,
                next: vi.fn((...args: any[]) => paginator.next(...args)),
                prev: vi.fn((...args: any[]) => paginator.prev(...args)),
                goTo: vi.fn((...args: any[]) => paginator.goTo(...args)),
                resolveNavigation: vi.fn(),
                getCFI: vi.fn(() => "cfi-0"),
            });
            forwardRelocate = (event: Event) => {
                view.dispatchEvent(new CustomEvent("relocate", {
                    detail: (event as CustomEvent).detail,
                }));
            };
            paginator.addEventListener("relocate", forwardRelocate);
            engine = new FoliateEngine({ onTextSelected });
            Object.assign(engine as any, {
                view,
                book: { sections: [{ size: 0 }, { size: 0 }] },
                flow: "paged",
                layout: "single",
                container: engineContainer,
                isFixedLayoutFormat: false,
                format: "epub",
            });
            (engine as any).setupEventListeners();
            engine.syncReflowInputSurface();

            const surface = viewElement.querySelector<HTMLElement>("[data-modu-reflow-input-surface]")
                ?? document.querySelector<HTMLElement>("[data-modu-reflow-input-surface]");
            expect(surface).not.toBeNull();
            const startPage = paginator.page;
            const endPointerSpy = vi.spyOn(paginator, "endExternalSelectionPointer");
            vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
            dispatchPointer(surface!, "pointerdown", {
                pointerType: "mouse",
                pointerId: 1,
                clientX: 30,
                clientY: 30,
            });
            dispatchPointer(surface!, "pointermove", {
                pointerType: "mouse",
                pointerId: 1,
                clientX: 390,
                clientY: 590,
            });
            endPointerSpy.mockClear();
            vi.advanceTimersByTime(650);
            expect(paginator.page).toBeGreaterThan(startPage);
            expect(endPointerSpy).not.toHaveBeenCalled();
            expect((engine as any).reflowSelectionPointer).not.toBeNull();
            expect(doc.getSelection()?.isCollapsed).toBe(false);

            dispatchPointer(surface!, "pointerup", {
                pointerType: "mouse",
                pointerId: 1,
                clientX: 390,
                clientY: 590,
            });
            expect(endPointerSpy).toHaveBeenCalled();
            expect((engine as any).reflowSelectionPointer).toBeNull();
            vi.advanceTimersByTime(650);
            expect(onTextSelected).toHaveBeenCalledTimes(1);
            expect(onTextSelected.mock.calls[0]![0]).toMatchObject({ text: "Drag" });
        } finally {
            vi.useRealTimers();
            if (forwardRelocate) paginator.removeEventListener("relocate", forwardRelocate);
            engine?.destroy();
            engineContainer.remove();
            destroyPaginator(paginator);
        }
    });

    it("uses existing page-turn behavior for mouse/pen selection drags stopped at the pan boundary", async () => {
        for (const pointerType of ["mouse", "pen"] as const) {
            const frames = installFrameQueue();
            const paginator = createOpenPaginator([
                { load: async () => "about:blank" },
                { load: async () => "about:blank" },
            ]);
            try {
                const { frame, doc } = await loadSection(paginator, 0);
                const { container, viewElement } = stageElements(frame);
                mockContainerGeometry(container, 400, 600);
                mockViewGeometry(viewElement, 3000, 900);
                await paginator.scrollToAnchor(0);
                doc.body.innerHTML = "<p>Boundary selection</p>";
                paginator.setAttribute("view-scale", "1.5");
                paginator.setStagePan(200, 300);
                selectParagraph(doc);
                frames.clear();
                const nextSpy = vi.spyOn(paginator, "next").mockResolvedValue(undefined);
                const prevSpy = vi.spyOn(paginator, "prev").mockResolvedValue(undefined);
                vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
                try {
                    const pointerId = pointerType === "mouse" ? 11 : 12;
                    dispatchPointer(doc.body, "pointerdown", {
                        clientX: 300,
                        clientY: 400,
                        pointerId,
                        pointerType,
                    });
                    dispatchPointer(doc.body, "pointermove", {
                        clientX: 500,
                        clientY: 700,
                        pointerId,
                        pointerType,
                    });
                    doc.dispatchEvent(new Event("selectionchange"));
                    expect(frames.pending()).toBeGreaterThan(0);
                    frames.step();
                    dispatchPointer(doc.body, "pointerup", { pointerId, pointerType });
                    vi.advanceTimersByTime(650);
                    expect(nextSpy.mock.calls.length + prevSpy.mock.calls.length).toBeGreaterThan(0);
                } finally {
                    vi.useRealTimers();
                }
            } finally {
                destroyPaginator(paginator);
            }
        }
    });

    it("turns pages at pan boundaries for RTL horizontal and vertical writing", async () => {
        const rtl = createOpenPaginator([{ load: async () => "about:blank" }]);
        const vertical = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const rtlLoaded = await loadSection(rtl, 0, {
                beforeLoad: (d) => { d.body.dir = "rtl"; },
            });
            const rtlRefs = stageElements(rtlLoaded.frame);
            mockContainerGeometry(rtlRefs.container, 400, 600);
            mockViewGeometry(rtlRefs.viewElement, 3000, 900);
            rtl.setAttribute("view-scale", "1.5");
            await rtl.scrollToAnchor(0);
            rtl.resetStagePan();
            const rtlStartPage = rtl.page;
            dispatchTouch(rtl, "touchstart", [touch(100, 100)], undefined, 0);
            for (const x of [150, 200, 250]) {
                dispatchTouch(rtl, "touchmove", [touch(x, 100)], undefined, 100);
            }
            dispatchTouch(rtl, "touchend", [], [touch(250, 100)], 100);
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(rtl.page).toBeGreaterThan(rtlStartPage);

            const verticalLoaded = await loadSection(vertical, 0, {
                beforeLoad: (d) => { d.body.style.writingMode = "vertical-rl"; },
            });
            const verticalRefs = stageElements(verticalLoaded.frame);
            mockContainerGeometry(verticalRefs.container, 400, 600);
            mockViewGeometry(verticalRefs.viewElement, 1200, 4500);
            vertical.setAttribute("view-scale", "1.5");
            await vertical.scrollToAnchor(0);
            vertical.resetStagePan();
            vertical.setStagePan(0, 300);
            const verticalStartPage = vertical.page;
            dispatchTouch(vertical, "touchstart", [touch(200, 400)], undefined, 0);
            for (const y of [340, 280, 190]) {
                dispatchTouch(vertical, "touchmove", [touch(200, y)], undefined, 100);
            }
            dispatchTouch(vertical, "touchend", [], [touch(200, 190)], 100);
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(vertical.page).toBeGreaterThan(verticalStartPage);
        } finally {
            destroyPaginator(rtl);
            destroyPaginator(vertical);
        }
    });

    it("keeps keyboard Shift selection working after touch and pointer selection", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            await paginator.scrollToAnchor(0);
            doc.body.innerHTML = "<p>Keyboard selection</p>";
            selectParagraph(doc);
            const relocates: any[] = [];
            paginator.addEventListener("relocate", (event: CustomEvent) => relocates.push(event.detail));

            // Complete touch and mouse pointer selections first; their pointer
            // state must reset so the keyboard Shift branch runs afterwards.
            dispatchPointer(doc.body, "pointerdown", {
                clientX: 10,
                clientY: 10,
                pointerId: 3,
                pointerType: "touch",
            });
            doc.dispatchEvent(new Event("selectionchange"));
            dispatchPointer(doc.body, "pointerup", { pointerId: 3, pointerType: "touch" });
            dispatchPointer(doc.body, "pointerdown", {
                clientX: 200,
                clientY: 200,
                pointerId: 4,
                pointerType: "mouse",
            });
            doc.dispatchEvent(new Event("selectionchange"));
            dispatchPointer(doc.body, "pointerup", { pointerId: 4, pointerType: "mouse" });
            relocates.length = 0;

            doc.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }));
            doc.dispatchEvent(new Event("selectionchange"));
            expect(relocates.length).toBeGreaterThan(0);
            expect(relocates.at(-1)?.reason).toBe("anchor");
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("recenters focus and selection targets instead of preserving stale paged pan", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0, {
                beforeLoad: (sectionDoc) => {
                    sectionDoc.body.innerHTML = "<p><span id='target'>target text</span></p>";
                },
            });
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            await paginator.scrollToAnchor(0);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            const target = doc.getElementById("target") as HTMLElement;
            Object.defineProperty(target, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(700, 500, 20, 20)],
            });

            // Focusin scrolls the focused element into view with target-centered pan.
            const frames = installFrameQueue();
            target.dispatchEvent(new Event("focusin", { bubbles: true }));
            expect(frames.pending()).toBeGreaterThan(0);
            frames.step();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(paginator.page).toBe(2);
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });

            // Selection/TTS anchor scrolling recenters the target too.
            paginator.setStagePan(0, 0);
            const range = doc.createRange();
            range.selectNodeContents(target);
            Object.defineProperty(range, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(1000, 300, 20, 20)],
            });
            await paginator.scrollToAnchor(range, true);
            expect(paginator.page).toBe(3);
            expect(paginator.getStagePan()).toEqual({ x: 100, y: 150 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("gates paginator listeners with external-reflow-input and restores them when removed", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(paginator, 0, {
                beforeLoad: (d) => {
                    d.body.innerHTML = "<p>External gating selection</p>";
                },
            });
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();

            dispatchTouch(doc.body, "touchstart", [touch(200, 100)]);
            const normalMove = dispatchTouch(doc.body, "touchmove", [touch(160, 100)]);
            expect(normalMove.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 60, y: 0 });
            dispatchTouch(doc.body, "touchend", [], [touch(160, 100)]);
            paginator.resetStagePan();

            const wheel = new WheelEvent("wheel", {
                bubbles: true,
                cancelable: true,
                deltaY: 20,
            });
            doc.body.dispatchEvent(wheel);
            expect(wheel.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 20 });
            paginator.resetStagePan();

            const removeSpy = vi.spyOn(paginator, "removeEventListener");
            const addSpy = vi.spyOn(paginator, "addEventListener");
            paginator.setAttribute("external-reflow-input", "");
            expect(removeSpy.mock.calls.some(([type]) => type === "touchstart")).toBe(true);

            const externalMove = dispatchTouch(doc.body, "touchmove", [touch(120, 100)]);
            expect(externalMove.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            const externalWheel = new WheelEvent("wheel", {
                bubbles: true,
                cancelable: true,
                deltaY: 20,
            });
            doc.body.dispatchEvent(externalWheel);
            expect(externalWheel.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            selectParagraph(doc);
            frames.clear();
            dispatchPointer(doc.body, "pointerdown", { clientX: 200, clientY: 200, pointerId: 7 });
            doc.dispatchEvent(new Event("selectionchange"));
            dispatchPointer(doc.body, "pointermove", { clientX: 390, clientY: 590, pointerId: 7 });
            expect(frames.pending()).toBe(0);
            dispatchPointer(doc.body, "pointerup", { pointerId: 7 });

            addSpy.mockClear();
            paginator.removeAttribute("external-reflow-input");
            expect(addSpy.mock.calls.some(([type]) => type === "touchstart")).toBe(true);
            doc.getSelection()?.removeAllRanges();
            paginator.resetStagePan();
            dispatchTouch(doc.body, "touchstart", [touch(200, 100)]);
            const restoredMove = dispatchTouch(doc.body, "touchmove", [touch(160, 100)]);
            expect(restoredMove.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 60, y: 0 });
            dispatchTouch(doc.body, "touchend", [], [touch(160, 100)]);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("honors the iframe DOM attribute fallback and pre-load external flag", async () => {
        const pre = createOpenPaginator([{ load: async () => "about:blank" }]);
        pre.setAttribute("external-reflow-input", "");
        try {
            const { frame, doc } = await loadSection(pre, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            pre.setAttribute("view-scale", "1.5");
            pre.resetStagePan();
            dispatchTouch(doc.body, "touchstart", [touch(200, 100)]);
            const move = dispatchTouch(doc.body, "touchmove", [touch(160, 100)]);
            expect(move.defaultPrevented).toBe(false);
            expect(pre.getStagePan()).toEqual({ x: 0, y: 0 });
        } finally {
            destroyPaginator(pre);
        }

        const attr = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame, doc } = await loadSection(attr, 0, {
                beforeLoad: (d) => {
                    d.documentElement.setAttribute("data-modu-reflow-external-input", "true");
                },
            });
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            attr.setAttribute("view-scale", "1.5");
            attr.resetStagePan();
            dispatchTouch(doc.body, "touchstart", [touch(200, 100)]);
            const move = dispatchTouch(doc.body, "touchmove", [touch(160, 100)]);
            expect(move.defaultPrevented).toBe(false);
            expect(attr.getStagePan()).toEqual({ x: 0, y: 0 });

            doc.documentElement.removeAttribute("data-modu-reflow-external-input");
            attr.setAttribute("external-reflow-input", "");
            attr.removeAttribute("external-reflow-input");
            dispatchTouch(doc.body, "touchstart", [touch(200, 100)]);
            const restored = dispatchTouch(doc.body, "touchmove", [touch(160, 100)]);
            expect(restored.defaultPrevented).toBe(true);
            expect(attr.getStagePan()).toEqual({ x: 60, y: 0 });
            dispatchTouch(doc.body, "touchend", [], [touch(160, 100)]);
        } finally {
            destroyPaginator(attr);
        }
    });

    it("auto-pans external selection pointers and turns pages only for mouse and pen", async () => {
        const frames = installFrameQueue();
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            await paginator.scrollToAnchor(0);
            doc.body.innerHTML = "<p>External boundary selection</p>";
            paginator.setAttribute("view-scale", "1.5");
            paginator.setStagePan(100, 100);
            selectParagraph(doc);
            frames.clear();

            expect(paginator.updateExternalSelectionPointer(Number.NaN, 10, "touch")).toBe(false);
            expect(paginator.updateExternalSelectionPointer(200, 200, "touch")).toBe(true);
            expect(frames.pending()).toBe(0);

            paginator.updateExternalSelectionPointer(390, 590, "touch");
            expect(frames.pending()).toBe(1);
            frames.step();
            expect(paginator.getStagePan()).toEqual({ x: 124, y: 124 });
            expect(frames.pending()).toBe(1);

            paginator.updateExternalSelectionPointer(200, 200, "touch");
            expect(frames.pending()).toBe(0);
            const stopped = paginator.getStagePan();
            frames.step();
            expect(paginator.getStagePan()).toEqual(stopped);

            paginator.setStagePan(200, 300);
            const nextSpy = vi.spyOn(paginator, "next").mockResolvedValue(undefined);
            const prevSpy = vi.spyOn(paginator, "prev").mockResolvedValue(undefined);
            vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
            try {
                paginator.updateExternalSelectionPointer(390, 590, "touch");
                expect(frames.pending()).toBe(1);
                frames.step();
                vi.advanceTimersByTime(650);
                expect(nextSpy).not.toHaveBeenCalled();
                expect(prevSpy).not.toHaveBeenCalled();

                for (const pointerType of ["mouse", "pen"] as const) {
                    nextSpy.mockClear();
                    prevSpy.mockClear();
                    paginator.updateExternalSelectionPointer(390, 590, pointerType);
                    expect(frames.pending()).toBe(1);
                    frames.step();
                    vi.advanceTimersByTime(650);
                    expect(nextSpy.mock.calls.length + prevSpy.mock.calls.length).toBeGreaterThan(0);
                }

                paginator.updateExternalSelectionPointer(390, 590, "pen");
                expect(frames.pending()).toBeGreaterThan(0);
                paginator.endExternalSelectionPointer();
                expect(frames.pending()).toBe(0);
                const afterEnd = paginator.getStagePan();
                frames.step();
                expect(paginator.getStagePan()).toEqual(afterEnd);
            } finally {
                vi.useRealTimers();
            }
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("applies external scroll progress once per reading offset change", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        const paged = createOpenPaginator([]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 400, 1200);
            expect(paged.applyExternalScrollProgress({ top: 10, left: 0, deltaY: 10 })).toBe(false);
            paginator.setAttribute("flow", "scrolled");
            paginator.render?.();
            const relocates: any[] = [];
            paginator.addEventListener("relocate", (event: Event) => {
                relocates.push((event as CustomEvent).detail);
            });
            relocates.length = 0;

            container.scrollTop = 120;
            expect(paginator.applyExternalScrollProgress({
                top: 120,
                left: 0,
                deltaY: 120,
            })).toBe(true);
            expect(relocates).toHaveLength(1);
            expect(paginator.applyExternalScrollProgress({
                top: 120.2,
                left: 0,
                deltaY: 0,
            })).toBe(false);
            expect(relocates).toHaveLength(1);

            container.scrollTop = 200;
            paginator.dispatchEvent(new CustomEvent("reflow-scroll-progress", {
                detail: { top: 200, left: 0, deltaY: 80 },
            }));
            expect(relocates).toHaveLength(2);
            expect(paginator.applyExternalScrollProgress({
                top: 200,
                left: 0,
                deltaY: 0,
            })).toBe(false);
        } finally {
            destroyPaginator(paginator);
            destroyPaginator(paged);
        }
    });

    it("applies the runtime external swipe policy for LTR, RTL, vertical, flick and threshold cases", async () => {
        const ltr = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(ltr, 0);
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            await ltr.scrollToAnchor(0);
            ltr.resetStagePan();
            const startPage = ltr.page;
            expect(ltr.handleExternalSwipe({ dx: -40, dy: 0, elapsed: 1000, width: 400 })).toBe(false);
            await Promise.resolve();
            expect(ltr.page).toBe(startPage);

            expect(ltr.handleExternalSwipe({ dx: -100, dy: 0, elapsed: 4000, width: 400 })).toBe(true);
            await Promise.resolve();
            expect(ltr.page).toBe(startPage + 1);

            expect(ltr.handleExternalSwipe({ dx: -30, dy: 0, elapsed: 50, width: 400 })).toBe(true);
            await Promise.resolve();
            expect(ltr.page).toBe(startPage + 2);

            // A slow hold followed by a quick flick uses the recent velocity
            // rather than the slow average displacement velocity.
            const beforeSlowHoldFlick = ltr.page;
            expect(ltr.handleExternalSwipe({
                dx: -30,
                dy: 0,
                elapsed: 1000,
                width: 400,
                velocityX: 1.2,
            })).toBe(true);
            await Promise.resolve();
            expect(ltr.page).toBe(beforeSlowHoldFlick + 1);

            // A fast reversal turns back in the recent move direction even when
            // the total displacement points the opposite way.
            const beforeReverse = ltr.page;
            expect(ltr.handleExternalSwipe({
                dx: -50,
                dy: 0,
                elapsed: 30,
                width: 400,
                velocityX: -2,
            })).toBe(true);
            await Promise.resolve();
            expect(ltr.page).toBe(beforeReverse - 1);

            ltr.setAttribute("view-scale", "1.5");
            expect(ltr.handleExternalSwipe({ dx: -100, dy: 0, elapsed: 100, width: 400 })).toBe(false);
        } finally {
            destroyPaginator(ltr);
        }

        const rtl = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(rtl, 0, {
                beforeLoad: (d) => { d.body.dir = "rtl"; },
            });
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 3000, 900);
            await rtl.scrollToAnchor(0);
            rtl.resetStagePan();
            const startPage = rtl.page;
            expect(rtl.handleExternalSwipe({ dx: -100, dy: 0, elapsed: 4000, width: 400 })).toBe(true);
            await Promise.resolve();
            expect(rtl.page).toBeGreaterThan(startPage);
        } finally {
            destroyPaginator(rtl);
        }

        const vertical = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(vertical, 0, {
                beforeLoad: (d) => { d.body.style.writingMode = "vertical-rl"; },
            });
            const { container, viewElement } = stageElements(frame);
            mockContainerGeometry(container, 400, 600);
            mockViewGeometry(viewElement, 1200, 4500);
            await vertical.scrollToAnchor(0);
            vertical.resetStagePan();
            const startPage = vertical.page;
            expect(vertical.handleExternalSwipe({ dx: 0, dy: -200, elapsed: 4000, width: 400 })).toBe(true);
            await Promise.resolve();
            expect(vertical.page).toBeGreaterThan(startPage);
        } finally {
            destroyPaginator(vertical);
        }
    });
});

describe("reflow view external input gating", () => {
    it("suppresses overlay highlight tap activation while external reflow input is active", async () => {
        const view = document.createElement("foliate-view") as any;
        document.body.append(view);
        try {
            await view.open({
                dir: "ltr",
                metadata: { title: "External view", language: "en" },
                rendition: {},
                sections: [{ id: "s0", load: async () => "about:blank" }],
                toc: [],
                pageList: [],
                splitTOCHref: (href: string) => [href, null],
                getTOCFragment: (doc: Document) => doc.documentElement,
                resolveHref: () => ({ index: 0 }),
            });
            const go = view.goTo(0);
            let frame: HTMLIFrameElement | undefined;
            let doc: Document | undefined;
            for (let attempt = 0; attempt < 20; attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 0));
                const contents = view.renderer?.getContents?.() ?? [];
                const candidate = contents[0]?.doc as Document | undefined;
                const candidateFrame = candidate?.defaultView?.frameElement as HTMLIFrameElement | null;
                if (candidate && candidateFrame && candidateFrame.tagName === "IFRAME") {
                    doc = candidate;
                    frame = candidateFrame;
                    break;
                }
            }
            if (!frame || !doc) throw new Error("view section frame was not created");
            doc.body.innerHTML = "<p>Tap this highlight</p>";
            frame.dispatchEvent(new Event("load"));
            await go;

            const shows: any[] = [];
            view.addEventListener("show-annotation", (event: Event) => {
                shows.push((event as CustomEvent).detail);
            });
            view.addEventListener("draw-annotation", (event: Event) => {
                const detail = (event as CustomEvent).detail;
                Object.defineProperty(detail.range, "getClientRects", {
                    configurable: true,
                    value: () => [new DOMRect(10, 10, 40, 20)],
                });
                detail.draw(
                    () => document.createElementNS("http://www.w3.org/2000/svg", "rect"),
                    {},
                );
            });
            await view.addAnnotation({
                value: "annotation-external-1",
                selectedText: "Tap this highlight",
                color: "yellow",
            });
            const clickHighlight = () => {
                doc!.querySelector("p")!.dispatchEvent(new MouseEvent("click", {
                    bubbles: true,
                    clientX: 20,
                    clientY: 15,
                }));
            };
            clickHighlight();
            expect(shows).toHaveLength(1);

            view.renderer.setAttribute("external-reflow-input", "");
            clickHighlight();
            expect(shows).toHaveLength(1);

            view.renderer.removeAttribute("external-reflow-input");
            doc.documentElement.setAttribute("data-modu-reflow-external-input", "true");
            clickHighlight();
            expect(shows).toHaveLength(1);

            doc.documentElement.removeAttribute("data-modu-reflow-external-input");
            clickHighlight();
            expect(shows).toHaveLength(2);
        } finally {
            view.close?.();
            view.remove();
        }
    });

    it("restores overlay tap activation when external reflow input is disabled after a pre-load start", async () => {
        const view = document.createElement("foliate-view") as any;
        document.body.append(view);
        try {
            await view.open({
                dir: "ltr",
                metadata: { title: "External view pre-load", language: "en" },
                rendition: {},
                sections: [{ id: "s0", load: async () => "about:blank" }],
                toc: [],
                pageList: [],
                splitTOCHref: (href: string) => [href, null],
                getTOCFragment: (doc: Document) => doc.documentElement,
                resolveHref: () => ({ index: 0 }),
            });
            view.renderer.setAttribute("external-reflow-input", "");
            const go = view.goTo(0);
            let frame: HTMLIFrameElement | undefined;
            let doc: Document | undefined;
            for (let attempt = 0; attempt < 20; attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 0));
                const contents = view.renderer?.getContents?.() ?? [];
                const candidate = contents[0]?.doc as Document | undefined;
                const candidateFrame = candidate?.defaultView?.frameElement as HTMLIFrameElement | null;
                if (candidate && candidateFrame && candidateFrame.tagName === "IFRAME") {
                    doc = candidate;
                    frame = candidateFrame;
                    break;
                }
            }
            if (!frame || !doc) throw new Error("view section frame was not created");
            doc.body.innerHTML = "<p>Tap this highlight</p>";
            frame.dispatchEvent(new Event("load"));
            await go;

            const shows: any[] = [];
            view.addEventListener("show-annotation", (event: Event) => {
                shows.push((event as CustomEvent).detail);
            });
            view.addEventListener("draw-annotation", (event: Event) => {
                const detail = (event as CustomEvent).detail;
                Object.defineProperty(detail.range, "getClientRects", {
                    configurable: true,
                    value: () => [new DOMRect(10, 10, 40, 20)],
                });
                detail.draw(
                    () => document.createElementNS("http://www.w3.org/2000/svg", "rect"),
                    {},
                );
            });
            await view.addAnnotation({
                value: "annotation-external-2",
                selectedText: "Tap this highlight",
                color: "yellow",
            });
            const clickHighlight = () => {
                doc!.querySelector("p")!.dispatchEvent(new MouseEvent("click", {
                    bubbles: true,
                    clientX: 20,
                    clientY: 15,
                }));
            };
            clickHighlight();
            expect(shows).toHaveLength(0);
            view.renderer.removeAttribute("external-reflow-input");
            clickHighlight();
            expect(shows).toHaveLength(1);
        } finally {
            view.close?.();
            view.remove();
        }
    });
});

describe("foliate engine and viewport gesture integration", () => {
    function createEngineHarness(selectionState: { rangeCount: number; isCollapsed: boolean } = {
        rangeCount: 0,
        isCollapsed: true,
    }) {
        const engine = new FoliateEngine({});
        const keydownHandlers: Array<(event: any) => void> = [];
        const selection = {
            get rangeCount() { return selectionState.rangeCount; },
            get isCollapsed() { return selectionState.isCollapsed; },
        };
        const doc = document.implementation.createHTMLDocument("section");
        doc.body.innerHTML = "<p>Hello</p>";
        const win: any = {
            innerWidth: 800,
            getSelection: () => selection,
            addEventListener: (type: string, handler: (event: any) => void) => {
                if (type === "keydown") keydownHandlers.push(handler);
            },
        };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        Object.defineProperty(doc, "getSelection", { configurable: true, value: () => selection });
        const scrollStageBy = vi.fn();
        const renderer = {
            getContents: () => [],
            scrollStageBy,
            setAttribute: vi.fn(),
            setZoomFocalPoint: vi.fn(),
        };
        const view = Object.assign(new EventTarget(), {
            renderer,
            next: vi.fn(async () => undefined),
            prev: vi.fn(async () => undefined),
            goTo: vi.fn(async () => undefined),
            resolveNavigation: vi.fn(),
            getCFI: vi.fn(),
        });
        Object.assign(engine as any, {
            view,
            book: {},
            flow: "paged",
            container: { scrollBy: vi.fn() },
            isFixedLayoutFormat: false,
        });
        (engine as any).setupEventListeners();
        view.dispatchEvent(new CustomEvent("load", { detail: { doc } }));
        const pressShiftArrow = (key: string, target: EventTarget | null) => {
            const preventDefault = vi.fn();
            const event: any = {
                key,
                shiftKey: true,
                ctrlKey: false,
                metaKey: false,
                altKey: false,
                target: target ?? doc.body,
                preventDefault,
            };
            for (const handler of keydownHandlers) handler(event);
            return { event, preventDefault };
        };
        return {
            engine,
            view,
            renderer,
            scrollStageBy,
            pressShiftArrow,
            selectionState,
            doc,
        };
    }

    it("lets native iframe Shift+Arrow selection win without preventDefault or page movement", () => {
        const context = createEngineHarness({ rangeCount: 1, isCollapsed: false });
        const { preventDefault } = context.pressShiftArrow("ArrowRight", context.doc.body);
        expect(preventDefault).not.toHaveBeenCalled();
        expect(context.scrollStageBy).not.toHaveBeenCalled();
        expect(context.view.next).not.toHaveBeenCalled();
        expect(context.view.prev).not.toHaveBeenCalled();
        context.engine.destroy();
    });

    it("ignores editable Shift+Arrow and pans normal reader focus and fixed layout consistently", () => {
        const context = createEngineHarness({ rangeCount: 0, isCollapsed: true });
        const input = context.doc.createElement("input");
        context.doc.body.appendChild(input);
        const editable = context.pressShiftArrow("ArrowRight", input);
        expect(editable.preventDefault).not.toHaveBeenCalled();
        expect(context.scrollStageBy).not.toHaveBeenCalled();

        const panRight = context.pressShiftArrow("ArrowRight", context.doc.body);
        expect(panRight.preventDefault).toHaveBeenCalled();
        expect(context.scrollStageBy).toHaveBeenCalledWith(80, 0);

        const panDown = context.pressShiftArrow("ArrowDown", context.doc.body);
        expect(panDown.preventDefault).toHaveBeenCalled();
        expect(context.scrollStageBy).toHaveBeenLastCalledWith(0, 80);

        context.renderer.setZoomFocalPoint.mockClear();
        context.engine.setZoomFocalPoint(120, 80);
        expect(context.renderer.setZoomFocalPoint).toHaveBeenCalledWith(120, 80);

        Object.assign(context.engine as any, { isFixedLayoutFormat: true });
        context.scrollStageBy.mockClear();
        context.view.next.mockClear();
        const fixed = context.pressShiftArrow("ArrowRight", context.doc.body);
        expect(fixed.preventDefault).toHaveBeenCalled();
        expect(context.scrollStageBy).not.toHaveBeenCalled();
        expect(context.view.next).toHaveBeenCalled();
        context.engine.destroy();
    });

    it("forwards zoom focal points and stage transform events from ReaderViewport and honors keyboard precedence", () => {
        let root: Root | null = null;
        let host: HTMLDivElement | null = null;
        try {
            (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
            host = document.createElement("div");
            document.body.append(host);
            root = createRoot(host);
            const engine = {
                setZoomFocalPoint: vi.fn(),
                setInkDrawing: vi.fn(),
                getSectionFractions: vi.fn(() => []),
                getMediaOverlay: vi.fn(() => null),
                startMediaOverlay: vi.fn(async () => undefined),
            };
            const panBy = vi.fn();
            let selection: { text: string; cfi: string } | null = null;
            const hookResult = {
                containerRef: { current: null },
                isLoading: false,
                isInitialized: false,
                error: null,
                open: vi.fn(async () => undefined),
                close: vi.fn(),
                next: vi.fn(async () => undefined),
                prev: vi.fn(async () => undefined),
                goTo: vi.fn(async () => undefined),
                goToAnnotation: vi.fn(async () => undefined),
                goToInkAnnotation: vi.fn(async () => undefined),
                goToFraction: vi.fn(),
                goBack: vi.fn(),
                goForward: vi.fn(),
                panBy,
                canGoBack: false,
                canGoForward: false,
                search: vi.fn(),
                clearSearch: vi.fn(),
                getEngine: () => engine,
                setLayout: vi.fn(),
                setFlow: vi.fn(),
                setZoom: vi.fn(),
                setMargins: vi.fn(),
                applyTheme: vi.fn(),
                addHighlight: vi.fn(),
                addAnnotation: vi.fn(),
                removeHighlight: vi.fn(),
                addInkAnnotation: vi.fn(async () => undefined),
                removeInkAnnotation: vi.fn(async () => undefined),
                updateInkAnnotation: vi.fn(async () => undefined),
                loadAnnotations: vi.fn(async () => undefined),
                clearSelection: vi.fn(),
                getSelection: vi.fn(() => selection),
                getVisibleTextForTts: vi.fn(() => null),
                getAllSectionsForAudio: vi.fn(async () => []),
                getNextPageTextForTts: vi.fn(() => null),
            };
            hookMocks.useDocumentReader.mockReset();
            hookMocks.useDocumentReader.mockImplementation(() => hookResult);
            const onZoomGestureChange = vi.fn();
            const settings = useSettingsStore.getState().settings.readerSettings;
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={settings}
                        onZoomGestureChange={onZoomGestureChange}
                    />,
                );
            });
            const container = host!.querySelector(".reader-viewport") as HTMLElement;
            expect(container).not.toBeNull();
            const stageSignal = vi.fn();
            window.addEventListener("modu-reader-stage-transform", stageSignal);
            act(() => {
                container.dispatchEvent(new CustomEvent("view-zoom-request", {
                    detail: { zoomPercent: 150, focalX: 120, focalY: 80 },
                    bubbles: true,
                    composed: true,
                }));
                container.dispatchEvent(new CustomEvent("stage-transform-start", {
                    bubbles: true,
                    composed: true,
                }));
            });
            expect(engine.setZoomFocalPoint).toHaveBeenCalledWith(120, 80);
            expect(onZoomGestureChange).toHaveBeenCalledWith(150, { x: 120, y: 80 });
            expect(stageSignal).toHaveBeenCalledTimes(1);

            selection = null;
            const step = resolveKeyboardPanStep(window.innerWidth);
            const press = (target: EventTarget, key = "ArrowRight") => {
                const event = new KeyboardEvent("keydown", {
                    key,
                    shiftKey: true,
                    bubbles: true,
                    cancelable: true,
                });
                target.dispatchEvent(event);
                return event;
            };
            const panEvent = press(document.body);
            expect(panEvent.defaultPrevented).toBe(true);
            expect(panBy).toHaveBeenLastCalledWith(step, 0);

            panBy.mockClear();
            selection = { text: "selected", cfi: "epubcfi(/6/2!/4/2)" };
            const selectionEvent = press(document.body);
            expect(selectionEvent.defaultPrevented).toBe(false);
            expect(panBy).not.toHaveBeenCalled();

            selection = null;
            const editable = document.createElement("div");
            editable.setAttribute("contenteditable", "true");
            document.body.appendChild(editable);
            const editableEvent = press(editable);
            expect(editableEvent.defaultPrevented).toBe(false);
            expect(panBy).not.toHaveBeenCalled();
            editable.remove();

            // Fixed-layout Shift+Arrow falls through to existing page navigation.
            hookResult.next.mockClear();
            hookResult.panBy.mockClear();
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={settings}
                        format="cbz"
                        onZoomGestureChange={onZoomGestureChange}
                    />,
                );
            });
            const fixedContainer = host!.querySelector(".reader-viewport") as HTMLElement;
            const fixedPanBy = panBy;
            fixedPanBy.mockClear();
            const fixedEvent = press(document.body);
            expect(fixedEvent.defaultPrevented).toBe(true);
            expect(fixedPanBy).not.toHaveBeenCalled();
            expect(hookResult.next).toHaveBeenCalled();

            window.removeEventListener("modu-reader-stage-transform", stageSignal);
            act(() => root?.unmount());
            root = null;
            engine.setZoomFocalPoint.mockClear();
            act(() => {
                container.dispatchEvent(new CustomEvent("view-zoom-request", {
                    detail: { zoomPercent: 150, focalX: 1, focalY: 2 },
                    bubbles: true,
                    composed: true,
                }));
            });
            expect(engine.setZoomFocalPoint).not.toHaveBeenCalled();
            expect(fixedContainer).toBeTruthy();
        } finally {
            if (root) act(() => root?.unmount());
            host?.remove();
        }
    });

    it("dispatches one outer stage-transform start per pinch/double-tap and arms target-aware or rejected focal", () => {
        let root: Root | null = null;
        let host: HTMLDivElement | null = null;
        try {
            (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
            host = document.createElement("div");
            document.body.append(host);
            root = createRoot(host);
            const engine = {
                setZoomFocalPoint: vi.fn(),
                clearZoomFocalPoint: vi.fn(),
                setInkDrawing: vi.fn(),
                getSectionFractions: vi.fn(() => []),
                getMediaOverlay: vi.fn(() => null),
                startMediaOverlay: vi.fn(async () => undefined),
            };
            const hookResult = {
                containerRef: { current: null },
                isLoading: false,
                isInitialized: false,
                error: null,
                open: vi.fn(async () => undefined),
                close: vi.fn(),
                next: vi.fn(async () => undefined),
                prev: vi.fn(async () => undefined),
                goTo: vi.fn(async () => undefined),
                goToAnnotation: vi.fn(async () => undefined),
                goToInkAnnotation: vi.fn(async () => undefined),
                goToFraction: vi.fn(),
                goBack: vi.fn(),
                goForward: vi.fn(),
                panBy: vi.fn(),
                canGoBack: false,
                canGoForward: false,
                search: vi.fn(),
                clearSearch: vi.fn(),
                getEngine: () => engine,
                setLayout: vi.fn(),
                setFlow: vi.fn(),
                setZoom: vi.fn(),
                setMargins: vi.fn(),
                applyTheme: vi.fn(),
                addHighlight: vi.fn(),
                addAnnotation: vi.fn(),
                removeHighlight: vi.fn(),
                addInkAnnotation: vi.fn(async () => undefined),
                removeInkAnnotation: vi.fn(async () => undefined),
                updateInkAnnotation: vi.fn(async () => undefined),
                loadAnnotations: vi.fn(async () => undefined),
                clearSelection: vi.fn(),
                getSelection: vi.fn(() => null),
                getVisibleTextForTts: vi.fn(() => null),
                getAllSectionsForAudio: vi.fn(async () => []),
                getNextPageTextForTts: vi.fn(() => null),
            };
            let readerOptions: { onFootnote?: (data: { text: string; html?: string }) => void } | null = null;
            hookMocks.useDocumentReader.mockReset();
            hookMocks.useDocumentReader.mockImplementation((options: typeof readerOptions) => {
                readerOptions = options;
                return hookResult;
            });
            const onZoomGestureChange = vi.fn();
            const settings = {
                ...useSettingsStore.getState().settings.readerSettings,
                flow: "paged" as const,
                zoom: 100,
            };
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={settings}
                        onZoomGestureChange={onZoomGestureChange}
                    />,
                );
            });
            const container = host!.querySelector(".reader-viewport") as HTMLElement;
            expect(container).not.toBeNull();
            expect(readerOptions?.onFootnote).toBeTypeOf("function");
            const frames = installFrameQueue();
            const stageSignal = vi.fn();
            window.addEventListener("modu-reader-stage-transform", stageSignal);
            try {
                act(() => readerOptions?.onFootnote?.({
                    text: "Footnote body",
                    html: "<p>Footnote body</p>",
                }));
                expect(host!.textContent).toContain("Footnote body");

                act(() => {
                    dispatchTouch(container, "touchstart", [touch(100, 100), touch(200, 100)]);
                    dispatchTouch(container, "touchmove", [touch(50, 100), touch(250, 100)]);
                });
                expect(stageSignal).toHaveBeenCalledTimes(1);
                expect(host!.textContent).not.toContain("Footnote body");
                act(() => {
                    dispatchTouch(container, "touchmove", [touch(25, 100), touch(275, 100)]);
                });
                expect(stageSignal).toHaveBeenCalledTimes(1);
                expect(frames.pending()).toBe(1);
                act(() => { frames.step(); });
                expect(onZoomGestureChange).toHaveBeenCalledWith(200, { x: 150, y: 100 });
                expect(engine.setZoomFocalPoint).toHaveBeenCalledWith(150, 100, 2, true);
                expect(engine.clearZoomFocalPoint).not.toHaveBeenCalled();
                act(() => { dispatchTouch(container, "touchcancel", [], []); });

                // Double-tap is a fresh gesture and emits its own signal once.
                onZoomGestureChange.mockClear();
                engine.setZoomFocalPoint.mockClear();
                stageSignal.mockClear();
                act(() => readerOptions?.onFootnote?.({
                    text: "Footnote body",
                    html: "<p>Footnote body</p>",
                }));
                expect(host!.textContent).toContain("Footnote body");
                const tap = touch(120, 100);
                act(() => {
                    dispatchTouch(container, "touchstart", [tap]);
                    dispatchTouch(container, "touchend", [], [tap]);
                });
                expect(stageSignal).not.toHaveBeenCalled();
                act(() => {
                    dispatchTouch(container, "touchstart", [tap]);
                    dispatchTouch(container, "touchend", [], [tap]);
                });
                expect(stageSignal).toHaveBeenCalledTimes(1);
                expect(host!.textContent).not.toContain("Footnote body");
                act(() => { frames.step(); });
                expect(onZoomGestureChange).toHaveBeenCalledWith(200, { x: 120, y: 100 });
                expect(engine.setZoomFocalPoint).toHaveBeenCalledWith(120, 100, 2, true);
                act(() => { dispatchTouch(container, "touchcancel", [], []); });

                // A pinch clamped back to the current zoom clears focal instead
                // of arming a stale pending target.
                onZoomGestureChange.mockClear();
                engine.setZoomFocalPoint.mockClear();
                engine.clearZoomFocalPoint.mockClear();
                act(() => {
                    dispatchTouch(container, "touchstart", [touch(100, 100), touch(200, 100)]);
                    dispatchTouch(container, "touchmove", [touch(125, 100), touch(175, 100)]);
                });
                act(() => { frames.step(); });
                expect(onZoomGestureChange).toHaveBeenCalledWith(100, { x: 150, y: 100 });
                expect(engine.setZoomFocalPoint).not.toHaveBeenCalled();
                expect(engine.clearZoomFocalPoint).toHaveBeenCalledTimes(1);
            } finally {
                window.removeEventListener("modu-reader-stage-transform", stageSignal);
            }
        } finally {
            if (root) act(() => root?.unmount());
            host?.remove();
        }
    });

    it("emits one outer stage-transform start when a clamped outer pinch changes to a different scale", async () => {
        let root: Root | null = null;
        let host: HTMLDivElement | null = null;
        let paginator: any = null;
        try {
            (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
            host = document.createElement("div");
            document.body.append(host);
            root = createRoot(host);

            paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
            const loaded = await loadSection(paginator, 0);
            const refs = stageElements(loaded.frame);
            mockContainerGeometry(refs.container, 400, 600);
            mockViewGeometry(refs.viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();
            const paginatorStarts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => paginatorStarts.push(e));

            const engine = {
                setZoomFocalPoint: vi.fn((
                    focalX: number,
                    focalY: number,
                    targetScale?: number,
                    stageNotified = false,
                ) => {
                    if (typeof targetScale === "number") {
                        paginator.setZoomFocalPoint(focalX, focalY, targetScale, stageNotified);
                    } else {
                        paginator.setZoomFocalPoint(focalX, focalY);
                    }
                }),
                clearZoomFocalPoint: vi.fn(() => paginator.clearZoomFocalPoint()),
                getViewScale: vi.fn(() => paginator.viewScale),
                setInkDrawing: vi.fn(),
                getSectionFractions: vi.fn(() => []),
                getMediaOverlay: vi.fn(() => null),
                startMediaOverlay: vi.fn(async () => undefined),
            };
            const hookResult = {
                containerRef: { current: null },
                isLoading: false,
                isInitialized: false,
                error: null,
                open: vi.fn(async () => undefined),
                close: vi.fn(),
                next: vi.fn(async () => undefined),
                prev: vi.fn(async () => undefined),
                goTo: vi.fn(async () => undefined),
                goToAnnotation: vi.fn(async () => undefined),
                goToInkAnnotation: vi.fn(async () => undefined),
                goToFraction: vi.fn(),
                goBack: vi.fn(),
                goForward: vi.fn(),
                panBy: vi.fn(),
                canGoBack: false,
                canGoForward: false,
                search: vi.fn(),
                clearSearch: vi.fn(),
                getEngine: () => engine,
                setLayout: vi.fn(),
                setFlow: vi.fn(),
                setZoom: vi.fn(),
                setMargins: vi.fn(),
                applyTheme: vi.fn(),
                addHighlight: vi.fn(),
                addAnnotation: vi.fn(),
                removeHighlight: vi.fn(),
                addInkAnnotation: vi.fn(async () => undefined),
                removeInkAnnotation: vi.fn(async () => undefined),
                updateInkAnnotation: vi.fn(async () => undefined),
                loadAnnotations: vi.fn(async () => undefined),
                clearSelection: vi.fn(),
                getSelection: vi.fn(() => null),
                getVisibleTextForTts: vi.fn(() => null),
                getAllSectionsForAudio: vi.fn(async () => []),
                getNextPageTextForTts: vi.fn(() => null),
            };
            hookMocks.useDocumentReader.mockReset();
            hookMocks.useDocumentReader.mockImplementation(() => hookResult);
            let clampMode: "clamp" | "reject" = "clamp";
            const onZoomGestureChange = vi.fn((zoom: number) => {
                if (clampMode === "clamp") {
                    const clamped = Math.max(100, Math.min(200, Math.round(zoom)));
                    paginator.setAttribute("view-scale", String(clamped / 100));
                }
            });
            const settings = {
                ...useSettingsStore.getState().settings.readerSettings,
                flow: "scroll" as const,
                zoom: 150,
            };
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={settings}
                        onZoomGestureChange={onZoomGestureChange}
                    />,
                );
            });
            const container = host!.querySelector(".reader-viewport") as HTMLElement;
            const frames = installFrameQueue();
            const stageSignal = vi.fn();
            window.addEventListener("modu-reader-stage-transform", stageSignal);
            try {
                act(() => {
                    dispatchTouch(container, "touchstart", [touch(100, 100), touch(200, 100)]);
                    dispatchTouch(container, "touchmove", [touch(130, 100), touch(170, 100)]);
                });
                expect(stageSignal).toHaveBeenCalledTimes(1);
                expect(paginatorStarts).toHaveLength(0);
                act(() => { frames.step(); });
                expect(engine.setZoomFocalPoint).toHaveBeenCalledWith(150, 100, 0.6, true);
                expect(onZoomGestureChange).toHaveBeenCalledWith(60, { x: 150, y: 100 });
                // Outer gesture already signaled; the clamped result (100%)
                // differs from the requested 60% and must not signal again.
                expect(paginator.viewScale).toBe(1);
                expect(paginatorStarts).toHaveLength(0);
                expect(stageSignal).toHaveBeenCalledTimes(1);
                act(() => { dispatchTouch(container, "touchend", [], []); });

                // A fully rejected zoom must clear the armed focal so a later
                // settings zoom still announces its own transform start.
                clampMode = "reject";
                engine.setZoomFocalPoint.mockClear();
                engine.clearZoomFocalPoint.mockClear();
                stageSignal.mockClear();
                act(() => {
                    dispatchTouch(container, "touchstart", [touch(100, 100), touch(200, 100)]);
                    dispatchTouch(container, "touchmove", [touch(130, 100), touch(170, 100)]);
                });
                act(() => { frames.step(); });
                expect(engine.setZoomFocalPoint).toHaveBeenCalledWith(150, 100, 0.6, true);
                expect(engine.clearZoomFocalPoint).toHaveBeenCalled();
                act(() => { dispatchTouch(container, "touchend", [], []); });
                paginator.setAttribute("view-scale", "1.5");
                expect(paginatorStarts).toHaveLength(1);
            } finally {
                window.removeEventListener("modu-reader-stage-transform", stageSignal);
            }
        } finally {
            if (root) act(() => root?.unmount());
            host?.remove();
            if (paginator) destroyPaginator(paginator);
        }
    });

    it("cancels outer pinch frames on touchcancel and effect cleanup and clears outer double-tap state on tool change", () => {
        let root: Root | null = null;
        let host: HTMLDivElement | null = null;
        try {
            (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
            host = document.createElement("div");
            document.body.append(host);
            root = createRoot(host);
            const engine = {
                setZoomFocalPoint: vi.fn(),
                setInkDrawing: vi.fn(),
                getSectionFractions: vi.fn(() => []),
                getMediaOverlay: vi.fn(() => null),
                startMediaOverlay: vi.fn(async () => undefined),
            };
            const hookResult = {
                containerRef: { current: null },
                isLoading: false,
                isInitialized: false,
                error: null,
                open: vi.fn(async () => undefined),
                close: vi.fn(),
                next: vi.fn(async () => undefined),
                prev: vi.fn(async () => undefined),
                goTo: vi.fn(async () => undefined),
                goToAnnotation: vi.fn(async () => undefined),
                goToInkAnnotation: vi.fn(async () => undefined),
                goToFraction: vi.fn(),
                goBack: vi.fn(),
                goForward: vi.fn(),
                panBy: vi.fn(),
                canGoBack: false,
                canGoForward: false,
                search: vi.fn(),
                clearSearch: vi.fn(),
                getEngine: () => engine,
                setLayout: vi.fn(),
                setFlow: vi.fn(),
                setZoom: vi.fn(),
                setMargins: vi.fn(),
                applyTheme: vi.fn(),
                addHighlight: vi.fn(),
                addAnnotation: vi.fn(),
                removeHighlight: vi.fn(),
                addInkAnnotation: vi.fn(async () => undefined),
                removeInkAnnotation: vi.fn(async () => undefined),
                updateInkAnnotation: vi.fn(async () => undefined),
                loadAnnotations: vi.fn(async () => undefined),
                clearSelection: vi.fn(),
                getSelection: vi.fn(() => null),
                getVisibleTextForTts: vi.fn(() => null),
                getAllSectionsForAudio: vi.fn(async () => []),
                getNextPageTextForTts: vi.fn(() => null),
            };
            hookMocks.useDocumentReader.mockReset();
            hookMocks.useDocumentReader.mockImplementation(() => hookResult);
            const onZoomGestureChange = vi.fn();
            const settings = useSettingsStore.getState().settings.readerSettings;
            const render = (inkTool: "none" | "pen" | "eraser") => {
                act(() => {
                    root?.render(
                        <ReaderViewport
                            file={null}
                            settings={settings}
                            inkTool={inkTool}
                            onZoomGestureChange={onZoomGestureChange}
                        />,
                    );
                });
            };
            render("none");
            const container = host!.querySelector(".reader-viewport") as HTMLElement;
            expect(container).not.toBeNull();
            const frames = installFrameQueue();
            const startPinch = () => {
                dispatchTouch(container, "touchstart", [touch(100, 100), touch(200, 100)]);
                dispatchTouch(container, "touchmove", [touch(50, 100), touch(250, 100)]);
            };

            act(() => { startPinch(); });
            expect(frames.pending()).toBe(1);
            act(() => { dispatchTouch(container, "touchcancel", [], []); });
            expect(frames.pending()).toBe(0);
            frames.step();
            expect(onZoomGestureChange).not.toHaveBeenCalled();

            // A new pinch can schedule after the canceled frame.
            act(() => { startPinch(); });
            expect(frames.pending()).toBe(1);
            frames.step();
            expect(onZoomGestureChange).toHaveBeenCalledTimes(1);
            expect(onZoomGestureChange.mock.calls[0][0]).toBe(200);
            onZoomGestureChange.mockClear();

            // Rerendering on an inkTool change runs cleanup and cancels the
            // pending frame instead of leaving its ref non-null.
            act(() => { dispatchTouch(container, "touchcancel", [], []); });
            act(() => { startPinch(); });
            expect(frames.pending()).toBe(1);
            render("pen");
            expect(frames.pending()).toBe(0);
            frames.step();
            expect(onZoomGestureChange).not.toHaveBeenCalled();

            // A pen-mode tap must not combine with the first normal-mode tap
            // after switching tools.
            act(() => {
                const tap = touch(150, 100);
                dispatchTouch(container, "touchstart", [tap]);
                dispatchTouch(container, "touchend", [], [tap]);
            });
            render("none");
            act(() => {
                const tap = touch(150, 100);
                dispatchTouch(container, "touchstart", [tap]);
                dispatchTouch(container, "touchend", [], [tap]);
            });
            expect(frames.pending()).toBe(0);
            frames.step();
            expect(onZoomGestureChange).not.toHaveBeenCalled();

            // The next tap is a genuine double-tap in normal mode.
            act(() => {
                const tap = touch(150, 100);
                dispatchTouch(container, "touchstart", [tap]);
                dispatchTouch(container, "touchend", [], [tap]);
            });
            expect(frames.pending()).toBe(1);
            frames.step();
            expect(onZoomGestureChange).toHaveBeenCalledTimes(1);
        } finally {
            if (root) act(() => root?.unmount());
            host?.remove();
        }
    });

    it("gates duplicate reflow touch listeners while the runtime input surface is active and cancels interactions on stage/panel/blur/unmount", () => {
        let root: Root | null = null;
        let host: HTMLDivElement | null = null;
        try {
            (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
            host = document.createElement("div");
            document.body.append(host);
            root = createRoot(host);
            let surfaceActive = true;
            const engine = {
                isReflowInputSurfaceActive: vi.fn(() => surfaceActive),
                cancelReflowInteractions: vi.fn(),
                setReflowInputEnabled: vi.fn(),
                setReflowActiveTool: vi.fn(),
                setZoomFocalPoint: vi.fn(),
                clearZoomFocalPoint: vi.fn(),
                setInkDrawing: vi.fn(),
                getSectionFractions: vi.fn(() => []),
                getMediaOverlay: vi.fn(() => null),
                startMediaOverlay: vi.fn(async () => undefined),
            };
            const hookResult = {
                containerRef: { current: null },
                isLoading: false,
                isInitialized: false,
                error: null,
                open: vi.fn(async () => undefined),
                close: vi.fn(),
                next: vi.fn(async () => undefined),
                prev: vi.fn(async () => undefined),
                goTo: vi.fn(async () => undefined),
                goToAnnotation: vi.fn(async () => undefined),
                goToInkAnnotation: vi.fn(async () => undefined),
                goToFraction: vi.fn(),
                goBack: vi.fn(),
                goForward: vi.fn(),
                panBy: vi.fn(),
                canGoBack: false,
                canGoForward: false,
                search: vi.fn(),
                clearSearch: vi.fn(),
                getEngine: () => engine,
                setLayout: vi.fn(),
                setFlow: vi.fn(),
                setZoom: vi.fn(),
                setMargins: vi.fn(),
                applyTheme: vi.fn(),
                addHighlight: vi.fn(),
                addAnnotation: vi.fn(),
                removeHighlight: vi.fn(),
                addInkAnnotation: vi.fn(async () => undefined),
                removeInkAnnotation: vi.fn(async () => undefined),
                updateInkAnnotation: vi.fn(async () => undefined),
                loadAnnotations: vi.fn(async () => undefined),
                clearSelection: vi.fn(),
                getSelection: vi.fn(() => null),
                getVisibleTextForTts: vi.fn(() => null),
                getAllSectionsForAudio: vi.fn(async () => []),
                getNextPageTextForTts: vi.fn(() => null),
            };
            hookMocks.useDocumentReader.mockReset();
            hookMocks.useDocumentReader.mockImplementation(() => hookResult);
            const onZoomGestureChange = vi.fn();
            const settings = {
                ...useSettingsStore.getState().settings.readerSettings,
                flow: "paged" as const,
                zoom: 100,
            };
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={settings}
                        onZoomGestureChange={onZoomGestureChange}
                    />,
                );
            });
            const container = host!.querySelector(".reader-viewport") as HTMLElement;
            expect(container).not.toBeNull();
            expect(engine.setReflowInputEnabled).toHaveBeenLastCalledWith(true);
            expect(engine.setReflowActiveTool).toHaveBeenLastCalledWith("none");

            const frames = installFrameQueue();
            act(() => {
                dispatchTouch(container, "touchstart", [touch(100, 100), touch(200, 100)]);
                dispatchTouch(container, "touchmove", [touch(50, 100), touch(250, 100)]);
            });
            expect(engine.isReflowInputSurfaceActive).toHaveBeenCalled();
            expect(frames.pending()).toBe(0);
            expect(onZoomGestureChange).not.toHaveBeenCalled();

            act(() => {
                const start = touch(200, 100);
                const end = touch(120, 100);
                dispatchTouch(container, "touchstart", [start]);
                dispatchTouch(container, "touchend", [], [end]);
            });
            expect(hookResult.next).not.toHaveBeenCalled();
            expect(hookResult.prev).not.toHaveBeenCalled();

            // With no surface, the legacy reflow touch gestures work unchanged.
            surfaceActive = false;
            act(() => {
                dispatchTouch(container, "touchstart", [touch(100, 100), touch(200, 100)]);
                dispatchTouch(container, "touchmove", [touch(50, 100), touch(250, 100)]);
            });
            expect(frames.pending()).toBe(1);
            act(() => { frames.step(); });
            expect(onZoomGestureChange).toHaveBeenCalledTimes(1);
            act(() => { dispatchTouch(container, "touchend", [], []); });

            // Panel/stage transform, reflowZoom suppression, and unmount cancel reflow interactions.
            act(() => {
                window.dispatchEvent(new CustomEvent("modu-reader-stage-transform"));
            });
            expect(engine.cancelReflowInteractions).toHaveBeenCalledWith("panel");

            // Blur/visibility cancellation lives in the engine (guarded focus handoff);
            // ReaderViewport must not duplicate it.
            engine.cancelReflowInteractions.mockClear();
            act(() => {
                window.dispatchEvent(new Event("blur"));
            });
            expect(engine.cancelReflowInteractions).not.toHaveBeenCalled();

            // Reflow double-tap zoom's stage notification must not cause re-entrant cancellation.
            act(() => {
                window.dispatchEvent(new CustomEvent("modu-reader-stage-transform", {
                    detail: { reflowZoom: true },
                }));
            });
            expect(engine.cancelReflowInteractions).not.toHaveBeenCalled();
            act(() => {
                container.dispatchEvent(new CustomEvent("stage-transform-start", {
                    bubbles: true,
                    composed: true,
                    detail: { reflowZoom: true },
                }));
            });
            expect(engine.cancelReflowInteractions).not.toHaveBeenCalled();
            act(() => {
                container.dispatchEvent(new CustomEvent("stage-transform-start", {
                    bubbles: true,
                    composed: true,
                }));
            });
            expect(engine.cancelReflowInteractions).toHaveBeenCalledWith("layout");
            expect(engine.cancelReflowInteractions).toHaveBeenCalledWith("panel");

            engine.cancelReflowInteractions.mockClear();
            act(() => root?.unmount());
            root = null;
            expect(engine.cancelReflowInteractions).toHaveBeenCalledWith("unmount");
        } finally {
            if (root) act(() => root?.unmount());
            host?.remove();
        }
    });

    it("cancels reflow interactions through the viewport handle when annotation panel or selection bubble opens", () => {
        let root: Root | null = null;
        let host: HTMLDivElement | null = null;
        try {
            (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
            host = document.createElement("div");
            document.body.append(host);
            root = createRoot(host);
            const readerRef = React.createRef<ReaderViewportHandle>();
            const engine = {
                isReflowInputSurfaceActive: vi.fn(() => false),
                cancelReflowInteractions: vi.fn(),
                setReflowInputEnabled: vi.fn(),
                setReflowActiveTool: vi.fn(),
                setInkDrawing: vi.fn(),
                getSectionFractions: vi.fn(() => []),
                getMediaOverlay: vi.fn(() => null),
                startMediaOverlay: vi.fn(async () => undefined),
            };
            const hookResult = {
                containerRef: { current: null },
                isLoading: false,
                isInitialized: false,
                error: null,
                open: vi.fn(async () => undefined),
                close: vi.fn(),
                next: vi.fn(async () => undefined),
                prev: vi.fn(async () => undefined),
                goTo: vi.fn(async () => undefined),
                goToAnnotation: vi.fn(async () => undefined),
                goToInkAnnotation: vi.fn(async () => undefined),
                goToFraction: vi.fn(),
                goBack: vi.fn(),
                goForward: vi.fn(),
                panBy: vi.fn(),
                canGoBack: false,
                canGoForward: false,
                search: vi.fn(),
                clearSearch: vi.fn(),
                getEngine: () => engine,
                setLayout: vi.fn(),
                setFlow: vi.fn(),
                setZoom: vi.fn(),
                setMargins: vi.fn(),
                applyTheme: vi.fn(),
                addHighlight: vi.fn(),
                addAnnotation: vi.fn(),
                removeHighlight: vi.fn(),
                addInkAnnotation: vi.fn(async () => undefined),
                removeInkAnnotation: vi.fn(async () => undefined),
                updateInkAnnotation: vi.fn(async () => undefined),
                loadAnnotations: vi.fn(async () => undefined),
                clearSelection: vi.fn(),
                getSelection: vi.fn(() => null),
                getVisibleTextForTts: vi.fn(() => null),
                getAllSectionsForAudio: vi.fn(async () => []),
                getNextPageTextForTts: vi.fn(() => null),
            };
            hookMocks.useDocumentReader.mockReset();
            hookMocks.useDocumentReader.mockImplementation(() => hookResult);
            const settings = useSettingsStore.getState().settings.readerSettings;
            let openPanel: () => void = () => {};
            let closePanel: () => void = () => {};
            let openBubble: () => void = () => {};
            let bump: () => void = () => {};
            function OverlayHarness() {
                const [panelOpen, setPanelOpen] = React.useState(false);
                const [bubble, setBubble] = React.useState(false);
                const [tick, setTick] = React.useState(0);
                openPanel = () => setPanelOpen(true);
                closePanel = () => setPanelOpen(false);
                openBubble = () => setBubble(true);
                bump = () => setTick((value) => value + 1);
                useReflowPanelCancellation(readerRef, {
                    activePanel: null,
                    annotationPanelOpen: panelOpen,
                    showColorPicker: false,
                    showNoteEditor: false,
                    selectionBubble: bubble,
                });
                return (
                    <div>
                        <span data-testid="overlay-tick">{tick}</span>
                        {bubble && (
                            <SelectionBubble
                                selection={{
                                    cfi: "cfi-selection",
                                    sectionIndex: 0,
                                    text: "Hello",
                                    position: { x: 100, y: 100, height: 20 },
                                    frameOrigin: { left: 0, top: 0 },
                                    viewScale: 1,
                                }}
                                onDefine={() => {}}
                                onCopy={() => {}}
                            />
                        )}
                    </div>
                );
            }
            act(() => {
                root?.render(
                    <>
                        <ReaderViewport ref={readerRef} file={null} settings={settings} />
                        <OverlayHarness />
                    </>,
                );
            });
            expect(readerRef.current?.cancelReflowInteractions).toBeTypeOf("function");
            expect(engine.cancelReflowInteractions).not.toHaveBeenCalled();

            act(() => { openPanel(); });
            expect(engine.cancelReflowInteractions).toHaveBeenCalledTimes(1);
            expect(engine.cancelReflowInteractions).toHaveBeenLastCalledWith("panel");

            // Re-rendering while the panel remains open must not repeat cancellation.
            act(() => { bump(); });
            expect(engine.cancelReflowInteractions).toHaveBeenCalledTimes(1);

            // Opening the selection bubble is a fresh overlay transition.
            act(() => { openBubble(); });
            expect(engine.cancelReflowInteractions).toHaveBeenCalledTimes(2);
            expect(engine.cancelReflowInteractions).toHaveBeenLastCalledWith("panel");
            expect(host!.querySelector('[aria-label="Selection actions"]')).not.toBeNull();

            // Closing and reopening the panel triggers cancellation again.
            act(() => { closePanel(); });
            expect(engine.cancelReflowInteractions).toHaveBeenCalledTimes(2);
            act(() => { openPanel(); });
            expect(engine.cancelReflowInteractions).toHaveBeenCalledTimes(3);
        } finally {
            if (root) act(() => root?.unmount());
            host?.remove();
        }
    });
});

describe("reflow content layer hooks", () => {
    it("returns no content layer before a section is loaded and exposes the scroll host", () => {
        const paginator = createOpenPaginator([]);
        try {
            expect(paginator.getContentLayer()).toBeNull();
            expect(paginator.getScrollHost()).toBeInstanceOf(HTMLElement);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("exposes the loaded layer and reuses its snapshot until the layer changes", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const first = await loadSection(paginator, 0);
            const firstLayer = paginator.getContentLayer();
            expect(firstLayer).not.toBeNull();
            expect(firstLayer).toMatchObject({
                mount: first.frame.parentElement,
                frame: first.frame,
                doc: first.doc,
                index: 0,
            });
            expect(firstLayer.overlayer).toBe(paginator.getContents()[0]?.overlayer ?? null);
            expect(firstLayer.overlayer).toBeNull();
            expect(paginator.getContentLayer()).toBe(firstLayer);
            expect(paginator.getContentLayer()).toBe(firstLayer);

            const overlayer = {
                element: document.createElement("div"),
                redraw: vi.fn(),
            };
            const attachOverlayer = (event: Event) => {
                (event as CustomEvent).detail.attach(overlayer);
            };
            paginator.addEventListener("create-overlayer", attachOverlayer);
            const second = await loadSection(paginator, 1, { previousFrame: first.frame });
            paginator.removeEventListener("create-overlayer", attachOverlayer);

            const secondLayer = paginator.getContentLayer();
            expect(secondLayer).not.toBeNull();
            expect(secondLayer).not.toBe(firstLayer);
            expect(secondLayer).toMatchObject({
                mount: second.frame.parentElement,
                frame: second.frame,
                doc: second.doc,
                overlayer,
                index: 1,
            });
            expect(secondLayer.overlayer).toBe(paginator.getContents()[0]?.overlayer ?? null);
            expect(paginator.getContentLayer()).toBe(secondLayer);
            expect(paginator.getContentLayer()).toBe(secondLayer);

            paginator.destroy();
            expect(paginator.getContentLayer()).toBeNull();
        } finally {
            destroyPaginator(paginator);
        }
    });
});

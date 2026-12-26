// @vitest-environment jsdom
import React, { act, useEffect, useMemo, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipcCalls: string[] = [];
vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(async (cmd: string) => {
        ipcCalls.push(cmd);
        return null;
    }),
}));

import { FoliateEngine, type FoliateInkDrawingOptions } from "../src/features/reader/engines/foliate-engine";
import {
    buildReflowInkAnnotation,
    buildReflowInkAnnotationV2,
    getInkStrokeStyle,
    INK_PREVIEW_KEY,
} from "../src/features/reader/engines/foliate-ink-core";
import {
    useActiveDocumentAnnotations,
    useInkEngineSync,
} from "../src/features/reader/hooks/useReactiveDocumentAnnotations";
import { useReaderAnnotationController } from "../src/features/reader/hooks/useReaderAnnotationController";
import type { InkEngineHandle } from "../src/features/reader/lib/ink-reader";
import { getHighlightSolidColor } from "../src/core/lib/design-tokens";
import { INK_PLACEHOLDER_TEXT } from "../src/core/lib/ink-annotation";
import { useLibraryStore } from "../src/core/store";
import type { Annotation, InkPointAnchor, InkReflowPayload, InkReflowPayloadV2 } from "../src/core/types";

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

interface SectionFixture {
    doc: Document;
    paragraph: HTMLParagraphElement;
    index: number;
}

function makeSectionDoc(options: {
    index?: number;
    rootRect?: RectInit;
    paragraphRect?: RectInit;
    html?: string;
} = {}): SectionFixture {
    const doc = document.implementation.createHTMLDocument("section");
    doc.body.innerHTML = options.html ?? "<p>Hello reflow world</p>";
    mockElementRect(doc.documentElement, options.rootRect ?? { left: 0, top: 0, width: 400, height: 800 });
    const paragraph = doc.querySelector("p") as HTMLParagraphElement;
    if (paragraph) {
        mockElementRect(paragraph, options.paragraphRect ?? { left: 0, top: 0, width: 300, height: 120 });
    }
    return { doc, paragraph, index: options.index ?? 0 };
}

function makeOverlayerMock() {
    const strokes = new Map<string, { points: Array<{ x: number; y: number }>; color: string; width: number }>();
    const addInk = vi.fn((key: string, points: Array<{ x: number; y: number }>, color: string, width: number) => {
        if (key === INK_PREVIEW_KEY) {
            strokes.delete(key);
        }
        strokes.set(key, { points: points.map((point) => ({ ...point })), color, width });
    });
    const removeInk = vi.fn((key: string) => {
        strokes.delete(key);
    });
    const clearInk = vi.fn(() => strokes.clear());
    const redraw = vi.fn();
    const hitTest = vi.fn(() => []);
    const hitTestPath = vi.fn(
        (_points: Array<{ x: number; y: number }>, _padding: number) => [] as string[],
    );
    const remove = vi.fn((_key: string) => {});
    return {
        overlayer: {
            addInk,
            removeInk,
            clearInk,
            redraw,
            hitTest,
            hitTestPath,
            remove,
        },
        addInk,
        removeInk,
        clearInk,
        redraw,
        hitTest,
        hitTestPath,
        remove,
        strokes,
    };
}

function dispatchPointer(
    target: EventTarget,
    type: string,
    init: {
        clientX?: number;
        clientY?: number;
        button?: number;
        buttons?: number;
        pointerId?: number;
        pointerType?: string;
        isPrimary?: boolean;
        relatedTarget?: EventTarget | null;
    } = {},
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        clientX: { value: init.clientX ?? 0 },
        clientY: { value: init.clientY ?? 0 },
        button: { value: init.button ?? 0 },
        buttons: { value: init.buttons ?? (type === "pointerup" || type === "pointercancel" ? 0 : 1) },
        pointerId: { value: init.pointerId ?? 1 },
        pointerType: { value: init.pointerType ?? "mouse" },
        isPrimary: { value: init.isPrimary ?? true },
        relatedTarget: { value: init.relatedTarget ?? null },
    });
    target.dispatchEvent(event);
    return event;
}

const nextFrame = () => new Promise<void>((resolve) => {
    const raf = typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0) as unknown as number;
    raf(() => resolve());
});

const engines: FoliateEngine[] = [];

function makeHarness(options: {
    section?: SectionFixture;
    setupListeners?: boolean;
    resolveNavigation?: (target: string) => unknown;
    getCFI?: (index: number) => string;
    onInkShortcut?: (action: "undo" | "redo") => boolean;
    onInkEscape?: () => boolean;
} = {}) {
    const engine = new FoliateEngine({
        onInkShortcut: options.onInkShortcut,
        onInkEscape: options.onInkEscape,
    });
    engines.push(engine);
    const section = options.section ?? makeSectionDoc({ index: 0 });
    const mock = makeOverlayerMock();
    const contents = [{ index: section.index, doc: section.doc, overlayer: mock.overlayer }];
    const resolveNavigation = vi.fn((target: string) => {
        if (options.resolveNavigation) return options.resolveNavigation(target);
        if (target === "epubcfi(/6/2!/4/2)") {
            return { index: section.index, anchor: () => section.paragraph };
        }
        return undefined;
    });
    const view = Object.assign(new EventTarget(), {
        renderer: {
            getContents: () => contents,
            render: vi.fn(),
            setStyles: vi.fn(),
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
        },
        resolveNavigation,
        resolveCFI: vi.fn(),
        goTo: vi.fn(async () => undefined),
        next: vi.fn(async () => undefined),
        prev: vi.fn(async () => undefined),
        addAnnotation: vi.fn(async () => undefined),
        deleteAnnotation: vi.fn(async () => undefined),
        search: vi.fn(() => {
            throw new Error("placeholder text search must not run for ink");
        }),
        getCFI: vi.fn((index: number) => (options.getCFI ? options.getCFI(index) : "epubcfi(/6/2!/4/2)")),
    });
    Object.assign(engine as object, { view, book: {} });
    if (options.setupListeners) {
        (engine as unknown as { setupEventListeners: () => void }).setupEventListeners();
    }
    return { engine, view, section, mock, contents };
}

function drawStroke(
    target: EventTarget,
    points: Array<{ x: number; y: number; pointerId?: number }>,
    options: { pointerType?: string } = {},
) {
    const first = points[0];
    const pointerId = first.pointerId ?? 1;
    dispatchPointer(target, "pointerdown", {
        clientX: first.x,
        clientY: first.y,
        pointerId,
        pointerType: options.pointerType ?? "mouse",
        button: 0,
        buttons: 1,
    });
    for (const point of points.slice(1)) {
        dispatchPointer(target, "pointermove", {
            clientX: point.x,
            clientY: point.y,
            pointerId: point.pointerId ?? pointerId,
            pointerType: options.pointerType ?? "mouse",
            buttons: 1,
        });
    }
    const last = points[points.length - 1];
    dispatchPointer(target, "pointerup", {
        clientX: last.x,
        clientY: last.y,
        pointerId: last.pointerId ?? pointerId,
        pointerType: options.pointerType ?? "mouse",
        button: 0,
        buttons: 0,
    });
}

function strokeAnnotation(
    id: string,
    sectionIndex: number,
    points: InkPointAnchor[],
    overrides: Partial<Annotation> = {},
): Annotation {
    const ink: InkReflowPayload = {
        version: 1,
        kind: "reflow",
        color: "blue",
        widthLevel: 2,
        sectionIndex,
        points,
    };
    return {
        id,
        bookId: "book-1",
        type: "note",
        location: `section:${sectionIndex}`,
        selectedText: INK_PLACEHOLDER_TEXT,
        color: "blue",
        createdAt: new Date(2026, 11, 15, 12, 0, 0),
        ink,
        ...overrides,
    };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    ipcCalls.length = 0;
    useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
});

afterEach(() => {
    try {
        act(() => root?.unmount());
    } catch {
        // Root may not have been rendered.
    }
    host?.remove();
    root = null;
    host = null;
    document.body.innerHTML = "";
    while (engines.length > 0) {
        try {
            engines.pop()?.destroy();
        } catch {
            // Ignore teardown errors in failed mocks.
        }
    }
    useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
    vi.clearAllMocks();
});

describe("reflowable pen drawing", () => {
    it("draws a live preview and commits one content-anchored annotation on pointerup", () => {
        const onAdd = vi.fn();
        const { engine, section, mock } = makeHarness({
            section: makeSectionDoc({ index: 0, paragraphRect: { left: 0, top: 0, width: 300, height: 120 } }),
        });
        engine.setInkDrawing({
            tool: "pen",
            color: "red",
            widthLevel: 3,
            bookId: "book-1",
            onAdd,
        });

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 4, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 30, clientY: 20, pointerId: 4, buttons: 1 });

        const previewCall = mock.addInk.mock.calls.find(([key]) => key === INK_PREVIEW_KEY);
        expect(previewCall).toBeTruthy();
        expect(previewCall?.[1]).toEqual([{ x: 10, y: 20 }, { x: 30, y: 20 }]);
        expect(previewCall?.[2]).toBe(getHighlightSolidColor("red"));

        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 20, pointerId: 4, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 20, pointerId: 4, button: 0, buttons: 0 });

        expect(onAdd).toHaveBeenCalledTimes(1);
        const annotation = onAdd.mock.calls[0][0] as Annotation;
        expect(annotation).toMatchObject({
            bookId: "book-1",
            type: "note",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "red",
            location: "epubcfi(/6/2!/4/2)",
        });
        expect(annotation.id).toBeTruthy();
        expect(annotation.createdAt).toBeInstanceOf(Date);
        const ink = annotation.ink as InkReflowPayloadV2;
        expect(ink).toMatchObject({
            version: 2,
            kind: "reflow",
            color: "red",
            widthLevel: 3,
            sectionIndex: 0,
        });
        expect(ink.points).toEqual([
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 0.55556, dyEm: 1.11111 },
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 2.77778, dyEm: 1.11111 },
        ]);
        expect(mock.removeInk).toHaveBeenCalledWith(INK_PREVIEW_KEY);
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(false);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            annotation.id,
            [{ x: 10, y: 20 }, { x: 50, y: 20 }],
            getHighlightSolidColor("red"),
            5,
        );
        expect(engine.getInkAnnotations().map((entry) => entry.id)).toEqual([annotation.id]);
    });

    it("supports touch and stylus pointer types identically", () => {
        for (const pointerType of ["touch", "pen"]) {
            const onAdd = vi.fn();
            const { engine, section } = makeHarness({
                section: makeSectionDoc({ index: 0, paragraphRect: { left: 0, top: 0, width: 300, height: 120 } }),
            });
            engine.setInkDrawing({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1", onAdd });
            drawStroke(section.doc, [{ x: 15, y: 25 }, { x: 55, y: 25 }], { pointerType });
            expect(onAdd).toHaveBeenCalledTimes(1);
            expect(onAdd.mock.calls[0][0].ink.points).toHaveLength(2);
            engine.setInkDrawing({ tool: "none" });
        }
    });

    it("discards short taps/too-short drags without committing", () => {
        const onAdd = vi.fn();
        const { engine, section, mock } = makeHarness();
        engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 1, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 10, clientY: 10, pointerId: 1, buttons: 0 });
        expect(onAdd).not.toHaveBeenCalled();

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 2, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 11, clientY: 10, pointerId: 2, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 11, clientY: 10, pointerId: 2, buttons: 0 });
        expect(onAdd).not.toHaveBeenCalled();
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(false);
    });

    it("keeps a captured pen stroke alive across transient pointerleave and pointerout", () => {
        const onAdd = vi.fn();
        const { engine, section, mock } = makeHarness();
        const capture = vi.fn();
        const release = vi.fn();
        Object.assign(section.doc.documentElement, { setPointerCapture: capture, releasePointerCapture: release });
        engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 5, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 30, clientY: 10, pointerId: 5, buttons: 1 });
        expect(capture).toHaveBeenCalledWith(5);
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);

        const leave = new Event("pointerleave", { cancelable: true });
        Object.defineProperty(leave, "pointerId", { value: 5 });
        section.doc.documentElement.dispatchEvent(leave);
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);

        dispatchPointer(section.doc, "pointerout", { pointerId: 5, relatedTarget: document.body });
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);

        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 10, pointerId: 5, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 10, pointerId: 5, buttons: 0 });
        expect(onAdd).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledWith(5);
        engine.setInkDrawing({ tool: "none" });
    });

    it("discards an unfinished pen stroke on pointercancel, lost capture, blur, and uncaptured leave/out", () => {
        const cases: Array<{
            name: string;
            capture?: boolean;
            cancel: (target: EventTarget, doc: Document) => void;
        }> = [
            {
                name: "pointercancel",
                cancel: (target) => dispatchPointer(target, "pointercancel", { pointerId: 5, clientX: 30, clientY: 30 }),
            },
            {
                name: "lostpointercapture",
                cancel: (target) => dispatchPointer(target, "lostpointercapture", { pointerId: 5 }),
            },
            {
                name: "window-blur",
                cancel: () => {
                    window.dispatchEvent(new Event("blur"));
                },
            },
            {
                name: "uncaptured-pointerleave",
                capture: false,
                cancel: (_target, doc) => {
                    const event = new Event("pointerleave", { cancelable: true });
                    Object.defineProperty(event, "pointerId", { value: 5 });
                    doc.documentElement.dispatchEvent(event);
                },
            },
            {
                name: "uncaptured-pointerout-leaving",
                capture: false,
                cancel: (target) => dispatchPointer(target, "pointerout", {
                    pointerId: 5,
                    relatedTarget: document.body,
                }),
            },
        ];

        for (const testCase of cases) {
            const onAdd = vi.fn();
            const { engine, section, mock } = makeHarness();
            const capture = vi.fn();
            const release = vi.fn();
            const shouldCapture = testCase.capture !== false;
            if (shouldCapture) {
                Object.assign(section.doc.documentElement, { setPointerCapture: capture, releasePointerCapture: release });
            }
            engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });

            dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 5, buttons: 1 });
            dispatchPointer(section.doc, "pointermove", { clientX: 30, clientY: 30, pointerId: 5, buttons: 1 });
            if (shouldCapture) {
                expect(capture).toHaveBeenCalledWith(5);
            } else {
                expect(capture).not.toHaveBeenCalled();
            }
            expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);

            testCase.cancel(section.doc, section.doc);
            expect(mock.strokes.has(INK_PREVIEW_KEY), testCase.name).toBe(false);
            expect(onAdd, testCase.name).not.toHaveBeenCalled();

            // A later pointerup from the cancelled pointer must not commit.
            dispatchPointer(section.doc, "pointerup", { clientX: 30, clientY: 30, pointerId: 5, buttons: 0 });
            expect(onAdd, testCase.name).not.toHaveBeenCalled();
            expect(engine.getInkAnnotations(), testCase.name).toEqual([]);
            engine.setInkDrawing({ tool: "none" });
        }
    });

    it("does not cancel on an internal pointerout, and ignores cancel/leave/lost from other pointers", () => {
        const onAdd = vi.fn();
        const { engine, section } = makeHarness();
        engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 1, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 30, clientY: 10, pointerId: 1, buttons: 1 });
        dispatchPointer(section.doc, "pointerout", {
            pointerId: 1,
            relatedTarget: section.paragraph,
        });
        dispatchPointer(section.doc, "pointercancel", { pointerId: 2 });
        dispatchPointer(section.doc, "lostpointercapture", { pointerId: 2 });
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 10, pointerId: 2, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 10, pointerId: 1, buttons: 0 });

        expect(onAdd).toHaveBeenCalledTimes(1);
        const ink = onAdd.mock.calls[0][0].ink as InkReflowPayload;
        expect(ink.points).toHaveLength(2);
    });

    it("cancels an active pen stroke on a second pointer or palm touch without committing or blocking the gesture", () => {
        const onAdd = vi.fn();
        const { engine, section, mock } = makeHarness();
        engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 1, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 30, clientY: 10, pointerId: 1, buttons: 1 });
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);
        const second = dispatchPointer(section.doc, "pointerdown", {
            clientX: 60,
            clientY: 60,
            pointerId: 2,
            buttons: 1,
        });
        expect(second.defaultPrevented).toBe(false);
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(false);
        expect(engine.getInkAnnotations()).toHaveLength(0);
        dispatchPointer(section.doc, "pointermove", { clientX: 80, clientY: 60, pointerId: 2, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 80, clientY: 60, pointerId: 2, buttons: 0 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 10, pointerId: 1, buttons: 0 });
        expect(onAdd).not.toHaveBeenCalled();

        // A palm (non-primary) pointer cancels the next active stroke too.
        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 5, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 30, clientY: 10, pointerId: 5, buttons: 1 });
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(true);
        const palm = dispatchPointer(section.doc, "pointerdown", {
            clientX: 70,
            clientY: 70,
            pointerId: 6,
            buttons: 1,
            isPrimary: false,
        });
        expect(palm.defaultPrevented).toBe(false);
        expect(mock.strokes.has(INK_PREVIEW_KEY)).toBe(false);
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 10, pointerId: 5, buttons: 0 });
        expect(onAdd).not.toHaveBeenCalled();

        // A fresh single-pointer stroke still draws and commits normally.
        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 7, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 10, pointerId: 7, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 10, pointerId: 7, buttons: 0 });
        expect(onAdd).toHaveBeenCalledTimes(1);
        const ink = onAdd.mock.calls[0][0].ink as InkReflowPayloadV2;
        expect(ink.points).toEqual([
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 0.55556, dyEm: 0.55556 },
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 2.77778, dyEm: 0.55556 },
        ]);
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toHaveLength(1);
    });

    it("only draws with the primary button and primary pointer", () => {
        const onAdd = vi.fn();
        const { engine, section } = makeHarness();
        engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 1, button: 2, buttons: 2 });
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 50, pointerId: 1, buttons: 2 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 50, pointerId: 1, button: 2, buttons: 0 });
        expect(onAdd).not.toHaveBeenCalled();

        dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 3, button: 5, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 50, pointerId: 3, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 50, pointerId: 3, buttons: 0 });
        expect(onAdd).not.toHaveBeenCalled();

        dispatchPointer(section.doc, "pointerdown", {
            clientX: 10,
            clientY: 10,
            pointerId: 4,
            button: 0,
            buttons: 1,
            isPrimary: false,
        });
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 50, pointerId: 4, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 50, pointerId: 4, buttons: 0 });
        expect(onAdd).not.toHaveBeenCalled();
    });

    it("suppresses context menu, selection/click and touch gestures while drawing mode is active", () => {
        const { engine, section } = makeHarness();
        engine.setInkDrawing({ tool: "pen", bookId: "book-1" });

        for (const type of ["contextmenu", "selectstart", "dragstart", "click", "dblclick", "touchstart", "touchmove", "touchend", "touchcancel"]) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            section.doc.dispatchEvent(event);
            expect(event.defaultPrevented, type).toBe(true);
        }
    });

    it("applies drawing styles while active, restores prior values on exit, and re-applies on new section load", async () => {
        const first = makeSectionDoc({ index: 0 });
        first.doc.documentElement.style.setProperty("touch-action", "pan-y");
        first.doc.body.style.setProperty("touch-action", "pan-y");
        first.doc.body.style.setProperty("user-select", "text");
        const onAdd = vi.fn();
        const { engine, view, contents } = makeHarness({ section: first, setupListeners: true });
        engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });

        expect(first.doc.documentElement.style.getPropertyValue("touch-action")).toBe("none");
        expect(first.doc.body.style.getPropertyValue("touch-action")).toBe("none");
        expect(first.doc.body.style.getPropertyValue("user-select")).toBe("none");

        // Another owner changing the base style while drawing is active is
        // adopted as the restore target when drawing mode exits.
        first.doc.documentElement.style.setProperty("touch-action", "manipulation");
        engine.setInkDrawing({ tool: "pen" });
        expect(first.doc.documentElement.style.getPropertyValue("touch-action")).toBe("none");

        const second = makeSectionDoc({ index: 1 });
        second.doc.body.style.setProperty("touch-action", "pan-y");
        mockElementRect(second.paragraph, { left: 0, top: 0, width: 300, height: 120 });
        contents.splice(0, contents.length, {
            index: 1,
            doc: second.doc,
            overlayer: makeOverlayerMock().overlayer,
        });
        view.dispatchEvent(new CustomEvent("load", { detail: { doc: second.doc, index: 1 } }));
        expect(second.doc.documentElement.style.getPropertyValue("touch-action")).toBe("none");
        expect(second.doc.body.style.getPropertyValue("touch-action")).toBe("none");
        await nextFrame();
        await nextFrame();
        expect(first.doc.documentElement.style.getPropertyValue("touch-action")).toBe("manipulation");
        expect(first.doc.body.style.getPropertyValue("touch-action")).toBe("pan-y");
        expect(first.doc.body.style.getPropertyValue("user-select")).toBe("text");

        // Events on the newly loaded section draw into that section.
        drawStroke(second.doc, [{ x: 10, y: 20 }, { x: 50, y: 20 }]);
        expect(onAdd).toHaveBeenCalledTimes(1);
        const annotation = onAdd.mock.calls[0][0] as Annotation;
        expect(annotation.ink).toMatchObject({ kind: "reflow", sectionIndex: 1 });

        engine.setInkDrawing({ tool: "none" });
        expect(second.doc.documentElement.style.getPropertyValue("touch-action")).toBe("");
        expect(second.doc.body.style.getPropertyValue("touch-action")).toBe("pan-y");
        dispatchPointer(second.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 9, buttons: 1 });
        dispatchPointer(second.doc, "pointermove", { clientX: 70, clientY: 20, pointerId: 9, buttons: 1 });
        dispatchPointer(second.doc, "pointerup", { clientX: 70, clientY: 20, pointerId: 9, buttons: 0 });
        expect(onAdd).toHaveBeenCalledTimes(1);
    });

    it("cancels an active stroke on navigation, resize, zoom, layout/flow changes and mode exit", () => {
        const triggers: Array<{ name: string; trigger: (engine: FoliateEngine) => void }> = [
            { name: "next", trigger: (engine) => { void engine.next(); } },
            { name: "goTo", trigger: (engine) => { void engine.goTo("epubcfi(/6/4!/4/2)"); } },
            { name: "resize", trigger: () => { window.dispatchEvent(new Event("resize")); } },
            { name: "zoom", trigger: (engine) => { engine.setZoomLevel(1.5); } },
            { name: "apply-theme-zoom", trigger: (engine) => { engine.applyTheme({ zoom: 150 }); } },
            { name: "flow", trigger: (engine) => { engine.setFlow("scroll"); } },
            { name: "layout", trigger: (engine) => { engine.setLayout("double"); } },
            { name: "mode-exit", trigger: (engine) => { engine.setInkDrawing({ tool: "none" }); } },
        ];

        for (const testCase of triggers) {
            const onAdd = vi.fn();
            const { engine, section } = makeHarness();
            engine.setInkDrawing({ tool: "pen", bookId: "book-1", onAdd });
            dispatchPointer(section.doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 1, buttons: 1 });
            dispatchPointer(section.doc, "pointermove", { clientX: 30, clientY: 30, pointerId: 1, buttons: 1 });
            testCase.trigger(engine);
            dispatchPointer(section.doc, "pointerup", { clientX: 30, clientY: 30, pointerId: 1, buttons: 0 });
            expect(onAdd, testCase.name).not.toHaveBeenCalled();
            expect(engine.getInkAnnotations(), testCase.name).toEqual([]);
            engines.pop()?.destroy();
        }
    });
});

describe("reflowable eraser", () => {
    it("removes whole touched ink strokes, preserves other ink and text annotations, and supports drag capture", async () => {
        const onRemove = vi.fn();
        const section = makeSectionDoc({
            index: 0,
            rootRect: { left: 0, top: 0, width: 400, height: 800 },
        });
        const { engine, view, mock } = makeHarness({ section });
        const stroke1 = strokeAnnotation("stroke-1", 0, [
            { kind: "section", fx: 0.1, fy: 0.125 },
            { kind: "section", fx: 0.4, fy: 0.125 },
        ]);
        const stroke2 = strokeAnnotation("stroke-2", 0, [
            { kind: "section", fx: 0.1, fy: 0.25 },
            { kind: "section", fx: 0.4, fy: 0.25 },
        ]);
        const text: Annotation = {
            id: "text-1",
            bookId: "book-1",
            type: "highlight",
            location: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            selectedText: "Hello",
            color: "yellow",
            createdAt: new Date(2026, 0, 1),
        };
        await engine.loadAnnotations([stroke1, stroke2, text]);
        expect(mock.strokes.has("stroke-1")).toBe(true);
        expect(mock.strokes.has("stroke-2")).toBe(true);

        const capture = vi.fn();
        const release = vi.fn();
        Object.assign(section.doc.documentElement, { setPointerCapture: capture, releasePointerCapture: release });
        engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onRemove });

        // Stroke 1 points are at y=100; stroke 2 at y=200.
        dispatchPointer(section.doc, "pointerdown", { clientX: 50, clientY: 100, pointerId: 3, buttons: 1 });
        expect(capture).toHaveBeenCalledWith(3);
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove.mock.calls[0][0].id).toBe("stroke-1");
        expect(mock.removeInk).toHaveBeenCalledWith("stroke-1");
        expect(mock.strokes.has("stroke-1")).toBe(false);
        expect(mock.strokes.has("stroke-2")).toBe(true);
        expect(engine.getInkAnnotations().map((entry) => entry.id)).toEqual(["stroke-2"]);
        expect(view.deleteAnnotation).not.toHaveBeenCalled();
        expect(engine.getAnnotations().map((entry) => entry.id)).toEqual(["text-1"]);

        // Leaving the surface does not cancel an eraser drag; pointer capture
        // keeps removing strokes as the pointer moves over them.
        const leave = new Event("pointerleave", { cancelable: true });
        Object.defineProperty(leave, "pointerId", { value: 3 });
        section.doc.documentElement.dispatchEvent(leave);
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 200, pointerId: 3, buttons: 1 });
        expect(onRemove).toHaveBeenCalledTimes(2);
        expect(onRemove.mock.calls[1][0].id).toBe("stroke-2");
        expect(mock.strokes.size).toBe(0);
        expect(engine.getInkAnnotations()).toEqual([]);

        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 200, pointerId: 3, buttons: 0 });
        expect(release).toHaveBeenCalledWith(3);

        // Eraser never creates ink strokes, even over blank content.
        dispatchPointer(section.doc, "pointerdown", { clientX: 350, clientY: 700, pointerId: 8, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 360, clientY: 700, pointerId: 8, buttons: 1 });
        dispatchPointer(section.doc, "pointerup", { clientX: 360, clientY: 700, pointerId: 8, buttons: 0 });
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(onRemove).toHaveBeenCalledTimes(2);
    });

    it("recovers an eraser gesture when pointerup is missed outside the document or capture is unavailable, and cancels on a second pointer", async () => {
        const onRemove = vi.fn();
        const section = makeSectionDoc({ index: 0, rootRect: { left: 0, top: 0, width: 400, height: 800 } });
        const { engine, mock } = makeHarness({ section });
        const stroke1 = strokeAnnotation("stroke-1", 0, [
            { kind: "section", fx: 0.1, fy: 0.125 },
            { kind: "section", fx: 0.4, fy: 0.125 },
        ]);
        const stroke2 = strokeAnnotation("stroke-2", 0, [
            { kind: "section", fx: 0.1, fy: 0.25 },
            { kind: "section", fx: 0.4, fy: 0.25 },
        ]);
        const stroke3 = strokeAnnotation("stroke-3", 0, [
            { kind: "section", fx: 0.1, fy: 0.375 },
            { kind: "section", fx: 0.4, fy: 0.375 },
        ]);
        await engine.loadAnnotations([stroke1, stroke2, stroke3]);
        // No setPointerCapture on the section document: capture is unavailable.
        engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onRemove });

        // Eraser drag starts on blank content; pointerup arrives on the parent
        // document instead of the section document.
        dispatchPointer(section.doc, "pointerdown", { clientX: 50, clientY: 700, pointerId: 1, buttons: 1 });
        dispatchPointer(document, "pointerup", { clientX: 50, clientY: 700, pointerId: 1, button: 0, buttons: 0 });
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 100, pointerId: 1, buttons: 1 });
        expect(onRemove).not.toHaveBeenCalled();
        expect(mock.strokes.has("stroke-1")).toBe(true);

        // Without capture, leaving the section surface also ends the eraser
        // gesture instead of leaving it stuck on the old pointer id.
        dispatchPointer(section.doc, "pointerdown", { clientX: 50, clientY: 700, pointerId: 2, buttons: 1 });
        const leave = new Event("pointerleave", { cancelable: true });
        Object.defineProperty(leave, "pointerId", { value: 2 });
        section.doc.documentElement.dispatchEvent(leave);
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 100, pointerId: 2, buttons: 1 });
        expect(onRemove).not.toHaveBeenCalled();

        // A second pointer during an active eraser gesture cancels it without
        // erasing or stopping the incoming pointer event.
        dispatchPointer(section.doc, "pointerdown", { clientX: 50, clientY: 250, pointerId: 3, buttons: 1 });
        const secondPointer = dispatchPointer(section.doc, "pointerdown", {
            clientX: 50,
            clientY: 200,
            pointerId: 4,
            buttons: 1,
        });
        expect(secondPointer.defaultPrevented).toBe(false);
        expect(onRemove).not.toHaveBeenCalled();
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 200, pointerId: 4, buttons: 1 });
        dispatchPointer(section.doc, "pointermove", { clientX: 50, clientY: 200, pointerId: 3, buttons: 1 });
        expect(onRemove).not.toHaveBeenCalled();
        expect(mock.strokes.has("stroke-1")).toBe(true);
        expect(mock.strokes.has("stroke-2")).toBe(true);
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 200, pointerId: 4, button: 0, buttons: 0 });
        dispatchPointer(section.doc, "pointerup", { clientX: 50, clientY: 200, pointerId: 3, button: 0, buttons: 0 });

        // The next eraser gesture works normally afterwards.
        dispatchPointer(section.doc, "pointerdown", { clientX: 50, clientY: 200, pointerId: 5, buttons: 1 });
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove.mock.calls[0][0].id).toBe("stroke-2");
        expect(mock.strokes.has("stroke-2")).toBe(false);
    });

    it("erases a stroke when the eraser polyline crosses it mid-drag", async () => {
        const onRemove = vi.fn();
        const section = makeSectionDoc({ index: 0, rootRect: { left: 0, top: 0, width: 400, height: 800 } });
        const { engine, mock } = makeHarness({ section });
        const stroke = strokeAnnotation("stroke-1", 0, [
            { kind: "section", fx: 0.1, fy: 0.5 },
            { kind: "section", fx: 0.9, fy: 0.5 },
        ]);
        await engine.addInkAnnotation(stroke);
        engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onRemove });

        dispatchPointer(section.doc, "pointerdown", { clientX: 200, clientY: 50, pointerId: 2, buttons: 1 });
        expect(onRemove).not.toHaveBeenCalled();
        dispatchPointer(section.doc, "pointermove", { clientX: 200, clientY: 750, pointerId: 2, buttons: 1 });
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove.mock.calls[0][0].id).toBe("stroke-1");
        dispatchPointer(section.doc, "pointerup", { clientX: 200, clientY: 750, pointerId: 2, buttons: 0 });
        expect(mock.strokes.size).toBe(0);
    });

    it("erases loaded reflow highlight records synchronously without redraw, view deletion, search, or removeHighlight", async () => {
        const section = makeSectionDoc({ index: 0 });
        const { engine, view, mock } = makeHarness({ section });
        const location = "epubcfi(/6/2!/4/2)";
        const highlight: Annotation = {
            id: "hl-1",
            bookId: "book-1",
            type: "highlight",
            location,
            selectedText: "Hello reflow world",
            color: "yellow",
            createdAt: new Date(2026, 0, 1),
        };
        const noteBearing: Annotation = {
            id: "hl-2",
            bookId: "book-1",
            type: "highlight",
            location,
            selectedText: "Hello reflow world",
            noteContent: "A note",
            color: "yellow",
            createdAt: new Date(2026, 0, 2),
        };
        await engine.loadAnnotations([highlight, noteBearing]);
        expect(engine.getAnnotations().map((annotation) => annotation.id)).toEqual(["hl-1", "hl-2"]);
        mock.redraw.mockClear();
        view.addAnnotation.mockClear();
        view.deleteAnnotation.mockClear();
        const removeHighlight = vi.spyOn(engine, "removeHighlight");
        const locationDelete = vi.spyOn((engine as any).annotationLocations, "delete");
        mock.hitTestPath.mockReturnValue([location]);
        const points = [{ x: 10, y: 20 }];

        const result = engine.eraseReflowHighlights({
            doc: section.doc,
            sectionIndex: 0,
            points,
        });

        expect(Array.isArray(result)).toBe(true);
        expect(result.map((annotation) => annotation.id)).toEqual(["hl-1", "hl-2"]);
        expect(engine.getAnnotations()).toEqual([]);
        expect(locationDelete).toHaveBeenCalledWith(location);
        expect((engine as any).annotationLocations.has(location)).toBe(false);
        expect(mock.remove).toHaveBeenCalledWith(location);
        expect(mock.hitTestPath).toHaveBeenCalledWith(points, 4);
        expect(mock.redraw).not.toHaveBeenCalled();
        expect(view.addAnnotation).not.toHaveBeenCalled();
        expect(view.deleteAnnotation).not.toHaveBeenCalled();
        expect(removeHighlight).not.toHaveBeenCalled();
        expect(view.search).not.toHaveBeenCalled();
    });
});

interface InkHarnessProps {
    engine: FoliateEngine;
    docId: string;
    onApi?: (api: { controller: ReturnType<typeof useReaderAnnotationController> }) => void;
}

function InkHarness({ engine, docId, onApi }: InkHarnessProps) {
    const annotations = useActiveDocumentAnnotations(docId);
    const engineRef = useRef<InkEngineHandle | null>(engine);
    engineRef.current = engine;
    useInkEngineSync({ activeDocId: docId, annotations, enabled: true, engineRef });
    const addAnnotation = useLibraryStore((state) => state.addAnnotation);
    const removeAnnotation = useLibraryStore((state) => state.removeAnnotation);
    const restoreAnnotation = useLibraryStore((state) => state.restoreAnnotation);
    const actions = useMemo(() => ({
        addAnnotation: (annotation: Annotation) => addAnnotation(annotation),
        restoreAnnotation: (annotation: Annotation) => restoreAnnotation(annotation),
        removeAnnotation: (id: string) => removeAnnotation(id),
    }), [addAnnotation, removeAnnotation, restoreAnnotation]);
    const controller = useReaderAnnotationController({ actions });

    useEffect(() => {
        engine.setInkDrawing({
            tool: "pen",
            color: "blue",
            widthLevel: 2,
            bookId: docId,
            onAdd: (annotation) => {
                addAnnotation(annotation);
                controller.pushOperation({ kind: "add", annotation });
            },
            onRemove: (annotation) => {
                controller.pushOperation({ kind: "remove", annotation });
                removeAnnotation(annotation.id);
            },
        });
    }, [addAnnotation, controller.pushOperation, docId, engine, removeAnnotation]);

    useEffect(() => {
        onApi?.({ controller });
    }, [controller, onApi]);

    return (
        <>
            <button type="button" data-undo onClick={() => controller.undo()}>Undo</button>
            <button type="button" data-redo onClick={() => controller.redo()}>Redo</button>
        </>
    );
}

describe("reflowable ink history, RSS and browser behavior", () => {
    it("undoes and redoes drawn and erased strokes through the store and engine", () => {
        const section = makeSectionDoc({ index: 0, paragraphRect: { left: 0, top: 0, width: 300, height: 120 } });
        const { engine, mock } = makeHarness({ section });
        act(() => {
            root?.render(<InkHarness engine={engine} docId="book-1" />);
        });

        act(() => {
            drawStroke(section.doc, [{ x: 10, y: 20 }, { x: 50, y: 20 }]);
        });
        const added = useLibraryStore.getState().annotations;
        expect(added).toHaveLength(1);
        const annotationId = added[0].id;
        expect(added[0].bookId).toBe("book-1");
        expect(added[0].selectedText).toBe(INK_PLACEHOLDER_TEXT);
        expect(added[0].ink).toMatchObject({ version: 2, kind: "reflow", sectionIndex: 0 });
        expect(engine.getInkAnnotations().map((entry) => entry.id)).toEqual([annotationId]);
        expect(mock.strokes.has(annotationId)).toBe(true);

        act(() => {
            document.querySelector<HTMLButtonElement>("[data-undo]")?.click();
        });
        expect(useLibraryStore.getState().annotations).toEqual([]);
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(mock.strokes.has(annotationId)).toBe(false);

        act(() => {
            document.querySelector<HTMLButtonElement>("[data-redo]")?.click();
        });
        expect(useLibraryStore.getState().annotations.map((entry) => entry.id)).toEqual([annotationId]);
        expect(engine.getInkAnnotations().map((entry) => entry.id)).toEqual([annotationId]);
        expect(mock.strokes.has(annotationId)).toBe(true);

        // Erase the restored stroke, then undo the erase.
        engine.setInkDrawing({ tool: "eraser" });
        act(() => {
            dispatchPointer(section.doc, "pointerdown", { clientX: 30, clientY: 20, pointerId: 1, buttons: 1 });
            dispatchPointer(section.doc, "pointerup", { clientX: 30, clientY: 20, pointerId: 1, buttons: 0 });
        });
        expect(useLibraryStore.getState().annotations).toEqual([]);
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(mock.strokes.has(annotationId)).toBe(false);

        act(() => {
            document.querySelector<HTMLButtonElement>("[data-undo]")?.click();
        });
        expect(useLibraryStore.getState().annotations.map((entry) => entry.id)).toEqual([annotationId]);
        expect(engine.getInkAnnotations().map((entry) => entry.id)).toEqual([annotationId]);
        expect(mock.strokes.has(annotationId)).toBe(true);
    });

    it("preserves a freshly drawn stroke through the store roundtrip when its block CFI cannot be re-resolved", () => {
        const section = makeSectionDoc({
            index: 0,
            paragraphRect: { left: 0, top: 0, width: 300, height: 120 },
        });
        const { engine, mock } = makeHarness({
            section,
            getCFI: () => "unresolved-block-cfi",
        });
        act(() => {
            root?.render(<InkHarness engine={engine} docId="book-1" />);
        });

        act(() => {
            drawStroke(section.doc, [{ x: 10, y: 20 }, { x: 50, y: 20 }]);
        });
        const stored = useLibraryStore.getState().annotations;
        expect(stored).toHaveLength(1);
        const annotation = stored[0];
        expect((annotation.ink as InkReflowPayloadV2).points[0]).toMatchObject({
            kind: "block",
            locator: "unresolved-block-cfi",
        });
        // The reactive add synced the same annotation back into the engine;
        // its seeded current-layout points must not be dropped/re-resolved.
        expect(engine.getInkAnnotations().map((entry) => entry.id)).toEqual([annotation.id]);
        expect(mock.strokes.has(annotation.id)).toBe(true);
        expect(mock.removeInk.mock.calls.some(([key]) => key === annotation.id)).toBe(false);
        const addCallsForAnnotation = mock.addInk.mock.calls.filter(([key]) => key === annotation.id);
        expect(addCallsForAnnotation).toHaveLength(1);
    });

    it("forwards ink undo/redo and Escape from a focused section iframe", () => {
        const onInkShortcut = vi.fn((_action: "undo" | "redo") => true);
        const onInkEscape = vi.fn(() => true);
        const section = makeSectionDoc({ index: 0 });
        const { engine, view } = makeHarness({
            section,
            setupListeners: true,
            onInkShortcut,
            onInkEscape,
        });
        view.dispatchEvent(new CustomEvent("load", { detail: { doc: section.doc, index: 0 } }));

        const dispatchKey = (target: EventTarget, init: KeyboardEventInit) => {
            const event = new KeyboardEvent("keydown", {
                bubbles: true,
                cancelable: true,
                ...init,
            });
            target.dispatchEvent(event);
            return event;
        };

        const undo = dispatchKey(section.doc.body, { key: "z", ctrlKey: true });
        expect(onInkShortcut).toHaveBeenLastCalledWith("undo");
        expect(undo.defaultPrevented).toBe(true);

        const redoShift = dispatchKey(section.doc.body, { key: "Z", ctrlKey: true, shiftKey: true });
        expect(onInkShortcut).toHaveBeenLastCalledWith("redo");
        expect(redoShift.defaultPrevented).toBe(true);

        const redoCtrlY = dispatchKey(section.doc.body, { key: "y", ctrlKey: true });
        expect(onInkShortcut).toHaveBeenLastCalledWith("redo");
        expect(redoCtrlY.defaultPrevented).toBe(true);

        const undoMeta = dispatchKey(section.doc.body, { key: "z", metaKey: true });
        expect(onInkShortcut).toHaveBeenLastCalledWith("undo");
        expect(undoMeta.defaultPrevented).toBe(true);

        const escape = dispatchKey(section.doc.body, { key: "Escape" });
        expect(onInkEscape).toHaveBeenCalledTimes(1);
        expect(escape.defaultPrevented).toBe(true);

        // Inputs and contenteditable fields keep the browser's own shortcuts.
        onInkShortcut.mockClear();
        onInkEscape.mockClear();
        const input = section.doc.createElement("input");
        section.doc.body.appendChild(input);
        const inputUndo = dispatchKey(input, { key: "z", ctrlKey: true });
        const inputEscape = dispatchKey(input, { key: "Escape" });
        expect(onInkShortcut).not.toHaveBeenCalled();
        expect(onInkEscape).not.toHaveBeenCalled();
        expect(inputUndo.defaultPrevented).toBe(false);
        expect(inputEscape.defaultPrevented).toBe(false);

        const editable = section.doc.createElement("div");
        editable.setAttribute("contenteditable", "true");
        section.doc.body.appendChild(editable);
        const editableUndo = dispatchKey(editable, { key: "z", ctrlKey: true });
        expect(onInkShortcut).not.toHaveBeenCalled();
        expect(editableUndo.defaultPrevented).toBe(false);

        // When the callback reports nothing to do, the event is left alone.
        onInkShortcut.mockImplementation(() => false);
        const unhandled = dispatchKey(section.doc.body, { key: "z", ctrlKey: true });
        expect(onInkShortcut).toHaveBeenCalledTimes(1);
        expect(unhandled.defaultPrevented).toBe(false);
    });

    it("saves, reopens, jumps to and deletes RSS article ink using rss:{articleId}", async () => {
        const section = makeSectionDoc({ index: 0, paragraphRect: { left: 0, top: 0, width: 300, height: 120 } });
        const first = makeHarness({ section });
        first.engine.setInkDrawing({ tool: "pen", color: "green", widthLevel: 1, bookId: "rss:article-1" });
        drawStroke(section.doc, [{ x: 10, y: 20 }, { x: 60, y: 20 }]);
        const stored = first.engine.getInkAnnotations();
        expect(stored).toHaveLength(1);
        const annotation = stored[0];
        expect(annotation.bookId).toBe("rss:article-1");
        expect(annotation.location).toBe("epubcfi(/6/2!/4/2)");
        expect(annotation.ink).toMatchObject({
            version: 2,
            kind: "reflow",
            color: "green",
            widthLevel: 1,
            sectionIndex: 0,
        });
        first.engine.destroy();
        engines.splice(engines.indexOf(first.engine), 1);

        // Reopen the synthetic RSS EPUB with the saved annotation.
        const reopened = makeHarness({ section });
        await reopened.engine.loadAnnotations([annotation]);
        expect(reopened.mock.addInk).toHaveBeenCalledWith(
            annotation.id,
            [{ x: 10.00008, y: 19.99998 }, { x: 59.99994, y: 19.99998 }],
            getHighlightSolidColor("green"),
            1.5,
        );

        await reopened.engine.goToInkAnnotation(annotation);
        expect(reopened.view.goTo).toHaveBeenCalledWith("epubcfi(/6/2!/4/2)");
        expect(reopened.view.search).not.toHaveBeenCalled();

        await reopened.engine.removeInkAnnotation(annotation.id);
        expect(reopened.mock.removeInk).toHaveBeenCalledWith(annotation.id);
        expect(reopened.engine.getInkAnnotations()).toEqual([]);

        // Ink-tab style live update on the open RSS article through the store slice.
        function RssLiveHarness() {
            const annotations = useActiveDocumentAnnotations("rss:article-1");
            const engineRef = useRef<InkEngineHandle | null>(reopened.engine);
            engineRef.current = reopened.engine;
            useInkEngineSync({
                activeDocId: "rss:article-1",
                annotations,
                enabled: true,
                engineRef,
            });
            return null;
        }
        act(() => {
            root?.render(<RssLiveHarness />);
        });
        act(() => {
            useLibraryStore.getState().addAnnotation(annotation);
        });
        expect(reopened.engine.getInkAnnotations().map((entry) => entry.id)).toEqual([annotation.id]);
        expect(reopened.mock.strokes.has(annotation.id)).toBe(true);
        act(() => {
            useLibraryStore.getState().removeAnnotation(annotation.id);
        });
        expect(reopened.engine.getInkAnnotations()).toEqual([]);
        expect(reopened.mock.strokes.has(annotation.id)).toBe(false);
    });

    it("restores reflow ink from browser persistence after a simulated reload without Tauri calls", async () => {
        const originalState = useLibraryStore.getState();
        const originalOptions = useLibraryStore.persist.getOptions();
        let stored: unknown = null;
        useLibraryStore.persist.setOptions({
            storage: {
                getItem: () => stored as never,
                setItem: (_name, value) => {
                    stored = JSON.parse(JSON.stringify(value));
                },
                removeItem: () => {
                    stored = null;
                },
            },
        });
        try {
            useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
            const annotation = buildReflowInkAnnotation({
                bookId: "book-1",
                sectionIndex: 0,
                color: "purple",
                widthLevel: 3,
                points: [
                    { kind: "section", fx: 0.1, fy: 0.2 },
                    { kind: "section", fx: 0.3, fy: 0.4 },
                ],
                id: "persisted-ink",
                createdAt: new Date(2026, 11, 15, 12, 0, 0),
            })!;
            useLibraryStore.getState().addAnnotation(annotation);
            await new Promise((resolve) => setTimeout(resolve, 0));
            const persisted = stored as { state: { annotations: Annotation[] } } | null;
            expect(persisted?.state.annotations.map((entry) => entry.id)).toContain("persisted-ink");
            const serialized = JSON.parse(JSON.stringify(persisted));

            // Simulate a fresh browser session loading the persisted store.
            useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
            stored = serialized;
            await useLibraryStore.persist.rehydrate();
            const restored = useLibraryStore.getState().annotations.find((entry) => entry.id === "persisted-ink");
            expect(restored).toBeTruthy();
            expect(restored?.bookId).toBe("book-1");
            expect(restored?.ink).toMatchObject({
                version: 1,
                kind: "reflow",
                color: "purple",
                widthLevel: 3,
                sectionIndex: 0,
                points: [
                    { kind: "section", fx: 0.1, fy: 0.2 },
                    { kind: "section", fx: 0.3, fy: 0.4 },
                ],
            });

            // Re-render the restored stroke in the engine after reload.
            const section = makeSectionDoc({ index: 0, rootRect: { left: 0, top: 0, width: 400, height: 800 } });
            const { engine, mock } = makeHarness({ section });
            await engine.loadAnnotations([restored!]);
            expect(mock.addInk).toHaveBeenCalledWith(
                "persisted-ink",
                [{ x: 40, y: 160 }, { x: 120, y: 320 }],
                getHighlightSolidColor("purple"),
                5,
            );
            expect(ipcCalls).toEqual([]);
        } finally {
            useLibraryStore.persist.setOptions({
                storage: originalOptions.storage,
                partialize: originalOptions.partialize,
                version: originalOptions.version,
                migrate: originalOptions.migrate,
                name: originalOptions.name,
                onRehydrateStorage: originalOptions.onRehydrateStorage,
            });
            useLibraryStore.setState(originalState);
            stored = null;
        }
    });

    it("restores v2 reflow ink from browser persistence after a simulated reload without Tauri calls", async () => {
        const originalState = useLibraryStore.getState();
        const originalOptions = useLibraryStore.persist.getOptions();
        let stored: unknown = null;
        useLibraryStore.persist.setOptions({
            storage: {
                getItem: () => stored as never,
                setItem: (_name, value) => {
                    stored = JSON.parse(JSON.stringify(value));
                },
                removeItem: () => {
                    stored = null;
                },
            },
        });
        try {
            useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
            const section = makeSectionDoc({
                index: 0,
                html: "<p>Hello reflow world</p><img id='pic'>",
                paragraphRect: { left: 0, top: 0, width: 300, height: 120 },
            });
            const img = section.doc.getElementById("pic")!;
            mockElementRect(img, { left: 20, top: 100, width: 200, height: 80 });
            const annotation = buildReflowInkAnnotationV2({
                bookId: "book-1",
                sectionIndex: 0,
                color: "green",
                widthLevel: 2,
                points: [
                    { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 0.5, dyEm: 1 },
                    { kind: "box", locator: "epubcfi(/6/2!/4/4)", fx: 0.25, fy: 0.5 },
                ],
                id: "persisted-ink-v2",
                createdAt: new Date(2026, 11, 15, 12, 0, 0),
            })!;
            expect(annotation.ink).toMatchObject({
                version: 2,
                kind: "reflow",
                color: "green",
                widthLevel: 2,
                sectionIndex: 0,
            });
            useLibraryStore.getState().addAnnotation(annotation);
            await new Promise((resolve) => setTimeout(resolve, 0));
            const persisted = stored as { state: { annotations: Annotation[] } } | null;
            expect(persisted?.state.annotations.map((entry) => entry.id)).toContain("persisted-ink-v2");
            const serialized = JSON.parse(JSON.stringify(persisted));

            // Simulate a fresh browser session loading the persisted store.
            useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
            stored = serialized;
            await useLibraryStore.persist.rehydrate();
            const restored = useLibraryStore.getState().annotations.find(
                (entry) => entry.id === "persisted-ink-v2",
            );
            expect(restored).toBeTruthy();
            expect(restored?.bookId).toBe("book-1");
            expect(restored?.location).toBe("epubcfi(/6/2!/4/2)");
            expect(restored?.ink).toEqual(annotation.ink);

            // Re-render the restored v2 stroke in the engine after reload.
            const { engine, mock } = makeHarness({
                section,
                resolveNavigation: (target: string) => {
                    if (target === "epubcfi(/6/2!/4/2)") {
                        return { index: 0, anchor: () => section.paragraph };
                    }
                    if (target === "epubcfi(/6/2!/4/4)") {
                        return { index: 0, anchor: () => img };
                    }
                    return undefined;
                },
            });
            await engine.loadAnnotations([restored!]);
            expect(mock.addInk).toHaveBeenCalledWith(
                "persisted-ink-v2",
                [{ x: 9, y: 18 }, { x: 70, y: 140 }],
                getHighlightSolidColor("green"),
                3,
            );
            expect(ipcCalls).toEqual([]);
        } finally {
            useLibraryStore.persist.setOptions({
                storage: originalOptions.storage,
                partialize: originalOptions.partialize,
                version: originalOptions.version,
                migrate: originalOptions.migrate,
                name: originalOptions.name,
                onRehydrateStorage: originalOptions.onRehydrateStorage,
            });
            useLibraryStore.setState(originalState);
            stored = null;
        }
    });

    it("uses no Tauri invoke commands while drawing, erasing and undoing in browser mode", () => {
        const section = makeSectionDoc({ index: 0, paragraphRect: { left: 0, top: 0, width: 300, height: 120 } });
        const { engine } = makeHarness({ section });
        act(() => {
            root?.render(<InkHarness engine={engine} docId="book-1" />);
        });
        act(() => {
            drawStroke(section.doc, [{ x: 10, y: 20 }, { x: 50, y: 20 }]);
        });
        engine.setInkDrawing({ tool: "eraser" });
        act(() => {
            dispatchPointer(section.doc, "pointerdown", { clientX: 30, clientY: 20, pointerId: 1, buttons: 1 });
            dispatchPointer(section.doc, "pointerup", { clientX: 30, clientY: 20, pointerId: 1, buttons: 0 });
        });
        act(() => {
            document.querySelector<HTMLButtonElement>("[data-undo]")?.click();
        });
        expect(ipcCalls).toEqual([]);
    });
});

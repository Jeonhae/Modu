// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PDFAnnotationLayer } from "../src/features/reader/components/PDFAnnotationLayer";
import { getHighlightSolidColor } from "../src/core/lib/design-tokens";
import { INK_WIDTH_VALUES } from "../src/core/lib/ink-annotation";
import { viewRotation } from "../src/features/reader/engines/pdf-rotation";
import { groupPdfAnnotationsByPage } from "../src/features/reader/lib/pdf-annotation-pages";
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
import type { Annotation, HighlightColor, InkPagePayload } from "../src/core/types";

// @ts-expect-error React 19 act environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Root[] = [];
const ORIGINAL_GET_CONTEXT = HTMLCanvasElement.prototype.getContext;
const ORIGINAL_RESIZE_OBSERVER = globalThis.ResizeObserver;

const fakeContext = {
    canvas: { width: 0, height: 0 },
    lineWidth: 0,
    lineCap: "butt",
    lineJoin: "miter",
    strokeStyle: "",
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
};

beforeEach(() => {
    fakeContext.clearRect.mockClear();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => fakeContext) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
    while (mounted.length) {
        const root = mounted.pop()!;
        act(() => { root.unmount(); });
    }
    document.body.innerHTML = "";
    HTMLCanvasElement.prototype.getContext = ORIGINAL_GET_CONTEXT;
    if (ORIGINAL_RESIZE_OBSERVER === undefined) {
        delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    }
});

interface LayerHarnessOptions {
    pageNumber?: number;
    annotations?: Annotation[];
    mode?: "none" | "highlight" | "pen" | "text" | "erase";
    scale?: number;
    rotation?: number;
    pageRotate?: number;
    pageWidth?: number;
    pageHeight?: number;
    penColor?: HighlightColor;
    penWidth?: number;
    highlightColor?: HighlightColor;
}

function annotation(partial: Partial<Annotation> & Pick<Annotation, "id" | "type" | "location" | "createdAt">): Annotation {
    return {
        bookId: "book-1",
        referenceId: "book-1",
        ...partial,
    };
}

function inkAnnotation(points: Array<{ x: number; y: number }>, overrides: Partial<Annotation> = {}): Annotation {
    const ink: InkPagePayload = {
        version: 1,
        kind: "page",
        color: "blue",
        widthLevel: 2,
        pageNumber: overrides.pageNumber ?? 1,
        points,
    };
    return annotation({
        id: "ink-1",
        type: "note",
        location: "pdf:page:1",
        pageNumber: 1,
        pdfAnnotationType: "drawing",
        drawingData: JSON.stringify([{ x: 10, y: 10 }, { x: 20, y: 20 }]),
        selectedText: "Freehand annotation",
        color: "blue",
        strokeWidth: INK_WIDTH_VALUES[2],
        ink,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        ...overrides,
    });
}

function renderLayer(options: LayerHarnessOptions = {}) {
    const onAnnotationAdd = vi.fn();
    const onAnnotationChange = vi.fn();
    const onAnnotationRemove = vi.fn();
    const props = {
        pageNumber: options.pageNumber ?? 1,
        annotations: options.annotations ?? [],
        mode: options.mode ?? "pen",
        scale: options.scale ?? 1,
        rotation: options.rotation ?? 0,
        pageRotate: options.pageRotate ?? 0,
        pageWidth: options.pageWidth ?? 600,
        pageHeight: options.pageHeight ?? 800,
        highlightColor: options.highlightColor ?? "yellow",
        penColor: options.penColor ?? "blue",
        penWidth: options.penWidth ?? INK_WIDTH_VALUES[2],
        onAnnotationAdd,
        onAnnotationChange,
        onAnnotationRemove,
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push(root);
    act(() => { root.render(<PDFAnnotationLayer {...props} />); });

    const layer = container.firstElementChild as HTMLDivElement;
    expect(layer).toBeTruthy();

    const totalRotation = viewRotation({ rotate: props.pageRotate }, props.rotation);
    const swap = totalRotation === 90 || totalRotation === 270;
    const localWidth = swap ? props.pageHeight : props.pageWidth;
    const localHeight = swap ? props.pageWidth : props.pageHeight;
    const rect = {
        left: 100,
        top: 50,
        x: 100,
        y: 50,
        width: localWidth * props.scale,
        height: localHeight * props.scale,
        right: 100 + localWidth * props.scale,
        bottom: 50 + localHeight * props.scale,
        toJSON: () => ({}),
    };
    layer.getBoundingClientRect = () => rect as DOMRect;
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    layer.setPointerCapture = setPointerCapture;
    layer.releasePointerCapture = releasePointerCapture;

    const toClient = (localX: number, localY: number) => ({
        clientX: rect.left + localX * props.scale,
        clientY: rect.top + localY * props.scale,
    });

    const rerender = (next: Partial<LayerHarnessOptions>) => {
        Object.assign(props, {
            ...(next.pageNumber !== undefined ? { pageNumber: next.pageNumber } : {}),
            ...(next.annotations !== undefined ? { annotations: next.annotations } : {}),
            ...(next.mode !== undefined ? { mode: next.mode } : {}),
            ...(next.scale !== undefined ? { scale: next.scale } : {}),
            ...(next.rotation !== undefined ? { rotation: next.rotation } : {}),
            ...(next.pageRotate !== undefined ? { pageRotate: next.pageRotate } : {}),
            ...(next.pageWidth !== undefined ? { pageWidth: next.pageWidth } : {}),
            ...(next.pageHeight !== undefined ? { pageHeight: next.pageHeight } : {}),
            ...(next.penColor !== undefined ? { penColor: next.penColor } : {}),
            ...(next.penWidth !== undefined ? { penWidth: next.penWidth } : {}),
        });
        act(() => { root.render(<PDFAnnotationLayer {...props} />); });
    };

    return {
        container,
        layer,
        props,
        root,
        toClient,
        setPointerCapture,
        releasePointerCapture,
        onAnnotationAdd,
        onAnnotationChange,
        onAnnotationRemove,
        rerender,
    };
}

function dispatchPointer(
    target: Element,
    type: string,
    init: {
        clientX?: number;
        clientY?: number;
        button?: number;
        buttons?: number;
        pointerId?: number;
        pointerType?: string;
        relatedTarget?: EventTarget | null;
    } = {},
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        clientX: { value: init.clientX ?? 0 },
        clientY: { value: init.clientY ?? 0 },
        button: { value: init.button ?? 0 },
        buttons: { value: init.buttons ?? 0 },
        pointerId: { value: init.pointerId ?? 1 },
        pointerType: { value: init.pointerType ?? "mouse" },
        relatedTarget: { value: init.relatedTarget ?? null },
    });
    act(() => { target.dispatchEvent(event); });
    return event;
}

function pathData(container: HTMLElement): string | null {
    return container.querySelector("svg path")?.getAttribute("d") ?? null;
}

describe("PDFAnnotationLayer pen strokes", () => {
    it("dual-writes legacy drawingData and canonical page ink on pointerup", () => {
        const harness = renderLayer({
            mode: "pen",
            scale: 2,
            rotation: 90,
            pageNumber: 3,
            pageWidth: 600,
            pageHeight: 800,
            penColor: "red",
            penWidth: 3,
        });

        const start = harness.toClient(200, 150);
        const end = harness.toClient(400, 450);
        dispatchPointer(harness.layer, "pointerdown", { ...start, button: 0, buttons: 1, pointerId: 7 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 7 });
        dispatchPointer(harness.layer, "pointerup", { ...end, button: 0, buttons: 0, pointerId: 7 });

        expect(harness.setPointerCapture).toHaveBeenCalledWith(7);
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(7);
        expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);

        const added = harness.onAnnotationAdd.mock.calls[0][0] as Partial<Annotation>;
        expect(added).toMatchObject({
            type: "note",
            pdfAnnotationType: "drawing",
            pageNumber: 3,
            location: "pdf:page:3",
            selectedText: "Freehand annotation",
            color: "red",
            strokeWidth: 3,
        });
        expect(JSON.parse(added.drawingData!)).toEqual([
            { x: 200, y: 150 },
            { x: 400, y: 450 },
        ]);
        expect(added.ink).toMatchObject({
            version: 1,
            kind: "page",
            color: "red",
            widthLevel: 2,
            pageNumber: 3,
        });
        const ink = added.ink as InkPagePayload;
        expect(ink.points).toHaveLength(2);
        expect(ink.points[0].x).toBeCloseTo(0.25, 10);
        expect(ink.points[0].y).toBeCloseTo(0.75, 10);
        expect(ink.points[1].x).toBeCloseTo(0.75, 10);
        expect(ink.points[1].y).toBeCloseTo(0.5, 10);
    });

    it("writes rotation-independent canonical points across rotations", () => {
        const canonicalPoints = [
            { x: 0.25, y: 0.75 },
            { x: 0.75, y: 0.5 },
        ];
        for (const rotation of [0, 90, 180, 270] as const) {
            const harness = renderLayer({ mode: "pen", rotation, pageNumber: 1 });
            const swap = rotation === 90 || rotation === 270;
            const localWidth = swap ? 800 : 600;
            const localHeight = swap ? 600 : 800;
            // Convert canonical to local using the same viewport math the layer uses,
            // then feed the event coordinates back in.
            const display = canonicalPoints.map((point) => {
                switch (rotation) {
                    case 90: return { x: (1 - point.y) * localWidth, y: point.x * localHeight };
                    case 180: return { x: (1 - point.x) * localWidth, y: (1 - point.y) * localHeight };
                    case 270: return { x: point.y * localWidth, y: (1 - point.x) * localHeight };
                    default: return { x: point.x * localWidth, y: point.y * localHeight };
                }
            });
            const first = harness.toClient(display[0].x, display[0].y);
            const second = harness.toClient(display[1].x, display[1].y);
            dispatchPointer(harness.layer, "pointerdown", { ...first, buttons: 1, pointerId: 3 });
            dispatchPointer(harness.layer, "pointermove", { ...second, buttons: 1, pointerId: 3 });
            dispatchPointer(harness.layer, "pointerup", { ...second, buttons: 0, pointerId: 3 });

            expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);
            const ink = harness.onAnnotationAdd.mock.calls[0][0].ink as InkPagePayload;
            expect(ink.points[0].x).toBeCloseTo(canonicalPoints[0].x, 10);
            expect(ink.points[0].y).toBeCloseTo(canonicalPoints[0].y, 10);
            expect(ink.points[1].x).toBeCloseTo(canonicalPoints[1].x, 10);
            expect(ink.points[1].y).toBeCloseTo(canonicalPoints[1].y, 10);
        }
    });

    it("combines intrinsic page rotation with viewer rotation when writing ink", () => {
        const harness = renderLayer({
            mode: "pen",
            rotation: 180,
            pageRotate: 90,
            pageWidth: 600,
            pageHeight: 800,
        });
        // viewer 180 + intrinsic 90 = 270; layer viewport is 800x600.
        const start = harness.toClient(200, 150);
        const end = harness.toClient(600, 450);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 2 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 2 });
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 2 });
        const ink = harness.onAnnotationAdd.mock.calls[0][0].ink as InkPagePayload;
        // 270° display -> canonical: nx = 1 - y / 600, ny = x / 800
        expect(ink.points[0]).toEqual({ x: 0.75, y: 0.25 });
        expect(ink.points[1]).toEqual({ x: 0.25, y: 0.75 });
    });

    it("discards a 1 CSS px drag at any zoom scale", () => {
        for (const scale of [1, 2]) {
            const harness = renderLayer({ mode: "pen", scale });
            const start = harness.toClient(100, 100);
            // Scale 2: 0.5 layer-local units equals one displayed CSS pixel.
            const end = harness.toClient(100 + 1 / scale, 100);
            dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 7 });
            dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 7 });
            dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 7 });
            expect(harness.onAnnotationAdd, `scale ${scale}`).not.toHaveBeenCalled();
            expect(harness.releasePointerCapture).toHaveBeenCalledWith(7);
        }
    });

    it("simplifies dense PDF strokes, caps points at 1024 and preserves endpoints", () => {
        const harness = renderLayer({ mode: "pen", scale: 1 });
        const points = Array.from({ length: 1100 }, (_, index) => ({
            x: 20 + index * 0.5,
            y: index % 2 === 0 ? -8 : 8,
        }));
        const first = harness.toClient(points[0].x, points[0].y + 100);
        const last = harness.toClient(points.at(-1)!.x, points.at(-1)!.y + 100);
        dispatchPointer(harness.layer, "pointerdown", { ...first, buttons: 1, pointerId: 11 });
        for (const point of points.slice(1, -1)) {
            dispatchPointer(harness.layer, "pointermove", {
                ...harness.toClient(point.x, point.y + 100),
                buttons: 1,
                pointerId: 11,
            });
        }
        dispatchPointer(harness.layer, "pointermove", { ...last, buttons: 1, pointerId: 11 });
        dispatchPointer(harness.layer, "pointerup", { ...last, buttons: 0, pointerId: 11 });

        expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);
        const added = harness.onAnnotationAdd.mock.calls[0][0] as Partial<Annotation>;
        const legacyPoints = JSON.parse(added.drawingData!) as Array<{ x: number; y: number }>;
        expect(legacyPoints.length).toBeGreaterThan(1);
        expect(legacyPoints.length).toBeLessThanOrEqual(1024);
        expect(legacyPoints[0]).toEqual({ x: 20, y: 92 });
        expect(legacyPoints.at(-1)).toEqual({ x: 20 + 1099 * 0.5, y: 108 });
        const ink = added.ink as InkPagePayload;
        expect(ink.points.length).toBe(legacyPoints.length);
        expect(ink.points[0].x).toBeCloseTo(20 / 600, 5);
        expect(ink.points.at(-1)!.x).toBeCloseTo((20 + 1099 * 0.5) / 600, 5);
    });

    it("quantizes committed legacy drawing points to two decimals", () => {
        const harness = renderLayer({ mode: "pen", scale: 1, pageWidth: 600, pageHeight: 800 });
        const start = harness.toClient(100.1234, 200.5678);
        const end = harness.toClient(150.9876, 250.4321);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 13 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 13 });
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 13 });

        expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);
        const added = harness.onAnnotationAdd.mock.calls[0][0] as Partial<Annotation>;
        expect(JSON.parse(added.drawingData!)).toEqual([
            { x: 100.12, y: 200.57 },
            { x: 150.99, y: 250.43 },
        ]);
        const ink = added.ink as InkPagePayload;
        expect(ink.points[0].x).toBeCloseTo(100.12 / 600, 10);
        expect(ink.points[0].y).toBeCloseTo(200.57 / 800, 10);
        expect(ink.points[1].x).toBeCloseTo(150.99 / 600, 10);
        expect(ink.points[1].y).toBeCloseTo(250.43 / 800, 10);
    });

    it("suppresses context menus, selection and right-click strokes only in drawing modes", () => {
        for (const mode of ["pen", "erase"] as const) {
            const harness = renderLayer({ mode });
            const point = harness.toClient(100, 100);
            const rightDown = dispatchPointer(harness.layer, "pointerdown", {
                ...point,
                button: 2,
                buttons: 2,
                pointerId: 15,
            });
            expect(rightDown.defaultPrevented, `${mode} right pointerdown`).toBe(true);
            dispatchPointer(harness.layer, "pointermove", { ...point, button: 2, buttons: 2, pointerId: 15 });
            dispatchPointer(harness.layer, "pointerup", { ...point, button: 2, buttons: 0, pointerId: 15 });
            expect(harness.onAnnotationAdd, `${mode} right stroke`).not.toHaveBeenCalled();

            const menu = new Event("contextmenu", { bubbles: true, cancelable: true });
            act(() => { harness.layer.dispatchEvent(menu); });
            expect(menu.defaultPrevented, `${mode} contextmenu`).toBe(true);
            const selectStart = new Event("selectstart", { bubbles: true, cancelable: true });
            act(() => { harness.layer.dispatchEvent(selectStart); });
            expect(selectStart.defaultPrevented, `${mode} selection`).toBe(true);
            expect(harness.layer.className).toContain("select-none");

            // Left-button drawing still commits a normal stroke in the same layer.
            const start = harness.toClient(120, 120);
            const end = harness.toClient(180, 180);
            dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 16 });
            dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 16 });
            dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 16 });
            if (mode === "pen") {
                expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);
            } else {
                expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
            }
        }

        for (const mode of ["highlight", "text", "none"] as const) {
            const harness = renderLayer({ mode });
            const menu = new Event("contextmenu", { bubbles: true, cancelable: true });
            act(() => { harness.layer.dispatchEvent(menu); });
            expect(menu.defaultPrevented, `${mode} contextmenu`).toBe(false);
            expect(harness.layer.className).not.toContain("select-none");
        }
    });

    it("discards the unfinished stroke on pointercancel without adding annotation", () => {
        const harness = renderLayer({ mode: "pen", scale: 1 });
        const start = harness.toClient(100, 100);
        const end = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 5 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 5 });
        dispatchPointer(harness.layer, "pointercancel", { ...end, buttons: 0, pointerId: 5 });

        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(5);
        // A later pointerup must not commit the cancelled path.
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 5 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
        expect(fakeContext.clearRect).toHaveBeenCalled();
    });

    it("discards the unfinished stroke when the pointer leaves the layer", () => {
        const harness = renderLayer({ mode: "pen", scale: 1 });
        const start = harness.toClient(100, 100);
        const end = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 6 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 6 });
        dispatchPointer(harness.layer, "pointerout", {
            clientX: 0,
            clientY: 0,
            pointerId: 6,
            relatedTarget: document.body,
        });

        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 6 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("ignores cancel, leave and lost capture events from non-active pointers during a pen stroke", () => {
        const harness = renderLayer({ mode: "pen", scale: 1 });
        const start = harness.toClient(100, 100);
        const end = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 1 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 1 });

        dispatchPointer(harness.layer, "pointercancel", { ...end, buttons: 0, pointerId: 2 });
        dispatchPointer(harness.layer, "pointerout", {
            clientX: 0,
            clientY: 0,
            pointerId: 2,
            relatedTarget: document.body,
        });
        dispatchPointer(harness.layer, "lostpointercapture", { ...end, buttons: 0, pointerId: 2 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();

        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 1 });
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 1 });
        expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(1);
        expect(harness.releasePointerCapture).not.toHaveBeenCalledWith(2);
    });

    it("discards the unfinished stroke when the active pointer loses capture", () => {
        const harness = renderLayer({ mode: "pen", scale: 1 });
        const start = harness.toClient(100, 100);
        const end = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 3 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 3 });
        dispatchPointer(harness.layer, "lostpointercapture", { ...end, buttons: 0, pointerId: 3 });
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 3 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("discards the unfinished stroke when the window loses focus", () => {
        const harness = renderLayer({ mode: "pen", scale: 1 });
        const start = harness.toClient(100, 100);
        const end = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 12 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 12 });
        act(() => { window.dispatchEvent(new Event("blur")); });
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 12 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("ignores extra pointers while a stroke is in progress and short strokes", () => {
        const harness = renderLayer({ mode: "pen" });
        const start = harness.toClient(100, 100);
        const middle = harness.toClient(200, 200);
        const other = harness.toClient(300, 300);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 1 });
        dispatchPointer(harness.layer, "pointerdown", { ...other, buttons: 1, pointerId: 2 });
        dispatchPointer(harness.layer, "pointermove", { ...other, buttons: 1, pointerId: 2 });
        dispatchPointer(harness.layer, "pointerup", { ...other, buttons: 0, pointerId: 2 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
        dispatchPointer(harness.layer, "pointermove", { ...middle, buttons: 1, pointerId: 1 });
        dispatchPointer(harness.layer, "pointerup", { ...middle, buttons: 0, pointerId: 1 });
        expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);

        // Single-point click/record without a move is not a stroke.
        const click = harness.toClient(120, 120);
        dispatchPointer(harness.layer, "pointerdown", { ...click, buttons: 1, pointerId: 9 });
        dispatchPointer(harness.layer, "pointerup", { ...click, buttons: 0, pointerId: 9 });
        expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);
    });

    it("cancels an active stroke when the rotation or mode changes", () => {
        const harness = renderLayer({ mode: "pen", rotation: 0 });
        const start = harness.toClient(100, 100);
        const end = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 4 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 4 });
        harness.rerender({ rotation: 90 });
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 4 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();

        harness.rerender({ mode: "text", rotation: 0 });
        harness.rerender({ mode: "pen", rotation: 0 });
        const start2 = harness.toClient(100, 100);
        const end2 = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start2, buttons: 1, pointerId: 8 });
        harness.rerender({ mode: "none" });
        harness.rerender({ mode: "pen" });
        dispatchPointer(harness.layer, "pointermove", { ...end2, buttons: 1, pointerId: 8 });
        dispatchPointer(harness.layer, "pointerup", { ...end2, buttons: 0, pointerId: 8 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });
});

describe("PDFAnnotationLayer ink rendering", () => {
    it("prefers canonical ink and does not double-render legacy drawingData", () => {
        const harness = renderLayer({
            annotations: [inkAnnotation([{ x: 0.25, y: 0.75 }, { x: 0.75, y: 0.5 }])],
            rotation: 90,
            pageWidth: 600,
            pageHeight: 800,
        });
        expect(harness.container.querySelectorAll("svg")).toHaveLength(1);
        // Legacy points would render as M 10 10 L 20 20; canonical ink at 90° is M 200 150 L 400 450.
        expect(pathData(harness.container)).toBe("M 200 150 L 400 450");
        expect(harness.container.querySelectorAll("path")).toHaveLength(1);
    });

    it("transforms rendered canonical ink when rotation changes", () => {
        const annotationData = inkAnnotation([{ x: 0.25, y: 0.75 }, { x: 0.75, y: 0.5 }]);
        const harness = renderLayer({
            annotations: [annotationData],
            rotation: 0,
            pageWidth: 600,
            pageHeight: 800,
        });
        expect(pathData(harness.container)).toBe("M 150 600 L 450 400");

        harness.rerender({ rotation: 180 });
        expect(pathData(harness.container)).toBe("M 450 200 L 150 400");

        harness.rerender({ rotation: 270 });
        expect(pathData(harness.container)).toBe("M 600 450 L 400 150");

        expect(annotationData.ink).toMatchObject({
            kind: "page",
            points: [{ x: 0.25, y: 0.75 }, { x: 0.75, y: 0.5 }],
        });
    });

    it("uses intrinsic page rotation when computing display paths", () => {
        const annotationData = inkAnnotation([{ x: 0.25, y: 0.75 }, { x: 0.75, y: 0.5 }]);
        const withIntrinsic = renderLayer({
            annotations: [annotationData],
            rotation: 0,
            pageRotate: 90,
        });
        expect(pathData(withIntrinsic.container)).toBe("M 200 150 L 400 450");

        const withViewer = renderLayer({
            annotations: [annotationData],
            rotation: 90,
            pageRotate: 0,
        });
        expect(pathData(withViewer.container)).toBe("M 200 150 L 400 450");
    });

    it("takes colour from ink and width from widthLevel and scales both", () => {
        const annotationData = inkAnnotation(
            [{ x: 0.25, y: 0.25 }, { x: 0.5, y: 0.5 }],
            {
                color: "blue",
                strokeWidth: 99,
                ink: {
                    version: 1,
                    kind: "page",
                    color: "red",
                    widthLevel: 3,
                    pageNumber: 1,
                    points: [{ x: 0.25, y: 0.25 }, { x: 0.5, y: 0.5 }],
                },
            },
        );
        const harness = renderLayer({
            annotations: [annotationData],
            rotation: 0,
            scale: 2,
            penColor: "green",
        });
        const path = harness.container.querySelector("svg path")!;
        expect(path.getAttribute("stroke")).toBe(getHighlightSolidColor("red"));
        expect(path.getAttribute("stroke-width")).toBe(String(INK_WIDTH_VALUES[3] * 2));
        expect(path.getAttribute("d")).toBe("M 300 400 L 600 800");
    });

    it("renders legacy-only drawings best-effort in current-layer coordinates regardless of rotation", () => {
        const legacy = annotation({
            id: "legacy-1",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "drawing",
            drawingData: JSON.stringify([{ x: 10, y: 20 }, { x: 30, y: 40 }]),
            selectedText: "Freehand annotation",
            color: "green",
            strokeWidth: 2,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({
            annotations: [legacy],
            rotation: 90,
            scale: 2,
        });
        const path = harness.container.querySelector("svg path")!;
        expect(path.getAttribute("d")).toBe("M 20 40 L 60 80");
        expect(path.getAttribute("stroke")).toBe(getHighlightSolidColor("green"));
        expect(path.getAttribute("stroke-width")).toBe("4");
    });

    it("falls back to legacy drawingData when ink is unsupported, incomplete, or malformed", () => {
        const unsupported = annotation({
            id: "future-ink",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "drawing",
            drawingData: JSON.stringify([{ x: 5, y: 6 }, { x: 7, y: 8 }]),
            ink: { version: 99, kind: "page", color: "blue", widthLevel: 2, pageNumber: 1, points: [] } as never,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const incomplete = annotation({
            id: "incomplete-ink",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "drawing",
            drawingData: JSON.stringify([{ x: 15, y: 16 }, { x: 17, y: 18 }]),
            ink: { version: 1, kind: "page", color: "blue", widthLevel: 2, pageNumber: 1, points: [{ x: 0.5, y: 0.5 }] },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const malformed = annotation({
            id: "bad-data",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "drawing",
            drawingData: "not-json",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ annotations: [unsupported, incomplete, malformed], rotation: 0 });
        expect(harness.container.querySelectorAll("svg")).toHaveLength(2);
        const paths = Array.from(harness.container.querySelectorAll("svg path")).map((path) => path.getAttribute("d"));
        expect(paths).toEqual(["M 5 6 L 7 8", "M 15 16 L 17 18"]);
    });

    it("rejects legacy drawingData with a malformed point hole instead of splicing segments", () => {
        const holed = annotation({
            id: "holed",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "drawing",
            drawingData: "[{\"x\":10,\"y\":10},null,{\"x\":50,\"y\":50}]",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ annotations: [holed], rotation: 0 });
        expect(harness.container.querySelectorAll("svg")).toHaveLength(0);
    });

    it("only renders annotations matching the current page, including ink-only and differing page identity", () => {
        const pageTwoInk = inkAnnotation([{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }], {
            id: "ink-page-2",
            pageNumber: 2,
            location: "pdf:page:2",
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 2,
                pageNumber: 2,
                points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.2 }],
            },
        });
        const inkOnly = inkAnnotation([{ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }], {
            id: "ink-only",
            location: "pdf:page:2",
            pageNumber: undefined,
            ink: {
                version: 1,
                kind: "page",
                color: "green",
                widthLevel: 2,
                pageNumber: 2,
                points: [{ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.4 }],
            },
        });
        const differingTop = inkAnnotation([{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }], {
            id: "ink-differing",
            location: "pdf:page:2",
            pageNumber: 1,
            ink: {
                version: 1,
                kind: "page",
                color: "red",
                widthLevel: 2,
                pageNumber: 2,
                points: [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.6 }],
            },
        });
        const unresolved = annotation({
            id: "unresolved",
            type: "note",
            location: "pdf:page:unknown",
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });

        const grouped = groupPdfAnnotationsByPage([pageTwoInk, inkOnly, differingTop, unresolved]);
        expect(grouped.get(1)).toBeUndefined();
        expect(grouped.get(2)?.map((item) => item.id)).toEqual(["ink-page-2", "ink-only", "ink-differing"]);
        expect(grouped.size).toBe(1);

        const harness = renderLayer({ pageNumber: 1, annotations: [pageTwoInk, inkOnly, differingTop, unresolved] });
        expect(harness.container.querySelectorAll("svg")).toHaveLength(0);
        harness.rerender({ pageNumber: 2 });
        expect(harness.container.querySelectorAll("svg")).toHaveLength(3);
    });

    it("keeps highlight and text-note rendering unchanged alongside ink", () => {
        const highlight = annotation({
            id: "hl-1",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            color: "yellow",
            selectedText: "Selected",
            rects: [{ x: 10, y: 20, width: 100, height: 12 }],
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const textNote = annotation({
            id: "note-1",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "textNote",
            textNoteContent: "My note",
            noteContent: "My note",
            selectedText: "My note",
            color: "blue",
            rect: { x: 200, y: 300, width: 18, height: 18 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({
            annotations: [
                highlight,
                textNote,
                inkAnnotation([{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.75 }]),
            ],
            mode: "text",
        });
        expect(harness.container.querySelectorAll("svg")).toHaveLength(1);
        const highlightDiv = Array.from(harness.container.querySelectorAll("div"))
            .find((node) => node.title === "Selected");
        expect(highlightDiv).toBeTruthy();
        const noteButton = harness.container.querySelector<HTMLButtonElement>('button[title="My note"]');
        expect(noteButton).toBeTruthy();
        expect(noteButton?.textContent).toBe("T");
    });
});

describe("PDFAnnotationLayer eraser", () => {
    it("uses pointer capture and erases highlights, ink, legacy drawings and text notes across a drag", () => {
        const highlightA = annotation({
            id: "hl-a",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            color: "yellow",
            rects: [{ x: 20, y: 20, width: 100, height: 30 }],
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const highlightB = annotation({
            id: "hl-b",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            color: "green",
            rects: [{ x: 500, y: 40, width: 80, height: 30 }],
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const ink = inkAnnotation([{ x: 0.25, y: 0.25 }, { x: 0.25, y: 0.75 }]);
        const legacy = annotation({
            id: "legacy-1",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "drawing",
            drawingData: JSON.stringify([{ x: 300, y: 100 }, { x: 400, y: 100 }]),
            color: "blue",
            strokeWidth: 3,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const textNote = annotation({
            id: "note-1",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "textNote",
            textNoteContent: "My note",
            rect: { x: 450, y: 600, width: 18, height: 18 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({
            annotations: [highlightA, highlightB, ink, legacy, textNote],
            mode: "erase",
        });

        const down = harness.toClient(70, 35);
        dispatchPointer(harness.layer, "pointerdown", { ...down, button: 0, buttons: 1, pointerId: 11 });
        expect(harness.setPointerCapture).toHaveBeenCalledWith(11);
        expect(harness.onAnnotationRemove).toHaveBeenLastCalledWith("hl-a");

        // Leaving the layer does not stop an active captured eraser drag.
        dispatchPointer(harness.layer, "pointerout", {
            clientX: 0,
            clientY: 0,
            pointerId: 11,
            relatedTarget: document.body,
        });
        // Drag across the ink stroke (canonical x=.25 -> display x=150), legacy drawing and text note.
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(150, 400), buttons: 1, pointerId: 11 });
        expect(harness.onAnnotationRemove).toHaveBeenLastCalledWith("ink-1");
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(350, 100), buttons: 1, pointerId: 11 });
        expect(harness.onAnnotationRemove).toHaveBeenLastCalledWith("legacy-1");
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(459, 609), buttons: 1, pointerId: 11 });
        expect(harness.onAnnotationRemove).toHaveBeenLastCalledWith("note-1");
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(540, 55), buttons: 1, pointerId: 11 });
        expect(harness.onAnnotationRemove).toHaveBeenLastCalledWith("hl-b");

        // Moving with no button pressed does nothing.
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(70, 35), buttons: 0, pointerId: 11 });
        expect(harness.onAnnotationRemove).toHaveBeenCalledTimes(5);

        dispatchPointer(harness.layer, "pointerup", { ...harness.toClient(540, 55), buttons: 0, pointerId: 11 });
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(11);
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("hit-tests canonical ink through rotation mapping and ignores legacy coordinates for prefixed ink", () => {
        const rotated = inkAnnotation([{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.6 }]);
        const harness = renderLayer({
            annotations: [rotated],
            mode: "erase",
            rotation: 90,
            pageWidth: 600,
            pageHeight: 800,
        });
        // Rotation 90 display path runs from (400, 300) to (320, 300); the unrotated
        // location (300, 400)-(300, 480) must not hit the rotated stroke.
        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(300, 440), buttons: 1, pointerId: 20 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(360, 300), buttons: 1, pointerId: 20 });
        expect(harness.onAnnotationRemove).toHaveBeenCalledWith("ink-1");
        dispatchPointer(harness.layer, "pointerup", { ...harness.toClient(360, 300), buttons: 0, pointerId: 20 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("uses width tolerance for ink strokes and never treats an ink note as a text-note rect", () => {
        const ink = inkAnnotation([{ x: 0.1, y: 0.1 }, { x: 0.1, y: 0.2 }], {
            rect: { x: 0.2 * 600, y: 0.2 * 800, width: 200, height: 200 },
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 3,
                pageNumber: 1,
                points: [{ x: 0.1, y: 0.1 }, { x: 0.1, y: 0.2 }],
            },
        });
        const harness = renderLayer({ annotations: [ink], mode: "erase" });
        // Inside the legacy rect but nowhere near the ink stroke: ink must not fall into the note branch.
        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(150, 250), buttons: 1, pointerId: 21 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();
        // Just offset from the stroke: widthLevel 3 has 5px width + tolerance.
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(60 + 7, 120), buttons: 1, pointerId: 21 });
        expect(harness.onAnnotationRemove).toHaveBeenCalledWith("ink-1");
        dispatchPointer(harness.layer, "pointerup", { ...harness.toClient(67, 120), buttons: 0, pointerId: 21 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("ignores a second eraser pointerdown and non-active pointer moves", () => {
        const highlightA = annotation({
            id: "hl-a",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            rect: { x: 20, y: 20, width: 40, height: 20 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const highlightB = annotation({
            id: "hl-b",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            rect: { x: 200, y: 200, width: 40, height: 20 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ annotations: [highlightA, highlightB], mode: "erase" });
        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(30, 30), buttons: 1, pointerId: 41 });
        expect(harness.onAnnotationRemove).toHaveBeenLastCalledWith("hl-a");
        expect(harness.setPointerCapture).toHaveBeenCalledTimes(1);

        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(210, 210), buttons: 1, pointerId: 42 });
        expect(harness.onAnnotationRemove).toHaveBeenCalledTimes(1);
        expect(harness.setPointerCapture).toHaveBeenCalledTimes(1);
        expect(harness.setPointerCapture).not.toHaveBeenCalledWith(42);

        // A move from the non-active pointer cannot erase, even over a mark.
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(210, 210), buttons: 1, pointerId: 42 });
        expect(harness.onAnnotationRemove).toHaveBeenCalledTimes(1);

        // The active pointer still erases during the same captured drag.
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(210, 210), buttons: 1, pointerId: 41 });
        expect(harness.onAnnotationRemove).toHaveBeenLastCalledWith("hl-b");
        dispatchPointer(harness.layer, "pointerup", { ...harness.toClient(210, 210), buttons: 0, pointerId: 41 });
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(41);
    });

    it("ignores eraser pointer moves after pointerup or pointercancel clears the active pointer", () => {
        const highlight = annotation({
            id: "hl",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            rect: { x: 20, y: 20, width: 40, height: 20 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ annotations: [highlight], mode: "erase" });
        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(300, 300), buttons: 1, pointerId: 50 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();
        dispatchPointer(harness.layer, "pointerup", { ...harness.toClient(300, 300), buttons: 0, pointerId: 50 });
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(30, 30), buttons: 1, pointerId: 50 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();

        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(300, 300), buttons: 1, pointerId: 51 });
        dispatchPointer(harness.layer, "pointercancel", { ...harness.toClient(300, 300), buttons: 0, pointerId: 51 });
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(30, 30), buttons: 1, pointerId: 51 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("applies ink width tolerance to an eraser move captured outside the page boundary", () => {
        const edgeInk = inkAnnotation([{ x: 0.01, y: 0.2 }, { x: 0.01, y: 0.8 }], {
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 3,
                pageNumber: 1,
                points: [{ x: 0.01, y: 0.2 }, { x: 0.01, y: 0.8 }],
            },
        });
        const harness = renderLayer({ annotations: [edgeInk], mode: "erase" });
        // Display stroke sits at x = 6 (600 * 0.01), y = 160..640.
        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(100, 100), buttons: 1, pointerId: 61 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();
        // Pointer moves left of the page boundary (local x = -2); distance to the
        // stroke is 8px, inside widthLevel 3's 5px + 4px tolerance.
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(-2, 400), buttons: 1, pointerId: 61 });
        expect(harness.onAnnotationRemove).toHaveBeenCalledWith("ink-1");
        dispatchPointer(harness.layer, "pointerup", { ...harness.toClient(-2, 400), buttons: 0, pointerId: 61 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("clears eraser capture on mode change and blur without blocking a later pen stroke", () => {
        const highlight = annotation({
            id: "hl",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            rect: { x: 20, y: 20, width: 40, height: 20 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ annotations: [highlight], mode: "erase" });
        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(300, 300), buttons: 1, pointerId: 70 });
        harness.rerender({ mode: "pen" });
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(70);
        harness.rerender({ mode: "erase" });
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(30, 30), buttons: 1, pointerId: 70 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();

        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(300, 300), buttons: 1, pointerId: 71 });
        act(() => { window.dispatchEvent(new Event("blur")); });
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(71);
        dispatchPointer(harness.layer, "pointermove", { ...harness.toClient(30, 30), buttons: 1, pointerId: 71 });
        expect(harness.onAnnotationRemove).not.toHaveBeenCalled();

        harness.rerender({ mode: "pen" });
        const start = harness.toClient(100, 100);
        const end = harness.toClient(200, 200);
        dispatchPointer(harness.layer, "pointerdown", { ...start, buttons: 1, pointerId: 72 });
        dispatchPointer(harness.layer, "pointermove", { ...end, buttons: 1, pointerId: 72 });
        dispatchPointer(harness.layer, "pointerup", { ...end, buttons: 0, pointerId: 72 });
        expect(harness.onAnnotationAdd).toHaveBeenCalledTimes(1);
    });

    it("erases a single highlight on click and cancels eraser capture on pointercancel without adding ink", () => {
        const highlight = annotation({
            id: "hl",
            type: "highlight",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "highlight",
            rect: { x: 20, y: 20, width: 50, height: 20 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ annotations: [highlight], mode: "erase" });
        dispatchPointer(harness.layer, "pointerdown", { ...harness.toClient(30, 30), buttons: 1, pointerId: 30 });
        expect(harness.onAnnotationRemove).toHaveBeenCalledWith("hl");
        dispatchPointer(harness.layer, "pointercancel", { buttons: 0, pointerId: 30 });
        expect(harness.releasePointerCapture).toHaveBeenCalledWith(30);
        dispatchPointer(harness.layer, "pointerup", { buttons: 0, pointerId: 30 });
        expect(harness.onAnnotationAdd).not.toHaveBeenCalled();
    });

    it("uses shared icon cursors on the PDF annotation layer and clears them outside point tools", () => {
        const harness = renderLayer({ mode: "pen" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("pen"));
        harness.rerender({ mode: "erase" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("eraser"));
        harness.rerender({ mode: "text" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("text"));
        harness.rerender({ mode: "highlight" });
        expect(harness.layer.style.cursor).toBe("");
        harness.rerender({ mode: "pen" });
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("pen"));
        harness.rerender({ mode: "none" });
        expect(harness.layer.style.cursor).toBe("");
    });

    it("keeps pointer/default/text cursors on PDF text-note controls", () => {
        const textNote = annotation({
            id: "note-cursor-1",
            type: "note",
            location: "pdf:page:1",
            pageNumber: 1,
            pdfAnnotationType: "textNote",
            textNoteContent: "My note",
            noteContent: "My note",
            selectedText: "My note",
            color: "blue",
            rect: { x: 200, y: 300, width: 18, height: 18 },
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
        });
        const harness = renderLayer({ mode: "text", annotations: [textNote] });
        const marker = harness.container.querySelector<HTMLButtonElement>('button[title="My note"]');
        expect(marker).toBeTruthy();
        expect(marker!.style.cursor).toBe("pointer");
        act(() => { marker!.click(); });
        const textarea = harness.container.querySelector<HTMLTextAreaElement>("textarea");
        expect(textarea).toBeTruthy();
        const panel = textarea!.parentElement as HTMLElement;
        expect(panel.style.cursor).toBe("default");
        expect(textarea!.style.cursor).toBe("text");
        const buttons = Array.from(harness.container.querySelectorAll<HTMLButtonElement>("button"));
        const cancel = buttons.find((button) => button.textContent === "Cancel");
        const save = buttons.find((button) => button.textContent === "Save");
        expect(cancel).toBeTruthy();
        expect(save).toBeTruthy();
        expect(cancel!.style.cursor).toBe("pointer");
        expect(save!.style.cursor).toBe("pointer");
        expect(harness.layer.style.cursor).toBe(annotationToolCursorCss("text"));
    });
});

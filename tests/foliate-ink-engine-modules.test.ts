// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Annotation, InkPointAnchorV2, InkReflowPayload, InkReflowPayloadV2 } from "../src/core/types";
import { getHighlightSolidColor } from "../src/core/lib/design-tokens";
import { INK_PLACEHOLDER_TEXT } from "../src/core/lib/ink-annotation";
import {
    FoliateInkInteractionController,
    type FoliateInkDrawingOptions,
    type FoliateInkInteractionHost,
} from "../src/features/reader/engines/foliate-ink-interaction";
import type { ComicPageSurface } from "../src/features/reader/engines/foliate-ink-core";
import {
    FoliateInkRenderer,
    type FoliateInkRenderHost,
} from "../src/features/reader/engines/foliate-ink-render-cache";
import {
    ReflowV2MeasurementCache,
    resolveReflowV2StrokePoints,
} from "../src/features/reader/lib/reflow-ink-v2";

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

function makeAnnotation(
    id: string,
    points: InkReflowPayload["points"],
    overrides: Partial<Annotation> = {},
): Annotation {
    const ink: InkReflowPayload = {
        version: 1,
        kind: "reflow",
        color: "blue",
        widthLevel: 2,
        sectionIndex: 0,
        points,
    };
    return {
        id,
        bookId: "book-1",
        type: "note",
        location: "section:0",
        selectedText: INK_PLACEHOLDER_TEXT,
        color: "blue",
        createdAt: new Date(2026, 11, 15, 12, 0, 0),
        ink,
        ...overrides,
    };
}

function makeRendererHarness(options: { resolveNavigation?: (target: string) => unknown } = {}) {
    const { doc, paragraph } = makeSectionDoc();
    const mock = makeOverlayerMock();
    const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
    const resolveNavigation = vi.fn((target: string) => {
        if (options.resolveNavigation) return options.resolveNavigation(target);
        return undefined;
    });
    const view: Record<string, unknown> = {
        renderer: { getContents: () => contents },
        resolveNavigation,
    };
    const host: FoliateInkRenderHost = {
        getView: () => view,
        getBook: () => ({}),
        getRenderScale: () => 1,
    };
    const renderer = new FoliateInkRenderer(host);
    return { renderer, view, doc, paragraph, mock, contents, resolveNavigation };
}

function makeInteractionHarness(options: {
    capture?: boolean;
    tool?: "pen" | "eraser";
    configure?: boolean;
    eraseReflowHighlights?: FoliateInkInteractionHost["eraseReflowHighlights"];
    isComic?: boolean;
    comicSurfaces?: ComicPageSurface[];
    annotations?: Annotation[];
    removeLocalStroke?: (id: string) => Annotation | undefined;
    resolvePointsForAnnotation?: (
        annotation: Annotation,
        payload: unknown,
        sectionIndex: number,
        doc: Document,
    ) => Array<{ x: number; y: number }>;
} = {}) {
    const { doc, paragraph } = makeSectionDoc();
    const mock = makeOverlayerMock();
    const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    if (options.capture) {
        for (const element of [doc.documentElement, doc.body, paragraph]) {
            Object.defineProperty(element, "setPointerCapture", { configurable: true, value: setPointerCapture });
            Object.defineProperty(element, "releasePointerCapture", { configurable: true, value: releasePointerCapture });
        }
    }
    const removeLocalStroke = vi.fn((id: string) => options.removeLocalStroke?.(id));
    const resolvePointsForAnnotation = vi.fn((
        annotation: Annotation,
        payload: unknown,
        sectionIndex: number,
        targetDoc: Document,
    ) => options.resolvePointsForAnnotation?.(annotation, payload, sectionIndex, targetDoc) ?? []);
    const renderer = {
        getContents: () => contents,
        findContent: (sectionIndex: number, targetDoc?: Document | null) =>
            contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
        getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
        getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
        addLocalStroke: vi.fn(),
        removeLocalStroke,
        getAnnotations: () => options.annotations ?? [],
        resolvePointsForAnnotation,
    };
    const view = {
        renderer: { getContents: () => contents },
        getCFI: vi.fn(() => "block-cfi"),
        resolveNavigation: vi.fn(),
    };
    const host: FoliateInkInteractionHost = {
        getView: () => view,
        getRenderScale: () => 1,
        isFixedLayout: () => false,
        ...(options.eraseReflowHighlights
            ? { eraseReflowHighlights: options.eraseReflowHighlights }
            : {}),
        ...(options.isComic !== undefined ? { isComic: () => options.isComic === true } : {}),
        ...(options.comicSurfaces ? { getComicSurfaces: () => options.comicSurfaces! } : {}),
    };
    const interaction = new FoliateInkInteractionController(host, renderer as never);
    if (options.configure !== false) {
        interaction.configure({ tool: options.tool ?? "pen", bookId: "book-1" });
    }
    return {
        interaction,
        renderer,
        doc,
        paragraph,
        mock,
        contents,
        view,
        setPointerCapture,
        releasePointerCapture,
        removeLocalStroke,
        resolvePointsForAnnotation,
    };
}

function makeHighlightAnnotation(id: string, location: string): Annotation {
    return {
        id,
        bookId: "book-1",
        type: "highlight",
        location,
        selectedText: "Highlighted text",
        color: "yellow",
        createdAt: new Date(2026, 0, 1),
    };
}

function dispatchPointer(
    target: EventTarget,
    type: string,
    init: {
        clientX?: number;
        clientY?: number;
        button?: number;
        pointerId?: number;
        isPrimary?: boolean;
    } = {},
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        clientX: { value: init.clientX ?? 0 },
        clientY: { value: init.clientY ?? 0 },
        button: { value: init.button ?? 0 },
        pointerId: { value: init.pointerId ?? 1 },
        isPrimary: { value: init.isPrimary ?? true },
    });
    target.dispatchEvent(event);
    return event;
}

describe("FoliateInkRenderer extracted state", () => {
    it("keeps a locally seeded stroke across store roundtrips with unresolved CFIs", () => {
        const { renderer, doc, mock } = makeRendererHarness();
        const annotation = makeAnnotation("unresolved", [
            { kind: "block", locator: "unresolved-cfi", dx: 5, dy: 6 },
            { kind: "block", locator: "unresolved-cfi", dx: 25, dy: 6 },
        ]);
        renderer.addLocalStroke(annotation, {
            sectionIndex: 0,
            doc,
            points: [{ x: 5, y: 6 }, { x: 25, y: 6 }],
        });
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "unresolved",
            [{ x: 5, y: 6 }, { x: 25, y: 6 }],
            getHighlightSolidColor("blue"),
            3,
        );
        const generation = renderer.getLayoutGeneration();
        const clone = {
            ...annotation,
            ink: JSON.parse(JSON.stringify(annotation.ink)),
        } as Annotation;

        expect(renderer.isSameAnnotation(annotation, annotation)).toBe(true);
        expect(renderer.isSameAnnotation(annotation, clone)).toBe(true);
        renderer.add(annotation);
        renderer.add(clone);
        renderer.update(clone);

        expect(mock.removeInk).not.toHaveBeenCalledWith("unresolved");
        expect(mock.strokes.has("unresolved")).toBe(true);
        expect(renderer.getAnnotations().map((entry) => entry.id)).toEqual(["unresolved"]);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(renderer.getLayoutGeneration()).toBe(generation);

        // A real layout invalidation clears the seed and tries to resolve the
        // block CFI again; when it cannot resolve, the stroke is removed.
        renderer.invalidateLayout({ refreshNow: true, schedule: false });
        expect(renderer.getLayoutGeneration()).toBe(generation + 1);
        expect(mock.removeInk).toHaveBeenCalledWith("unresolved");
        expect(mock.strokes.has("unresolved")).toBe(false);
    });

    it("safely handles malformed ink snapshots during incremental add/update without throwing", () => {
        const { renderer, mock } = makeRendererHarness();
        const malformedCases: Array<{ id: string; ink: unknown }> = [
            { id: "null-ink", ink: null },
            { id: "non-array-points", ink: {
                version: 1,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 0,
                points: "not-an-array",
            } },
            { id: "null-point", ink: {
                version: 1,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 0,
                points: [null],
            } },
            { id: "null-page-point", ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 2,
                pageNumber: 1,
                points: [{ x: 0.1, y: 0.2 }, null],
            } },
            { id: "bad-anchor-point", ink: {
                version: 1,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 0,
                points: [{ kind: "text", cfi: null, dx: 0, dy: 0 }],
            } },
            { id: "cyclic-ink", ink: (() => {
                const cyclic: Record<string, unknown> = { kind: "future" };
                cyclic.self = cyclic;
                return cyclic;
            })() },
        ];

        for (const testCase of malformedCases) {
            const malformed = {
                ...makeAnnotation(testCase.id, [
                    { kind: "section", fx: 0.1, fy: 0.1 },
                    { kind: "section", fx: 0.2, fy: 0.2 },
                ]),
                ink: testCase.ink,
            } as unknown as Annotation;
            expect(() => renderer.add(malformed), testCase.id).not.toThrow();
            expect(renderer.getAnnotation(testCase.id)).toEqual(malformed);
            expect(mock.addInk.mock.calls.some(([key]) => key === testCase.id)).toBe(false);

            const updated = {
                ...malformed,
                chapterTitle: "Updated chapter",
            } as Annotation;
            expect(() => renderer.update(updated), testCase.id).not.toThrow();
            expect(renderer.getAnnotation(testCase.id)).toBe(updated);
            expect(mock.addInk.mock.calls.some(([key]) => key === testCase.id)).toBe(false);
            expect(renderer.getAnnotations().some((entry) => entry.id === testCase.id)).toBe(true);
            // Malformed snapshots are never treated as an equivalent no-op, so
            // the raw updated record is preserved instead of keeping stale data.
            expect(renderer.isSameAnnotation(malformed, updated), testCase.id).toBe(false);
        }

        // Valid payloads still get the unchanged-signature no-op path.
        const valid = makeAnnotation("valid", [
            { kind: "section", fx: 0.1, fy: 0.2 },
            { kind: "section", fx: 0.3, fy: 0.4 },
        ]);
        const validClone = {
            ...valid,
            chapterTitle: "Panel-only change",
            ink: JSON.parse(JSON.stringify(valid.ink)),
        } as Annotation;
        expect(renderer.isSameAnnotation(valid, valid)).toBe(true);
        expect(renderer.isSameAnnotation(valid, validClone)).toBe(true);
    });

    it("updates changed annotations, removes stale keys and renders only matching sections", () => {
        const { renderer, doc, mock, contents } = makeRendererHarness();
        const first = makeAnnotation("ink-1", [
            { kind: "section", fx: 0.1, fy: 0.1 },
            { kind: "section", fx: 0.2, fy: 0.2 },
        ]);
        renderer.addLocalStroke(first, {
            sectionIndex: 0,
            doc,
            points: [{ x: 40, y: 80 }, { x: 80, y: 160 }],
        });
        const changed = {
            ...first,
            ink: {
                ...(first.ink as InkReflowPayload),
                color: "red" as const,
                points: [
                    { kind: "section" as const, fx: 0.25, fy: 0.25 },
                    { kind: "section" as const, fx: 0.5, fy: 0.5 },
                ],
            },
        };
        expect(renderer.isSameAnnotation(first, changed)).toBe(false);
        renderer.update(changed);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 100, y: 200 }, { x: 200, y: 400 }],
            getHighlightSolidColor("red"),
            3,
        );
        expect(renderer.getAnnotation("ink-1")).toBe(changed);

        renderer.remove("ink-1");
        expect(mock.removeInk).toHaveBeenCalledWith("ink-1");
        expect(renderer.getAnnotations()).toEqual([]);

        // Strokes belong only to their source section.
        const sectionInk = makeAnnotation("section-1", [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ], {
            ink: {
                version: 1,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 1,
                points: [
                    { kind: "section", fx: 0.5, fy: 0.5 },
                    { kind: "section", fx: 0.75, fy: 0.5 },
                ],
            },
        });
        renderer.add(sectionInk);
        expect(mock.addInk).not.toHaveBeenCalledWith("section-1", expect.anything(), expect.anything(), expect.anything());
        contents.push({ index: 1, doc, overlayer: mock.overlayer });
        mock.addInk.mockClear();
        renderer.renderForSection(1, true);
        expect(mock.addInk).toHaveBeenCalledWith(
            "section-1",
            [{ x: 200, y: 400 }, { x: 300, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("uses renderer metrics for pagination signatures and ignores page position", () => {
        const { renderer, view, doc, mock } = makeRendererHarness();
        const state = view as { renderer: Record<string, unknown> };
        state.renderer.page = 1;
        state.renderer.pages = 5;
        state.renderer.size = 400;
        state.renderer.viewSize = 2000;
        state.renderer.scrolled = false;
        const annotation = makeAnnotation("ink-1", [
            { kind: "section", fx: 0.1, fy: 0.1 },
            { kind: "section", fx: 0.2, fy: 0.2 },
        ]);
        renderer.addLocalStroke(annotation, {
            sectionIndex: 0,
            doc,
            points: [{ x: 40, y: 80 }, { x: 80, y: 160 }],
        });
        expect(renderer.shouldInvalidateForPagination(0)).toBe(false);
        state.renderer.page = 3;
        expect(renderer.shouldInvalidateForPagination(0)).toBe(false);
        state.renderer.pages = 9;
        expect(renderer.shouldInvalidateForPagination(0)).toBe(true);
        expect(renderer.shouldInvalidateForPagination(0)).toBe(false);

        state.renderer.scrolled = true;
        expect(renderer.shouldInvalidateForPagination(0)).toBe(true);
        state.renderer.viewSize = 2600;
        expect(renderer.shouldInvalidateForPagination(0)).toBe(true);
        state.renderer.start = 500;
        expect(renderer.shouldInvalidateForPagination(0)).toBe(false);
        expect(mock.strokes.has("ink-1")).toBe(true);
    });
});

describe("FoliateInkInteractionController extracted state", () => {
    it("applies/restores drawing styles and commits anchored pen strokes through the renderer", () => {
        const { doc, paragraph } = makeSectionDoc();
        doc.documentElement.style.setProperty("touch-action", "pan-y");
        doc.body.style.setProperty("user-select", "text");
        doc.documentElement.style.setProperty("cursor", "text");
        doc.body.style.setProperty("cursor", "zoom-in");
        paragraph.style.fontSize = "18px";
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const view = {
            renderer: { getContents: () => contents },
            getCFI: vi.fn(() => "block-cfi"),
            resolveNavigation: vi.fn(),
        };
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const onAdd = vi.fn();
        const interaction = new FoliateInkInteractionController({
            getView: () => view,
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);
        const options: FoliateInkDrawingOptions = {
            tool: "pen",
            color: "red",
            widthLevel: 2,
            bookId: "book-1",
            onAdd,
        };
        interaction.configure(options);

        expect(doc.documentElement.style.getPropertyValue("touch-action")).toBe("none");
        expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
        expect(doc.documentElement.style.cursor).toBe("text");
        expect(doc.body.style.cursor).toBe("zoom-in");

        dispatchPointer(doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 1 });
        dispatchPointer(doc, "pointermove", { clientX: 50, clientY: 20, pointerId: 1 });
        expect(interaction.hasActiveGesture()).toBe(true);
        dispatchPointer(doc, "pointerup", { clientX: 50, clientY: 20, pointerId: 1, button: 0 });

        expect(interaction.hasActiveGesture()).toBe(false);
        expect(renderer.addLocalStroke).toHaveBeenCalledTimes(1);
        const [annotation, seed] = renderer.addLocalStroke.mock.calls[0];
        expect(annotation).toMatchObject({
            bookId: "book-1",
            type: "note",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "red",
        });
        expect(annotation.ink).toMatchObject({
            version: 2,
            kind: "reflow",
            color: "red",
            widthLevel: 2,
            sectionIndex: 0,
            points: [
                { kind: "block", locator: "block-cfi", dxEm: 0.55556, dyEm: 1.11111 },
                { kind: "block", locator: "block-cfi", dxEm: 2.77778, dyEm: 1.11111 },
            ],
        });
        expect(seed).toEqual({
            sectionIndex: 0,
            doc,
            points: [{ x: 10, y: 20 }, { x: 50, y: 20 }],
        });
        expect(onAdd).toHaveBeenCalledWith(annotation);
        expect(paragraph).toBeTruthy();

        interaction.configure({ tool: "none" });
        expect(doc.documentElement.style.getPropertyValue("touch-action")).toBe("pan-y");
        expect(doc.body.style.getPropertyValue("user-select")).toBe("text");
        expect(doc.documentElement.style.cursor).toBe("text");
        expect(doc.body.style.cursor).toBe("zoom-in");
        // Listeners are detached on exit.
        dispatchPointer(doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 2 });
        dispatchPointer(doc, "pointermove", { clientX: 60, clientY: 20, pointerId: 2 });
        dispatchPointer(doc, "pointerup", { clientX: 60, clientY: 20, pointerId: 2, button: 0 });
        expect(renderer.addLocalStroke).toHaveBeenCalledTimes(1);
    });

    it("cancels an eraser gesture on an extra pointerdown without stopping the second pointer, and cancels uncaptured erasers on leave", () => {
        const { doc } = makeSectionDoc();
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const stroke = makeAnnotation("stroke-1", [
            { kind: "section", fx: 0.1, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        const removed = new Set<string>();
        const removeLocalStroke = vi.fn((id: string) => {
            if (removed.has(id)) return undefined;
            removed.add(id);
            return stroke;
        });
        const renderer = {
            getContents: () => contents,
            findContent: () => contents[0],
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            addLocalStroke: vi.fn(),
            removeLocalStroke,
            getAnnotations: () => (removed.has("stroke-1") ? [] : [stroke]),
            resolvePointsForAnnotation: () => [{ x: 40, y: 400 }, { x: 300, y: 400 }],
        };
        const view = {
            renderer: { getContents: () => contents },
            getCFI: vi.fn(() => "block-cfi"),
        };
        const onRemove = vi.fn();
        const interaction = new FoliateInkInteractionController({
            getView: () => view,
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);
        interaction.configure({ tool: "eraser", bookId: "book-1", onRemove });

        // An uncaptured eraser that leaves the document ends its gesture.
        dispatchPointer(doc, "pointerdown", { clientX: 50, clientY: 100, pointerId: 1 });
        expect(interaction.hasActiveGesture()).toBe(true);
        const leave = new Event("pointerleave", { cancelable: true });
        Object.defineProperty(leave, "pointerId", { value: 1 });
        doc.documentElement.dispatchEvent(leave);
        expect(interaction.hasActiveGesture()).toBe(false);

        // A second pointer during an active eraser gesture cancels it and is
        // left unstoppable so the paginator can receive the pinch/pan gesture.
        dispatchPointer(doc, "pointerdown", { clientX: 50, clientY: 700, pointerId: 2 });
        expect(interaction.hasActiveGesture()).toBe(true);
        const secondPointer = dispatchPointer(doc, "pointerdown", {
            clientX: 50,
            clientY: 400,
            pointerId: 3,
        });
        expect(secondPointer.defaultPrevented).toBe(false);
        expect(interaction.hasActiveGesture()).toBe(false);
        expect(onRemove).not.toHaveBeenCalled();
        dispatchPointer(doc, "pointermove", { clientX: 50, clientY: 400, pointerId: 3 });
        dispatchPointer(doc, "pointermove", { clientX: 50, clientY: 400, pointerId: 2 });
        expect(onRemove).not.toHaveBeenCalled();

        // A fresh eraser gesture still works through the whole-stroke hit test.
        const fresh = dispatchPointer(doc, "pointerdown", {
            clientX: 50,
            clientY: 400,
            pointerId: 4,
        });
        expect(fresh.defaultPrevented).toBe(true);
        expect(interaction.hasActiveGesture()).toBe(true);
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove.mock.calls[0][0].id).toBe("stroke-1");
        dispatchPointer(doc, "pointerup", { clientX: 50, clientY: 400, pointerId: 4, button: 0 });
        expect(interaction.hasActiveGesture()).toBe(false);
        interaction.destroy();
    });

    it("keeps captured pen and eraser gestures alive across transient pointerleave and pointerout", () => {
        for (const tool of ["pen", "eraser"] as const) {
            const harness = makeInteractionHarness({ capture: true, tool });
            dispatchPointer(harness.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 6 });
            expect(harness.interaction.hasActiveGesture(), `${tool} down`).toBe(true);
            expect(harness.setPointerCapture).toHaveBeenCalledWith(6);

            dispatchPointer(harness.doc.documentElement, "pointerleave", { pointerId: 6 });
            expect(harness.interaction.hasActiveGesture(), `${tool} leave`).toBe(true);
            dispatchPointer(harness.doc, "pointerout", { pointerId: 6 });
            expect(harness.interaction.hasActiveGesture(), `${tool} out`).toBe(true);

            dispatchPointer(harness.doc, "pointermove", { clientX: 40, clientY: 20, pointerId: 6 });
            dispatchPointer(harness.doc, "pointerup", { clientX: 40, clientY: 20, pointerId: 6, button: 0 });
            expect(harness.interaction.hasActiveGesture(), `${tool} up`).toBe(false);
            if (tool === "pen") {
                expect(harness.renderer.addLocalStroke).toHaveBeenCalledTimes(1);
            }
            expect(harness.releasePointerCapture).toHaveBeenCalledWith(6);
            harness.interaction.destroy();
        }
    });

    it("cancels uncaptured pens on leave/out and discards captured strokes on cancel, lost capture, or a second pointer", () => {
        const uncapturedLeave = makeInteractionHarness({ capture: false });
        dispatchPointer(uncapturedLeave.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 1 });
        expect(uncapturedLeave.interaction.hasActiveGesture()).toBe(true);
        dispatchPointer(uncapturedLeave.doc.documentElement, "pointerleave", { pointerId: 1 });
        expect(uncapturedLeave.interaction.hasActiveGesture()).toBe(false);
        expect(uncapturedLeave.renderer.addLocalStroke).not.toHaveBeenCalled();
        uncapturedLeave.interaction.destroy();

        const uncapturedOut = makeInteractionHarness({ capture: false });
        dispatchPointer(uncapturedOut.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 1 });
        expect(uncapturedOut.interaction.hasActiveGesture()).toBe(true);
        dispatchPointer(uncapturedOut.doc, "pointerout", { pointerId: 1 });
        expect(uncapturedOut.interaction.hasActiveGesture()).toBe(false);
        expect(uncapturedOut.renderer.addLocalStroke).not.toHaveBeenCalled();
        uncapturedOut.interaction.destroy();

        const cancelled = makeInteractionHarness({ capture: true });
        dispatchPointer(cancelled.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 2 });
        dispatchPointer(cancelled.doc, "pointermove", { clientX: 30, clientY: 20, pointerId: 2 });
        const cancelEvent = dispatchPointer(cancelled.doc, "pointercancel", { pointerId: 2 });
        expect(cancelEvent.defaultPrevented).toBe(true);
        expect(cancelled.interaction.hasActiveGesture()).toBe(false);
        expect(cancelled.renderer.addLocalStroke).not.toHaveBeenCalled();
        cancelled.interaction.destroy();

        const lostCapture = makeInteractionHarness({ capture: true });
        dispatchPointer(lostCapture.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 3 });
        dispatchPointer(lostCapture.doc, "pointermove", { clientX: 30, clientY: 20, pointerId: 3 });
        dispatchPointer(lostCapture.doc, "lostpointercapture", { pointerId: 3 });
        expect(lostCapture.interaction.hasActiveGesture()).toBe(false);
        expect(lostCapture.renderer.addLocalStroke).not.toHaveBeenCalled();
        lostCapture.interaction.destroy();

        const secondPointer = makeInteractionHarness({ capture: true });
        dispatchPointer(secondPointer.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 4 });
        expect(secondPointer.interaction.hasActiveGesture()).toBe(true);
        const secondEvent = dispatchPointer(secondPointer.doc, "pointerdown", {
            clientX: 20,
            clientY: 20,
            pointerId: 5,
        });
        expect(secondEvent.defaultPrevented).toBe(false);
        expect(secondPointer.interaction.hasActiveGesture()).toBe(false);
        expect(secondPointer.renderer.addLocalStroke).not.toHaveBeenCalled();
        secondPointer.interaction.destroy();
    });

    it("divides reflow eraser hit tolerance by view scale while keeping base stroke width", () => {
        const cases = [
            { viewScale: 1, shouldErase: true },
            { viewScale: 2, shouldErase: false },
        ];
        for (const { viewScale, shouldErase } of cases) {
            const { doc } = makeSectionDoc();
            const mock = makeOverlayerMock();
            const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
            const stroke = makeAnnotation("stroke-1", [
                { kind: "section", fx: 0.1, fy: 0.5 },
                { kind: "section", fx: 0.75, fy: 0.5 },
            ]);
            const removeLocalStroke = vi.fn(() => stroke);
            const renderer = {
                getContents: () => contents,
                findContent: () => contents[0],
                getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
                addLocalStroke: vi.fn(),
                removeLocalStroke,
                getAnnotations: () => [stroke],
                resolvePointsForAnnotation: () => [{ x: 40, y: 400 }, { x: 300, y: 400 }],
            };
            const view = {
                renderer: { getContents: () => contents },
                getCFI: vi.fn(() => "block-cfi"),
            };
            const onRemove = vi.fn();
            const interaction = new FoliateInkInteractionController({
                getView: () => view,
                getRenderScale: () => 1,
                getViewScale: () => viewScale,
                isFixedLayout: () => false,
            }, renderer as never);
            interaction.configure({ tool: "eraser", bookId: "book-1", onRemove });

            // Base stroke width is 3px (half = 1.5) and base tolerance is 4px.
            // A 4.5px offset hits at view scale 1 but misses when tolerance halves at scale 2.
            dispatchPointer(doc, "pointerdown", { clientX: 50, clientY: 404.5, pointerId: 1 });
            expect(onRemove.mock.calls.length, `viewScale ${viewScale}`).toBe(shouldErase ? 1 : 0);
            interaction.destroy();
        }
    });

    it("cancels an active ink gesture on multi-touch and stops suppressing touch events until the sequence ends", () => {
        const { doc } = makeSectionDoc();
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: () => contents[0],
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const view = {
            renderer: { getContents: () => contents },
            getCFI: vi.fn(() => "block-cfi"),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => view,
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);
        interaction.configure({ tool: "pen", bookId: "book-1" });
        const dispatchTouch = (type: string, touches: unknown[]) => {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.defineProperty(event, "touches", { value: touches });
            doc.dispatchEvent(event);
            return event;
        };

        dispatchPointer(doc, "pointerdown", { clientX: 10, clientY: 10, pointerId: 1 });
        expect(interaction.hasActiveGesture()).toBe(true);

        const secondFingerStart = dispatchTouch("touchstart", [{}, {}]);
        expect(interaction.hasActiveGesture()).toBe(false);
        expect(renderer.addLocalStroke).not.toHaveBeenCalled();
        expect(secondFingerStart.defaultPrevented).toBe(false);
        expect(dispatchTouch("touchmove", [{}, {}]).defaultPrevented).toBe(false);
        expect(dispatchTouch("touchend", [{}]).defaultPrevented).toBe(false);
        expect(dispatchTouch("touchend", []).defaultPrevented).toBe(false);

        // The next single-touch sequence is suppressed again.
        expect(dispatchTouch("touchstart", [{}]).defaultPrevented).toBe(true);
        expect(dispatchTouch("touchmove", [{}]).defaultPrevented).toBe(true);
        expect(dispatchTouch("touchend", []).defaultPrevented).toBe(true);
        interaction.destroy();
    });

    it("restores the logical user-select property when Chromium aliases are shared", () => {
        const { doc } = makeSectionDoc();
        const makeAliasStyle = () => {
            const values = new Map<string, { value: string; priority: string }>();
            const keyOf = (property: string) => property === "-webkit-user-select" ? "user-select" : property;
            const read = (property: string) => values.get(keyOf(property)) ?? { value: "", priority: "" };
            const style = {
                getPropertyValue(property: string) {
                    return read(property).value;
                },
                getPropertyPriority(property: string) {
                    return read(property).priority;
                },
                setProperty(property: string, value: string, priority = "") {
                    values.set(keyOf(property), { value, priority });
                },
                removeProperty(property: string) {
                    values.delete(keyOf(property));
                },
            };
            return style;
        };
        const bodyStyle = makeAliasStyle();
        Object.defineProperty(doc.body, "style", { configurable: true, value: bodyStyle });
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);

        interaction.configure({ tool: "pen" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
        expect(doc.body.style.getPropertyPriority("user-select")).toBe("important");
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("");

        doc.body.setAttribute("style", "");
        bodyStyle.setProperty("-webkit-user-select", "text", "important");
        interaction.configure({ tool: "pen" });
        interaction.configure({ tool: "eraser" });
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("text");
        expect(doc.body.style.getPropertyPriority("user-select")).toBe("important");
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("text");
        expect(doc.body.style.getPropertyPriority("-webkit-user-select")).toBe("important");
    });

    it("preserves an authored inline prefixed user-select in a DOM that keeps aliases separate", () => {
        const { doc } = makeSectionDoc();
        doc.body.style.setProperty("-webkit-user-select", "text", "important");
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);

        interaction.configure({ tool: "pen" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
        expect(doc.body.style.getPropertyPriority("user-select")).toBe("important");
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");
        expect(doc.body.style.getPropertyPriority("user-select")).toBe("");
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("text");
        expect(doc.body.style.getPropertyPriority("-webkit-user-select")).toBe("important");
    });

    it("uses and restores -webkit-user-select when standard user-select is unsupported", () => {
        const originalSupports = CSS.supports.bind(CSS);
        vi.spyOn(CSS, "supports").mockImplementation((property: string, value: string) =>
            property === "user-select" ? false : originalSupports(property, value));
        const { doc } = makeSectionDoc();
        doc.body.style.setProperty("-webkit-user-select", "text", "important");
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);

        interaction.configure({ tool: "pen" });
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("none");
        expect(doc.body.style.getPropertyPriority("-webkit-user-select")).toBe("important");
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("text");
        expect(doc.body.style.getPropertyPriority("-webkit-user-select")).toBe("important");
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");

        doc.body.style.removeProperty("-webkit-user-select");
        interaction.configure({ tool: "pen" });
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("none");
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("");
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");
    });

    it("adopts user-select changes made during drawing and remains idempotent on repeated apply", () => {
        const { doc } = makeSectionDoc();
        doc.body.style.setProperty("user-select", "text", "important");
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);

        interaction.configure({ tool: "pen" });
        interaction.configure({ tool: "eraser" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
        doc.body.style.setProperty("user-select", "contain");
        interaction.configure({ tool: "pen" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("contain");
        expect(doc.body.style.getPropertyPriority("user-select")).toBe("");
    });

    it("suppresses newly loaded sections while pen is active and restores them on exit", () => {
        const first = makeSectionDoc();
        const second = makeSectionDoc();
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc: first.doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);
        interaction.configure({ tool: "pen" });
        contents.push({ index: 1, doc: second.doc, overlayer: mock.overlayer });
        interaction.syncLoadedDocuments();
        expect(second.doc.documentElement.style.getPropertyValue("user-select")).toBe("none");
        expect(second.doc.body.style.getPropertyValue("touch-action")).toBe("none");
        interaction.configure({ tool: "none" });
        expect(second.doc.documentElement.style.getPropertyValue("user-select")).toBe("");
        expect(second.doc.documentElement.style.getPropertyValue("-webkit-user-select")).toBe("");
        expect(second.doc.body.style.getPropertyValue("user-select")).toBe("");
        expect(second.doc.body.style.getPropertyValue("-webkit-user-select")).toBe("");
        expect(second.doc.body.style.getPropertyValue("touch-action")).toBe("");
    });

    it("configures onHighlightRemove and calls host.eraseReflowHighlights after ink erasing with segment points", () => {
        const stroke = makeAnnotation("stroke-1", [
            { kind: "section", fx: 0.1, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        const highlight = makeHighlightAnnotation("a-highlight", "loc-a");
        const order: string[] = [];
        let inkRemoved = false;
        const removeLocalStroke = vi.fn((id: string) => {
            if (inkRemoved || id !== stroke.id) return undefined;
            inkRemoved = true;
            order.push(`ink:${id}`);
            return stroke;
        });
        const eraseReflowHighlights = vi.fn((
            _input: { doc: Document; sectionIndex: number; points: Array<{ x: number; y: number }> },
        ) => {
            order.push("highlight");
            return eraseReflowHighlights.mock.calls.length === 2 ? [highlight] : [];
        });
        const firstCallback = vi.fn();
        const secondCallback = vi.fn();
        const h = makeInteractionHarness({
            tool: "eraser",
            annotations: [stroke],
            removeLocalStroke,
            resolvePointsForAnnotation: () => [{ x: 40, y: 400 }, { x: 300, y: 400 }],
            eraseReflowHighlights: eraseReflowHighlights as FoliateInkInteractionHost["eraseReflowHighlights"],
        });
        h.interaction.configure({
            tool: "eraser",
            bookId: "book-1",
            onRemove: vi.fn(),
            onHighlightRemove: firstCallback,
        });
        h.interaction.configure({ onHighlightRemove: secondCallback });

        dispatchPointer(h.doc, "pointerdown", { clientX: 50, clientY: 400, pointerId: 1 });
        expect(order).toEqual(["ink:stroke-1", "highlight"]);
        expect(eraseReflowHighlights).toHaveBeenNthCalledWith(1, {
            doc: h.doc,
            sectionIndex: 0,
            points: [{ x: 50, y: 400 }],
        });
        expect(firstCallback).not.toHaveBeenCalled();
        expect(secondCallback).not.toHaveBeenCalled();

        dispatchPointer(h.doc, "pointermove", { clientX: 70, clientY: 420, pointerId: 1 });
        expect(order).toEqual(["ink:stroke-1", "highlight", "highlight"]);
        expect(eraseReflowHighlights).toHaveBeenNthCalledWith(2, {
            doc: h.doc,
            sectionIndex: 0,
            points: [{ x: 50, y: 400 }, { x: 70, y: 420 }],
        });
        expect(secondCallback).toHaveBeenCalledTimes(1);
        expect(secondCallback).toHaveBeenCalledWith([highlight]);
        expect(firstCallback).not.toHaveBeenCalled();
        h.interaction.destroy();
    });

    it("reports one deduped id-sorted highlight batch per non-empty result and skips empty results or a missing host method", () => {
        const highlightC = makeHighlightAnnotation("c-hl", "loc-c");
        const highlightA = makeHighlightAnnotation("a-hl", "loc-a");
        const highlightB = makeHighlightAnnotation("b-hl", "loc-b");
        const onHighlightRemove = vi.fn();
        const eraseReflowHighlights = vi.fn()
            .mockReturnValueOnce([highlightC, highlightA, highlightC, highlightB, highlightA])
            .mockReturnValue([]);
        const h = makeInteractionHarness({
            tool: "eraser",
            eraseReflowHighlights,
        });
        h.interaction.configure({ tool: "eraser", bookId: "book-1", onHighlightRemove });

        dispatchPointer(h.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 1 });
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(1);
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);
        expect(onHighlightRemove).toHaveBeenCalledWith([highlightA, highlightB, highlightC]);

        dispatchPointer(h.doc, "pointermove", { clientX: 30, clientY: 20, pointerId: 1 });
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(2);
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);

        dispatchPointer(h.doc, "pointerup", { clientX: 30, clientY: 20, pointerId: 1, button: 0 });
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(3);
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);
        h.interaction.destroy();

        const missingCallback = vi.fn();
        const missing = makeInteractionHarness({ tool: "eraser" });
        missing.interaction.configure({
            tool: "eraser",
            bookId: "book-1",
            onHighlightRemove: missingCallback,
        });
        expect(() => {
            dispatchPointer(missing.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 1 });
            dispatchPointer(missing.doc, "pointermove", { clientX: 30, clientY: 20, pointerId: 1 });
            dispatchPointer(missing.doc, "pointerup", { clientX: 30, clientY: 20, pointerId: 1, button: 0 });
        }).not.toThrow();
        expect(missingCallback).not.toHaveBeenCalled();
        missing.interaction.destroy();

        const emptyCallback = vi.fn();
        const empty = makeInteractionHarness({
            tool: "eraser",
            eraseReflowHighlights: vi.fn(() => []),
        });
        empty.interaction.configure({
            tool: "eraser",
            bookId: "book-1",
            onHighlightRemove: emptyCallback,
        });
        dispatchPointer(empty.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 1 });
        expect(emptyCallback).not.toHaveBeenCalled();
        empty.interaction.destroy();
    });

    it("contains host.eraseReflowHighlights failures to the segment while ink erasing and later segments continue", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const stroke = makeAnnotation("stroke-1", [
            { kind: "section", fx: 0.1, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        let inkRemoved = false;
        const removeLocalStroke = vi.fn((id: string) => {
            if (inkRemoved || id !== stroke.id) return undefined;
            inkRemoved = true;
            return stroke;
        });
        const laterHighlight = makeHighlightAnnotation("a-later", "loc-later");
        const hostError = new Error("host erase failed");
        const eraseReflowHighlights = vi.fn()
            .mockImplementationOnce(() => {
                throw hostError;
            })
            .mockReturnValueOnce([laterHighlight])
            .mockReturnValue([]);
        const onRemove = vi.fn();
        const onHighlightRemove = vi.fn();
        const h = makeInteractionHarness({
            tool: "eraser",
            annotations: [stroke],
            resolvePointsForAnnotation: () => [{ x: 40, y: 400 }, { x: 300, y: 400 }],
            removeLocalStroke,
            eraseReflowHighlights,
        });
        h.interaction.configure({
            tool: "eraser",
            bookId: "book-1",
            onRemove,
            onHighlightRemove,
        });

        expect(() => {
            dispatchPointer(h.doc, "pointerdown", { clientX: 50, clientY: 400, pointerId: 1 });
        }).not.toThrow();
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove).toHaveBeenCalledWith(stroke);
        expect(onHighlightRemove).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain("[foliate]");
        expect(warn.mock.calls[0][1]).toBe(hostError);
        expect(errorSpy).not.toHaveBeenCalled();
        expect(h.interaction.hasActiveGesture()).toBe(true);

        expect(() => {
            dispatchPointer(h.doc, "pointermove", { clientX: 70, clientY: 400, pointerId: 1 });
        }).not.toThrow();
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(2);
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);
        expect(onHighlightRemove).toHaveBeenCalledWith([laterHighlight]);
        expect(h.interaction.hasActiveGesture()).toBe(true);

        dispatchPointer(h.doc, "pointerup", { clientX: 70, clientY: 400, pointerId: 1, button: 0 });
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(3);
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);
        expect(h.interaction.hasActiveGesture()).toBe(false);
        h.interaction.destroy();
    });

    it("contains onHighlightRemove failures to the segment and keeps later segments and the gesture alive", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const first = makeHighlightAnnotation("a-first", "loc-1");
        const second = makeHighlightAnnotation("b-second", "loc-2");
        const received: Annotation[][] = [];
        const callbackError = new Error("callback failed");
        let callbackCalls = 0;
        const onHighlightRemove = vi.fn((removed: Annotation[]) => {
            callbackCalls += 1;
            if (callbackCalls === 1) throw callbackError;
            received.push(removed);
        });
        const eraseReflowHighlights = vi.fn()
            .mockReturnValueOnce([first])
            .mockReturnValueOnce([second])
            .mockReturnValue([]);
        const h = makeInteractionHarness({
            tool: "eraser",
            eraseReflowHighlights,
        });
        h.interaction.configure({
            tool: "eraser",
            bookId: "book-1",
            onHighlightRemove,
        });

        expect(() => {
            dispatchPointer(h.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 1 });
        }).not.toThrow();
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain("[foliate]");
        expect(warn.mock.calls[0][1]).toBe(callbackError);
        expect(h.interaction.hasActiveGesture()).toBe(true);

        expect(() => {
            dispatchPointer(h.doc, "pointermove", { clientX: 30, clientY: 20, pointerId: 1 });
        }).not.toThrow();
        expect(onHighlightRemove).toHaveBeenCalledTimes(2);
        expect(received).toEqual([[second]]);
        expect(h.interaction.hasActiveGesture()).toBe(true);

        dispatchPointer(h.doc, "pointerup", { clientX: 30, clientY: 20, pointerId: 1, button: 0 });
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(3);
        expect(onHighlightRemove).toHaveBeenCalledTimes(2);
        expect(h.interaction.hasActiveGesture()).toBe(false);
        h.interaction.destroy();
    });

    it("keeps already-erased text on pointer cancellation, stops later segment erasures, and preserves capture release", () => {
        const first = makeHighlightAnnotation("a-first", "loc-1");
        const second = makeHighlightAnnotation("b-second", "loc-2");
        const remaining = new Map<string, Annotation>([
            [first.id, first],
            [second.id, second],
        ]);
        const eraseReflowHighlights = vi.fn(() => {
            const next = remaining.values().next().value;
            if (!next) return [];
            remaining.delete(next.id);
            return [next];
        });
        const onHighlightRemove = vi.fn();
        const h = makeInteractionHarness({
            capture: true,
            tool: "eraser",
            eraseReflowHighlights,
        });
        h.interaction.configure({
            tool: "eraser",
            bookId: "book-1",
            onHighlightRemove,
        });

        dispatchPointer(h.doc, "pointerdown", { clientX: 10, clientY: 20, pointerId: 7 });
        expect(h.setPointerCapture).toHaveBeenCalledWith(7);
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(1);
        expect(onHighlightRemove).toHaveBeenCalledWith([first]);
        expect(remaining.has("a-first")).toBe(false);
        expect(remaining.has("b-second")).toBe(true);

        dispatchPointer(h.doc, "pointercancel", { pointerId: 7 });
        expect(h.releasePointerCapture).toHaveBeenCalledWith(7);
        expect(h.interaction.hasActiveGesture()).toBe(false);
        dispatchPointer(h.doc, "pointermove", { clientX: 30, clientY: 20, pointerId: 7 });
        dispatchPointer(h.doc, "pointerup", { clientX: 30, clientY: 20, pointerId: 7, button: 0 });
        expect(eraseReflowHighlights).toHaveBeenCalledTimes(1);
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);
        expect(remaining.has("a-first")).toBe(false);
        expect(remaining.has("b-second")).toBe(true);
        h.interaction.destroy();
    });

    it("keeps reflow eraser ink filtering and highlight host section identity limited to the gesture's loaded section", () => {
        const stroke0 = makeAnnotation("stroke-s0", [
            { kind: "section", fx: 0.1, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        const stroke1 = makeAnnotation("stroke-s1", [
            { kind: "section", fx: 0.1, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ], {
            ink: {
                version: 1,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 1,
                points: [
                    { kind: "section", fx: 0.1, fy: 0.5 },
                    { kind: "section", fx: 0.75, fy: 0.5 },
                ],
            },
        });
        const eraseReflowHighlights = vi.fn(() => [] as Annotation[]);
        const resolvePointsForAnnotation = vi.fn(() => [{ x: 40, y: 400 }, { x: 300, y: 400 }]);
        const removeLocalStroke = vi.fn((id: string) => id === stroke0.id ? stroke0 : undefined);
        const h = makeInteractionHarness({
            tool: "eraser",
            annotations: [stroke0, stroke1],
            removeLocalStroke,
            resolvePointsForAnnotation,
            eraseReflowHighlights,
        });

        dispatchPointer(h.doc, "pointerdown", { clientX: 50, clientY: 400, pointerId: 1 });
        expect(resolvePointsForAnnotation).toHaveBeenCalledTimes(1);
        expect(resolvePointsForAnnotation.mock.calls[0][0]).toBe(stroke0);
        expect(removeLocalStroke).toHaveBeenCalledTimes(1);
        expect(removeLocalStroke).toHaveBeenCalledWith("stroke-s0");
        expect(eraseReflowHighlights).toHaveBeenCalledWith({
            doc: h.doc,
            sectionIndex: 0,
            points: [{ x: 50, y: 400 }],
        });
        h.interaction.destroy();
    });

    it("never invokes reflow highlight erasure or onHighlightRemove on comic eraser paths", () => {
        const pageStroke = makeAnnotation("comic-stroke", [
            { kind: "section", fx: 0.25, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ], {
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 2,
                pageNumber: 1,
                points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }],
            },
            pageNumber: 1,
            location: "ink:comic:1",
        });
        const eraseReflowHighlights = vi.fn(() => [] as Annotation[]);
        const onHighlightRemove = vi.fn();
        const onRemove = vi.fn();
        const comicSurfaces: ComicPageSurface[] = [];
        const h = makeInteractionHarness({
            configure: false,
            isComic: true,
            comicSurfaces,
            annotations: [pageStroke],
            removeLocalStroke: vi.fn((id: string) => id === pageStroke.id ? pageStroke : undefined),
            eraseReflowHighlights,
        });
        const image = h.doc.createElement("img");
        h.doc.body.appendChild(image);
        const rect = { left: 10, top: 20, width: 200, height: 300 };
        const surface: ComicPageSurface = {
            sectionIndex: 0,
            pageNumber: 1,
            doc: h.doc,
            image,
            overlayer: h.mock.overlayer as any,
            eventRoot: h.doc,
            styleElements: [],
            cursorElements: [],
            getImageRect: () => rect,
            getDisplayScale: () => 1,
            normalizedToOverlay: (point) => ({
                x: rect.left + point.x * rect.width,
                y: rect.top + point.y * rect.height,
            }),
            normalizedToDisplay: (point) => ({
                x: rect.left + point.x * rect.width,
                y: rect.top + point.y * rect.height,
            }),
            pointerToNormalized: (point) => ({
                x: (point.x - rect.left) / rect.width,
                y: (point.y - rect.top) / rect.height,
            }),
        };
        comicSurfaces.push(surface);
        h.interaction.configure({
            tool: "eraser",
            bookId: "book-1",
            onRemove,
            onHighlightRemove,
        });

        dispatchPointer(h.doc, "pointerdown", { clientX: 60, clientY: 170, pointerId: 1 });
        expect(onRemove).toHaveBeenCalledWith(pageStroke);
        dispatchPointer(h.doc, "pointermove", { clientX: 80, clientY: 170, pointerId: 1 });
        dispatchPointer(h.doc, "pointerup", { clientX: 80, clientY: 170, pointerId: 1, button: 0 });
        expect(eraseReflowHighlights).not.toHaveBeenCalled();
        expect(onHighlightRemove).not.toHaveBeenCalled();
        h.interaction.destroy();
    });
});

function installAnimationFrames() {
    let nextId = 1;
    const frames = new Map<number, FrameRequestCallback>();
    const requestFrame = vi.fn((callback: FrameRequestCallback) => {
        const id = nextId++;
        frames.set(id, callback);
        return id;
    });
    const cancelFrame = vi.fn((id: number) => {
        frames.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", requestFrame);
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);
    return { requestFrame, cancelFrame, frames };
}

function makeBlockRendererHarness(id: string) {
    const harness = makeRendererHarness();
    harness.resolveNavigation.mockImplementation((target: string) =>
        target === "block"
            ? { index: 0, anchor: () => harness.paragraph }
            : undefined,
    );
    harness.renderer.add(makeAnnotation(id, [
        { kind: "block", locator: "block", dx: 5, dy: 5 },
        { kind: "block", locator: "block", dx: 25, dy: 15 },
    ]));
    harness.mock.addInk.mockClear();
    harness.resolveNavigation.mockClear();
    return harness;
}

function makeDenseV2Points(count: number, offset = 0): InkPointAnchorV2[] {
    return Array.from({ length: count }, (_, index) => {
        const n = index + offset;
        switch (n % 3) {
            case 0:
                return { kind: "block", locator: "block-a", dxEm: (n % 17) * 0.25, dyEm: 1 + (n % 7) * 0.125 };
            case 1:
                return { kind: "block", locator: "block-b", dxEm: 1 + (n % 11) * 0.5, dyEm: (n % 5) * 0.5 };
            default:
                return { kind: "box", locator: "media", fx: (n % 9) / 8, fy: 0.5 };
        }
    });
}

describe("FoliateInkRenderer v2 cache and refresh coalescing", () => {
    it("bounds measurements for multiple dense v2 strokes per layout generation and refresh", () => {
        const { renderer, doc, mock, resolveNavigation } = makeRendererHarness();
        Object.defineProperty(doc, "defaultView", { configurable: true, value: window });
        doc.body.innerHTML = "<p id='dense-a'>Alpha</p><p id='dense-b'>Beta</p><img id='dense-media'>";
        const pA = doc.getElementById("dense-a")!;
        const pB = doc.getElementById("dense-b")!;
        const img = doc.getElementById("dense-media")!;

        const rectCounts = new Map<Element, number>();
        const trackRect = (element: Element, initial: RectInit) => {
            let current = initial;
            Object.defineProperty(element, "getBoundingClientRect", {
                configurable: true,
                writable: true,
                value: () => {
                    rectCounts.set(element, (rectCounts.get(element) ?? 0) + 1);
                    return domRect(current);
                },
            });
            return (next: RectInit) => {
                current = next;
            };
        };
        const setPABox = trackRect(pA, { left: 10, top: 20, width: 100, height: 30 });
        trackRect(pB, { left: 10, top: 60, width: 200, height: 40 });
        trackRect(img, { left: 20, top: 120, width: 200, height: 100 });
        const styleCounts = new Map<Element, number>();
        const getStyle = vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => {
            styleCounts.set(element, (styleCounts.get(element) ?? 0) + 1);
            return {
                fontSize: element === pB ? "24px" : "18px",
                getPropertyValue: () => "",
            } as unknown as CSSStyleDeclaration;
        });
        // Theme color resolution also reads computed style on the document
        // root; count only the anchored ink elements' measurements.
        const inkStyleCallCount = () => getStyle.mock.calls.filter(
            ([element]) => element === pA || element === pB || element === img,
        ).length;
        resolveNavigation.mockImplementation((target: string) => {
            if (target === "block-a") return { index: 0, anchor: () => pA };
            if (target === "block-b") return { index: 0, anchor: () => pB };
            if (target === "media") return { index: 0, anchor: () => img };
            return undefined;
        });

        const annotations = [0, 1, 2].map((offset) => makeAnnotation(`dense-${offset}`, [], {
            ink: {
                version: 2,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 0,
                points: makeDenseV2Points(1024, offset),
            },
        }));
        renderer.loadInkAnnotations(annotations);
        renderer.renderForSection(0, true);

        expect(mock.addInk).toHaveBeenCalledTimes(3);
        for (const annotation of annotations) {
            const stroke = mock.strokes.get(annotation.id);
            expect(stroke?.points).toHaveLength(1024);
            expect(stroke?.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
        }
        expect(mock.strokes.get("dense-0")?.points.slice(0, 3)).toEqual([
            { x: 10, y: 38 },
            { x: 46, y: 72 },
            { x: 70, y: 170 },
        ]);
        expect(inkStyleCallCount()).toBe(2);
        expect(styleCounts.get(pA)).toBe(1);
        expect(styleCounts.get(pB)).toBe(1);
        expect(styleCounts.get(img)).toBeUndefined();
        expect(rectCounts.get(pA)).toBe(1);
        expect(rectCounts.get(pB)).toBe(1);
        expect(rectCounts.get(img)).toBe(1);

        // Forced re-render in the same layout generation reuses both the
        // measurement cache and cached points without redrawing.
        mock.addInk.mockClear();
        renderer.renderForSection(0, true);
        expect(mock.addInk).not.toHaveBeenCalled();
        expect(inkStyleCallCount()).toBe(2);
        expect(rectCounts.get(pA)).toBe(1);
        expect(rectCounts.get(pB)).toBe(1);
        expect(rectCounts.get(img)).toBe(1);

        // A real invalidation measures each unique element once in the new
        // generation and redraws changed strokes with fresh geometry.
        setPABox({ left: 30, top: 40, width: 100, height: 30 });
        renderer.invalidateLayout({ refreshNow: true, schedule: false });
        expect(mock.addInk).toHaveBeenCalledTimes(3);
        expect(mock.strokes.get("dense-0")?.points.slice(0, 3)).toEqual([
            { x: 30, y: 58 },
            { x: 46, y: 72 },
            { x: 70, y: 170 },
        ]);
        expect(inkStyleCallCount()).toBe(4);
        expect(styleCounts.get(pA)).toBe(2);
        expect(styleCounts.get(pB)).toBe(2);
        expect(rectCounts.get(pA)).toBe(2);
        expect(rectCounts.get(pB)).toBe(2);
        expect(rectCounts.get(img)).toBe(2);

        // Coalesced scheduled refreshes do no work until the single frame runs,
        // and the frame measures each unique element only once more.
        const { requestFrame, frames } = installAnimationFrames();
        mock.addInk.mockClear();
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        expect(requestFrame).toHaveBeenCalledTimes(1);
        expect(frames.size).toBe(1);
        expect(inkStyleCallCount()).toBe(4);
        expect(rectCounts.get(pA)).toBe(2);
        const frame = Array.from(frames.values())[0];
        frames.clear();
        frame(16);
        expect(inkStyleCallCount()).toBe(6);
        expect(styleCounts.get(pA)).toBe(3);
        expect(styleCounts.get(pB)).toBe(3);
        expect(rectCounts.get(pA)).toBe(3);
        expect(rectCounts.get(pB)).toBe(3);
        expect(rectCounts.get(img)).toBe(3);
        expect(mock.addInk).not.toHaveBeenCalled();

        for (const annotation of annotations) {
            expect(mock.strokes.get(annotation.id)?.points).toHaveLength(1024);
        }
    });

    it("reuses computed font size and box measurements within one layout generation", () => {
        const p = document.createElement("p");
        document.body.appendChild(p);
        let measureCount = 0;
        Object.defineProperty(p, "getBoundingClientRect", {
            configurable: true,
            value: () => { measureCount += 1; return { left: 10, top: 20, width: 100, height: 30, right: 110, bottom: 50, x: 10, y: 20, toJSON: () => ({}) } as DOMRect; },
        });
        const getStyle = vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px" } as CSSStyleDeclaration);
        const cache = new ReflowV2MeasurementCache();
        const view = { resolveNavigation: () => ({ index: 0, anchor: () => p }) };
        const payload: InkReflowPayloadV2 = {
            version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
            points: [
                { kind: "block", locator: "b", dxEm: 0.5, dyEm: 0.5 },
                { kind: "block", locator: "b", dxEm: 1, dyEm: 1 },
            ],
        };
        expect(resolveReflowV2StrokePoints(payload, { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache }))
            .toEqual([{ x: 19, y: 29 }, { x: 28, y: 38 }]);
        expect(getStyle).toHaveBeenCalledTimes(1);
        expect(measureCount).toBe(1);
        cache.clear();
        resolveReflowV2StrokePoints(payload, { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache });
        expect(getStyle).toHaveBeenCalledTimes(2);
        expect(measureCount).toBe(2);
    });

    it("coalesces consecutive deferrals into one frame and draws explicit invalidations synchronously", () => {
        const { renderer, doc, mock } = makeRendererHarness();
        const annotation = makeAnnotation("ink-1", [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        renderer.add(annotation);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        mock.addInk.mockClear();

        const { requestFrame, cancelFrame, frames } = installAnimationFrames();

        mockElementRect(doc.documentElement, { left: 0, top: 0, width: 500, height: 800 });
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        expect(mock.addInk).not.toHaveBeenCalled();
        expect(requestFrame).toHaveBeenCalledTimes(1);
        expect(cancelFrame).not.toHaveBeenCalled();
        expect(frames.size).toBe(1);
        const frame = Array.from(frames.values())[0];
        frames.clear();
        frame(16);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 250, y: 400 }, { x: 375, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );

        mock.addInk.mockClear();
        mockElementRect(doc.documentElement, { left: 0, top: 0, width: 550, height: 800 });
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        expect(mock.addInk).not.toHaveBeenCalled();
        expect(requestFrame).toHaveBeenCalledTimes(2);
        expect(frames.size).toBe(1);
        const nextFrame = Array.from(frames.values())[0];
        frames.clear();
        nextFrame(16);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 275, y: 400 }, { x: 412.5, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );

        mock.addInk.mockClear();
        requestFrame.mockClear();
        cancelFrame.mockClear();
        mockElementRect(doc.documentElement, { left: 0, top: 0, width: 600, height: 800 });
        renderer.invalidateLayout();
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 300, y: 400 }, { x: 450, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );
        expect(requestFrame).not.toHaveBeenCalled();
        expect(cancelFrame).not.toHaveBeenCalled();
    });

    it("cancels a pending scheduled frame when synchronous invalidation refreshes", () => {
        const { renderer, paragraph, mock, resolveNavigation } = makeBlockRendererHarness("ink-1");
        const { requestFrame, cancelFrame, frames } = installAnimationFrames();

        mockElementRect(paragraph, { left: 100, top: 200, width: 300, height: 120 });
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        expect(requestFrame).toHaveBeenCalledTimes(1);
        expect(mock.addInk).not.toHaveBeenCalled();
        expect(resolveNavigation).not.toHaveBeenCalled();
        const frameId = Array.from(frames.keys())[0];
        const staleFrame = frames.get(frameId)!;

        mockElementRect(paragraph, { left: 200, top: 300, width: 300, height: 120 });
        renderer.invalidateLayout();
        expect(cancelFrame).toHaveBeenCalledWith(frameId);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 205, y: 305 }, { x: 225, y: 315 }],
            getHighlightSolidColor("blue"),
            3,
        );
        const resolutionsAfterSyncRefresh = resolveNavigation.mock.calls.length;
        expect(resolutionsAfterSyncRefresh).toBeGreaterThan(0);

        staleFrame(16);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(resolveNavigation.mock.calls.length).toBe(resolutionsAfterSyncRefresh);
    });

    it("refreshes synchronously when requestAnimationFrame is unavailable", () => {
        const { renderer, doc, mock } = makeRendererHarness();
        const annotation = makeAnnotation("ink-1", [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        renderer.add(annotation);
        mock.addInk.mockClear();

        vi.stubGlobal("requestAnimationFrame", undefined);
        mockElementRect(doc.documentElement, { left: 0, top: 0, width: 500, height: 800 });
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 250, y: 400 }, { x: 375, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );

        mock.addInk.mockClear();
        mockElementRect(doc.documentElement, { left: 0, top: 0, width: 600, height: 800 });
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 300, y: 400 }, { x: 450, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("clears renderer measurements and cached points on invalidation, reload, and scheduled refresh", () => {
        const { renderer, paragraph, mock, resolveNavigation } = makeRendererHarness();
        resolveNavigation.mockImplementation((target: string) =>
            target === "block"
                ? { index: 0, anchor: () => paragraph }
                : undefined,
        );
        let rect = { left: 10, top: 20, width: 100, height: 30 };
        let measureCount = 0;
        Object.defineProperty(paragraph, "getBoundingClientRect", {
            configurable: true,
            value: () => {
                measureCount += 1;
                return domRect(rect);
            },
        });
        let styleCount = 0;
        vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => {
            if (element === paragraph) styleCount += 1;
            return { fontSize: "18px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration;
        });
        const annotation = makeAnnotation("v2-cache", [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ], {
            ink: {
                version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
                points: [
                    { kind: "block", locator: "block", dxEm: 0.5, dyEm: 0.5 },
                    { kind: "block", locator: "block", dxEm: 1, dyEm: 1 },
                ],
            },
        });
        renderer.add(annotation);
        expect(measureCount).toBe(1);
        expect(styleCount).toBe(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "v2-cache",
            [{ x: 19, y: 29 }, { x: 28, y: 38 }],
            getHighlightSolidColor("blue"),
            3,
        );

        renderer.renderForSection(0, true);
        expect(measureCount).toBe(1);
        expect(styleCount).toBe(1);

        renderer.invalidateLayout();
        expect(measureCount).toBe(2);
        expect(styleCount).toBe(2);

        renderer.loadInkAnnotations([annotation]);
        renderer.renderForSection(0, true);
        expect(measureCount).toBe(3);
        expect(styleCount).toBe(3);

        const { frames } = installAnimationFrames();
        rect = { left: 100, top: 200, width: 100, height: 30 };
        mock.addInk.mockClear();
        renderer.invalidateLayout({ refreshNow: false, schedule: true });
        expect(frames.size).toBe(1);
        expect(measureCount).toBe(3);
        expect(styleCount).toBe(3);
        renderer.renderForSection(0, true);
        expect(measureCount).toBe(4);
        expect(styleCount).toBe(4);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "v2-cache",
            [{ x: 109, y: 209 }, { x: 118, y: 218 }],
            getHighlightSolidColor("blue"),
            3,
        );

        rect = { left: 200, top: 300, width: 100, height: 30 };
        mock.addInk.mockClear();
        const frame = Array.from(frames.values())[0];
        frames.clear();
        frame(16);
        expect(measureCount).toBe(5);
        expect(styleCount).toBe(5);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "v2-cache",
            [{ x: 209, y: 309 }, { x: 218, y: 318 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("cancels pending scheduled refresh on resetForNewBook and destroy", () => {
        const first = makeBlockRendererHarness("ink-reset");
        const firstQueue = installAnimationFrames();
        mockElementRect(first.paragraph, { left: 100, top: 200, width: 300, height: 120 });
        first.renderer.invalidateLayout({ refreshNow: false, schedule: true });
        const resetFrameId = Array.from(firstQueue.frames.keys())[0];
        const resetFrame = firstQueue.frames.get(resetFrameId)!;
        first.renderer.resetForNewBook();
        expect(firstQueue.cancelFrame).toHaveBeenCalledWith(resetFrameId);
        resetFrame(16);
        expect(first.mock.addInk).not.toHaveBeenCalled();
        expect(first.resolveNavigation).not.toHaveBeenCalled();

        const second = makeBlockRendererHarness("ink-destroy");
        const secondQueue = installAnimationFrames();
        mockElementRect(second.paragraph, { left: 100, top: 200, width: 300, height: 120 });
        second.renderer.invalidateLayout({ refreshNow: false, schedule: true });
        const destroyFrameId = Array.from(secondQueue.frames.keys())[0];
        const destroyFrame = secondQueue.frames.get(destroyFrameId)!;
        second.renderer.destroy();
        expect(secondQueue.cancelFrame).toHaveBeenCalledWith(destroyFrameId);
        destroyFrame(16);
        expect(second.mock.addInk).not.toHaveBeenCalled();
        expect(second.resolveNavigation).not.toHaveBeenCalled();
    });
});

// @vitest-environment jsdom
import { act, useCallback, useEffect, useMemo, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(async () => null),
}));

import { getHighlightSolidColor } from "../src/core/lib/design-tokens";
import { INK_PLACEHOLDER_TEXT } from "../src/core/lib/ink-annotation";
import { useLibraryStore } from "../src/core/store";
import type { Annotation, InkReflowPayloadV2 } from "../src/core/types";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import { ReaderAnnotationsPanel } from "../src/features/reader/components/ReaderAnnotationsPanel";
import {
    useActiveDocumentAnnotations,
    useInkEngineSync,
} from "../src/features/reader/hooks/useReactiveDocumentAnnotations";
import { useReaderAnnotationController } from "../src/features/reader/hooks/useReaderAnnotationController";
import {
    applyReaderReflowInkAdd,
    applyReaderReflowInkRemove,
    navigateToInkAnnotation,
    removeAnnotationFromPanel,
    type InkEngineHandle,
} from "../src/features/reader/lib/ink-reader";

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

function makeSectionDoc() {
    const doc = document.implementation.createHTMLDocument("section");
    doc.body.innerHTML = "<p>Hello reflow world</p>";
    mockElementRect(doc.documentElement, { left: 0, top: 0, width: 400, height: 800 });
    const paragraph = doc.querySelector("p") as HTMLParagraphElement;
    mockElementRect(paragraph, { left: 0, top: 0, width: 300, height: 120 });
    return { doc, paragraph };
}

function makeOverlayerMock() {
    const strokes = new Map<string, { points: Array<{ x: number; y: number }>; color: string; width: number }>();
    const addInk = vi.fn((key: string, points: Array<{ x: number; y: number }>, color: string, width: number) => {
        if (key === "__ink_preview__") strokes.delete(key);
        strokes.set(key, { points: points.map((point) => ({ ...point })), color, width });
    });
    const removeInk = vi.fn((key: string) => {
        strokes.delete(key);
    });
    const clearInk = vi.fn(() => strokes.clear());
    return {
        overlayer: {
            addInk,
            removeInk,
            clearInk,
            redraw: vi.fn(),
            hitTest: vi.fn(() => []),
        },
        addInk,
        removeInk,
        strokes,
    };
}

function dispatchPointer(
    target: EventTarget,
    type: string,
    init: { clientX: number; clientY: number; pointerId?: number; buttons?: number },
) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, {
        clientX: { value: init.clientX },
        clientY: { value: init.clientY },
        button: { value: 0 },
        buttons: { value: init.buttons ?? (type === "pointerup" || type === "pointercancel" ? 0 : 1) },
        pointerId: { value: init.pointerId ?? 1 },
        pointerType: { value: "mouse" },
        isPrimary: { value: true },
        relatedTarget: { value: null },
    });
    target.dispatchEvent(event);
    return event;
}

function drawStroke(target: EventTarget, points: Array<{ x: number; y: number }>) {
    const first = points[0]!;
    dispatchPointer(target, "pointerdown", { clientX: first.x, clientY: first.y, pointerId: 4, buttons: 1 });
    for (const point of points.slice(1)) {
        dispatchPointer(target, "pointermove", { clientX: point.x, clientY: point.y, pointerId: 4, buttons: 1 });
    }
    const last = points[points.length - 1]!;
    dispatchPointer(target, "pointerup", { clientX: last.x, clientY: last.y, pointerId: 4, buttons: 0 });
}

const engines: FoliateEngine[] = [];

function makeEngineHarness() {
    const engine = new FoliateEngine({});
    engines.push(engine);
    const section = makeSectionDoc();
    const mock = makeOverlayerMock();
    const contents = [{ index: 0, doc: section.doc, overlayer: mock.overlayer }];
    const view = Object.assign(new EventTarget(), {
        renderer: {
            getContents: () => contents,
            render: vi.fn(),
            setStyles: vi.fn(),
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
        },
        resolveNavigation: vi.fn((target: string) => {
            if (target === "epubcfi(/6/2!/4/2)") {
                return { index: 0, anchor: () => section.paragraph };
            }
            return undefined;
        }),
        resolveCFI: vi.fn(),
        goTo: vi.fn(async () => undefined),
        next: vi.fn(async () => undefined),
        prev: vi.fn(async () => undefined),
        addAnnotation: vi.fn(async () => undefined),
        deleteAnnotation: vi.fn(async () => undefined),
        search: vi.fn(() => {
            throw new Error("placeholder text search must not run for ink");
        }),
        getCFI: vi.fn(() => "epubcfi(/6/2!/4/2)"),
    });
    Object.assign(engine as object, { view, book: {} });
    return { engine, view, section, mock };
}

interface ReaderInkFlowHarnessProps {
    engine: FoliateEngine;
    docId: string;
    chapterContext?: { chapterTitle?: string; chapterIndex?: number; articleTitle?: string };
}

function ReaderInkFlowHarness({ engine, docId, chapterContext }: ReaderInkFlowHarnessProps) {
    const annotations = useActiveDocumentAnnotations(docId);
    const engineRef = useRef<InkEngineHandle | null>(engine);
    engineRef.current = engine;
    useInkEngineSync({ activeDocId: docId, annotations, enabled: true, engineRef });

    const addAnnotation = useLibraryStore((state) => state.addAnnotation);
    const removeAnnotation = useLibraryStore((state) => state.removeAnnotation);
    const restoreAnnotation = useLibraryStore((state) => state.restoreAnnotation);
    const getBookAnnotations = useLibraryStore((state) => state.getBookAnnotations);

    const applyAdd = useCallback((annotation: Annotation) => {
        addAnnotation(annotation);
    }, [addAnnotation]);
    const applyRemove = useCallback((annotationId: string) => {
        removeAnnotation(annotationId);
    }, [removeAnnotation]);
    const applyRestore = useCallback((annotation: Annotation) => {
        restoreAnnotation(annotation);
    }, [restoreAnnotation]);

    const historyActions = useMemo(() => ({
        addAnnotation: applyAdd,
        restoreAnnotation: applyRestore,
        removeAnnotation: applyRemove,
    }), [applyAdd, applyRemove, applyRestore]);
    const controller = useReaderAnnotationController({ actions: historyActions });
    const recordInkHistory = useCallback(
        (operation: Parameters<typeof controller.pushOperation>[0]) => controller.pushOperation(operation),
        [controller.pushOperation],
    );

    const mutationHandlers = useMemo(() => ({
        applyAdd,
        applyRemove,
        recordHistory: recordInkHistory,
    }), [applyAdd, applyRemove, recordInkHistory]);

    useEffect(() => {
        engine.setInkDrawing({
            tool: "pen",
            color: "blue",
            widthLevel: 2,
            bookId: docId,
            onAdd: (annotation) => applyReaderReflowInkAdd(annotation, mutationHandlers, chapterContext),
            onRemove: (annotation) => applyReaderReflowInkRemove(annotation, mutationHandlers),
        });
        return () => engine.setInkDrawing({ tool: "none" });
    }, [chapterContext, docId, engine, mutationHandlers]);

    const handlePanelDelete = useCallback((annotationId: string) => {
        removeAnnotationFromPanel({
            annotationId,
            annotations,
            activeDocId: docId,
            isPdfFormat: false,
            getBookAnnotations,
            onPdfRemove: (id) => removeAnnotation(id),
            onTextRemove: (id) => removeAnnotation(id),
            applyInkRemove: applyRemove,
            recordInkHistory,
        });
    }, [
        annotations,
        docId,
        applyRemove,
        getBookAnnotations,
        recordInkHistory,
        removeAnnotation,
    ]);

    const handleNavigate = useCallback((_location: string, annotation?: Annotation) => {
        if (!annotation) return;
        void navigateToInkAnnotation(annotation, {
            isPdfFormat: false,
            viewportGoToInkAnnotation: (target) => engine.goToInkAnnotation(target),
        });
    }, [engine]);

    return (
        <>
            <ReaderAnnotationsPanel
                bookId={docId}
                visible
                onClose={() => undefined}
                onNavigate={handleNavigate}
                onDelete={handlePanelDelete}
            />
            <button type="button" data-undo onClick={() => controller.undo()}>Undo</button>
            <button type="button" data-redo onClick={() => controller.redo()}>Redo</button>
            <span data-undo-depth>{controller.undoStackRef.current.length}</span>
            <span data-redo-depth>{controller.redoStackRef.current.length}</span>
        </>
    );
}

function tabButton(label: string): HTMLButtonElement {
    const header = document.body.querySelector(".reader-panel-header");
    const button = Array.from(header?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(
        (candidate) => candidate.textContent?.includes(label),
    );
    if (!button) throw new Error(`Missing tab button ${label}`);
    return button;
}

function inkRows(): HTMLElement[] {
    return Array.from(document.body.querySelectorAll<HTMLElement>("[data-ink-row]"));
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
            // Ignore teardown errors from failed mocks.
        }
    }
    useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
    vi.clearAllMocks();
});

describe("reader ink end-to-end flow", () => {
    it("draws through FoliateEngine into the store, deletes from the Ink panel, restores through history, and re-renders the stroke", async () => {
        const { engine, view, section, mock } = makeEngineHarness();
        act(() => {
            root?.render(<ReaderInkFlowHarness engine={engine} docId="book-1" />);
        });

        // Draw on the real engine → helper records history → store updates →
        // reactive slice syncs → renderer draws the committed stroke.
        act(() => {
            drawStroke(section.doc, [
                { x: 10, y: 20 },
                { x: 30, y: 20 },
                { x: 50, y: 20 },
            ]);
        });

        const drawn = useLibraryStore.getState().getBookAnnotations("book-1");
        expect(drawn).toHaveLength(1);
        const strokeId = drawn[0]!.id;
        expect(drawn[0]).toMatchObject({
            id: strokeId,
            bookId: "book-1",
            type: "note",
            selectedText: INK_PLACEHOLDER_TEXT,
            location: "epubcfi(/6/2!/4/2)",
        });
        expect((drawn[0]!.ink as InkReflowPayloadV2).version).toBe(2);
        expect((drawn[0]!.ink as InkReflowPayloadV2).points).toEqual([
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 0.55556, dyEm: 1.11111 },
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 2.77778, dyEm: 1.11111 },
        ]);
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual([strokeId]);
        expect(mock.strokes.get(strokeId)).toMatchObject({
            color: getHighlightSolidColor("blue"),
            width: 3,
            points: [{ x: 10, y: 20 }, { x: 50, y: 20 }],
        });
        // The engine seeds the just-drawn stroke locally; the store roundtrip
        // must not draw a duplicate copy of it.
        expect(mock.addInk.mock.calls.filter(([key]) => key === strokeId)).toHaveLength(1);
        expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("1");

        // The annotation panel lists the live stroke in its Ink tab and Jump
        // navigates through the dedicated anchor path without text search.
        act(() => tabButton("Ink").click());
        expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual([strokeId]);
        expect(inkRows()[0]!.getAttribute("data-ink-color")).toBe("blue");

        const jump = inkRows()[0]!.querySelector<HTMLButtonElement>('button[aria-label="Jump to this ink annotation"]');
        await act(async () => {
            jump?.click();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(view.goTo).toHaveBeenCalledWith("epubcfi(/6/2!/4/2)");
        expect(view.search).not.toHaveBeenCalled();

        // Panel deletion removes the store row, records one session history
        // operation and its deletion tombstone, and removes the rendered path.
        const deleteButton = inkRows()[0]!.querySelector<HTMLButtonElement>(
            'button[aria-label="Delete ink annotation"]',
        );
        act(() => deleteButton?.click());

        expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === strokeId)).toBe(false);
        const tombstone = useLibraryStore.getState().deletionTombstones.find(
            (entry) => entry.entityType === "annotation" && entry.entityId === strokeId,
        );
        expect(tombstone).toBeTruthy();
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(mock.strokes.has(strokeId)).toBe(false);
        expect(inkRows()).toHaveLength(0);
        expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("2");
        expect(document.querySelector("[data-redo-depth]")?.textContent).toBe("0");

        // Undo restores the original id with a strictly newer stamp, prunes the
        // tombstone, re-adds to the engine, and redraws the stroke in the overlay.
        act(() => document.querySelector<HTMLButtonElement>("[data-undo]")?.click());

        const restored = useLibraryStore.getState().annotations.find((annotation) => annotation.id === strokeId);
        expect(restored).toBeTruthy();
        expect(restored?.ink).toEqual(drawn[0]!.ink);
        expect(new Date(restored!.updatedAt!).getTime()).toBeGreaterThan(new Date(tombstone!.deletedAt).getTime());
        expect(useLibraryStore.getState().deletionTombstones.some((entry) => entry.entityId === strokeId)).toBe(false);
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual([strokeId]);
        expect(mock.strokes.get(strokeId)).toMatchObject({
            color: getHighlightSolidColor("blue"),
            width: 3,
            // Re-added from the stored v2 em anchors resolved at font size 18.
            points: [{ x: 10.00008, y: 19.99998 }, { x: 50.00004, y: 19.99998 }],
        });
        expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual([strokeId]);
        expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("1");
        expect(document.querySelector("[data-redo-depth]")?.textContent).toBe("1");

        // Redo removes the restored stroke again everywhere.
        act(() => document.querySelector<HTMLButtonElement>("[data-redo]")?.click());

        expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === strokeId)).toBe(false);
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(mock.strokes.has(strokeId)).toBe(false);
        expect(inkRows()).toHaveLength(0);
        expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("2");
        expect(document.querySelector("[data-redo-depth]")?.textContent).toBe("0");

        // A separate store-only add (no engine local stroke) also reaches the
        // renderer and panel through reactive sync.
        const externalInk: Annotation = {
            id: "external-ink",
            bookId: "book-1",
            referenceId: "book-1",
            type: "note",
            location: "epubcfi(/6/2!/4/2)",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "orange",
            createdAt: new Date("2026-12-15T12:01:00.000Z"),
            updatedAt: new Date("2026-12-15T12:01:00.000Z"),
            ink: {
                version: 1,
                kind: "reflow",
                color: "orange",
                widthLevel: 3,
                sectionIndex: 0,
                points: [
                    { kind: "block", locator: "epubcfi(/6/2!/4/2)", dx: 120, dy: 60 },
                    { kind: "block", locator: "epubcfi(/6/2!/4/2)", dx: 180, dy: 60 },
                ],
            },
        };
        act(() => {
            useLibraryStore.getState().addAnnotation(externalInk);
        });
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual(["external-ink"]);
        expect(mock.addInk.mock.calls.filter(([key]) => key === "external-ink")).toHaveLength(1);
        expect(mock.strokes.get("external-ink")).toMatchObject({
            color: getHighlightSolidColor("orange"),
            width: 5,
            points: [{ x: 120, y: 60 }, { x: 180, y: 60 }],
        });
        expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual(["external-ink"]);
        expect(inkRows()[0]!.getAttribute("data-ink-color")).toBe("orange");
    });

    it("attaches current chapter metadata to an engine-drawn reflow stroke for the Ink tab", async () => {
        const { engine, section } = makeEngineHarness();
        const chapterContext = { chapterTitle: "Chapter 3: Marked Up", chapterIndex: 2 };
        act(() => {
            root?.render(
                <ReaderInkFlowHarness engine={engine} docId="book-1" chapterContext={chapterContext} />,
            );
        });

        act(() => {
            drawStroke(section.doc, [
                { x: 10, y: 20 },
                { x: 50, y: 20 },
            ]);
        });

        const drawn = useLibraryStore.getState().getBookAnnotations("book-1");
        expect(drawn).toHaveLength(1);
        expect(drawn[0]).toMatchObject({
            chapterTitle: "Chapter 3: Marked Up",
            chapterIndex: 2,
        });
        expect(drawn[0]!.ink).toMatchObject({ version: 2, kind: "reflow", sectionIndex: 0 });

        act(() => tabButton("Ink").click());
        expect(inkRows()).toHaveLength(1);
        expect(inkRows()[0]!.textContent).toContain("Chapter 3: Marked Up");
    });

    it("scales v2 reflow ink on layout refresh, jumps via the Ink tab, and erases the scaled stroke with undo", async () => {
        const { engine, view, section, mock } = makeEngineHarness();
        Object.defineProperty(section.doc, "defaultView", { configurable: true, value: window });
        section.paragraph.style.fontSize = "18px";
        mockElementRect(section.paragraph, { left: 0, top: 0, width: 300, height: 120 });
        act(() => {
            root?.render(<ReaderInkFlowHarness engine={engine} docId="book-1" />);
        });

        act(() => {
            drawStroke(section.doc, [
                { x: 10, y: 20 },
                { x: 30, y: 20 },
                { x: 50, y: 20 },
            ]);
        });

        const drawn = useLibraryStore.getState().getBookAnnotations("book-1");
        expect(drawn).toHaveLength(1);
        const strokeId = drawn[0]!.id;
        const ink = drawn[0]!.ink as InkReflowPayloadV2;
        expect(ink.version).toBe(2);
        expect(ink.points).toEqual([
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 0.55556, dyEm: 1.11111 },
            { kind: "block", locator: "epubcfi(/6/2!/4/2)", dxEm: 2.77778, dyEm: 1.11111 },
        ]);
        expect(mock.strokes.get(strokeId)?.points).toEqual([{ x: 10, y: 20 }, { x: 50, y: 20 }]);

        // Double the anchored block's font and move its box; the v2 em offsets
        // and box origin must both re-resolve on layout refresh.
        section.paragraph.style.fontSize = "36px";
        mockElementRect(section.paragraph, { left: 20, top: 40, width: 300, height: 120 });
        act(() => engine.refreshInkLayout());

        const scaled = mock.strokes.get(strokeId)?.points ?? [];
        expect(scaled).toHaveLength(2);
        expect(scaled[0]!.x).toBeCloseTo(20 + 0.55556 * 36, 5);
        expect(scaled[0]!.y).toBeCloseTo(40 + 1.11111 * 36, 5);
        expect(scaled[1]!.x).toBeCloseTo(20 + 2.77778 * 36, 5);
        expect(scaled[1]!.y).toBeCloseTo(40 + 1.11111 * 36, 5);
        expect(mock.addInk.mock.calls.some(([key]) => key === strokeId)).toBe(true);

        // Ink row Jump uses the dedicated block locator navigation, never text search.
        act(() => tabButton("Ink").click());
        expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual([strokeId]);
        const jump = inkRows()[0]!.querySelector<HTMLButtonElement>(
            'button[aria-label="Jump to this ink annotation"]',
        );
        await act(async () => {
            jump?.click();
            await Promise.resolve();
            await Promise.resolve();
        });
        expect(view.goTo).toHaveBeenCalledWith("epubcfi(/6/2!/4/2)");
        expect(view.search).not.toHaveBeenCalled();

        // Panel delete removes the engine/overlay stroke; undo re-adds it with
        // the current scaled geometry.
        const deleteButton = inkRows()[0]!.querySelector<HTMLButtonElement>(
            'button[aria-label="Delete ink annotation"]',
        );
        act(() => deleteButton?.click());
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(mock.strokes.has(strokeId)).toBe(false);
        expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === strokeId)).toBe(false);

        act(() => document.querySelector<HTMLButtonElement>("[data-undo]")?.click());
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual([strokeId]);
        expect(mock.strokes.has(strokeId)).toBe(true);
        const restored = mock.strokes.get(strokeId)?.points ?? [];
        expect(restored[0]!.x).toBeCloseTo(20 + 0.55556 * 36, 5);
        expect(restored[0]!.y).toBeCloseTo(40 + 1.11111 * 36, 5);
        expect(restored[1]!.x).toBeCloseTo(20 + 2.77778 * 36, 5);
        expect(restored[1]!.y).toBeCloseTo(40 + 1.11111 * 36, 5);

        // Eraser hit-testing uses the scaled v2 geometry; undo restores it.
        act(() => engine.setInkDrawing({ tool: "eraser" }));
        act(() => {
            dispatchPointer(section.doc, "pointerdown", {
                clientX: 80,
                clientY: 80,
                pointerId: 6,
                buttons: 1,
            });
            dispatchPointer(section.doc, "pointerup", {
                clientX: 80,
                clientY: 80,
                pointerId: 6,
                buttons: 0,
            });
        });
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(mock.strokes.has(strokeId)).toBe(false);
        expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === strokeId)).toBe(false);

        act(() => document.querySelector<HTMLButtonElement>("[data-undo]")?.click());
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual([strokeId]);
        expect(mock.strokes.has(strokeId)).toBe(true);
        expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === strokeId)).toBe(true);
    });
});

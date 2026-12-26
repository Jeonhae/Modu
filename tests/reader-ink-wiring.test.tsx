// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Annotation } from "../src/core/types";
import { INK_PLACEHOLDER_TEXT } from "../src/core/lib/ink-annotation";
import {
    applyReaderReflowInkAdd,
    applyReaderReflowInkRemove,
    dispatchReaderInkShortcut,
    enrichReflowInkAnnotation,
} from "../src/features/reader/lib/ink-reader";

const hookMocks = vi.hoisted(() => ({
    useDocumentReader: vi.fn(),
}));

vi.mock("../src/features/reader/hooks/useDocumentReader", () => ({
    useDocumentReader: hookMocks.useDocumentReader,
    default: hookMocks.useDocumentReader,
}));

import { ReaderViewport } from "../src/features/reader/components/ReaderViewport";
import { useSettingsStore } from "../src/core/store";
import * as designTokens from "../src/core/lib/design-tokens";

const created = new Date(2026, 11, 15, 12, 0, 0);
const annotation: Annotation = {
    id: "ink-1",
    bookId: "book-1",
    type: "note",
    location: "section:0",
    selectedText: INK_PLACEHOLDER_TEXT,
    color: "blue",
    createdAt: created,
    ink: {
        version: 1,
        kind: "reflow",
        color: "blue",
        widthLevel: 2,
        sectionIndex: 0,
        points: [
            { kind: "section", fx: 0.1, fy: 0.2 },
            { kind: "section", fx: 0.3, fy: 0.4 },
        ],
    },
};

describe("reader reflow ink mutation and shortcut helpers", () => {
    it("applies add/remove mutations and records history exactly once in the Reader order", () => {
        const calls: string[] = [];
        const handlers = {
            applyAdd: vi.fn(() => calls.push("add")),
            applyRemove: vi.fn(() => calls.push("remove")),
            recordHistory: vi.fn((operation: { kind: string; annotation: Annotation }) => {
                calls.push(`history:${operation.kind}`);
            }),
        };

        applyReaderReflowInkAdd(annotation, handlers);
        expect(calls).toEqual(["add", "history:add"]);
        expect(handlers.applyAdd).toHaveBeenCalledWith(annotation);
        expect(handlers.recordHistory).toHaveBeenCalledWith({ kind: "add", annotation });

        calls.length = 0;
        applyReaderReflowInkRemove(annotation, handlers);
        expect(calls).toEqual(["history:remove", "remove"]);
        expect(handlers.applyRemove).toHaveBeenCalledWith("ink-1");
        expect(handlers.recordHistory).toHaveBeenLastCalledWith({ kind: "remove", annotation });
    });

    it("enriches new reflow ink with chapter metadata while leaving comic and PDF ink untouched", () => {
        const applyAdd = vi.fn();
        const recordHistory = vi.fn();
        const handlers = { applyAdd, applyRemove: vi.fn(), recordHistory };

        applyReaderReflowInkAdd(annotation, handlers, {
            chapterTitle: "Chapter 4",
            chapterIndex: 3,
        });
        const enriched = applyAdd.mock.calls[0][0] as Annotation;
        expect(enriched).toMatchObject({
            id: "ink-1",
            chapterTitle: "Chapter 4",
            chapterIndex: 3,
        });
        expect(recordHistory).toHaveBeenCalledWith({ kind: "add", annotation: enriched });

        const comic: Annotation = {
            ...annotation,
            id: "comic-1",
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 2,
                pageNumber: 2,
                points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
            },
        };
        expect(enrichReflowInkAnnotation(comic, { chapterTitle: "Chapter 4", chapterIndex: 3 })).toBe(comic);

        // RSS articles use the article title when no toc/page location exists.
        const rssTitle = enrichReflowInkAnnotation(annotation, { articleTitle: "My RSS Article" });
        expect(rssTitle).toMatchObject({ chapterTitle: "My RSS Article" });
        expect(typeof rssTitle.chapterIndex).toBe("number");

        // A reflow stroke with no location falls back to its section instead of "Ink".
        const sectionFallback = enrichReflowInkAnnotation(
            {
                ...annotation,
                ink: {
                    version: 1,
                    kind: "reflow",
                    color: "blue",
                    widthLevel: 2,
                    sectionIndex: 5,
                    points: [
                        { kind: "section", fx: 0.1, fy: 0.2 },
                        { kind: "section", fx: 0.3, fy: 0.4 },
                    ],
                },
            },
            {},
        );
        expect(sectionFallback).toMatchObject({
            chapterTitle: "Section 6",
            chapterIndex: 5,
        });
    });

    it("enriches v2 reflow ink chapter metadata while leaving unknown/malformed payloads untouched", () => {
        const v2: Annotation = {
            ...annotation,
            id: "ink-v2",
            ink: {
                version: 2,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 2,
                points: [
                    { kind: "block", locator: "block-cfi", dxEm: 0.5, dyEm: 0.25 },
                    { kind: "block", locator: "block-cfi", dxEm: 1.5, dyEm: 0.25 },
                ],
            },
        };
        const enrichedV2 = enrichReflowInkAnnotation(v2, {
            chapterTitle: "Chapter 5",
            chapterIndex: 4,
        });
        expect(enrichedV2).toMatchObject({
            id: "ink-v2",
            chapterTitle: "Chapter 5",
            chapterIndex: 4,
        });
        expect(enrichedV2.ink).toEqual(v2.ink);

        const enrichedV1 = enrichReflowInkAnnotation(annotation, {
            chapterTitle: "Chapter 4",
            chapterIndex: 3,
        });
        expect(enrichedV1).toMatchObject({
            id: "ink-1",
            chapterTitle: "Chapter 4",
            chapterIndex: 3,
        });

        const v2SectionFallback = enrichReflowInkAnnotation(
            { ...v2, id: "ink-v2-fallback" },
            {},
        );
        expect(v2SectionFallback).toMatchObject({
            chapterTitle: "Section 3",
            chapterIndex: 2,
        });

        const unknownVersion = {
            ...v2,
            id: "ink-v3",
            ink: { ...v2.ink, version: 3 },
        } as unknown as Annotation;
        expect(enrichReflowInkAnnotation(unknownVersion, { chapterTitle: "Chapter 5" })).toBe(unknownVersion);

        const malformed = {
            ...v2,
            id: "ink-malformed",
            ink: { ...v2.ink, sectionIndex: -1 },
        } as unknown as Annotation;
        expect(enrichReflowInkAnnotation(malformed, { chapterTitle: "Chapter 5" })).toBe(malformed);

        const malformedPoints = {
            ...v2,
            id: "ink-malformed-points",
            ink: { ...v2.ink, points: [{ kind: "block", locator: "block-cfi", dx: 0, dy: 0 }] },
        } as unknown as Annotation;
        expect(enrichReflowInkAnnotation(malformedPoints, { chapterTitle: "Chapter 5" })).toBe(malformedPoints);
    });

    it("runs undo/redo shortcuts only when history is available", () => {
        const undo = vi.fn();
        const redo = vi.fn();
        expect(dispatchReaderInkShortcut("undo", {
            canUndo: false,
            canRedo: false,
            undo,
            redo,
        })).toBe(false);
        expect(undo).not.toHaveBeenCalled();
        expect(dispatchReaderInkShortcut("redo", {
            canUndo: true,
            canRedo: false,
            undo,
            redo,
        })).toBe(false);
        expect(redo).not.toHaveBeenCalled();

        expect(dispatchReaderInkShortcut("undo", {
            canUndo: true,
            canRedo: false,
            undo,
            redo,
        })).toBe(true);
        expect(undo).toHaveBeenCalledTimes(1);
        expect(dispatchReaderInkShortcut("redo", {
            canUndo: false,
            canRedo: true,
            undo,
            redo,
        })).toBe(true);
        expect(redo).toHaveBeenCalledTimes(1);
    });
});

describe("ReaderViewport ink engine wiring", () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
        hookMocks.useDocumentReader.mockReset();
    });

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        root = null;
        host = null;
        document.body.innerHTML = "";
        vi.clearAllMocks();
    });

    it("forwards tool/color/width/bookId/callback props and shortcut/escape options into the engine", () => {
        const engine = {
            setInkDrawing: vi.fn(),
            getSectionFractions: vi.fn(() => []),
            getMediaOverlay: vi.fn(() => null),
            startMediaOverlay: vi.fn(async () => undefined),
        };
        const hookResult = {
            containerRef: { current: null },
            isLoading: false,
            isInitialized: true,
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
        hookMocks.useDocumentReader.mockImplementation(() => hookResult);
        const onAdd = vi.fn();
        const onRemove = vi.fn();
        const onHighlightRemove = vi.fn();
        const nextOnHighlightRemove = vi.fn();
        const onShortcut = vi.fn((_action: "undo" | "redo") => true);
        const onEscape = vi.fn(() => true);
        const settings = useSettingsStore.getState().settings.readerSettings;

        const render = (props: Partial<React.ComponentProps<typeof ReaderViewport>>) => {
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={settings}
                        inkTool="pen"
                        inkColor="red"
                        inkWidth={3}
                        activeDocId="rss:article-1"
                        onInkAnnotationAdd={onAdd}
                        onInkAnnotationRemove={onRemove}
                        onInkShortcut={onShortcut}
                        onInkEscape={onEscape}
                        {...props}
                    />,
                );
            });
        };

        render({ onHighlightRemove });
        const hookOptions = hookMocks.useDocumentReader.mock.calls.at(-1)?.[0] as {
            onInkShortcut?: (action: "undo" | "redo") => boolean;
            onInkEscape?: () => boolean;
        };
        expect(hookOptions.onInkShortcut).toBe(onShortcut);
        expect(hookOptions.onInkEscape).toBe(onEscape);

        expect(engine.setInkDrawing).toHaveBeenCalledWith(expect.objectContaining({
            tool: "pen",
            color: "red",
            widthLevel: 3,
            bookId: "rss:article-1",
        }));
        const firstOptions = engine.setInkDrawing.mock.calls.at(-1)?.[0] as {
            onAdd: (annotation: Annotation) => void;
            onRemove: (annotation: Annotation) => void;
            onHighlightRemove: (removed: Annotation[]) => void;
        };
        firstOptions.onAdd(annotation);
        firstOptions.onRemove(annotation);
        firstOptions.onHighlightRemove([annotation]);
        expect(onAdd).toHaveBeenCalledWith(annotation);
        expect(onRemove).toHaveBeenCalledWith(annotation);
        expect(onHighlightRemove).toHaveBeenCalledWith([annotation]);

        // A new callback prop updates the latest ref without re-running the
        // ink configuration effect or re-registering the engine callback.
        const inkDrawingCallsBeforePropChange = engine.setInkDrawing.mock.calls.length;
        render({ onHighlightRemove: nextOnHighlightRemove });
        expect(engine.setInkDrawing).toHaveBeenCalledTimes(inkDrawingCallsBeforePropChange);
        firstOptions.onHighlightRemove([annotation]);
        expect(nextOnHighlightRemove).toHaveBeenCalledWith([annotation]);
        expect(onHighlightRemove).toHaveBeenCalledTimes(1);

        render({ inkTool: "eraser", inkColor: "blue", inkWidth: 1, activeDocId: "book-1" });
        expect(engine.setInkDrawing).toHaveBeenLastCalledWith(expect.objectContaining({
            tool: "eraser",
            color: "blue",
            widthLevel: 1,
            bookId: "book-1",
        }));
        const latestOptions = engine.setInkDrawing.mock.calls.at(-1)?.[0] as {
            onAdd: (annotation: Annotation) => void;
        };
        latestOptions.onAdd(annotation);
        expect(onAdd).toHaveBeenCalledTimes(2);

        render({ inkTool: "highlight" });
        expect(engine.setInkDrawing).toHaveBeenLastCalledWith(expect.objectContaining({
            tool: "none",
        }));
    });

    it("syncs effective layout and flow props to the engine without applyReaderStyles", () => {
        const engine = {
            setInkDrawing: vi.fn(),
            setLayout: vi.fn(),
            setFlow: vi.fn(),
            getSectionFractions: vi.fn(() => []),
            getMediaOverlay: vi.fn(() => null),
            startMediaOverlay: vi.fn(async () => undefined),
        };
        const setLayout = vi.fn();
        const setFlow = vi.fn();
        const hookResult = {
            containerRef: { current: null },
            isLoading: false,
            isInitialized: true,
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
            canGoBack: false,
            canGoForward: false,
            search: vi.fn(),
            clearSearch: vi.fn(),
            getEngine: () => engine,
            setLayout,
            setFlow,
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
        hookMocks.useDocumentReader.mockImplementation(() => hookResult);
        const settings = useSettingsStore.getState().settings.readerSettings;
        const applyStylesSpy = vi.spyOn(designTokens, "applyReaderStyles");
        try {
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={{ ...settings, layout: "single", flow: "scroll" }}
                    />,
                );
            });
            expect(engine.setLayout).toHaveBeenLastCalledWith("single");
            expect(engine.setFlow).toHaveBeenLastCalledWith("scroll");

            engine.setLayout.mockClear();
            engine.setFlow.mockClear();
            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={{ ...settings, layout: "single", flow: "scroll", fontSize: 24 }}
                    />,
                );
            });
            expect(engine.setLayout).toHaveBeenCalledTimes(1);
            expect(engine.setLayout).toHaveBeenLastCalledWith("single");
            expect(engine.setFlow).toHaveBeenCalledTimes(1);
            expect(engine.setFlow).toHaveBeenLastCalledWith("scroll");

            act(() => {
                root?.render(
                    <ReaderViewport
                        file={null}
                        settings={{ ...settings, layout: "double", flow: "paged" }}
                    />,
                );
            });
            expect(engine.setLayout).toHaveBeenLastCalledWith("double");
            expect(engine.setFlow).toHaveBeenLastCalledWith("paged");
            expect(setLayout).not.toHaveBeenCalled();
            expect(setFlow).not.toHaveBeenCalled();
            expect(applyStylesSpy).not.toHaveBeenCalled();
        } finally {
            applyStylesSpy.mockRestore();
        }
    });
});

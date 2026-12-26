// @vitest-environment jsdom
import React, { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Annotation, HighlightColor } from "../src/core/types";
import {
    useReaderAnnotationsAndDictionary,
    type UseReaderAnnotationsAndDictionaryParams,
} from "../src/features/reader/hooks/useReaderAnnotationsAndDictionary";
import type { ReaderAnnotationTool } from "../src/features/reader/hooks/useReaderAnnotationController";
import type { ReaderTextSelection } from "../src/features/reader/lib/selection-payload";

const selection = (
    cfi: string,
    text: string,
    position = { x: 120, y: 80, height: 24 },
    sectionIndex = 0,
): ReaderTextSelection => ({
    cfi,
    sectionIndex,
    text,
    position,
    frameOrigin: { left: 100, top: 50 },
    viewScale: 2,
});

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const makeAnnotation = (overrides: Partial<Annotation> = {}): Annotation => ({
    id: "hl-1",
    bookId: "book",
    type: "highlight",
    location: "epubcfi(/6/2!/4/2,/1:0,/1:10)",
    selectedText: "hello world",
    color: "yellow",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
});

type HarnessOptions = {
    activeTool?: ReaderAnnotationTool;
    highlightColor?: HighlightColor;
    initialAnnotations?: Annotation[];
    isPdfFormat?: boolean;
    pdfAnnotationMode?: UseReaderAnnotationsAndDictionaryParams["pdfAnnotationMode"];
};

function mountHook(options: HarnessOptions = {}) {
    let latest: ReturnType<typeof useReaderAnnotationsAndDictionary> | null = null;
    let currentAnnotations = [...(options.initialAnnotations ?? [])];
    let nextId = 1;
    const added: Annotation[] = [];
    const removed: string[] = [];
    const updated: Array<{ id: string; updates: Partial<Annotation> }> = [];
    const lookupTerm = vi.fn(async (_term: string, _language?: string) => null);
    const lastCreatedHighlightRef: UseReaderAnnotationsAndDictionaryParams["lastCreatedHighlightRef"] = { current: null };
    let liveSelection: { text: string; cfi: string; sectionIndex: number } | null = null;
    const readerHandle = {
        getViewScale: () => 2,
        getSelectionFromDocument: () => liveSelection,
        clearSelection: vi.fn(),
        addHighlight: vi.fn(async (cfi: string, text: string, color: HighlightColor) => ({
            id: `new-${nextId++}`,
            bookId: "book",
            type: "highlight" as const,
            location: cfi,
            selectedText: text,
            color,
            createdAt: new Date(),
        })),
        removeHighlight: vi.fn(async () => undefined),
        addAnnotation: vi.fn(async () => undefined),
        resolveCfiText: vi.fn(async () => ""),
    };
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    let changeActiveTool: ((tool: ReaderAnnotationTool) => void) | null = null;

    function Harness() {
        const [annotations, setAnnotations] = useState<Annotation[]>(() => [...currentAnnotations]);
        const [activeTool, setActiveTool] = useState<ReaderAnnotationTool>(options.activeTool ?? "none");
        changeActiveTool = setActiveTool;
        latest = useReaderAnnotationsAndDictionary({
            activeTool,
            highlightColor: options.highlightColor,
            activeDocId: "book",
            readerRef: { current: readerHandle } as unknown as UseReaderAnnotationsAndDictionaryParams["readerRef"],
            annotations,
            setAnnotations,
            annotationsById: new Map(annotations.map((annotation) => [annotation.id, annotation])),
            bookmarkByLocation: new Map(),
            location: null,
            isPdfFormat: options.isPdfFormat ?? false,
            pdfAnnotationMode: options.pdfAnnotationMode ?? "none",
            getCurrentChapterInfo: () => ({ chapterTitle: "Chapter 1", chapterIndex: 0 }),
            addAnnotation: (annotation) => {
                added.push(annotation);
                currentAnnotations = [...currentAnnotations, annotation];
            },
            removeAnnotation: (id) => {
                removed.push(id);
                currentAnnotations = currentAnnotations.filter((annotation) => annotation.id !== id);
            },
            getBookAnnotations: () => currentAnnotations,
            updateAnnotation: (id, updates) => {
                updated.push({ id, updates });
                currentAnnotations = currentAnnotations.map((annotation) =>
                    annotation.id === id ? { ...annotation, ...updates } : annotation
                );
            },
            lookupTerm,
            saveVocabularyTerm: vi.fn(),
            installedDictionaryCount: 0,
            vocabularyEnabled: false,
            lastCreatedHighlightRef,
            debug: vi.fn(),
        });
        return null;
    }

    act(() => root.render(<Harness />));

    return {
        get latest() {
            if (!latest) throw new Error("hook not mounted");
            return latest;
        },
        readerHandle,
        lookupTerm,
        added,
        removed,
        updated,
        lastCreatedHighlightRef,
        setLiveSelection(value: { text: string; cfi: string; sectionIndex: number } | null) {
            liveSelection = value;
        },
        updateActiveTool(tool: ReaderAnnotationTool) {
            if (!changeActiveTool) throw new Error("hook not mounted");
            act(() => changeActiveTool?.(tool));
        },
        unmount() {
            act(() => root.unmount());
            host.remove();
        },
    };
}

describe("reflow Highlighter", () => {
    let cleanup: (() => void) | null = null;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    });

    afterEach(() => {
        cleanup?.();
        cleanup = null;
        document.body.innerHTML = "";
        vi.restoreAllMocks();
    });

    it("creates a yellow highlight by default without opening a popup and clears the selection", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello");
        harness.setLiveSelection({ sectionIndex: payload.sectionIndex, cfi: payload.cfi, text: payload.text });
        await act(async () => {
            await harness.latest.handleTextSelected(payload);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledWith(
            "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            "hello",
            "yellow",
        );
        expect(harness.added[0].color).toBe("yellow");
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.colorPickerMode).toBe("actions");
        expect(harness.readerHandle.clearSelection).toHaveBeenCalled();
    });

    it("uses the chosen highlight color for consecutive highlights", async () => {
        const harness = mountHook({ activeTool: "highlight", highlightColor: "green" });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "one"));
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:6,/1:9)", "two"));
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(2);
        expect(harness.readerHandle.addHighlight.mock.calls.map((call) => call[2])).toEqual(["green", "green"]);
    });

    it("does not duplicate a selection inside an existing highlight and opens HighlightPopover for it", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:20)",
            selectedText: "hello world",
        });
        const harness = mountHook({ activeTool: "highlight", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        const inside = selection("epubcfi(/6/2!/4/2,/1:2,/1:5)", "ell", { x: 77, y: 66, height: 24 });
        await act(async () => {
            await harness.latest.handleTextSelected(inside);
        });
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.readerHandle.clearSelection).toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe("hl-1");
        expect(harness.latest.activeAnnotation?.id).toBe("hl-1");
        expect(harness.latest.colorPickerPosition).toEqual(inside.position);
    });

    it("merges an adjacent selection using the explicit payload", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            selectedText: "a",
        });
        const harness = mountHook({ activeTool: "highlight", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        const adjacent = selection("epubcfi(/6/2!/4/2,/1:5,/1:22)", "snapshot selection text");
        harness.setLiveSelection({ sectionIndex: adjacent.sectionIndex, cfi: adjacent.cfi, text: adjacent.text });
        await act(async () => {
            await harness.latest.handleTextSelected(adjacent);
        });
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.clearSelection).toHaveBeenCalled();
        expect(harness.readerHandle.removeHighlight).toHaveBeenCalledWith("hl-1");
        expect(harness.readerHandle.addAnnotation).toHaveBeenCalledTimes(1);
        expect(harness.readerHandle.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({
            id: "hl-1",
            location: expect.stringContaining("/1:22"),
            selectedText: "snapshot selection text",
            color: "yellow",
        }));
        expect(harness.updated).toHaveLength(1);
        expect(harness.updated[0].id).toBe("hl-1");
        expect(harness.updated[0].updates.location).toContain("/1:22");
        expect(harness.updated[0].updates.selectedText).toBe("snapshot selection text");
    });

    it("uses resolved CFI text when merging adjacent highlights", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            selectedText: "a",
        });
        const harness = mountHook({ activeTool: "highlight", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        harness.readerHandle.resolveCfiText.mockResolvedValue("resolved merged text");
        const adjacent = selection("epubcfi(/6/2!/4/2,/1:5,/1:22)", "short");
        harness.setLiveSelection({ sectionIndex: adjacent.sectionIndex, cfi: adjacent.cfi, text: adjacent.text });
        await act(async () => {
            await harness.latest.handleTextSelected(adjacent);
        });
        expect(harness.readerHandle.resolveCfiText).toHaveBeenCalled();
        expect(harness.updated).toHaveLength(1);
        expect(harness.updated[0].updates.selectedText).toBe("resolved merged text");
        expect(harness.readerHandle.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({
            id: "hl-1",
            location: expect.stringContaining("/1:22"),
            selectedText: "resolved merged text",
            color: "yellow",
        }));
        expect(harness.readerHandle.clearSelection).toHaveBeenCalled();
    });

    it("resolves cleanly when merge resolution fails before creation and retries after recovery", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            selectedText: "a",
        });
        const harness = mountHook({ activeTool: "highlight", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        harness.readerHandle.resolveCfiText.mockRejectedValue(new Error("resolve failed"));
        const adjacent = selection("epubcfi(/6/2!/4/2,/1:5,/1:22)", "snapshot");
        await act(async () => {
            await expect(harness.latest.handleTextSelected(adjacent)).resolves.toBeUndefined();
        });
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.updated).toHaveLength(0);
        expect(harness.readerHandle.addAnnotation).not.toHaveBeenCalled();
        expect(harness.added).toHaveLength(0);

        harness.readerHandle.resolveCfiText.mockResolvedValue("resolved after recovery");
        harness.setLiveSelection({ sectionIndex: adjacent.sectionIndex, cfi: adjacent.cfi, text: adjacent.text });
        await act(async () => {
            await expect(harness.latest.handleTextSelected(adjacent)).resolves.toBeUndefined();
        });
        expect(harness.readerHandle.clearSelection).toHaveBeenCalledTimes(1);
        expect(harness.updated).toHaveLength(1);
        expect(harness.updated[0].id).toBe("hl-1");
        expect(harness.updated[0].updates.selectedText).toBe("resolved after recovery");
        expect(harness.updated[0].updates.location).toContain("/1:22");
        expect(harness.readerHandle.addAnnotation).toHaveBeenCalledTimes(1);
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.added).toHaveLength(0);
    });

    it("ignores whitespace-only selections", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:3)", "   "));
        });
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("creates one highlight for duplicate touch-settle callbacks and supports overlong selections", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const longText = "x".repeat(2001);
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:2001)", longText);
        await act(async () => {
            const first = harness.latest.handleTextSelected(payload);
            const second = harness.latest.handleTextSelected(payload);
            await Promise.all([first, second]);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
        expect(harness.readerHandle.addHighlight.mock.calls[0][1]).toBe(longText);
        expect(harness.latest.showColorPicker).toBe(false);
    });

    it("deduplicates identical selections while creation is still pending beyond the cooldown", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        let now = 1_000_000;
        vi.spyOn(Date, "now").mockImplementation(() => now);
        const pending = deferred<Annotation>();
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending.promise);
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "pending text");
        await act(async () => {
            const first = harness.latest.handleTextSelected(payload);
            await Promise.resolve();
            expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
            now += 600;
            const duplicate = harness.latest.handleTextSelected(selection(payload.cfi, payload.text));
            await Promise.resolve();
            expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
            harness.setLiveSelection({ sectionIndex: payload.sectionIndex, cfi: payload.cfi, text: payload.text });
            pending.resolve(makeAnnotation({
                id: "hl-pending",
                location: payload.cfi,
                selectedText: payload.text,
            }));
            await Promise.all([first, duplicate]);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
        expect(harness.added).toHaveLength(1);
        expect(harness.added[0].id).toBe("hl-pending");
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.clearSelection).toHaveBeenCalled();
    });

    it("allows a different selection while another creation is pending", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const firstPending = deferred<Annotation>();
        const secondPending = deferred<Annotation>();
        harness.readerHandle.addHighlight
            .mockImplementationOnce(() => firstPending.promise)
            .mockImplementationOnce(() => secondPending.promise);
        const firstPayload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "first");
        const secondPayload = selection("epubcfi(/6/2!/4/2,/1:6,/1:9)", "second");
        await act(async () => {
            const first = harness.latest.handleTextSelected(firstPayload);
            await Promise.resolve();
            const second = harness.latest.handleTextSelected(secondPayload);
            await Promise.resolve();
            expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(2);
            firstPending.resolve(makeAnnotation({
                id: "hl-first",
                location: firstPayload.cfi,
                selectedText: firstPayload.text,
            }));
            secondPending.resolve(makeAnnotation({
                id: "hl-second",
                location: secondPayload.cfi,
                selectedText: secondPayload.text,
            }));
            await Promise.all([first, second]);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(2);
        expect(harness.added).toHaveLength(2);
        expect(harness.added.map((annotation) => annotation.id)).toEqual(["hl-first", "hl-second"]);
    });

    it("reopens the existing highlight popover after the dedup cooldown expires", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        let now = 5_000_000;
        vi.spyOn(Date, "now").mockImplementation(() => now);
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "cooldown");
        await act(async () => {
            await harness.latest.handleTextSelected(payload);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
        expect(harness.added).toHaveLength(1);
        expect(harness.latest.showColorPicker).toBe(false);

        now += 600;
        const again = selection(payload.cfi, payload.text, { x: 55, y: 44, height: 24 });
        await act(async () => {
            await harness.latest.handleTextSelected(again);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe("new-1");
        expect(harness.latest.activeAnnotation?.id).toBe("new-1");
        expect(harness.latest.colorPickerPosition).toEqual({ x: 55, y: 44, height: 24 });
    });

    it("clears the dedup guard when creation rejects so a retry can succeed", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "retry me");
        harness.readerHandle.addHighlight.mockRejectedValueOnce(new Error("add failed"));
        await act(async () => {
            await expect(harness.latest.handleTextSelected(payload)).resolves.toBeUndefined();
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
        expect(harness.added).toHaveLength(0);
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();

        await act(async () => {
            await harness.latest.handleTextSelected(payload);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(2);
        expect(harness.added).toHaveLength(1);
    });

    it("clears the dedup guard when creation returns null so a retry can succeed", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "null first");
        harness.readerHandle.addHighlight.mockImplementationOnce(async () => null as unknown as Annotation);
        await act(async () => {
            await expect(harness.latest.handleTextSelected(payload)).resolves.toBeUndefined();
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);
        expect(harness.added).toHaveLength(0);
        expect(harness.latest.showColorPicker).toBe(false);

        await act(async () => {
            await harness.latest.handleTextSelected(payload);
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(2);
        expect(harness.added).toHaveLength(1);
    });

    it("stores created highlight metadata and enriches the added annotation", async () => {
        const harness = mountHook({ activeTool: "highlight", highlightColor: "blue" });
        cleanup = harness.unmount;
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "metadata");
        const before = Date.now();
        await act(async () => {
            await harness.latest.handleTextSelected(payload);
        });
        expect(harness.added).toHaveLength(1);
        const created = harness.added[0];
        expect(created).toMatchObject({
            bookId: "book",
            referenceId: "book",
            chapterTitle: "Chapter 1",
            chapterIndex: 0,
            location: payload.cfi,
            selectedText: payload.text,
            color: "blue",
        });
        const last = harness.lastCreatedHighlightRef.current;
        expect(last).not.toBeNull();
        expect(last).toMatchObject({
            annotationId: created.id,
            text: payload.text,
            cfi: payload.cfi,
        });
        expect(Number.isFinite(last?.sectionIndex)).toBe(true);
        expect(Number.isFinite(last?.timestamp)).toBe(true);
        expect(last?.timestamp).toBeGreaterThanOrEqual(before);
        expect(last?.timestamp).toBeLessThanOrEqual(Date.now());
    });

    it("shows a Copy/Define bubble for ordinary selections without creating a highlight", async () => {
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        const selected = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello", { x: 210, y: 120, height: 20 });
        await act(async () => {
            await harness.latest.handleTextSelected(selected);
        });
        expect(harness.latest.reflowSelection).toMatchObject({
            text: "hello",
            position: { x: 210, y: 120, height: 20 },
        });
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
    });

    it("copies and dismisses the ordinary selection bubble", async () => {
        const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        const writeText = vi.fn(async () => {});
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { writeText },
        });
        try {
            const harness = mountHook({ activeTool: "none" });
            cleanup = harness.unmount;
            await act(async () => {
                await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
            });
            act(() => harness.latest.handleReflowCopy());
            expect(writeText).toHaveBeenCalledWith("hello");
            expect(harness.latest.reflowSelection).toBeNull();
            expect(harness.readerHandle.clearSelection).toHaveBeenCalled();
        } finally {
            if (originalClipboard) {
                Object.defineProperty(navigator, "clipboard", originalClipboard);
            } else {
                Reflect.deleteProperty(navigator, "clipboard");
            }
        }
    });

    it("keeps the existing-highlight context when reopening the dictionary from the actions view", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:20)",
            selectedText: "hello world",
        });
        const harness = mountHook({ activeTool: "none", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        const activated = {
            ...selection(existing.location, existing.selectedText ?? "", { x: 90, y: 70, height: 24 }),
            annotationId: existing.id,
        };

        await act(async () => {
            harness.latest.handleHighlightActivated(activated);
        });
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe("hl-1");

        await act(async () => {
            harness.latest.handleDefineSelection();
            await Promise.resolve();
        });
        expect(harness.lookupTerm).toHaveBeenCalledWith("hello world", "en");
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.colorPickerMode).toBe("dictionary");
        expect(harness.latest.editingHighlightId).toBe("hl-1");
        expect(harness.latest.activeAnnotation?.id).toBe("hl-1");
        expect(harness.latest.selectedCfi).toBe(existing.location);

        act(() => harness.latest.dictionaryView.onBack?.());
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.colorPickerMode).toBe("actions");
        expect(harness.latest.editingHighlightId).toBe("hl-1");
        expect(harness.latest.activeAnnotation?.id).toBe("hl-1");
        expect(harness.latest.selectedCfi).toBe(existing.location);

        act(() => harness.latest.closeHighlightPopover());
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.colorPickerMode).toBe("actions");
        expect(harness.latest.editingHighlightId).toBeNull();
        expect(harness.latest.activeAnnotation).toBeNull();
        expect(harness.latest.selectedCfi).toBe("");
    });

    it("clears the selection by default when closing the highlight popover", () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:20)",
            selectedText: "hello world",
        });
        const harness = mountHook({ activeTool: "none", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        const activation = {
            ...selection(existing.location, existing.selectedText ?? "", { x: 90, y: 70, height: 24 }),
            annotationId: existing.id,
        };
        act(() => harness.latest.handleHighlightActivated(activation));
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);
        harness.readerHandle.clearSelection.mockClear();

        act(() => harness.latest.closeHighlightPopover());
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.colorPickerMode).toBe("actions");
        expect(harness.latest.editingHighlightId).toBeNull();
        expect(harness.latest.activeAnnotation).toBeNull();
        expect(harness.latest.selectedCfi).toBe("");
        expect(harness.latest.selectedText).toBe("");
        expect(harness.readerHandle.clearSelection).toHaveBeenCalledTimes(1);
    });

    it("closes the highlight popover without clearing the engine selection when asked", () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:20)",
            selectedText: "hello world",
        });
        const harness = mountHook({ activeTool: "none", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        const activation = {
            ...selection(existing.location, existing.selectedText ?? "", { x: 90, y: 70, height: 24 }),
            annotationId: existing.id,
        };
        act(() => harness.latest.handleHighlightActivated(activation));
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);
        expect(harness.latest.activeAnnotation?.id).toBe(existing.id);
        harness.readerHandle.clearSelection.mockClear();

        act(() => harness.latest.closeHighlightPopover({ clearSelection: false }));
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.colorPickerMode).toBe("actions");
        expect(harness.latest.editingHighlightId).toBeNull();
        expect(harness.latest.activeAnnotation).toBeNull();
        expect(harness.latest.selectedCfi).toBe("");
        expect(harness.latest.selectedText).toBe("");
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("opens ordinary-selection Define in the dictionary and dismisses from Back or close", async () => {
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        const selected = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello", { x: 310, y: 220, height: 22 });
        await act(async () => {
            await harness.latest.handleTextSelected(selected);
        });
        await act(async () => {
            harness.latest.handleReflowDefine();
            await Promise.resolve();
        });
        expect(harness.lookupTerm).toHaveBeenCalledWith("hello", "en");
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.colorPickerMode).toBe("dictionary");
        expect(harness.latest.colorPickerPosition).toEqual(selected.position);
        expect(harness.latest.reflowSelection).toBeNull();

        act(() => harness.latest.dictionaryView.onBack?.());
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.colorPickerMode).toBe("actions");

        await act(async () => {
            await harness.latest.handleTextSelected(selected);
        });
        await act(async () => {
            harness.latest.handleReflowDefine();
            await Promise.resolve();
        });
        act(() => harness.latest.closeHighlightPopover());
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.colorPickerMode).toBe("actions");
    });

    it("does not show the bubble for overlong ordinary selections or during Pen/Eraser", async () => {
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:2001)", "x".repeat(2001)));
        });
        expect(harness.latest.reflowSelection).toBeNull();
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        harness.unmount();
        cleanup = null;

        for (const activeTool of ["pen", "eraser"] as const) {
            const suppressed = mountHook({ activeTool });
            try {
                await act(async () => {
                    await suppressed.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
                });
                expect(suppressed.latest.reflowSelection).toBeNull();
                expect(suppressed.latest.showColorPicker).toBe(false);
                expect(suppressed.readerHandle.addHighlight).not.toHaveBeenCalled();
            } finally {
                suppressed.unmount();
            }
        }
    });

    it("shows the bubble at exactly the 2000-character limit and clears it for an overlong selection", async () => {
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        const atLimit = "a".repeat(2000);
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:2000)", atLimit));
        });
        expect(harness.latest.reflowSelection).toMatchObject({ text: atLimit });
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();

        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:2001)", "x".repeat(2001)));
        });
        expect(harness.latest.reflowSelection).toBeNull();
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
    });

    it("clears the bubble when the active tool changes", async () => {
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
        });
        expect(harness.latest.reflowSelection).not.toBeNull();

        harness.updateActiveTool("pen");
        expect(harness.latest.reflowSelection).toBeNull();

        harness.updateActiveTool("none");
        expect(harness.latest.reflowSelection).toBeNull();
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
    });

    it("clears the bubble when the selection collapses", async () => {
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
        });
        expect(harness.latest.reflowSelection).not.toBeNull();
        act(() => harness.latest.clearReflowSelection());
        expect(harness.latest.reflowSelection).toBeNull();
    });

    it("opens HighlightPopover for an activated existing highlight without creating a new one", () => {
        const existing = makeAnnotation({ selectedText: "hello world", color: "blue" });
        const harness = mountHook({ activeTool: "highlight", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        const activation = selection(existing.location, existing.selectedText ?? "", { x: 55, y: 44, height: 24 });
        act(() => harness.latest.handleHighlightActivated({ ...activation, annotationId: existing.id }));
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);
        expect(harness.latest.activeAnnotation?.color).toBe("blue");
        expect(harness.latest.colorPickerPosition).toEqual(activation.position);
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
    });

    it.each(["pen", "eraser"] as const)("does not open HighlightPopover for activation while %s is active", (activeTool) => {
        const existing = makeAnnotation();
        const harness = mountHook({ activeTool, initialAnnotations: [existing] });
        cleanup = harness.unmount;
        act(() => harness.latest.handleHighlightActivated(selection(existing.location, existing.selectedText ?? "")));
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.editingHighlightId).toBeNull();
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
    });

    it("recolors an existing highlight without creating one", async () => {
        const existing = makeAnnotation({ color: "yellow" });
        const harness = mountHook({ activeTool: "none", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        act(() => harness.latest.handleHighlightActivated(selection(existing.location, existing.selectedText ?? "")));
        await act(async () => {
            await harness.latest.handleColorSelect("purple");
        });
        expect(harness.updated).toContainEqual({ id: existing.id, updates: { color: "purple" } });
        expect(harness.readerHandle.removeHighlight).toHaveBeenCalledWith(existing.id);
        expect(harness.readerHandle.addAnnotation).toHaveBeenCalledWith(
            expect.objectContaining({ id: existing.id, color: "purple" }),
        );
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
    });

    it("supports Copy, Add Note, and Delete on an existing highlight", async () => {
        const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
        const writeText = vi.fn(async () => {});
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
        try {
            const existing = makeAnnotation({ selectedText: "hello world", noteContent: "old note" });
            const harness = mountHook({ activeTool: "none", initialAnnotations: [existing] });
            cleanup = harness.unmount;

            act(() => harness.latest.handleHighlightActivated(selection(existing.location, existing.selectedText ?? "")));
            act(() => harness.latest.handleCopySelectedHighlight());
            expect(writeText).toHaveBeenCalledWith("hello world");
            expect(harness.latest.showColorPicker).toBe(false);

            act(() => harness.latest.handleHighlightActivated(selection(existing.location, existing.selectedText ?? "")));
            act(() => harness.latest.handleAddNote());
            expect(harness.latest.showNoteEditor).toBe(true);
            expect(harness.latest.editingNote).toBe("old note");
            await act(async () => {
                await harness.latest.handleSaveNote("new note");
            });
            expect(harness.updated.some((entry) => entry.id === existing.id && entry.updates.noteContent === "new note")).toBe(true);

            act(() => harness.latest.handleHighlightActivated(selection(existing.location, existing.selectedText ?? "")));
            await act(async () => {
                await harness.latest.handleDeleteFromColorPicker();
            });
            expect(harness.readerHandle.removeHighlight).toHaveBeenCalledWith(existing.id);
            expect(harness.removed).toContain(existing.id);
            expect(harness.latest.showColorPicker).toBe(false);
        } finally {
            if (originalClipboard) {
                Object.defineProperty(navigator, "clipboard", originalClipboard);
            } else {
                Reflect.deleteProperty(navigator, "clipboard");
            }
        }
    });

    it("does not let a pending highlight creation clobber a newer ordinary selection", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const pending = deferred<Annotation>();
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending.promise);
        const payloadA = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "first");
        let creation!: Promise<void>;
        await act(async () => {
            creation = harness.latest.handleTextSelected(payloadA);
            await Promise.resolve();
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);

        harness.updateActiveTool("none");
        const payloadB = selection("epubcfi(/6/2!/4/2,/1:6,/1:11)", "second", { x: 140, y: 130, height: 24 });
        await act(async () => {
            await harness.latest.handleTextSelected(payloadB);
        });
        expect(harness.latest.reflowSelection).toMatchObject({
            text: "second",
            position: payloadB.position,
        });
        harness.readerHandle.clearSelection.mockClear();

        pending.resolve(makeAnnotation({
            id: "hl-pending-a",
            location: payloadA.cfi,
            selectedText: payloadA.text,
        }));
        await act(async () => {
            await creation;
        });

        expect(harness.latest.reflowSelection).toMatchObject({
            text: "second",
            position: payloadB.position,
        });
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("does not close an existing highlight popover when an older pending creation resolves", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:20)",
            selectedText: "hello world",
        });
        const harness = mountHook({ activeTool: "highlight", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        const pending = deferred<Annotation>();
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending.promise);
        const payloadA = selection("epubcfi(/6/2!/4/2,/1:30,/1:35)", "later");
        let creation!: Promise<void>;
        await act(async () => {
            creation = harness.latest.handleTextSelected(payloadA);
            await Promise.resolve();
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);

        const activated = {
            ...selection(existing.location, existing.selectedText ?? "", { x: 88, y: 77, height: 24 }),
            annotationId: existing.id,
        };
        act(() => harness.latest.handleHighlightActivated(activated));
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);

        harness.readerHandle.clearSelection.mockClear();
        pending.resolve(makeAnnotation({
            id: "hl-pending-later",
            location: payloadA.cfi,
            selectedText: payloadA.text,
        }));
        await act(async () => {
            await creation;
        });

        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);
        expect(harness.latest.selectedCfi).toBe(existing.location);
        expect(harness.latest.activeAnnotation?.id).toBe(existing.id);
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("hides old SelectionBubble on interaction start and only closes popover after drag confirmation", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:10,/1:20)",
            selectedText: "existing",
        });
        const harness = mountHook({ activeTool: "none", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
        });
        expect(harness.latest.reflowSelection).not.toBeNull();
        act(() => harness.latest.handleSelectionInteractionStart());
        expect(harness.latest.reflowSelection).toBeNull();
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);

        const activated = selection(existing.location, existing.selectedText ?? "", { x: 60, y: 50, height: 24 });
        act(() => harness.latest.handleHighlightActivated({ ...activated, annotationId: existing.id }));
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);
        harness.readerHandle.clearSelection.mockClear();

        act(() => harness.latest.handleSelectionInteractionStart());
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();

        act(() => harness.latest.handleSelectionDragConfirmed());
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.editingHighlightId).toBeNull();
        expect(harness.latest.activeAnnotation).toBeNull();
        expect(harness.latest.selectedCfi).toBe("");
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("clears the selection after successful highlight only when token and live identity still match", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const pending = deferred<Annotation>();
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending.promise);
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello", undefined, 0);
        let creation!: Promise<void>;
        await act(async () => {
            creation = harness.latest.handleTextSelected(payload);
            await Promise.resolve();
        });
        harness.readerHandle.getSelectionFromDocument = () => ({
            sectionIndex: 0,
            cfi: payload.cfi,
            text: payload.text,
        });
        harness.readerHandle.clearSelection.mockClear();
        pending.resolve(makeAnnotation({ location: payload.cfi, selectedText: payload.text }));
        await act(async () => { await creation; });
        expect(harness.readerHandle.clearSelection).toHaveBeenCalledTimes(1);
    });

    it("keeps the selection and releases only the failed attempt guard for retry", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        harness.readerHandle.addHighlight.mockRejectedValueOnce(new Error("write failed"));
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello");
        await act(async () => { await harness.latest.handleTextSelected(payload); });
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
        expect(harness.lastCreatedHighlightRef.current).toBeNull();
        harness.readerHandle.addHighlight.mockResolvedValueOnce(
            makeAnnotation({ location: payload.cfi, selectedText: payload.text }),
        );
        act(() => harness.latest.handleSelectionInteractionStart());
        await act(async () => { await harness.latest.handleTextSelected(payload); });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(2);
    });

    it("does not clear the selection when the live selection differs from a completed highlight", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const pending = deferred<Annotation>();
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending.promise);
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello", undefined, 0);
        let creation!: Promise<void>;
        await act(async () => {
            creation = harness.latest.handleTextSelected(payload);
            await Promise.resolve();
        });
        harness.setLiveSelection({ sectionIndex: 1, cfi: payload.cfi, text: payload.text });
        harness.readerHandle.clearSelection.mockClear();
        pending.resolve(makeAnnotation({ location: payload.cfi, selectedText: payload.text }));
        await act(async () => { await creation; });
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("does not disturb a newer selection when an older highlight creation fails", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        let rejectPending!: (error: Error) => void;
        const pending = new Promise<Annotation>((_, reject) => {
            rejectPending = reject;
        });
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending);
        const payloadA = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "first", undefined, 0);
        let creation!: Promise<void>;
        await act(async () => {
            creation = harness.latest.handleTextSelected(payloadA);
            await Promise.resolve();
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);

        harness.updateActiveTool("none");
        const payloadB = selection("epubcfi(/6/2!/4/2,/1:6,/1:11)", "second", { x: 140, y: 130, height: 24 }, 0);
        await act(async () => {
            await harness.latest.handleTextSelected(payloadB);
        });
        expect(harness.latest.reflowSelection).toMatchObject({
            text: "second",
            position: payloadB.position,
        });
        harness.readerHandle.clearSelection.mockClear();

        await act(async () => {
            rejectPending(new Error("stale failure"));
            await creation;
        });
        expect(harness.latest.reflowSelection).toMatchObject({
            text: "second",
            position: payloadB.position,
        });
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("does not close a newer existing-highlight popover when an older creation fails", async () => {
        const existing = makeAnnotation({
            location: "epubcfi(/6/2!/4/2,/1:0,/1:20)",
            selectedText: "hello world",
        });
        const harness = mountHook({ activeTool: "highlight", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        let rejectPending!: (error: Error) => void;
        const pending = new Promise<Annotation>((_, reject) => {
            rejectPending = reject;
        });
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending);
        const payloadA = selection("epubcfi(/6/2!/4/2,/1:30,/1:35)", "later", undefined, 0);
        let creation!: Promise<void>;
        await act(async () => {
            creation = harness.latest.handleTextSelected(payloadA);
            await Promise.resolve();
        });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(1);

        const activated = {
            ...selection(existing.location, existing.selectedText ?? "", { x: 88, y: 77, height: 24 }),
            annotationId: existing.id,
        };
        act(() => harness.latest.handleHighlightActivated(activated));
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);

        harness.readerHandle.clearSelection.mockClear();
        await act(async () => {
            rejectPending(new Error("stale failure"));
            await creation;
        });

        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.editingHighlightId).toBe(existing.id);
        expect(harness.latest.selectedCfi).toBe(existing.location);
        expect(harness.latest.activeAnnotation?.id).toBe(existing.id);
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
    });

    it("does not clear selection when interaction start invalidates a matching pending highlight", async () => {
        const harness = mountHook({ activeTool: "highlight" });
        cleanup = harness.unmount;
        const pending = deferred<Annotation>();
        harness.readerHandle.addHighlight.mockImplementationOnce(() => pending.promise);
        const payload = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello", undefined, 0);
        let creation!: Promise<void>;
        await act(async () => {
            creation = harness.latest.handleTextSelected(payload);
            await Promise.resolve();
        });
        harness.setLiveSelection({ sectionIndex: 0, cfi: payload.cfi, text: payload.text });
        harness.readerHandle.clearSelection.mockClear();
        act(() => harness.latest.handleSelectionInteractionStart());
        pending.resolve(makeAnnotation({ location: payload.cfi, selectedText: payload.text }));
        await act(async () => { await creation; });
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.latest.editingHighlightId).toBeNull();
    });

    it.each(["resolve", "reject"] as const)(
        "keeps a newer same-selection attempt guard in flight when an older attempt settles via %s",
        async (settle) => {
            const harness = mountHook({ activeTool: "highlight" });
            cleanup = harness.unmount;
            let now = 10_000_000;
            vi.spyOn(Date, "now").mockImplementation(() => now);
            const firstA = deferred<Annotation>();
            const pendingB = deferred<Annotation>();
            const secondA = deferred<Annotation>();
            harness.readerHandle.addHighlight
                .mockImplementationOnce(() => firstA.promise)
                .mockImplementationOnce(() => pendingB.promise)
                .mockImplementationOnce(() => secondA.promise);
            const payloadA = selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "alpha", undefined, 0);
            const payloadB = selection("epubcfi(/6/2!/4/2,/1:6,/1:9)", "beta", undefined, 0);
            let creationA1!: Promise<void>;
            let creationB!: Promise<void>;
            let creationA2!: Promise<void>;
            await act(async () => {
                creationA1 = harness.latest.handleTextSelected(payloadA);
                await Promise.resolve();
                creationB = harness.latest.handleTextSelected(payloadB);
                await Promise.resolve();
                creationA2 = harness.latest.handleTextSelected(payloadA);
                await Promise.resolve();
            });
            expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(3);

            await act(async () => {
                if (settle === "resolve") {
                    firstA.resolve(makeAnnotation({
                        id: "hl-a1",
                        location: payloadA.cfi,
                        selectedText: payloadA.text,
                    }));
                } else {
                    firstA.reject(new Error("first attempt failed"));
                }
                await creationA1;
            });
            now += 600;
            await act(async () => {
                await harness.latest.handleTextSelected(payloadA);
            });
            expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(3);

            harness.setLiveSelection({ sectionIndex: 0, cfi: payloadA.cfi, text: payloadA.text });
            harness.readerHandle.clearSelection.mockClear();
            secondA.resolve(makeAnnotation({
                id: "hl-a2",
                location: payloadA.cfi,
                selectedText: payloadA.text,
            }));
            await act(async () => {
                await creationA2;
            });
            expect(harness.readerHandle.clearSelection).toHaveBeenCalledTimes(1);
            expect(harness.latest.showColorPicker).toBe(false);

            pendingB.resolve(makeAnnotation({
                id: "hl-b",
                location: payloadB.cfi,
                selectedText: payloadB.text,
            }));
            await act(async () => {
                await creationB;
            });
        },
    );

    it("exposes clearPdfSelection so Reader dismissal can clear a PDF selection bubble", () => {
        vi.useFakeTimers();
        try {
            const harness = mountHook({ isPdfFormat: true });
            cleanup = harness.unmount;
            const layer = document.createElement("div");
            layer.className = "textLayer";
            layer.textContent = "pdf selection";
            document.body.append(layer);
            const range = document.createRange();
            range.selectNodeContents(layer);
            Object.defineProperty(range, "getClientRects", {
                value: () => [{ left: 10, top: 20, width: 30, height: 12 }],
            });
            const selectionObj = window.getSelection();
            expect(selectionObj).not.toBeNull();
            selectionObj?.removeAllRanges();
            selectionObj?.addRange(range);

            act(() => {
                document.dispatchEvent(new Event("selectionchange"));
                vi.advanceTimersByTime(500);
            });
            expect(harness.latest.pdfSelection?.text).toBe("pdf selection");

            act(() => harness.latest.clearPdfSelection());
            expect(harness.latest.pdfSelection).toBeNull();
        } finally {
            window.getSelection()?.removeAllRanges();
            vi.useRealTimers();
        }
    });
});

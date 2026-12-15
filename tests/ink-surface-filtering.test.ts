// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { isEligibleReviewAnnotation, selectDailyReviewCards } from "../src/core/lib/daily-review";
import { isTextAnnotation } from "../src/core/lib/ink-annotation";
import { buildBookPages, syncVaultMarkdownSnapshot } from "../src/core/lib/vault-sync";
import { workbenchSummary, AnnotationsPage } from "../src/features/library/Annotations";
import * as StatisticsModule from "../src/features/statistics/Statistics";
import { findAnnotationForSelection, findMergeTargets } from "../src/features/reader/foliate/selection-anchor";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import {
    buildAnnotationsByLocation,
    findTextAnnotationAtLocation,
    resolveEditableTextAnnotation,
    resolveTextAnnotationAtLocation,
} from "../src/features/reader/lib/annotation-index";
import { useLibraryStore, useUIStore } from "../src/core/store";
import type { Annotation, Book } from "../src/core/types";
import { WORKBENCH_VIEW_STATE_KEY } from "../src/core/lib/workbench-state";
import { render, unmountAll } from "./helpers/opds-browser-harness";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { invoke } from "@tauri-apps/api/core";

const inkPayload = {
    version: 1 as const,
    kind: "page" as const,
    color: "blue" as const,
    widthLevel: 2 as const,
    pageNumber: 1,
    points: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.3 }],
};

const inkNote = {
    id: "i1", bookId: "b1", type: "note", location: "cfi", color: "blue",
    selectedText: "Freehand annotation",
    noteContent: "Ink note that must stay out of text surfaces",
    createdAt: new Date(), updatedAt: new Date(),
    ink: inkPayload,
} as const;

const inkHighlight = {
    ...inkNote,
    id: "i2",
    type: "highlight",
    selectedText: "Ink highlight",
} as const;

const legacyDrawing = {
    id: "l1", bookId: "b1", type: "note", location: "cfi", color: "blue",
    selectedText: "Legacy drawing selection",
    noteContent: "Legacy drawing note",
    createdAt: new Date(), updatedAt: new Date(),
    pdfAnnotationType: "drawing", drawingData: "[{\"x\":1,\"y\":2}]",
} as const;

const book: Book = {
    id: "b1", title: "Ink test book", author: "Author", format: "epub",
    filePath: "/books/ink.epub", fileSize: 100, addedAt: new Date(),
    progress: 0, tags: [], isFavorite: false, readingTime: 0,
};

const textHighlight: Annotation = {
    id: "t1", bookId: "b1", type: "highlight", location: "cfi-t1",
    selectedText: "Text highlight quote", color: "yellow", createdAt: new Date(),
};

const textNote: Annotation = {
    id: "t2", bookId: "b1", type: "note", location: "cfi-t2",
    selectedText: "Text note selection", noteContent: "Text note content",
    color: "red", createdAt: new Date(),
};

const bookmark: Annotation = {
    id: "bm1", bookId: "b1", type: "bookmark", location: "cfi-bm",
    selectedText: "Bookmark text", createdAt: new Date(),
};

afterEach(() => {
    unmountAll();
    vi.clearAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    window.sessionStorage.clear();
});

describe("ink surface filtering", () => {
    it("never treats ink as an eligible daily review card", () => {
        expect(isEligibleReviewAnnotation(inkNote as never)).toBe(false);
    });

    it("treats legacy PDF drawing as ink, not text", () => {
        const legacy = {
            ...inkNote, id: "l1", ink: undefined,
            pdfAnnotationType: "drawing", drawingData: "[{\"x\":1,\"y\":2}]",
        } as never;
        expect(isEligibleReviewAnnotation(legacy)).toBe(false);
        expect(isTextAnnotation(legacy as never)).toBe(false);
    });

    it("excludes ink and legacy drawings from daily review selection", () => {
        const selected = selectDailyReviewCards(
            [textHighlight, inkHighlight, inkNote, legacyDrawing] as never,
            "2026-12-15",
            5,
        );
        expect(selected.map((a) => a.id)).toEqual(["t1"]);
    });

    it("excludes ink and legacy drawings from vault markdown pages", () => {
        const otherBookInk = { ...inkHighlight, id: "i-other", bookId: "b2" };
        const pages = buildBookPages(
            [book],
            [],
            [textHighlight, textNote, inkHighlight, inkNote, legacyDrawing, bookmark, otherBookInk] as never,
            "/vault/Theorem/Books",
        );
        expect(pages).toHaveLength(1);
        expect(pages[0].annotations.map((a) => a.id)).toEqual(["t1", "t2"]);
    });

    it("excludes ink from the native vault export payload", async () => {
        (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
        vi.mocked(invoke).mockResolvedValue({
            status: "synced", message: "ok", filesWritten: 1, filePaths: ["/vault/x.md"],
        });
        const result = await syncVaultMarkdownSnapshot({
            books: [book],
            annotations: [textHighlight, inkHighlight, inkNote, legacyDrawing, bookmark],
            vocabularyTerms: [],
            settings: {
                enabled: true, vaultPath: "/vault",
                exportPreset: "obsidian", highlightGrouping: "by_chapter",
            } as never,
        });
        expect(result.status).toBe("synced");
        const call = vi.mocked(invoke).mock.calls[0];
        expect(call?.[0]).toBe("vault_export_snapshot");
        const payload = (call?.[1] as { payload: { annotations: Array<{ id: string }> } }).payload;
        expect(payload.annotations.map((a) => a.id)).toEqual(["t1"]);
    });

    it("counts only text annotations in statistics", () => {
        const getAnnotationStats = (
            StatisticsModule as unknown as {
                getAnnotationStats?: (annotations: readonly Annotation[]) => unknown;
            }
        ).getAnnotationStats;
        expect(typeof getAnnotationStats).toBe("function");
        const stats = getAnnotationStats!([
            textHighlight, textNote, inkHighlight, inkNote, legacyDrawing, bookmark,
        ] as never);
        expect(stats).toEqual({
            totalHighlights: 1,
            totalNotes: 1,
            totalBookmarks: 1,
            colorCounts: { yellow: 1, green: 0, blue: 0, red: 1, orange: 0, purple: 0 },
        });
    });

    it("never counts ink in the Workbench summary", () => {
        const marks = [
            { type: "highlight", bookId: "a" },
            { type: "note", bookId: "b", noteContent: "Ink note", ink: inkPayload, color: "blue" },
            { type: "highlight", bookId: "b", ink: inkPayload, color: "blue" },
            { type: "note", bookId: "b", noteContent: "Legacy note", pdfAnnotationType: "drawing", drawingData: "[]" },
        ];
        expect(workbenchSummary("all", marks as never, 0)).toBe("1 highlight, 0 notes from 1 book · 0 words");
        expect(workbenchSummary("notes", marks as never, 0)).toBe("0 notes from 1 book");
        expect(workbenchSummary("highlights", marks as never, 0)).toBe("1 highlight from 1 book");
    });
});

describe("Workbench ink exclusion", () => {
    beforeEach(() => {
        window.sessionStorage.setItem(
            WORKBENCH_VIEW_STATE_KEY,
            JSON.stringify({ activeFilter: "highlights", viewMode: "cards" }),
        );
        useUIStore.setState({ currentRoute: "annotations", searchQuery: "", workbenchFilterRequest: undefined });
        useLibraryStore.setState({ books: [book], annotations: [] });
    });

    afterEach(() => {
        useLibraryStore.setState({ books: [], annotations: [], currentBookId: undefined });
    });

    it("hides ink and legacy drawings from Workbench cards and counts", () => {
        useLibraryStore.setState({
            annotations: [textHighlight, textNote, inkHighlight, inkNote, legacyDrawing, bookmark],
        });
        const host = render(createElement(AnnotationsPage));
        expect(host.textContent).toContain("Text highlight quote");
        expect(host.textContent).toContain("1 highlight from 1 book");
        expect(host.textContent).not.toContain("Ink highlight");
        expect(host.textContent).not.toContain("Freehand annotation");

        act(() => {
            host.querySelector<HTMLButtonElement>('[role="tab"][aria-label="Notes"]')!.click();
        });
        expect(host.textContent).toContain("Text note content");
        expect(host.textContent).toContain("1 note from 1 book");
        expect(host.textContent).not.toContain("Ink note that must stay out of text surfaces");
        expect(host.textContent).not.toContain("Legacy drawing note");
    });

    it("shows the empty state when only ink annotations exist", () => {
        useLibraryStore.setState({
            annotations: [inkHighlight, inkNote, legacyDrawing],
        });
        const host = render(createElement(AnnotationsPage));
        expect(host.textContent).toContain("No Highlights or Notes Yet");
        expect(host.textContent).not.toContain("Freehand annotation");
    });
});

describe("reader location annotation index", () => {
    const at = (annotation: Annotation, location: string): Annotation => ({ ...annotation, location });
    const highlightAt = at({ ...textHighlight, id: "loc-highlight" }, "loc-highlight");
    const noteAt = at({ ...textNote, id: "loc-note" }, "loc-note");
    const inkAt = at({ ...inkHighlight, id: "loc-ink" } as unknown as Annotation, "loc-ink");
    const inkNoteAt = at({ ...inkNote, id: "loc-ink-note" } as unknown as Annotation, "loc-ink-note");
    const legacyAt = at({ ...legacyDrawing, id: "loc-legacy" } as unknown as Annotation, "loc-legacy");
    const bookmarkAt = at({ ...bookmark, id: "loc-bookmark" }, "loc-bookmark");

    it("indexes only text highlights and notes by location", () => {
        const index = buildAnnotationsByLocation([
            highlightAt, noteAt, inkAt, inkNoteAt, legacyAt, bookmarkAt,
        ]);
        expect([...index.keys()].sort()).toEqual(["loc-highlight", "loc-note"]);
        expect(index.get("loc-highlight")?.id).toBe("loc-highlight");
        expect(index.get("loc-note")?.id).toBe("loc-note");
        expect(index.has("loc-ink")).toBe(false);
        expect(index.has("loc-ink-note")).toBe(false);
        expect(index.has("loc-legacy")).toBe(false);
        expect(index.has("loc-bookmark")).toBe(false);
    });

    it("keeps the existing last-text-annotation-wins mapping", () => {
        const newerNote = at({ ...textNote, id: "loc-note-2" }, "loc-highlight");
        const index = buildAnnotationsByLocation([highlightAt, newerNote]);
        expect(index.get("loc-highlight")?.id).toBe("loc-note-2");
    });

    it("filters ink and legacy drawings from direct and fallback location lookups", () => {
        expect(findTextAnnotationAtLocation([inkAt, inkNoteAt, legacyAt, bookmarkAt], "loc-ink")).toBeUndefined();
        expect(findTextAnnotationAtLocation([inkAt, inkNoteAt, legacyAt, bookmarkAt], "loc-legacy")).toBeUndefined();
        expect(findTextAnnotationAtLocation([highlightAt, inkAt], "loc-highlight")).toBe(highlightAt);
        expect(findTextAnnotationAtLocation([highlightAt], undefined)).toBeUndefined();

        const index = buildAnnotationsByLocation([highlightAt]);
        expect(resolveTextAnnotationAtLocation(index, [], "loc-highlight")).toBe(highlightAt);
        expect(resolveTextAnnotationAtLocation(index, [inkAt, legacyAt], "loc-ink")).toBeUndefined();
        expect(resolveTextAnnotationAtLocation(index, [inkAt, legacyAt], "loc-legacy")).toBeUndefined();
        expect(resolveTextAnnotationAtLocation(index, [noteAt], "loc-note")).toBe(noteAt);
        expect(resolveTextAnnotationAtLocation(index, undefined, "loc-note")).toBeUndefined();
    });
});

describe("editable text annotation guard", () => {
    const ink = { ...inkHighlight, id: "editable-ink" } as unknown as Annotation;
    const legacy = { ...legacyDrawing, id: "editable-legacy" } as unknown as Annotation;
    const text = { ...textHighlight, id: "editable-text" };
    const note = { ...textNote, id: "editable-note" };

    it("ignores stale editing ids that point at ink, legacy drawings or bookmarks", () => {
        const byId = new Map([
            ["editable-ink", ink],
            ["editable-legacy", legacy],
            ["loc-bookmark", bookmark],
            ["editable-text", text],
        ]);
        expect(resolveEditableTextAnnotation("editable-ink", byId)).toBeUndefined();
        expect(resolveEditableTextAnnotation("editable-legacy", byId)).toBeUndefined();
        expect(resolveEditableTextAnnotation("loc-bookmark", byId)).toBeUndefined();
        expect(resolveEditableTextAnnotation("missing", byId)).toBeUndefined();
        expect(resolveEditableTextAnnotation(undefined, byId)).toBeUndefined();
        expect(resolveEditableTextAnnotation("editable-text", byId)).toBe(text);
    });

    it("resolves fresh text annotations but rejects fresh ink and legacy drawings", () => {
        const empty = new Map<string, Annotation>();
        expect(resolveEditableTextAnnotation("editable-ink", empty, [ink])).toBeUndefined();
        expect(resolveEditableTextAnnotation("editable-legacy", empty, [legacy])).toBeUndefined();
        expect(resolveEditableTextAnnotation("loc-bookmark", empty, [bookmark])).toBeUndefined();
        expect(resolveEditableTextAnnotation("editable-note", empty, [note])).toBe(note);
    });
});

describe("reader selection and merge ink exclusion", () => {
    const cfi = "epubcfi(/6/4!/4/2,/1:0,/1:10)";

    it("never matches ink as an existing text highlight", () => {
        expect(findAnnotationForSelection(
            [{ type: "highlight", location: cfi, selectedText: "Ink text", ink: inkPayload }],
            cfi,
            "Ink text",
        )).toBeUndefined();
        expect(findAnnotationForSelection(
            [{ type: "note", location: cfi, selectedText: "Legacy", pdfAnnotationType: "drawing", drawingData: "[]" }],
            cfi,
            "Legacy",
        )).toBeUndefined();
        const text = { type: "highlight", location: cfi, selectedText: "Text" };
        expect(findAnnotationForSelection([
            { type: "highlight", location: cfi, selectedText: "Ink text", ink: inkPayload },
            text,
        ], cfi, "Text")).toBe(text);
    });

    it("never offers ink as a merge target", () => {
        const text = { type: "highlight", location: cfi, selectedText: "Text" };
        const fresh = "epubcfi(/6/4!/4/2,/1:2,/1:8)";
        expect(findMergeTargets([
            { type: "highlight", location: cfi, selectedText: "Ink text", ink: inkPayload },
            { type: "note", location: cfi, selectedText: "Legacy", pdfAnnotationType: "drawing", drawingData: "[]" },
            text,
        ], fresh)).toEqual([text]);
    });
});

describe("FoliateEngine ink exclusion", () => {
    const textAnn: Annotation = {
        id: "text", bookId: "b", type: "highlight",
        location: "epubcfi(/6/4!/4/2,/1:0,/1:5)", selectedText: "Text", color: "yellow",
        createdAt: new Date(0),
    };
    const inkAnn: Annotation = {
        ...inkHighlight, bookId: "b", location: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
        createdAt: new Date(0), updatedAt: new Date(0),
    };
    const legacyAnn: Annotation = {
        ...legacyDrawing, bookId: "b", location: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
        createdAt: new Date(0), updatedAt: new Date(0),
    };

    function makeEngine(loadedSections: number[]) {
        const engine = new FoliateEngine({});
        const overlayers = new Map(loadedSections.map((index) => [index, { redraw: vi.fn() }]));
        const view = {
            resolveNavigation: vi.fn((cfi: string) => {
                const match = /^epubcfi\(\/6\/(\d+)/.exec(cfi);
                return match ? { index: Number(match[1]) / 2 - 1 } : undefined;
            }),
            goTo: vi.fn(async () => undefined),
            addAnnotation: vi.fn(async () => undefined),
            deleteAnnotation: vi.fn(async () => undefined),
            renderer: {
                getContents: () => [...overlayers].map(([index, overlayer]) => ({ index, overlayer })),
            },
        };
        Object.assign(engine as object, { view, book: {} });
        return { engine, view };
    }

    it("loads only text annotations into the highlight view and overlay", async () => {
        const { engine, view } = makeEngine([1]);
        await engine.loadAnnotations([textAnn, inkAnn, legacyAnn]);
        expect(engine.getAnnotations().map((a) => a.id)).toEqual(["text"]);
        expect(view.addAnnotation).toHaveBeenCalledTimes(1);
        expect(view.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({
            value: textAnn.location, selectedText: "Text",
        }));
    });

    it("ignores ink passed to addAnnotation but keeps text annotations", async () => {
        const { engine, view } = makeEngine([1]);
        await engine.addAnnotation(inkAnn);
        await engine.addAnnotation(legacyAnn);
        expect(engine.getAnnotations()).toEqual([]);
        expect(view.addAnnotation).not.toHaveBeenCalled();

        await engine.addAnnotation(textAnn);
        expect(engine.getAnnotations().map((a) => a.id)).toEqual(["text"]);
        expect(view.addAnnotation).toHaveBeenCalledTimes(1);
    });

    it("never draws ink when rendering a section even if present in the annotation map", async () => {
        const { engine, view } = makeEngine([1]);
        (engine as unknown as { annotations: Map<string, Annotation> }).annotations =
            new Map([textAnn, inkAnn, legacyAnn].map((a) => [a.id, a]));
        await engine.renderAnnotationsForSection(1);
        expect(view.addAnnotation).toHaveBeenCalledTimes(1);
        expect(view.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({
            value: textAnn.location, selectedText: "Text",
        }));
    });
});

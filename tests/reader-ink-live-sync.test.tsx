// @vitest-environment jsdom
import React, { act, useCallback, useMemo, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReaderAnnotationsPanel } from "../src/features/reader/components/ReaderAnnotationsPanel";
import {
  useActiveDocumentAnnotations,
  useInkEngineSync,
} from "../src/features/reader/hooks/useReactiveDocumentAnnotations";
import {
  applyReaderReflowHighlightRemove,
  navigateToInkAnnotation,
  removeAnnotationFromPanel,
  resolveInkReaderNavigation,
  type InkEngineHandle,
} from "../src/features/reader/lib/ink-reader";
import { useReaderAnnotationController } from "../src/features/reader/hooks/useReaderAnnotationController";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import { isInkAnnotation } from "../src/core/lib/ink-annotation";
import { useLibraryStore } from "../src/core/store";
import type { Annotation, InkPayload } from "../src/core/types";

const created = new Date(2026, 11, 15, 12, 0, 0);

function makeInk(overrides: Partial<Annotation> & { id: string; bookId: string }): Annotation {
  return {
    referenceId: overrides.bookId,
    type: "note",
    location: "pdf:page:2",
    selectedText: "Freehand annotation",
    color: "blue",
    chapterTitle: "Chapter 2",
    pageNumber: 2,
    createdAt: created,
    ink: {
      version: 1,
      kind: "page",
      color: "blue",
      widthLevel: 2,
      pageNumber: 2,
      points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
    },
    ...overrides,
  } as Annotation;
}

function makeReflowInk(overrides: Partial<Annotation> & { id: string; bookId: string }): Annotation {
  const ink: InkPayload = {
    version: 1,
    kind: "reflow",
    color: "blue",
    widthLevel: 2,
    sectionIndex: 1,
    points: [{ kind: "text", cfi: "epubcfi(/6/4!/4/2,/1:2,/1:3)", dx: 1, dy: 2 }],
  };
  return makeInk({
    location: "epubcfi(/6/4!/4/2,/1:0,/1:1)",
    ink,
    ...overrides,
  });
}

function makeText(overrides: Partial<Annotation> & { id: string; bookId: string }): Annotation {
  return {
    referenceId: overrides.bookId,
    type: "highlight",
    location: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
    selectedText: "highlighted text",
    color: "yellow",
    createdAt: created,
    ...overrides,
  } as Annotation;
}

function makeEngineSpies() {
  const engine: InkEngineHandle & {
    addInkAnnotation: ReturnType<typeof vi.fn>;
    updateInkAnnotation: ReturnType<typeof vi.fn>;
    removeInkAnnotation: ReturnType<typeof vi.fn>;
  } = {
    addInkAnnotation: vi.fn(async () => undefined),
    updateInkAnnotation: vi.fn(async () => undefined),
    removeInkAnnotation: vi.fn(async () => undefined),
  };
  return engine;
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

interface LiveSyncHarnessProps {
  activeDocId: string | null;
  engine: InkEngineHandle;
  enabled?: boolean;
}

function LiveSyncHarness({ activeDocId, engine, enabled = true }: LiveSyncHarnessProps) {
  const annotations = useActiveDocumentAnnotations(activeDocId);
  const engineRef = useRef<InkEngineHandle | null>(engine);
  engineRef.current = engine;
  useInkEngineSync({ activeDocId, annotations, enabled, engineRef });
  return (
    <>
      <div data-reader-props>{annotations.map((annotation) => annotation.id).join(",")}</div>
      <ReaderAnnotationsPanel
        bookId={activeDocId ?? ""}
        visible
        onClose={() => undefined}
        onNavigate={() => undefined}
        onDelete={() => undefined}
      />
    </>
  );
}

interface DeleteHistoryHarnessProps {
  activeDocId: string;
  isPdfFormat: boolean;
  engine: InkEngineHandle;
}

function DeleteHistoryHarness({ activeDocId, isPdfFormat, engine }: DeleteHistoryHarnessProps) {
  const annotations = useActiveDocumentAnnotations(activeDocId);
  const engineRef = useRef<InkEngineHandle | null>(engine);
  engineRef.current = engine;
  useInkEngineSync({ activeDocId, annotations, enabled: !isPdfFormat, engineRef });

  const addAnnotation = useLibraryStore((state) => state.addAnnotation);
  const removeAnnotation = useLibraryStore((state) => state.removeAnnotation);
  const restoreAnnotation = useLibraryStore((state) => state.restoreAnnotation);
  const getBookAnnotations = useLibraryStore((state) => state.getBookAnnotations);

  const applyInkAnnotationAdd = useCallback((annotation: Annotation) => {
    addAnnotation(annotation);
  }, [addAnnotation]);
  const applyInkAnnotationRestore = useCallback((annotation: Annotation) => {
    restoreAnnotation(annotation);
  }, [restoreAnnotation]);
  const applyInkAnnotationRemove = useCallback((annotationId: string) => {
    removeAnnotation(annotationId);
  }, [removeAnnotation]);

  const historyActions = useMemo(() => ({
    addAnnotation: applyInkAnnotationAdd,
    restoreAnnotation: applyInkAnnotationRestore,
    removeAnnotation: applyInkAnnotationRemove,
  }), [applyInkAnnotationAdd, applyInkAnnotationRestore, applyInkAnnotationRemove]);

  const controller = useReaderAnnotationController({ actions: historyActions });
  const recordInkHistory = useCallback((operation: Parameters<typeof controller.pushOperation>[0]) => {
    controller.pushOperation(operation);
  }, [controller.pushOperation]);

  const handlePdfRemove = useCallback((annotationId: string) => {
    const existing = annotations.find((annotation) => annotation.id === annotationId);
    if (existing && isInkAnnotation(existing)) {
      recordInkHistory({ kind: "remove", annotation: existing });
    }
    removeAnnotation(annotationId);
  }, [annotations, recordInkHistory, removeAnnotation]);

  const handlePanelDelete = useCallback((annotationId: string) => {
    removeAnnotationFromPanel({
      annotationId,
      annotations,
      activeDocId,
      isPdfFormat,
      getBookAnnotations,
      onPdfRemove: handlePdfRemove,
      onTextRemove: (id) => removeAnnotation(id),
      applyInkRemove: applyInkAnnotationRemove,
      recordInkHistory,
    });
  }, [
    activeDocId,
    annotations,
    applyInkAnnotationRemove,
    getBookAnnotations,
    handlePdfRemove,
    isPdfFormat,
    recordInkHistory,
    removeAnnotation,
  ]);

  return (
    <>
      <ReaderAnnotationsPanel
        bookId={activeDocId}
        visible
        onClose={() => undefined}
        onNavigate={() => undefined}
        onDelete={handlePanelDelete}
      />
      <button type="button" data-undo onClick={() => controller.undo()}>Test Undo</button>
      <button type="button" data-redo onClick={() => controller.redo()}>Test Redo</button>
      <span data-undo-depth>{controller.undoStackRef.current.length}</span>
      <span data-redo-depth>{controller.redoStackRef.current.length}</span>
    </>
  );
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
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
  useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
  vi.clearAllMocks();
});

describe("live reader annotation state for the active document", () => {
  it("updates an open RSS article, its PDF/annotation props, panel list, and engine on add/update/remove without reopening", () => {
    const engine = makeEngineSpies();
    act(() => {
      root?.render(<LiveSyncHarness activeDocId="rss:article-1" engine={engine} />);
    });

    const rssInk = makeReflowInk({
      id: "rss-ink-1",
      bookId: "rss:article-1",
      chapterTitle: "RSS section",
    });
    act(() => {
      useLibraryStore.getState().addAnnotation(rssInk);
    });

    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("rss-ink-1");
    expect(engine.addInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.addInkAnnotation).toHaveBeenCalledWith(rssInk);

    act(() => tabButton("Ink").click());
    expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual(["rss-ink-1"]);
    expect(inkRows()[0].textContent).toContain("RSS section");

    const otherBookInk = makeInk({ id: "other-book-ink", bookId: "other-book" });
    act(() => {
      useLibraryStore.getState().addAnnotation(otherBookInk);
    });
    expect(engine.addInkAnnotation).toHaveBeenCalledTimes(1);
    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("rss-ink-1");

    const updatedPayload: InkPayload = {
      version: 1,
      kind: "reflow",
      color: "red",
      widthLevel: 3,
      sectionIndex: 1,
      points: [{ kind: "text", cfi: "epubcfi(/6/4!/4/2,/1:4,/1:5)", dx: 1, dy: 2 }],
    };
    act(() => {
      useLibraryStore.getState().updateAnnotation("rss-ink-1", {
        chapterTitle: "Updated article section",
        color: "red",
        ink: updatedPayload,
      });
    });
    expect(engine.updateInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.updateInkAnnotation).toHaveBeenCalledWith(expect.objectContaining({
      id: "rss-ink-1",
      chapterTitle: "Updated article section",
      ink: updatedPayload,
    }));
    expect(inkRows()[0].textContent).toContain("Updated article section");
    expect(inkRows()[0].getAttribute("data-ink-color")).toBe("red");

    act(() => {
      useLibraryStore.getState().removeAnnotation("rss-ink-1");
    });
    expect(engine.removeInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.removeInkAnnotation).toHaveBeenCalledWith("rss-ink-1");
    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("");
    expect(inkRows()).toHaveLength(0);
  });

  it("applies incoming store replacements for an open book as incremental ink updates", () => {
    const initial = makeInk({ id: "book-ink-1", bookId: "book-1", chapterTitle: "Chapter 1" });
    useLibraryStore.setState({ annotations: [initial] });
    const engine = makeEngineSpies();
    act(() => {
      root?.render(<LiveSyncHarness activeDocId="book-1" engine={engine} />);
    });
    engine.addInkAnnotation.mockClear();
    act(() => tabButton("Ink").click());

    const remote = makeInk({
      id: "remote-ink-1",
      bookId: "book-1",
      chapterTitle: "Remote chapter",
      color: "purple",
    });
    act(() => {
      useLibraryStore.setState((state) => ({
        annotations: [...state.annotations, remote],
      }));
    });
    expect(engine.addInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.addInkAnnotation).toHaveBeenCalledWith(remote);
    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("book-ink-1,remote-ink-1");
    expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual([
      "book-ink-1",
      "remote-ink-1",
    ]);

    const remoteUpdated = {
      ...remote,
      chapterTitle: "Remote chapter edited",
      color: "green",
    } as Annotation;
    act(() => {
      useLibraryStore.setState((state) => ({
        annotations: state.annotations.map((annotation) => (
          annotation.id === remoteUpdated.id ? remoteUpdated : annotation
        )),
      }));
    });
    expect(engine.updateInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.updateInkAnnotation).toHaveBeenCalledWith(remoteUpdated);
    expect(inkRows()[1].textContent).toContain("Remote chapter edited");

    act(() => {
      useLibraryStore.setState((state) => ({
        annotations: state.annotations.filter((annotation) => annotation.id !== "remote-ink-1"),
      }));
    });
    expect(engine.removeInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.removeInkAnnotation).toHaveBeenCalledWith("remote-ink-1");
    expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual(["book-ink-1"]);
  });

  it("switches the reactive slice when activeDocId changes to another document", () => {
    const bookInk = makeInk({ id: "book-ink-1", bookId: "book-1" });
    const rssInk = makeReflowInk({ id: "rss-ink-1", bookId: "rss:article-1" });
    useLibraryStore.setState({ annotations: [bookInk, rssInk] });
    const engine = makeEngineSpies();

    act(() => {
      root?.render(<LiveSyncHarness activeDocId="book-1" engine={engine} />);
    });
    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("book-ink-1");

    act(() => {
      root?.render(<LiveSyncHarness activeDocId="rss:article-1" engine={engine} />);
    });
    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("rss-ink-1");

    engine.addInkAnnotation.mockClear();
    const nextRssInk = makeReflowInk({ id: "rss-ink-2", bookId: "rss:article-1" });
    act(() => {
      useLibraryStore.getState().addAnnotation(nextRssInk);
    });
    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("rss-ink-1,rss-ink-2");
    expect(engine.addInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.addInkAnnotation).toHaveBeenCalledWith(nextRssInk);
  });
});

describe("panel ink deletion and session history", () => {
  it("records one remove operation for non-PDF ink and restores through restoreAnnotation on Undo", () => {
    const ink = makeInk({ id: "stroke-1", bookId: "book-1" });
    useLibraryStore.setState({ annotations: [ink], deletionTombstones: [] });
    const engine = makeEngineSpies();
    act(() => {
      root?.render(<DeleteHistoryHarness activeDocId="book-1" isPdfFormat={false} engine={engine} />);
    });
    engine.addInkAnnotation.mockClear();
    act(() => tabButton("Ink").click());

    const deleteButton = inkRows()[0].querySelector<HTMLButtonElement>('button[aria-label="Delete ink annotation"]');
    act(() => deleteButton?.click());

    expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === "stroke-1")).toBe(false);
    const tombstone = useLibraryStore.getState().deletionTombstones.find(
      (entry) => entry.entityType === "annotation" && entry.entityId === "stroke-1",
    );
    expect(tombstone).toBeTruthy();
    expect(engine.removeInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.removeInkAnnotation).toHaveBeenCalledWith("stroke-1");
    expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("1");
    expect(document.querySelector("[data-redo-depth]")?.textContent).toBe("0");
    expect(inkRows()).toHaveLength(0);

    act(() => document.querySelector<HTMLButtonElement>("[data-undo]")?.click());
    const restored = useLibraryStore.getState().annotations.find((annotation) => annotation.id === "stroke-1");
    expect(restored).toBeTruthy();
    expect(restored?.ink).toEqual(ink.ink);
    expect(new Date(restored!.updatedAt!).getTime()).toBeGreaterThan(new Date(tombstone!.deletedAt).getTime());
    expect(useLibraryStore.getState().deletionTombstones.some((entry) => entry.entityId === "stroke-1")).toBe(false);
    expect(engine.addInkAnnotation).toHaveBeenCalledTimes(1);
    expect(engine.addInkAnnotation).toHaveBeenCalledWith(expect.objectContaining({ id: "stroke-1" }));
    expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("0");
    expect(document.querySelector("[data-redo-depth]")?.textContent).toBe("1");
    expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual(["stroke-1"]);

    act(() => document.querySelector<HTMLButtonElement>("[data-redo]")?.click());
    expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === "stroke-1")).toBe(false);
    expect(engine.removeInkAnnotation).toHaveBeenCalledTimes(2);
    expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("1");
  });

  it("records one remove operation for PDF ink through the PDF removal path", () => {
    const ink = makeInk({ id: "pdf-stroke-1", bookId: "book-1" });
    useLibraryStore.setState({ annotations: [ink], deletionTombstones: [] });
    const engine = makeEngineSpies();
    act(() => {
      root?.render(<DeleteHistoryHarness activeDocId="book-1" isPdfFormat engine={engine} />);
    });
    act(() => tabButton("Ink").click());
    const deleteButton = inkRows()[0].querySelector<HTMLButtonElement>('button[aria-label="Delete ink annotation"]');
    act(() => deleteButton?.click());

    expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === "pdf-stroke-1")).toBe(false);
    expect(engine.removeInkAnnotation).not.toHaveBeenCalled();
    expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("1");
    expect(document.querySelector("[data-redo-depth]")?.textContent).toBe("0");

    act(() => document.querySelector<HTMLButtonElement>("[data-undo]")?.click());
    expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === "pdf-stroke-1")).toBe(true);
    expect(document.querySelector("[data-undo-depth]")?.textContent).toBe("0");
  });
});

interface ReflowHighlightCleanupInput {
  removed: Annotation[];
  activeDocId?: string;
  snapshot?: Annotation[];
  localAnnotations?: Annotation[];
  editingHighlightId?: string | null;
  activeAnnotationId?: string | null;
  lastCreatedHighlight?: {
    annotationId: string;
    text: string;
    cfi: string;
    sectionIndex: number;
    timestamp: number;
  } | null;
  extraHandlers?: Record<string, ReturnType<typeof vi.fn>>;
}

function runReaderReflowHighlightCleanup(input: ReflowHighlightCleanupInput) {
  const docId = input.activeDocId ?? "book-1";
  const snapshot = input.snapshot ?? useLibraryStore.getState().getBookAnnotations(docId);
  let localAnnotations = [...(input.localAnnotations ?? snapshot)];
  const lastCreatedHighlightRef: {
    current: ReflowHighlightCleanupInput["lastCreatedHighlight"];
  } = { current: input.lastCreatedHighlight ?? null };
  const callOrder: string[] = [];
  const removeAnnotation = vi.fn((id: string) => {
    callOrder.push(`remove:${id}`);
    useLibraryStore.getState().removeAnnotation(id);
  });
  const removeLocalAnnotation = vi.fn((id: string) => {
    callOrder.push(`local:${id}`);
    localAnnotations = localAnnotations.filter((annotation) => annotation.id !== id);
  });
  const clearLastCreatedHighlight = vi.fn(() => {
    callOrder.push("clear-last-created");
    lastCreatedHighlightRef.current = null;
  });
  const closeNoteEditor = vi.fn(() => {
    callOrder.push("close-note-editor");
  });
  const closeHighlightPopover = vi.fn((_options: { clearSelection?: boolean }) => {
    callOrder.push("close-popover");
  });
  const handlers = {
    removeAnnotation,
    removeLocalAnnotation,
    clearLastCreatedHighlight,
    closeNoteEditor,
    closeHighlightPopover,
    ...(input.extraHandlers ?? {}),
  };
  applyReaderReflowHighlightRemove({
    removed: input.removed,
    snapshot,
    editingHighlightId: input.editingHighlightId ?? null,
    activeAnnotationId: input.activeAnnotationId ?? null,
    lastCreatedHighlightId: lastCreatedHighlightRef.current?.annotationId ?? null,
    handlers: handlers as Parameters<typeof applyReaderReflowHighlightRemove>[0]["handlers"],
  });
  return {
    snapshot,
    localAnnotations: () => localAnnotations,
    lastCreatedHighlightRef,
    removeAnnotation,
    removeLocalAnnotation,
    clearLastCreatedHighlight,
    closeNoteEditor,
    closeHighlightPopover,
    callOrder,
  };
}

describe("Reader reflow highlight eraser cleanup", () => {
  const baseLocation = "epubcfi(/6/2!/4/2,/1:0,/1:5)";

  it("sweeps one snapshot for present text records, exact-location duplicates, dedupe, and skips absent or non-text ids", () => {
    const removedA = makeText({ id: "hl-a", bookId: "book-1", location: baseLocation });
    const unloadedDuplicate = makeText({
      id: "hl-dup",
      bookId: "book-1",
      location: baseLocation,
      type: "note",
      noteContent: "duplicate note",
    });
    const secondDuplicate = makeText({
      id: "hl-dup-2",
      bookId: "book-1",
      location: baseLocation,
      color: "green",
    });
    const prefixRelative = makeText({
      id: "hl-prefix",
      bookId: "book-1",
      location: `${baseLocation}!prefix`,
    });
    const bookmark = makeText({ id: "bm-1", bookId: "book-1", location: baseLocation, type: "bookmark" });
    const inkAtLocation = makeReflowInk({ id: "ink-1", bookId: "book-1", location: baseLocation });
    const otherText = makeText({
      id: "hl-other",
      bookId: "book-1",
      location: "epubcfi(/6/2!/4/2,/1:10,/1:20)",
    });
    const absent = makeText({ id: "hl-absent", bookId: "book-1", location: `${baseLocation}!absent` });
    useLibraryStore.setState({
      annotations: [
        removedA,
        unloadedDuplicate,
        secondDuplicate,
        prefixRelative,
        bookmark,
        inkAtLocation,
        otherText,
      ],
      deletionTombstones: [],
    });

    const harness = runReaderReflowHighlightCleanup({
      removed: [removedA, removedA, secondDuplicate, absent, bookmark, inkAtLocation],
    });

    const removedIds = harness.removeAnnotation.mock.calls.map((call) => call[0] as string);
    expect(removedIds).toHaveLength(3);
    expect(removedIds.slice().sort()).toEqual(["hl-a", "hl-dup", "hl-dup-2"]);
    const localRemovedIds = harness.removeLocalAnnotation.mock.calls.map((call) => call[0] as string);
    expect(localRemovedIds).toHaveLength(3);
    expect(localRemovedIds.slice().sort()).toEqual(["hl-a", "hl-dup", "hl-dup-2"]);

    const tombstones = useLibraryStore.getState().deletionTombstones
      .filter((tombstone) => tombstone.entityType === "annotation")
      .map((tombstone) => tombstone.entityId);
    expect(tombstones.slice().sort()).toEqual(["hl-a", "hl-dup", "hl-dup-2"]);

    const survivors = ["bm-1", "hl-other", "hl-prefix", "ink-1"].sort();
    expect(useLibraryStore.getState().annotations
      .map((annotation) => annotation.id)
      .sort()).toEqual(survivors);
    expect(harness.localAnnotations()
      .map((annotation) => annotation.id)
      .sort()).toEqual(survivors);
    expect(harness.localAnnotations().some((annotation) =>
      ["hl-a", "hl-dup", "hl-dup-2"].includes(annotation.id))).toBe(false);

    expect(harness.closeNoteEditor).not.toHaveBeenCalled();
    expect(harness.closeHighlightPopover).not.toHaveBeenCalled();
    expect(harness.clearLastCreatedHighlight).not.toHaveBeenCalled();
  });

  it("does nothing for an empty removed batch", () => {
    const existing = makeText({ id: "hl-a", bookId: "book-1", location: baseLocation });
    useLibraryStore.setState({ annotations: [existing], deletionTombstones: [] });
    const harness = runReaderReflowHighlightCleanup({
      removed: [],
      editingHighlightId: "hl-a",
      activeAnnotationId: "hl-a",
    });
    expect(harness.removeAnnotation).not.toHaveBeenCalled();
    expect(harness.removeLocalAnnotation).not.toHaveBeenCalled();
    expect(harness.closeNoteEditor).not.toHaveBeenCalled();
    expect(harness.closeHighlightPopover).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().annotations.map((annotation) => annotation.id)).toEqual(["hl-a"]);
    expect(useLibraryStore.getState().deletionTombstones).toEqual([]);
  });

  it.each([
    { label: "matching present text id", annotationId: "hl-a", shouldClear: true },
    { label: "surviving text id", annotationId: "hl-other", shouldClear: false },
    { label: "store-absent id", annotationId: "hl-absent", shouldClear: false },
    { label: "non-text store id", annotationId: "bm-1", shouldClear: false },
  ])("clears lastCreatedHighlightRef only for the $label", ({ annotationId, shouldClear }) => {
    const removedA = makeText({ id: "hl-a", bookId: "book-1", location: baseLocation });
    const otherText = makeText({ id: "hl-other", bookId: "book-1", location: "other-location" });
    const bookmark = makeText({ id: "bm-1", bookId: "book-1", location: baseLocation, type: "bookmark" });
    const absent = makeText({ id: "hl-absent", bookId: "book-1", location: "absent-location" });
    useLibraryStore.setState({ annotations: [removedA, otherText, bookmark], deletionTombstones: [] });
    const lastCreated = {
      annotationId,
      text: "text",
      cfi: baseLocation,
      sectionIndex: 0,
      timestamp: 1,
    };
    const harness = runReaderReflowHighlightCleanup({
      removed: [removedA, absent, bookmark],
      lastCreatedHighlight: lastCreated,
    });
    if (shouldClear) {
      expect(harness.clearLastCreatedHighlight).toHaveBeenCalledTimes(1);
      expect(harness.lastCreatedHighlightRef.current).toBeNull();
    } else {
      expect(harness.clearLastCreatedHighlight).not.toHaveBeenCalled();
      expect(harness.lastCreatedHighlightRef.current).toEqual(lastCreated);
    }
  });

  it.each([
    {
      label: "matching editingHighlightId",
      editingHighlightId: "hl-a",
      activeAnnotationId: null,
      closeNote: true,
      closePopover: true,
    },
    {
      label: "matching editingHighlightId and activeAnnotation id",
      editingHighlightId: "hl-a",
      activeAnnotationId: "hl-a",
      closeNote: true,
      closePopover: true,
    },
    {
      label: "only matching activeAnnotation id",
      editingHighlightId: null,
      activeAnnotationId: "hl-a",
      closeNote: false,
      closePopover: true,
    },
    {
      label: "matching activeAnnotation id while editing a different highlight",
      editingHighlightId: "hl-other",
      activeAnnotationId: "hl-a",
      closeNote: false,
      closePopover: true,
    },
    {
      label: "unrelated open highlight UI",
      editingHighlightId: "hl-other",
      activeAnnotationId: "hl-other",
      closeNote: false,
      closePopover: false,
    },
    {
      label: "non-bound new-highlight editor",
      editingHighlightId: null,
      activeAnnotationId: null,
      closeNote: false,
      closePopover: false,
    },
  ])("closes matching UI for $label while preserving selection", ({
    editingHighlightId,
    activeAnnotationId,
    closeNote,
    closePopover,
  }) => {
    const removedA = makeText({ id: "hl-a", bookId: "book-1", location: baseLocation });
    const otherText = makeText({ id: "hl-other", bookId: "book-1", location: "other-location" });
    useLibraryStore.setState({ annotations: [removedA, otherText], deletionTombstones: [] });
    const harness = runReaderReflowHighlightCleanup({
      removed: [removedA],
      editingHighlightId,
      activeAnnotationId,
    });
    expect(harness.closeNoteEditor).toHaveBeenCalledTimes(closeNote ? 1 : 0);
    expect(harness.closeHighlightPopover).toHaveBeenCalledTimes(closePopover ? 1 : 0);
    if (closePopover) {
      expect(harness.closeHighlightPopover).toHaveBeenCalledWith({ clearSelection: false });
    }
    if (closeNote && closePopover) {
      expect(harness.callOrder.filter((entry) =>
        entry === "close-note-editor" || entry === "close-popover"))
        .toEqual(["close-note-editor", "close-popover"]);
    }
  });

  it("does not record ink history, call engine highlight removal, search, or bookmark logic", () => {
    const removedA = makeText({ id: "hl-a", bookId: "book-1", location: baseLocation });
    useLibraryStore.setState({ annotations: [removedA], deletionTombstones: [] });
    const recordHistory = vi.fn();
    const removeHighlight = vi.fn();
    const removeInkAnnotation = vi.fn();
    const search = vi.fn();
    const toggleBookmark = vi.fn();
    const engine = {
      addInkAnnotation: vi.fn(async () => undefined),
      updateInkAnnotation: vi.fn(async () => undefined),
      removeInkAnnotation,
    };
    act(() => {
      root?.render(<LiveSyncHarness activeDocId="book-1" engine={engine} />);
    });
    engine.addInkAnnotation.mockClear();

    act(() => {
      runReaderReflowHighlightCleanup({
        removed: [removedA],
        extraHandlers: {
          recordHistory,
          removeHighlight,
          removeInkAnnotation,
          search,
          toggleBookmark,
        },
      });
    });

    expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === "hl-a")).toBe(false);
    expect(recordHistory).not.toHaveBeenCalled();
    expect(removeHighlight).not.toHaveBeenCalled();
    expect(removeInkAnnotation).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
    expect(toggleBookmark).not.toHaveBeenCalled();
    expect(document.querySelector("[data-reader-props]")?.textContent).toBe("");
  });
});

describe("dedicated ink navigation", () => {
  const pageInk = makeInk({ id: "page-ink", bookId: "book-1", pageNumber: 2 });
  const legacyDrawing = {
    ...pageInk,
    id: "legacy-page-ink",
    ink: undefined,
    pdfAnnotationType: "drawing",
    drawingData: "[{\"x\":10,\"y\":20}]",
    pageNumber: 5,
  } as unknown as Annotation;
  const reflowInk = makeReflowInk({ id: "reflow-ink", bookId: "book-1" });

  it("resolves PDF page ink and legacy PDF drawings to their page", () => {
    expect(resolveInkReaderNavigation(pageInk, true)).toEqual({ kind: "pdf-page", pageNumber: 2 });
    expect(resolveInkReaderNavigation(legacyDrawing, true)).toEqual({ kind: "pdf-page", pageNumber: 5 });
  });

  it("routes PDF page ink to goToPage and reflow/comic ink to goToInkAnnotation without any search fallback", async () => {
    const pdfGoToPage = vi.fn();
    const viewportGoToInkAnnotation = vi.fn(async () => undefined);

    await expect(navigateToInkAnnotation(pageInk, {
      isPdfFormat: true,
      pdfGoToPage,
      viewportGoToInkAnnotation,
    })).resolves.toBe(true);
    expect(pdfGoToPage).toHaveBeenCalledWith(2);
    expect(viewportGoToInkAnnotation).not.toHaveBeenCalled();

    await expect(navigateToInkAnnotation(reflowInk, {
      isPdfFormat: false,
      pdfGoToPage,
      viewportGoToInkAnnotation,
    })).resolves.toBe(true);
    expect(viewportGoToInkAnnotation).toHaveBeenCalledWith(reflowInk);

    const comicInk = makeInk({
      id: "comic-ink",
      bookId: "book-1",
      location: "comic:page:7",
      ink: {
        version: 1,
        kind: "page",
        color: "blue",
        widthLevel: 2,
        pageNumber: 7,
        points: [{ x: 0.25, y: 0.75 }],
      },
    });
    await expect(navigateToInkAnnotation(comicInk, {
      isPdfFormat: false,
      pdfGoToPage,
      viewportGoToInkAnnotation,
    })).resolves.toBe(true);
    expect(viewportGoToInkAnnotation).toHaveBeenCalledWith(comicInk);
    expect(pdfGoToPage).toHaveBeenCalledTimes(1);
  });

  it("handles malformed ink without falling back and leaves non-ink annotations to text navigation", async () => {
    const malformed = { ...pageInk, id: "malformed", location: "epubcfi(/6/2)", ink: { version: 99 } } as unknown as Annotation;
    expect(resolveInkReaderNavigation(malformed, false)).toEqual({ kind: "none" });
    expect(resolveInkReaderNavigation(malformed, true)).toEqual({ kind: "none" });

    const pdfGoToPage = vi.fn();
    const viewportGoToInkAnnotation = vi.fn(async () => undefined);
    await expect(navigateToInkAnnotation(malformed, {
      isPdfFormat: false,
      pdfGoToPage,
      viewportGoToInkAnnotation,
    })).resolves.toBe(true);
    expect(pdfGoToPage).not.toHaveBeenCalled();
    expect(viewportGoToInkAnnotation).not.toHaveBeenCalled();

    const textHighlight = {
      ...pageInk,
      id: "text-highlight",
      type: "highlight",
      ink: undefined,
    } as Annotation;
    await expect(navigateToInkAnnotation(textHighlight, {
      isPdfFormat: false,
      pdfGoToPage,
      viewportGoToInkAnnotation,
    })).resolves.toBe(false);
    expect(viewportGoToInkAnnotation).not.toHaveBeenCalled();
  });

  it("FoliateEngine maintains ink incrementally and navigates ink anchors without placeholder text search", async () => {
    const engine = new FoliateEngine({});
    // Mirror foliate view.resolveNavigation: numeric targets select the section,
    // while any object with a numeric fraction lets fraction win (including 0 ->
    // the book start), which is the bug this regression guards.
    let resolvedSectionIndex = -1;
    const resolveNavigation = vi.fn((target: unknown) => {
      if (typeof target === "number") return { index: target };
      if (target && typeof target === "object" && typeof (target as { fraction?: unknown }).fraction === "number") {
        return { index: 0 };
      }
      if (typeof target === "string" && target.startsWith("epubcfi(")) {
        const match = /^epubcfi\(\/6\/(\d+)/.exec(target);
        return { index: match ? Number(match[1]) / 2 - 1 : 0 };
      }
      return { index: 0 };
    });
    const view = {
      resolveNavigation,
      goTo: vi.fn(async (target: unknown) => {
        const resolved = resolveNavigation(target);
        resolvedSectionIndex = resolved.index;
        return resolved;
      }),
      search: vi.fn(() => {
        throw new Error("placeholder text search must not run for ink");
      }),
    };
    Object.assign(engine as object, { view, book: {} });

    await engine.addInkAnnotation(pageInk);
    await engine.addInkAnnotation({ ...pageInk, id: "text-only", ink: undefined, pdfAnnotationType: undefined } as Annotation);
    expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual(["page-ink"]);

    const updatedPageInk = { ...pageInk, color: "green" } as Annotation;
    await engine.updateInkAnnotation(updatedPageInk);
    expect(engine.getInkAnnotations()).toEqual([updatedPageInk]);

    await engine.goToInkAnnotation(reflowInk);
    expect(view.goTo).toHaveBeenLastCalledWith("epubcfi(/6/4!/4/2,/1:2,/1:3)");
    expect(resolvedSectionIndex).toBe(1);

    const sectionInk = makeReflowInk({
      id: "section-ink",
      bookId: "book-1",
      ink: {
        version: 1,
        kind: "reflow",
        color: "blue",
        widthLevel: 2,
        sectionIndex: 5,
        points: [{ kind: "section", fx: 0.5, fy: 0.5 }],
      },
    });
    await engine.goToInkAnnotation(sectionInk);
    expect(view.goTo).toHaveBeenLastCalledWith(5);
    expect(resolvedSectionIndex).toBe(5);

    const comicInk = makeInk({
      id: "comic-page-ink",
      bookId: "book-1",
      ink: {
        version: 1,
        kind: "page",
        color: "blue",
        widthLevel: 2,
        pageNumber: 7,
        points: [{ x: 0.25, y: 0.75 }],
      },
    });
    await engine.goToInkAnnotation(comicInk);
    expect(view.goTo).toHaveBeenLastCalledWith(6);
    expect(resolvedSectionIndex).toBe(6);

    const callsBeforeMalformed = view.goTo.mock.calls.length;
    const malformed = { ...pageInk, id: "bad-ink", ink: { version: 99 } } as unknown as Annotation;
    await engine.goToInkAnnotation(malformed);
    expect(view.goTo).toHaveBeenCalledTimes(callsBeforeMalformed);
    expect(view.search).not.toHaveBeenCalled();

    await engine.removeInkAnnotation("page-ink");
    expect(engine.getInkAnnotations().some((annotation) => annotation.id === "page-ink")).toBe(false);
  });
});

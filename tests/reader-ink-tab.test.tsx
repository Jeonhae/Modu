// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ReaderAnnotationsPanel,
  filterInkAnnotations,
  filterTextAnnotations,
  getInkRowLocation,
} from "../src/features/reader/components/ReaderAnnotationsPanel";
import { useLibraryStore } from "../src/core/store";
import type { Annotation } from "../src/core/types";

const created = new Date(2026, 11, 15, 12, 0, 0);

const pageInk = {
  id: "ink-1",
  bookId: "book-1",
  referenceId: "book-1",
  type: "note",
  location: "pdf:page:2",
  selectedText: "Freehand annotation",
  color: "blue",
  createdAt: created,
  ink: {
    version: 1,
    kind: "page",
    color: "blue",
    widthLevel: 2,
    pageNumber: 2,
    points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
  },
} as unknown as Annotation;

const legacyDrawing = {
  id: "legacy-ink-1",
  bookId: "book-1",
  referenceId: "book-1",
  type: "note",
  location: "pdf:page:4",
  selectedText: "Freehand annotation",
  color: "red",
  pageNumber: 4,
  pdfAnnotationType: "drawing",
  drawingData: "[{\"x\":10,\"y\":20},{\"x\":30,\"y\":40}]",
  createdAt: created,
} as unknown as Annotation;

const textHighlight = {
  id: "highlight-1",
  bookId: "book-1",
  referenceId: "book-1",
  type: "highlight",
  location: "epubcfi(/6/2!/4/2,/1:0,/1:6)",
  selectedText: "A real text highlight",
  color: "yellow",
  chapterTitle: "Chapter 1",
  createdAt: created,
} as unknown as Annotation;

const textNote = {
  id: "note-1",
  bookId: "book-1",
  referenceId: "book-1",
  type: "note",
  location: "epubcfi(/6/2!/4/4,/1:0,/1:4)",
  selectedText: "A text note selection",
  noteContent: "A text note",
  color: "green",
  createdAt: created,
} as unknown as Annotation;

const bookmark = {
  id: "bookmark-1",
  bookId: "book-1",
  referenceId: "book-1",
  type: "bookmark",
  location: "epubcfi(/6/4!/4/2)",
  selectedText: "Bookmark",
  createdAt: created,
} as unknown as Annotation;

function renderPanel(overrides: Partial<React.ComponentProps<typeof ReaderAnnotationsPanel>> = {}) {
  const props: React.ComponentProps<typeof ReaderAnnotationsPanel> = {
    bookId: "book-1",
    visible: true,
    onClose: vi.fn(),
    onNavigate: vi.fn(),
    ...overrides,
  };
  act(() => {
    root?.render(<ReaderAnnotationsPanel {...props} />);
  });
  return props;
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
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = "";
  useLibraryStore.setState({ annotations: [], deletionTombstones: [] });
  vi.clearAllMocks();
});

describe("ReaderAnnotationsPanel ink tab helpers", () => {
  it("splits ink records from text highlights, including legacy PDF drawings", () => {
    const all = [pageInk, legacyDrawing, textHighlight, textNote, bookmark];
    expect(filterInkAnnotations(all).map((annotation) => annotation.id)).toEqual([
      "ink-1",
      "legacy-ink-1",
    ]);
    expect(filterTextAnnotations(all).map((annotation) => annotation.id)).toEqual([
      "highlight-1",
      "note-1",
    ]);
  });

  it("prefers chapter metadata and falls back to a page label for ink locations", () => {
    const chapterInk = { ...pageInk, chapterTitle: "Chapter 7" } as Annotation;
    expect(getInkRowLocation(chapterInk)).toBe("Chapter 7");
    expect(getInkRowLocation(pageInk)).toBe("Page 2");
    expect(getInkRowLocation(legacyDrawing)).toBe("Page 4");
    expect(getInkRowLocation({ ...pageInk, id: "no-page", ink: undefined } as Annotation)).toBe("Ink");

    const reflowInk = {
      id: "reflow-1",
      bookId: "book-1",
      referenceId: "book-1",
      type: "note",
      location: "section:2",
      selectedText: "Freehand annotation",
      color: "blue",
      createdAt: created,
      ink: {
        version: 1,
        kind: "reflow",
        color: "blue",
        widthLevel: 2,
        sectionIndex: 2,
        points: [
          { kind: "section", fx: 0.1, fy: 0.2 },
          { kind: "section", fx: 0.3, fy: 0.4 },
        ],
      },
    } as unknown as Annotation;
    expect(getInkRowLocation(reflowInk)).toBe("Section 3");
    expect(getInkRowLocation({ ...reflowInk, chapterTitle: "Chapter 3" } as Annotation)).toBe("Chapter 3");

    const v2ReflowInk = {
      ...reflowInk,
      id: "reflow-v2",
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
    } as unknown as Annotation;
    expect(getInkRowLocation(v2ReflowInk)).toBe("Section 3");
    expect(getInkRowLocation({ ...v2ReflowInk, chapterTitle: "Chapter 3" } as Annotation)).toBe("Chapter 3");

    const unknownVersionInk = {
      ...reflowInk,
      id: "reflow-v3",
      ink: { ...reflowInk.ink, version: 3 },
    } as unknown as Annotation;
    expect(getInkRowLocation(unknownVersionInk)).toBe("Ink");
  });
});

describe("ReaderAnnotationsPanel Ink tab", () => {
  it("renders a dedicated Ink tab and keeps ink out of the Highlights list", () => {
    useLibraryStore.setState({ annotations: [pageInk, legacyDrawing, textHighlight, textNote] });
    renderPanel();
    act(() => tabButton("Highlights").click());

    expect(document.body.textContent).toContain("A real text highlight");
    expect(document.body.textContent).toContain("A text note selection");
    expect(document.body.textContent).not.toContain("Freehand annotation");
    expect(inkRows()).toHaveLength(0);

    act(() => tabButton("Ink").click());
    expect(inkRows().map((row) => row.getAttribute("data-ink-row"))).toEqual([
      "ink-1",
      "legacy-ink-1",
    ]);
    expect(document.body.textContent).not.toContain("A real text highlight");
  });

  it("renders compact ink rows with swatch, label, location, date, Jump and Delete and no thumbnail", () => {
    useLibraryStore.setState({
      annotations: [
        { ...pageInk, chapterTitle: "Chapter 2" } as Annotation,
        legacyDrawing,
      ],
    });
    const props = renderPanel({ onDelete: vi.fn() });
    act(() => tabButton("Ink").click());

    const rows = inkRows();
    expect(rows).toHaveLength(2);

    const modern = rows[0];
    expect(modern.textContent).toContain("Ink");
    expect(modern.textContent).toContain("Chapter 2");
    expect(modern.textContent).toContain("Dec 15, 2026");
    expect(modern.getAttribute("data-ink-color")).toBe("blue");
    const swatch = modern.querySelector<HTMLElement>("[data-ink-swatch]");
    expect(swatch).toBeTruthy();
    expect(swatch?.style.backgroundColor).not.toBe("");
    expect(modern.querySelector("img, canvas, [data-ink-preview]")).toBeNull();

    const legacy = rows[1];
    expect(legacy.getAttribute("data-ink-row")).toBe("legacy-ink-1");
    expect(legacy.getAttribute("data-ink-color")).toBe("red");
    expect(legacy.textContent).toContain("Ink");
    expect(legacy.textContent).toContain("Page 4");
    expect(legacy.textContent).toContain("Dec 15, 2026");
    expect(legacy.querySelector("img, canvas, [data-ink-preview]")).toBeNull();

    const modernJump = rows[0].querySelector<HTMLButtonElement>('button[aria-label="Jump to this ink annotation"]');
    expect(modernJump?.textContent).toContain("Jump");
    act(() => modernJump?.click());
    expect(props.onNavigate).toHaveBeenCalledTimes(1);
    expect(props.onNavigate).toHaveBeenCalledWith(pageInk.location, expect.objectContaining({ id: "ink-1" }));
    expect(props.onClose).toHaveBeenCalledTimes(1);

    const legacyDelete = rows[1].querySelector<HTMLButtonElement>('button[aria-label="Delete ink annotation"]');
    expect(legacyDelete?.textContent).toContain("Delete");
    act(() => legacyDelete?.click());
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onDelete).toHaveBeenCalledWith("legacy-ink-1");
    // Reader owns the ink deletion transaction so Undo history is recorded once.
    expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === "legacy-ink-1")).toBe(true);
  });

  it("falls back to removing from the store when no onDelete callback is supplied", () => {
    useLibraryStore.setState({ annotations: [pageInk] });
    renderPanel();
    act(() => tabButton("Ink").click());
    const deleteButton = inkRows()[0].querySelector<HTMLButtonElement>('button[aria-label="Delete ink annotation"]');
    act(() => deleteButton?.click());
    expect(useLibraryStore.getState().annotations.some((annotation) => annotation.id === "ink-1")).toBe(false);
  });

  it("jumps legacy PDF drawings through the dedicated ink navigation callback", () => {
    useLibraryStore.setState({ annotations: [legacyDrawing] });
    const props = renderPanel();
    act(() => tabButton("Ink").click());
    const jumpButton = inkRows()[0].querySelector<HTMLButtonElement>('button[aria-label="Jump to this ink annotation"]');
    act(() => jumpButton?.click());
    expect(props.onNavigate).toHaveBeenCalledWith(legacyDrawing.location, expect.objectContaining({
      id: "legacy-ink-1",
      pdfAnnotationType: "drawing",
    }));
  });
});

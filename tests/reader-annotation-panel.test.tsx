// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReaderAnnotationPanel } from "../src/features/reader/components/ReaderAnnotationPanel";
import {
  applyReaderAnnotationUiAction,
  dismissAnnotationLayers,
  isAnnotationPanelPageNavigationEnabled,
  isAnnotationToolAvailable,
  isHighlightToolAvailable,
  isReaderChromeVisible,
  mapAnnotationToolToPdfMode,
  resolveAndroidBackAction,
  resolveAnnotationColorTarget,
  resolveAnnotationDismissAction,
  shouldResetAnnotationForReaderPanel,
  READER_ANNOTATION_SETTINGS_ID,
  type AnnotationDismissHandlers,
} from "../src/features/reader/lib/annotation-panel";
import { normalizePdfAnnotation } from "../src/features/reader/lib/annotation-normalize";
import type { BookFormat, HighlightColor, InkWidthLevel } from "../src/core/types";
import {
  useReaderAnnotationController,
  type ReaderAnnotationTool,
} from "../src/features/reader/hooks/useReaderAnnotationController";

function panelProps(overrides: Partial<React.ComponentProps<typeof ReaderAnnotationPanel>> = {}) {
  return {
    open: true,
    format: "epub" as BookFormat,
    activeTool: "pen" as ReaderAnnotationTool,
    inkColor: "blue" as HighlightColor,
    inkWidth: 2 as InkWidthLevel,
    highlightColor: "yellow" as HighlightColor,
    annotationMode: "none" as const,
    pageNumber: 1,
    totalPages: 10,
    onToolChange: vi.fn(),
    onColorChange: vi.fn(),
    onWidthChange: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onClose: vi.fn(),
    onPrevPage: vi.fn(),
    onNextPage: vi.fn(),
    ...overrides,
  };
}

describe("ReaderAnnotationPanel", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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
  });

  const buttonByName = (name: string) =>
    Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.getAttribute("aria-label") === name,
    );

  const buttonByText = (name: string) =>
    Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.trim() === name,
    );

  const swatches = () =>
    Array.from(document.body.querySelectorAll<HTMLButtonElement>('button[aria-label$="colour"]'));

  const renderPanel = (overrides: Partial<React.ComponentProps<typeof ReaderAnnotationPanel>> = {}) => {
    const props = panelProps(overrides);
    act(() => {
      root?.render(<ReaderAnnotationPanel {...props} />);
    });
    return props;
  };

  it("keeps a closed non-modal dialog hidden and inert", () => {
    renderPanel({ open: false });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Annotation settings"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.hasAttribute("inert")).toBe(true);
    expect(dialog?.getAttribute("aria-hidden")).toBe("true");
    expect(dialog?.hasAttribute("aria-modal")).toBe(false);
    expect(dialog?.getAttribute("data-reader-annotation-panel")).toBe("true");
  });

  it("renders a non-modal dialog with group order and the close control", () => {
    renderPanel({ format: "pdf", activeTool: "pen", pageNumber: 3, totalPages: 12 });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Annotation settings"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.hasAttribute("aria-modal")).toBe(false);
    expect(dialog?.className).toContain("reader-sheet");
    expect(dialog?.className).toContain("border-2");
    expect(document.body.querySelector('[data-reader-annotation-panel]')).toBe(dialog);
    const headings = Array.from(dialog?.querySelectorAll("h2") ?? []).map((heading) => heading.textContent?.trim());
    expect(headings).toEqual(["Mode", "Color", "Thickness", "History", "Page"]);
    expect(buttonByName("Close annotation settings")).toBeTruthy();
    expect(buttonByName("Done")).toBeUndefined();
  });

  it("disables Color and Thickness with no active tool", () => {
    renderPanel({ activeTool: "none" });
    expect(buttonByName("Pen")?.getAttribute("aria-pressed")).toBe("false");
    expect(buttonByName("Eraser")?.getAttribute("aria-pressed")).toBe("false");
    for (const swatch of swatches()) {
      expect(swatch.disabled).toBe(true);
      expect(swatch.getAttribute("aria-pressed")).toBe("false");
    }
    for (const label of ["Thin", "Medium", "Thick"]) {
      expect(buttonByName(label)?.disabled).toBe(true);
      expect(buttonByName(label)?.getAttribute("aria-pressed")).toBe("false");
    }
    expect(buttonByName("Undo")?.disabled).toBe(false);
  });

  it("leaves the ReaderNavbar space for reflowable drawing mode on narrow viewports", () => {
    renderPanel({ format: "epub", activeTool: "pen" });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Annotation settings"]')!;
    expect(dialog.style.getPropertyValue("--floating-panel-mobile-bottom")).toContain("--reader-navbar-height");
    renderPanel({ format: "epub", activeTool: "highlight" });
    expect(dialog.style.getPropertyValue("--floating-panel-mobile-bottom")).toBe("");
  });

  it("shows Highlight for reflowable text formats and keeps Text PDF-only", () => {
    for (const format of ["epub", "mobi", "azw", "azw3", "fb2"] as const) {
      renderPanel({ format, activeTool: "highlight", annotationMode: "none" });
      const highlight = buttonByName("Highlight");
      expect(highlight, `missing Highlight for ${format}`).toBeTruthy();
      expect(highlight?.getAttribute("title")).toBe("Highlight text");
      expect(buttonByName("Text")).toBeUndefined();
      expect(buttonByName("Pen")).toBeTruthy();
      expect(buttonByName("Eraser")).toBeTruthy();
      expect(swatches()).toHaveLength(6);
      expect(buttonByName("Previous page")).toBeUndefined();
      act(() => root?.unmount());
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
    }
  });

  it("exposes reflowable Highlight state and title accessibly and disables widths", () => {
    const props = renderPanel({ format: "epub", activeTool: "highlight", annotationMode: "none" });
    const highlight = buttonByName("Highlight");
    expect(highlight?.getAttribute("title")).toBe("Highlight text");
    expect(highlight?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Text")).toBeUndefined();
    expect(buttonByName("Thin")?.disabled).toBe(true);
    act(() => highlight?.click());
    expect(props.onToolChange).toHaveBeenCalledWith("highlight");
  });

  it("shows PDF Highlight and Text tools plus fixed-layout page navigation", () => {
    renderPanel({ format: "pdf", activeTool: "highlight", annotationMode: "highlight", highlightColor: "yellow", pageNumber: 3, totalPages: 12 });
    expect(buttonByName("Highlight")).toBeTruthy();
    expect(buttonByName("Text")).toBeTruthy();
    expect(document.body.textContent).toContain("3 / 12");
    expect(buttonByName("Previous page")).toBeTruthy();
    expect(buttonByName("Next page")).toBeTruthy();
  });

  it("shows page navigation for comics without PDF-only tools", () => {
    for (const format of ["cbz", "cbr"] as const) {
      renderPanel({ format, pageNumber: 2, totalPages: 8 });
      expect(buttonByName("Highlight")).toBeUndefined();
      expect(buttonByName("Text")).toBeUndefined();
      expect(buttonByName("Previous page")).toBeTruthy();
      expect(buttonByName("Next page")).toBeTruthy();
      expect(document.body.textContent).toContain("2 / 8");
    }
  });

  it("marks the active tool and width with aria-pressed", () => {
    const props = renderPanel({ activeTool: "eraser", inkWidth: 3 });
    expect(buttonByName("Pen")?.getAttribute("aria-pressed")).toBe("false");
    expect(buttonByName("Eraser")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Thick")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Medium")?.getAttribute("aria-pressed")).toBe("false");
    act(() => buttonByName("Pen")?.click());
    expect(props.onToolChange).toHaveBeenCalledWith("pen");
  });

  it("calls the tool change callback for every visible tool", () => {
    const props = renderPanel({ format: "pdf", activeTool: "pen", annotationMode: "pen" });
    act(() => buttonByName("Eraser")?.click());
    act(() => buttonByName("Highlight")?.click());
    act(() => buttonByName("Text")?.click());
    expect(props.onToolChange.mock.calls.map(([tool]) => tool)).toEqual(["eraser", "highlight", "text"]);
  });

  it("routes swatch clicks through onColorChange and marks the active tool's colour", () => {
    const penProps = renderPanel({
      format: "pdf",
      activeTool: "pen",
      annotationMode: "pen",
      inkColor: "blue",
      highlightColor: "yellow",
    });
    expect(buttonByName("Blue colour")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Yellow colour")?.getAttribute("aria-pressed")).toBe("false");
    act(() => buttonByName("Red colour")?.click());
    expect(penProps.onColorChange).toHaveBeenCalledWith("red");

    const highlightProps = renderPanel({
      format: "pdf",
      activeTool: "highlight",
      annotationMode: "highlight",
      inkColor: "blue",
      highlightColor: "yellow",
    });
    expect(buttonByName("Yellow colour")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Blue colour")?.getAttribute("aria-pressed")).toBe("false");
    act(() => buttonByName("Green colour")?.click());
    expect(highlightProps.onColorChange).toHaveBeenCalledWith("green");

    const textProps = renderPanel({
      format: "pdf",
      activeTool: "text",
      annotationMode: "text",
      inkColor: "blue",
      highlightColor: "yellow",
    });
    expect(buttonByName("Blue colour")?.getAttribute("aria-pressed")).toBe("true");
    act(() => buttonByName("Purple colour")?.click());
    expect(textProps.onColorChange).toHaveBeenCalledWith("purple");
  });

  it("allows choosing the currently active colour (Blue when pen is active)", () => {
    const props = renderPanel({ activeTool: "pen", inkColor: "blue" });
    act(() => buttonByName("Blue colour")?.click());
    expect(props.onColorChange).toHaveBeenCalledWith("blue");
  });

  it("disables colour swatches while the eraser is active without marking one selected", () => {
    const props = renderPanel({ activeTool: "eraser", inkColor: "blue" });
    for (const swatch of swatches()) {
      expect(swatch.disabled).toBe(true);
    }
    expect(swatches().some((swatch) => swatch.getAttribute("aria-pressed") === "true")).toBe(false);
    act(() => buttonByName("Red colour")?.click());
    expect(props.onColorChange).not.toHaveBeenCalled();
  });

  it("disables width controls for non-ink tools but keeps them for pen and eraser", () => {
    renderPanel({ format: "pdf", activeTool: "highlight", annotationMode: "highlight" });
    for (const label of ["Thin", "Medium", "Thick"]) {
      expect(buttonByName(label)?.disabled).toBe(true);
    }

    renderPanel({ format: "pdf", activeTool: "text", annotationMode: "text" });
    for (const label of ["Thin", "Medium", "Thick"]) {
      expect(buttonByName(label)?.disabled).toBe(true);
    }

    renderPanel({ format: "pdf", activeTool: "pen", annotationMode: "pen" });
    for (const label of ["Thin", "Medium", "Thick"]) {
      expect(buttonByName(label)?.disabled).toBe(false);
    }

    renderPanel({ format: "pdf", activeTool: "eraser", annotationMode: "erase" });
    for (const label of ["Thin", "Medium", "Thick"]) {
      expect(buttonByName(label)?.disabled).toBe(false);
    }
  });

  it("invokes width, history, close, and page navigation callbacks", () => {
    const props = renderPanel({ format: "cbz", inkWidth: 1, pageNumber: 3, totalPages: 12 });
    act(() => buttonByName("Thick")?.click());
    expect(props.onWidthChange).toHaveBeenCalledWith(3);
    act(() => buttonByName("Undo")?.click());
    expect(props.onUndo).toHaveBeenCalledTimes(1);
    act(() => buttonByName("Redo")?.click());
    expect(props.onRedo).toHaveBeenCalledTimes(1);
    act(() => buttonByName("Close annotation settings")?.click());
    expect(props.onClose).toHaveBeenCalledTimes(1);
    act(() => buttonByName("Previous page")?.click());
    expect(props.onPrevPage).toHaveBeenCalledTimes(1);
    act(() => buttonByName("Next page")?.click());
    expect(props.onNextPage).toHaveBeenCalledTimes(1);
  });

  it("disables Undo/Redo when history availability is explicitly false", () => {
    renderPanel({ canUndo: false, canRedo: false });
    expect(buttonByName("Undo")?.disabled).toBe(true);
    expect(buttonByName("Redo")?.disabled).toBe(true);
  });

  it("wires Undo/Redo to a real controller without passing the click event as actions", () => {
    const calls: string[] = [];
    let activeController: ReturnType<typeof useReaderAnnotationController> | null = null;

    function Harness() {
      const controller = useReaderAnnotationController({
        actions: {
          addAnnotation: (annotation) => calls.push(`add:${annotation.id}`),
          restoreAnnotation: (annotation) => calls.push(`restore:${annotation.id}`),
          removeAnnotation: (id) => calls.push(`remove:${id}`),
        },
      });
      activeController = controller;
      return (
        <ReaderAnnotationPanel
          {...panelProps({
            open: controller.panelOpen,
            activeTool: controller.activeTool,
            inkColor: controller.inkColor,
            inkWidth: controller.inkWidth,
            annotationMode: mapAnnotationToolToPdfMode(controller.activeTool, false),
            onUndo: controller.undo,
            onRedo: controller.redo,
            onClose: controller.closePanel,
            canUndo: controller.canUndo,
            canRedo: controller.canRedo,
          })}
        />
      );
    }

    act(() => root?.render(<Harness />));
    act(() => activeController?.openPanel());
    act(() => activeController?.pushOperation({ kind: "add", annotation: { id: "ink-1" } as never }));

    expect(buttonByName("Undo")?.disabled).toBe(false);
    act(() => buttonByName("Undo")?.click());
    expect(calls).toEqual(["remove:ink-1"]);
    expect(activeController?.undoStackRef.current).toEqual([]);
    expect(activeController?.redoStackRef.current).toHaveLength(1);
    expect(buttonByName("Undo")?.disabled).toBe(true);
    expect(buttonByName("Redo")?.disabled).toBe(false);

    act(() => buttonByName("Redo")?.click());
    expect(calls).toEqual(["remove:ink-1", "restore:ink-1"]);
    expect(activeController?.undoStackRef.current).toHaveLength(1);
    expect(activeController?.redoStackRef.current).toEqual([]);
  });

  it("exposes accessible labels and pressed states on every control", () => {
    renderPanel({ format: "pdf", activeTool: "highlight", annotationMode: "highlight" });
    const dialog = document.body.querySelector('[role="dialog"][aria-label="Annotation settings"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.querySelector('[role="group"][aria-label="Mode"]')).toBeTruthy();
    expect(dialog?.querySelector('[role="group"][aria-label="Color"]')).toBeTruthy();
    expect(dialog?.querySelector('[role="group"][aria-label="Thickness"]')).toBeTruthy();
    expect(dialog?.querySelector('[role="group"][aria-label="History"]')).toBeTruthy();
    for (const label of ["Pen", "Eraser", "Highlight", "Text", "Undo", "Redo", "Close annotation settings", "Previous page", "Next page"]) {
      const button = buttonByName(label);
      expect(button, `missing aria-label ${label}`).toBeTruthy();
    }
    expect(buttonByName("Pen")?.getAttribute("aria-pressed")).toBe("false");
    expect(buttonByName("Highlight")?.getAttribute("aria-pressed")).toBe("true");
  });

  it("uses a scrollable grouped layout that keeps the close control in the fixed header", () => {
    renderPanel({ format: "pdf", activeTool: "highlight", annotationMode: "highlight" });
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Annotation settings"]')!;
    expect(dialog.className).toContain("overflow-hidden");
    expect(dialog.className).toContain("max-h-[var(--floating-panel-mobile-max-height,var(--layout-floating-panel-max-height))]");
    const header = dialog.firstElementChild as HTMLElement;
    expect(header.textContent).toContain("Pen");
    expect(header.textContent).not.toContain("Done");
    expect(buttonByName("Close annotation settings")?.closest("button")).toBeTruthy();
    const body = dialog.lastElementChild as HTMLElement;
    expect(body.className).toContain("overflow-y-auto");
    expect(body.className).toContain("overscroll-contain");
  });

  it("uses the shared desktop floating-panel position and width tokens", () => {
    renderPanel();
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Annotation settings"]')!;
    expect(dialog.className).toContain("sm:top-[var(--layout-floating-panel-top-offset)]");
    expect(dialog.className).toContain("sm:right-5");
    expect(dialog.className).toContain("sm:w-[var(--layout-floating-panel-width)]");
    expect(dialog.className).not.toContain("left-1/2");
    expect(dialog.style.top).toBe("");
  });
});

describe("annotation panel reader helpers", () => {
  it("maps controller tools to the existing PDF annotation mode", () => {
    expect(mapAnnotationToolToPdfMode("pen", true)).toBe("pen");
    expect(mapAnnotationToolToPdfMode("eraser", true)).toBe("erase");
    expect(mapAnnotationToolToPdfMode("highlight", true)).toBe("highlight");
    expect(mapAnnotationToolToPdfMode("text", true)).toBe("text");
    expect(mapAnnotationToolToPdfMode("none", true)).toBe("none");
    expect(mapAnnotationToolToPdfMode("pen", false)).toBe("none");
    expect(mapAnnotationToolToPdfMode("highlight", false)).toBe("none");
    expect(mapAnnotationToolToPdfMode("text", false)).toBe("none");
  });

  it("routes reflow highlight swatches to the highlight category", () => {
    expect(resolveAnnotationColorTarget("pen", false)).toBe("ink");
    expect(resolveAnnotationColorTarget("text", true)).toBe("ink");
    expect(resolveAnnotationColorTarget("highlight", true)).toBe("highlight");
    expect(resolveAnnotationColorTarget("highlight", false)).toBe("highlight");
    expect(resolveAnnotationColorTarget("eraser", true)).toBe("none");
    expect(resolveAnnotationColorTarget("eraser", false)).toBe("none");
    expect(isHighlightToolAvailable("epub")).toBe(true);
    expect(isHighlightToolAvailable("pdf")).toBe(true);
    expect(isHighlightToolAvailable("cbz")).toBe(false);
    expect(isAnnotationToolAvailable("cbz", "highlight")).toBe(false);
    expect(isAnnotationToolAvailable("epub", "text")).toBe(false);
    expect(isAnnotationToolAvailable("pdf", "text")).toBe(true);
  });

  it("pins reader chrome whenever the panel is open or any annotation tool is active", () => {
    expect(isReaderChromeVisible(false, null, true)).toBe(true);
    expect(isReaderChromeVisible(false, null, false)).toBe(false);
    expect(isReaderChromeVisible(true, null, false)).toBe(true);
    expect(isReaderChromeVisible(false, "toc", false)).toBe(true);
    expect(isReaderChromeVisible(false, null, false, "pen")).toBe(true);
    expect(isReaderChromeVisible(false, null, false, "eraser")).toBe(true);
    expect(isReaderChromeVisible(false, null, false, "highlight")).toBe(true);
    expect(isReaderChromeVisible(false, null, false, "text")).toBe(true);
    expect(isReaderChromeVisible(false, null, false, "none")).toBe(false);
    expect(isReaderChromeVisible(true, null, false, "none")).toBe(true);
  });

  it("resolves annotation dismissal order before reader panels", () => {
    const base = {
      annotationPanelOpen: false,
      showColorPicker: false,
      showNoteEditor: false,
      showSelectionBubble: false,
      activeTool: "none" as const,
      activePanel: null,
      speedReadMode: false,
      canNavigateHistory: false,
    };
    expect(READER_ANNOTATION_SETTINGS_ID).toBe("reader-annotation-settings");
    expect(resolveAnnotationDismissAction(base)).toBe("none");
    expect(resolveAnnotationDismissAction({ ...base, activeTool: "highlight" })).toBe("exitAnnotationTool");
    expect(resolveAnnotationDismissAction({ ...base, annotationPanelOpen: true, showColorPicker: true, activeTool: "pen" })).toBe("closeAnnotation");
    expect(resolveAnnotationDismissAction({ ...base, showColorPicker: true, activeTool: "pen" })).toBe("closeColorPicker");
    expect(resolveAnnotationDismissAction({ ...base, showNoteEditor: true, activeTool: "highlight" })).toBe("closeNoteEditor");
    expect(resolveAnnotationDismissAction({ ...base, showSelectionBubble: true, activeTool: "text" })).toBe("closeSelectionBubble");
    expect(resolveAndroidBackAction({ ...base, activeTool: "pen", activePanel: "toc", speedReadMode: true })).toBe("exitAnnotationTool");
    expect(resolveAndroidBackAction({ ...base, activeTool: "none", activePanel: "toc", speedReadMode: true })).toBe("closePanel");
    expect(shouldResetAnnotationForReaderPanel("menu")).toBe(false);
    for (const panel of ["toc", "search", "settings", "bookmarks", "info", null]) {
      expect(shouldResetAnnotationForReaderPanel(panel)).toBe(true);
    }
  });

  it("toggles the More menu while preserving panelOpen and activeTool", () => {
    const base = { activePanel: "toc", panelOpen: true, activeTool: "pen" as const };
    const opened = applyReaderAnnotationUiAction(base, { type: "toggle-panel", panel: "menu" });
    expect(opened).toEqual({ activePanel: "menu", panelOpen: true, activeTool: "pen" });
    const closed = applyReaderAnnotationUiAction(opened, { type: "toggle-panel", panel: "menu" });
    expect(closed).toEqual({ activePanel: null, panelOpen: true, activeTool: "pen" });
  });

  it("toggles normal reader panels, closing the annotation panel and clearing the active tool", () => {
    for (const panel of ["toc", "search", "settings", "bookmarks", "info", null]) {
      const opened = applyReaderAnnotationUiAction(
        { activePanel: null, panelOpen: true, activeTool: "pen" },
        { type: "toggle-panel", panel },
      );
      expect(opened).toEqual({ activePanel: panel, panelOpen: false, activeTool: "none" });
      const closed = applyReaderAnnotationUiAction(opened, { type: "toggle-panel", panel });
      expect(closed).toEqual({ activePanel: null, panelOpen: false, activeTool: "none" });
    }
  });

  it("toggles annotation settings independently of the active tool and panel", () => {
    const opened = applyReaderAnnotationUiAction(
      { activePanel: "toc", panelOpen: false, activeTool: "highlight" },
      { type: "toggle-settings" },
    );
    expect(opened).toEqual({ activePanel: null, panelOpen: true, activeTool: "highlight" });
    const closed = applyReaderAnnotationUiAction(opened, { type: "toggle-settings" });
    expect(closed).toEqual({ activePanel: null, panelOpen: false, activeTool: "highlight" });
    const menuKept = applyReaderAnnotationUiAction(
      { activePanel: "menu", panelOpen: true, activeTool: "eraser" },
      { type: "toggle-settings" },
    );
    expect(menuKept).toEqual({ activePanel: "menu", panelOpen: false, activeTool: "eraser" });
  });

  it("toggles the annotation tool without changing panel visibility", () => {
    const entered = applyReaderAnnotationUiAction(
      { activePanel: "toc", panelOpen: true, activeTool: "none" },
      { type: "toggle-tool" },
    );
    expect(entered).toEqual({ activePanel: null, panelOpen: true, activeTool: "pen" });
    const exited = applyReaderAnnotationUiAction(
      { activePanel: "toc", panelOpen: true, activeTool: "eraser" },
      { type: "toggle-tool" },
    );
    expect(exited).toEqual({ activePanel: "toc", panelOpen: true, activeTool: "none" });
  });

  it("dismisses annotation layers in precedence order and invokes only the expected handlers", () => {
    const handlers: AnnotationDismissHandlers = {
      closePanel: vi.fn(),
      closeColorPicker: vi.fn(),
      closeNoteEditor: vi.fn(),
      clearReflowSelection: vi.fn(),
      clearPdfSelection: vi.fn(),
      exitTool: vi.fn(),
    };
    const all = {
      annotationPanelOpen: true,
      showColorPicker: true,
      showNoteEditor: true,
      showSelectionBubble: true,
      activeTool: "pen" as ReaderAnnotationTool,
    };
    const reset = () => {
      for (const handler of Object.values(handlers)) handler.mockClear();
    };
    const expectOnly = (name: keyof AnnotationDismissHandlers, extra?: keyof AnnotationDismissHandlers) => {
      for (const [key, handler] of Object.entries(handlers)) {
        if (key === name || key === extra) expect(handler, key).toHaveBeenCalledTimes(1);
        else expect(handler, key).not.toHaveBeenCalled();
      }
    };

    expect(dismissAnnotationLayers(all, handlers)).toBe(true);
    expectOnly("closePanel");
    reset();

    expect(dismissAnnotationLayers({ ...all, annotationPanelOpen: false }, handlers)).toBe(true);
    expectOnly("closeColorPicker");
    reset();

    expect(dismissAnnotationLayers({ ...all, annotationPanelOpen: false, showColorPicker: false }, handlers)).toBe(true);
    expectOnly("closeNoteEditor");
    reset();

    expect(dismissAnnotationLayers({
      ...all,
      annotationPanelOpen: false,
      showColorPicker: false,
      showNoteEditor: false,
    }, handlers)).toBe(true);
    for (const handler of Object.values(handlers)) {
      if (handler === handlers.clearReflowSelection || handler === handlers.clearPdfSelection) {
        expect(handler).toHaveBeenCalledTimes(1);
      } else {
        expect(handler).not.toHaveBeenCalled();
      }
    }
    reset();

    expect(dismissAnnotationLayers({
      ...all,
      annotationPanelOpen: false,
      showColorPicker: false,
      showNoteEditor: false,
      showSelectionBubble: false,
    }, handlers)).toBe(true);
    expectOnly("exitTool");
    reset();

    expect(dismissAnnotationLayers({
      annotationPanelOpen: false,
      showColorPicker: false,
      showNoteEditor: false,
      showSelectionBubble: false,
      activeTool: "none",
    }, handlers)).toBe(false);
    for (const handler of Object.values(handlers)) {
      expect(handler).not.toHaveBeenCalled();
    }
  });

  it("enables fixed-layout page navigation only for PDF and comic formats", () => {
    expect(isAnnotationPanelPageNavigationEnabled("pdf")).toBe(true);
    expect(isAnnotationPanelPageNavigationEnabled("cbz")).toBe(true);
    expect(isAnnotationPanelPageNavigationEnabled("cbr")).toBe(true);
    expect(isAnnotationPanelPageNavigationEnabled("epub")).toBe(false);
    expect(isAnnotationPanelPageNavigationEnabled("mobi")).toBe(false);
    expect(isAnnotationPanelPageNavigationEnabled(undefined)).toBe(false);
  });

  it("preserves the versioned ink payload and sync fields when normalizing PDF annotations", () => {
    const ink = {
      version: 1 as const,
      kind: "page" as const,
      color: "blue" as const,
      widthLevel: 2 as const,
      pageNumber: 4,
      points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.25 }],
    };
    const baseUpdatedAt = new Date("2026-01-01T00:00:00.000Z");
    const normalized = normalizePdfAnnotation(
      {
        id: "ink-annotation-1",
        pdfAnnotationType: "drawing",
        drawingData: "[{\"x\":10,\"y\":20},{\"x\":30,\"y\":40}]",
        ink,
        baseUpdatedAt,
        pageNumber: 4,
      },
      {
        bookId: "book-1",
        pageNumber: 1,
        highlightColor: "yellow",
        inkColor: "red",
        inkWidth: 1,
        chapterInfo: { chapterTitle: "Page 4", chapterIndex: 3 },
      },
    );

    expect(normalized.id).toBe("ink-annotation-1");
    expect(normalized.ink).toEqual(ink);
    expect(normalized.color).toBe("blue");
    expect(normalized.strokeWidth).toBe(3);
    expect(normalized.drawingData).toBe("[{\"x\":10,\"y\":20},{\"x\":30,\"y\":40}]");
    expect(normalized.pageNumber).toBe(4);
    expect(normalized.location).toBe("pdf:page:4");
    expect(normalized.chapterTitle).toBe("Page 4");
    expect(normalized.chapterIndex).toBe(3);
    expect(normalized.baseUpdatedAt).toBeInstanceOf(Date);
    expect(normalized.baseUpdatedAt?.getTime()).toBe(baseUpdatedAt.getTime());
  });

  it("resolves Android back precedence with the annotation panel first", () => {
    const base = {
      annotationPanelOpen: false,
      showColorPicker: false,
      showNoteEditor: false,
      activeTool: "none" as ReaderAnnotationTool,
      activePanel: null,
      speedReadMode: false,
      canNavigateHistory: false,
    };
    expect(resolveAndroidBackAction({ ...base, annotationPanelOpen: true, showColorPicker: true, activePanel: "toc", canNavigateHistory: true })).toBe("closeAnnotation");
    expect(resolveAndroidBackAction({ ...base, activeTool: "pen", activePanel: "toc", canNavigateHistory: true })).toBe("exitAnnotationTool");
    expect(resolveAndroidBackAction({ ...base, showColorPicker: true, activePanel: "toc", canNavigateHistory: true })).toBe("closeColorPicker");
    expect(resolveAndroidBackAction({ ...base, showNoteEditor: true, activePanel: "toc", canNavigateHistory: true })).toBe("closeNoteEditor");
    expect(resolveAndroidBackAction({ ...base, showNoteEditor: true, showSelectionBubble: true, activePanel: "toc", canNavigateHistory: true })).toBe("closeNoteEditor");
    expect(resolveAndroidBackAction({ ...base, showSelectionBubble: true, activePanel: "toc", canNavigateHistory: true })).toBe("closeSelectionBubble");
    expect(resolveAndroidBackAction({ ...base, activePanel: "toc", speedReadMode: true, canNavigateHistory: true })).toBe("closePanel");
    expect(resolveAndroidBackAction({ ...base, speedReadMode: true, canNavigateHistory: true })).toBe("exitSpeedRead");
    expect(resolveAndroidBackAction({ ...base, canNavigateHistory: true })).toBe("navigateHistory");
    expect(resolveAndroidBackAction(base)).toBe("none");
  });
});

// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WindowTitlebar } from "../src/features/reader/components/WindowTitlebar";
import type { ReaderAnnotationTool } from "../src/features/reader/hooks/useReaderAnnotationController";

function titlebarProps(overrides: Partial<React.ComponentProps<typeof WindowTitlebar>> = {}) {
  return {
    metadata: { title: "Test Book", author: "Author" } as never,
    location: null,
    onBack: vi.fn(),
    onToggleToc: vi.fn(),
    onToggleSettings: vi.fn(),
    onToggleBookmarks: vi.fn(),
    onToggleSearch: vi.fn(),
    onToggleInfo: vi.fn(),
    onToggleMenu: vi.fn(),
    activePanel: null,
    activeTool: "none" as ReaderAnnotationTool,
    annotationPanelOpen: false,
    onToggleAnnotationTool: vi.fn(),
    onToggleAnnotationPanel: vi.fn(),
    ...overrides,
  };
}

describe("reader WindowTitlebar split annotation control", () => {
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
    vi.useRealTimers();
  });

  const renderTitlebar = (overrides: Partial<React.ComponentProps<typeof WindowTitlebar>> = {}) => {
    const props = titlebarProps(overrides);
    act(() => {
      root?.render(<WindowTitlebar {...props} />);
    });
    return props;
  };

  const buttonByName = (name: string) =>
    document.body.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

  const pointerEvent = (
    type: string,
    init: MouseEventInit & { pointerType?: string } = {},
  ) => {
    const event = new MouseEvent(type, { bubbles: true, ...init });
    if (init.pointerType) {
      Object.defineProperty(event, "pointerType", { value: init.pointerType });
    }
    return event;
  };

  it("renders distinct Pen tool and Annotation settings controls", () => {
    renderTitlebar();
    expect(buttonByName("Pen tool")).toBeTruthy();
    expect(buttonByName("Annotation settings")).toBeTruthy();
    expect(buttonByName("Pen")).toBeNull();
    expect(buttonByName("Pen tool")?.getAttribute("aria-pressed")).toBe("false");
    expect(buttonByName("Annotation settings")?.getAttribute("aria-expanded")).toBe("false");
    expect(buttonByName("Annotation settings")?.getAttribute("aria-controls")).toBe("reader-annotation-settings");
  });

  it("toggles the tool and settings independently and exposes active tool names", () => {
    const props = renderTitlebar({ activeTool: "highlight", annotationPanelOpen: true });
    expect(buttonByName("Highlight tool")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Annotation settings")?.getAttribute("aria-expanded")).toBe("true");
    expect(buttonByName("Annotation settings")?.className).toContain("bg-[var(--color-surface-muted)]");
    act(() => buttonByName("Highlight tool")?.click());
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationPanel).not.toHaveBeenCalled();
    act(() => buttonByName("Annotation settings")?.click());
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
  });

  it("exposes eraser and text tool labels and active state", () => {
    renderTitlebar({ activeTool: "eraser" });
    expect(buttonByName("Eraser tool")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Eraser tool")?.querySelector("svg")).toBeTruthy();
    expect(buttonByName("Pen tool")).toBeNull();

    renderTitlebar({ activeTool: "text" });
    expect(buttonByName("Text tool")?.getAttribute("aria-pressed")).toBe("true");
    expect(buttonByName("Text tool")?.querySelector("svg")).toBeTruthy();
    expect(buttonByName("Pen tool")).toBeNull();

    const props = renderTitlebar({ activeTool: "pen" });
    act(() => buttonByName("Pen tool")?.click());
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
  });

  it("opens annotation settings from right-click and long-press without a trailing tool toggle", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    const contextEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      primary.dispatchEvent(contextEvent);
    });
    expect(contextEvent.defaultPrevented).toBe(true);
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();

    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(2);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("keeps suppressing the trailing click when contextmenu follows a fired long-press", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    const contextEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(contextEvent);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(contextEvent.defaultPrevented).toBe(true);
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("treats contextmenu during a pending long-press as one settings activation that suppresses the trailing click", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    const contextEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(100);
      primary.dispatchEvent(contextEvent);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      vi.advanceTimersByTime(1000);
    });
    expect(contextEvent.defaultPrevented).toBe(true);
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("treats a fresh right-click after a long-press with no trailing click as a new gesture", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);

    const contextEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      primary.dispatchEvent(pointerEvent("pointerdown", { button: 2, pointerType: "mouse" }));
      primary.dispatchEvent(contextEvent);
    });
    expect(contextEvent.defaultPrevented).toBe(true);
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(2);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("ignores contextmenu arriving after the suppressed click in a long-press gesture", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    const contextEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      primary.dispatchEvent(contextEvent);
    });
    expect(contextEvent.defaultPrevented).toBe(true);
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("does not let stale long-press suppression swallow keyboard activation", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
  });

  it("cancels a long-press when the pointer moves beyond the tolerance", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 100 }),
      );
      primary.dispatchEvent(
        new MouseEvent("pointermove", { bubbles: true, clientX: 115, clientY: 100 }),
      );
      vi.advanceTimersByTime(600);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).not.toHaveBeenCalled();
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
  });

  it("keeps a long-press active when the pointer only jitters within the tolerance", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 100, clientY: 100 }),
      );
      primary.dispatchEvent(
        new MouseEvent("pointermove", { bubbles: true, clientX: 105, clientY: 106 }),
      );
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("clears long-press suppression on the ContextMenu key so the context menu opens settings", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    const contextEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true }));
      primary.dispatchEvent(contextEvent);
    });
    expect(contextEvent.defaultPrevented).toBe(true);
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(2);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("clears stale long-press suppression on any keydown so a later click activates the tool", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
  });

  it("keeps click suppression active for a long hold past the suppression window until release", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(1500);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it("lets a delayed script click activate the tool after the suppression window expires", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      vi.advanceTimersByTime(600);
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
  });

  it("uses the latest onToggleAnnotationPanel callback for a pending long-press", () => {
    vi.useFakeTimers();
    const first = vi.fn();
    renderTitlebar({ onToggleAnnotationPanel: first });
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(300);
    });
    const second = vi.fn();
    renderTitlebar({ onToggleAnnotationPanel: second });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("toggles the tool on long-press and click without suppression when only the tool handler is provided", () => {
    vi.useFakeTimers();
    const props = renderTitlebar({ onToggleAnnotationPanel: undefined });
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      vi.advanceTimersByTime(550);
      primary.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
      primary.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(props.onToggleAnnotationTool).toHaveBeenCalledTimes(1);
  });

  it("does not block native contextmenu or toggle the tool on right-click when only the tool handler is provided", () => {
    const props = renderTitlebar({ onToggleAnnotationPanel: undefined });
    const primary = buttonByName("Pen tool")!;
    const contextEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
      primary.dispatchEvent(pointerEvent("pointerdown", { button: 2, pointerType: "mouse" }));
      primary.dispatchEvent(contextEvent);
    });
    expect(contextEvent.defaultPrevented).toBe(false);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
  });

  it.each([
    ["pointerup", "pointerup"],
    ["pointerleave", "pointerout"],
    ["pointercancel", "pointercancel"],
  ])(
    "cancels a long-press on %s",
    (_cancel, nativeEvent) => {
      vi.useFakeTimers();
      const props = renderTitlebar();
      const primary = buttonByName("Pen tool")!;
      act(() => {
        primary.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
        vi.advanceTimersByTime(300);
        primary.dispatchEvent(
          new MouseEvent(nativeEvent, { bubbles: true, relatedTarget: document.body }),
        );
        vi.advanceTimersByTime(600);
      });
      expect(props.onToggleAnnotationPanel).not.toHaveBeenCalled();
      expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
    },
  );

  it("uses the Annotation settings menu item with an Open annotation settings accessible name", () => {
    const props = renderTitlebar({ activePanel: "menu", activeTool: "pen", annotationPanelOpen: true });
    const item = buttonByName("Open annotation settings");
    expect(item).toBeTruthy();
    expect(item?.textContent).toContain("Annotation settings");
    expect(item?.className).toContain("bg-[var(--color-surface-muted)]");
    act(() => item?.click());
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleAnnotationTool).not.toHaveBeenCalled();
    expect(props.onToggleMenu).toHaveBeenCalledTimes(1);
  });

  it("omits the annotation control when no handlers are provided", () => {
    renderTitlebar({ onToggleAnnotationTool: undefined, onToggleAnnotationPanel: undefined });
    expect(buttonByName("Pen tool")).toBeNull();
    expect(buttonByName("Annotation settings")).toBeNull();
  });

  it("renders only the tool control when only onToggleAnnotationTool is provided", () => {
    renderTitlebar({ onToggleAnnotationPanel: undefined });
    expect(buttonByName("Pen tool")).toBeTruthy();
    expect(buttonByName("Annotation settings")).toBeNull();
  });

  it("renders only the settings control when only onToggleAnnotationPanel is provided", () => {
    renderTitlebar({ onToggleAnnotationTool: undefined });
    expect(buttonByName("Annotation settings")).toBeTruthy();
    expect(buttonByName("Pen tool")).toBeNull();
  });

  it("keeps the annotation controls visible on narrow viewports", () => {
    renderTitlebar();
    for (const name of ["Pen tool", "Annotation settings"]) {
      const button = buttonByName(name);
      expect(button).toBeTruthy();
      expect(button?.className).not.toContain("hidden");
      let ancestor = button?.parentElement ?? null;
      while (ancestor && ancestor !== document.body) {
        expect(ancestor.className).not.toContain("hidden");
        ancestor = ancestor.parentElement;
      }
    }
  });
});

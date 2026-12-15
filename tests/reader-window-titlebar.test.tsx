// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WindowTitlebar } from "../src/features/reader/components/WindowTitlebar";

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
    ...overrides,
  };
}

describe("reader WindowTitlebar Pen button", () => {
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

  const renderTitlebar = (overrides: Partial<React.ComponentProps<typeof WindowTitlebar>> = {}) => {
    const props = titlebarProps(overrides);
    act(() => {
      root?.render(<WindowTitlebar {...props} />);
    });
    return props;
  };

  const penButton = () =>
    document.body.querySelector<HTMLButtonElement>('button[aria-label="Pen"]');

  it("renders an icon-only Pen button with aria-label and title", () => {
    renderTitlebar({ onToggleAnnotationPanel: vi.fn(), annotationPanelOpen: false });
    const button = penButton();
    expect(button).toBeTruthy();
    expect(button?.title).toBe("Pen");
    expect(button?.textContent?.trim()).toBe("");
    expect(button?.querySelector("svg")).toBeTruthy();
    expect(document.body.querySelectorAll('button[aria-label="Pen"]')).toHaveLength(1);
  });

  it("calls onToggleAnnotationPanel without triggering the menu", () => {
    const props = renderTitlebar({ onToggleAnnotationPanel: vi.fn(), annotationPanelOpen: false });
    act(() => penButton()?.click());
    expect(props.onToggleAnnotationPanel).toHaveBeenCalledTimes(1);
    expect(props.onToggleMenu).not.toHaveBeenCalled();
    expect(props.onBack).not.toHaveBeenCalled();
  });

  it("exposes the active state on the Pen button", () => {
    renderTitlebar({ onToggleAnnotationPanel: vi.fn(), annotationPanelOpen: false });
    expect(penButton()?.getAttribute("aria-pressed")).toBe("false");
    expect(penButton()?.className).not.toContain("bg-[var(--color-surface-muted)]");

    renderTitlebar({ onToggleAnnotationPanel: vi.fn(), annotationPanelOpen: true });
    expect(penButton()?.getAttribute("aria-pressed")).toBe("true");
    expect(penButton()?.className).toContain("bg-[var(--color-surface-muted)]");
  });

  it("omits the Pen button when the toggle handler is not provided", () => {
    renderTitlebar();
    expect(penButton()).toBeNull();
  });

  it("keeps the Pen button visible on narrow viewports", () => {
    renderTitlebar({ onToggleAnnotationPanel: vi.fn(), annotationPanelOpen: false });
    const button = penButton();
    expect(button).toBeTruthy();
    expect(button?.className).not.toContain("hidden");
    let ancestor = button?.parentElement ?? null;
    while (ancestor && ancestor !== document.body) {
      expect(ancestor.className).not.toContain("hidden");
      ancestor = ancestor.parentElement;
    }
  });
});

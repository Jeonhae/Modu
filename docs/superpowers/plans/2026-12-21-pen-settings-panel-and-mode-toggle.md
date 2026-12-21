# Pen Settings Panel and Mode Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the reader top-bar annotation control into a persistent tool toggle and an `Annotation settings` disclosure, decouple panel visibility from the active tool, and restyle the unified annotation panel as a non-modal Reading Settings-style floating sheet with ordered groups.

**Architecture:** `useReaderAnnotationController` owns independent `panelOpen` and `activeTool` state; pure helpers in `annotation-panel.ts` own back/dismiss precedence, chrome visibility, and panel transition rules; `ReaderAnnotationPanel` renders a non-modal `FloatingPanel`; `WindowTitlebar` renders a split tool/settings control; `Reader.tsx` wires the layer precedence, More-menu exception, and panel transitions. Ink/highlight schemas, persistence, sync, selection/drawing lifecycle, and PDF tool behavior stay unchanged.

**Tech Stack:** React 19, TypeScript, Vitest + jsdom, Tauri reader components, Tailwind CSS v4, WebDriver E2E helpers.

---

### Task 0: Commit approved planning artifacts

**Files:**
- Add: `openspec/changes/pen-settings-panel-and-mode-toggle/**`
- Add: `GLOSSARY.md`

- [ ] **Step 1: Verify only the intended planning artifacts are staged**

Run:
```bash
git status --short -- GLOSSARY.md openspec/changes/pen-settings-panel-and-mode-toggle
```
Expected: both paths are untracked; no unrelated modified files are included in the upcoming commit.

- [ ] **Step 2: Commit the approved change docs and glossary**

Run:
```bash
git add -- GLOSSARY.md openspec/changes/pen-settings-panel-and-mode-toggle
git commit -s -m "docs(reader): add pen settings panel change spec" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```
Expected: one commit containing only the OpenSpec change directory and `GLOSSARY.md`.

---

### Task 1: Decouple panel visibility and active tool in the annotation controller

**Files:**
- Modify: `src/features/reader/hooks/useReaderAnnotationController.ts:103-115,186-222`
- Modify: `tests/annotation-controller.test.ts:199-227`

- [ ] **Step 1: Replace the controller lifecycle test with independent-state assertions**

Edit `tests/annotation-controller.test.ts`; replace the test at lines 199-227 with:

```ts
  it("keeps panel visibility independent from the selected tool", () => {
    const controller = renderController();
    expect(controller.panelOpen).toBe(false);
    expect(controller.activeTool).toBe("none");
    expect(controller.drawingMode).toBe(false);

    act(() => latest?.openPanel());
    expect(latest?.panelOpen).toBe(true);
    expect(latest?.activeTool).toBe("none");
    expect(latest?.drawingMode).toBe(false);

    act(() => latest?.toggleTool());
    expect(latest?.panelOpen).toBe(true);
    expect(latest?.activeTool).toBe("pen");
    expect(latest?.drawingMode).toBe(true);

    act(() => latest?.selectTool("eraser"));
    expect(latest?.activeTool).toBe("eraser");
    expect(latest?.drawingMode).toBe(true);
    act(() => latest?.toggleTool());
    expect(latest?.activeTool).toBe("none");
    expect(latest?.drawingMode).toBe(false);

    act(() => latest?.selectTool("highlight"));
    expect(latest?.activeTool).toBe("highlight");
    expect(latest?.drawingMode).toBe(false);
    act(() => latest?.selectTool("text"));
    expect(latest?.activeTool).toBe("text");
    expect(latest?.drawingMode).toBe(false);

    act(() => latest?.closePanel());
    expect(latest?.panelOpen).toBe(false);
    expect(latest?.activeTool).toBe("text");

    act(() => latest?.togglePanel());
    expect(latest?.panelOpen).toBe(true);
    expect(latest?.activeTool).toBe("text");

    act(() => latest?.openPanel());
    expect(latest?.panelOpen).toBe(true);
    act(() => latest?.closePanel());
    expect(latest?.panelOpen).toBe(false);
  });
```

- [ ] **Step 2: Run the controller test to verify it fails**

Run:
```bash
pnpm test tests/annotation-controller.test.ts
```
Expected: FAIL because `toggleTool` and `togglePanel` are not returned and `openPanel`/`closePanel` still mutate `activeTool`.

- [ ] **Step 3: Implement independent panel and tool transitions**

Replace `openPanel`, `closePanel`, and add `togglePanel` / `toggleTool` in `src/features/reader/hooks/useReaderAnnotationController.ts`:

```ts
  const openPanel = useCallback(() => {
    setPanelOpen(true);
  }, []);

  const closePanel = useCallback(() => {
    setPanelOpen(false);
  }, []);

  const togglePanel = useCallback(() => {
    setPanelOpen((previous) => !previous);
  }, []);

  const toggleTool = useCallback(() => {
    setActiveTool((current) => current === "none" ? "pen" : "none");
  }, []);

  const selectTool = useCallback((tool: ReaderAnnotationTool) => {
    setActiveTool(tool);
  }, []);
```

Return `togglePanel` and `toggleTool` in the memoized object and include both in its dependency array:

```ts
      openPanel,
      closePanel,
      togglePanel,
      toggleTool,
      selectTool,
```

```ts
    openPanel,
    closePanel,
    togglePanel,
    toggleTool,
    selectTool,
```

- [ ] **Step 4: Run the controller test to verify it passes**

Run:
```bash
pnpm test tests/annotation-controller.test.ts
```
Expected: PASS.

- [ ] **Step 5: Commit Task 1**

Run:
```bash
git add -- src/features/reader/hooks/useReaderAnnotationController.ts tests/annotation-controller.test.ts
git commit -s -m "refactor(reader): decouple annotation panel and active tool" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 2: Add non-modal, id, data-attribute, and mobile-offset support to FloatingPanel

**Files:**
- Modify: `src/ui/Panel.tsx:1-105`
- Modify: `tests/a11y-shell.test.tsx:150-183`

- [ ] **Step 1: Extend the FloatingPanel accessibility test**

Edit `tests/a11y-shell.test.tsx`:

Add `modal={false}` coverage to the existing test after the modal assertion:

```ts
        act(() => root.render(
            <FloatingPanel
                visible
                modal={false}
                id="annotation-settings"
                label="Annotation settings"
                dataReaderAnnotationPanel
                mobileBottomOffset="3.5rem"
            >
                <button>inside</button>
            </FloatingPanel>,
        ));
        expect(panel.hasAttribute("aria-modal")).toBe(false);
        expect(panel.getAttribute("id")).toBe("annotation-settings");
        expect(panel.getAttribute("data-reader-annotation-panel")).toBe("true");
        expect(panel.style.getPropertyValue("--floating-panel-mobile-bottom")).toBe("3.5rem");
```

- [ ] **Step 2: Run the a11y shell test to verify it fails**

Run:
```bash
pnpm test tests/a11y-shell.test.tsx
```
Expected: FAIL because `FloatingPanel` ignores `modal={false}` and has no id/data/mobile-offset props.

- [ ] **Step 3: Implement FloatingPanel props and rendering**

Modify `src/ui/Panel.tsx`:

```tsx
import { ReactNode, type CSSProperties } from 'react';
```

```tsx
interface FloatingPanelProps {
    visible: boolean;
    /** The dialog's accessible name ("Reading settings", "Search in book"...). */
    label: string;
    children: ReactNode;
    className?: string;
    anchor?: 'top-left' | 'top-right' | 'bottom';
    /** Existing reader sheets are modal by default; the annotation panel opts out. */
    modal?: boolean;
    id?: string;
    dataReaderAnnotationPanel?: boolean;
    /** Mobile-only bottom inset used to keep the reflowable ReaderNavbar reachable. */
    mobileBottomOffset?: string;
}

export function FloatingPanel({
    visible,
    label,
    children,
    className,
    anchor = 'top-right',
    modal = true,
    id,
    dataReaderAnnotationPanel,
    mobileBottomOffset,
}: FloatingPanelProps) {
    const isBottom = anchor === 'bottom';
    const mobileStyle = mobileBottomOffset
        ? ({
            '--floating-panel-mobile-bottom': mobileBottomOffset,
            '--floating-panel-mobile-max-height': `calc(var(--layout-floating-panel-max-height) - ${mobileBottomOffset})`,
        } as CSSProperties)
        : undefined;
    return (
        <div
            id={id}
            role="dialog"
            aria-modal={modal && visible ? true : undefined}
            aria-label={label}
            aria-hidden={!visible || undefined}
            inert={!visible}
            data-reader-annotation-panel={dataReaderAnnotationPanel ? "true" : undefined}
            style={mobileStyle}
            className={cn(
                'fixed z-[var(--z-reader-sheet)] flex flex-col reader-sheet border-2',
                'left-0 right-0 bottom-[var(--floating-panel-mobile-bottom,0px)] max-h-[var(--floating-panel-mobile-max-height,var(--layout-floating-panel-max-height))]',
                isBottom
                    ? 'sm:top-auto sm:bottom-5 sm:left-auto sm:right-5 sm:max-h-[var(--layout-floating-panel-max-height-desktop)] sm:w-[var(--layout-floating-panel-width)]'
                    : 'sm:bottom-auto sm:top-[var(--layout-floating-panel-top-offset)] sm:max-h-[var(--layout-floating-panel-max-height-desktop)] sm:w-[var(--layout-floating-panel-width)]',
                !isBottom && anchor === 'top-right' && 'sm:left-auto sm:right-5',
                !isBottom && anchor === 'top-left' && 'sm:left-5 sm:right-auto',
                'transform transition-[transform,opacity] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)]',
                visible
                    ? 'translate-y-0 opacity-100'
                    : isBottom
                        ? 'translate-y-8 opacity-0 pointer-events-none'
                        : 'translate-y-8 opacity-0 pointer-events-none sm:-translate-y-2',
                className
            )}
        >
            {children}
        </div>
    );
}
```

Keep the existing `aria-hidden` / `inert` behavior and default `modal = true` so Reading Settings and all existing FloatingPanels remain modal.

- [ ] **Step 4: Run the a11y shell test to verify it passes**

Run:
```bash
pnpm test tests/a11y-shell.test.tsx
```
Expected: PASS.

- [ ] **Step 5: Commit Task 2**

Run:
```bash
git add -- src/ui/Panel.tsx tests/a11y-shell.test.tsx
git commit -s -m "feat(ui): support non-modal floating panels" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 3: Add pure annotation helpers and update iframe Escape forwarding

**Files:**
- Modify: `src/features/reader/lib/annotation-panel.ts:27-140`
- Modify: `src/features/reader/lib/ink-reader.ts:79-103`
- Modify: `src/features/reader/Reader.tsx` (minimal call-site compatibility)
- Modify: `tests/reader-annotation-panel.test.tsx:347-454`
- Modify: `tests/reader-ink-wiring.test.tsx:201-239`

- [ ] **Step 1: Update helper tests to the new precedence/chrome/iframe contract**

Edit `tests/reader-annotation-panel.test.tsx` imports:

```ts
import {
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
} from "../src/features/reader/lib/annotation-panel";
```

Replace the chrome visibility and Android back helper tests with:

```ts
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
```

Update `tests/reader-ink-wiring.test.tsx` around line 201 test title and lines 234-238:

```ts
    it("runs undo/redo shortcuts only when history is available and closes the panel or tool on Escape", () => {
```

```ts
        const closePanel = vi.fn();
        const exitTool = vi.fn();
        expect(closeReaderInkPanelOnEscape(false, "none", closePanel, exitTool)).toBe(false);
        expect(closePanel).not.toHaveBeenCalled();
        expect(exitTool).not.toHaveBeenCalled();
        expect(closeReaderInkPanelOnEscape(true, "pen", closePanel, exitTool)).toBe(true);
        expect(closePanel).toHaveBeenCalledTimes(1);
        expect(exitTool).not.toHaveBeenCalled();
        closePanel.mockClear();
        expect(closeReaderInkPanelOnEscape(false, "highlight", closePanel, exitTool)).toBe(true);
        expect(exitTool).toHaveBeenCalledTimes(1);
        expect(closePanel).not.toHaveBeenCalled();
```

- [ ] **Step 2: Run the helper tests to verify they fail**

Run:
```bash
pnpm test tests/reader-annotation-panel.test.tsx tests/reader-ink-wiring.test.tsx
```
Expected: FAIL because `resolveAnnotationDismissAction`, `shouldResetAnnotationForReaderPanel`, and the new `closeReaderInkPanelOnEscape` signature do not exist yet.

- [ ] **Step 3: Implement the pure helpers**

Modify `src/features/reader/lib/annotation-panel.ts`:

```ts
export const READER_ANNOTATION_SETTINGS_ID = "reader-annotation-settings";

export type AnnotationDismissAction =
    | "closeAnnotation"
    | "closeColorPicker"
    | "closeNoteEditor"
    | "closeSelectionBubble"
    | "exitAnnotationTool"
    | "none";

export type ReaderBackAction =
    | AnnotationDismissAction
    | "closePanel"
    | "exitSpeedRead"
    | "navigateHistory";

export interface ReaderBackState {
    annotationPanelOpen: boolean;
    showColorPicker: boolean;
    showNoteEditor: boolean;
    showSelectionBubble?: boolean;
    activeTool: ReaderAnnotationTool;
    activePanel: string | null;
    speedReadMode: boolean;
    canNavigateHistory: boolean;
}
```

Replace `isReaderChromeVisible`, add `resolveAnnotationDismissAction` / `shouldResetAnnotationForReaderPanel`, and update `resolveAndroidBackAction`:

```ts
export function isReaderChromeVisible(
    showToolbar: boolean,
    activePanel: string | null,
    annotationPanelOpen: boolean,
    activeTool: ReaderAnnotationTool = "none",
): boolean {
    return showToolbar || activePanel !== null || annotationPanelOpen || activeTool !== "none";
}

export function shouldResetAnnotationForReaderPanel(panel: string | null): boolean {
    return panel !== "menu";
}

export function resolveAnnotationDismissAction(
    state: Pick<ReaderBackState, "annotationPanelOpen" | "showColorPicker" | "showNoteEditor" | "showSelectionBubble" | "activeTool">,
): AnnotationDismissAction {
    if (state.annotationPanelOpen) return "closeAnnotation";
    if (state.showColorPicker) return "closeColorPicker";
    if (state.showNoteEditor) return "closeNoteEditor";
    if (state.showSelectionBubble) return "closeSelectionBubble";
    if (state.activeTool !== "none") return "exitAnnotationTool";
    return "none";
}

export function resolveAndroidBackAction(state: ReaderBackState): ReaderBackAction {
    const annotationAction = resolveAnnotationDismissAction(state);
    if (annotationAction !== "none") return annotationAction;
    if (state.activePanel) return "closePanel";
    if (state.speedReadMode) return "exitSpeedRead";
    if (state.canNavigateHistory) return "navigateHistory";
    return "none";
}
```

Update `src/features/reader/lib/ink-reader.ts` imports and helper:

```ts
import type { InkHistoryOperation, ReaderAnnotationTool } from "../hooks/useReaderAnnotationController";
```

```ts
/** Close the annotation panel, or exit the active annotation tool, on forwarded Escape. */
export function closeReaderInkPanelOnEscape(
    panelOpen: boolean,
    activeTool: ReaderAnnotationTool,
    closePanel: () => void,
    exitTool: () => void,
): boolean {
    if (panelOpen) {
        closePanel();
        return true;
    }
    if (activeTool !== "none") {
        exitTool();
        return true;
    }
    return false;
}
```

- [ ] **Step 4: Apply minimal Reader call-site compatibility**

In `src/features/reader/Reader.tsx` update `handleReaderInkEscape`, `handleNavBack`, `shouldShowReaderChrome`, and pass `activeTool`/`exitTool`:

```ts
    const handleReaderInkEscape = useCallback(() => {
        return closeReaderInkPanelOnEscape(
            annotationController.panelOpen,
            annotationController.activeTool,
            annotationController.closePanel,
            () => annotationController.selectTool("none"),
        );
    }, [
        annotationController.activeTool,
        annotationController.closePanel,
        annotationController.panelOpen,
        annotationController.selectTool,
    ]);
```

In `handleNavBack`, add `activeTool: annotationController.activeTool` to `resolveAndroidBackAction` and add the switch case:

```ts
            case "exitAnnotationTool":
                annotationController.selectTool("none");
                return true;
```

Update the chrome call:

```ts
    const shouldShowReaderChrome = isReaderChromeVisible(
        showToolbar,
        activePanel,
        annotationController.panelOpen,
        annotationController.activeTool,
    );
```

Keep other `Reader.tsx` behavior for Task 6; these call-site updates are only enough to compile and keep helper tests green.

- [ ] **Step 5: Run the helper tests to verify they pass**

Run:
```bash
pnpm test tests/reader-annotation-panel.test.tsx tests/reader-ink-wiring.test.tsx
```
Expected: PASS.

- [ ] **Step 6: Commit Task 3**

Run:
```bash
git add -- src/features/reader/lib/annotation-panel.ts src/features/reader/lib/ink-reader.ts src/features/reader/Reader.tsx tests/reader-annotation-panel.test.tsx tests/reader-ink-wiring.test.tsx
git commit -s -m "refactor(reader): add annotation dismissal and chrome helpers" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 4: Build the top-bar split annotation control

**Files:**
- Modify: `src/features/reader/components/WindowTitlebar.tsx:1-430`
- Modify: `tests/reader-window-titlebar.test.tsx` (rewrite the Pen button tests)

- [ ] **Step 1: Write the failing WindowTitlebar tests**

Replace `tests/reader-window-titlebar.test.tsx` with coverage for:

```ts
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
  });

  it("opens annotation settings from right-click and long-press without a trailing tool toggle", () => {
    vi.useFakeTimers();
    const props = renderTitlebar();
    const primary = buttonByName("Pen tool")!;
    act(() => {
      primary.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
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
    vi.useRealTimers();
  });

  it("uses the Annotation settings menu item with an Open annotation settings accessible name", () => {
    renderTitlebar({ activePanel: "menu", activeTool: "pen", annotationPanelOpen: false });
    const item = buttonByName("Open annotation settings");
    expect(item).toBeTruthy();
    expect(item?.textContent).toContain("Annotation settings");
  });

  it("omits the annotation control when no handlers are provided", () => {
    renderTitlebar({ onToggleAnnotationTool: undefined, onToggleAnnotationPanel: undefined });
    expect(buttonByName("Pen tool")).toBeNull();
    expect(buttonByName("Annotation settings")).toBeNull();
  });
});
```

- [ ] **Step 2: Run the titlebar test to verify it fails**

Run:
```bash
pnpm test tests/reader-window-titlebar.test.tsx
```
Expected: FAIL because the old component has only one `Pen` button and no split/actions.

- [ ] **Step 3: Implement the split annotation control**

Modify `src/features/reader/components/WindowTitlebar.tsx`:

Add imports:

```tsx
import { Eraser, Highlighter, ChevronDown } from "lucide-react";
import { READER_ANNOTATION_SETTINGS_ID } from "../lib/annotation-panel";
import type { ReaderAnnotationTool } from "../hooks/useReaderAnnotationController";
```

Extend props:

```tsx
    /** Split top-bar annotation controls. */
    annotationPanelOpen?: boolean;
    onToggleAnnotationPanel?: () => void;
    activeTool?: ReaderAnnotationTool;
    onToggleAnnotationTool?: () => void;
```

Add a menu item `ariaLabel` field and use it on the menu button:

```tsx
    items: Array<{
        label: string;
        icon: React.ReactNode;
        onClick: () => void;
        active?: boolean;
        disabled?: boolean;
        mobileOnly?: boolean;
        ariaLabel?: string;
    }>;
```

```tsx
                    <button
                        key={index}
                        aria-label={item.ariaLabel}
                        onClick={(e) => { ... }}
```

Add the menu entry after Reading Settings in the initial `menuItems` array:

```tsx
            ...(onToggleAnnotationPanel ? [{
                label: "Annotation settings",
                ariaLabel: "Open annotation settings",
                icon: <Pencil className="w-5 h-5" />,
                onClick: onToggleAnnotationPanel,
                active: Boolean(annotationPanelOpen),
                mobileOnly: true,
            }] : []),
```

Add tool metadata near the component constants:

```tsx
const ANNOTATION_TOOL_META: Record<ReaderAnnotationTool, { label: string; Icon: typeof Pencil }> = {
    none: { label: "Pen", Icon: Pencil },
    pen: { label: "Pen", Icon: Pencil },
    eraser: { label: "Eraser", Icon: Eraser },
    highlight: { label: "Highlight", Icon: Highlighter },
    text: { label: "Text", Icon: Type },
};
```

Add long-press state inside `WindowTitlebar`:

```tsx
    const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressHandledRef = useRef(false);
    const suppressToolClickRef = useRef(false);

    const clearLongPress = () => {
        if (longPressTimerRef.current !== null) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
    };

    useEffect(() => () => {
        if (longPressTimerRef.current !== null) clearTimeout(longPressTimerRef.current);
    }, []);
```

Add handlers before `return`:

```tsx
    const activeAnnotationTool = activeTool ?? "none";
    const annotationToolMeta = ANNOTATION_TOOL_META[activeAnnotationTool];
    const ActiveAnnotationIcon = annotationToolMeta.Icon;
    const annotationToolActive = activeAnnotationTool !== "none";

    const handleAnnotationToolClick = () => {
        if (suppressToolClickRef.current) {
            suppressToolClickRef.current = false;
            longPressHandledRef.current = false;
            return;
        }
        onToggleAnnotationTool?.();
    };

    const handleAnnotationToolPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        longPressHandledRef.current = false;
        suppressToolClickRef.current = false;
        clearLongPress();
        longPressTimerRef.current = setTimeout(() => {
            longPressTimerRef.current = null;
            longPressHandledRef.current = true;
            suppressToolClickRef.current = true;
            onToggleAnnotationPanel?.();
        }, 550);
    };

    const handleAnnotationToolContextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        clearLongPress();
        if (longPressHandledRef.current) {
            longPressHandledRef.current = false;
            suppressToolClickRef.current = false;
            return;
        }
        onToggleAnnotationPanel?.();
    };
```

Replace the old single `onToggleAnnotationPanel` toolbar block with:

```tsx
                {(onToggleAnnotationTool || onToggleAnnotationPanel) && (
                    <div className="flex items-center">
                        {onToggleAnnotationTool && (
                            <ToolbarButton
                                onClick={handleAnnotationToolClick}
                                onPointerDown={handleAnnotationToolPointerDown}
                                onPointerUp={clearLongPress}
                                onPointerCancel={clearLongPress}
                                onPointerLeave={clearLongPress}
                                onPointerMove={clearLongPress}
                                onContextMenu={handleAnnotationToolContextMenu}
                                active={annotationToolActive}
                                title={`${annotationToolMeta.label} tool`}
                                aria-label={`${annotationToolMeta.label} tool`}
                            >
                                <ActiveAnnotationIcon className="w-5 h-5" />
                            </ToolbarButton>
                        )}
                        {onToggleAnnotationPanel && (
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onToggleAnnotationPanel();
                                }}
                                className={cn(
                                    ICON_BUTTON_CLASS,
                                    annotationPanelOpen ? ICON_BUTTON_ACTIVE_CLASS : ICON_BUTTON_INACTIVE_CLASS,
                                )}
                                title="Annotation settings"
                                aria-label="Annotation settings"
                                aria-expanded={Boolean(annotationPanelOpen)}
                                aria-controls={READER_ANNOTATION_SETTINGS_ID}
                            >
                                <ChevronDown className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                )}
```

Update `ToolbarButton` to accept the pointer/context handlers while preserving its `stopPropagation` click wrapper:

```tsx
function ToolbarButton({
    onClick,
    active,
    title,
    className,
    children,
    ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "title" | "children"> & {
    onClick?: () => void;
    active?: boolean;
    title: string;
    children: React.ReactNode;
    'aria-label'?: string;
}) {
    return (
        <button
            {...rest}
            onClick={(e) => { e.stopPropagation(); onClick?.(); }}
            className={cn(
                ICON_BUTTON_CLASS,
                active ? ICON_BUTTON_ACTIVE_CLASS : ICON_BUTTON_INACTIVE_CLASS,
                className,
            )}
            title={title}
            aria-pressed={active}
        >
            {children}
        </button>
    );
}
```

- [ ] **Step 4: Run the titlebar tests to verify they pass**

Run:
```bash
pnpm test tests/reader-window-titlebar.test.tsx
```
Expected: PASS.

- [ ] **Step 5: Commit Task 4**

Run:
```bash
git add -- src/features/reader/components/WindowTitlebar.tsx tests/reader-window-titlebar.test.tsx
git commit -s -m "feat(reader): split annotation tool and settings controls" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 5: Refactor ReaderAnnotationPanel into a non-modal grouped FloatingPanel

**Files:**
- Modify: `src/features/reader/components/ReaderAnnotationPanel.tsx` (replace centered container with FloatingPanel and grouped controls)
- Modify: `src/features/reader/Reader.tsx` (remove `topOffset` prop)
- Modify: `tests/reader-annotation-panel.test.tsx` (update skipped/unmounted, role/dialog, groups, no-tool state, close control, mobile clearance)
- Modify: `tests/pdf-pen-color.test.tsx` (add no-tool disabled swatches assertion if not already covered)
- Modify: `tests/a11y-shell.test.tsx` (add `ReaderAnnotationPanel.tsx` to the FloatingPanel label source checklist now that it uses FloatingPanel)

- [ ] **Step 1: Write the failing panel tests**

Add `src/features/reader/components/ReaderAnnotationPanel.tsx` to the `files` array in `every FloatingPanel in the app passes a label` in `tests/a11y-shell.test.tsx`; this becomes valid now that Task 5 makes the panel use `FloatingPanel`.

Update `tests/reader-annotation-panel.test.tsx`:

Replace the `"renders nothing while closed"` test with:

```ts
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
```

Update `buttonByName` to match `aria-label` (Mode buttons now include `aria-label` matching their label):

```ts
  const buttonByName = (name: string) =>
    Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.getAttribute("aria-label") === name,
    );
```

Replace the old `"invokes width, history, close, and page navigation callbacks"` assertion that clicks `Done` with:

```ts
    act(() => buttonByName("Close annotation settings")?.click());
    expect(props.onClose).toHaveBeenCalledTimes(1);
```

Replace the old `"exposes accessible labels and pressed states on every icon control"` test with:

```ts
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
```

Replace the old `"uses a wrapping, scrollable narrow-viewport layout that keeps Done in the fixed header"` test with:

```ts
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
```

Replace the old `"positions under the top bar using the supplied offset or safe area"` test with:

```ts
  it("uses the shared desktop floating-panel position and width tokens", () => {
    renderPanel();
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"][aria-label="Annotation settings"]')!;
    expect(dialog.className).toContain("sm:top-[var(--layout-floating-panel-top-offset)]");
    expect(dialog.className).toContain("sm:right-5");
    expect(dialog.className).toContain("sm:w-[var(--layout-floating-panel-width)]");
    expect(dialog.className).not.toContain("left-1/2");
    expect(dialog.style.top).toBe("");
  });
```

Add to `tests/pdf-pen-color.test.tsx` in the colour swatches suite:

```ts
    it("disables colour choices when no tool is active", () => {
        const container = render(
            <ReaderAnnotationPanel
                open
                format="epub"
                activeTool="none"
                inkColor="blue"
                inkWidth={2}
                highlightColor="yellow"
                annotationMode="none"
                pageNumber={1}
                totalPages={10}
                onToolChange={() => { }}
                onColorChange={() => { }}
                onWidthChange={() => { }}
                onUndo={() => { }}
                onRedo={() => { }}
                onClose={() => { }}
                onPrevPage={() => { }}
                onNextPage={() => { }}
            />,
        );
        const buttons = swatches(container);
        expect(buttons).toHaveLength(6);
        for (const button of buttons) {
            expect(button.disabled).toBe(true);
            expect(button.getAttribute("aria-pressed")).toBe("false");
        }
    });
```

- [ ] **Step 2: Run panel tests to verify they fail**

Run:
```bash
pnpm test tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx
```
Expected: FAIL because the old component uses `role="region"`, renders null when closed, uses a Done button, and has no grouped sections/non-modal FloatingPanel.

- [ ] **Step 3: Replace ReaderAnnotationPanel implementation**

Set `ReaderAnnotationPanel.tsx` to the following implementation (preserve existing prop names except remove `topOffset`; keep `annotationMode` in the interface for caller compatibility but use `activeTool` as the authoritative state):

```tsx
import {
    ChevronLeft,
    ChevronRight,
    Eraser,
    Highlighter,
    Pencil,
    Redo2,
    Type,
    Undo2,
    X,
} from "lucide-react";
import { HIGHLIGHT_SOLID_COLORS } from "../../../core/lib/design-tokens";
import { INK_WIDTH_VALUES } from "../../../core/lib/ink-annotation";
import { cn } from "../../../core/lib/utils";
import type { BookFormat, HighlightColor, InkWidthLevel } from "../../../core/types";
import type { ReaderAnnotationTool } from "../hooks/useReaderAnnotationController";
import {
    READER_ANNOTATION_SETTINGS_ID,
    isAnnotationPanelPageNavigationEnabled,
    isHighlightToolAvailable,
    isReflowableTextFormat,
    type PdfAnnotationMode,
} from "../lib/annotation-panel";
import { FloatingPanel } from "../../../ui/Panel";

export interface ReaderAnnotationPanelProps {
    open: boolean;
    format: BookFormat | string;
    activeTool: ReaderAnnotationTool;
    inkColor: HighlightColor;
    inkWidth: InkWidthLevel;
    highlightColor: HighlightColor;
    annotationMode: PdfAnnotationMode;
    pageNumber: number;
    totalPages: number;
    onToolChange: (tool: ReaderAnnotationTool) => void;
    onColorChange: (color: HighlightColor) => void;
    onWidthChange: (width: InkWidthLevel) => void;
    onUndo: () => void;
    onRedo: () => void;
    onClose: () => void;
    onPrevPage: () => void;
    onNextPage: () => void;
    canUndo?: boolean;
    canRedo?: boolean;
    className?: string;
}

const COLOR_SWATCHES: Array<{ color: HighlightColor; label: string; fill: string }> = [
    { color: "yellow", label: "Yellow", fill: HIGHLIGHT_SOLID_COLORS.yellow },
    { color: "green", label: "Green", fill: HIGHLIGHT_SOLID_COLORS.green },
    { color: "blue", label: "Blue", fill: HIGHLIGHT_SOLID_COLORS.blue },
    { color: "red", label: "Red", fill: HIGHLIGHT_SOLID_COLORS.red },
    { color: "orange", label: "Orange", fill: HIGHLIGHT_SOLID_COLORS.orange },
    { color: "purple", label: "Purple", fill: HIGHLIGHT_SOLID_COLORS.purple },
];

const WIDTHS: Array<{ level: InkWidthLevel; label: string }> = [
    { level: 1, label: "Thin" },
    { level: 2, label: "Medium" },
    { level: 3, label: "Thick" },
];

const GROUP_LABEL_CLASS = "mb-2 block text-[10px] text-[color:var(--color-text-muted)]";
const CHOICE_CLASS = "relative border transition-colors disabled:cursor-not-allowed disabled:opacity-40";
const CHOICE_ACTIVE_CLASS = "border-[var(--color-text-primary)] text-[color:var(--color-text-primary)]";
const CHOICE_INACTIVE_CLASS = "border-[var(--color-border)] text-[color:var(--color-text-secondary)] hover:border-[var(--color-text-muted)] hover:text-[color:var(--color-text-primary)]";

export function ReaderAnnotationPanel({
    open,
    format,
    activeTool,
    inkColor,
    inkWidth,
    highlightColor,
    pageNumber,
    totalPages,
    onToolChange,
    onColorChange,
    onWidthChange,
    onUndo,
    onRedo,
    onClose,
    onPrevPage,
    onNextPage,
    canUndo,
    canRedo,
    className,
}: ReaderAnnotationPanelProps) {
    const isPdf = format === "pdf";
    const showsHighlight = isHighlightToolAvailable(format);
    const showsPageNavigation = isAnnotationPanelPageNavigationEnabled(format);
    const hasActiveTool = activeTool !== "none";
    const isEraser = activeTool === "eraser";
    const isInkTool = activeTool === "pen" || activeTool === "eraser";
    const usesHighlightColor = activeTool === "highlight";
    const activeColor = !hasActiveTool || isEraser ? null : usesHighlightColor ? highlightColor : inkColor;
    const needsNavClearance = isReflowableTextFormat(format) && isInkTool;
    const mobileBottomOffset = needsNavClearance
        ? "calc(var(--safe-area-bottom) + var(--reader-navbar-height, 3.5rem))"
        : undefined;

    const tools: Array<{
        tool: ReaderAnnotationTool;
        label: string;
        title: string;
        icon: React.ReactNode;
    }> = [
        { tool: "pen", label: "Pen", title: "Freehand pen", icon: <Pencil className="h-4 w-4" /> },
        { tool: "eraser", label: "Eraser", title: "Eraser", icon: <Eraser className="h-4 w-4" /> },
        ...(showsHighlight ? [
            { tool: "highlight" as const, label: "Highlight", title: "Highlight text", icon: <Highlighter className="h-4 w-4" /> },
        ] : []),
        ...(isPdf ? [
            { tool: "text" as const, label: "Text", title: "Add note", icon: <Type className="h-4 w-4" /> },
        ] : []),
    ];

    return (
        <FloatingPanel
            visible={open}
            label="Annotation settings"
            modal={false}
            id={READER_ANNOTATION_SETTINGS_ID}
            dataReaderAnnotationPanel
            mobileBottomOffset={mobileBottomOffset}
            className={cn("overflow-hidden bg-[var(--color-surface)] text-[color:var(--color-text-primary)]", className)}
        >
            <div className="reader-panel-header flex shrink-0 items-center justify-between border-b border-[var(--color-border)] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-10 w-10 items-center justify-center bg-[var(--color-surface-muted)]">
                        <Pencil className="h-4 w-4 text-[color:var(--color-text-secondary)]" />
                    </span>
                    <span className="text-[11px] text-[color:var(--color-text-primary)]">Pen</span>
                </div>
                <button
                    type="button"
                    onClick={() => onClose()}
                    className="inline-flex h-10 w-10 items-center justify-center text-[color:var(--color-text-muted)] transition-colors hover:text-[color:var(--color-accent)]"
                    aria-label="Close annotation settings"
                    title="Close annotation settings"
                >
                    <X className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-5 pb-5 pt-4 [content-visibility:auto]">
                <section>
                    <h2 className={GROUP_LABEL_CLASS}>Mode</h2>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Mode">
                        {tools.map(({ tool, label, title, icon }) => {
                            const active = activeTool === tool;
                            return (
                                <button
                                    key={tool}
                                    type="button"
                                    aria-label={label}
                                    title={title}
                                    aria-pressed={active}
                                    onClick={() => onToolChange(tool)}
                                    className={cn("flex min-h-[52px] items-center justify-center gap-1.5 border px-2 py-2 text-[11px] transition-colors select-none", active ? CHOICE_ACTIVE_CLASS : CHOICE_INACTIVE_CLASS)}
                                >
                                    {icon}
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section>
                    <h2 className={GROUP_LABEL_CLASS}>Color</h2>
                    <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="Color">
                        {COLOR_SWATCHES.map((swatch) => {
                            const active = activeColor === swatch.color;
                            const disabled = isEraser || !hasActiveTool;
                            return (
                                <button
                                    key={swatch.color}
                                    type="button"
                                    aria-label={`${swatch.label} colour`}
                                    title={swatch.label}
                                    aria-pressed={active}
                                    disabled={disabled}
                                    onClick={() => {
                                        if (!disabled) onColorChange(swatch.color);
                                    }}
                                    className={cn("relative flex h-10 items-center justify-center border transition-colors disabled:cursor-not-allowed disabled:opacity-40", active ? "border-[var(--color-text-primary)]" : "border-[var(--color-border)] hover:border-[var(--color-text-muted)]")}
                                >
                                    <span
                                        aria-hidden="true"
                                        className={cn("block h-5 w-5 border", active ? "border-[var(--color-text-primary)]" : "border-[var(--color-overlay-subtle)]")}
                                        style={{ backgroundColor: swatch.fill }}
                                    />
                                    {active && (
                                        <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center bg-[var(--color-text-primary)] text-[8px] leading-none text-[color:var(--color-surface)]">
                                            ✓
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section>
                    <h2 className={GROUP_LABEL_CLASS}>Thickness</h2>
                    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Thickness">
                        {WIDTHS.map(({ level, label }) => {
                            const active = isInkTool && inkWidth === level;
                            return (
                                <button
                                    key={level}
                                    type="button"
                                    aria-label={label}
                                    title={`${label} stroke`}
                                    aria-pressed={active}
                                    disabled={!isInkTool}
                                    onClick={() => onWidthChange(level)}
                                    className={cn("flex min-h-[46px] flex-col items-center justify-center gap-1.5 border px-2 py-1.5 text-[10px] transition-colors disabled:cursor-not-allowed disabled:opacity-40", active ? CHOICE_ACTIVE_CLASS : CHOICE_INACTIVE_CLASS)}
                                >
                                    <span aria-hidden="true" className="block w-5 bg-current" style={{ height: `${INK_WIDTH_VALUES[level]}px` }} />
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section>
                    <h2 className={GROUP_LABEL_CLASS}>History</h2>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="History">
                        <button
                            type="button"
                            aria-label="Undo"
                            title="Undo"
                            disabled={canUndo === false}
                            onClick={() => onUndo()}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 border border-[var(--color-border)] px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:border-[var(--color-text-muted)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <Undo2 className="h-4 w-4" aria-hidden="true" />
                            Undo
                        </button>
                        <button
                            type="button"
                            aria-label="Redo"
                            title="Redo"
                            disabled={canRedo === false}
                            onClick={() => onRedo()}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 border border-[var(--color-border)] px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:border-[var(--color-text-muted)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <Redo2 className="h-4 w-4" aria-hidden="true" />
                            Redo
                        </button>
                    </div>
                </section>

                {showsPageNavigation && (
                    <section>
                        <h2 className={GROUP_LABEL_CLASS}>Page</h2>
                        <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2" role="group" aria-label="Page">
                            <button
                                type="button"
                                aria-label="Previous page"
                                title="Previous page"
                                onClick={() => onPrevPage()}
                                className="inline-flex h-9 items-center gap-1 px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:text-[color:var(--color-accent)]"
                            >
                                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                                Prev
                            </button>
                            <span role="status" aria-live="polite" className="font-mono text-xs text-[color:var(--color-text-secondary)]">
                                {totalPages > 0 ? `${pageNumber} / ${totalPages}` : `${pageNumber}`}
                            </span>
                            <button
                                type="button"
                                aria-label="Next page"
                                title="Next page"
                                onClick={() => onNextPage()}
                                className="inline-flex h-9 items-center gap-1 px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:text-[color:var(--color-accent)]"
                            >
                                Next
                                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>
                    </section>
                )}
            </div>
        </FloatingPanel>
    );
}
```

In `Reader.tsx`, remove `topOffset={toolbarHeight}` from `<ReaderAnnotationPanel ... />` so it matches the new prop interface.

- [ ] **Step 4: Run the panel tests to verify they pass**

Run:
```bash
pnpm test tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx tests/a11y-shell.test.tsx
```
Expected: PASS.

- [ ] **Step 5: Commit Task 5**

Run:
```bash
git add -- src/features/reader/components/ReaderAnnotationPanel.tsx src/features/reader/Reader.tsx tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx tests/a11y-shell.test.tsx
git commit -s -m "feat(reader): restyle annotation panel as grouped non-modal sheet" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 6: Wire Reader handlers, overlay transitions, and unified back/Escape precedence

**Files:**
- Modify: `src/features/reader/Reader.tsx` (handlers, effects, Back, viewport tap, startPresentation, immersion/speed-read, WindowTitlebar/ReaderAnnotationPanel props)
- Modify: `src/features/reader/components/WindowTitlebar.tsx` only if prop wiring reveals missing handler types

- [ ] **Step 1: Run the baseline controller/helper/titlebar/panel tests before wiring Reader**

The pure transition rules are already covered in Task 3 (`shouldResetAnnotationForReaderPanel`, `resolveAnnotationDismissAction`). Run the existing tests as the baseline before editing `Reader.tsx`:

```bash
pnpm test tests/annotation-controller.test.ts tests/reader-annotation-panel.test.tsx tests/reader-window-titlebar.test.tsx tests/reader-ink-wiring.test.tsx
```
Expected: PASS before Reader wiring; this baseline catches regressions during the wiring edit.

- [ ] **Step 2: Implement Reader state/handler wiring**

In `src/features/reader/Reader.tsx`, import `shouldResetAnnotationForReaderPanel` and `resolveAnnotationDismissAction` from `./lib/annotation-panel`:

```ts
import {
    applyAnnotationColorChange,
    isAnnotationToolAvailable,
    isReaderChromeVisible,
    mapAnnotationToolToPdfMode,
    resolveAndroidBackAction,
    resolveAnnotationDismissAction,
    shouldResetAnnotationForReaderPanel,
} from "./lib/annotation-panel";
```

After `handleReaderInkEscape` define the shared exit helper:

```ts
    const exitAnnotationMode = useCallback(() => {
        annotationController.closePanel();
        annotationController.selectTool("none");
    }, [annotationController.closePanel, annotationController.selectTool]);
```

Update the active-document effect:

```ts
    useEffect(() => {
        annotationController.clearHistory();
        annotationController.closePanel();
        annotationController.selectTool("none");
    }, [activeDocId, annotationController.clearHistory, annotationController.closePanel, annotationController.selectTool]);
```

Update `togglePanel`:

```ts
    const togglePanel = useCallback((panel: ReaderPanel) => {
        if (shouldResetAnnotationForReaderPanel(panel)) {
            exitAnnotationMode();
        }
        setActivePanel(current => current === panel ? null : panel);
    }, [exitAnnotationMode]);
```

Update `startPresentation` to use `exitAnnotationMode`:

```ts
        exitAnnotationMode();
        setActivePanel(null);
        setShowToolbar(false);
```

Update its dependency array from `annotationController.closePanel` to `exitAnnotationMode`.

Replace `handleToggleAnnotationPanel` and add `handleToggleAnnotationTool`:

```ts
    const handleToggleAnnotationTool = useCallback(() => {
        if (annotationController.activeTool === "none") {
            setActivePanel(null);
        }
        annotationController.toggleTool();
    }, [annotationController.activeTool, annotationController.toggleTool]);

    const handleToggleAnnotationPanel = useCallback(() => {
        if (!annotationController.panelOpen) {
            setActivePanel(null);
        }
        annotationController.togglePanel();
    }, [annotationController.panelOpen, annotationController.togglePanel]);
```

Update `shouldShowReaderChrome` to pass `annotationController.activeTool` (already changed in Task 3, keep it).

Replace `handleBack` with the shared annotation-layer dismissal order, then existing panel/article/route behavior:

```ts
    const handleBack = useCallback(() => {
        const action = resolveAnnotationDismissAction({
            annotationPanelOpen: annotationController.panelOpen,
            showColorPicker,
            showNoteEditor,
            showSelectionBubble: Boolean(reflowSelection),
            activeTool: annotationController.activeTool,
        });
        switch (action) {
            case "closeAnnotation":
                annotationController.closePanel();
                return;
            case "closeColorPicker":
                closeHighlightPopover();
                return;
            case "closeNoteEditor":
                setShowNoteEditor(false);
                return;
            case "closeSelectionBubble":
                clearReflowSelection();
                readerRef.current?.clearSelection?.();
                return;
            case "exitAnnotationTool":
                annotationController.selectTool("none");
                return;
            default:
                break;
        }

        if (activePanel) {
            setActivePanel(null);
            return;
        }
        if (currentArticle && !currentBookId) {
            closeArticleViewer();
            return;
        }

        flushPendingProgressUpdate();
        setRoute("library");
    }, [
        annotationController.activeTool,
        annotationController.closePanel,
        annotationController.panelOpen,
        annotationController.selectTool,
        activePanel,
        showColorPicker,
        showNoteEditor,
        reflowSelection,
        clearReflowSelection,
        currentArticle,
        currentBookId,
        closeArticleViewer,
        setRoute,
        flushPendingProgressUpdate,
        closeHighlightPopover,
        setShowNoteEditor,
    ]);
```

Update `handleNavBack` to pass `activeTool` and handle `exitAnnotationTool` (Task 3 already added the case/field; keep it in final code):

```ts
            annotationPanelOpen: annotationController.panelOpen,
            activeTool: annotationController.activeTool,
```

Replace the two separate Escape effects with one effect that handles annotation layers whenever any layer exists:

```ts
    useEffect(() => {
        const hasAnnotationLayer =
            annotationController.panelOpen
            || annotationController.activeTool !== "none"
            || showColorPicker
            || showNoteEditor
            || Boolean(reflowSelection);
        if (!hasAnnotationLayer || typeof window === "undefined") {
            return;
        }
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (isInkShortcutEditableTarget(event.target)) return;
            const action = resolveAnnotationDismissAction({
                annotationPanelOpen: annotationController.panelOpen,
                showColorPicker,
                showNoteEditor,
                showSelectionBubble: Boolean(reflowSelection),
                activeTool: annotationController.activeTool,
            });
            if (action === "none") return;
            event.preventDefault();
            switch (action) {
                case "closeAnnotation":
                    annotationController.closePanel();
                    break;
                case "closeColorPicker":
                    closeHighlightPopover();
                    break;
                case "closeNoteEditor":
                    setShowNoteEditor(false);
                    break;
                case "closeSelectionBubble":
                    clearReflowSelection();
                    readerRef.current?.clearSelection?.();
                    break;
                case "exitAnnotationTool":
                    annotationController.selectTool("none");
                    break;
            }
        };
        window.addEventListener("keydown", handleEscape);
        return () => window.removeEventListener("keydown", handleEscape);
    }, [
        annotationController.activeTool,
        annotationController.closePanel,
        annotationController.panelOpen,
        annotationController.selectTool,
        clearReflowSelection,
        closeHighlightPopover,
        reflowSelection,
        setShowNoteEditor,
        showColorPicker,
        showNoteEditor,
    ]);
```

Remove the old panel-only Escape effect and the old reflow-selection Escape effect.

Update `handleViewportTap`:

```ts
        // Keep the annotation panel and any active annotation tool pinned;
        // explicit tool/settings/close/Escape/Android-back exits remain available.
        if (annotationController.panelOpen || annotationController.activeTool !== "none") {
            return;
        }
```

Update its dependency array to include `annotationController.activeTool`.

- [ ] **Step 3: Wire WindowTitlebar and ReaderAnnotationPanel props**

In `Reader.tsx` titlebar:

```tsx
                    activePanel={activePanel}
                    annotationPanelOpen={annotationController.panelOpen}
                    activeTool={annotationController.activeTool}
                    onToggleAnnotationTool={handleToggleAnnotationTool}
                    onToggleAnnotationPanel={handleToggleAnnotationPanel}
```

Update immersion and speed-read handlers to use `exitAnnotationMode()` instead of `annotationController.closePanel()`. Update both dependency arrays? They are inline callbacks; no dep arrays. Replace:

```ts
                        annotationController.closePanel();
```

with:

```ts
                        exitAnnotationMode();
```

in `onToggleImmersion` and `onToggleSpeedRead`.

Ensure `ReaderAnnotationPanel` receives `open`, `format`, `activeTool`, colors, page data, handlers, callbacks; remove only `topOffset`:

```tsx
            <ReaderAnnotationPanel
                open={annotationController.panelOpen}
                format={currentBook?.format ?? "epub"}
                activeTool={annotationController.activeTool}
                inkColor={annotationController.inkColor}
                inkWidth={annotationController.inkWidth}
                highlightColor={highlightColor}
                annotationMode={pdfAnnotationMode}
                pageNumber={isPdfFormat ? pdfCurrentPage : (location?.pageInfo?.currentPage ?? 1)}
                totalPages={isPdfFormat ? pdfTotalPages : (location?.pageInfo?.totalPages ?? 0)}
                onToolChange={handleAnnotationToolChange}
                onColorChange={handleAnnotationColorChange}
                onWidthChange={handleAnnotationWidthChange}
                onUndo={annotationController.undo}
                onRedo={annotationController.redo}
                onClose={annotationController.closePanel}
                onPrevPage={handlePrevPage}
                onNextPage={handleNextPage}
                canUndo={annotationController.canUndo}
                canRedo={annotationController.canRedo}
            />
```

- [ ] **Step 4: Run targeted tests and typecheck**

Run:
```bash
pnpm test tests/annotation-controller.test.ts tests/reader-annotation-panel.test.tsx tests/reader-window-titlebar.test.tsx tests/reader-ink-wiring.test.tsx tests/reader-text-selection.test.ts
pnpm typecheck
```
Expected: all pass, TypeScript clean.

- [ ] **Step 5: Commit Task 6**

Run:
```bash
git add -- src/features/reader/Reader.tsx src/features/reader/components/WindowTitlebar.tsx
git commit -s -m "feat(reader): wire split annotation controls and unified dismissal" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 7: Update E2E flows and specs for the new UI contract

**Files:**
- Modify: `e2e/lib/flows.mjs`
- Modify: `e2e/specs/reader-text-selection.test.mjs`
- Modify: `e2e/specs/reflow-ink-scaling.test.mjs`
- Modify: any other E2E spec importing helpers changed in `flows.mjs` if it relies on old `Pen`/`Done` semantics

- [ ] **Step 1: Update shared E2E helpers**

In `e2e/lib/flows.mjs` replace the annotation query constants and add helpers:

```js
const annotationPanel = { role: "dialog", name: "Annotation settings" };
const annotationSettings = { role: "button", name: "Annotation settings" };
const closeAnnotationSettings = { role: "button", name: "Close annotation settings" };
const highlightTool = { role: "button", name: "Highlight" };
const addNoteButton = { role: "button", name: "Add Note" };
const closeAnnotationPanelButton = closeAnnotationSettings;

async function openAnnotationSettings(app) {
    if (await app.exists(annotationPanel)) return;
    await app.revealReaderChrome();
    await app.click(annotationSettings);
    await app.find(annotationPanel, { timeout: 2000 });
}

async function closeAnnotationPanel(app) {
    if (!(await app.exists(annotationPanel))) return;
    await app.click(closeAnnotationPanelButton);
    await app.waitGone(annotationPanel, { timeout: 2000 });
}

async function resetAnnotationTool(app) {
    for (const tool of ["Pen", "Eraser", "Highlight", "Text"]) {
        const query = { role: "button", name: `${tool} tool` };
        if (!(await app.exists(query))) continue;
        const element = await app.find(query);
        const pressed = await app.session.execute(
            "return arguments[0].getAttribute('aria-pressed')",
            element,
        );
        if (pressed === "true") {
            await app.click(query);
            return;
        }
    }
}
```

Update `dismissHighlightPopover` to open/close via `annotationSettings`/`closeAnnotationSettings` rather than clicking the old top-bar `Pen`; update `resetReaderAnnotationUi` to close the panel and reset the active tool:

```js
async function resetReaderAnnotationUi(app) {
    await dismissHighlightPopover(app);
    await closeAnnotationPanel(app);
    await resetAnnotationTool(app);
}
```

Update `openHighlighter`:

```js
async function openHighlighter(app, color) {
    await app.revealReaderChrome();
    await openAnnotationSettings(app);
    await app.click(highlightTool);
    await app.find({ ...highlightTool, checked: true });
    if (color !== "Yellow") await app.click({ role: "button", name: `${color} colour` });
    await app.find({ role: "button", name: `${color} colour`, checked: true });
}
```

- [ ] **Step 2: Update the two affected E2E specs**

In `e2e/specs/reader-text-selection.test.mjs`:

- Replace the old “Pen panel Done -> drag both select text” flow with:
  1. `await app.revealReaderChrome()`
  2. `await app.click({ role: "button", name: "Pen tool" })`
  3. `await app.find({ role: "button", name: "Pen tool", checked: true })`
  4. `await app.click({ role: "button", name: "Annotation settings" })`
  5. `await app.find({ role: "dialog", name: "Annotation settings" })`
  6. `await app.click({ role: "button", name: "Close annotation settings" })`
  7. `await app.waitGone({ role: "dialog", name: "Annotation settings" })`
  8. assert `Pen tool` remains `checked: true`, click `Pen tool` again to exit, then perform the drag selection and assert selection.
- In the Highlighter test replace `role: "region", name: "Annotation panel"` with `role: "dialog", name: "Annotation settings"`, click `Annotation settings` to open, click `Highlight`, and close with `Close annotation settings`. Update the comment about the centered panel: the panel is now a top-right 22rem floating sheet, which does not cover the marker line at x≈90..175.

In `e2e/specs/reflow-ink-scaling.test.mjs`:

```js
const annotationPanel = { role: "dialog", name: "Annotation settings" };
```

Update `drawStroke` to open settings, explicitly select Pen, check the panel rect for coverage, draw, and close with `Close annotation settings`:

```js
        await app.revealReaderChrome();
        if (!(await app.exists(annotationPanel))) {
            await app.click({ role: "button", name: "Annotation settings" });
            await app.find(annotationPanel);
        }
        await app.click({ role: "button", name: "Pen" });
        await app.find({ role: "button", name: "Pen", checked: true });
        await app.click({ role: "button", name: "Blue colour" });
        await app.find({ role: "button", name: "Blue colour", checked: true });
        const panelElement = await app.find(annotationPanel);
        const panelRect = await rectOf(panelElement);
        // ...existing coverage/draw logic unchanged...
        await app.click({ role: "button", name: "Close annotation settings" });
        await app.waitGone(annotationPanel);
```

Update the stale comments at lines 588-594: the panel is right-aligned at approximately x~908..1260 on the 1280px viewport, so the paged and scrolled marker lines remain clear; remove “centred annotation panel” wording.

- [ ] **Step 3: Check for remaining stale E2E assumptions**

Run:
```bash
rg -n 'role: "region", name: "Annotation panel"|name: "Pen"|name: "Done"|role: "region", name: "Annotation panel"' e2e/lib e2e/specs
```
Expected: no matches for the old annotation panel region/name, old top-bar `Pen` opener, or `Done` button in annotation flows.

- [ ] **Step 4: Run E2E helper unit tests and relevant E2E specs**

Run:
```bash
node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs
pnpm e2e --list
pnpm e2e reader-text-selection reflow-ink-scaling
```
Expected: helper tests pass; selected E2E specs pass in the E2E environment (Linux per `docs/testing-e2e.md`). On the final commit, run the full `pnpm e2e` suite because `flows.mjs` is shared.

- [ ] **Step 5: Commit Task 7**

Run:
```bash
git add -- e2e/lib/flows.mjs e2e/specs/reader-text-selection.test.mjs e2e/specs/reflow-ink-scaling.test.mjs
git commit -s -m "test(e2e): update annotation panel flows" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 8: Update documentation, user guides, glossary, and changelog

**Files:**
- Modify: `docs/reader.md:212,252`
- Modify: `docs/annotations.md:34,38`
- Modify: `docs/testing-e2e.md:300-302`
- Modify: `docs/user/annotate-pdfs.md:5,9,14,17,27,28,30,44,62,95`
- Modify: `docs/user/highlights-and-notes.md:68,75,85,87,93,94,96`
- Modify: `CHANGELOG.md` (Unreleased section)
- Verify: `GLOSSARY.md` already matches the final terminology; update only if implementation terminology diverges

- [ ] **Step 1: Update reader/annotation developer docs**

In `docs/reader.md`, replace the old paragraph at line 212 with:

> The top bar exposes a split annotation control. The primary button is named `Pen tool`, `Eraser tool`, `Highlight tool`, or `Text tool` and toggles the active annotation tool (`none -> pen`, active -> none) while staying highlighted while a tool is active; the adjacent `Annotation settings` disclosure control opens or closes the panel without changing the active tool and shows the active visual state while open. The controller owns independent `panelOpen` and `activeTool` (`none | pen | eraser | highlight | text`) states and derived `drawingMode` (`pen` or `eraser`). Only Pen/Eraser enter drawing mode; PDF Highlight/Text and reflowable Highlighter keep their text-selection behavior. With no active tool and the panel open, Color and Thickness are disabled while History and fixed-layout Page navigation remain usable. Ink colour (default blue) and width level (default medium, 1.5/3/5 CSS px at scale 1) persist as `readerSettings.inkColor` / `readerSettings.inkWidth`; highlight color (default yellow) persists separately as `readerSettings.highlightColor`. The non-modal `Annotation settings` panel is a `FloatingPanel` dialog (desktop top-right, narrow bottom sheet that leaves the reflowable `ReaderNavbar` reachable during drawing mode) with no interactive Backdrop and inert/aria-hidden closed state. Its scrollable body is grouped in order Mode, Color, Thickness, History, and fixed-layout Page. PDFs show Highlight and Text, reflowable formats show Highlight (`Highlight`, title `Highlight text`), and comics omit Highlight. Pen and PDF Text notes use the persisted ink colour; PDF Highlight and reflowable Highlighter use the persisted highlight colour; width buttons apply to Pen/Eraser and are disabled for Highlight/Text and no active tool. Closing the panel with `Close annotation settings` keeps the active tool. Escape, iframe Escape, Android back, and the top-bar Back action dismiss one annotation layer per activation in order: annotation panel, color picker/note editor/selection bubble, active tool, then the existing reader panel/mode/navigation/exit behavior. Opening another reader panel or mode exits drawing mode and closes the panel; the More menu is a transient overlay whose `Open annotation settings` item toggles the panel without changing the active tool, whose panel/mode items exit annotation mode, and whose Fullscreen/Print items preserve annotation state. Session history (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`, ignored inside editable fields) covers drawn, erased and panel-deleted ink until the book or document changes.

Update the iframe keyboard paragraph around line 252: replace the old “Escape-to-close behaviour” wording with “Escape closes the annotation panel first or exits the active annotation tool when the panel is closed, matching the reader-level dismissal order.”

In `docs/annotations.md`, replace the paragraph at line 34 with:

> The top-bar split annotation control provides `Pen tool` (and the active `Eraser tool`, `Highlight tool`, or `Text tool`) plus `Annotation settings`, which opens the non-modal unified annotation panel without changing the active tool. Reflowable text formats (EPUB, MOBI, AZW, AZW3, FB2 and RSS articles) show Pen, Eraser, Highlighter (`Highlight`, title `Highlight text`), six shared color swatches, three thickness levels, History Undo/Redo, and the `Close annotation settings` control. PDFs additionally show Highlight, Text note tools, and a Page group; CBZ/CBR comics omit Highlighter and keep the Page group. Groups appear in order Mode, Color, Thickness, History, Page (when applicable). With no active tool, Color and Thickness are disabled; Eraser disables swatches, and Thickness is disabled for Highlight/Text. Pen and PDF Text share the persisted `readerSettings.inkColor` (default blue); PDF Highlight and reflowable Highlighter share the persisted `readerSettings.highlightColor` (default yellow). Recoloring an existing highlight in `HighlightPopover` edits that annotation only and does not change the global highlight preference.

Replace line 38 step 1 with:

> 1. Open annotation settings from the top-bar `Annotation settings` control (or the mobile More menu's `Open annotation settings` entry), choose **Highlight**, and choose a color (yellow by default; the choice persists in `readerSettings.highlightColor`).

In `docs/testing-e2e.md`, replace the selector recipe around lines 300-302 with:

> The annotation settings panel is the non-modal dialog named `Annotation settings`, queryable through `role="dialog"` / accessible name or `document.querySelector('[data-reader-annotation-panel]')`. The split top-bar controls are named `Pen tool` / `Eraser tool` / `Highlight tool` / `Text tool` (primary tool toggle) and `Annotation settings` (disclosure); the panel close control is `Close annotation settings`. On desktop the panel is the top-right floating sheet; on narrow viewports it is a bottom sheet that leaves the reflowable `ReaderNavbar` reachable during drawing mode.

- [ ] **Step 2: Update the two user guides**

In `docs/user/annotate-pdfs.md`, replace the opening paragraph and steps with the following content:

- Opening sentence: “PDFs open in their own reader with the shared top-bar annotation controls. You can highlight text, draw freehand, place text notes on a page, and erase marks. Everything is stored on your device.”
- “How do I open the annotation tools?” paragraph: “Click **Annotation settings** in the reader top bar (the **Pen tool** button beside it toggles the active annotation tool directly). The annotation panel opens with groups for Mode, Color, Thickness, History and Page; close it with **Close annotation settings** without turning off your active tool. The old lower-right floating tools button is no longer used. On mobile, the More menu also has an **Open annotation settings** entry.”
- Highlight step 2: “Click **Annotation settings**, then choose the Highlight tool in the Mode group.” Step 5: “Choose another tool, click **Highlight tool** again in the top bar, or press `Escape` to close the panel and then `Escape` again to exit Highlight. Click **Close annotation settings** to close only the panel and keep Highlight active.”
- Draw step 1: “Click **Pen tool** in the top bar (or open **Annotation settings** and choose **Pen** in Mode).” Step 2: add “With no active tool, Color and Thickness are disabled until you choose a tool.” Step 4: “Click **Pen tool** again to stop drawing, choose another tool, or use `Close annotation settings` to close only the panel; pressing `Escape`, Android back, or top-bar Back dismisses one layer at a time.”
- Text note step 1: “Click **Annotation settings** and choose Text in the Mode group.”
- Erase paragraph: “Choose the Eraser in the annotation panel (or open **Annotation settings** and choose **Eraser**), then click a highlight, a pen stroke or a text note.” Keep the rest of the paragraph unchanged.
- Navigation paragraph: “While the annotation panel is open, the top bar and panel stay visible instead of auto-hiding. On PDFs and comics the panel's Page group Prev/Next controls and page indicator can turn pages without leaving drawing mode. Reflowable books keep the bottom progress bar visible during drawing mode, and the narrow-viewport bottom sheet leaves it reachable; keyboard navigation continues to work.” Keep the unfinished-stroke sentence unchanged.
- Avoidance of “Highlight and Text are PDF-only”: replace line 95's parenthetical with “(Highlight is available on reflowable formats and PDFs; Text notes are PDF-only).”

In `docs/user/highlights-and-notes.md`, update the reflowable and PDF sections using the same exact controls and semantics:

- Reflowable step 1: “Click **Pen tool** in the reader top bar to start Pen drawing immediately, or click **Annotation settings** to open the panel and choose a tool. The panel has Mode, Color, Thickness and History groups.”
- Step 2: keep the Pen/Eraser descriptions; add “Color and Thickness are disabled while no tool is active.”
- Step 5: keep Undo/Redo/history text; change the Escape sentence to “Escape closes the annotation panel first and exits the active tool on the next press, matching Android back and the top-bar Back button.”
- Step 6: “Click **Pen tool** again, choose another tool in the Mode group, or use **Close annotation settings** to close only the panel; use the top-bar primary button to exit drawing mode.”
- PDF section: “PDFs use the same top-bar **Pen tool** / `Eraser tool` / `Highlight tool` / `Text tool` primary control and **Annotation settings** disclosure, with Highlight and Text tools added.” Step 1: “Click **Annotation settings** in the top bar to open the panel.” Step 3: add “With no active tool, Color and Thickness are disabled.” Step 4: “Click **Close annotation settings** to close only the panel, or click the active tool's top-bar button / press `Escape` twice / use Android back to exit the tool.”
- Add a sentence: “The mobile More menu entry shows **Annotation settings** and has the accessible name **Open annotation settings**.”

- [ ] **Step 3: Add the changelog entry**

Under `CHANGELOG.md` `## [Unreleased]` in `### Changed`, add:

```md
- **Annotation panel controls** — Split the reader top-bar annotation control into a persistent active tool button (`Pen tool` / `Eraser tool` / `Highlight tool` / `Text tool`) and an `Annotation settings` disclosure; decoupled `panelOpen` from `activeTool`, added no-tool Color/Thickness disabling, unified one-layer-per-activation Escape/Android-back/top-bar-Back dismissal with More-menu exceptions, and restyled `ReaderAnnotationPanel` as a non-modal Reading Settings-style floating sheet with ordered Mode/Color/Thickness/History/Page groups, mobile `ReaderNavbar` clearance, and inert closed state. Updated E2E helpers, developer docs and user guides; no annotation, ink, settings, sync or backup formats changed.
```

- [ ] **Step 4: Verify documentation references and validation**

Run:
```bash
rg -n 'top-bar Pen|Pen button|Click \*\*Done\*\*|role="region".*Annotation panel|centred annotation panel' docs e2e
openspec validate pen-settings-panel-and-mode-toggle --strict
```
Expected: no stale active-doc/E2E references; OpenSpec validation valid.

- [ ] **Step 5: Commit Task 8**

Run:
```bash
git add -- docs/reader.md docs/annotations.md docs/testing-e2e.md docs/user/annotate-pdfs.md docs/user/highlights-and-notes.md CHANGELOG.md GLOSSARY.md
git commit -s -m "docs(reader): document split annotation controls" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 9: Run full gates and final verification

**Files:** none (verification only; fix and amend only if a gate exposes an implementation defect)

- [ ] **Step 1: Run typecheck, design rules, and full test suite**

Run:
```bash
pnpm typecheck
pnpm check:design
pnpm test
```
Expected: all pass with zero new design-system violations and no failing tests.

- [ ] **Step 2: Run build and startup budget check**

Run:
```bash
pnpm build
```
Expected: build succeeds and stays within the 700 kB startup budget.

- [ ] **Step 3: Run E2E helper tests and full E2E suite on the E2E host**

Run:
```bash
node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs
pnpm e2e
```
Expected: helper tests pass and the full E2E suite passes on the Linux E2E host. If the current host cannot run native E2E, record that clearly rather than claiming it passed.

- [ ] **Step 4: Run OpenSpec validation and review working tree**

Run:
```bash
openspec validate pen-settings-panel-and-mode-toggle --strict
openspec status --change pen-settings-panel-and-mode-toggle --json
git status --short
```
Expected: OpenSpec valid; only intended implementation/docs files remain changed/untracked; no generated artifacts or unrelated dirty files were staged.

- [ ] **Step 5: Resolve any gate failure in the owning task commit**

If any gate in Steps 1-4 fails, fix the defect in the task that introduced it, re-run that task's targeted test plus the failed gate, and amend or add a focused commit for that task's files (`git add` each exact file changed by the fix; never stage unrelated dirty files). If all gates pass, do not create an empty verification commit.

---

## Workflow follow-up

- Archive `openspec/changes/pen-settings-panel-and-mode-toggle/` after implementation and review requirements are satisfied, then verify the archived specs and working tree.

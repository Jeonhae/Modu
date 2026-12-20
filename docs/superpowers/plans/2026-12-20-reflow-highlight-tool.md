# Reflow Highlighter Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a reflowable Highlighter tool that creates highlights directly from text selections, replace the selection-triggered highlight popup with the PDF-consistent Copy/Define selection bubble, keep existing-highlight management on `HighlightPopover`, and persist independent ink/highlight color preferences.

**Architecture:** Extend the existing reader layers without replacing the engine: rename the popover and bubble components, persist `readerSettings.highlightColor`, route panel swatches by tool, introduce a shared explicit selection payload/positioning helper, split Foliate selection completion from existing-highlight activation intents, and branch selection handling in `useReaderAnnotationsAndDictionary` using explicit payloads instead of stale selected-state fields. No annotation, ink, sync, or backup format changes.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Zustand 5, Vitest + jsdom, Tauri 2, Foliate reader runtime, ESLint design rules.

---

## Execution Prerequisites

Read before starting:

- `docs/superpowers/specs/2026-12-20-reflow-highlight-tool-design.md`
- `openspec/changes/reflow-highlight-tool/tasks.md`
- `openspec/changes/reflow-highlight-tool/design.md`
- `openspec/changes/reflow-highlight-tool/specs/reader-highlighting/spec.md`
- `openspec/changes/reflow-highlight-tool/specs/reader-ink/spec.md`

The design document was committed on `main` as `34203b8c`. The OpenSpec change directory is currently untracked in the main worktree and is not part of the implementation commits unless the maintainer asks to commit it.

Work in an isolated worktree with its own target directory. Never stage pre-existing unrelated dirty files. All commits use conventional messages, `git commit -s`, and end with:

```text
Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>
```

## Task 0: Prepare the isolated worktree

**Files:**
- No source files.

- [ ] **Step 1: Create the worktree and branch**

Use the native worktree tool (or `using-git-worktrees`) to create branch `reflow-highlight-tool` from `main`. From the main worktree this is equivalent to:

```powershell
git worktree add .worktrees/reflow-highlight-tool -b reflow-highlight-tool main
```

Move the session to the new worktree (`tools.opencode.session.move`) and run:

```powershell
git rev-parse --show-toplevel
git status --short
pnpm install --frozen-lockfile
```

Expected: top-level is the new worktree; `git status --short` is clean after install; `pnpm install` exits 0.

- [ ] **Step 2: Establish the baseline**

Run:

```powershell
pnpm typecheck
pnpm test tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx tests/pdf-text-selection.test.ts tests/highlight-note-editing.test.tsx tests/ink-settings.test.ts tests/reflow-coordinate-consumers.test.tsx
```

Expected: all pass before any changes.

## Task 1: Rename HighlightColorPicker to HighlightPopover (behavior-preserving)

**Files:**
- Rename: `src/features/reader/components/highlights/HighlightColorPicker.tsx` -> `src/features/reader/components/highlights/HighlightPopover.tsx`
- Modify: `src/features/reader/components/PdfSelectionBubble.tsx`
- Modify: `src/features/reader/Reader.tsx`
- Modify: `tests/highlight-note-editing.test.tsx`
- Modify: `tests/reader-html-xss.test.tsx`

- [ ] **Step 1: Move the component file and rename the public symbols/constants**

Run:

```powershell
git mv src/features/reader/components/highlights/HighlightColorPicker.tsx src/features/reader/components/highlights/HighlightPopover.tsx
```

In `HighlightPopover.tsx` make these exact replacements:

```tsx
interface HighlightPopoverProps {
```

```tsx
export const HIGHLIGHT_POPOVER_PANEL_CLASS = "w-[15.5rem] max-w-[calc(100vw-2rem)] bg-[var(--color-surface)] border-2 border-[var(--color-border)] shadow-none p-3";

export const HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS = [
    "flex w-full items-center justify-center",
    "border border-[var(--color-border)] bg-[var(--color-surface)]",
    "px-3 py-2.5 text-sm text-[color:var(--color-text-secondary)]",
    "transition-[background-color,border-color,color,opacity] duration-200 ease-out",
    "hover:bg-[var(--color-surface-muted)] hover:text-[color:var(--color-text-primary)]",
    "disabled:cursor-not-allowed disabled:opacity-[0.45]",
].join(" ");
```

Replace the component declaration and default export:

```tsx
export function HighlightPopover({
    isOpen,
    position,
    currentColor,
    onSelectColor,
    onAddNote,
    onCopy,
    onDefine,
    onBookmark: _onBookmark,
    onDelete,
    dictionary,
    viewportPadding,
    onClose,
}: HighlightPopoverProps) {
```

At the bottom of the file:

```tsx
export default HighlightPopover;
```

Replace every remaining internal `PICKER_PANEL_CLASS` with `HIGHLIGHT_POPOVER_PANEL_CLASS` and every `PICKER_ACTION_BUTTON_CLASS` with `HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS`.

- [ ] **Step 2: Update imports and usages**

In `src/features/reader/Reader.tsx`:

```tsx
import { HighlightPopover } from "./components/highlights/HighlightPopover";
```

Replace both `<HighlightColorPicker` opening tags and their closing `/>` remain self-closing, using `<HighlightPopover`.

In `src/features/reader/components/PdfSelectionBubble.tsx`:

```tsx
import { HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS } from "./highlights/HighlightPopover";
```

Replace both `PICKER_ACTION_BUTTON_CLASS` occurrences with `HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS`.

In `tests/highlight-note-editing.test.tsx`:

```tsx
import { HighlightPopover } from "../src/features/reader/components/highlights/HighlightPopover";
```

Replace the JSX tag with `<HighlightPopover`.

In `tests/reader-html-xss.test.tsx`:

```tsx
import { HighlightPopover } from "../src/features/reader/components/highlights/HighlightPopover";
```

Replace the JSX tag and test title with:

```tsx
it("sanitizes dictionary definition HTML in HighlightPopover", () => {
```

- [ ] **Step 3: Verify rename**

Run:

```powershell
pnpm typecheck
pnpm test tests/highlight-note-editing.test.tsx tests/reader-html-xss.test.tsx
```

Expected: PASS with no behavior changes.

- [ ] **Step 4: Commit**

```powershell
git add src/features/reader/components/highlights/HighlightPopover.tsx src/features/reader/components/highlights/HighlightColorPicker.tsx src/features/reader/components/PdfSelectionBubble.tsx src/features/reader/Reader.tsx tests/highlight-note-editing.test.tsx tests/reader-html-xss.test.tsx
git commit -s -m "refactor(reader): rename highlight color picker to HighlightPopover"
```

## Task 2: Rename PdfSelectionBubble to SelectionBubble (behavior-preserving)

**Files:**
- Rename: `src/features/reader/components/PdfSelectionBubble.tsx` -> `src/features/reader/components/SelectionBubble.tsx`
- Modify: `src/features/reader/Reader.tsx`

- [ ] **Step 1: Move and rename the component**

Run:

```powershell
git mv src/features/reader/components/PdfSelectionBubble.tsx src/features/reader/components/SelectionBubble.tsx
```

In `SelectionBubble.tsx`, replace the interface and function names:

```tsx
interface SelectionBubbleProps {
    selection: PdfTextSelection;
    onDefine: () => void;
    onCopy: () => void;
}

/**
 * Copy and Define actions for a text selection, shared by PDF and reflowable
 * text. Highlights use the annotation tools and HighlightPopover.
 */
export function SelectionBubble({ selection, onDefine, onCopy }: SelectionBubbleProps) {
```

- [ ] **Step 2: Update Reader import and usage**

In `src/features/reader/Reader.tsx`:

```tsx
import { SelectionBubble } from "./components/SelectionBubble";
```

Replace:

```tsx
<PdfSelectionBubble selection={pdfSelection} onDefine={handlePdfDefine} onCopy={handlePdfCopy} />
```

with:

```tsx
<SelectionBubble selection={pdfSelection} onDefine={handlePdfDefine} onCopy={handlePdfCopy} />
```

- [ ] **Step 3: Verify rename**

Run:

```powershell
pnpm typecheck
pnpm test tests/pdf-text-selection.test.ts
```

Expected: PASS.

- [ ] **Step 4: Commit**

```powershell
git add src/features/reader/components/SelectionBubble.tsx src/features/reader/components/PdfSelectionBubble.tsx src/features/reader/Reader.tsx
git commit -s -m "refactor(reader): generalize selection bubble name"
```

## Task 3: Persist `readerSettings.highlightColor`

**Files:**
- Modify: `src/core/types/index.ts`
- Modify: `src/core/store/settingsStore.ts`
- Modify: `src/core/lib/sync-schemas.ts`
- Test: `tests/ink-settings.test.ts`

- [ ] **Step 1: Add failing settings/schema tests**

Append these tests inside `describe("ink settings preferences", ...)` in `tests/ink-settings.test.ts`:

```ts
    it("defaults highlight color to yellow independently from ink", () => {
        const reader = useSettingsStore.getState().settings.readerSettings;
        expect(reader.highlightColor).toBe("yellow");
        expect(reader.inkColor).toBe("blue");
    });

    it("persists updated highlight color without changing ink", () => {
        const original = useSettingsStore.getState();
        try {
            useSettingsStore.getState().updateReaderSettings({ highlightColor: "green" });
            const reader = useSettingsStore.getState().settings.readerSettings;
            expect(reader.highlightColor).toBe("green");
            expect(reader.inkColor).toBe("blue");
            useSettingsStore.getState().resetReaderSettings();
            expect(useSettingsStore.getState().settings.readerSettings.highlightColor).toBe("yellow");
        } finally {
            useSettingsStore.setState(original);
        }
    });

    it("keeps highlight color through sync schema validation and accepts old settings without it", () => {
        const settings = useSettingsStore.getState().settings;
        const validated = validateSyncDomain("settings", JSON.stringify({
            ...settings,
            readerSettings: { ...settings.readerSettings, highlightColor: "green" },
        })) as { readerSettings: { highlightColor?: string; inkColor?: string } };
        expect(validated.readerSettings.highlightColor).toBe("green");

        const { highlightColor: _omitted, ...legacyReaderSettings } = settings.readerSettings;
        const legacy = validateSyncDomain("settings", JSON.stringify({
            ...settings,
            readerSettings: legacyReaderSettings,
        })) as { readerSettings: { highlightColor?: string } };
        expect(legacy.readerSettings.highlightColor).toBeUndefined();
    });

    it("fills highlight default when rehydrating or migrating settings without it", async () => {
        const persisted = persistedSnapshot((state) => {
            delete state.settings.readerSettings.highlightColor;
            state.settings.readerSettings.inkColor = "red";
            state.settings.readerSettings.fontSize = 24;
        });
        await withRehydrated(persisted, () => {
            const reader = useSettingsStore.getState().settings.readerSettings;
            expect(reader.highlightColor).toBe("yellow");
            expect(reader.inkColor).toBe("red");
            expect(reader.fontSize).toBe(24);
        });

        const migrated = migrate()({
            settings: {
                readerSettings: {
                    theme: "light",
                    fontSize: 22,
                    inkColor: "green",
                },
            },
        }, 16);
        expect(migrated.settings.readerSettings.highlightColor).toBe("yellow");
        expect(migrated.settings.readerSettings.inkColor).toBe("green");
        expect(migrated.settings.readerSettings.fontSize).toBe(22);
    });
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```powershell
pnpm test tests/ink-settings.test.ts
```

Expected: FAIL because `highlightColor` is missing from types/defaults/schema.

- [ ] **Step 3: Implement the setting**

In `src/core/types/index.ts` add beside `inkWidth`:

```ts
    highlightColor?: HighlightColor;
```

In `src/core/store/settingsStore.ts` add to `defaultReaderSettings`:

```ts
    inkColor: "blue",
    inkWidth: 2,
    highlightColor: "yellow",
```

Bump the persisted settings version:

```ts
            version: 17,
```

Add an explicit migration branch before the `if (!state.settings)` block:

```ts
                if (version < 17 && state.settings && isRecord(state.settings.readerSettings) && state.settings.readerSettings.highlightColor === undefined) {
                    state.settings.readerSettings.highlightColor = defaultReaderSettings.highlightColor;
                }
```

`normalizeReaderSettings` already spreads `defaultReaderSettings`, so current-version and malformed rehydration also receive `"yellow"`.

In `src/core/lib/sync-schemas.ts` add:

```ts
    highlightColor: highlightColor.optional(),
```

beside `inkWidth` in `ReaderSettingsSchema`.

- [ ] **Step 4: Run tests and typecheck**

Run:

```powershell
pnpm test tests/ink-settings.test.ts
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/core/types/index.ts src/core/store/settingsStore.ts src/core/lib/sync-schemas.ts tests/ink-settings.test.ts
git commit -s -m "feat(settings): persist reader highlight color preference"
```

## Task 4: Reflow Highlighter in the annotation panel and color routing

**Files:**
- Modify: `src/features/reader/lib/annotation-panel.ts`
- Modify: `src/features/reader/components/ReaderAnnotationPanel.tsx`
- Modify: `src/features/reader/Reader.tsx`
- Test: `tests/reader-annotation-panel.test.tsx`
- Test: `tests/pdf-pen-color.test.tsx`

- [ ] **Step 1: Update failing panel and routing tests**

In `tests/reader-annotation-panel.test.tsx`, replace the first tool test with:

```tsx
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
```

In the same file update the helpers test:

```tsx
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
```

Import `isAnnotationToolAvailable` and `isHighlightToolAvailable` from `annotation-panel` at the top of the test.

In `tests/pdf-pen-color.test.tsx`, update every `AnnotationColorChangeHandlers` object to include highlight persistence and update the routing expectation:

```tsx
        const onHighlightColorChange = vi.fn();
        const onHighlightPreferencePersist = vi.fn();
        const onInkColorChange = vi.fn();
        const onInkPreferencePersist = vi.fn();
        const handlers = {
            onHighlightColorChange,
            onHighlightPreferencePersist,
            onInkColorChange,
            onInkPreferencePersist,
        };

        applyAnnotationColorChange("highlight", true, "green", handlers);
        expect(onHighlightColorChange).toHaveBeenCalledWith("green");
        expect(onHighlightPreferencePersist).toHaveBeenCalledWith("green");
        expect(onInkColorChange).not.toHaveBeenCalled();
        expect(onInkPreferencePersist).not.toHaveBeenCalled();

        applyAnnotationColorChange("pen", true, "red", handlers);
        expect(onInkColorChange).toHaveBeenLastCalledWith("red");
        expect(onInkPreferencePersist).toHaveBeenLastCalledWith("red");
        expect(onHighlightColorChange).toHaveBeenCalledTimes(1);
        expect(onHighlightPreferencePersist).toHaveBeenCalledTimes(1);
```

Add a reflow panel harness test inside `describe("PDF colour routing", ...)`:

```tsx
    it("keeps reflow highlight and ink colors independent and persists highlight color", () => {
        const onHighlightPreferencePersist = vi.fn();
        const onInkPreferencePersist = vi.fn();

        function ReflowPanelHarness() {
            const [activeTool, setActiveTool] = React.useState<ReaderAnnotationTool>("highlight");
            const [inkColor, setInkColor] = React.useState<HighlightColor>("blue");
            const [highlightColor, setHighlightColor] = React.useState<HighlightColor>("yellow");
            return (
                <ReaderAnnotationPanel
                    open
                    format="epub"
                    activeTool={activeTool}
                    inkColor={inkColor}
                    inkWidth={2}
                    highlightColor={highlightColor}
                    annotationMode="none"
                    pageNumber={1}
                    totalPages={10}
                    onToolChange={setActiveTool}
                    onColorChange={(color) => applyAnnotationColorChange(activeTool, false, color, {
                        onHighlightColorChange: setHighlightColor,
                        onHighlightPreferencePersist,
                        onInkColorChange: setInkColor,
                        onInkPreferencePersist,
                    })}
                    onWidthChange={() => { }}
                    onUndo={() => { }}
                    onRedo={() => { }}
                    onClose={() => { }}
                    onPrevPage={() => { }}
                    onNextPage={() => { }}
                />
            );
        }

        const container = render(<ReflowPanelHarness />);
        const pressed = () => swatches(container)
            .filter((button) => button.getAttribute("aria-pressed") === "true")
            .map((button) => button.getAttribute("aria-label"));
        const clickSwatch = (label: string) => {
            const button = swatches(container).find((swatch) => swatch.getAttribute("aria-label") === label)!;
            act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        };
        const clickButton = (label: string) => {
            const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
            act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        };

        expect(pressed()).toEqual(["Yellow colour"]);
        clickSwatch("Purple colour");
        expect(pressed()).toEqual(["Purple colour"]);
        expect(onHighlightPreferencePersist).toHaveBeenLastCalledWith("purple");
        expect(onInkPreferencePersist).not.toHaveBeenCalled();
        expect(container.querySelector<HTMLButtonElement>('button[aria-label="Thin"]')?.disabled).toBe(true);

        clickButton("Pen");
        expect(pressed()).toEqual(["Blue colour"]);
        clickSwatch("Red colour");
        expect(pressed()).toEqual(["Red colour"]);
        expect(onInkPreferencePersist).toHaveBeenLastCalledWith("red");
        expect(onHighlightPreferencePersist).toHaveBeenCalledTimes(1);
    });
```

Also add `onHighlightPreferencePersist: vi.fn()` to the handlers object in `PdfPanelHarness` so the new handler field is exercised.

- [ ] **Step 2: Run tests to verify failure**

Run:

```powershell
pnpm test tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx
```

Expected: FAIL because EPUB hides Highlight, highlight swatches route to ink on reflow, and no highlight persistence callback exists.

- [ ] **Step 3: Implement panel format helpers and routing**

In `src/features/reader/lib/annotation-panel.ts`, add:

```ts
const REFLOWABLE_TEXT_FORMATS = new Set(["epub", "mobi", "azw", "azw3", "fb2"]);

export function isReflowableTextFormat(format: BookFormat | string | undefined): boolean {
    return typeof format === "string" && REFLOWABLE_TEXT_FORMATS.has(format);
}

export function isHighlightToolAvailable(format: BookFormat | string | undefined): boolean {
    return format === "pdf" || isReflowableTextFormat(format);
}

export function isAnnotationToolAvailable(
    format: BookFormat | string | undefined,
    tool: ReaderAnnotationTool,
): boolean {
    if (tool === "text") return format === "pdf";
    if (tool === "highlight") return isHighlightToolAvailable(format);
    return true;
}
```

Update handlers and routing:

```ts
export interface AnnotationColorChangeHandlers {
    onHighlightColorChange: (color: HighlightColor) => void;
    onInkColorChange: (color: HighlightColor) => void;
    /** Persist the ink preference; Highlight never touches the ink preference. */
    onInkPreferencePersist?: (color: HighlightColor) => void;
    /** Persist the shared PDF/reflow highlight preference. */
    onHighlightPreferencePersist?: (color: HighlightColor) => void;
}
```

```ts
/** Pen and PDF Text notes share ink; PDF Highlight and reflow Highlighter share highlight. */
export function resolveAnnotationColorTarget(
    tool: ReaderAnnotationTool,
    _isPdfFormat: boolean,
): AnnotationColorTarget {
    if (tool === "eraser") return "none";
    if (tool === "highlight") return "highlight";
    return "ink";
}
```

```ts
    if (target === "highlight") {
        handlers.onHighlightColorChange(color);
        handlers.onHighlightPreferencePersist?.(color);
        return;
    }
```

- [ ] **Step 4: Implement panel visibility and active-color routing**

In `src/features/reader/components/ReaderAnnotationPanel.tsx`, import:

```tsx
import { isAnnotationPanelPageNavigationEnabled, isHighlightToolAvailable, type PdfAnnotationMode } from "../lib/annotation-panel";
```

Replace the local color/visibility logic:

```tsx
    const isPdf = format === "pdf";
    const showsHighlight = isHighlightToolAvailable(format);
    const showsPageNavigation = isAnnotationPanelPageNavigationEnabled(format);
```

```tsx
    const isEraser = effectiveTool === "eraser";
    const isInkTool = effectiveTool === "pen" || effectiveTool === "eraser";
    const usesHighlightColor = effectiveTool === "highlight";
    const activeColor = isEraser ? null : usesHighlightColor ? highlightColor : inkColor;
```

Replace the tools array with:

```tsx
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
```

No swatch/width markup changes are needed: width controls already disable when `!isInkTool`, and Eraser already disables swatches.

- [ ] **Step 5: Wire Reader colors and tool availability**

In `src/features/reader/Reader.tsx`, remove the local state:

```tsx
    const [pdfHighlightColor, setPdfHighlightColor] = useState<HighlightColor>("yellow");
```

Add after `settings` is available:

```tsx
    const highlightColor = settings.readerSettings.highlightColor ?? "yellow";
```

Import `isAnnotationToolAvailable` from `./lib/annotation-panel`.

Replace `handleAnnotationToolChange`:

```tsx
    const handleAnnotationToolChange = useCallback((tool: ReaderAnnotationTool) => {
        const activeFormat = currentBook?.format ?? "epub";
        if (!isAnnotationToolAvailable(activeFormat, tool)) {
            return;
        }
        annotationController.selectTool(tool);
    }, [annotationController.selectTool, currentBook?.format]);
```

Replace `handleAnnotationColorChange`:

```tsx
    const handleAnnotationColorChange = useCallback((color: HighlightColor) => {
        applyAnnotationColorChange(annotationController.activeTool, isPdfFormat, color, {
            onHighlightColorChange: () => {},
            onHighlightPreferencePersist: (nextHighlightColor) => updateReaderSettings({ highlightColor: nextHighlightColor }),
            onInkColorChange: annotationController.setInkColor,
            onInkPreferencePersist: (inkColor) => updateReaderSettings({ inkColor }),
        });
    }, [
        annotationController.activeTool,
        annotationController.setInkColor,
        isPdfFormat,
        updateReaderSettings,
    ]);
```

Replace every remaining `pdfHighlightColor` use in `Reader.tsx` with `highlightColor` and update dependency arrays (`handlePdfAnnotationAdd`, `PDFReader` prop `highlightColor={highlightColor}`, `ReaderAnnotationPanel` prop `highlightColor={highlightColor}`).

- [ ] **Step 6: Verify panel and routing**

Run:

```powershell
pnpm typecheck
pnpm test tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx tests/ink-settings.test.ts
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/features/reader/lib/annotation-panel.ts src/features/reader/components/ReaderAnnotationPanel.tsx src/features/reader/Reader.tsx tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx
git commit -s -m "feat(reader): add reflow highlighter to annotation panel"
```

## Task 5: Document the unified panel and color preferences

**Files:**
- Modify: `docs/reader.md`
- Modify: `docs/annotations.md`

- [ ] **Step 1: Update reader panel documentation**

In `docs/reader.md`, replace the beginning of the `## Freehand ink annotations` paragraph describing the panel with:

```markdown
The top-bar **Pen** button is icon-only (`aria-label="Pen"`) and opens `ReaderAnnotationPanel` through `useReaderAnnotationController`. The controller owns `panelOpen`, one `activeTool` (`none | pen | eraser | highlight | text`) and the derived `drawingMode` (`pen` or `eraser`). Only Pen/Eraser enter drawing mode; PDF Highlight/Text and reflowable Highlighter keep their text-selection behavior. Ink colour (default blue) and width level (default medium, 1.5/3/5 CSS px at scale 1) persist as `readerSettings.inkColor` / `readerSettings.inkWidth`. Highlight color (default yellow) persists separately as `readerSettings.highlightColor` and is shared by PDF Highlight and reflowable Highlighter; changing one category never changes the other. The panel exposes Pen, Eraser, six colours, three widths, Undo, Redo and Done; PDFs additionally show Highlight and Text, while reflowable formats show Highlight (label `Highlight`, title `Highlight text`) and comics omit it. Pen and PDF Text notes use the persisted ink colour; PDF Highlight and reflowable Highlighter use the persisted highlight colour; the width buttons apply to Pen/Eraser and are disabled for Highlight/Text. While the annotation panel is open, the top bar and panel stay pinned visible instead of auto-hiding. Escape, Android back and Done close the annotation controls first; opening another reader panel or entering immersion, speed-read or PDF presentation mode exits drawing mode. Session history (`Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl+Y`, ignored inside editable fields) covers drawn, erased and panel-deleted ink until the book or document changes.
```

- [ ] **Step 2: Document panel availability in annotations docs**

Under `## Reader Annotation Flow` in `docs/annotations.md`, insert before `### Creating a Highlight (Non-PDF)`:

```markdown
### Annotation panel and color preferences

The top-bar Pen button opens one unified annotation panel. Reflowable text formats (EPUB, MOBI, AZW, AZW3, FB2 and RSS articles) show Pen, Eraser, Highlighter (`Highlight`, title `Highlight text`), six shared color swatches, three widths, Undo, Redo and Done. PDFs show the same panel with Highlight and Text note tools; CBZ/CBR comics omit Highlighter and keep page navigation. Pen and PDF Text share the persisted `readerSettings.inkColor` (default blue); PDF Highlight and reflowable Highlighter share a separate persisted `readerSettings.highlightColor` (default yellow). Eraser disables swatches, and width controls are disabled for Highlight/Text. Recoloring an existing highlight in `HighlightPopover` edits that annotation only and does not change the global highlight preference.
```

- [ ] **Step 3: Verify wording and commit**

Run:

```powershell
git diff --check -- docs/reader.md docs/annotations.md
```

Expected: no whitespace errors.

```powershell
git add docs/reader.md docs/annotations.md
git commit -s -m "docs(reader): document unified annotation panel colors"
```

## Task 6: Shared explicit selection payload, positioning, and generalized bubble

**Files:**
- Create: `src/features/reader/lib/selection-payload.ts`
- Modify: `src/features/reader/hooks/usePdfTextSelection.ts`
- Modify: `src/features/reader/hooks/index.ts`
- Modify: `src/features/reader/components/SelectionBubble.tsx`
- Test: `tests/selection-payload.test.ts`
- Test: `tests/selection-bubble.test.tsx`

- [ ] **Step 1: Create the selection helper and module tests**

Create `src/features/reader/lib/selection-payload.ts`:

```ts
import { pickVisibleAnchorRect } from "../foliate/selection-anchor";
import { baseRectToVisualRect } from "./reader-view-geometry";
import { normalizeViewScale } from "./reader-view-scale";

export const MAX_SELECTION_BUBBLE_CHARS = 2000;

export interface SelectionPosition {
    x: number;
    y: number;
    height?: number;
}

export interface TextSelection {
    text: string;
    position: SelectionPosition;
}

export interface SelectionFrameGeometry {
    frameOrigin: { left: number; top: number };
    viewScale: number;
}

export interface ReaderTextSelection extends TextSelection, SelectionFrameGeometry {
    cfi: string;
    anchor?: Range | MouseEvent;
    annotationId?: string;
}

export type DictionaryOrigin = "existing-highlight" | "selection-bubble";

export interface SelectionViewport {
    width: number;
    height: number;
}

export interface CreateReaderTextSelectionInput {
    cfi: string;
    text: string;
    anchor?: Range | MouseEvent;
    annotationId?: string;
    viewScale?: number;
    viewport?: SelectionViewport;
}

export function isSelectionWithinBubbleLimit(text: string): boolean {
    return text.trim().length <= MAX_SELECTION_BUBBLE_CHARS;
}

function viewportOf(viewport?: SelectionViewport): SelectionViewport {
    if (viewport) return viewport;
    if (typeof window === "undefined") return { width: 1024, height: 768 };
    return { width: window.innerWidth, height: window.innerHeight };
}

function isRangeAnchor(anchor: Range | MouseEvent): anchor is Range {
    const candidate = anchor as unknown as Partial<Range> & { clientX?: unknown };
    return typeof candidate === "object"
        && candidate !== null
        && typeof candidate.getBoundingClientRect === "function"
        && candidate.startContainer !== undefined;
}

function isMouseAnchor(anchor: Range | MouseEvent): anchor is MouseEvent {
    const candidate = anchor as unknown as { clientX?: unknown; clientY?: unknown };
    return typeof candidate?.clientX === "number" && typeof candidate?.clientY === "number";
}

function frameOriginOfRange(range: Range): { left: number; top: number } {
    const frameElement = range.startContainer?.ownerDocument?.defaultView?.frameElement;
    if (!frameElement || typeof frameElement.getBoundingClientRect !== "function") {
        return { left: 0, top: 0 };
    }
    const rect = frameElement.getBoundingClientRect();
    return { left: rect.left, top: rect.top };
}

/**
 * Snapshot a completed text selection with its visual anchor position. The
 * returned payload is explicit so callers never read async selected state.
 */
export function createReaderTextSelection(
    input: CreateReaderTextSelectionInput,
): ReaderTextSelection | null {
    const text = input.text.trim();
    if (!input.cfi || !text) return null;

    const viewScale = normalizeViewScale(input.viewScale);
    const viewport = viewportOf(input.viewport);
    const frameOrigin = input.anchor && isRangeAnchor(input.anchor)
        ? frameOriginOfRange(input.anchor)
        : { left: 0, top: 0 };
    let position: SelectionPosition | null = null;

    if (input.anchor && isRangeAnchor(input.anchor)) {
        const range = input.anchor;
        const clientRects = typeof range.getClientRects === "function"
            ? Array.from(range.getClientRects())
            : [];
        const visualRects = clientRects.length > 0
            ? clientRects.map((rect) => baseRectToVisualRect(rect, frameOrigin, viewScale))
            : [baseRectToVisualRect(range.getBoundingClientRect(), frameOrigin, viewScale)];
        const target = pickVisibleAnchorRect(visualRects, {
            left: 0,
            top: 0,
            right: viewport.width,
            bottom: viewport.height,
        });
        if (target) {
            position = {
                x: target.left + target.width / 2,
                y: target.top,
                height: Math.max(target.height, 24),
            };
        }
    }

    if (!position && input.anchor && isMouseAnchor(input.anchor)) {
        position = { x: input.anchor.clientX, y: input.anchor.clientY };
    }

    if (!position) {
        position = { x: viewport.width / 2, y: viewport.height / 3 };
    }

    return {
        cfi: input.cfi,
        text,
        position,
        anchor: input.anchor,
        annotationId: input.annotationId,
        frameOrigin,
        viewScale,
    };
}
```

- [ ] **Step 2: Write selection-payload and bubble tests**

Create `tests/selection-payload.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
    MAX_SELECTION_BUBBLE_CHARS,
    createReaderTextSelection,
    isSelectionWithinBubbleLimit,
} from "../src/features/reader/lib/selection-payload";

const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;

describe("selection payload", () => {
    it("snapshots iframe range coordinates with frame origin and view scale", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const frame = { getBoundingClientRect: () => new DOMRect(100, 50, 400, 600) };
        Object.defineProperty(doc, "defaultView", {
            configurable: true,
            value: { frameElement: frame },
        });
        const range = {
            startContainer: { ownerDocument: doc },
            getClientRects: () => [rect(10, 20, 30, 10), rect(0, 0, 0, 0)],
            getBoundingClientRect: () => rect(10, 20, 30, 10),
        } as unknown as Range;

        const payload = createReaderTextSelection({
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "  hello  ",
            anchor: range,
            viewScale: 2,
            viewport: { width: 800, height: 600 },
        });

        expect(payload).toMatchObject({
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "hello",
            position: { x: 150, y: 90, height: 24 },
            frameOrigin: { left: 100, top: 50 },
            viewScale: 2,
        });
    });

    it("uses event coordinates for a mouse anchor and rejects empty selections", () => {
        const payload = createReaderTextSelection({
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "hello",
            anchor: new MouseEvent("click", { clientX: 12, clientY: 34 }),
            viewScale: 1.5,
            viewport: { width: 800, height: 600 },
        });
        expect(payload?.position).toEqual({ x: 12, y: 34 });
        expect(payload?.frameOrigin).toEqual({ left: 0, top: 0 });
        expect(payload?.viewScale).toBe(1.5);

        expect(createReaderTextSelection({ cfi: "cfi", text: "   ", anchor: undefined })).toBeNull();
        expect(createReaderTextSelection({ cfi: "", text: "hello", anchor: undefined })).toBeNull();
    });

    it("falls back to the viewport center without an anchor", () => {
        const payload = createReaderTextSelection({
            cfi: "cfi",
            text: "hello",
            viewport: { width: 800, height: 600 },
        });
        expect(payload?.position).toEqual({ x: 400, y: 200 });
    });

    it("applies the 2000-character cap only to the ordinary selection bubble", () => {
        expect(isSelectionWithinBubbleLimit("x".repeat(MAX_SELECTION_BUBBLE_CHARS))).toBe(true);
        expect(isSelectionWithinBubbleLimit("x".repeat(MAX_SELECTION_BUBBLE_CHARS + 1))).toBe(false);
    });
});
```

Create `tests/selection-bubble.test.tsx`:

```tsx
// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SelectionBubble } from "../src/features/reader/components/SelectionBubble";

describe("SelectionBubble", () => {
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

    it("offers Copy and Define without highlight colors or Add Note", () => {
        const onCopy = vi.fn();
        const onDefine = vi.fn();
        act(() => {
            root?.render(
                <SelectionBubble
                    selection={{ text: "hello", position: { x: 200, y: 300, height: 20 } }}
                    onCopy={onCopy}
                    onDefine={onDefine}
                />,
            );
        });
        const toolbar = document.body.querySelector('[role="toolbar"][aria-label="Selection actions"]');
        expect(toolbar).toBeTruthy();
        const buttons = Array.from(toolbar!.querySelectorAll("button")).map((button) => button.textContent?.trim());
        expect(buttons).toEqual(["Copy", "Define"]);
        expect(document.body.textContent).not.toContain("Add Note");
        expect(document.body.querySelectorAll('button[aria-label$="colour"]')).toHaveLength(0);

        const buttonsByName = Array.from(toolbar!.querySelectorAll("button"));
        act(() => buttonsByName[0].click());
        act(() => buttonsByName[1].click());
        expect(onCopy).toHaveBeenCalledTimes(1);
        expect(onDefine).toHaveBeenCalledTimes(1);
    });

    it("uses the last-line anchor and a default height when no height is supplied", () => {
        act(() => {
            root?.render(
                <SelectionBubble
                    selection={{ text: "hello", position: { x: 200, y: 20 } }}
                    onCopy={vi.fn()}
                    onDefine={vi.fn()}
                />,
            );
        });
        const toolbar = document.body.querySelector<HTMLElement>('[role="toolbar"]')!;
        expect(toolbar.style.top).toBe("52px");
    });
});
```

- [ ] **Step 3: Run tests to verify failure**

Run:

```powershell
pnpm test tests/selection-payload.test.ts tests/selection-bubble.test.tsx
```

Expected: FAIL because the helper does not exist and the bubble still requires `PdfTextSelection`.

- [ ] **Step 4: Generalize the PDF selection helper and bubble**

Replace `src/features/reader/hooks/usePdfTextSelection.ts` with:

```ts
import { useEffect, useState } from "react";
import {
    MAX_SELECTION_BUBBLE_CHARS,
    type TextSelection,
} from "../lib/selection-payload";

export type PdfTextSelection = TextSelection;

/**
 * The finished selection if it lies in a PDF text layer, else `null`.
 * Text-layer spans carry their own spacing, so whitespace is collapsed.
 */
export function readPdfTextSelection(selection: Selection | null): PdfTextSelection | null {
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = container instanceof Element ? container : container.parentElement;
    if (!element?.closest(".textLayer")) return null;
    const text = selection.toString().replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_SELECTION_BUBBLE_CHARS) return null;
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    const rect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
    return { text, position: { x: rect.left + rect.width / 2, y: rect.top, height: Math.max(rect.height, 24) } };
}

/**
 * Tracks text selected in the PDF text layer. Updates once the selection is
 * finished (pointer/key release, or a pause for touch handles), not per
 * character while dragging.
 */
export function usePdfTextSelection(enabled: boolean): [PdfTextSelection | null, () => void] {
    const [selection, setSelection] = useState<PdfTextSelection | null>(null);

    useEffect(() => {
        if (!enabled) {
            setSelection(null);
            return;
        }
        let timer: ReturnType<typeof setTimeout> | undefined;
        let pointerDown = false;
        const update = () => setSelection(readPdfTextSelection(window.getSelection()));
        const onPointerDown = () => { pointerDown = true; };
        const onPointerUp = () => { pointerDown = false; clearTimeout(timer); timer = setTimeout(update, 0); };
        const onSelectionChange = () => {
            clearTimeout(timer);
            if (window.getSelection()?.isCollapsed) { setSelection(null); return; }
            // Touch selection handles fire no pointerup on the page: settle.
            if (!pointerDown) timer = setTimeout(update, 400);
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("pointerup", onPointerUp, true);
        document.addEventListener("keyup", onPointerUp, true);
        document.addEventListener("selectionchange", onSelectionChange);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("pointerdown", onPointerDown, true);
            document.removeEventListener("pointerup", onPointerUp, true);
            document.removeEventListener("keyup", onPointerUp, true);
            document.removeEventListener("selectionchange", onSelectionChange);
        };
    }, [enabled]);

    return [selection, () => setSelection(null)];
}
```

Update `src/features/reader/hooks/index.ts` to also export the shared types:

```ts
export { usePdfTextSelection, readPdfTextSelection, type PdfTextSelection } from "./usePdfTextSelection";
export type {
    ReaderTextSelection,
    SelectionPosition,
    TextSelection,
    DictionaryOrigin,
} from "../lib/selection-payload";
```

Replace `src/features/reader/components/SelectionBubble.tsx` with:

```tsx
import { BookOpen, Copy } from "lucide-react";
import type { TextSelection } from "../lib/selection-payload";
import { HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS } from "./highlights/HighlightPopover";

interface SelectionBubbleProps {
    selection: TextSelection;
    onDefine: () => void;
    onCopy: () => void;
}

/**
 * Copy and Define actions for a text selection, shared by PDF and reflowable
 * text. Highlights use the annotation tools and HighlightPopover.
 */
export function SelectionBubble({ selection, onDefine, onCopy }: SelectionBubbleProps) {
    const { x, y, height } = selection.position;
    const selectionHeight = height ?? 24;
    const above = y > 140;
    return (
        <div
            role="toolbar"
            aria-label="Selection actions"
            // Keep the selection: a mousedown here would collapse it.
            onPointerDown={(e) => e.preventDefault()}
            className="fixed z-[170] grid grid-cols-2 gap-1.5 border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-1.5"
            style={{
                left: Math.min(Math.max(x, 110), window.innerWidth - 110),
                top: above ? y - 8 : y + selectionHeight + 8,
                transform: above ? "translate(-50%, -100%)" : "translateX(-50%)",
            }}
        >
            <button type="button" className={HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS} onClick={onCopy}>
                <Copy className="w-4 h-4 mr-2" /> Copy
            </button>
            <button type="button" className={HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS} onClick={onDefine}>
                <BookOpen className="w-4 h-4 mr-2" /> Define
            </button>
        </div>
    );
}
```

- [ ] **Step 5: Run tests and typecheck**

Run:

```powershell
pnpm test tests/selection-payload.test.ts tests/selection-bubble.test.tsx tests/pdf-text-selection.test.ts
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src/features/reader/lib/selection-payload.ts src/features/reader/hooks/usePdfTextSelection.ts src/features/reader/hooks/index.ts src/features/reader/components/SelectionBubble.tsx tests/selection-payload.test.ts tests/selection-bubble.test.tsx
git commit -s -m "refactor(reader): share explicit selection positioning and bubble"
```

## Task 7: Split selection completion from existing-highlight activation

**Files:**
- Modify: `src/features/reader/engines/foliate-selection.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/hooks/useDocumentReader.ts`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`
- Modify: `src/features/reader/Reader.tsx`
- Test: `tests/reflow-coordinate-consumers.test.tsx`
- Test: `tests/reflow-selection-intents.test.tsx`

- [ ] **Step 1: Update coordinate and intent tests first**

In `tests/reflow-coordinate-consumers.test.tsx`, add `import type { ReaderTextSelection } from "../src/features/reader/lib/selection-payload";` and replace the two controller callback assertions:

```ts
        expect(callback).toHaveBeenCalledTimes(2);
        const second = callback.mock.calls[1][0] as ReaderTextSelection;
        expect(second.position).toEqual({ x: 130, y: 95 });
```

```ts
        expect(callback).toHaveBeenCalledTimes(2);
        const second = callback.mock.calls[1][0] as ReaderTextSelection;
        expect(second.position).toEqual({ x: 120, y: 90 });
```

Replace the engine `show-annotation` test:

```tsx
    it("scales engine show-annotation coordinates and emits a highlight activation intent", () => {
        const onTextSelected = vi.fn();
        const onHighlightActivated = vi.fn();
        const engine = new FoliateEngine({ onTextSelected, onHighlightActivated });
        const view = new EventTarget() as any;
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("section"),
            frameWithRect(new DOMRect(100, 50, 400, 600)),
        );
        const annotation: Annotation = {
            id: "a1",
            bookId: "book",
            type: "highlight",
            location: "epubcfi(/6/2!/4/2)",
            selectedText: "hello",
            color: "yellow",
            createdAt: new Date(),
        };
        Object.assign(engine as any, {
            view,
            book: {},
            zoom_level: 1.5,
            isFixedLayoutFormat: false,
        });
        (engine as any).annotations.set(annotation.id, annotation);
        (engine as any).setupEventListeners();

        view.dispatchEvent(new CustomEvent("show-annotation", {
            detail: {
                value: annotation.location,
                range: {
                    startContainer: { ownerDocument: doc },
                    getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
                },
            },
        }));

        expect(onTextSelected).not.toHaveBeenCalled();
        expect(onHighlightActivated).toHaveBeenCalledTimes(1);
        const activation = onHighlightActivated.mock.calls[0][0] as ReaderTextSelection;
        expect(activation).toMatchObject({
            annotationId: "a1",
            cfi: "epubcfi(/6/2!/4/2)",
            text: "hello",
            position: { x: 137.5, y: 80, height: 24 },
        });
        engine.destroy();
    });
```

Update the hook transient test in the same file for the temporary explicit-payload signature:

```tsx
        const payload: ReaderTextSelection = {
            cfi: "epubcfi(/6/2!/4/2)",
            text: "hello",
            position: { x: 150, y: 90, height: 24 },
            frameOrigin: { left: 100, top: 50 },
            viewScale: 2,
        };
        act(() => latest!.handleTextSelected(payload));
        expect(latest!.showColorPicker).toBe(true);
        expect(latest!.colorPickerPosition).toEqual(payload.position);
```

And add `activeTool: "none"` to the hook params in that test.

Create `tests/reflow-selection-intents.test.tsx`:

```tsx
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { FoliateSelectionController } from "../src/features/reader/engines/foliate-selection";

describe("reflow selection intents", () => {
    afterEach(() => {
        document.body.innerHTML = "";
        vi.restoreAllMocks();
    });

    it("reports an explicit payload for a settled selection and clears on collapse message", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const win = Object.assign(new EventTarget(), {
            matchMedia: () => ({ matches: false }),
            frameElement: { getBoundingClientRect: () => new DOMRect(100, 50, 400, 600) },
        });
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        const range = {
            startContainer: { ownerDocument: doc },
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const view = { renderer: { getContents: () => [{ index: 0, doc }] } };
        const onSelectionCleared = vi.fn();
        const controller = new FoliateSelectionController({
            getView: () => view,
            getBook: () => ({}),
            getViewScale: () => 2,
            getCFIFromRange: () => "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
            onSelectionCleared,
        });
        const callback = vi.fn();
        controller.setupIframeSelectionListener(callback);

        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: {
                type: "foliate-selection",
                sectionIndex: 0,
                text: "hello",
                clientX: 20,
                clientY: 30,
                rect: { left: 10, top: 15, width: 40, height: 18 },
            },
        }));

        expect(callback).toHaveBeenCalledTimes(1);
        const payload = callback.mock.calls[0][0];
        expect(payload).toMatchObject({
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "hello",
            frameOrigin: { left: 100, top: 50 },
            viewScale: 2,
            position: { x: 150, y: 90, height: 24 },
        });

        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection-cleared", sectionIndex: 0 },
        }));
        expect(onSelectionCleared).toHaveBeenCalledTimes(1);
        controller.destroy();
    });

    it("keeps iframe context-menu suppression in the attached selection listener", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const win = Object.assign(new EventTarget(), {
            matchMedia: () => ({ matches: false }),
        });
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        const iframe = {
            contentDocument: doc,
            contentWindow: win,
            getBoundingClientRect: () => new DOMRect(0, 0, 400, 600),
        } as unknown as HTMLIFrameElement;
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: () => "cfi",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        (controller as any).attachSelectionListenersToIframe(iframe, 0, vi.fn());
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        doc.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        controller.destroy();
    });
});
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```powershell
pnpm test tests/reflow-coordinate-consumers.test.tsx tests/reflow-selection-intents.test.tsx
```

Expected: FAIL because callbacks still use positional arguments and `show-annotation` reuses `onTextSelected`.

- [ ] **Step 3: Update FoliateSelectionController to emit explicit payloads**

In `src/features/reader/engines/foliate-selection.ts`, import:

```ts
import {
    createReaderTextSelection,
    type ReaderTextSelection,
} from "../lib/selection-payload";
```

Add to `FoliateSelectionHost`:

```ts
    onSelectionCleared?: () => void;
```

Change both callback signatures in `setupIframeSelectionListener` and `attachSelectionListenersToIframe` to:

```ts
    callback: (selection: ReaderTextSelection) => void,
```

In the `postMessageHandler` `foliate-selection` branch, replace the try/catch callback block with:

```ts
                                if (cfi) {
                                    try {
                                        const cloned = typeof range.cloneRange === "function" ? range.cloneRange() : range;
                                        const selection = createReaderTextSelection({
                                            cfi,
                                            text,
                                            anchor: cloned,
                                            viewScale: this.host.getViewScale?.() ?? 1,
                                        });
                                        if (selection) callback(selection);
                                    } catch {
                                        const scale = normalizeViewScale(this.host.getViewScale?.() ?? 1);
                                        const localX = clientX || (rect?.left + rect?.width / 2) || 0;
                                        const localY = clientY || rect?.top || 0;
                                        const syntheticEvent = new MouseEvent("mouseup", {
                                            clientX: frameRect ? frameRect.left + localX * scale : localX,
                                            clientY: frameRect ? frameRect.top + localY * scale : localY,
                                            bubbles: true,
                                        });
                                        const selection = createReaderTextSelection({
                                            cfi,
                                            text,
                                            anchor: syntheticEvent,
                                            viewScale: scale,
                                        });
                                        if (selection) callback(selection);
                                    }
                                }
```

Add the cleared-message branch beside `foliate-tap`:

```ts
                } else if (event.data?.type === "foliate-selection-cleared") {
                    this.host.onSelectionCleared?.();
                } else if (event.data?.type === "foliate-tap") {
```

In `scheduleSelectionCapture`, replace the collapsed/empty returns so a previously captured selection clears once:

```ts
                        const selection = doc.getSelection();
                        if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
                            if (lastSelectionKey) {
                                lastSelectionKey = "";
                                this.host.onSelectionCleared?.();
                            }
                            return;
                        }

                        const text = selection.toString().trim();
                        if (!text) {
                            if (lastSelectionKey) {
                                lastSelectionKey = "";
                                this.host.onSelectionCleared?.();
                            }
                            return;
                        }
```

In `scheduleSelectionCapture`, replace the block from `lastSelectionCapturedAt = Date.now();` through the `try { callback(...); } catch { ... }` fallback with:

```ts
                        const payload = createReaderTextSelection({
                            cfi,
                            text,
                            anchor: typeof range.cloneRange === "function" ? range.cloneRange() : range,
                            viewScale: this.host.getViewScale?.() ?? 1,
                        });
                        if (!payload) return;
                        lastSelectionCapturedAt = Date.now();
                        this.host.setSelectionNavLockUntil(Date.now() + 2000);
                        try {
                            callback(payload);
                        } catch {
                            const rect = range.getBoundingClientRect();
                            const point = getEventPoint(event) ?? {
                                x: rect.left + rect.width / 2,
                                y: rect.top,
                            };
                            const scale = normalizeViewScale(this.host.getViewScale?.() ?? 1);
                            const iframeRect = iframe.getBoundingClientRect();
                            const syntheticEvent = new MouseEvent("mouseup", {
                                clientX: iframeRect.left + point.x * scale,
                                clientY: iframeRect.top + point.y * scale,
                                bubbles: true,
                            });
                            const fallback = createReaderTextSelection({
                                cfi,
                                text,
                                anchor: syntheticEvent,
                                viewScale: scale,
                            });
                            if (fallback) callback(fallback);
                        }
```

In `injectSelectionScript`, replace the collapsed/empty early return in `postSelection` with:

```js
                    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
                        if (lastSelection) {
                            window.parent.postMessage({
                                type: 'foliate-selection-cleared',
                                sectionIndex: ${index},
                            }, '*');
                        }
                        lastSelection = '';
                        return false;
                    }

                    var text = selection.toString().trim();
                    if (!text) {
                        if (lastSelection) {
                            window.parent.postMessage({
                                type: 'foliate-selection-cleared',
                                sectionIndex: ${index},
                            }, '*');
                        }
                        lastSelection = '';
                        return false;
                    }

                    if (text === lastSelection) {
                        return false;
                    }
```

- [ ] **Step 4: Update FoliateEngine options and show-annotation**

In `src/features/reader/engines/foliate-engine.ts`, import:

```ts
import {
    createReaderTextSelection,
    type ReaderTextSelection,
} from '../lib/selection-payload';
```

Update `FoliateEngineOptions`:

```ts
    onTextSelected?: (selection: ReaderTextSelection) => void;
    onTextSelectionCleared?: () => void;
    onHighlightActivated?: (selection: ReaderTextSelection) => void;
```

In the `FoliateSelectionController` constructor host add:

```ts
            onSelectionCleared: () => this.options.onTextSelectionCleared?.(),
```

Replace the `show-annotation` handler body with:

```ts
        this.view.addEventListener('show-annotation', (e: any) => {
            const { value, range } = e.detail;

            let annotation = this.annotationLocations.get(value);
            if (!annotation) {
                annotation = Array.from(this.annotations.values())
                    .find(a => a.location === value);
                if (annotation) {
                    this.annotationLocations.set(value, annotation);
                }
            }

            if (!annotation && value) {
                annotation = Array.from(this.annotations.values())
                    .find(a => a.location && value.startsWith(a.location));
            }

            if (!annotation || !this.options.onHighlightActivated) {
                return;
            }

            this._lastAnnotationActivatedAt = Date.now();
            const points = range && typeof range.getBoundingClientRect === 'function'
                ? range
                : (range && typeof range.cloneRange === 'function' ? range.cloneRange() : undefined);
            let selection = points
                ? createReaderTextSelection({
                    cfi: annotation.location,
                    text: annotation.selectedText || '',
                    anchor: points,
                    annotationId: annotation.id,
                    viewScale: this.getViewScale(),
                })
                : null;

            if (!selection) {
                const rect = range?.getBoundingClientRect?.();
                const rangeDoc = range?.startContainer?.ownerDocument;
                const frameElement = rangeDoc?.defaultView?.frameElement;
                const frameRect = frameElement && typeof frameElement.getBoundingClientRect === 'function'
                    ? frameElement.getBoundingClientRect()
                    : null;
                const visualRect = rect
                    ? baseRectToVisualRect(
                        { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                        { left: frameRect?.left ?? 0, top: frameRect?.top ?? 0 },
                        this.getViewScale(),
                    )
                    : null;
                const syntheticEvent = new MouseEvent('click', {
                    clientX: visualRect ? visualRect.left + visualRect.width / 2 : window.innerWidth / 2,
                    clientY: visualRect ? visualRect.top : window.innerHeight / 2,
                    bubbles: true,
                });
                selection = createReaderTextSelection({
                    cfi: annotation.location,
                    text: annotation.selectedText || '',
                    anchor: syntheticEvent,
                    annotationId: annotation.id,
                    viewScale: this.getViewScale(),
                });
            }

            if (selection) {
                this.options.onHighlightActivated(selection);
            }
        });
```

Update the public method signature near the tail of `foliate-engine.ts`:

```ts
    setupIframeSelectionListener(callback: (selection: ReaderTextSelection) => void): void {
        this.selectionController.setupIframeSelectionListener(callback);
    }
```

- [ ] **Step 5: Update useDocumentReader and ReaderViewport callback plumbing**

In `src/features/reader/hooks/useDocumentReader.ts`, import `type { ReaderTextSelection } from "../lib/selection-payload";` and update options:

```ts
    onTextSelected?: (selection: ReaderTextSelection) => void;
    onTextSelectionCleared?: () => void;
    onHighlightActivated?: (selection: ReaderTextSelection) => void;
```

In the `new FoliateEngine({ ... })` call use latest-option wrappers so the engine never retains a stale first-render callback:

```ts
            onTextSelected: (selection) => callbacksRef.current.onTextSelected?.(selection),
            onTextSelectionCleared: () => callbacksRef.current.onTextSelectionCleared?.(),
            onHighlightActivated: (selection) => callbacksRef.current.onHighlightActivated?.(selection),
```

In `src/features/reader/components/ReaderViewport.tsx`, import `type { ReaderTextSelection } from "../lib/selection-payload";` and update props:

```tsx
    onTextSelected?: (selection: ReaderTextSelection) => void;
    onTextSelectionCleared?: () => void;
    onHighlightActivated?: (selection: ReaderTextSelection) => void;
```

Destructure the new props beside `onTextSelected` and pass them straight into `useDocumentReader`:

```tsx
        onTextSelected,
        onTextSelectionCleared,
        onHighlightActivated,
```

- [ ] **Step 6: Update hook signatures for explicit payloads (temporary popup behavior remains until Task 8/9)**

In `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`, import:

```ts
import type { ReaderTextSelection, SelectionPosition } from "../lib/selection-payload";
import type { ReaderAnnotationTool } from "./useReaderAnnotationController";
```

Add `activeTool: ReaderAnnotationTool;` to `UseReaderAnnotationsAndDictionaryParams` and destructuring.

Replace `handleTextSelected` body with an explicit-payload version that still opens `HighlightPopover` for new selections until Task 8/9:

```ts
    const openHighlightPopover = useCallback((annotation: Annotation, position: SelectionPosition) => {
        setActiveAnnotation(annotation);
        setEditingHighlightId(annotation.id);
        setSelectedCfi(annotation.location);
        setSelectedText(annotation.selectedText || "");
        setColorPickerPosition(position);
        setColorPickerMode("actions");
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setShowColorPicker(true);
    }, []);

    const handleTextSelected = useCallback((selection: ReaderTextSelection) => {
        const cfi = selection.cfi;
        const text = selection.text.trim();
        debug("[Reader] Text selected:", { cfi: cfi.substring(0, 50), text: text.substring(0, 50) });
        if (!cfi || !text) return;

        const freshAnnotations = activeDocId ? getBookAnnotations(activeDocId) : [];
        const existingAnnotation = findAnnotationForSelection(freshAnnotations, cfi, text);
        if (existingAnnotation) {
            openHighlightPopover(existingAnnotation, selection.position);
            return;
        }

        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedCfi(cfi);
        setSelectedText(text);
        setColorPickerPosition(selection.position);
        setColorPickerMode("actions");
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setShowColorPicker(true);
    }, [activeDocId, debug, getBookAnnotations, openHighlightPopover]);

    const handleHighlightActivated = useCallback((selection: ReaderTextSelection) => {
        if (activeTool === "pen" || activeTool === "eraser") return;
        if (!activeDocId) return;
        const existing = (selection.annotationId
            ? getBookAnnotations(activeDocId).find((annotation) => annotation.id === selection.annotationId)
            : undefined)
            ?? findAnnotationForSelection(getBookAnnotations(activeDocId), selection.cfi, selection.text);
        if (!existing || !isTextAnnotation(existing)) return;
        openHighlightPopover(existing, selection.position);
    }, [activeDocId, activeTool, getBookAnnotations, openHighlightPopover]);
```

Remove the old `resolvePickerPosition` local helper and the old positional parameter handling. Keep the rest of the hook unchanged for now and return `handleHighlightActivated` alongside `handleTextSelected`.

- [ ] **Step 7: Wire Reader intents**

In `src/features/reader/Reader.tsx`:

- Add `activeTool: annotationController.activeTool` to the `useReaderAnnotationsAndDictionary` params.
- Destructure `handleHighlightActivated`.
- Pass to `ReaderViewport`:

```tsx
                        onTextSelected={handleTextSelected}
                        onHighlightActivated={handleHighlightActivated}
```

- [ ] **Step 8: Run tests and typecheck**

Run:

```powershell
pnpm test tests/reflow-coordinate-consumers.test.tsx tests/reflow-selection-intents.test.tsx
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 9: Commit**

```powershell
git add src/features/reader/engines/foliate-selection.ts src/features/reader/engines/foliate-engine.ts src/features/reader/hooks/useDocumentReader.ts src/features/reader/components/ReaderViewport.tsx src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts src/features/reader/Reader.tsx tests/reflow-coordinate-consumers.test.tsx tests/reflow-selection-intents.test.tsx
git commit -s -m "refactor(reader): split selection and highlight activation intents"
```

## Task 8: Direct reflow Highlighter creation and explicit-payload merge

**Files:**
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`
- Modify: `src/features/reader/Reader.tsx`
- Test: `tests/reflow-highlight-tool.test.tsx`

- [ ] **Step 1: Create the hook test harness and failing Highlighter tests**

Create `tests/reflow-highlight-tool.test.tsx`:

```tsx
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
): ReaderTextSelection => ({
    cfi,
    text,
    position,
    frameOrigin: { left: 100, top: 50 },
    viewScale: 2,
});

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
    const readerHandle = {
        getViewScale: () => 2,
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

    function Harness() {
        const [annotations, setAnnotations] = useState<Annotation[]>(() => [...currentAnnotations]);
        latest = useReaderAnnotationsAndDictionary({
            activeTool: options.activeTool ?? "none",
            highlightColor: options.highlightColor,
            activeDocId: "book",
            readerRef: { current: readerHandle } as unknown as UseReaderAnnotationsAndDictionaryParams["readerRef"],
            annotations,
            setAnnotations,
            annotationsById: new Map(annotations.map((annotation) => [annotation.id, annotation])),
            bookmarkByLocation: new Map(),
            location: null,
            isPdfFormat: false,
            pdfAnnotationMode: "none",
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
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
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
        await act(async () => {
            await harness.latest.handleTextSelected(adjacent);
        });
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
        expect(harness.updated).toHaveLength(1);
        expect(harness.updated[0].id).toBe("hl-1");
        expect(harness.updated[0].updates.location).toContain("/1:22");
        expect(harness.updated[0].updates.selectedText).toBe("snapshot selection text");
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
});
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```powershell
pnpm test tests/reflow-highlight-tool.test.tsx
```

Expected: FAIL because Highlighter still opens the popup and merge reads `selectedCfi`/`selectedText` state.

- [ ] **Step 3: Add explicit creation/merge helpers to the hook**

In `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`:

- Add `highlightColor?: HighlightColor;` to params and destructuring.
- Import `useRef` from React.
- Add state/refs beside the existing state:

```ts
    const lastHighlightCreationRef = useRef<{ key: string; at: number } | null>(null);
    const activeHighlightColor = highlightColor ?? "yellow";
```

Replace `mergeSelectionIntoHighlights` with an explicit-selection signature and body:

```ts
    const mergeSelectionIntoHighlights = useCallback(async (
        selection: Pick<ReaderTextSelection, "cfi" | "text">,
        color: HighlightColor,
        noteContent?: string,
    ): Promise<Annotation | null> => {
        if (!activeDocId || !selection.cfi) return null;
        const targets = findMergeTargets(getBookAnnotations(activeDocId), selection.cfi);
        if (targets.length === 0) return null;
        const locationUri = unionCfis([selection.cfi, ...targets.map(t => t.location)]);
        if (!locationUri) return null;

        const ordered = [...targets].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
        const base = ordered[0];
        const rest = ordered.slice(1);

        const resolvedText = await readerRef.current?.resolveCfiText?.(locationUri);
        const text = resolvedText
            || [selection.text, ...targets.map(t => t.selectedText ?? "")]
                .reduce((longest, current) => current.length > longest.length ? current : longest, "");
        const notes = [...new Set([...targets.map(t => t.noteContent), noteContent]
            .filter((note): note is string => Boolean(note?.trim())))];
        const mergedNote = notes.length > 0 ? notes.join("\n\n") : undefined;

        const updated: Annotation = {
            ...base,
            location: locationUri,
            selectedText: text,
            color,
            type: mergedNote ? "note" : "highlight",
            noteContent: mergedNote,
            updatedAt: new Date(),
        };

        try {
            for (const other of rest) {
                await readerRef.current?.removeHighlight?.(other.id);
                removeAnnotation(other.id);
            }
            await readerRef.current?.removeHighlight?.(base.id);
            updateAnnotation(base.id, {
                location: locationUri,
                selectedText: text,
                color,
                type: updated.type,
                noteContent: mergedNote,
            });
            const removed = new Set(rest.map(r => r.id));
            setAnnotations(prev => prev
                .filter(a => !removed.has(a.id))
                .map(a => a.id === base.id ? updated : a));
            await readerRef.current?.addAnnotation?.(updated);
        } catch {
            return null;
        }
        return updated;
    }, [activeDocId, getBookAnnotations, readerRef, removeAnnotation, setAnnotations, updateAnnotation]);
```

Add the shared creation helper after it:

```ts
    const createHighlightForSelection = useCallback(async (
        selection: Pick<ReaderTextSelection, "cfi" | "text">,
        color: HighlightColor,
        noteContent?: string,
    ): Promise<Annotation | null> => {
        if (!activeDocId) return null;
        const merged = await mergeSelectionIntoHighlights(selection, color, noteContent);
        if (merged) return merged;

        try {
            const annotation = await readerRef.current?.addHighlight?.(selection.cfi, selection.text, color);
            if (!annotation) return null;
            const chapterInfo = getCurrentChapterInfo();
            const annotationWithBookId: Annotation = {
                ...annotation,
                bookId: activeDocId,
                referenceId: annotation.referenceId || activeDocId,
                chapterTitle: annotation.chapterTitle || chapterInfo.chapterTitle,
                chapterIndex: annotation.chapterIndex ?? chapterInfo.chapterIndex,
            };
            addAnnotation(annotationWithBookId);
            setAnnotations(prev => [...prev, annotationWithBookId]);
            lastCreatedHighlightRef.current = {
                annotationId: annotationWithBookId.id,
                text: selection.text,
                cfi: selection.cfi,
                sectionIndex: extractSectionIndex(selection.cfi) ?? -1,
                timestamp: Date.now(),
            };
            return annotationWithBookId;
        } catch {
            return null;
        }
    }, [
        activeDocId,
        addAnnotation,
        getCurrentChapterInfo,
        lastCreatedHighlightRef,
        mergeSelectionIntoHighlights,
        readerRef,
        setAnnotations,
    ]);
```

Update existing calls to `mergeSelectionIntoHighlights` in `handleColorSelect` and `handleSaveNote` to pass explicit selections:

```ts
        const merged = await mergeSelectionIntoHighlights({ cfi: selectedCfi, text: selectedText }, color);
```

```ts
            const merged = await mergeSelectionIntoHighlights({ cfi: selectedCfi, text: selectedText }, pendingHighlightColor ?? "yellow", noteContent);
```

In `handleColorSelect`'s new-highlight branch, replace the inline add/merge block with:

```ts
        await createHighlightForSelection({ cfi: selectedCfi, text: selectedText }, color);
```

Add `createHighlightForSelection` to `handleColorSelect`'s dependency array; keep `mergeSelectionIntoHighlights` in `handleSaveNote`'s dependency array because that function still calls it.

Replace the entire `handleTextSelected` callback with this version (the non-Highlighter branch still opens the popup until Task 9):

```ts
    const handleTextSelected = useCallback(async (selection: ReaderTextSelection) => {
        const cfi = selection.cfi;
        const text = selection.text.trim();
        debug("[Reader] Text selected:", { cfi: cfi.substring(0, 50), text: text.substring(0, 50) });
        if (!cfi || !text) return;

        if (activeTool === "highlight") {
            if (!activeDocId) return;
            const now = Date.now();
            const key = `${cfi}::${text}`;
            const last = lastHighlightCreationRef.current;
            if (last && last.key === key && now - last.at < 500) return;

            const freshAnnotations = getBookAnnotations(activeDocId);
            const existingAnnotation = findAnnotationForSelection(freshAnnotations, cfi, text);
            if (existingAnnotation) {
                openHighlightPopover(existingAnnotation, selection.position);
                readerRef.current?.clearSelection?.();
                return;
            }

            lastHighlightCreationRef.current = { key, at: now };
            const created = await createHighlightForSelection(
                { cfi, text },
                activeHighlightColor,
            );
            if (!created && lastHighlightCreationRef.current?.key === key) {
                lastHighlightCreationRef.current = null;
            }
            setShowColorPicker(false);
            setColorPickerMode("actions");
            setEditingHighlightId(null);
            setActiveAnnotation(null);
            setSelectedText("");
            setSelectedCfi("");
            readerRef.current?.clearSelection?.();
            return;
        }

        if (activeTool === "pen" || activeTool === "eraser") return;

        const freshAnnotations = activeDocId ? getBookAnnotations(activeDocId) : [];
        const existingAnnotation = findAnnotationForSelection(freshAnnotations, cfi, text);
        if (existingAnnotation) {
            openHighlightPopover(existingAnnotation, selection.position);
            return;
        }

        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedCfi(cfi);
        setSelectedText(text);
        setColorPickerPosition(selection.position);
        setColorPickerMode("actions");
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setShowColorPicker(true);
    }, [
        activeDocId,
        activeHighlightColor,
        activeTool,
        createHighlightForSelection,
        debug,
        getBookAnnotations,
        openHighlightPopover,
        readerRef,
    ]);
```

- [ ] **Step 4: Pass the highlight preference into the hook**

In `src/features/reader/Reader.tsx`, add to the `useReaderAnnotationsAndDictionary` call:

```tsx
        highlightColor,
```

- [ ] **Step 5: Run tests and typecheck**

Run:

```powershell
pnpm test tests/reflow-highlight-tool.test.tsx tests/reflow-coordinate-consumers.test.tsx
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 6: Commit**

```powershell
git add src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts src/features/reader/Reader.tsx tests/reflow-highlight-tool.test.tsx
git commit -s -m "feat(reader): create reflow highlights directly from Highlighter selections"
```

## Task 9: Ordinary reflow selection bubble and origin-specific dictionary dismiss

**Files:**
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`
- Modify: `src/features/reader/components/highlights/HighlightPopover.tsx`
- Modify: `src/features/reader/Reader.tsx`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Test: `tests/reflow-highlight-tool.test.tsx`
- Test: `tests/reflow-coordinate-consumers.test.tsx`
- Test: `tests/highlight-note-editing.test.tsx`

- [ ] **Step 1: Add failing ordinary-selection and dictionary tests**

Append these tests to the `describe("reflow Highlighter", ...)` block in `tests/reflow-highlight-tool.test.tsx`:

```tsx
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
        const writeText = vi.fn(async () => {});
        Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: { writeText },
        });
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
        });
        act(() => harness.latest.handleReflowCopy());
        expect(writeText).toHaveBeenCalledWith("hello");
        expect(harness.latest.reflowSelection).toBeNull();
        expect(harness.readerHandle.clearSelection).toHaveBeenCalled();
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
            await act(async () => {
                await suppressed.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
            });
            expect(suppressed.latest.reflowSelection).toBeNull();
            expect(suppressed.latest.showColorPicker).toBe(false);
            expect(suppressed.readerHandle.addHighlight).not.toHaveBeenCalled();
            suppressed.unmount();
        }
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
```

Update the transient overlay test in `tests/reflow-coordinate-consumers.test.tsx` to expect the bubble instead of color picker:

```tsx
        act(() => latest!.handleTextSelected(payload));
        expect(latest!.reflowSelection).toMatchObject({ text: "hello", position: payload.position });
        expect(latest!.showColorPicker).toBe(false);
```

After dispatching `modu-reader-stage-transform`, also assert `latest!.reflowSelection` is null.

Add a dictionary close-button test to `tests/highlight-note-editing.test.tsx`:

```tsx
        it("shows Back and Close in the dictionary view and routes both", () => {
            vi.useFakeTimers();
            try {
                const onBack = vi.fn();
                const onClose = vi.fn();
                act(() => {
                    root?.render(
                        <HighlightPopover
                            isOpen={true}
                            position={{ x: 100, y: 100 }}
                            onSelectColor={vi.fn()}
                            onAddNote={vi.fn()}
                            onBookmark={() => {}}
                            onClose={onClose}
                            dictionary={{
                                term: "word",
                                loading: false,
                                saved: false,
                                onSave: vi.fn(),
                                onBack,
                                result: null,
                            }}
                        />,
                    );
                });
                const back = Array.from(document.body.querySelectorAll("button")).find((btn) => btn.textContent?.includes("Back"));
                const close = document.body.querySelector<HTMLButtonElement>('button[aria-label="Close dictionary"]');
                expect(back).toBeTruthy();
                expect(close).toBeTruthy();
                act(() => back?.click());
                expect(onBack).toHaveBeenCalledTimes(1);
                act(() => close?.click());
                act(() => { vi.advanceTimersByTime(200); });
                expect(onClose).toHaveBeenCalledTimes(1);
            } finally {
                vi.useRealTimers();
            }
        });
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```powershell
pnpm test tests/reflow-highlight-tool.test.tsx tests/reflow-coordinate-consumers.test.tsx tests/highlight-note-editing.test.tsx
```

Expected: FAIL because ordinary selections still open `HighlightPopover`, no bubble state exists, and the dictionary view has no Close button.

- [ ] **Step 3: Add the dictionary Close control**

In `src/features/reader/components/highlights/HighlightPopover.tsx`, add `X` to the lucide import:

```tsx
import { Check, Copy, ArrowLeft, BookOpen, NotebookPen, X } from 'lucide-react';
```

Replace the dictionary header block:

```tsx
                        <div className="mb-3 border-b border-[var(--color-border)] px-1 pb-2">
                            <p className="text-xs text-[color:var(--color-text-secondary)]">
                                Dictionary
                            </p>
                            {dictionary.term ? (
                                <p className="truncate text-sm text-[color:var(--color-text-primary)]">
                                    {dictionary.term}
                                </p>
                            ) : null}
                        </div>
```

with:

```tsx
                        <div className="mb-3 flex items-start justify-between gap-2 border-b border-[var(--color-border)] px-1 pb-2">
                            <div className="min-w-0">
                                <p className="text-xs text-[color:var(--color-text-secondary)]">
                                    Dictionary
                                </p>
                                {dictionary.term ? (
                                    <p className="truncate text-sm text-[color:var(--color-text-primary)]">
                                        {dictionary.term}
                                    </p>
                                ) : null}
                            </div>
                            <button
                                type="button"
                                onClick={handleClose}
                                aria-label="Close dictionary"
                                title="Close"
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center border border-[var(--color-border)] text-[color:var(--color-text-secondary)] transition-[background-color,border-color,color] duration-200 ease-out hover:border-[color:var(--color-accent)] hover:text-[color:var(--color-accent)]"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
```

- [ ] **Step 4: Add bubble state and dictionary origin to the hook**

In `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`:

Import `DictionaryOrigin` and `isSelectionWithinBubbleLimit`:

```ts
import {
    isSelectionWithinBubbleLimit,
    type DictionaryOrigin,
    type ReaderTextSelection,
    type SelectionPosition,
} from "../lib/selection-payload";
```

Add state:

```ts
    const [reflowSelection, setReflowSelection] = useState<ReaderTextSelection | null>(null);
    const [dictionaryOrigin, setDictionaryOrigin] = useState<DictionaryOrigin>("existing-highlight");
```

Update `openHighlightPopover` to reset the bubble and origin:

```ts
    const openHighlightPopover = useCallback((annotation: Annotation, position: SelectionPosition) => {
        setReflowSelection(null);
        setActiveAnnotation(annotation);
        setEditingHighlightId(annotation.id);
        setSelectedCfi(annotation.location);
        setSelectedText(annotation.selectedText || "");
        setColorPickerPosition(position);
        setColorPickerMode("actions");
        setDictionaryOrigin("existing-highlight");
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setShowColorPicker(true);
    }, []);
```

Add the shared close helper before `handleLookupWord` (and remove the old `closeDictionaryPicker`):

```ts
    const closeHighlightPopover = useCallback(() => {
        setShowColorPicker(false);
        setColorPickerMode("actions");
        setDictionaryOrigin("existing-highlight");
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedText("");
        setSelectedCfi("");
        setPendingHighlightColor(null);
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setReflowSelection(null);
        readerRef.current?.clearSelection?.();
    }, [readerRef]);

    const clearReflowSelection = useCallback(() => {
        setReflowSelection(null);
    }, []);
```

Update `handleLookupWord` to accept origin and clear the bubble:

```ts
    const handleLookupWord = useCallback(async (word: string, origin: DictionaryOrigin = "existing-highlight") => {
        const term = word.trim();
        if (!term) return;

        readerRef.current?.clearSelection?.();
        if (typeof window !== "undefined") {
            window.getSelection?.()?.removeAllRanges?.();
        }

        setReflowSelection(null);
        setDictionaryOrigin(origin);
        setColorPickerMode("dictionary");
        setShowColorPicker(true);
        setDictionaryLookupTerm(term);
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupSaved(false);
        setDictionaryLookupLoading(true);

        try {
            const result = await lookupTerm(term, "en");
            setDictionaryLookupResult(result);
            if (!result) {
                if (installedDictionaryCount === 0) {
                    setDictionaryLookupError(
                        "No dictionaries installed. Download one from Settings > Dictionary to look up words offline.",
                    );
                } else {
                    setDictionaryLookupError("No dictionary result found for this selection.");
                }
            }
        } catch {
            setDictionaryLookupError("Dictionary lookup failed. Install a dictionary in Settings > Dictionary.");
        } finally {
            setDictionaryLookupLoading(false);
        }
    }, [installedDictionaryCount, lookupTerm, readerRef]);
```

Replace `handleDefineSelection`:

```ts
    const handleDefineSelection = useCallback(() => {
        const word = activeAnnotation?.selectedText || selectedText;
        if (!word.trim()) return;
        void handleLookupWord(word, "existing-highlight");
    }, [activeAnnotation?.selectedText, selectedText, handleLookupWord]);
```

Add clipboard/copy and reflow handlers near the PDF handlers:

```ts
    const copySelectionText = useCallback((text: string) => {
        void navigator.clipboard?.writeText(text).then(
            () => toast.success("Copied"),
            () => toast.error("Could not copy"),
        );
    }, []);
```

```ts
    const handlePdfDefine = useCallback(() => {
        if (!pdfSelection) return;
        const selection = pdfSelection;
        setColorPickerPosition(selection.position);
        clearPdfSelection();
        void handleLookupWord(selection.text, "selection-bubble");
    }, [pdfSelection, clearPdfSelection, handleLookupWord]);

    const handlePdfCopy = useCallback(() => {
        if (!pdfSelection) return;
        const text = pdfSelection.text;
        clearPdfSelection();
        copySelectionText(text);
    }, [pdfSelection, clearPdfSelection, copySelectionText]);

    const handleReflowDefine = useCallback(() => {
        if (!reflowSelection) return;
        const selection = reflowSelection;
        setReflowSelection(null);
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedCfi("");
        setSelectedText("");
        setColorPickerPosition(selection.position);
        readerRef.current?.clearSelection?.();
        void handleLookupWord(selection.text, "selection-bubble");
    }, [reflowSelection, handleLookupWord, readerRef]);

    const handleReflowCopy = useCallback(() => {
        if (!reflowSelection) return;
        const text = reflowSelection.text;
        setReflowSelection(null);
        copySelectionText(text);
        readerRef.current?.clearSelection?.();
    }, [reflowSelection, copySelectionText, readerRef]);
```

Replace `handleTextSelected` with this final version:

```ts
    const handleTextSelected = useCallback(async (selection: ReaderTextSelection) => {
        const cfi = selection.cfi;
        const text = selection.text.trim();
        debug("[Reader] Text selected:", { cfi: cfi.substring(0, 50), text: text.substring(0, 50) });
        if (!cfi || !text) return;

        if (activeTool === "highlight") {
            if (!activeDocId) return;
            const now = Date.now();
            const key = `${cfi}::${text}`;
            const last = lastHighlightCreationRef.current;
            if (last && last.key === key && now - last.at < 500) return;

            const freshAnnotations = getBookAnnotations(activeDocId);
            const existingAnnotation = findAnnotationForSelection(freshAnnotations, cfi, text);
            if (existingAnnotation) {
                openHighlightPopover(existingAnnotation, selection.position);
                readerRef.current?.clearSelection?.();
                return;
            }

            lastHighlightCreationRef.current = { key, at: now };
            const created = await createHighlightForSelection(
                { cfi, text },
                activeHighlightColor,
            );
            if (!created && lastHighlightCreationRef.current?.key === key) {
                lastHighlightCreationRef.current = null;
            }
            setShowColorPicker(false);
            setColorPickerMode("actions");
            setEditingHighlightId(null);
            setActiveAnnotation(null);
            setSelectedText("");
            setSelectedCfi("");
            readerRef.current?.clearSelection?.();
            return;
        }

        if (activeTool === "pen" || activeTool === "eraser") return;

        if (!isSelectionWithinBubbleLimit(text)) {
            setReflowSelection(null);
            return;
        }

        setShowColorPicker(false);
        setColorPickerMode("actions");
        setDictionaryOrigin("existing-highlight");
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedText("");
        setSelectedCfi("");
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setReflowSelection({ ...selection, text });
    }, [
        activeDocId,
        activeHighlightColor,
        activeTool,
        createHighlightForSelection,
        debug,
        getBookAnnotations,
        openHighlightPopover,
        readerRef,
    ]);
```

Simplify `handleColorSelect` so recolor only edits an existing highlight:

```ts
    const handleColorSelect = useCallback(async (color: HighlightColor) => {
        if (!selectedCfi || !activeDocId || !editingHighlightId) return;

        const freshAnnotations = getBookAnnotations(activeDocId);
        const existingAnnotation = resolveEditableTextAnnotation(
            editingHighlightId,
            annotationsById,
            freshAnnotations,
        );
        if (!existingAnnotation) return;

        updateAnnotation(editingHighlightId, { color });
        setAnnotations(prev => prev.map(a =>
            a.id === editingHighlightId ? { ...a, color, updatedAt: new Date() } : a
        ));

        try {
            await readerRef.current?.removeHighlight?.(editingHighlightId);
            const updatedAnnotation: Annotation = { ...existingAnnotation, color, updatedAt: new Date() };
            await readerRef.current?.addAnnotation?.(updatedAnnotation);
            debug("[Reader] Updated existing highlight color:", editingHighlightId, color);
        } catch {
        }

        closeHighlightPopover();
    }, [selectedCfi, activeDocId, editingHighlightId, getBookAnnotations, annotationsById, updateAnnotation, setAnnotations, readerRef, debug, closeHighlightPopover]);
```

Add `handleCopySelectedHighlight`:

```ts
    const handleCopySelectedHighlight = useCallback(() => {
        const text = activeAnnotation?.selectedText || selectedText;
        if (text) copySelectionText(text);
        closeHighlightPopover();
    }, [activeAnnotation?.selectedText, selectedText, copySelectionText, closeHighlightPopover]);
```

Move the `modu-reader-stage-transform` effect below the `usePdfTextSelection` declaration and make it reset both bubbles and the origin:

```ts
    useEffect(() => {
        if (typeof window === "undefined") return;
        const closeTransient = () => {
            setShowColorPicker(false);
            setColorPickerMode("actions");
            setDictionaryOrigin("existing-highlight");
            setShowNoteEditor(false);
            setEditingHighlightId(null);
            setActiveAnnotation(null);
            setPendingHighlightColor(null);
            setEditingNote("");
            setDictionaryLookupTerm("");
            setDictionaryLookupResult(null);
            setDictionaryLookupError(null);
            setDictionaryLookupLoading(false);
            setDictionaryLookupSaved(false);
            setReflowSelection(null);
            clearPdfSelection();
        };
        window.addEventListener("modu-reader-stage-transform", closeTransient);
        return () => window.removeEventListener("modu-reader-stage-transform", closeTransient);
    }, [clearPdfSelection]);

    useEffect(() => {
        setReflowSelection(null);
    }, [activeTool]);
```

Replace `dictionaryView` with origin-specific Back:

```ts
    const dictionaryView = useMemo(() => ({
        term: dictionaryLookupTerm,
        result: dictionaryLookupResult,
        loading: dictionaryLookupLoading,
        error: dictionaryLookupError,
        saved: dictionaryLookupSaved,
        canSaveToVocabulary: vocabularyEnabled,
        saveDisabledMessage: "Enable Vocabulary Builder in Settings to save terms.",
        onSave: handleSaveDictionaryResult,
        onLookupTerm: (term: string) => { void handleLookupWord(term, dictionaryOrigin); },
        onBack: dictionaryOrigin === "selection-bubble"
            ? closeHighlightPopover
            : () => setColorPickerMode("actions"),
    }), [
        dictionaryLookupTerm,
        dictionaryLookupResult,
        dictionaryLookupLoading,
        dictionaryLookupError,
        dictionaryLookupSaved,
        vocabularyEnabled,
        handleSaveDictionaryResult,
        handleLookupWord,
        dictionaryOrigin,
        closeHighlightPopover,
    ]);
```

Update `handleSaveNote`'s merge call to use explicit selected state as shown in Task 8. Update all state resets in `handleAddNote`, `handleColorSelect`, `handleDeleteFromColorPicker`, `handleBookmarkFromSelection` to clear `dictionaryOrigin` where they already reset `colorPickerMode` to `"actions"`; add `setDictionaryOrigin("existing-highlight")` beside each such reset.

Return these additional fields from the hook:

```ts
        reflowSelection,
        clearReflowSelection,
        closeHighlightPopover,
        handleReflowDefine,
        handleReflowCopy,
        handleCopySelectedHighlight,
```

Remove removed `closeDictionaryPicker` from the return object.

- [ ] **Step 5: Wire Reader and ReaderViewport for the reflow bubble**

In `src/features/reader/Reader.tsx`, update the hook destructuring to include:

```tsx
        reflowSelection,
        clearReflowSelection,
        closeHighlightPopover,
        handleReflowDefine,
        handleReflowCopy,
        handleCopySelectedHighlight,
```

Remove `closeDictionaryPicker` from the destructuring; keep `handlePdfDefine` and `handlePdfCopy` because PDF still renders its dictionary popover and selection bubble.

Pass to `ReaderViewport`:

```tsx
                        onTextSelectionCleared={clearReflowSelection}
```

Replace the PDF selection bubble condition with:

```tsx
            {isPdfFormat && pdfSelection && !showColorPicker && (
                <SelectionBubble selection={pdfSelection} onDefine={handlePdfDefine} onCopy={handlePdfCopy} />
            )}
            {!isPdfFormat && reflowSelection && annotationController.activeTool === "none" && !showColorPicker && (
                <SelectionBubble selection={reflowSelection} onDefine={handleReflowDefine} onCopy={handleReflowCopy} />
            )}
```

Update the PDF dictionary popover call:

```tsx
            {isPdfFormat && colorPickerMode === "dictionary" && (
                <HighlightPopover
                    isOpen={showColorPicker}
                    position={colorPickerPosition}
                    onSelectColor={() => {}}
                    onAddNote={() => {}}
                    onBookmark={() => {}}
                    viewportPadding={colorPickerViewportPadding}
                    dictionary={{ ...dictionaryView, onBack: closeHighlightPopover }}
                    onClose={closeHighlightPopover}
                />
            )}
```

Update the non-PDF `HighlightPopover` to use the shared handlers and close helper:

```tsx
                    <HighlightPopover
                        isOpen={showColorPicker}
                        position={colorPickerPosition}
                        currentColor={activeAnnotation?.color}
                        onSelectColor={handleColorSelect}
                        onAddNote={handleAddNote}
                        onCopy={handleCopySelectedHighlight}
                        onDefine={handleDefineSelection}
                        onBookmark={handleBookmarkFromSelection}
                        onDelete={editingHighlightId ? handleDeleteFromColorPicker : undefined}
                        viewportPadding={colorPickerViewportPadding}
                        dictionary={colorPickerMode === "dictionary" ? dictionaryView : undefined}
                        onClose={closeHighlightPopover}
                    />
```

Also update `handleBack`, `handleNavBack` `closeColorPicker` branch, and `handleViewportTap` transient close to call `closeHighlightPopover()` instead of duplicating partial state resets. For `handleViewportTap` keep `setShowNoteEditor(false); setEditingNote("");` alongside `closeHighlightPopover()`.

- [ ] **Step 6: Run tests and typecheck**

Run:

```powershell
pnpm test tests/reflow-highlight-tool.test.tsx tests/reflow-coordinate-consumers.test.tsx tests/highlight-note-editing.test.tsx tests/selection-bubble.test.tsx
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts src/features/reader/components/highlights/HighlightPopover.tsx src/features/reader/Reader.tsx src/features/reader/components/ReaderViewport.tsx tests/reflow-highlight-tool.test.tsx tests/reflow-coordinate-consumers.test.tsx tests/highlight-note-editing.test.tsx
git commit -s -m "feat(reader): use selection bubble for ordinary reflow selections"
```

## Task 10: Existing highlight management, cross-format integration, and E2E flow update

**Files:**
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts` if tests expose an issue
- Modify: `e2e/lib/flows.mjs`
- Modify: `e2e/specs/reader-notes.test.mjs`
- Test: `tests/reflow-highlight-tool.test.tsx`

- [ ] **Step 1: Add failing existing-highlight and suppression tests**

Append these tests to `tests/reflow-highlight-tool.test.tsx`:

```tsx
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
        expect(harness.readerHandle.addHighlight).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
    });

    it("keeps Back-to-actions for existing-highlight Define while close dismisses", async () => {
        const existing = makeAnnotation({ selectedText: "hello world" });
        const harness = mountHook({ activeTool: "none", initialAnnotations: [existing] });
        cleanup = harness.unmount;
        act(() => harness.latest.handleHighlightActivated(selection(existing.location, existing.selectedText ?? "")));
        await act(async () => {
            harness.latest.handleDefineSelection();
            await Promise.resolve();
        });
        expect(harness.latest.colorPickerMode).toBe("dictionary");
        act(() => harness.latest.dictionaryView.onBack?.());
        expect(harness.latest.colorPickerMode).toBe("actions");
        expect(harness.latest.showColorPicker).toBe(true);
        expect(harness.latest.activeAnnotation?.id).toBe(existing.id);
        act(() => harness.latest.closeHighlightPopover());
        expect(harness.latest.showColorPicker).toBe(false);
    });

    it("supports Copy, Add Note, and Delete on an existing highlight", async () => {
        const writeText = vi.fn(async () => {});
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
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
    });
```

- [ ] **Step 2: Run tests**

Run:

```powershell
pnpm test tests/reflow-highlight-tool.test.tsx
```

Expected: If any assertion fails, fix the implementation in `useReaderAnnotationsAndDictionary.ts` rather than weakening the test. Then run again until PASS.

- [ ] **Step 3: Run cross-format targeted suites**

Run:

```powershell
pnpm test tests/reader-annotation-panel.test.tsx tests/pdf-pen-color.test.tsx tests/ink-settings.test.ts tests/reflow-highlight-tool.test.tsx tests/reflow-selection-intents.test.tsx tests/highlight-note-editing.test.tsx tests/selection-bubble.test.tsx tests/selection-payload.test.ts tests/pdf-text-selection.test.ts tests/reflow-coordinate-consumers.test.tsx tests/highlights-persistence.test.ts
```

Expected: PASS.

- [ ] **Step 4: Update the E2E highlight helper for the Highlighter workflow**

In `e2e/lib/flows.mjs`, replace `highlightFirstWord` with:

```js
/**
 * Select a word on the first page by double-clicking it in the book frame
 * while the reflowable Highlighter is active. The generated books start with
 * "Marker sentence..." at this spot.
 */
export async function highlightFirstWord(app, { x = 90, y = 141, color = "Yellow" } = {}) {
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Pen" });
    await app.click({ role: "button", name: "Highlight" });
    await app.click({ role: "button", name: `${color} colour` });
    await sleep(300);
    await app.session.pointer([
        { type: "move", x, y },
        { type: "down" },
        { type: "up" },
        { type: "down" },
        { type: "up" },
    ]);
    await sleep(400);
    await app.click({ role: "button", name: "Done" });
    await app.waitGone({ role: "button", name: "Highlight" });
}
```

In `e2e/specs/reader-notes.test.mjs`, replace the first test with the popover-based note flow:

```js
test("Save on a note added to a highlighted EPUB passage persists it in Workbench Notes", async () => {
    await openBook(app, titles[0]);
    await highlightFirstWord(app);
    await app.session.pointer([
        { type: "move", x: 90, y: 141 },
        { type: "down" },
        { type: "up" },
    ]);
    const addNote = { role: "button", name: "Add Note" };
    await app.waitFor(() => app.exists(addNote), { what: "existing highlight popover" });
    await app.click(addNote);
    await app.fill(editor, "A note saved inside the reader");
    await app.click({ role: "button", name: "Save" });
    await app.waitGone(editor);
    await backToLibrary(app);
    await goTo(app, "Workbench");
    await app.click({ role: "tab", name: "Notes" });
    await app.waitForText("A note saved inside the reader");
    await app.waitForText("1 note from 1 book");
});
```

- [ ] **Step 5: Commit**

```powershell
git add src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts tests/reflow-highlight-tool.test.tsx e2e/lib/flows.mjs e2e/specs/reader-notes.test.mjs
git commit -s -m "test(reader): cover existing highlight management and update E2E highlight flow"
```

## Task 11: Update selection-flow documentation and CHANGELOG

**Files:**
- Modify: `docs/annotations.md`
- Modify: `docs/reader.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Update annotations documentation**

In `docs/annotations.md`, replace the `### Creating a Highlight (Non-PDF)` section with:

```markdown
### Creating a highlight (reflowable text)

1. Open the annotation panel from the top-bar Pen button, choose **Highlight**, and choose a color (yellow by default; the choice persists in `readerSettings.highlightColor`).
2. Select text in the section iframe. `FoliateSelectionController` settles the selection (including touch handles) and sends an explicit `ReaderTextSelection` payload (text, CFI, range/event anchor, iframe origin and view scale) through `FoliateEngine` and `onTextSelected`.
3. With Highlighter active, the reader creates or merges the highlight directly with the active highlight color, clears the selection, keeps Highlighter active, and never opens a selection color popup. Selections wholly inside an existing highlight open `HighlightPopover` for that highlight instead of duplicating it. Empty, collapsed or whitespace-only selections do nothing; touch settling creates one highlight; Highlighter is not limited by the 2000-character ordinary bubble cap.
4. CFI anchoring, adjacent/overlapping merge, store persistence, sync tombstones and deletion-entry behavior are reused unchanged.
```

Add new sections after `### Cross-page highlights (EPUB)`:

```markdown
### Ordinary text selection (reflowable text)

When Highlighter, Pen and Eraser are inactive, a finished reflowable selection shows the same lightweight `SelectionBubble` as PDF text selection, offering Copy and Define with no color swatches, no Add Note and no automatic highlight. The bubble uses the explicit selection payload for its position and the same 2000-character cap as PDF; selections over the cap show no bubble and create nothing. Collapsing the selection, opening another action or starting a transform clears the bubble. Copy writes the selected text and dismisses; Define opens the dictionary view in `HighlightPopover` with origin `selection-bubble`.

For an ordinary-selection Define, both Back and Close dismiss `HighlightPopover` and never reveal color swatches or Add Note. For Define opened from an existing highlight, Back returns to that highlight's actions while Close dismisses the popover. Pen/Eraser drawing mode continues to suppress text selection. Right-clicking text or highlights opens no popover and no native context menu; the iframe context-menu suppression stays in place.

### Managing existing reflow highlights

A primary left-click (desktop) or touch tap on an existing highlight opens `HighlightPopover` at the highlight with its current color selected and no new highlight. It remains active while Highlighter is active; dragging a selection across a highlight does not open the popover, and Pen/Eraser drawing mode suppresses it. The popover keeps recolor, Copy, Add Note, Define and Delete; recoloring edits that annotation only and does not change `readerSettings.highlightColor`. `FoliateEngine` emits existing-highlight activation separately through `onHighlightActivated` using an explicit payload, so drag selections and selection completion cannot accidentally open the edit popover.
```

Update the touch paragraph's wording from "toolbar" to "selection bubble or highlight popover" where it describes re-anchoring:

```markdown
- **Handle drags settle.** Native selection handles move without any DOM touch events, so on coarse-pointer devices a burst of `selectionchange` is a drag in progress. The selection bubble or highlight popover is re-anchored 260 ms after the selection stops moving instead of on every frame.
```

- [ ] **Step 2: Update reader architecture documentation**

In `docs/reader.md`, append a paragraph after the selection/coordinate consumer list near the line that names `foliate-selection.ts` and `foliate-engine.ts`:

```markdown
Selection completion and existing-highlight activation are distinct intents: `onTextSelected` receives an explicit `ReaderTextSelection` payload built with `createReaderTextSelection` (`src/features/reader/lib/selection-payload.ts`), while `show-annotation` invokes `onHighlightActivated`. The payload snapshots text, CFI, range/event anchor, iframe origin and `viewScale`; `useReaderAnnotationsAndDictionary` uses it for Highlighter creation/merge, Copy/Define, dictionary positioning and existing-highlight editing instead of reading asynchronous selected-state fields. `HighlightPopover` owns existing-highlight actions and the dictionary view; `SelectionBubble` owns ordinary-selection Copy/Define for both PDF and reflowable text. `useDocumentReader` wraps the engine callbacks through its latest-options ref so changing Highlighter/color settings cannot leave a stale callback captured on the engine.
```

- [ ] **Step 3: Add the CHANGELOG entry**

Under `### Features & Enhancements` in the `[Unreleased]` section of `CHANGELOG.md`, add:

```markdown
- **Reflowable Highlighter and selection parity** — Reflowable EPUB/MOBI/AZW/AZW3/FB2 books and RSS articles now expose a shared **Highlight** tool in the annotation panel that creates/merges highlights directly from settled selections with a persisted highlight color (default yellow), keeps Highlighter active, handles touch settling and inside-highlight selections without duplicates, and reuses CFI/store/sync/delete behavior. Ordinary reflow selections now show the PDF-consistent Copy/Define `SelectionBubble` with the 2000-character cap and origin-specific dictionary dismissal instead of a highlight-color popup; existing highlights open `HighlightPopover` on primary click/tap with recolor, Copy, Add Note, Define, Delete and drawing-mode/drag guards. PDF Highlight and reflowable Highlighter share `readerSettings.highlightColor` while Pen/PDF Text keep the independent persisted `readerSettings.inkColor`; no annotation/ink/sync/backup payload format changes.
```

- [ ] **Step 4: Verify docs and commit**

Run:

```powershell
git diff --check -- docs/annotations.md docs/reader.md CHANGELOG.md
```

Expected: no whitespace errors.

```powershell
git add docs/annotations.md docs/reader.md CHANGELOG.md
git commit -s -m "docs(reader): document reflow Highlighter and ordinary selection flow"
```

## Task 12: Full local gates and real-app smoke

**Files:**
- No source files unless a gate exposes a fix.

- [ ] **Step 1: Run the Fast gates**

Run:

```powershell
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
```

Expected: all PASS. Do not weaken or delete tests to make a failure pass; fix the implementation or the test harness bug. If a source-reading test points at a moved file, update its path with the same assertions.

- [ ] **Step 2: Run the Rust and Foliate gates**

Run from the repo root:

```powershell
pnpm foliate:check
```

Expected: PASS; no `foliate-js-runtime` files were changed in this plan. If any runtime file was changed anyway, run:

```powershell
bash scripts/sync-foliate-js.sh --refresh-patches
pnpm foliate:check
```

Run from `src-tauri/`:

```powershell
cargo fmt --check
cargo clippy --all-features --all-targets -- -D warnings
cargo test --workspace --lib --tests
```

Expected: clean format, zero warnings, all tests pass. Or run the combined root command:

```powershell
pnpm gates
```

- [ ] **Step 3: Perform the real WebView/Tauri smoke**

If a Tauri dev build is available on this machine, manually verify:

1. Open an EPUB, open the annotation panel, confirm Highlight label/title, choose a color, drag-select text, confirm one highlight is created with no popup, Highlighter stays active, and consecutive selections use the same color.
2. With Highlighter inactive, drag-select text and confirm the Copy/Define bubble appears, Copy copies, Define opens the dictionary, and Back/Close dismisses without color swatches or Add Note.
3. Primary-click an existing highlight and confirm `HighlightPopover` opens with current color selected; test recolor, Copy, Add Note, Define Back-to-actions and Delete; confirm highlighter-active click opens the popover and drag does not; confirm Pen/Eraser suppress it.
4. Right-click text/highlight and confirm no native context menu or highlight popover.
5. Reopen a PDF and an EPUB and confirm the highlight color preference shared by both persists; confirm Pen color stays independent.

If no real WebView/Tauri build is available, record that the smoke was not performed. On Windows, record that Linux `pnpm e2e` was not run rather than claiming it passed.

- [ ] **Step 4: Commit any gate fixes**

If any gate required a fix, commit it atomically with a conventional message and `git commit -s`. Do not commit unrelated dirty files or `openspec/changes/reflow-highlight-tool/` unless the maintainer asks.

## Workflow Follow-up

- Archive the OpenSpec change after implementation, review, and gates pass per the project workflow.
- Verify the archived specs and change result after archiving.

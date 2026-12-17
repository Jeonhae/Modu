# Reader Scrollbar Gutter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the outer reader viewport's Scroll-mode scrollbar gutter/rail while preserving each format's inner content scroller and the shared `.scrollbar-solid` behavior on other surfaces.

**Architecture:** `ReaderViewport` becomes a non-scrolling outer frame in Scroll mode, with no scrollbar utility classes and `overflow: hidden`. The reflow paginator's shadow-DOM `#container` and the comic `ComicStrip` `.strip` remain the only vertical scrollers. Paged mode, `.scrollbar-solid`, its WebKitGTK fallback, and non-reader scroll surfaces are untouched. The design is recorded in `docs/superpowers/specs/2026-12-17-reader-scrollbar-gutter-design.md` and the normative change is `openspec/changes/reader-scrollbar-gutter/`.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Vitest + jsdom, Tauri 2/WebView2.

---

## Task 1: Pre-flight WebView2 root-cause confirmation

**Files:** None. Do not edit code in this task.

- [ ] **Step 1: Start the Windows Tauri dev app**

Run from the repository root in PowerShell:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; pnpm dev:tauri
```

Open a reflowable book in **Scroll** mode (Reading Settings → Layout → Mode → Scroll) and confirm the right-edge rail/border is visible.

- [ ] **Step 2: Confirm which layer paints the rail**

Open the WebView2 DevTools console for the Tauri window (F12/Ctrl+Shift+I; if DevTools is unavailable, pause and give the user this exact probe to run). Run:

```js
(() => {
  const shell = document.querySelector('.reader-viewport');
  if (!shell) return { error: 'missing .reader-viewport' };
  const before = {
    className: shell.className,
    overflow: getComputedStyle(shell).overflow,
    overflowY: getComputedStyle(shell).overflowY,
    scrollbarGutter: getComputedStyle(shell).scrollbarGutter,
  };
  shell.classList.remove('scrollbar-solid');
  shell.style.overflow = 'hidden';
  return {
    before,
    after: {
      className: shell.className,
      overflow: getComputedStyle(shell).overflow,
      scrollbarGutter: getComputedStyle(shell).scrollbarGutter,
    },
  };
})();
```

Expected before: `className` includes `reader-viewport` and `scrollbar-solid`; `overflow` is `auto`. Expected after: no `scrollbar-solid`, `overflow: hidden`. Visually, the right-edge rail/border must disappear while the inner 5px reflow scrollbar thumb remains and wheel/touch scrolling still works.

**Gate:** If the rail remains after removing the outer class and hiding outer overflow, **STOP**. Do not proceed to Task 2; record the result and revisit `docs/superpowers/specs/2026-12-17-reader-scrollbar-gutter-design.md` and `openspec/changes/reader-scrollbar-gutter/design.md` before changing code.

- [ ] **Step 3: Check comic Scroll mode with the same probe**

Open a CBZ/CBR comic in Scroll mode, run the same probe, and verify the outer right-edge rail disappears while the comic's `.strip` scroller continues to scroll. Record both reflow and comic observations for Task 4.

- [ ] **Step 4: Close the dev process you started**

Stop only the dev process started for this task. Do not use broad pattern kills.

## Task 2: Outer shell contract and regression tests

**Files:**
- Create: `tests/reader-viewport-scrollbar.test.tsx`
- Modify: `tests/scrollbar-shared.test.ts`
- Modify: `src/features/reader/components/ReaderViewport.tsx`

- [ ] **Step 1: Write the failing ReaderViewport DOM test**

Create `tests/reader-viewport-scrollbar.test.tsx` with:

```tsx
// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReaderSettings, ReadingFlow } from "../src/core/types";

const hookMocks = vi.hoisted(() => ({
    useDocumentReader: vi.fn(),
}));

vi.mock("../src/features/reader/hooks/useDocumentReader", () => ({
    useDocumentReader: hookMocks.useDocumentReader,
    default: hookMocks.useDocumentReader,
}));

import { ReaderViewport } from "../src/features/reader/components/ReaderViewport";
import { useSettingsStore } from "../src/core/store";

function makeHookResult() {
    const engine = {
        setInkDrawing: vi.fn(),
        setLayout: vi.fn(),
        setFlow: vi.fn(),
        getSectionFractions: vi.fn(() => []),
        getMediaOverlay: vi.fn(() => null),
        startMediaOverlay: vi.fn(async () => undefined),
    };

    return {
        containerRef: { current: null as HTMLDivElement | null },
        isLoading: false,
        isInitialized: false,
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
        panBy: vi.fn(),
        canGoBack: false,
        canGoForward: false,
        search: vi.fn(),
        clearSearch: vi.fn(),
        getEngine: () => engine,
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
}

describe("ReaderViewport outer scroll ownership", () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;
    let hookResult: ReturnType<typeof makeHookResult>;
    let baseSettings: ReaderSettings;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
        hookResult = makeHookResult();
        hookMocks.useDocumentReader.mockReset();
        hookMocks.useDocumentReader.mockImplementation(() => hookResult);
        baseSettings = useSettingsStore.getState().settings.readerSettings;
    });

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        document.body.innerHTML = "";
        root = null;
        host = null;
        vi.clearAllMocks();
    });

    function renderViewport(flow: ReadingFlow): HTMLElement {
        act(() => {
            root?.render(
                <ReaderViewport
                    file={null}
                    settings={{ ...baseSettings, flow }}
                />,
            );
        });
        const outer = host?.querySelector<HTMLElement>(".reader-viewport");
        if (!outer) throw new Error("reader viewport shell was not rendered");
        return outer;
    }

    it("leaves the outer reader viewport non-scrolling without solid scrollbar classes in Scroll mode", () => {
        const outer = renderViewport("scroll");

        expect(outer.classList.contains("reader-viewport")).toBe(true);
        expect(outer.classList.contains("scrollbar-solid")).toBe(false);
        expect(outer.classList.contains("custom-scrollbar")).toBe(false);
        expect(outer.style.overflow).toBe("hidden");
    });

    it("keeps Paged mode custom-scrollbar and restores the Scroll contract when switching modes", () => {
        let outer = renderViewport("paged");

        expect(outer.classList.contains("custom-scrollbar")).toBe(true);
        expect(outer.classList.contains("scrollbar-solid")).toBe(false);
        expect(outer.style.overflow).toBe("hidden");

        outer = renderViewport("scroll");
        expect(outer.classList.contains("custom-scrollbar")).toBe(false);
        expect(outer.classList.contains("scrollbar-solid")).toBe(false);
        expect(outer.style.overflow).toBe("hidden");
    });
});
```

- [ ] **Step 2: Run the new test and verify it fails**

Run:

```powershell
pnpm test tests/reader-viewport-scrollbar.test.tsx
```

Expected: FAIL because Scroll mode currently renders `scrollbar-solid` and `overflow: auto` on the outer `.reader-viewport` element.

- [ ] **Step 3: Implement the outer shell change**

In `src/features/reader/components/ReaderViewport.tsx`, replace the outer viewport element's class/style block with:

```tsx
            <div
                ref={containerRef}
                className={cn(
                    'absolute inset-0 z-0 isolate reader-viewport',
                    settings.flow !== 'scroll' && 'custom-scrollbar',
                )}
                style={{
                    touchAction: settings.flow === 'scroll' ? 'pan-x pan-y pinch-zoom' : 'none',
                    overflow: 'hidden',
                    filter: `brightness(${settings.brightness}%)`,
                }}
            />
```

Keep `touchAction`, event listeners, and all surrounding JSX unchanged.

- [ ] **Step 4: Re-run the new test and verify it passes**

Run:

```powershell
pnpm test tests/reader-viewport-scrollbar.test.tsx
```

Expected: PASS for both tests.

- [ ] **Step 5: Update the shared scrollbar source assertion**

In `tests/scrollbar-shared.test.ts`, replace the final "foliate viewport uses the shared scrollbar only in scroll flow" test with:

```ts
    it("keeps the outer foliate viewport free of the shared solid scrollbar", () => {
        const src = readFileSync(
            resolve("src/features/reader/components/ReaderViewport.tsx"),
            "utf-8",
        );
        expect(src).not.toContain("scrollbar-solid");
    });
```

Leave the CSS utility assertions and all non-reader surface entries in that file unchanged.

- [ ] **Step 6: Run the focused reader and scrollbar tests**

Run:

```powershell
pnpm test tests/reader-viewport-scrollbar.test.tsx tests/scrollbar-shared.test.ts tests/reflow-gesture-runtime.test.tsx tests/reflow-geometric-zoom-compat.test.ts tests/reader-ink-wiring.test.tsx tests/foliate-paginator-view-scale.test.ts tests/comic-scroll.test.tsx tests/comic-strip.test.ts
```

Expected: all selected test files PASS. Confirm `paginator.js`, `comic-strip.ts`, and `src/index.css` were not modified.

- [ ] **Step 7: Commit the implementation and tests**

```powershell
git add src/features/reader/components/ReaderViewport.tsx tests/reader-viewport-scrollbar.test.tsx tests/scrollbar-shared.test.ts
git commit -s -m "fix(reader): remove outer scroll viewport gutter" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 3: Documentation and changelog

**Files:**
- Modify: `docs/reader.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Update the reader scroll-viewport documentation**

In `docs/reader.md`, find the paragraph starting with:

```text
Scrolled flow keeps real `#container` scrolling with
`scrollbar-gutter: stable`; logical viewport dimensions subtract per-axis scrollbar gutters, and
```

Update it to describe the single-scroller contract:

```text
Scrolled flow keeps real `#container` scrolling with `scrollbar-gutter: stable` and its 5px
scrollbar with a transparent track; the surrounding `ReaderViewport` shell is a non-scrolling
frame with `overflow: hidden` and no scrollbar utility or gutter. Removing that outer gutter
widens scrolled content by about 8px relative to older builds; logical viewport dimensions
subtract the content scroller's per-axis scrollbar gutters, and
```

Keep the rest of that paragraph and all Paged-mode text intact. In the same reader documentation
area, note that comic Scroll mode keeps `ComicStrip`'s `.strip` scroller unchanged while the outer
reader shell remains non-scrolling.

- [ ] **Step 2: Add the unreleased changelog entry**

In `CHANGELOG.md`, under `## [Unreleased]` → `### Fixed`, add a bullet at the top of the section:

```markdown
- **Reader Scroll-mode scrollbar rail** — The outer reader viewport shell is now a non-scrolling frame with no shared solid scrollbar gutter or fallback border in Scroll mode, removing the asymmetric right-edge rail while keeping the reflow content scroller's 5px thin scrollbar and transparent track and leaving other `.scrollbar-solid` surfaces unchanged.
```

- [ ] **Step 3: Verify the documentation content**

Run:

```powershell
rg -n "non-scrolling frame|5px thin scrollbar|Scroll-mode scrollbar rail|ComicStrip" docs/reader.md CHANGELOG.md
```

Expected: the updated reader paragraph and the new unreleased changelog bullet are present, with no edits to `docs/sync.md`.

- [ ] **Step 4: Commit the documentation**

```powershell
git add docs/reader.md CHANGELOG.md
git commit -s -m "docs(reader): document single Scroll viewport scroller" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 4: Integration verification

**Files:** None unless verification exposes a bug; do not edit tests to make them pass.

- [ ] **Step 1: Run the automated quality gates**

Run:

```powershell
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
```

Expected: all commands pass, with no new design-system violation and startup bundle within budget.

- [ ] **Step 2: Verify Scroll and Paged reading in real Windows WebView2**

Start `pnpm dev:tauri` as in Task 1 and open a reflowable book in Scroll mode.

Verify and record:

- Right edge has no outer rail, border, or solid gutter;
- Inner paginator 5px scrollbar thumb remains over a transparent track and dragging/scrolls reach the content extents;
- Computed outer shell state from DevTools shows `reader-viewport` only, no `scrollbar-solid`/`custom-scrollbar`, `overflow: hidden`;
- Inside `foliate-view`, content width is about 8px wider than the pre-fix Scroll layout and there is no clipping or stale horizontal offset;
- Mouse wheel, trackpad, touch (if hardware available), keyboard navigation, progress restore, saved reading position/CFI, TOC/search jumps, Layout Zoom at 50%, 100%, 150%, and 200%, selection, and ink overlays align correctly;
- Paged mode keeps `custom-scrollbar` + `overflow: hidden` and no visual change.

- [ ] **Step 3: Verify comic Scroll mode and non-reader surfaces**

In the same desktop run:

- Open a CBZ/CBR comic in Scroll mode; confirm no outer right-edge rail, `ComicStrip`'s `.strip` still scrolls with its own scrollbar, and Paged mode is unchanged;
- Open Library, Shelves, Feeds, Catalogs, PDF reader, Article reader, and main app content; confirm their `.scrollbar-solid` gutter/track/thumb behavior is unchanged.

- [ ] **Step 4: Check Linux WebKitGTK where available and record platform limits**

If a Linux WebKitGTK host is available, verify Scroll/Paged reflow and comic behavior and confirm the shared `border-right` fallback does not appear on the outer reader viewport shell. If unavailable (expected on a Windows-only host), explicitly record Linux WebKitGTK as unverified in the final verification report; do not claim it passed.

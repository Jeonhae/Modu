# Fix Reflow Selection After Pen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix EPUB text drag-selection remaining blocked after opening and closing the Pen panel, and make reflow selection commit once on mouse/pen release, touch settle, or keyboard completion without stale async, gesture, or navigation races.

**Architecture:** Fix drawing-mode inline style restore in `FoliateInkInteractionController` by treating `user-select` and `-webkit-user-select` as one logical property. Add a small pure selection lifecycle helper plus required internal `sectionIndex` identity, then replace `FoliateSelectionController`'s debounced `selectionchange` auto-commit with an input-aware one-shot gesture state machine shared in behavior with the injected fallback script. Bridge gesture-start and live-selection lookup through `FoliateEngine`/`useDocumentReader`/`ReaderViewport`, and update `useReaderAnnotationsAndDictionary`/`Reader` for token-aware stale-safe cleanup, failure retry, and old bubble/popover dismissal. No persisted annotation/ink/sync/backup format changes; keep `paginator.js`/`view.js` untouched unless verification proves otherwise.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Zustand 5, Vitest + jsdom, Tauri 2/WebView2, Foliate reader runtime, Playwright/WebDriver E2E harness.

---

## Execution Prerequisites

Read before starting:

- `docs/superpowers/specs/2026-12-20-fix-reflow-selection-after-pen-design.md`
- `openspec/changes/fix-reflow-selection-after-pen/proposal.md`
- `openspec/changes/fix-reflow-selection-after-pen/design.md`
- `openspec/changes/fix-reflow-selection-after-pen/tasks.md`
- `openspec/changes/fix-reflow-selection-after-pen/specs/reader-text-selection/spec.md`
- `openspec/changes/fix-reflow-selection-after-pen/specs/reader-ink/spec.md`
- `openspec/changes/fix-reflow-selection-after-pen/specs/reader-highlighting/spec.md`

The approved design was committed on `main` as `0a16a4b4`. Work in an isolated worktree with its own `CARGO_TARGET_DIR`. Never stage unrelated dirty files from the main worktree. All commits use conventional messages, `git commit -s`, and end with:

```text
Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>
```

## Task 0: Prepare isolated worktree and baseline

**Files:**
- No source files.

- [ ] **Step 1: Create worktree and branch**

```powershell
git worktree add .worktrees/fix-reflow-selection-after-pen -b fix-reflow-selection-after-pen main
```

Move the session to the new worktree with `tools.opencode.session.move`, set `CARGO_TARGET_DIR` under the new worktree (for example `.worktrees/fix-reflow-selection-after-pen/src-tauri/target`), then run:

```powershell
git rev-parse --show-toplevel
git status --short
pnpm install --frozen-lockfile
```

Expected: top-level is `.worktrees/fix-reflow-selection-after-pen`; status clean; install exits 0.

- [ ] **Step 2: Baseline checks**

Run:

```powershell
pnpm typecheck
pnpm test tests/foliate-ink-engine-modules.test.ts tests/selection-payload.test.ts tests/reflow-coordinate-consumers.test.tsx tests/reflow-highlight-tool.test.tsx tests/reflow-selection-intents.test.tsx
```

Expected: all PASS before changes.

## Task 1: Selection lifecycle helper and required `sectionIndex` identity

**Files:**
- Create: `src/features/reader/lib/selection-lifecycle.ts`
- Modify: `src/features/reader/lib/selection-payload.ts`
- Create/Modify: `tests/reader-text-selection.test.ts`
- Modify: `tests/selection-payload.test.ts`
- Modify: `tests/reflow-highlight-tool.test.tsx`
- Modify: `tests/reflow-coordinate-consumers.test.tsx`

- [ ] **Step 1: Write failing helper and payload tests**

Create `tests/reader-text-selection.test.ts` with the pure-rule tests first:

```ts
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
    SELECTION_KEYBOARD_SETTLE_DELAY,
    SELECTION_TAP_MAX_DISTANCE,
    SELECTION_TAP_MAX_DURATION,
    SELECTION_TOUCH_SETTLE_DELAY,
    isDragDistance,
    isTapGesture,
    isValidSectionIndex,
    matchesSelectionIdentity,
    selectionIdentityKey,
} from "../src/features/reader/lib/selection-lifecycle";
import { createReaderTextSelection } from "../src/features/reader/lib/selection-payload";

describe("selection lifecycle rules", () => {
    it("uses the view.js tap thresholds", () => {
        expect(SELECTION_TAP_MAX_DISTANCE).toBe(10);
        expect(SELECTION_TAP_MAX_DURATION).toBe(400);
        expect(SELECTION_TOUCH_SETTLE_DELAY).toBe(260);
        expect(SELECTION_KEYBOARD_SETTLE_DELAY).toBeGreaterThanOrEqual(150);
        expect(SELECTION_KEYBOARD_SETTLE_DELAY).toBeLessThanOrEqual(250);
        expect(isDragDistance(9)).toBe(false);
        expect(isDragDistance(10)).toBe(false);
        expect(isDragDistance(11)).toBe(true);
        expect(isTapGesture({ distance: 10, elapsed: 400, moved: false })).toBe(true);
        expect(isTapGesture({ distance: 9, elapsed: 399, moved: false })).toBe(true);
        expect(isTapGesture({ distance: 10, elapsed: 401, moved: false })).toBe(false);
        expect(isTapGesture({ distance: 10, elapsed: 400, moved: true })).toBe(false);
    });

    it("builds explicit section/cfi/text identity keys", () => {
        const a = selectionIdentityKey({ sectionIndex: 0, cfi: "cfi-a", text: "  hello  " });
        const b = selectionIdentityKey({ sectionIndex: 0, cfi: "cfi-a", text: "hello" });
        const otherSection = selectionIdentityKey({ sectionIndex: 1, cfi: "cfi-a", text: "hello" });
        expect(a).toBe(b);
        expect(a).toBe("0::cfi-a::hello");
        expect(otherSection).not.toBe(a);
    });

    it("validates required non-negative integer section indexes", () => {
        expect(isValidSectionIndex(0)).toBe(true);
        expect(isValidSectionIndex(12)).toBe(true);
        expect(isValidSectionIndex(-1)).toBe(false);
        expect(isValidSectionIndex(1.5)).toBe(false);
        expect(isValidSectionIndex(Number.NaN)).toBe(false);
        expect(isValidSectionIndex("0")).toBe(false);
    });

    it("requires a live selection to match section, cfi, and text", () => {
        const submitted = { sectionIndex: 0, cfi: "cfi-a", text: "hello" };
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-a", text: " hello " }, submitted)).toBe(true);
        expect(matchesSelectionIdentity({ sectionIndex: 1, cfi: "cfi-a", text: "hello" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-b", text: "hello" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-a", text: "hell" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity(null, submitted)).toBe(false);
    });

    it("rejects payload creation without a valid sectionIndex", () => {
        const anchor = new MouseEvent("mouseup", { clientX: 10, clientY: 20 });
        expect(createReaderTextSelection({ sectionIndex: 0, cfi: "cfi", text: "hello", anchor })).toMatchObject({
            sectionIndex: 0,
            cfi: "cfi",
            text: "hello",
        });
        for (const sectionIndex of [undefined, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(createReaderTextSelection({
                sectionIndex: sectionIndex as never,
                cfi: "cfi",
                text: "hello",
                anchor,
            })).toBeNull();
        }
    });
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm test tests/reader-text-selection.test.ts`

Expected: FAIL because `selection-lifecycle` does not exist and `createReaderTextSelection` does not accept `sectionIndex`.

- [ ] **Step 2b: Record the real pre-fix alias behavior before changing `foliate-ink-interaction.ts`**

Before Task 2 edits, launch the existing debug app or a Chromium/WebView2/headless Edge probe against the current build and record the observed `user-select`/`-webkit-user-select` computed/inline state after Pen -> Done and Pen -> Highlight. Save the observation for Task 9. If the real WebView2 probe is unavailable, record the exact reason and fall back to the Task 9 manual Tauri smoke.

- [ ] **Step 3: Create `src/features/reader/lib/selection-lifecycle.ts`**

```ts
export const SELECTION_TAP_MAX_DISTANCE = 10;
export const SELECTION_TAP_MAX_DURATION = 400;
export const SELECTION_CAPTURE_DELAY = 12;
export const SELECTION_TOUCH_SETTLE_DELAY = 260;
export const SELECTION_KEYBOARD_SETTLE_DELAY = 180;
export const SELECTION_COMPAT_MOUSE_WINDOW_MS = 1000;

export interface SelectionIdentity {
    sectionIndex: number;
    cfi: string;
    text: string;
}

export function isValidSectionIndex(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function selectionIdentityKey(identity: SelectionIdentity): string {
    return `${identity.sectionIndex}::${identity.cfi}::${identity.text.trim()}`;
}

export function matchesSelectionIdentity(
    live: SelectionIdentity | null | undefined,
    submitted: SelectionIdentity,
): boolean {
    if (!live || !isValidSectionIndex(live.sectionIndex)) return false;
    return selectionIdentityKey(live) === selectionIdentityKey(submitted);
}

export function selectionDistance(dx: number, dy: number): number {
    return Math.hypot(dx, dy);
}

export function isDragDistance(distance: number): boolean {
    return Number.isFinite(distance) && distance > SELECTION_TAP_MAX_DISTANCE;
}

export function isTapGesture(input: {
    distance: number;
    elapsed: number;
    moved: boolean;
}): boolean {
    return !input.moved
        && Number.isFinite(input.distance)
        && Number.isFinite(input.elapsed)
        && input.elapsed <= SELECTION_TAP_MAX_DURATION
        && input.distance <= SELECTION_TAP_MAX_DISTANCE;
}
```

- [ ] **Step 4: Update `selection-payload.ts` to require and return `sectionIndex`**

Add import and interfaces:

```ts
import { isValidSectionIndex } from "./selection-lifecycle";

export interface ReaderTextSelection extends TextSelection, SelectionFrameGeometry {
    cfi: string;
    sectionIndex: number;
    anchor?: Range | MouseEvent;
    annotationId?: string;
}

export interface CreateReaderTextSelectionInput {
    cfi: string;
    sectionIndex: number;
    text: string;
    anchor?: Range | MouseEvent;
    annotationId?: string;
    viewScale?: number;
    viewport?: SelectionViewport;
}
```

In `createReaderTextSelection`, after the existing cfi/text guard add:

```ts
    if (!isValidSectionIndex(input.sectionIndex)) return null;
```

Change the returned object to include:

```ts
    return {
        cfi: input.cfi,
        sectionIndex: input.sectionIndex,
        text,
        position,
        anchor: input.anchor,
        annotationId: input.annotationId,
        frameOrigin,
        viewScale,
    };
```

- [ ] **Step 5: Update typed call sites and test fixtures**

Update existing payload tests by adding `sectionIndex: 0` to every `createReaderTextSelection({ ... })` call. Use this PowerShell replacement, then inspect the diff:

```powershell
(Get-Content tests/selection-payload.test.ts -Raw) -replace 'createReaderTextSelection\(\{', 'createReaderTextSelection({ sectionIndex: 0,' | Set-Content tests/selection-payload.test.ts
```

In `tests/reflow-highlight-tool.test.tsx`, change the selection factory to include section index derived from CFI text (default 0):

```ts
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
```

In `tests/reflow-coordinate-consumers.test.tsx`, add `sectionIndex: 0` to the literal `ReaderTextSelection` near the transient overlay test and to the payloads asserted from controllers (the controller implementation is updated in Task 3; for now add the literal field so the file typechecks):

```ts
const payload: ReaderTextSelection = {
    sectionIndex: 0,
    cfi: "epubcfi(/6/2!/4/2)",
    text: "hello",
    position: { x: 120, y: 90, height: 24 },
    frameOrigin: { left: 100, top: 50 },
    viewScale: 2,
};
```

Update `src/features/reader/engines/foliate-engine.ts` `show-annotation` payloads to pass `sectionIndex` from the existing event `index` value (add `const sectionIndex = typeof index === "number" && index >= 0 ? index : 0;`, destructure `index` from `e.detail`, and add `sectionIndex` to both `createReaderTextSelection` calls).

- [ ] **Step 6: Run tests and typecheck**

Run:

```powershell
pnpm test tests/reader-text-selection.test.ts tests/selection-payload.test.ts
pnpm typecheck
```

Expected: all PASS. `pnpm typecheck` may still report call sites in `foliate-selection.ts`; add `sectionIndex: index` to the four `createReaderTextSelection` calls there now (attached/fallback paths already have `index`/`sectionIndex` in scope).

- [ ] **Step 7: Commit**

```powershell
git add src/features/reader/lib/selection-lifecycle.ts src/features/reader/lib/selection-payload.ts src/features/reader/engines/foliate-engine.ts src/features/reader/engines/foliate-selection.ts tests/reader-text-selection.test.ts tests/selection-payload.test.ts tests/reflow-highlight-tool.test.tsx tests/reflow-coordinate-consumers.test.tsx
git commit -s -m "refactor(reader): add explicit selection identity and lifecycle rules" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 2: Canonical `user-select` restore in drawing mode

**Files:**
- Modify: `tests/foliate-ink-engine-modules.test.ts`
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`

- [ ] **Step 1: Add failing alias and restore tests**

Append a test inside `describe("FoliateInkInteractionController extracted state", ...)` in `tests/foliate-ink-engine-modules.test.ts`:

```ts
    it("restores the logical user-select property when Chromium aliases are shared", () => {
        const { doc } = makeSectionDoc();
        const makeAliasStyle = () => {
            const values = new Map<string, { value: string; priority: string }>();
            const canonical = (property: string) => {
                const key = property === "-webkit-user-select" ? "user-select" : property;
                return {
                    key,
                    read: (p: string) => values.get(p === "-webkit-user-select" ? "user-select" : p) ?? { value: "", priority: "" },
                };
            };
            const style = {
                getPropertyValue(property: string) {
                    return canonical(property).read(property).value;
                },
                getPropertyPriority(property: string) {
                    return canonical(property).read(property).priority;
                },
                setProperty(property: string, value: string, priority = "") {
                    const key = property === "-webkit-user-select" ? "user-select" : property;
                    values.set(key, { value, priority });
                },
                removeProperty(property: string) {
                    const key = property === "-webkit-user-select" ? "user-select" : property;
                    values.delete(key);
                },
            };
            return style;
        };
        const bodyStyle = makeAliasStyle();
        Object.defineProperty(doc.body, "style", { configurable: true, value: bodyStyle });
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);

        interaction.configure({ tool: "pen" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");
        expect(doc.body.style.getPropertyValue("-webkit-user-select")).toBe("");

        doc.body.setAttribute("style", "");
        bodyStyle.setProperty("-webkit-user-select", "text", "important");
        interaction.configure({ tool: "pen" });
        interaction.configure({ tool: "eraser" });
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("text");
        expect(doc.body.style.getPropertyPriority("user-select")).toBe("important");
    });

    it("suppresses newly loaded sections while pen is active and restores them on exit", () => {
        const first = makeSectionDoc();
        const second = makeSectionDoc();
        const mock = makeOverlayerMock();
        const contents = [{ index: 0, doc: first.doc, overlayer: mock.overlayer }];
        const renderer = {
            getContents: () => contents,
            findContent: (sectionIndex: number, targetDoc?: Document | null) =>
                contents.find((content) => content.index === sectionIndex && (!targetDoc || content.doc === targetDoc)),
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => new ReflowV2MeasurementCache(),
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);
        interaction.configure({ tool: "pen" });
        contents.push({ index: 1, doc: second.doc, overlayer: mock.overlayer });
        interaction.syncLoadedDocuments();
        expect(second.doc.documentElement.style.getPropertyValue("user-select")).toBe("none");
        expect(second.doc.body.style.getPropertyValue("touch-action")).toBe("none");
        interaction.configure({ tool: "none" });
        expect(second.doc.documentElement.style.getPropertyValue("user-select")).toBe("");
        expect(second.doc.body.style.getPropertyValue("touch-action")).toBe("");
    });
```

- [ ] **Step 2: Run test and verify failure**

Run: `pnpm test tests/foliate-ink-engine-modules.test.ts -t "logical user-select"`

Expected: FAIL because restore leaves `none` after the second alias snapshot.

- [ ] **Step 3: Implement canonical property snapshot/restore**

In `foliate-ink-interaction.ts`, replace the style classes/helpers near `applyDrawingStyles`:

```ts
interface InkStyleSnapshot {
    value: string;
    priority: string;
    aliases?: string[];
}

private resolveUserSelectProperty(element: Element): { property: string; aliases: string[] } {
    const style = (element as HTMLElement).style as CSSStyleDeclaration | undefined;
    const supportsStandard = (() => {
        try {
            return typeof CSS !== "undefined"
                && typeof CSS.supports === "function"
                ? CSS.supports("user-select", "none")
                : Boolean(style && "userSelect" in style);
        } catch {
            return Boolean(style && "userSelect" in style);
        }
    })();
    return supportsStandard
        ? { property: "user-select", aliases: ["user-select", "-webkit-user-select"] }
        : { property: "-webkit-user-select", aliases: ["user-select", "-webkit-user-select"] };
}

private applyDrawingStyles(session: InkDocSession): void {
    if (!this.isDrawingSupported()) return;
    const elements = new Set<Element>();
    if (session.doc) {
        if (session.doc.documentElement) elements.add(session.doc.documentElement);
        if (session.doc.body) elements.add(session.doc.body);
    }
    if (this.host.isComic?.() === true) {
        for (const surface of this.getComicSurfaces()) {
            if (!surface || surface.eventRoot !== session.scopeTarget) continue;
            for (const element of surface.styleElements) {
                if (element) elements.add(element);
            }
        }
    }
    for (const [element, properties] of Array.from(session.styles.entries())) {
        if (elements.has(element)) continue;
        this.restoreElementDrawingStyles(element, properties);
        session.styles.delete(element);
    }
    for (const element of elements) {
        this.suppressStyle(session, element, "touch-action", "none");
        const userSelect = this.resolveUserSelectProperty(element);
        this.suppressStyle(session, element, userSelect.property, "none", userSelect.aliases);
    }
}

private restoreElementDrawingStyles(
    element: Element,
    properties: Map<string, InkStyleSnapshot>,
): void {
    const style = (element as HTMLElement).style;
    if (!style) return;
    for (const [property, saved] of properties) {
        try {
            if (saved.value) {
                style.setProperty(property, saved.value, saved.priority);
            } else {
                style.removeProperty(property);
                for (const alias of saved.aliases ?? []) {
                    if (alias !== property) style.removeProperty(alias);
                }
            }
        } catch {
            // Ignore restore errors on detached elements.
        }
    }
}

private suppressStyle(
    session: InkDocSession,
    element: Element,
    property: string,
    value: string,
    aliases: string[] = [],
): void {
    const style = (element as HTMLElement).style;
    if (!style) return;
    let properties = session.styles.get(element);
    if (!properties) {
        properties = new Map();
        session.styles.set(element, properties);
    }
    const currentValue = style.getPropertyValue(property);
    const currentPriority = style.getPropertyPriority(property);
    const saved = properties.get(property);
    if (!saved) {
        properties.set(property, { value: currentValue, priority: currentPriority, aliases });
    } else if (currentValue !== value && currentValue !== saved.value) {
        saved.value = currentValue;
        saved.priority = currentPriority;
    }
    try {
        style.setProperty(property, value, "important");
    } catch {
        try {
            (style as unknown as Record<string, string>)[property] = value;
        } catch {
            // Ignore unsupported style properties on minimal test DOMs.
        }
    }
}
```

Ensure `restoreDrawingStyles`, `detach...`, listener cleanup remain unchanged and continue calling `restoreElementDrawingStyles`.

- [ ] **Step 4: Run ink tests and typecheck**

```powershell
pnpm test tests/foliate-ink-engine-modules.test.ts
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/features/reader/engines/foliate-ink-interaction.ts tests/foliate-ink-engine-modules.test.ts
git commit -s -m "fix(reader): restore canonical user-select after pen mode" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 3: Selection controller mouse/pen, touch, keyboard, and interruption lifecycle

**Files:**
- Modify: `src/features/reader/engines/foliate-selection.ts`
- Modify: `tests/reader-text-selection.test.ts`
- Modify: `tests/reflow-coordinate-consumers.test.tsx`

- [ ] **Step 1: Add failing controller lifecycle tests**

Add a helper and tests to `tests/reader-text-selection.test.ts` using fake timers. The helper constructs a controlled iframe document and records listeners:

```ts
import { afterEach, beforeEach, vi } from "vitest";
import { FoliateSelectionController } from "../src/features/reader/engines/foliate-selection";
import type { ReaderTextSelection } from "../src/features/reader/lib/selection-payload";

function makeSelectionControllerHarness() {
    const doc = document.implementation.createHTMLDocument("section");
    const listeners = new Map<string, Array<(event: any) => void>>();
    const winListeners = new Map<string, Array<(event: any) => void>>();
    const range = {
        startContainer: { ownerDocument: doc },
        cloneRange: () => range,
        getClientRects: () => [new DOMRect(10, 20, 30, 10)],
        getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
    };
    let selection: { isCollapsed: boolean; rangeCount: number; toString: () => string; getRangeAt: () => typeof range } = {
        isCollapsed: true,
        rangeCount: 0,
        toString: () => "",
        getRangeAt: () => range,
    };
    Object.defineProperty(doc, "getSelection", { configurable: true, value: () => selection });
    const add = (map: Map<string, Array<(event: any) => void>>, type: string, handler: (event: any) => void) => {
        const list = map.get(type) ?? [];
        list.push(handler);
        map.set(type, list);
    };
    const win: any = {
        addEventListener: (type: string, handler: (event: any) => void) => add(winListeners, type, handler),
        matchMedia: () => ({ matches: false }),
    };
    Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
    Object.defineProperty(doc, "addEventListener", {
        configurable: true,
        value: (type: string, handler: (event: any) => void) => add(listeners, type, handler),
    });
    const iframe = {
        contentDocument: doc,
        contentWindow: win,
        getBoundingClientRect: () => new DOMRect(100, 50, 600, 900),
    } as unknown as HTMLIFrameElement;
    const callback = vi.fn();
    const onSelectionInteractionStart = vi.fn();
    const onSelectionDragConfirmed = vi.fn();
    const controller = new FoliateSelectionController({
        getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
        getBook: () => ({}),
        getViewScale: () => 2,
        getCFIFromRange: () => "epubcfi(/6/2!/4/2,/1:0,/1:5)",
        pendingTimeouts: new Set(),
        setSelectionNavLockUntil: () => {},
        getLastAnnotationActivatedAt: () => 0,
        onSelectionInteractionStart,
        onSelectionDragConfirmed,
    });
    (controller as any).attachSelectionListenersToIframe(iframe, 0, callback);
    const fireDoc = (type: string, event: any = {}) => {
        for (const listener of listeners.get(type) ?? []) listener(event);
    };
    const fireWin = (type: string, event: any = {}) => {
        for (const listener of winListeners.get(type) ?? []) listener(event);
    };
    const setSelection = (text: string, collapsed = false) => {
        selection = collapsed
            ? { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range }
            : { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range };
        fireDoc("selectionchange");
    };
    return { controller, callback, onSelectionInteractionStart, onSelectionDragConfirmed, fireDoc, fireWin, setSelection };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});
```

Add the mouse/pen tests:

```ts
describe("FoliateSelectionController one-shot lifecycle", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
    });

    it("does not commit a slow mouse drag until pointerup and commits once", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        h.fireWin("pointermove", { pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        h.fireWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ sectionIndex: 0, cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)", text: "hello" });
    });

    it("discards mouse pointercancel and ignores trailing mouseup/selectionchange", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointercancel", { pointerType: "mouse", pointerId: 1 });
        h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        h.setSelection("hello");
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
    });

    it("ignores compatibility mouse events after touch but accepts a real mouse pointerdown", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).not.toHaveBeenCalled();

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("uses touch settle for native handle drags after touchend and starts one interaction per drag", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello");
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        const startsAfterFirstCommit = h.onSelectionInteractionStart.mock.calls.length;

        h.setSelection("hello world");
        vi.advanceTimersByTime(100);
        h.setSelection("hello world!");
        vi.advanceTimersByTime(100);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(startsAfterFirstCommit + 1);
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(2);
    });

    it("does not commit while Shift+Arrow is held and commits once after Shift release", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("cancels on section pagehide and ignores late pointerup", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pagehide", {});
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(50);
        expect(h.callback).not.toHaveBeenCalled();
    });
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm test tests/reader-text-selection.test.ts`

Expected: FAIL on lifecycle tests.

- [ ] **Step 3: Update `FoliateSelectionHost` and controller selection identity output**

In `foliate-selection.ts` import lifecycle helpers and extend host:

```ts
import {
    SELECTION_CAPTURE_DELAY,
    SELECTION_COMPAT_MOUSE_WINDOW_MS,
    SELECTION_KEYBOARD_SETTLE_DELAY,
    SELECTION_TAP_MAX_DURATION,
    SELECTION_TOUCH_SETTLE_DELAY,
    isDragDistance,
    isTapGesture,
    isValidSectionIndex,
    selectionDistance,
    selectionIdentityKey,
} from "../lib/selection-lifecycle";

export interface FoliateSelectionHost {
    getView: () => any;
    getBook: () => any;
    getViewScale?: () => number;
    getCFIFromRange: (index: number, range: Range) => string;
    pendingTimeouts: Set<number>;
    setSelectionNavLockUntil: (until: number) => void;
    getLastAnnotationActivatedAt: () => number;
    onSelectionCleared?: () => void;
    onViewportTap?: () => void;
    shouldForceViewportTap?: () => boolean;
    onFootnote?: (data: FootnoteData) => void;
    onSelectionInteractionStart?: () => void;
    onSelectionDragConfirmed?: () => void;
}
```

Change `getSelectionFromDocument` return type and loop:

```ts
    private postMessageSelectionKeys = new Map<number, string>();

    getSelectionFromDocument(): { text: string; cfi: string; sectionIndex: number; range: Range } | null {
        ...
                        if (cfi && isValidSectionIndex(content.index)) {
                            return { text, cfi, sectionIndex: content.index, range };
                        }
        ...
    }
```

In `postMessageHandler` for `"foliate-selection"`:
- Call `createReaderTextSelection` with `sectionIndex`.
- Compute `key = selectionIdentityKey({ sectionIndex, cfi, text })`; if `key === this.postMessageSelectionKeys.get(sectionIndex)` skip; else set and callback.
- On `"foliate-selection-cleared"` delete `this.postMessageSelectionKeys.delete(event.data.sectionIndex)` before `onSelectionCleared`.

- [ ] **Step 4: Replace `attachSelectionListenersToIframe` with gesture state machine**

Use the following complete handler implementation inside `attachSelectionListenersToIframe` after the `touchAction` setup. Keep the existing `getEventPoint`, contextmenu/dblclick suppression, postMessage fallback coordinate math, and `clearSelection` behavior; replace the selection-state/event-listeners block with:

```ts
            let lastSelectionKey = "";
            let captureTimeout: number | null = null;
            let keyboardTimeout: number | null = null;
            let lastSelectionCapturedAt = 0;
            let pointer: {
                id: number;
                type: "mouse" | "pen";
                x: number;
                y: number;
                at: number;
                moved: boolean;
                dragConfirmed: boolean;
            } | null = null;
            let touchInputContext = false;
            let touchSequenceActive = false;
            let touchMoved = false;
            let touchSelectionStarted = false;
            let touchDragInteractionStarted = false;
            let pendingLongPress = false;
            let lastTouchStartX = 0;
            let lastTouchStartY = 0;
            let lastTouchEndedAt = 0;
            let lastNonTouchDownAt = 0;
            let touchStartAt = 0;
            let cancelledGesture = false;
            let keyboardInteractionActive = false;
            let lastKeyboardAt = 0;
            const heldKeys = new Set<string>();
            const MOVEMENT_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown", " "]);

            const clearCaptureTimer = () => {
                if (captureTimeout !== null) {
                    window.clearTimeout(captureTimeout);
                    this.host.pendingTimeouts.delete(captureTimeout);
                    captureTimeout = null;
                }
            };
            const clearKeyboardTimer = () => {
                if (keyboardTimeout !== null) {
                    window.clearTimeout(keyboardTimeout);
                    this.host.pendingTimeouts.delete(keyboardTimeout);
                    keyboardTimeout = null;
                }
            };
            const startInteraction = () => {
                lastSelectionKey = "";
                lastSelectionCapturedAt = 0;
                this.host.onSelectionInteractionStart?.();
            };
            const getCurrentSelection = () => {
                const selection = doc.getSelection();
                if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
                const text = selection.toString().trim();
                if (!text) return null;
                const range = selection.getRangeAt(0);
                const cfi = this.host.getCFIFromRange(index, range);
                if (!cfi || !isValidSectionIndex(index)) return null;
                return { selection, range, text, cfi };
            };
            const currentSelectionKey = () => {
                const current = getCurrentSelection();
                return current ? selectionIdentityKey({ sectionIndex: index, cfi: current.cfi, text: current.text }) : "";
            };
            const isCompatibilityMouse = (event: unknown) =>
                Date.now() - lastTouchEndedAt <= SELECTION_COMPAT_MOUSE_WINDOW_MS
                && lastTouchEndedAt >= lastNonTouchDownAt
                && pointer === null
                && !(event && (event as { pointerType?: string }).pointerType);
            const isTouchLike = (event: { pointerType?: string } | undefined) => event?.pointerType === "touch";
            const clearGestureState = () => {
                clearCaptureTimer();
                clearKeyboardTimer();
                pointer = null;
                touchSequenceActive = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                pendingLongPress = false;
                heldKeys.clear();
                keyboardInteractionActive = false;
            };

            const scheduleSelectionCapture = (
                event?: MouseEvent | PointerEvent | TouchEvent,
                delay: number = SELECTION_CAPTURE_DELAY,
            ) => {
                clearCaptureTimer();
                const timerId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(timerId);
                    captureTimeout = null;
                    if (!this.host.getView()) return;
                    try {
                        const current = getCurrentSelection();
                        if (!current) {
                            if (lastSelectionKey) {
                                lastSelectionKey = "";
                                this.host.onSelectionCleared?.();
                            }
                            return;
                        }
                        const selectionKey = selectionIdentityKey({
                            sectionIndex: index,
                            cfi: current.cfi,
                            text: current.text,
                        });
                        if (selectionKey === lastSelectionKey) return;

                        const scale = normalizeViewScale(this.host.getViewScale?.() ?? 1);
                        let payload: ReaderTextSelection | null = null;
                        try {
                            payload = createReaderTextSelection({
                                sectionIndex: index,
                                cfi: current.cfi,
                                text: current.text,
                                anchor: typeof current.range.cloneRange === "function" ? current.range.cloneRange() : current.range,
                                viewScale: scale,
                            });
                        } catch {
                            payload = null;
                        }
                        if (!payload) {
                            try {
                                const rect = current.range.getBoundingClientRect();
                                const point = getEventPoint(event) ?? { x: rect.left + rect.width / 2, y: rect.top };
                                const iframeRect = iframe.getBoundingClientRect();
                                const syntheticEvent = new MouseEvent("mouseup", {
                                    clientX: iframeRect.left + point.x * scale,
                                    clientY: iframeRect.top + point.y * scale,
                                    bubbles: true,
                                });
                                payload = createReaderTextSelection({
                                    sectionIndex: index,
                                    cfi: current.cfi,
                                    text: current.text,
                                    anchor: syntheticEvent,
                                    viewScale: scale,
                                });
                            } catch {
                                payload = null;
                            }
                        }
                        if (!payload) return;
                        lastSelectionKey = selectionKey;
                        lastSelectionCapturedAt = Date.now();
                        this.host.setSelectionNavLockUntil(Date.now() + 2000);
                        if (touchInputContext) {
                            // A new selection-changing handle drag starts a fresh
                            // interaction on its first change; after commit reset the
                            // flags for the next drag.
                            touchSelectionStarted = false;
                            touchDragInteractionStarted = false;
                        }
                        try {
                            callback(payload);
                        } catch {
                        }
                    } catch {
                    }
                }, delay);
                captureTimeout = timerId;
                this.host.pendingTimeouts.add(timerId);
            };

            const scheduleTouchSettle = (event?: TouchEvent | PointerEvent, delay = SELECTION_TOUCH_SETTLE_DELAY) => {
                scheduleSelectionCapture(event as TouchEvent | PointerEvent | MouseEvent | undefined, delay);
            };
            const scheduleKeyboardCommit = () => {
                clearKeyboardTimer();
                const timerId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(timerId);
                    keyboardTimeout = null;
                    if (heldKeys.size > 0) return;
                    scheduleSelectionCapture(undefined, 0);
                }, SELECTION_KEYBOARD_SETTLE_DELAY);
                keyboardTimeout = timerId;
                this.host.pendingTimeouts.add(timerId);
            };
            const probeLongPress = (event?: TouchEvent | PointerEvent) => {
                if (touchMoved || cancelledGesture) return;
                pendingLongPress = true;
                const check = () => {
                    if (!pendingLongPress || touchMoved) return;
                    const current = getCurrentSelection();
                    if (current) {
                        pendingLongPress = false;
                        touchInputContext = true;
                        if (!touchSelectionStarted) {
                            touchSelectionStarted = true;
                            touchDragInteractionStarted = false;
                            startInteraction();
                        }
                        scheduleTouchSettle(event);
                    }
                };
                const timerId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(timerId);
                    check();
                }, 30);
                this.host.pendingTimeouts.add(timerId);
                const laterId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(laterId);
                    check();
                }, 80);
                this.host.pendingTimeouts.add(laterId);
            };

            doc.addEventListener("contextmenu", (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); }, true);
            win.addEventListener("contextmenu", (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); }, true);
            const suppressDoubleTapZoom = (event: Event) => event.preventDefault();
            doc.addEventListener("dblclick", suppressDoubleTapZoom, true);
            win.addEventListener("dblclick", suppressDoubleTapZoom, true);

            win.addEventListener("pointerdown", (event: PointerEvent) => {
                if (!event.isPrimary || event.button !== 0) return;
                if (isTouchLike(event)) return;
                cancelledGesture = false;
                clearKeyboardTimer();
                heldKeys.clear();
                keyboardInteractionActive = false;
                lastNonTouchDownAt = Date.now();
                pointer = {
                    id: typeof event.pointerId === "number" ? event.pointerId : 1,
                    type: event.pointerType === "pen" ? "pen" : "mouse",
                    x: event.clientX,
                    y: event.clientY,
                    at: Date.now(),
                    moved: false,
                    dragConfirmed: false,
                };
                touchInputContext = false;
                touchSequenceActive = false;
                pendingLongPress = false;
                startInteraction();
            }, true);

            win.addEventListener("pointermove", (event: PointerEvent) => {
                if (isTouchLike(event) && pointer === null) return;
                if (!pointer || pointer.id !== (typeof event.pointerId === "number" ? event.pointerId : pointer.id)) return;
                const distance = selectionDistance(event.clientX - pointer.x, event.clientY - pointer.y);
                if (isDragDistance(distance)) {
                    pointer.moved = true;
                    if (!pointer.dragConfirmed) {
                        pointer.dragConfirmed = true;
                        this.host.onSelectionDragConfirmed?.();
                    }
                }
            }, true);

            const handleTouchStart = (event: TouchEvent) => {
                const touch = event.changedTouches?.[0] ?? event.touches?.[0];
                touchStartAt = Date.now();
                touchSequenceActive = true;
                touchMoved = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                cancelledGesture = false;
                pendingLongPress = false;
                lastNonTouchDownAt = 0;
                if (touch) {
                    lastTouchStartX = touch.clientX;
                    lastTouchStartY = touch.clientY;
                }
            };
            const markTouchMoved = (touch?: { clientX: number; clientY: number }) => {
                if (!touch) return;
                if (isDragDistance(selectionDistance(touch.clientX - lastTouchStartX, touch.clientY - lastTouchStartY))) {
                    touchMoved = true;
                    pendingLongPress = false;
                    if (touchInputContext) touchInputContext = false;
                }
            };

            win.addEventListener("touchstart", (event: TouchEvent) => handleTouchStart(event), { capture: true, passive: true });
            win.addEventListener("touchmove", (event: TouchEvent) => {
                markTouchMoved(event.changedTouches?.[0] ?? event.touches?.[0]);
            }, { capture: true, passive: true });

            win.addEventListener("pointercancel", (event: PointerEvent) => {
                if (isTouchLike(event)) {
                    if (touchMoved) {
                        touchInputContext = false;
                        pendingLongPress = false;
                        return;
                    }
                    probeLongPress(event);
                    return;
                }
                pointer = null;
                cancelledGesture = true;
                clearCaptureTimer();
                clearKeyboardTimer();
                touchInputContext = false;
                pendingLongPress = false;
            }, true);

            win.addEventListener("touchend", (event: TouchEvent) => {
                lastTouchEndedAt = Date.now();
                touchSequenceActive = false;
                if (touchMoved) return;
                const touch = event.changedTouches?.[0];
                const current = getCurrentSelection();
                if (touchInputContext || touchSelectionStarted || current) {
                    if (!touchSelectionStarted && current) {
                        touchInputContext = true;
                        touchSelectionStarted = true;
                        touchDragInteractionStarted = false;
                        startInteraction();
                    }
                    if (touchInputContext || touchSelectionStarted) scheduleTouchSettle(event);
                }
                const elapsed = Date.now() - touchStartAt;
                const distance = touch ? selectionDistance(touch.clientX - lastTouchStartX, touch.clientY - lastTouchStartY) : 0;
                const isTap = isTapGesture({ distance, elapsed, moved: touchMoved });
                if (!isTap) return;
                const TAP_DEDUP_MS = 150;
                if (Date.now() - this.lastTapNotifiedAt < TAP_DEDUP_MS) return;
                if (Date.now() - lastSelectionCapturedAt < 420) return;
                if (current && !this.shouldForceViewportTap()) return;
                this.notifyViewportTap((event.target as EventTarget | null) ?? null);
            }, { capture: true, passive: true });

            win.addEventListener("touchcancel", (event: TouchEvent) => {
                lastTouchEndedAt = Date.now();
                touchSequenceActive = false;
                if (touchMoved) {
                    touchInputContext = false;
                    pendingLongPress = false;
                    return;
                }
                probeLongPress(event);
            }, { capture: true, passive: true });

            doc.addEventListener("selectionchange", () => {
                const sel = doc.getSelection();
                const nonCollapsed = Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
                if (nonCollapsed) this.host.setSelectionNavLockUntil(Date.now() + 2000);
                if (pointer) return;
                if (touchSequenceActive || touchInputContext || pendingLongPress) {
                    if (!nonCollapsed) {
                        touchInputContext = false;
                        touchSelectionStarted = false;
                        touchDragInteractionStarted = false;
                        pendingLongPress = false;
                        if (lastSelectionKey) scheduleSelectionCapture(undefined, SELECTION_CAPTURE_DELAY);
                        return;
                    }
                    if (!touchInputContext) {
                        touchInputContext = true;
                        touchSelectionStarted = true;
                        touchDragInteractionStarted = false;
                        startInteraction();
                    } else if (touchSelectionStarted && lastSelectionKey) {
                        const key = currentSelectionKey();
                        if (key && key !== lastSelectionKey && !touchDragInteractionStarted) {
                            touchDragInteractionStarted = true;
                            startInteraction();
                            touchSelectionStarted = true;
                        }
                    }
                    pendingLongPress = false;
                    scheduleTouchSettle();
                    return;
                }
                if (!nonCollapsed) {
                    if (lastSelectionKey) scheduleSelectionCapture(undefined, SELECTION_CAPTURE_DELAY);
                    return;
                }
                const shiftHeld = heldKeys.has("Shift");
                const movementHeld = [...heldKeys].some((key) => MOVEMENT_KEYS.has(key));
                if (shiftHeld || movementHeld) return;
                if (keyboardInteractionActive || Date.now() - lastKeyboardAt < 500) {
                    scheduleKeyboardCommit();
                    return;
                }
                scheduleSelectionCapture(undefined, SELECTION_CAPTURE_DELAY);
            }, true);

            win.addEventListener("mouseup", (event: MouseEvent) => {
                if (isCompatibilityMouse(event)) return;
                if (cancelledGesture) return;
                clearCaptureTimer();
                scheduleSelectionCapture(event, SELECTION_CAPTURE_DELAY);
            }, true);

            win.addEventListener("pointerup", (event: PointerEvent) => {
                if (isTouchLike(event)) return;
                if (!event.isPrimary || event.button !== 0) {
                    pointer = null;
                    return;
                }
                if (cancelledGesture) {
                    pointer = null;
                    return;
                }
                const active = pointer;
                const elapsed = active ? Date.now() - active.at : 0;
                const distance = active ? selectionDistance(event.clientX - active.x, event.clientY - active.y) : 0;
                const isTap = active
                    ? isTapGesture({ distance, elapsed, moved: active.moved })
                    : false;
                pointer = null;
                clearCaptureTimer();
                scheduleSelectionCapture(event, SELECTION_CAPTURE_DELAY);
                if (!isTap) return;
                const TAP_DEDUP_MS = 150;
                if (Date.now() - this.lastTapNotifiedAt < TAP_DEDUP_MS) return;
                if (Date.now() - lastSelectionCapturedAt < 420) return;
                const current = getCurrentSelection();
                if (current && !this.shouldForceViewportTap()) return;
                this.notifyViewportTap(event.target);
            }, true);

            win.addEventListener("keydown", (event: KeyboardEvent) => {
                const target = event.target as HTMLElement | null;
                if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
                touchInputContext = false;
                lastKeyboardAt = Date.now();
                if (event.key === "Escape") {
                    clearKeyboardTimer();
                    keyboardInteractionActive = false;
                    heldKeys.clear();
                    return;
                }
                heldKeys.add(event.key);
                const isSelectionKey = event.key === "Shift" || MOVEMENT_KEYS.has(event.key) || (event.ctrlKey && event.key.toLowerCase() === "a");
                if (isSelectionKey && !keyboardInteractionActive) {
                    keyboardInteractionActive = true;
                    startInteraction();
                }
                if (heldKeys.has("Shift") || [...heldKeys].some((key) => MOVEMENT_KEYS.has(key))) {
                    clearKeyboardTimer();
                }
            }, true);

            win.addEventListener("keyup", (event: KeyboardEvent) => {
                touchInputContext = false;
                heldKeys.delete(event.key);
                const shiftHeld = heldKeys.has("Shift");
                const movementHeld = [...heldKeys].some((key) => MOVEMENT_KEYS.has(key));
                if (shiftHeld || movementHeld) return;
                const current = getCurrentSelection();
                if (keyboardInteractionActive || current) scheduleKeyboardCommit();
            }, true);

            const cancelForInterruption = () => {
                clearGestureState();
                cancelledGesture = false;
            };
            win.addEventListener("pagehide", cancelForInterruption);
            win.addEventListener("unload", cancelForInterruption);
            win.addEventListener("blur", cancelForInterruption);
            if (typeof window !== "undefined") {
                window.addEventListener("blur", cancelForInterruption);
                const onVisibility = () => {
                    if (document.visibilityState === "hidden") cancelForInterruption();
                };
                document.addEventListener("visibilitychange", onVisibility);
            }
```

- [ ] **Step 5: Update existing coordinate/consumer tests for new defaults**

In `tests/reflow-coordinate-consumers.test.tsx`, the fallback tests dispatch `mouseup` directly; with compatibility guard they should still commit because no touch preceded. Ensure `win.matchMedia` is present (already is). Adjust expected `clearSelection`/token behavior only where new `getSelectionFromDocument` return shape or payload `sectionIndex` is asserted.

- [ ] **Step 6: Run targeted tests and fix type errors**

```powershell
pnpm test tests/reader-text-selection.test.ts tests/reflow-coordinate-consumers.test.tsx
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/features/reader/engines/foliate-selection.ts tests/reader-text-selection.test.ts tests/reflow-coordinate-consumers.test.tsx
git commit -s -m "fix(reader): commit reflow selections once per gesture" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 4: Fallback injected script parity and parent-side identity dedup

**Files:**
- Modify: `src/features/reader/engines/foliate-selection.ts`
- Modify: `tests/reader-text-selection.test.ts`

- [ ] **Step 1: Add failing fallback parity tests**

Append tests to `tests/reader-text-selection.test.ts` that evaluate the injected script using a lightweight fake iframe window:

```ts
it("deduplicates fallback postMessage selections by section, cfi, and text", () => {
    const doc = document.implementation.createHTMLDocument("fallback");
    const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
    Object.defineProperty(doc, "defaultView", { configurable: true, value: { frameElement: frame, matchMedia: () => ({ matches: false }) } });
    const range = { cloneRange: () => range, getClientRects: () => [new DOMRect(10, 20, 30, 10)], getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
    Object.defineProperty(doc, "getSelection", {
        configurable: true,
        value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }),
    });
    const callback = vi.fn();
    let cfi = "cfi-a";
    const controller = new FoliateSelectionController({
        getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
        getBook: () => ({}),
        getViewScale: () => 1,
        getCFIFromRange: () => cfi,
        pendingTimeouts: new Set(),
        setSelectionNavLockUntil: () => {},
        getLastAnnotationActivatedAt: () => 0,
    });
    controller.setupIframeSelectionListener(callback);
    const message = (sectionIndex: number) => window.dispatchEvent(new MessageEvent("message", {
        source: window,
        data: { type: "foliate-selection", sectionIndex, text: "hello", clientX: 20, clientY: 30, rect: { left: 10, top: 15, width: 40, height: 18 } },
    }));
    message(0);
    message(0);
    expect(callback).toHaveBeenCalledTimes(1);
    cfi = "cfi-b";
    message(0);
    expect(callback).toHaveBeenCalledTimes(2);
    controller.destroy();
});
```

Add a fallback script lifecycle test that captures the appended script text and executes it inside a minimal `new Function` wrapper is brittle; instead assert behavior through a test helper that calls `(controller as any).injectSelectionScript(doc, 0)`, reads the appended script’s `textContent`, runs it with `window.eval` in jsdom, then dispatches touch/mouse events. Include this concrete test helper in the test file:

```ts
it("uses touch settle in the injected fallback script and ignores compatibility mouseup", async () => {
    vi.useFakeTimers();
    const doc = document.implementation.createHTMLDocument("fallback-script");
    const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
    const win: any = { frameElement: frame, matchMedia: () => ({ matches: false }), parent: { postMessage: vi.fn() } };
    Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
    const range = { getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
    let selected = false;
    Object.defineProperty(doc, "getSelection", {
        configurable: true,
        value: () => selected
            ? { isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }
            : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range },
    });
    const controller = new FoliateSelectionController({
        getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
        getBook: () => ({}),
        getCFIFromRange: () => "cfi",
        pendingTimeouts: new Set(),
        setSelectionNavLockUntil: () => {},
        getLastAnnotationActivatedAt: () => 0,
    });
    (controller as any).injectSelectionScript(doc, 0);
    const script = doc.head.querySelector("script") as HTMLScriptElement;
    const run = new Function("window", "document", "setTimeout", "clearTimeout", script.textContent ?? "");
    run(win, doc, window.setTimeout.bind(window), window.clearTimeout.bind(window));
    doc.dispatchEvent(new Event("touchstart"));
    selected = true;
    doc.dispatchEvent(new Event("touchend"));
    doc.dispatchEvent(new Event("selectionchange"));
    doc.dispatchEvent(new MouseEvent("mouseup"));
    vi.advanceTimersByTime(100);
    expect(win.parent.postMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(win.parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "foliate-selection", sectionIndex: 0 }), "*");
    controller.destroy();
    vi.useRealTimers();
});
```

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm test tests/reader-text-selection.test.ts -t "fallback"`

Expected: FAIL; fallback currently posts text-only dedup and commits on timers without settle/context.

- [ ] **Step 3: Rewrite `injectSelectionScript` with parity state**

Replace the script text in `injectSelectionScript` with a self-contained version using the same state rules. Use these exact constants and helper structure inside the script string (remember `${index}` interpolation):

```ts
        script.textContent = `
            (function() {
                let lastSelection = '';
                let captureTimer = null;
                let keyboardTimer = null;
                let pointer = null;
                let touchInputContext = false;
                let touchSequenceActive = false;
                let touchMoved = false;
                let touchSelectionStarted = false;
                let touchDragInteractionStarted = false;
                let pendingLongPress = false;
                let lastTouchX = 0, lastTouchY = 0, touchStartAt = 0;
                let lastTouchEndedAt = 0, lastNonTouchDownAt = 0;
                let cancelledGesture = false;
                const heldKeys = new Set();
                const CAPTURE_DELAY = 12;
                const TOUCH_SETTLE_DELAY = 260;
                const KEYBOARD_SETTLE_DELAY = 180;
                const TAP_MAX_DISTANCE = 10;
                const TAP_MAX_DURATION = 400;
                const COMPAT_WINDOW = 1000;
                const MOVEMENT_KEYS = new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown',' ']);
                function selectionData() {
                    var sel = document.getSelection();
                    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
                    var text = sel.toString().trim();
                    if (!text) return null;
                    return { sel: sel, text: text, range: sel.getRangeAt(0) };
                }
                function clearCapture() { if (captureTimer !== null) { clearTimeout(captureTimer); captureTimer = null; } }
                function clearKeyboard() { if (keyboardTimer !== null) { clearTimeout(keyboardTimer); keyboardTimer = null; } }
                function postSelection(clientX, clientY) {
                    var data = selectionData();
                    if (!data) {
                        if (lastSelection) {
                            window.parent.postMessage({ type: 'foliate-selection-cleared', sectionIndex: ${index} }, '*');
                        }
                        lastSelection = '';
                        return false;
                    }
                    var rect = data.range.getBoundingClientRect();
                    lastSelection = data.text;
                    window.parent.postMessage({
                        type: 'foliate-selection',
                        sectionIndex: ${index},
                        text: data.text,
                        clientX: Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2,
                        clientY: Number.isFinite(clientY) ? clientY : rect.top,
                        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                    }, '*');
                    if (touchInputContext) {
                        touchSelectionStarted = false;
                        touchDragInteractionStarted = false;
                    }
                    return true;
                }
                function scheduleCapture(delay, x, y) {
                    clearCapture();
                    captureTimer = setTimeout(function() {
                        captureTimer = null;
                        postSelection(x, y);
                    }, delay);
                }
                function scheduleTouchSettle(x, y) { scheduleCapture(TOUCH_SETTLE_DELAY, x, y); }
                function scheduleKeyboard() {
                    clearKeyboard();
                    keyboardTimer = setTimeout(function() {
                        keyboardTimer = null;
                        if (heldKeys.size > 0) return;
                        scheduleCapture(0);
                    }, KEYBOARD_SETTLE_DELAY);
                }
                function emitStart() {
                    window.parent.postMessage({ type: 'foliate-selection-interaction-start', sectionIndex: ${index} }, '*');
                }
                function emitDragConfirmed() {
                    window.parent.postMessage({ type: 'foliate-selection-drag-confirmed', sectionIndex: ${index} }, '*');
                }
                function startTouchInteraction() {
                    touchSelectionStarted = true;
                    touchDragInteractionStarted = false;
                    emitStart();
                }
                function probeLongPress(x, y) {
                    if (touchMoved || cancelledGesture) return;
                    pendingLongPress = true;
                    [30, 80].forEach(function(delay) {
                        setTimeout(function() {
                            if (!pendingLongPress || touchMoved) return;
                            if (!selectionData()) return;
                            pendingLongPress = false;
                            if (!touchInputContext) {
                                touchInputContext = true;
                                startTouchInteraction();
                            }
                            scheduleTouchSettle(x, y);
                        }, delay);
                    });
                }
                document.addEventListener('pointerdown', function(e) {
                    if (!e.isPrimary || e.button !== 0) return;
                    if (e.pointerType === 'touch') return;
                    cancelledGesture = false;
                    clearKeyboard();
                    heldKeys.clear();
                    lastNonTouchDownAt = Date.now();
                    touchInputContext = false;
                    touchSequenceActive = false;
                    pendingLongPress = false;
                    pointer = { id: typeof e.pointerId === 'number' ? e.pointerId : 1, x: e.clientX, y: e.clientY, at: Date.now(), moved: false, confirmed: false };
                    emitStart();
                }, true);
                document.addEventListener('pointermove', function(e) {
                    if (!pointer) return;
                    if (typeof e.pointerId === 'number' && e.pointerId !== pointer.id) return;
                    if (Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) > TAP_MAX_DISTANCE) {
                        pointer.moved = true;
                        if (!pointer.confirmed) {
                            pointer.confirmed = true;
                            emitDragConfirmed();
                        }
                    }
                }, true);
                function onTouchStart(e) {
                    var t = (e.changedTouches && e.changedTouches[0]) || null;
                    touchStartAt = Date.now();
                    touchSequenceActive = true;
                    touchMoved = false;
                    touchSelectionStarted = false;
                    touchDragInteractionStarted = false;
                    cancelledGesture = false;
                    pendingLongPress = false;
                    lastNonTouchDownAt = 0;
                    if (t) { lastTouchX = t.clientX; lastTouchY = t.clientY; }
                }
                function onTouchMove(e) {
                    var t = (e.changedTouches && e.changedTouches[0]) || null;
                    if (t && Math.hypot(t.clientX - lastTouchX, t.clientY - lastTouchY) > TAP_MAX_DISTANCE) {
                        touchMoved = true;
                        pendingLongPress = false;
                        if (touchInputContext) touchInputContext = false;
                    }
                }
                document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
                document.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
                document.addEventListener('pointercancel', function(e) {
                    if (e.pointerType === 'touch') {
                        if (touchMoved) { touchInputContext = false; pendingLongPress = false; return; }
                        probeLongPress(e.clientX, e.clientY);
                        return;
                    }
                    pointer = null;
                    cancelledGesture = true;
                    touchInputContext = false;
                    pendingLongPress = false;
                    clearCapture();
                    clearKeyboard();
                }, true);
                document.addEventListener('touchend', function(e) {
                    lastTouchEndedAt = Date.now();
                    touchSequenceActive = false;
                    var t = (e.changedTouches && e.changedTouches[0]) || null;
                    if (touchMoved) return;
                    var data = selectionData();
                    if (touchInputContext || touchSelectionStarted || data) {
                        if (!touchSelectionStarted && data) {
                            touchInputContext = true;
                            startTouchInteraction();
                        }
                        if (touchInputContext || touchSelectionStarted) scheduleTouchSettle(t ? t.clientX : undefined, t ? t.clientY : undefined);
                    }
                    var elapsed = Date.now() - touchStartAt;
                    var distance = t ? Math.hypot(t.clientX - lastTouchX, t.clientY - lastTouchY) : 0;
                    var isTap = !touchMoved && elapsed <= TAP_MAX_DURATION && distance <= TAP_MAX_DISTANCE;
                    if (!isTap) return;
                    var hasSel = Boolean(data);
                    if (hasSel) return;
                    window.parent.postMessage({ type: 'foliate-tap', sectionIndex: ${index}, hasSelection: false }, '*');
                }, { capture: true, passive: true });
                document.addEventListener('touchcancel', function(e) {
                    lastTouchEndedAt = Date.now();
                    touchSequenceActive = false;
                    if (touchMoved) { touchInputContext = false; pendingLongPress = false; return; }
                    var t = (e.changedTouches && e.changedTouches[0]) || null;
                    probeLongPress(t ? t.clientX : undefined, t ? t.clientY : undefined);
                }, { capture: true, passive: true });
                document.addEventListener('contextmenu', function(e) { e.preventDefault(); e.stopPropagation(); }, true);
                document.addEventListener('mouseup', function(e) {
                    if (Date.now() - lastTouchEndedAt <= COMPAT_WINDOW && lastTouchEndedAt >= lastNonTouchDownAt && !pointer) return;
                    if (cancelledGesture) return;
                    clearCapture();
                    scheduleCapture(CAPTURE_DELAY, e.clientX, e.clientY);
                }, true);
                document.addEventListener('pointerup', function(e) {
                    if (e.pointerType === 'touch') return;
                    var active = pointer;
                    var isTap = active ? (!active.moved && Date.now() - active.at <= TAP_MAX_DURATION && Math.hypot(e.clientX - active.x, e.clientY - active.y) <= TAP_MAX_DISTANCE) : false;
                    pointer = null;
                    if (cancelledGesture) return;
                    clearCapture();
                    scheduleCapture(CAPTURE_DELAY, e.clientX, e.clientY);
                    if (!isTap) return;
                    if (selectionData()) return;
                    window.parent.postMessage({ type: 'foliate-tap', sectionIndex: ${index}, hasSelection: false }, '*');
                }, true);
                document.addEventListener('selectionchange', function() {
                    var data = selectionData();
                    if (data) window.dispatchEvent(new Event('modu-selection-nav-lock'));
                    if (pointer) return;
                    if (touchSequenceActive || touchInputContext || pendingLongPress) {
                        if (!data) {
                            touchInputContext = false;
                            touchSelectionStarted = false;
                            touchDragInteractionStarted = false;
                            pendingLongPress = false;
                            if (lastSelection) scheduleCapture(CAPTURE_DELAY);
                            return;
                        }
                        if (!touchInputContext) {
                            touchInputContext = true;
                            startTouchInteraction();
                        } else if (touchSelectionStarted && lastSelection && !touchDragInteractionStarted) {
                            var current = data.text + '|' + (data.range.startOffset ?? 0) + '|' + (data.range.endOffset ?? 0);
                            if (current !== lastSelection) {
                                touchDragInteractionStarted = true;
                                emitStart();
                            }
                        }
                        pendingLongPress = false;
                        scheduleTouchSettle();
                        return;
                    }
                    if (!data) {
                        if (lastSelection) scheduleCapture(CAPTURE_DELAY);
                        return;
                    }
                    if (heldKeys.has('Shift') || Array.from(heldKeys).some(function(k) { return MOVEMENT_KEYS.has(k); })) return;
                    scheduleKeyboard();
                }, true);
                document.addEventListener('keydown', function(e) {
                    touchInputContext = false;
                    if (e.key === 'Escape') { clearKeyboard(); heldKeys.clear(); return; }
                    heldKeys.add(e.key);
                    if (e.key === 'Shift' || MOVEMENT_KEYS.has(e.key) || (e.ctrlKey && e.key.toLowerCase() === 'a')) emitStart();
                    if (heldKeys.has('Shift') || Array.from(heldKeys).some(function(k) { return MOVEMENT_KEYS.has(k); })) clearKeyboard();
                }, true);
                document.addEventListener('keyup', function(e) {
                    touchInputContext = false;
                    heldKeys.delete(e.key);
                    if (heldKeys.has('Shift') || Array.from(heldKeys).some(function(k) { return MOVEMENT_KEYS.has(k); })) return;
                    if (selectionData()) scheduleKeyboard();
                }, true);
                window.addEventListener('pagehide', function() { pointer = null; touchInputContext = false; touchSequenceActive = false; pendingLongPress = false; heldKeys.clear(); clearCapture(); clearKeyboard(); });
                window.addEventListener('blur', function() { pointer = null; touchInputContext = false; touchSequenceActive = false; pendingLongPress = false; heldKeys.clear(); clearCapture(); clearKeyboard(); });
            })();
        `;
```

In `postMessageHandler`, handle the two new script messages:
```ts
                } else if (event.data?.type === "foliate-selection-interaction-start") {
                    this.host.onSelectionInteractionStart?.();
                } else if (event.data?.type === "foliate-selection-drag-confirmed") {
                    this.host.onSelectionDragConfirmed?.();
                } else if (event.data?.type === "foliate-selection-cleared") {
                    if (typeof event.data?.sectionIndex === "number") {
                        this.postMessageSelectionKeys.delete(event.data.sectionIndex);
                    }
                    this.host.onSelectionCleared?.();
                }
```
- [ ] **Step 4: Run tests and typecheck**

```powershell
pnpm test tests/reader-text-selection.test.ts
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/features/reader/engines/foliate-selection.ts tests/reader-text-selection.test.ts
git commit -s -m "fix(reader): mirror one-shot selection rules in fallback script" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 5: Engine/Viewport gesture-start and live selection bridge

**Files:**
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/hooks/useDocumentReader.ts`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Modify: `tests/reflow-coordinate-consumers.test.tsx`

- [ ] **Step 1: Add failing bridge tests**

In `tests/reflow-coordinate-consumers.test.tsx`, update the existing show-annotation tests to expect `sectionIndex: 0` when event detail index is 0, and add a test for `getSelectionFromDocument`:

```ts
it("includes the section index in engine live selection lookup", () => {
    const engine = new FoliateEngine();
    const doc = documentWithFrame(
        document.implementation.createHTMLDocument("section"),
        frameWithRect(new DOMRect(100, 50, 400, 600)),
    );
    const range = {
        startContainer: { ownerDocument: doc },
        cloneRange: () => range,
        getClientRects: () => [new DOMRect(10, 20, 30, 10)],
        getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
    };
    Object.defineProperty(doc, "getSelection", {
        configurable: true,
        value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }),
    });
    Object.assign(engine as any, {
        view: { renderer: { getContents: () => [{ index: 2, doc }] } },
        book: {},
        selectionController: {
            getSelectionFromDocument: () => ({ text: "hello", cfi: "cfi", sectionIndex: 2, range }),
        },
    });
    expect(engine.getSelectionFromDocument()).toMatchObject({ text: "hello", cfi: "cfi", sectionIndex: 2 });
    engine.destroy();
});
```

- [ ] **Step 2: Run test and verify failure**

Run: `pnpm test tests/reflow-coordinate-consumers.test.tsx -t "section index"`

Expected: FAIL until engine return type/sectionIndex wiring is updated.

- [ ] **Step 3: Update `FoliateEngine`**

Add options:

```ts
    onSelectionInteractionStart?: () => void;
    onSelectionDragConfirmed?: () => void;
```

Pass through to selection controller host:

```ts
            onSelectionInteractionStart: () => this.options.onSelectionInteractionStart?.(),
            onSelectionDragConfirmed: () => this.options.onSelectionDragConfirmed?.(),
```

Update `getSelectionFromDocument` signature/body:

```ts
    getSelectionFromDocument(): { text: string; cfi: string; sectionIndex: number; range: Range } | null {
        return this.selectionController.getSelectionFromDocument();
    }
```

In `show-annotation` handler destructure `index` and pass `sectionIndex` in both `createReaderTextSelection` calls:

```ts
            const { value, range, index } = e.detail;
            const sectionIndex = typeof index === "number" && index >= 0 ? index : 0;
```

- [ ] **Step 4: Update `useDocumentReader` interface and wiring**

In `UseDocumentReaderOptions` add:

```ts
    onSelectionInteractionStart?: () => void;
    onSelectionDragConfirmed?: () => void;
```

In `UseDocumentReaderReturn` change getSelection type to:

```ts
    getSelection: () => { text: string; cfi: string; sectionIndex: number } | null;
```

In `new FoliateEngine({ ... })` wiring add:

```ts
            onSelectionInteractionStart: () => callbacksRef.current.onSelectionInteractionStart?.(),
            onSelectionDragConfirmed: () => callbacksRef.current.onSelectionDragConfirmed?.(),
```

- [ ] **Step 5: Update `ReaderViewport` props and handle**

In `ReaderViewportProps` add:

```ts
    onSelectionInteractionStart?: () => void;
    onSelectionDragConfirmed?: () => void;
```

In `ReaderViewportHandle` add:

```ts
    getSelectionFromDocument: () => { text: string; cfi: string; sectionIndex: number } | null;
```

Pass props to `useDocumentReader({ ... })`:

```ts
        onSelectionInteractionStart,
        onSelectionDragConfirmed,
```

In `useImperativeHandle` add:

```ts
        getSelectionFromDocument: () => getSelection(),
```

- [ ] **Step 6: Run tests and typecheck**

```powershell
pnpm test tests/reflow-coordinate-consumers.test.tsx tests/reader-callback-freshness.test.tsx
pnpm typecheck
```

Expected: PASS.

- [ ] **Step 7: Commit**

```powershell
git add src/features/reader/engines/foliate-engine.ts src/features/reader/hooks/useDocumentReader.ts src/features/reader/components/ReaderViewport.tsx tests/reflow-coordinate-consumers.test.tsx
git commit -s -m "refactor(reader): bridge selection interaction and live lookup" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 6: Hook stale-safe commit, failure retention, and bubble/popover behavior

**Files:**
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`
- Modify: `src/features/reader/Reader.tsx`
- Modify: `tests/reflow-highlight-tool.test.tsx`

- [ ] **Step 1: Update test harness and add failing hook behavior tests**

In `tests/reflow-highlight-tool.test.tsx`, update `selection` factory to include `sectionIndex` (Task 1 already did) and add reader handle methods:

```ts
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
```

The harness handle exposes `getSelectionFromDocument`; tests can override it to return the matching live selection before resolving pending creation. Add tests:

```ts
    it("hides old SelectionBubble on interaction start and only closes popover after drag confirmation", async () => {
        const harness = mountHook({ activeTool: "none" });
        cleanup = harness.unmount;
        await act(async () => {
            await harness.latest.handleTextSelected(selection("epubcfi(/6/2!/4/2,/1:0,/1:5)", "hello"));
        });
        expect(harness.latest.reflowSelection).not.toBeNull();
        act(() => harness.latest.handleSelectionInteractionStart());
        expect(harness.latest.reflowSelection).toBeNull();
        expect(harness.readerHandle.clearSelection).not.toHaveBeenCalled();
        expect(harness.latest.showColorPicker).toBe(false);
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
        harness.readerHandle.getSelectionFromDocument = () => ({ sectionIndex: 0, cfi: payload.cfi, text: payload.text });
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
        harness.readerHandle.addHighlight.mockResolvedValueOnce(makeAnnotation({ location: payload.cfi, selectedText: payload.text }));
        act(() => harness.latest.handleSelectionInteractionStart());
        await act(async () => { await harness.latest.handleTextSelected(payload); });
        expect(harness.readerHandle.addHighlight).toHaveBeenCalledTimes(2);
    });
```

- [ ] **Step 2: Run tests and verify failure**

Run: `pnpm test tests/reflow-highlight-tool.test.tsx -t "interaction start|live identity|failed attempt"`

Expected: FAIL because hook does not yet expose handlers/conditional cleanup.

- [ ] **Step 3: Update hook state helpers and return API**

In `useReaderAnnotationsAndDictionary.ts`, import lifecycle helpers:

```ts
import { matchesSelectionIdentity } from "../lib/selection-lifecycle";
```

Add transient reset helper before `closeHighlightPopover`:

```ts
    const resetTransientSelectionUi = useCallback(() => {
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
    }, []);

    const handleSelectionInteractionStart = useCallback(() => {
        selectionInteractionSeqRef.current += 1;
        setReflowSelection(null);
    }, []);

    const handleSelectionDragConfirmed = useCallback(() => {
        resetTransientSelectionUi();
    }, [resetTransientSelectionUi]);
```

Refactor `closeHighlightPopover` to call `resetTransientSelectionUi`, increment token, and clear native selection:

```ts
    const closeHighlightPopover = useCallback(() => {
        selectionInteractionSeqRef.current += 1;
        resetTransientSelectionUi();
        readerRef.current?.clearSelection?.();
    }, [readerRef, resetTransientSelectionUi]);
```

- [ ] **Step 4: Make Highlighter commit stale-safe and retryable**

In `handleTextSelected`, replace the Highlighter branch with:

```ts
        if (activeTool === "highlight") {
            if (!activeDocId) return;
            const now = Date.now();
            const identity = { sectionIndex: selection.sectionIndex, cfi, text };
            const key = `${activeDocId}::${selectionIdentityKey(identity)}`;
            const last = lastHighlightCreationRef.current;
            if (last && last.key === key && (last.inFlight || now - last.at < 500)) return;

            selectionInteractionSeqRef.current += 1;
            const interactionId = selectionInteractionSeqRef.current;

            const freshAnnotations = getBookAnnotations(activeDocId);
            const existingAnnotation = findAnnotationForSelection(freshAnnotations, cfi, text);
            if (existingAnnotation) {
                openHighlightPopover(existingAnnotation, selection.position);
                readerRef.current?.clearSelection?.();
                return;
            }

            lastHighlightCreationRef.current = { key, inFlight: true, at: now };
            const created = await createHighlightForSelection({ cfi, text }, activeHighlightColor);
            if (lastHighlightCreationRef.current?.key === key) {
                lastHighlightCreationRef.current = created
                    ? { key, inFlight: false, at: Date.now() }
                    : null;
            }
            if (!created) {
                // Failure keeps the live selection; next gesture resets controller dedup.
                return;
            }
            if (selectionInteractionSeqRef.current !== interactionId) return;
            const live = readerRef.current?.getSelectionFromDocument?.() ?? null;
            if (matchesSelectionIdentity(live, identity)) {
                closeHighlightPopover();
            }
            return;
        }
```

Import `selectionIdentityKey` alongside `matchesSelectionIdentity`.

- [ ] **Step 5: Return new handlers from hook and wire Reader**

Add to hook return object:

```ts
        handleSelectionInteractionStart,
        handleSelectionDragConfirmed,
```

In `Reader.tsx` destructure them from `useReaderAnnotationsAndDictionary`, and pass to `ReaderViewport`:

```tsx
                        onSelectionInteractionStart={handleSelectionInteractionStart}
                        onSelectionDragConfirmed={handleSelectionDragConfirmed}
```

- [ ] **Step 6: Run tests and typecheck**

```powershell
pnpm test tests/reflow-highlight-tool.test.tsx tests/reader-callback-freshness.test.tsx
pnpm typecheck
```

Expected: PASS. Update any test harness `ReaderViewportHandle` stubs with `getSelectionFromDocument` returning matching live identity for tests that expect `clearSelection` after success.

- [ ] **Step 7: Commit**

```powershell
git add src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts src/features/reader/Reader.tsx tests/reflow-highlight-tool.test.tsx
git commit -s -m "fix(reader): stale-guard highlight commit cleanup and retry" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 7: Panel transition coverage, docs, and CHANGELOG

**Files:**
- Modify: `tests/foliate-ink-engine-modules.test.ts` (panel transition coverage can live in `tests/reflow-highlight-tool.test.tsx` or new `tests/reader-text-selection.test.ts`)
- Modify: `docs/reader.md`
- Modify: `docs/annotations.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Add panel transition test**

In `tests/reader-text-selection.test.ts` add a test that opens panel tool state -> Done / Highlight updates the engine to `none` and selection listeners/styles are restored after `configure({ tool: "pen" })` -> `configure({ tool: "none" })`. Keep it behavioral through `FoliateInkInteractionController` and `ReaderViewport` config (not source text):

```ts
it("restores selectable styles after Pen -> none and Pen -> Highlight transitions", () => {
    const doc = document.implementation.createHTMLDocument("section");
    doc.documentElement.setAttribute("style", "");
    doc.body.setAttribute("style", "");
    const contents = [{ index: 0, doc, overlayer: null }];
    const renderer = {
        getContents: () => contents,
        findContent: () => contents[0],
        getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
        getV2MeasurementCache: () => ({}) as never,
        addLocalStroke: vi.fn(),
        removeLocalStroke: vi.fn(),
        getAnnotations: () => [],
        resolvePointsForAnnotation: vi.fn(() => []),
    };
    const interaction = new FoliateInkInteractionController({
        getView: () => ({ renderer: { getContents: () => contents } }),
        getRenderScale: () => 1,
        isFixedLayout: () => false,
    }, renderer as never);
    interaction.configure({ tool: "pen" });
    expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
    interaction.configure({ tool: "none" });
    expect(doc.body.style.getPropertyValue("user-select")).toBe("");
    interaction.configure({ tool: "pen" });
    interaction.configure({ tool: "none" });
    expect(doc.body.style.getPropertyValue("user-select")).toBe("");
});
```

- [ ] **Step 2: Run test**

Run: `pnpm test tests/reader-text-selection.test.ts -t "Pen -> none"`

Expected: PASS.

- [ ] **Step 3: Update docs and CHANGELOG**

In `docs/reader.md` replace the drawing-mode paragraph sentence that says the engine restores previous inline values with:

```markdown
The engine sets `touch-action: none` and the logical `user-select` property (`user-select` when supported, otherwise `-webkit-user-select`) to `none` with `!important` while Pen/Eraser is active, snapshots the original inline effective value/priority per element, and restores it on exit, unload, page teardown, or tool change. When the original inline value was absent, both user-select alias declarations are removed so Chromium/WebView2 cannot leave `user-select: none` behind. Repeated apply and `Pen <-> Eraser` switches preserve the original snapshot, and newly loaded sections are suppressed while active and cleaned on exit. Exiting drawing mode also removes all drawing-mode selection/drag/pointer/touch listeners.
```

In `docs/annotations.md` add after the ordinary selection section:

```markdown
### Selection commit lifecycle

Reflowable selection commits happen once per gesture: mouse/pen on primary release, touch after the touch settle window (including native handle drags after `touchend` and Android long-press cancellation, but not touch pointerup or compatibility mouse events), and keyboard after selection-extension modifiers are released and selection settles. During an active drag no highlight/annotation is written, no `SelectionBubble` is shown, and a previous bubble is dismissed at gesture start; existing-highlight `HighlightPopover` closes only after drag threshold (10 px / 400 ms matching `view.js`) or keyboard selection change. Highlighter creation/merge clears the selection only when the interaction token is current and the live selection still matches `{section, cfi, text}`; failure keeps the selection and releases the attempt's in-flight guard for retry on the next gesture/handle-drag start. Same-section page/column auto-turn/auto-pan preserves an active drag; section unload/replacement/layout invalidation/navigation cancels it without cross-section commits.
```

Update `CHANGELOG.md` unreleased entry with a bullet:

```markdown
- **Reflow selection lifecycle** — Fixed EPUB text selection being blocked after opening and closing the Pen panel on WebView2 by restoring one canonical `user-select` property and cleaning up drawing-mode styles/listeners; slow mouse/pen drags now commit once on release, touch/keyboard commit after settle/modifier release, stale async/failure cleanup is token/selection guarded, and selection identity uses explicit `{section, cfi, text}`.
```

- [ ] **Step 4: Commit docs**

```powershell
git add docs/reader.md docs/annotations.md CHANGELOG.md tests/reader-text-selection.test.ts
git commit -s -m "docs(reader): document selection lifecycle fix" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 8: E2E drag pause helper and real-drag coverage

**Files:**
- Modify: `e2e/lib/app.mjs`
- Create: `e2e/specs/reader-text-selection.test.mjs`

- [ ] **Step 1: Extend E2E drag helper with a real pause**

In `e2e/lib/app.mjs`, replace `drag(from, to)` with:

```js
    /** Press and drag with the mouse between two viewport points (selects text). */
    async drag(from, to, { pauseMs = 0 } = {}) {
        const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
        await this.session.pointer([
            { type: "move", ...from },
            { type: "down" },
            { type: "move", ...mid, duration: 120 },
            ...(pauseMs > 0 ? [{ type: "pause", ms: pauseMs }] : []),
            { type: "move", ...to, duration: 120 },
            { type: "up" },
        ]);
    }
```

- [ ] **Step 2: Add real selection E2E spec**

Create `e2e/specs/reader-text-selection.test.mjs`:

```js
// Flow: reflow text selection survives Pen panel lifecycle and commits once.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Sandbox } from "../lib/app.mjs";
import { BOOKS, writeStandardBooks } from "../lib/fixtures.mjs";
import {
    backToLibrary,
    importBooks,
    launchFresh,
    openBook,
    openExistingHighlightPopover,
} from "../lib/flows.mjs";

const box = new Sandbox("reader-text-selection");
const files = writeStandardBooks(box.files);
let app;

before(async () => {
    app = await launchFresh(box);
    await importBooks(app, [files.lamplighter, files.harbour], {
        expectTitles: [BOOKS.lamplighter.title, BOOKS.harbour.title],
    });
});

after(() => box.dispose());

test("fresh drag and Pen panel Done -> drag both select text", async () => {
    await openBook(app, BOOKS.lamplighter.title);
    await app.drag({ x: 82, y: 141 }, { x: 230, y: 141 }, { pauseMs: 80 });
    await app.waitFor(async () => (await app.bookFrames()).some((frame) => frame.selection.trim().length > 0), {
        timeout: 3000,
        what: "fresh drag selection",
    });
    await box.quit();
    app = await box.launch();
    await openBook(app, BOOKS.lamplighter.title);
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Pen" });
    await app.find({ role: "region", name: "Annotation panel" });
    await app.click({ role: "button", name: "Done" });
    await app.waitGone({ role: "region", name: "Annotation panel" });
    await app.drag({ x: 82, y: 141 }, { x: 230, y: 141 }, { pauseMs: 80 });
    await app.waitFor(async () => (await app.bookFrames()).some((frame) => frame.selection.trim().length > 0), {
        timeout: 3000,
        what: "drag selection after Pen Done",
    });
    await backToLibrary(app);
});

test("Highlighter slow drag with pause creates one complete highlight", async () => {
    await openBook(app, BOOKS.harbour.title);
    await app.revealReaderChrome();
    await app.click({ role: "button", name: "Pen" });
    await app.find({ role: "region", name: "Annotation panel" });
    await app.click({ role: "button", name: "Highlight" });
    await app.find({ role: "button", name: "Highlight", checked: true });
    await app.drag({ x: 82, y: 141 }, { x: 230, y: 141 }, { pauseMs: 80 });
    await app.waitFor(async () => (await app.bookFrames()).every((frame) => !frame.selection), {
        timeout: 3000,
        what: "highlight selection to settle",
    });
    assert.equal(await openExistingHighlightPopover(app, { x: 90, y: 141 }), true);
});
```

- [ ] **Step 3: Run Node harness tests and typecheck**

```powershell
node --test e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs
pnpm typecheck
```

Expected: PASS. Record that Linux `pnpm e2e` still requires a Linux host.

- [ ] **Step 4: Commit E2E coverage**

```powershell
git add e2e/lib/app.mjs e2e/specs/reader-text-selection.test.mjs
git commit -s -m "test(e2e): cover drag selection after pen panel" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Task 9: Real WebView2 probe, full gates, and OpenSpec verification

**Files:**
- No new source files; record smoke observations in final report and update OpenSpec checkboxes only after gates pass.

- [ ] **Step 1: Real pre-fix/post-fix probe and manual WebView2 smoke**

Run the post-fix Chromium/WebView2 probe (or built Tauri app) and compare with the pre-fix observation recorded in Task 1 Step 2b: verify Pen -> Done and Pen -> Highlight do not leave `user-select: none` and mouse drag opens `SelectionBubble` / creates one highlight. Manually verify slow/paused drags, old bubble dismissal, click existing highlight vs drag, right-click suppression, PDF/comic regressions. Record Android/iOS/Linux E2E as unverified if not run on those hosts.

- [ ] **Step 2: Run full local quality gates**

```powershell
cd src-tauri; cargo fmt --check; cd ..
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
pnpm foliate:check
node --test e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs
git diff --check
```

Run Rust clippy/workspace tests if any Rust file changed. Record any known Windows-only limitation (`pnpm foliate:check` via Git Bash if bash is not on PATH) and exact results.

- [ ] **Step 3: Validate OpenSpec artifacts**

```powershell
openspec validate "fix-reflow-selection-after-pen" --type change --strict --json
```

Expected: `passed: 1 / failed: 0`.

- [ ] **Step 4: Commit final fixes if any and hand off for review/archive**

Do not merge to `main`, tag, publish, or archive the OpenSpec change without maintainer approval. Report exactly which gates passed, which manual/device checks were performed, and any unverified platform steps.

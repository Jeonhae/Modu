# Reflow Pen Input Isolation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move reflow pen/pointer input out of Foliate section iframes into a runtime-managed main-document input surface while preserving Pen, Eraser, Highlighter, selection, touch, scrolling, scrollbar, cursor, and focus behavior.

**Architecture:** A `foliate-js-runtime` content-input bridge owns a transparent input surface mounted inside the current `#view` content layer. A pointer router classifies pointer/touch gestures; parent ink/selection/activation/cursor/scroll adapters feed existing controllers and runtime APIs. The parent selection path is the single commit owner for reflow pointer selection.

**Tech Stack:** React 19, TypeScript, Vite 8 (rolldown), Tauri 2, Zustand 5, Vitest + jsdom, Foliate runtime JS.

**Normative references:**

- `docs/superpowers/specs/2026-12-22-fix-reflow-pen-iframe-input-design.md`
- `openspec/changes/fix-reflow-pen-iframe-input/`

---

## File Structure

**Create:**

- `src/features/reader/lib/reflow-input-geometry.ts` — pure coordinate/geometry helpers.
- `src/features/reader/engines/reflow-input-surface.ts` — runtime-managed transparent input surface element/lifecycle.
- `src/features/reader/engines/reflow-pointer-router.ts` — pointer capture, multi-pointer tracking, touch classification.
- `src/features/reader/engines/reflow-input-bridge.ts` — runtime content-layer bridge, target resolution, activation/cursor, surface orchestration.
- `src/features/reader/engines/reflow-selection-adapter.ts` — caret resolution and Selection/Range updates.
- `src/features/reader/engines/reflow-scroll-controller.ts` — pointer-driven Scroll panning/momentum.
- `src/features/reader/engines/reflow-selection-handles.ts` — runtime-managed selection handle layer fallback.

**Modify:**

- `src/features/reader/foliate-js-runtime/paginator.js` — expose current content layer/frame/scroll host and surface mount hooks.
- `src/features/reader/engines/foliate-ink-interaction.ts` — accept external reflow pointer input.
- `src/features/reader/engines/foliate-selection.ts` — external selection gesture API, single commit ownership, auto-capture suppression.
- `src/features/reader/engines/foliate-engine.ts` — instantiate/wire bridge, surface, router, adapters, focus/activation/lifecycle.
- `src/features/reader/components/ReaderViewport.tsx` — gate duplicate reflow touch listeners and surface state props.
- `tests/reader-text-selection.test.ts`, `tests/foliate-ink-engine-modules.test.ts`, `tests/reflow-gesture-runtime.test.tsx` — migrate/extend existing tests.
- `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/testing-e2e.md`, `CHANGELOG.md` — documentation updates.

**Tests to create:**

- `tests/reflow-input-geometry.test.ts`
- `tests/reflow-input-surface.test.ts`
- `tests/reflow-pointer-router.test.ts`
- `tests/reflow-input-bridge.test.ts`
- `tests/reflow-selection-adapter.test.ts`
- `tests/reflow-scroll-controller.test.ts`
- `tests/reflow-selection-handles.test.ts`
- `tests/reflow-ink-external-input.test.ts`
- `tests/reflow-input-engine.test.tsx`

---

## Task 1: Reflow coordinate geometry and runtime content-layer hooks

**Files:**
- Create: `src/features/reader/lib/reflow-input-geometry.ts`
- Modify: `src/features/reader/foliate-js-runtime/paginator.js` (`class View`, `getContents()` area)
- Test: `tests/reflow-input-geometry.test.ts`
- Test: `tests/reflow-gesture-runtime.test.tsx` (add content-layer hook test)

- [ ] **Step 1: Write the failing geometry test**

```ts
// tests/reflow-input-geometry.test.ts
import { describe, expect, it } from "vitest";
import {
    createReflowContentGeometry,
    isClientPointInsideGeometry,
    mapClientPointToSection,
} from "../src/features/reader/lib/reflow-input-geometry";

describe("reflow input geometry", () => {
    it("maps parent client coordinates through measured frame scale", () => {
        const geometry = createReflowContentGeometry({
            clientRect: { left: 100, top: 50, width: 600, height: 900 },
            sectionWidth: 400,
            sectionHeight: 600,
        });
        expect(geometry).toEqual({
            left: 100,
            top: 50,
            width: 600,
            height: 900,
            sectionWidth: 400,
            sectionHeight: 600,
            scale: 1.5,
        });
        expect(mapClientPointToSection(geometry!, 250, 200)).toEqual({ x: 100, y: 100 });
        expect(isClientPointInsideGeometry(geometry!, 100, 50)).toBe(true);
        expect(isClientPointInsideGeometry(geometry!, 99, 50)).toBe(false);
        expect(isClientPointInsideGeometry(geometry!, 700, 50)).toBe(false);
    });

    it("rejects malformed or non-positive geometry", () => {
        expect(createReflowContentGeometry({
            clientRect: { left: 0, top: 0, width: 0, height: 600 },
            sectionWidth: 400,
            sectionHeight: 600,
            fallbackScale: 1,
        })).toBeNull();
        expect(createReflowContentGeometry({
            clientRect: { left: 0, top: 0, width: 400, height: 600 },
            sectionWidth: 0,
            sectionHeight: 600,
        })).toBeNull();
        expect(mapClientPointToSection(null, 10, 10)).toBeNull();
    });
});
```

- [ ] **Step 2: Run the geometry test and verify it fails**

Run: `pnpm test tests/reflow-input-geometry.test.ts`
Expected: FAIL because `src/features/reader/lib/reflow-input-geometry.ts` does not exist.

- [ ] **Step 3: Implement geometry helpers**

`src/features/reader/lib/reflow-input-geometry.ts`:

```ts
export interface ReflowClientRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface ReflowContentGeometryInput {
    clientRect: ReflowClientRect;
    sectionWidth: number;
    sectionHeight: number;
    fallbackScale?: number;
}

export interface ReflowContentGeometry extends ReflowClientRect {
    sectionWidth: number;
    sectionHeight: number;
    scale: number;
}

export interface ReflowPoint {
    x: number;
    y: number;
}

function isFinitePositive(value: number): boolean {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isFiniteNumber(value: number): boolean {
    return typeof value === "number" && Number.isFinite(value);
}

export function createReflowContentGeometry(
    input: ReflowContentGeometryInput,
): ReflowContentGeometry | null {
    const rect = input.clientRect;
    if (!rect
        || !isFiniteNumber(rect.left)
        || !isFiniteNumber(rect.top)
        || !isFinitePositive(rect.width)
        || !isFinitePositive(rect.height)) {
        return null;
    }
    if (!isFinitePositive(input.sectionWidth) || !isFinitePositive(input.sectionHeight)) {
        return null;
    }
    const measuredScale = rect.width / input.sectionWidth;
    const scale = isFinitePositive(measuredScale)
        ? measuredScale
        : isFinitePositive(input.fallbackScale ?? NaN)
            ? input.fallbackScale!
            : 1;
    return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        sectionWidth: input.sectionWidth,
        sectionHeight: input.sectionHeight,
        scale,
    };
}

export function mapClientPointToSection(
    geometry: ReflowContentGeometry | null,
    clientX: number,
    clientY: number,
): ReflowPoint | null {
    if (!geometry || !isFiniteNumber(clientX) || !isFiniteNumber(clientY)) return null;
    const x = (clientX - geometry.left) / geometry.scale;
    const y = (clientY - geometry.top) / geometry.scale;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
}

export function isClientPointInsideGeometry(
    geometry: ReflowContentGeometry | null,
    clientX: number,
    clientY: number,
): boolean {
    if (!geometry || !isFiniteNumber(clientX) || !isFiniteNumber(clientY)) return false;
    return clientX >= geometry.left
        && clientX <= geometry.left + geometry.width
        && clientY >= geometry.top
        && clientY <= geometry.top + geometry.height;
}
```

- [ ] **Step 4: Expose current content-layer hooks in the owned runtime**

In `src/features/reader/foliate-js-runtime/paginator.js`:

1. In `class View`, after `get document()`, add:

```js
    get frame() {
        return this.#iframe
    }
```

2. In the paginator class, immediately before `getContents()`, add:

```js
    getContentLayer() {
        const view = this.#view
        if (!view) return null
        return {
            mount: view.element,
            frame: view.frame ?? null,
            doc: view.document ?? null,
            overlayer: view.overlayer ?? null,
            index: this.#index,
        }
    }

    getScrollHost() {
        return this.#container ?? null
    }
```

3. Keep `getContents()` unchanged.

- [ ] **Step 5: Add runtime hook test**

Append to `tests/reflow-gesture-runtime.test.tsx`:

```ts
describe("reflow content layer hooks", () => {
    it("returns no content layer before a section is loaded and exposes the scroll host", () => {
        const paginator = createOpenPaginator([]);
        try {
            expect(paginator.getContentLayer()).toBeNull();
            expect(paginator.getScrollHost()).toBeInstanceOf(HTMLElement);
        } finally {
            destroyPaginator(paginator);
        }
    });
});
```

- [ ] **Step 6: Run tests and commit**

Run:

```bash
pnpm test tests/reflow-input-geometry.test.ts tests/reflow-gesture-runtime.test.tsx
```

Expected: PASS.

```bash
git add src/features/reader/lib/reflow-input-geometry.ts src/features/reader/foliate-js-runtime/paginator.js tests/reflow-input-geometry.test.ts tests/reflow-gesture-runtime.test.tsx
git commit -s -m "feat(reader): add reflow input geometry and content layer hooks" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 2: Runtime-managed input surface and pointer router

**Files:**
- Create: `src/features/reader/engines/reflow-input-surface.ts`
- Create: `src/features/reader/engines/reflow-pointer-router.ts`
- Test: `tests/reflow-input-surface.test.ts`
- Test: `tests/reflow-pointer-router.test.ts`

- [ ] **Step 1: Write failing surface and router tests**

`tests/reflow-input-surface.test.ts`:

```ts
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReflowInputSurface } from "../src/features/reader/engines/reflow-input-surface";

afterEach(() => {
    document.body.innerHTML = "";
});

describe("reflow input surface", () => {
    it("mounts a transparent non-focusable surface inside the content layer", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const surface = new ReflowInputSurface();
        surface.mount(host);
        expect(host.contains(surface.element)).toBe(true);
        expect(surface.element.getAttribute("aria-hidden")).toBe("true");
        expect(surface.element.style.touchAction).toBe("none");
        expect(surface.element.style.background).toBe("transparent");
        expect(surface.element.tabIndex).toBe(-1);
        surface.setEnabled(false);
        expect(surface.element.style.pointerEvents).toBe("none");
        surface.setEnabled(true);
        expect(surface.element.style.pointerEvents).toBe("auto");
        surface.destroy();
        expect(host.contains(surface.element)).toBe(false);
    });

    it("rebinds to a new mount", () => {
        const first = document.createElement("div");
        const second = document.createElement("div");
        document.body.append(first, second);
        const surface = new ReflowInputSurface();
        surface.mount(first);
        surface.mount(second);
        expect(first.contains(surface.element)).toBe(false);
        expect(second.contains(surface.element)).toBe(true);
        surface.destroy();
    });
});
```

`tests/reflow-pointer-router.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ReflowPointerRouter, type ReflowPointerInput } from "../src/features/reader/engines/reflow-pointer-router";

function input(overrides: Partial<ReflowPointerInput> = {}): ReflowPointerInput {
    return {
        pointerId: 1,
        pointerType: "pen",
        button: 0,
        isPrimary: true,
        clientX: 10,
        clientY: 20,
        ...overrides,
    };
}

describe("reflow pointer router", () => {
    it("accepts one active pen/selection pointer and ignores secondary pointers/buttons", () => {
        const onPointer = vi.fn();
        const target = document.createElement("div");
        document.body.appendChild(target);
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        target.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), input()));
        target.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), input({ pointerId: 2, isPrimary: false })));
        target.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), input({ pointerId: 3, button: 2 })));
        target.dispatchEvent(Object.assign(new Event("pointermove", { bubbles: true }), input({ clientX: 15 })));
        target.dispatchEvent(Object.assign(new Event("pointerup", { bubbles: true }), input()));
        expect(onPointer).toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 1 }));
        expect(onPointer).toHaveBeenCalledWith("move", expect.objectContaining({ pointerId: 1, clientX: 15 }));
        expect(onPointer).toHaveBeenCalledWith("up", expect.objectContaining({ pointerId: 1 }));
        expect(onPointer).not.toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 2 }));
        expect(onPointer).not.toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 3 }));
        router.detach();
    });

    it("cancels an active single-pointer gesture on a second touch and tracks both touch pointers", () => {
        const onPointer = vi.fn();
        const onMultiTouch = vi.fn();
        const target = document.createElement("div");
        document.body.appendChild(target);
        const router = new ReflowPointerRouter({ onPointer, onMultiTouch });
        router.attach(target);
        target.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), input({ pointerType: "touch", pointerId: 1 })));
        target.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), input({ pointerType: "touch", pointerId: 2, isPrimary: false })));
        expect(onPointer).toHaveBeenCalledWith("cancel", expect.objectContaining({ pointerId: 1 }));
        expect(onMultiTouch).toHaveBeenCalledWith("start", expect.arrayContaining([1, 2]));
        expect(router.getActiveTouchCount()).toBe(2);
        target.dispatchEvent(Object.assign(new Event("pointerup", { bubbles: true }), input({ pointerType: "touch", pointerId: 1 })));
        target.dispatchEvent(Object.assign(new Event("pointerup", { bubbles: true }), input({ pointerType: "touch", pointerId: 2 })));
        expect(onMultiTouch).toHaveBeenLastCalledWith("end", []);
        expect(router.getActiveTouchCount()).toBe(0);
        router.detach();
    });

    it("handles pointercancel and lostpointercapture as cancellation", () => {
        const onPointer = vi.fn();
        const target = document.createElement("div");
        document.body.appendChild(target);
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        target.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), input({ pointerType: "mouse" })));
        target.dispatchEvent(new Event("pointercancel", { bubbles: true }));
        expect(onPointer).toHaveBeenCalledWith("cancel", expect.objectContaining({ pointerId: 1 }));
        expect(router.isActive()).toBe(false);
        router.detach();
    });
});
```

- [ ] **Step 2: Run tests and verify they fail**

Run:

```bash
pnpm test tests/reflow-input-surface.test.ts tests/reflow-pointer-router.test.ts
```

Expected: FAIL because the new modules do not exist.

- [ ] **Step 3: Implement `reflow-input-surface.ts`**

```ts
export type ReflowInputCursor =
    | "default"
    | "pointer"
    | "text"
    | "crosshair"
    | "none";

export class ReflowInputSurface {
    readonly element: HTMLDivElement;
    private host: HTMLElement | null = null;
    private enabled = true;

    constructor() {
        this.element = document.createElement("div");
        this.element.setAttribute("aria-hidden", "true");
        this.element.tabIndex = -1;
        this.element.dataset.moduReflowInputSurface = "true";
        Object.assign(this.element.style, {
            position: "absolute",
            inset: "0",
            zIndex: "1",
            background: "transparent",
            touchAction: "none",
            userSelect: "none",
            pointerEvents: "auto",
        });
    }

    mount(host: HTMLElement): void {
        if (this.host === host) return;
        this.unmount();
        this.host = host;
        host.append(this.element);
        this.applyPointerEvents();
    }

    unmount(): void {
        this.element.remove();
        this.host = null;
    }

    setEnabled(enabled: boolean): void {
        this.enabled = enabled;
        this.applyPointerEvents();
    }

    setTouchAction(value: string): void {
        this.element.style.touchAction = value;
    }

    setCursor(cursor: ReflowInputCursor): void {
        this.element.style.cursor = cursor;
    }

    setToolCursor(tool: "none" | "pen" | "eraser" | "highlighter"): void {
        if (tool === "pen" || tool === "eraser") {
            this.setCursor("crosshair");
            return;
        }
        if (tool === "highlighter") {
            this.setCursor("text");
            return;
        }
        this.setCursor("default");
    }

    private applyPointerEvents(): void {
        this.element.style.pointerEvents = this.enabled ? "auto" : "none";
    }

    destroy(): void {
        this.unmount();
    }
}
```

- [ ] **Step 4: Implement `reflow-pointer-router.ts`**

```ts
export type ReflowPointerPhase = "down" | "move" | "up" | "cancel";

export interface ReflowPointerInput {
    pointerId: number;
    pointerType: "pen" | "mouse" | "touch" | string;
    button: number;
    isPrimary: boolean;
    clientX: number;
    clientY: number;
    pressure?: number;
    coalesced?: Array<{ x: number; y: number }>;
    timeStamp?: number;
}

export interface ReflowPointerRouterHandlers {
    onPointer: (phase: ReflowPointerPhase, input: ReflowPointerInput) => void;
    onMultiTouch?: (phase: "start" | "move" | "end", pointers: ReflowPointerInput[]) => void;
    onLostCapture?: (pointerId: number) => void;
}

export class ReflowPointerRouter {
    private target: HTMLElement | null = null;
    private readonly pointers = new Map<number, ReflowPointerInput>();
    private activePointerId: number | null = null;
    private readonly touchPointers = new Map<number, ReflowPointerInput>();
    private multiTouchActive = false;

    constructor(private readonly handlers: ReflowPointerRouterHandlers) {}

    attach(target: HTMLElement): void {
        if (this.target === target) return;
        this.detach();
        this.target = target;
        target.addEventListener("pointerdown", this.handlePointerDown);
        target.addEventListener("pointermove", this.handlePointerMove);
        target.addEventListener("pointerup", this.handlePointerUp);
        target.addEventListener("pointercancel", this.handlePointerCancel);
        target.addEventListener("lostpointercapture", this.handleLostPointerCapture);
    }

    detach(): void {
        const target = this.target;
        if (!target) return;
        target.removeEventListener("pointerdown", this.handlePointerDown);
        target.removeEventListener("pointermove", this.handlePointerMove);
        target.removeEventListener("pointerup", this.handlePointerUp);
        target.removeEventListener("pointercancel", this.handlePointerCancel);
        target.removeEventListener("lostpointercapture", this.handleLostPointerCapture);
        this.target = null;
        this.reset();
    }

    isActive(): boolean {
        return this.activePointerId !== null;
    }

    getActiveTouchCount(): number {
        return this.touchPointers.size;
    }

    cancelActive(reason: "cancel" | "lost-capture" = "cancel"): void {
        if (this.activePointerId === null) return;
        const pointerId = this.activePointerId;
        const active = this.pointers.get(pointerId);
        this.activePointerId = null;
        if (active) this.handlers.onPointer(reason, active);
    }

    reset(): void {
        this.pointers.clear();
        this.touchPointers.clear();
        this.multiTouchActive = false;
        this.activePointerId = null;
    }

    private readonly handlePointerDown = (event: PointerEvent): void => {
        const input = this.readInput(event);
        this.pointers.set(input.pointerId, input);
        if (input.pointerType === "touch") {
            this.touchPointers.set(input.pointerId, input);
            if (this.touchPointers.size > 1) {
                if (this.activePointerId !== null) {
                    this.cancelActive("cancel");
                }
                this.multiTouchActive = true;
                this.handlers.onMultiTouch?.("start", [...this.touchPointers.values()]);
                return;
            }
            if (!input.isPrimary && this.activePointerId !== null) return;
            this.activePointerId = input.pointerId;
            this.capturePointer(input.pointerId);
            this.handlers.onPointer("down", input);
            return;
        }
        if (input.isPrimary === false || input.button !== 0) return;
        if (this.activePointerId !== null) return;
        this.activePointerId = input.pointerId;
        this.capturePointer(input.pointerId);
        this.handlers.onPointer("down", input);
    };

    private readonly handlePointerMove = (event: PointerEvent): void => {
        const input = this.readInput(event);
        if (!this.pointers.has(input.pointerId)) return;
        this.pointers.set(input.pointerId, input);
        if (this.touchPointers.has(input.pointerId)) {
            this.touchPointers.set(input.pointerId, input);
            if (this.multiTouchActive) {
                this.handlers.onMultiTouch?.("move", [...this.touchPointers.values()]);
                return;
            }
        }
        if (input.pointerId !== this.activePointerId) return;
        this.handlers.onPointer("move", input);
    };

    private readonly handlePointerUp = (event: PointerEvent): void => {
        this.finishPointer(this.readInput(event), "up");
    };

    private readonly handlePointerCancel = (event: PointerEvent): void => {
        this.finishPointer(this.readInput(event), "cancel");
    };

    private readonly handleLostPointerCapture = (event: PointerEvent): void => {
        const pointerId = event.pointerId;
        if (pointerId === this.activePointerId) this.cancelActive("lost-capture");
        this.handlers.onLostCapture?.(pointerId);
    };

    private finishPointer(input: ReflowPointerInput, phase: "up" | "cancel"): void {
        this.pointers.delete(input.pointerId);
        const wasTouch = this.touchPointers.delete(input.pointerId);
        if (wasTouch && this.multiTouchActive) {
            if (this.touchPointers.size === 0) {
                this.multiTouchActive = false;
                this.handlers.onMultiTouch?.("end", []);
            } else {
                this.handlers.onMultiTouch?.("move", [...this.touchPointers.values()]);
            }
        }
        if (input.pointerId !== this.activePointerId) return;
        this.activePointerId = null;
        this.releaseCapture(input.pointerId);
        this.handlers.onPointer(phase, input);
    }

    private readInput(event: PointerEvent): ReflowPointerInput {
        const coalesced = typeof (event as any).getCoalescedEvents === "function"
            ? ((event as any).getCoalescedEvents() as PointerEvent[]).map((item) => ({
                x: item.clientX,
                y: item.clientY,
            }))
            : undefined;
        return {
            pointerId: event.pointerId ?? 1,
            pointerType: event.pointerType || "mouse",
            button: event.button ?? 0,
            isPrimary: event.isPrimary !== false,
            clientX: event.clientX,
            clientY: event.clientY,
            pressure: event.pressure,
            coalesced,
            timeStamp: event.timeStamp,
        };
    }

    private capturePointer(pointerId: number): void {
        try {
            this.target?.setPointerCapture?.(pointerId);
        } catch {
            // Synthetic events may reject capture; router still tracks the pointer.
        }
    }

    private releaseCapture(pointerId: number): void {
        try {
            if (this.target?.hasPointerCapture?.(pointerId)) {
                this.target.releasePointerCapture(pointerId);
            }
        } catch {
            // Capture may already be released.
        }
    }
}
```

- [ ] **Step 5: Run tests and commit**

Run:

```bash
pnpm test tests/reflow-input-surface.test.ts tests/reflow-pointer-router.test.ts
```

Expected: PASS.

```bash
git add src/features/reader/engines/reflow-input-surface.ts src/features/reader/engines/reflow-pointer-router.ts tests/reflow-input-surface.test.ts tests/reflow-pointer-router.test.ts
git commit -s -m "feat(reader): add reflow input surface and pointer router" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 3: Migrate reflow ink to external pointer input

**Files:**
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`
- Test: `tests/reflow-ink-external-input.test.ts`
- Modify: `tests/foliate-ink-engine-modules.test.ts`

- [ ] **Step 1: Write a failing external ink input test**

`tests/reflow-ink-external-input.test.ts` should reuse the harness shape from `tests/foliate-ink-engine-modules.test.ts` (`makeRendererHarness`, `dispatchPointer`), then call:

```ts
const controller = new FoliateInkInteractionController(host, renderer);
controller.configure({ tool: "pen", color: "blue", widthLevel: 2, bookId: "book-1" });
controller.handleReflowPointer({
    phase: "down",
    pointerId: 7,
    pointerType: "pen",
    button: 0,
    isPrimary: true,
    clientX: 10,
    clientY: 20,
    doc,
    sectionIndex: 0,
});
controller.handleReflowPointer({
    phase: "move",
    pointerId: 7,
    pointerType: "pen",
    button: 0,
    isPrimary: true,
    clientX: 30,
    clientY: 20,
    doc,
    sectionIndex: 0,
    coalesced: [{ x: 15, y: 20 }, { x: 20, y: 20 }],
});
controller.handleReflowPointer({
    phase: "up",
    pointerId: 7,
    pointerType: "pen",
    button: 0,
    isPrimary: true,
    clientX: 50,
    clientY: 20,
    doc,
    sectionIndex: 0,
});
expect(mock.addInk).toHaveBeenCalledWith(
    "__modu_ink_preview__",
    expect.any(Array),
    expect.any(String),
    expect.any(Number),
);
expect(renderer.getAnnotations().some((entry) => entry.ink?.kind === "reflow")).toBe(true);
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `pnpm test tests/reflow-ink-external-input.test.ts`
Expected: FAIL because `handleReflowPointer` does not exist.

- [ ] **Step 3: Implement external reflow input in `foliate-ink-interaction.ts`**

Add near `FoliateInkTool`:

```ts
export interface ReflowInkPointerInput {
    phase: "down" | "move" | "up" | "cancel";
    pointerId: number;
    pointerType: string;
    button?: number;
    isPrimary?: boolean;
    clientX: number;
    clientY: number;
    pressure?: number;
    coalesced?: Array<{ x: number; y: number }>;
    doc: Document;
    sectionIndex: number;
}
```

Add helper:

```ts
function createReflowInkEvent(input: ReflowInkPointerInput): Event & Record<string, any> {
    const event = new Event(`external-${input.phase}`, { cancelable: true }) as any;
    Object.assign(event, {
        clientX: input.clientX,
        clientY: input.clientY,
        pointerId: input.pointerId,
        pointerType: input.pointerType,
        button: input.button ?? 0,
        isPrimary: input.isPrimary !== false,
        preventDefault: () => {},
        stopPropagation: () => {},
        stopImmediatePropagation: () => {},
    });
    if (input.coalesced?.length) {
        event.getCoalescedEvents = () => input.coalesced!.map((point) => ({
            clientX: point.x,
            clientY: point.y,
        }));
    }
    return event;
}
```

Add class methods:

```ts
    handleReflowPointer(input: ReflowInkPointerInput): boolean {
        if (!this.isDrawingSupported() || this.host.isComic?.() === true || this.host.isFixedLayout()) {
            return false;
        }
        const session = this.ensureReflowExternalSession(input.doc, input.sectionIndex);
        const event = createReflowInkEvent(input);
        if (input.phase === "down") {
            this.handlePointerDown(session, event, { capture: false, stop: false });
        } else if (input.phase === "move") {
            this.handlePointerMove(session, event);
        } else if (input.phase === "up") {
            this.handlePointerUp(session, event);
        } else {
            this.handlePointerCancel(session, event);
        }
        return true;
    }

    private ensureReflowExternalSession(doc: Document, sectionIndex: number): InkDocSession {
        const existing = this.docSessions.get(doc);
        if (existing && existing.sectionIndex === sectionIndex) return existing;
        return {
            scopeTarget: doc,
            doc,
            win: doc.defaultView ?? null,
            sectionIndex,
            styles: new Map(),
            cleanup: () => {},
        };
    }
```

Modify `handlePointerDown` signature and body:

```ts
    private handlePointerDown(
        session: InkDocSession,
        event: Event,
        options: { capture?: boolean; stop?: boolean } = {},
    ): void {
```

Replace unconditional `this.stopEvent(event)` with:

```ts
        if (options.stop !== false) this.stopEvent(event);
```

Replace capture creation with:

```ts
        const shouldCapture = options.capture !== false;
        const captureTarget = shouldCapture ? this.resolveCaptureTarget(event, doc) : null;
        const captured = shouldCapture ? this.capturePointer(captureTarget, pointerId) : false;
```

Apply the same `captureTarget`/`captured` pattern to the eraser gesture branch in `handlePointerDown`.

- [ ] **Step 4: Fix captured pen leave/out cancellation**

In `handlePointerLeave` and `handlePointerOut`, replace the unconditional pen cancellation with:

```ts
        if (!gesture.captured) {
            this.cancelActiveGesture();
        }
```

Keep `pointercancel`, `lostpointercapture`, blur, and second-pointer cancellation unchanged.

- [ ] **Step 5: Add regression tests and commit**

Extend `tests/foliate-ink-engine-modules.test.ts` to assert:
- captured pen/eraser stroke survives transient `pointerleave`/`pointerout`;
- uncaptured pen still cancels on leave;
- `pointercancel`/`lostpointercapture` still discard unfinished strokes;
- second pointer cancels the active stroke.

Run:

```bash
pnpm test tests/reflow-ink-external-input.test.ts tests/foliate-ink-engine-modules.test.ts
```

Expected: PASS.

```bash
git add src/features/reader/engines/foliate-ink-interaction.ts tests/reflow-ink-external-input.test.ts tests/foliate-ink-engine-modules.test.ts
git commit -s -m "feat(reader): add external reflow ink pointer input" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 4: Runtime content-input bridge and activation/cursor logic

**Files:**
- Create: `src/features/reader/engines/reflow-input-bridge.ts`
- Test: `tests/reflow-input-bridge.test.ts`

- [ ] **Step 1: Write failing bridge tests**

`tests/reflow-input-bridge.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ReflowInputBridge, type ReflowContentLayer } from "../src/features/reader/engines/reflow-input-bridge";

function makeLayer(doc: Document, overlayer?: any): ReflowContentLayer {
    return {
        mount: document.createElement("div"),
        frame: document.createElement("iframe"),
        doc,
        index: 0,
        overlayer,
    };
}

describe("reflow input bridge", () => {
    it("maps parent points and resolves interactive targets and cursor", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const link = doc.createElement("a");
        link.href = "/chapter";
        link.textContent = "link";
        doc.body.append(link);
        const frame = document.createElement("iframe");
        Object.defineProperty(frame, "getBoundingClientRect", {
            configurable: true,
            value: () => new DOMRect(100, 50, 600, 900),
        });
        const mount = document.createElement("div");
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => ({ mount, frame, doc, index: 0 }),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1.5,
        });
        expect(bridge.sync()).toBe(true);
        expect(bridge.mapClientPoint(250, 200)).toEqual({
            layer: expect.objectContaining({ index: 0 }),
            point: { x: 100, y: 100 },
        });
        doc.elementFromPoint = vi.fn(() => link);
        const target = bridge.resolvePointTarget({ x: 100, y: 100 });
        expect(target).toMatchObject({ kind: "interactive", element: link });
        expect(bridge.getCursorForTarget(target)).toBe("pointer");
    });

    it("hit-tests overlayer highlights before DOM targets", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const range = doc.createRange();
        const overlayer = { hitTest: vi.fn(() => ["hl-1", range]) };
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => makeLayer(doc, overlayer),
                getScrollHost: () => null,
            }),
            getViewScale: () => 1,
        });
        bridge.sync();
        expect(bridge.resolvePointTarget({ x: 10, y: 20 })).toMatchObject({
            kind: "highlight",
            highlight: ["hl-1", range],
        });
        expect(overlayer.hitTest).toHaveBeenCalledWith({ x: 10, y: 20 });
    });

    it("invalidates geometry when the layer changes or disappears", () => {
        let current: ReflowContentLayer | null = null;
        const bridge = new ReflowInputBridge({
            getRenderer: () => ({
                getContentLayer: () => current,
                getScrollHost: () => null,
            }),
            getViewScale: () => 1,
        });
        expect(bridge.sync()).toBe(false);
        expect(bridge.mapClientPoint(10, 10)).toBeNull();
        current = makeLayer(document.implementation.createHTMLDocument("section"));
        expect(bridge.sync()).toBe(true);
        current = null;
        expect(bridge.sync()).toBe(true);
        expect(bridge.mapClientPoint(10, 10)).toBeNull();
    });
});
```

- [ ] **Step 2: Run and verify it fails**

Run: `pnpm test tests/reflow-input-bridge.test.ts`
Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement `reflow-input-bridge.ts`**

```ts
import {
    createReflowContentGeometry,
    isClientPointInsideGeometry,
    mapClientPointToSection,
    type ReflowContentGeometry,
    type ReflowPoint,
} from "../lib/reflow-input-geometry";

export interface ReflowOverlayerLike {
    element?: Element | null;
    hitTest?: (point: ReflowPoint) => [string, Range] | [];
}

export interface ReflowContentLayer {
    mount: HTMLElement;
    frame: HTMLIFrameElement | null;
    doc: Document | null;
    index: number | null;
    overlayer?: ReflowOverlayerLike | null;
}

export interface ReflowInputBridgeHost {
    getRenderer: () => any;
    getViewScale: () => number;
}

export interface ReflowPointTarget {
    kind: "interactive" | "highlight" | "text" | "blank";
    element?: Element | null;
    highlight?: [string, Range];
}

export class ReflowInputBridge {
    private layer: ReflowContentLayer | null = null;
    private geometry: ReflowContentGeometry | null = null;
    private layerVersion = 0;

    constructor(private readonly host: ReflowInputBridgeHost) {}

    sync(): boolean {
        const renderer = this.host.getRenderer?.();
        const nextLayer = renderer && typeof renderer.getContentLayer === "function"
            ? renderer.getContentLayer()
            : null;
        if (nextLayer === this.layer) {
            if (!nextLayer) this.geometry = null;
            return false;
        }
        this.layer = nextLayer;
        this.layerVersion += 1;
        this.geometry = this.computeGeometry(nextLayer);
        return true;
    }

    getLayer(): ReflowContentLayer | null {
        return this.layer;
    }

    getGeometry(): ReflowContentGeometry | null {
        return this.geometry;
    }

    getLayerVersion(): number {
        return this.layerVersion;
    }

    mapClientPoint(clientX: number, clientY: number): { layer: ReflowContentLayer; point: ReflowPoint } | null {
        if (!this.layer || !this.geometry) return null;
        if (!isClientPointInsideGeometry(this.geometry, clientX, clientY)) return null;
        const point = mapClientPointToSection(this.geometry, clientX, clientY);
        if (!point) return null;
        return { layer: this.layer, point };
    }

    resolvePointTarget(point: ReflowPoint): ReflowPointTarget {
        const layer = this.layer;
        if (!layer) return { kind: "blank" };
        const hit = layer.overlayer?.hitTest?.(point);
        if (Array.isArray(hit) && hit.length >= 2 && typeof hit[0] === "string" && hit[1] instanceof Range) {
            return { kind: "highlight", highlight: [hit[0], hit[1]] };
        }
        const doc = layer.doc;
        if (!doc || typeof doc.elementFromPoint !== "function") return { kind: "blank" };
        const element = doc.elementFromPoint(point.x, point.y);
        if (!element) return { kind: "blank" };
        const interactive = element.closest?.(
            "a[href],button,input,textarea,select,summary,label,[role='button'],[contenteditable='true']",
        );
        if (interactive) return { kind: "interactive", element: interactive };
        const textBlock = element.closest?.("p,li,blockquote,h1,h2,h3,h4,h5,h6,span,div");
        return textBlock ? { kind: "text", element: textBlock } : { kind: "blank" };
    }

    getCursorForTarget(target: ReflowPointTarget, activeTool: "none" | "pen" | "eraser" | "highlighter" = "none"): string {
        if (activeTool === "pen" || activeTool === "eraser") return "crosshair";
        if (activeTool === "highlighter") return "text";
        if (target.kind === "interactive" || target.kind === "highlight") return "pointer";
        if (target.kind === "text") return "text";
        return "default";
    }

    activateTarget(target: ReflowPointTarget, point: ReflowPoint, viewport?: { clientX: number; clientY: number }): boolean {
        if (target.kind === "interactive" && target.element) {
            const element = target.element as HTMLElement;
            if (typeof element.click === "function") {
                element.click();
                return true;
            }
            const doc = element.ownerDocument;
            if (doc) {
                element.dispatchEvent(new MouseEvent("click", {
                    bubbles: true,
                    cancelable: true,
                    clientX: viewport?.clientX ?? point.x,
                    clientY: viewport?.clientY ?? point.y,
                }));
                return true;
            }
        }
        return false;
    }

    getScrollHost(): HTMLElement | null {
        const renderer = this.host.getRenderer?.();
        return renderer && typeof renderer.getScrollHost === "function"
            ? renderer.getScrollHost()
            : null;
    }

    scrollBy(dx: number, dy: number): boolean {
        const renderer = this.host.getRenderer?.();
        if (!renderer || typeof renderer.scrollBy !== "function") return false;
        renderer.scrollBy(dx, dy);
        return true;
    }

    private computeGeometry(layer: ReflowContentLayer | null): ReflowContentGeometry | null {
        if (!layer?.frame || !layer.mount) return null;
        const rect = layer.frame.getBoundingClientRect();
        const sectionWidth = layer.frame.clientWidth || layer.mount.clientWidth;
        const sectionHeight = layer.frame.clientHeight || layer.mount.clientHeight;
        return createReflowContentGeometry({
            clientRect: {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
            },
            sectionWidth,
            sectionHeight,
            fallbackScale: this.host.getViewScale(),
        });
    }

    destroy(): void {
        this.layer = null;
        this.geometry = null;
        this.layerVersion += 1;
    }
}
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm test tests/reflow-input-bridge.test.ts`
Expected: PASS.

```bash
git add src/features/reader/engines/reflow-input-bridge.ts tests/reflow-input-bridge.test.ts
git commit -s -m "feat(reader): add reflow content input bridge" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 5: Selection external gesture API, single commit ownership, and caret adapter

**Files:**
- Create: `src/features/reader/engines/reflow-selection-adapter.ts`
- Modify: `src/features/reader/engines/foliate-selection.ts`
- Test: `tests/reflow-selection-adapter.test.ts`
- Modify: `tests/reader-text-selection.test.ts`

- [ ] **Step 1: Write failing caret/selection adapter tests**

`tests/reflow-selection-adapter.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { resolveCaretFromPoint, setSelectionFromCaret } from "../src/features/reader/engines/reflow-selection-adapter";

describe("reflow selection adapter", () => {
    it("resolves a caret from caretRangeFromPoint and supports setBaseAndExtent", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello world";
        doc.body.append(p);
        const text = p.firstChild as Text;
        const anchorRange = doc.createRange();
        anchorRange.setStart(text, 0);
        anchorRange.setEnd(text, 0);
        const focusRange = doc.createRange();
        focusRange.setStart(text, 5);
        focusRange.setEnd(text, 5);
        (doc as any).caretRangeFromPoint = vi.fn((x: number) => x < 50 ? anchorRange : focusRange);
        const anchor = resolveCaretFromPoint(doc, 10, 10);
        const focus = resolveCaretFromPoint(doc, 100, 10);
        expect(anchor).toEqual({ node: text, offset: 0 });
        expect(focus).toEqual({ node: text, offset: 5 });
        const selection = {
            setBaseAndExtent: vi.fn(),
            removeAllRanges: vi.fn(),
            addRange: vi.fn(),
        };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, anchor!, focus!)).toBe(true);
        expect(selection.setBaseAndExtent).toHaveBeenCalledWith(text, 0, text, 5);
    });

    it("falls back to Range when setBaseAndExtent is unavailable", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        const text = p.firstChild as Text;
        const selection = { removeAllRanges: vi.fn(), addRange: vi.fn() };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, { node: text, offset: 0 }, { node: text, offset: 5 })).toBe(true);
        expect(selection.addRange).toHaveBeenCalledOnce();
        expect(selection.addRange.mock.calls[0][0].toString()).toBe("hello");
    });

    it("returns null when the caret is not in a text node", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        (doc as any).caretRangeFromPoint = vi.fn(() => {
            const range = doc.createRange();
            range.setStart(p, 0);
            range.collapse(true);
            return range;
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toBeNull();
    });
});
```

- [ ] **Step 2: Run and verify it fails**

Run: `pnpm test tests/reflow-selection-adapter.test.ts`
Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement `reflow-selection-adapter.ts`**

```ts
export interface ReflowCaret {
    node: Node;
    offset: number;
}

function isTextNode(node: Node | null | undefined): node is Text {
    return Boolean(node && node.nodeType === Node.TEXT_NODE);
}

export function resolveCaretFromPoint(doc: Document, x: number, y: number): ReflowCaret | null {
    if (!doc || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    let range: Range | null = null;
    try {
        if (typeof (doc as any).caretRangeFromPoint === "function") {
            range = (doc as any).caretRangeFromPoint(x, y);
        } else if (typeof (doc as any).caretPositionFromPoint === "function") {
            const position = (doc as any).caretPositionFromPoint(x, y);
            if (position?.offsetNode) {
                return { node: position.offsetNode, offset: position.offset ?? 0 };
            }
        }
    } catch {
        return null;
    }
    if (!range) return null;
    const node = range.startContainer;
    if (!isTextNode(node)) return null;
    return { node, offset: range.startOffset };
}

export function setSelectionFromCaret(
    doc: Document,
    anchor: ReflowCaret,
    focus: ReflowCaret,
): boolean {
    const selection = doc.getSelection?.();
    if (!selection) return false;
    try {
        if (typeof selection.setBaseAndExtent === "function") {
            selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
            return true;
        }
        const range = doc.createRange();
        range.setStart(anchor.node, anchor.offset);
        range.setEnd(focus.node, focus.offset);
        if (range.collapsed && (anchor.node !== focus.node || anchor.offset > focus.offset)) {
            range.setStart(focus.node, focus.offset);
            range.setEnd(anchor.node, anchor.offset);
        }
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
    } catch {
        return false;
    }
}
```

- [ ] **Step 4: Extend `FoliateSelectionController`**

Add fields to the controller:

```ts
    private externalGestureActive = false;
    private externalGestureCallback: ((selection: ReaderTextSelection) => void) | null = null;
    private externalGestureKeys = new Map<number, string>();
    private externalGestureAnchor: { sectionIndex: number; doc: Document; anchor: ReflowCaret } | null = null;
```

In `setupIframeSelectionListener`, save the callback:

```ts
        this.externalGestureCallback = callback;
```

In the attached `selectionchange` handler, add at the top:

```ts
                if (this.externalGestureActive) return;
```

In the injected script's `selectionchange` handler and `scheduleCapture`/`scheduleAutoCapture` callbacks add:

```js
                if (document.__modu_external_selection_active) return;
```

Add methods:

```ts
    private setExternalSelectionSuppressed(doc: Document | null, active: boolean): void {
        this.externalGestureActive = active;
        if (doc) (doc as any).__modu_external_selection_active = active;
    }

    beginExternalSelection(input: {
        pointerId: number;
        doc: Document;
        sectionIndex: number;
        x: number;
        y: number;
    }): boolean {
        const anchor = resolveCaretFromPoint(input.doc, input.x, input.y);
        if (!anchor) return false;
        this.externalGestureAnchor = { sectionIndex: input.sectionIndex, doc: input.doc, anchor };
        this.setExternalSelectionSuppressed(input.doc, true);
        this.host.onSelectionInteractionStart?.();
        return true;
    }

    updateExternalSelection(input: { doc: Document; x: number; y: number }): boolean {
        const state = this.externalGestureAnchor;
        if (!state || state.doc !== input.doc) return false;
        const focus = resolveCaretFromPoint(input.doc, input.x, input.y);
        if (!focus) return false;
        return setSelectionFromCaret(input.doc, state.anchor, focus);
    }

    endExternalSelection(input: { doc: Document; x: number; y: number; callback?: (selection: ReaderTextSelection) => void }): void {
        const state = this.externalGestureAnchor;
        const suppressedDoc = input.doc;
        this.externalGestureAnchor = null;
        this.setExternalSelectionSuppressed(suppressedDoc, false);
        if (!state || state.doc !== input.doc) return;
        const callback = input.callback ?? this.externalGestureCallback;
        if (!callback) return;
        try {
            const selection = input.doc.getSelection();
            if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
            const text = selection.toString().trim();
            if (!text) return;
            const range = selection.getRangeAt(0);
            const cfi = this.host.getCFIFromRange(state.sectionIndex, range);
            if (!cfi) return;
            const payload = createReaderTextSelection({
                cfi,
                sectionIndex: state.sectionIndex,
                text,
                anchor: typeof range.cloneRange === "function" ? range.cloneRange() : range,
                viewScale: this.host.getViewScale?.() ?? 1,
            });
            if (!payload) return;
            const key = selectionIdentityKey({ sectionIndex: state.sectionIndex, cfi, text: payload.text });
            if (this.externalGestureKeys.get(state.sectionIndex) === key) return;
            this.externalGestureKeys.set(state.sectionIndex, key);
            this.host.setSelectionNavLockUntil(Date.now() + 2000);
            callback(payload);
        } catch {
            // Selection may have been collapsed or a section replaced.
        }
    }

    cancelExternalSelection(doc?: Document): void {
        const state = this.externalGestureAnchor;
        this.externalGestureAnchor = null;
        this.setExternalSelectionSuppressed(doc ?? state?.doc ?? null, false);
    }
```

Import `resolveCaretFromPoint`/`setSelectionFromCaret` and `type ReflowCaret` from `./reflow-selection-adapter`; reset `externalGestureActive`, `externalGestureAnchor`, `externalGestureKeys`, and `__modu_external_selection_active` flags in `destroy()`.

- [ ] **Step 5: Add tests and commit**

In `tests/reader-text-selection.test.ts` add a test using the existing fake-doc harness:
- `beginExternalSelection` sets suppression;
- `updateExternalSelection` calls `setBaseAndExtent` or adds a non-collapsed range;
- `endExternalSelection` invokes callback exactly once with sectionIndex/CFI/text;
- iframe `selectionchange` during external gesture does not schedule an auto capture.

Run:

```bash
pnpm test tests/reflow-selection-adapter.test.ts tests/reader-text-selection.test.ts
```

Expected: PASS.

```bash
git add src/features/reader/engines/reflow-selection-adapter.ts src/features/reader/engines/foliate-selection.ts tests/reflow-selection-adapter.test.ts tests/reader-text-selection.test.ts
git commit -s -m "feat(reader): add external reflow selection ownership" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 6: Pointer-driven scroll, momentum, and selection handle layer

**Files:**
- Create: `src/features/reader/engines/reflow-scroll-controller.ts`
- Create: `src/features/reader/engines/reflow-selection-handles.ts`
- Test: `tests/reflow-scroll-controller.test.ts`
- Test: `tests/reflow-selection-handles.test.ts`

- [ ] **Step 1: Write failing tests**

`tests/reflow-scroll-controller.test.ts`:

```ts
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReflowScrollController } from "../src/features/reader/engines/reflow-scroll-controller";

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("reflow pointer scroll controller", () => {
    it("pans and coalesces progress once per animation frame", () => {
        const scrollHost = document.createElement("div");
        Object.defineProperties(scrollHost, {
            scrollTop: { writable: true, value: 0 },
            scrollHeight: { value: 2000 },
            clientHeight: { value: 600 },
        });
        const frames = new Map<number, FrameRequestCallback>();
        let nextFrame = 1;
        vi.stubGlobal("requestAnimationFrame", vi.fn((cb: FrameRequestCallback) => {
            const id = nextFrame++;
            frames.set(id, cb);
            return id;
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn((id: number) => frames.delete(id)));
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 200, y: 300 });
        controller.move({ x: 200, y: 200 });
        expect(scrollHost.scrollTop).toBeGreaterThan(0);
        for (const cb of frames.values()) cb(16);
        expect(onProgress).toHaveBeenCalledTimes(1);
        controller.cancel("new-input");
        expect(controller.isActive()).toBe(false);
    });

    it("cancels momentum on new input, wheel, scrollbar, and external scroll", () => {
        const scrollHost = document.createElement("div");
        Object.defineProperties(scrollHost, {
            scrollTop: { writable: true, value: 100 },
            scrollHeight: { value: 2000 },
            clientHeight: { value: 600 },
        });
        vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
        const controller = new ReflowScrollController({ onProgress: vi.fn() });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 10, y: 10 });
        controller.move({ x: 10, y: 0 });
        controller.end();
        expect(controller.hasMomentum()).toBe(true);
        controller.cancel("wheel");
        expect(controller.hasMomentum()).toBe(false);
        controller.onExternalScroll();
        expect(controller.isActive()).toBe(false);
    });
});
```

`tests/reflow-selection-handles.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ReflowSelectionHandleLayer } from "../src/features/reader/engines/reflow-selection-handles";

describe("reflow selection handles", () => {
    it("mounts handles with design-system square corners and clears on hide", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const layer = new ReflowSelectionHandleLayer({
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
        });
        layer.mount(host);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const handles = layer.element.querySelectorAll("button");
        expect(handles).toHaveLength(2);
        expect((handles[0] as HTMLElement).style.borderRadius).toBe("0");
        expect((handles[0] as HTMLElement).getAttribute("aria-hidden")).toBe("true");
        layer.hide();
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
        layer.destroy();
    });
});
```

- [ ] **Step 2: Run and verify it fails**

Run:

```bash
pnpm test tests/reflow-scroll-controller.test.ts tests/reflow-selection-handles.test.ts
```

Expected: FAIL because the modules do not exist.

- [ ] **Step 3: Implement `reflow-scroll-controller.ts`**

```ts
export interface ReflowScrollPoint {
    x: number;
    y: number;
}

export type ReflowScrollCancelReason =
    | "new-input"
    | "wheel"
    | "keyboard"
    | "scrollbar"
    | "navigation"
    | "layout"
    | "panel"
    | "deactivation"
    | "unmount"
    | "external-scroll";

export interface ReflowScrollControllerHost {
    onProgress: (position: { top: number; left: number; deltaY: number }) => void;
}

export class ReflowScrollController {
    private host: HTMLElement | null = null;
    private active = false;
    private momentum = false;
    private lastPoint: ReflowScrollPoint | null = null;
    private velocity = 0;
    private rafId: number | null = null;
    private lastFrameAt = 0;
    private pendingProgress: { top: number; left: number; deltaY: number } | null = null;

    constructor(private readonly callbacks: ReflowScrollControllerHost) {}

    setScrollHost(host: HTMLElement | null): void {
        if (this.host !== host) this.cancel("layout");
        this.host = host;
    }

    isActive(): boolean {
        return this.active || this.momentum;
    }

    hasMomentum(): boolean {
        return this.momentum;
    }

    start(point: ReflowScrollPoint): void {
        this.cancel("new-input");
        if (!this.host) return;
        this.active = true;
        this.lastPoint = { ...point };
        this.velocity = 0;
    }

    move(point: ReflowScrollPoint): void {
        if (!this.active || !this.host || !this.lastPoint) return;
        const dx = point.x - this.lastPoint.x;
        const dy = point.y - this.lastPoint.y;
        this.lastPoint = { ...point };
        this.velocity = dy;
        this.applyScroll(dx, dy, true);
    }

    end(): void {
        if (!this.active) return;
        this.active = false;
        if (this.host && Math.abs(this.velocity) > 0.5) {
            this.momentum = true;
            this.lastFrameAt = performance.now();
            this.scheduleFrame();
        }
    }

    cancel(_reason: ReflowScrollCancelReason): void {
        this.active = false;
        this.momentum = false;
        this.lastPoint = null;
        this.velocity = 0;
        this.pendingProgress = null;
        if (this.rafId !== null) {
            cancelAnimationFrame(this.rafId);
            this.rafId = null;
        }
    }

    onExternalScroll(): void {
        this.cancel("external-scroll");
    }

    private applyScroll(dx: number, dy: number, queueProgress: boolean): void {
        if (!this.host) return;
        const before = this.host.scrollTop;
        this.host.scrollLeft += dx;
        this.host.scrollTop += dy;
        const appliedDelta = this.host.scrollTop - before;
        if (queueProgress) {
            this.pendingProgress = {
                top: this.host.scrollTop,
                left: this.host.scrollLeft,
                deltaY: appliedDelta,
            };
            this.scheduleFrame();
        }
    }

    private scheduleFrame(): void {
        if (this.rafId !== null) return;
        this.rafId = requestAnimationFrame((time) => this.tick(time));
    }

    private tick(time: number): void {
        this.rafId = null;
        if (this.pendingProgress) {
            this.callbacks.onProgress(this.pendingProgress);
            this.pendingProgress = null;
        }
        if (!this.momentum || !this.host) return;
        const dt = Math.max(1, time - this.lastFrameAt);
        this.lastFrameAt = time;
        this.velocity *= Math.pow(0.94, dt / 16);
        if (Math.abs(this.velocity) < 0.5) {
            this.momentum = false;
            return;
        }
        this.applyScroll(0, this.velocity * (dt / 16), true);
        this.scheduleFrame();
    }
}
```

- [ ] **Step 4: Implement `reflow-selection-handles.ts`**

```ts
export type ReflowSelectionHandleRole = "start" | "end";

export interface ReflowSelectionHandlePosition {
    x: number;
    y: number;
    role: ReflowSelectionHandleRole;
}

export interface ReflowSelectionHandleHost {
    onDragStart: (role: ReflowSelectionHandleRole, event: PointerEvent) => void;
    onDragMove: (role: ReflowSelectionHandleRole, event: PointerEvent) => void;
    onDragEnd: (role: ReflowSelectionHandleRole, event: PointerEvent) => void;
}

export class ReflowSelectionHandleLayer {
    readonly element: HTMLDivElement;
    private readonly buttons = new Map<ReflowSelectionHandleRole, HTMLButtonElement>();
    private host: HTMLElement | null = null;
    private dragRole: ReflowSelectionHandleRole | null = null;

    constructor(private readonly callbacks: ReflowSelectionHandleHost) {
        this.element = document.createElement("div");
        this.element.setAttribute("aria-hidden", "true");
        Object.assign(this.element.style, {
            position: "absolute",
            inset: "0",
            pointerEvents: "none",
            zIndex: "2",
        });
    }

    mount(host: HTMLElement): void {
        if (this.host === host) return;
        this.unmount();
        this.host = host;
        host.append(this.element);
    }

    unmount(): void {
        this.element.remove();
        this.host = null;
    }

    show(positions: ReflowSelectionHandlePosition[]): void {
        this.hide();
        for (const position of positions) {
            const button = document.createElement("button");
            button.type = "button";
            button.dataset.role = position.role;
            Object.assign(button.style, {
                position: "absolute",
                left: `${position.x}px`,
                top: `${position.y}px`,
                width: "16px",
                height: "16px",
                borderRadius: "0",
                border: "0",
                background: "var(--color-accent)",
                pointerEvents: "auto",
                touchAction: "none",
            });
            button.addEventListener("pointerdown", (event) => this.handleDown(position.role, event));
            button.addEventListener("pointermove", (event) => this.handleMove(position.role, event));
            button.addEventListener("pointerup", (event) => this.handleUp(position.role, event));
            button.addEventListener("pointercancel", (event) => this.handleUp(position.role, event));
            this.buttons.set(position.role, button);
            this.element.append(button);
        }
    }

    hide(): void {
        for (const button of this.buttons.values()) button.remove();
        this.buttons.clear();
        this.dragRole = null;
    }

    destroy(): void {
        this.hide();
        this.unmount();
    }

    private handleDown(role: ReflowSelectionHandleRole, event: PointerEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.dragRole = role;
        try {
            (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
        } catch {
            // Synthetic events may reject capture.
        }
        this.callbacks.onDragStart(role, event);
    }

    private handleMove(role: ReflowSelectionHandleRole, event: PointerEvent): void {
        if (this.dragRole !== role) return;
        event.preventDefault();
        event.stopPropagation();
        this.callbacks.onDragMove(role, event);
    }

    private handleUp(role: ReflowSelectionHandleRole, event: PointerEvent): void {
        if (this.dragRole !== role) return;
        this.dragRole = null;
        this.callbacks.onDragEnd(role, event);
    }
}
```

- [ ] **Step 5: Run tests and commit**

Run:

```bash
pnpm test tests/reflow-scroll-controller.test.ts tests/reflow-selection-handles.test.ts
```

Expected: PASS.

```bash
git add src/features/reader/engines/reflow-scroll-controller.ts src/features/reader/engines/reflow-selection-handles.ts tests/reflow-scroll-controller.test.ts tests/reflow-selection-handles.test.ts
git commit -s -m "feat(reader): add pointer-driven reflow scroll and selection handles" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 7: Engine/Reader wiring, runtime surface lifecycle, and cleanup

**Files:**
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Modify: `src/features/reader/engines/foliate-selection.ts`
- Test: `tests/reflow-input-engine.test.tsx`
- Test: `tests/reflow-gesture-runtime.test.tsx`
- Test: `tests/reader-text-selection.test.ts`

- [ ] **Step 1: Write failing engine integration test**

`tests/reflow-input-engine.test.tsx` should assert:
- a surface element with `data-modu-reflow-input-surface="true"` is mounted inside the fake layer `mount`;
- surface `touchAction === "none"`, `aria-hidden === "true"`, `tabIndex === -1`;
- engine `setInkDrawing({ tool: "pen" })` with pointer events on the surface produces an external ink call and does not attach pointer listeners to the section iframe;
- section replacement rebinds the surface to the new push layer and old geometry is invalidated;
- `destroy()` removes the surface and pointer capture/listeners.

- [ ] **Step 2: Run and verify it fails**

Run: `pnpm test tests/reflow-input-engine.test.tsx`
Expected: FAIL because engine wiring is missing.

- [ ] **Step 3: Wire modules in `foliate-engine.ts`**

Add imports:

```ts
import { ReflowInputBridge, type ReflowContentLayer, type ReflowPointTarget } from "./reflow-input-bridge";
import { ReflowInputSurface } from "./reflow-input-surface";
import { ReflowPointerRouter, type ReflowPointerInput } from "./reflow-pointer-router";
import { ReflowScrollController } from "./reflow-scroll-controller";
import { ReflowSelectionHandleLayer } from "./reflow-selection-handles";
```

Add fields:

```ts
    private readonly reflowInputBridge: ReflowInputBridge;
    private readonly reflowInputSurface: ReflowInputSurface;
    private readonly reflowPointerRouter: ReflowPointerRouter;
    private readonly reflowScrollController: ReflowScrollController;
    private readonly reflowSelectionHandles: ReflowSelectionHandleLayer;
    private reflowSurfaceMount: HTMLElement | null = null;
    private reflowActiveTool: "none" | "pen" | "eraser" | "highlighter" = "none";
    private pendingActivationTarget: ReflowPointTarget | null = null;
    private pendingActivationPointerId: number | null = null;
    private pendingActivationPoint: { x: number; y: number } | null = null;
    private reflowTouchGesture: {
        pointerId: number;
        startClientX: number;
        startClientY: number;
        moved: boolean;
        selecting: boolean;
        scrolling: boolean;
        timer: ReturnType<typeof setTimeout> | null;
    } | null = null;
    private reflowPinch: {
        startDistance: number;
        startScale: number;
        lastMidX: number;
        lastMidY: number;
        targetScale: number;
    } | null = null;
    private reflowHandleDragPoint: { x: number; y: number } | null = null;
```

In the constructor, after selection/ink controllers are constructed:

```ts
        this.reflowInputBridge = new ReflowInputBridge({
            getRenderer: () => this.view?.renderer,
            getViewScale: () => this.getViewScale(),
        });
        this.reflowInputSurface = new ReflowInputSurface();
        this.reflowScrollController = new ReflowScrollController({
            onProgress: (position) => {
                this.view?.renderer?.dispatchEvent?.(
                    new CustomEvent("reflow-scroll-progress", { detail: position }),
                );
            },
        });
        this.reflowPointerRouter = new ReflowPointerRouter({
            onPointer: (phase, input) => this.handleReflowPointer(phase, input),
            onMultiTouch: (phase, pointers) => this.handleReflowMultiTouch(phase, pointers),
            onLostCapture: () => this.selectionController.cancelExternalSelection(),
        });
        this.reflowSelectionHandles = new ReflowSelectionHandleLayer({
            onDragStart: () => {
                this.cancelReflowScrollMomentum();
            },
            onDragMove: (_role, event) => this.handleReflowHandleDrag(_role, event),
            onDragEnd: (_role, event) => this.finishReflowHandleDrag(event),
        });
```

Add methods:

```ts
    public isReflowInputSurfaceActive(): boolean {
        return Boolean(this.reflowSurfaceMount) && !this.isFixedLayoutFormat;
    }

    public syncReflowInputSurface(): void {
        const changed = this.reflowInputBridge.sync();
        const layer: ReflowContentLayer | null = this.reflowInputBridge.getLayer();
        const mount = layer?.mount ?? null;
        if (!changed && mount === this.reflowSurfaceMount) return;
        this.reflowInputSurface.setEnabled(Boolean(mount) && !this.isFixedLayoutFormat);
        if (mount) {
            this.reflowInputSurface.mount(mount);
            this.reflowSelectionHandles.mount(mount);
            this.reflowPointerRouter.attach(this.reflowInputSurface.element);
            this.reflowScrollController.setScrollHost(this.reflowInputBridge.getScrollHost());
        } else {
            this.reflowPointerRouter.detach();
            this.reflowInputSurface.unmount();
            this.reflowSelectionHandles.unmount();
            this.reflowScrollController.setScrollHost(null);
        }
        this.reflowSurfaceMount = mount;
    }

    private handleReflowPointer(phase: "down" | "move" | "up" | "cancel", input: ReflowPointerInput): void {
        this.syncReflowInputSurface();
        const mapped = this.reflowInputBridge.mapClientPoint(input.clientX, input.clientY);
        if (!mapped) return;
        const layer = mapped.layer;
        if (!layer.doc) return;
        const target = this.reflowInputBridge.resolvePointTarget(mapped.point);
        this.reflowInputSurface.setCursor(
            this.reflowInputBridge.getCursorForTarget(target, this.reflowActiveTool) as any,
        );

        if (input.pointerType === "touch" && this.reflowActiveTool !== "pen" && this.reflowActiveTool !== "eraser") {
            this.handleReflowTouchPointer(phase, input, layer, mapped.point, target);
            return;
        }

        if (phase === "down") {
            this.reflowScrollController.cancel("new-input");
            if (target.kind === "interactive" || target.kind === "highlight") {
                this.pendingActivationTarget = target;
                this.pendingActivationPointerId = input.pointerId;
                this.pendingActivationPoint = mapped.point;
                return;
            }
            if (this.reflowActiveTool === "pen" || this.reflowActiveTool === "eraser") {
                this.inkInteraction.handleReflowPointer({
                    phase,
                    pointerId: input.pointerId,
                    pointerType: input.pointerType,
                    button: input.button,
                    isPrimary: input.isPrimary,
                    clientX: mapped.point.x,
                    clientY: mapped.point.y,
                    doc: layer.doc,
                    sectionIndex: layer.index ?? 0,
                });
                return;
            }
            this.selectionController.beginExternalSelection({
                pointerId: input.pointerId,
                doc: layer.doc,
                sectionIndex: layer.index ?? 0,
                x: mapped.point.x,
                y: mapped.point.y,
            });
            return;
        }

        if (phase === "move") {
            if (this.pendingActivationTarget) return;
            if (this.reflowActiveTool === "pen" || this.reflowActiveTool === "eraser") {
                this.inkInteraction.handleReflowPointer({
                    phase,
                    pointerId: input.pointerId,
                    pointerType: input.pointerType,
                    button: input.button,
                    isPrimary: input.isPrimary,
                    clientX: mapped.point.x,
                    clientY: mapped.point.y,
                    coalesced: input.coalesced,
                    doc: layer.doc,
                    sectionIndex: layer.index ?? 0,
                });
            } else {
                this.selectionController.updateExternalSelection({
                    doc: layer.doc,
                    x: mapped.point.x,
                    y: mapped.point.y,
                });
            }
            return;
        }

        if (phase === "up") {
            if (this.pendingActivationTarget) {
                const target = this.pendingActivationTarget;
                this.pendingActivationTarget = null;
                if (target.kind === "highlight" && target.highlight) {
                    this.activateReflowOverlay(target.highlight[0], target.highlight[1], layer.index ?? 0);
                } else {
                    this.reflowInputBridge.activateTarget(target, mapped.point, {
                        clientX: input.clientX,
                        clientY: input.clientY,
                    });
                }
                return;
            }
            if (this.reflowActiveTool === "pen" || this.reflowActiveTool === "eraser") {
                this.inkInteraction.handleReflowPointer({
                    phase: "up",
                    pointerId: input.pointerId,
                    pointerType: input.pointerType,
                    button: input.button,
                    isPrimary: input.isPrimary,
                    clientX: mapped.point.x,
                    clientY: mapped.point.y,
                    doc: layer.doc,
                    sectionIndex: layer.index ?? 0,
                });
            } else {
                this.selectionController.endExternalSelection({
                    doc: layer.doc,
                    x: mapped.point.x,
                    y: mapped.point.y,
                    callback: this.options.onTextSelected,
                });
            }
            return;
        }

        this.cancelReflowGesture();
    }

    private handleReflowTouchPointer(
        phase: "down" | "move" | "up" | "cancel",
        input: ReflowPointerInput,
        layer: ReflowContentLayer,
        point: { x: number; y: number },
        target: ReflowPointTarget,
    ): void {
        if (phase === "down") {
            if (target.kind === "interactive" || target.kind === "highlight") {
                this.pendingActivationTarget = target;
                this.pendingActivationPointerId = input.pointerId;
                this.pendingActivationPoint = point;
                return;
            }
            this.reflowScrollController.cancel("new-input");
            const gesture = {
                pointerId: input.pointerId,
                startClientX: input.clientX,
                startClientY: input.clientY,
                moved: false,
                selecting: false,
                scrolling: false,
                timer: null as ReturnType<typeof setTimeout> | null,
            };
            gesture.timer = setTimeout(() => {
                gesture.timer = null;
                if (gesture.moved || this.reflowTouchGesture !== gesture || !layer.doc) return;
                gesture.selecting = true;
                this.selectionController.beginExternalSelection({
                    pointerId: input.pointerId,
                    doc: layer.doc,
                    sectionIndex: layer.index ?? 0,
                    x: point.x,
                    y: point.y,
                });
            }, 200);
            this.reflowTouchGesture = gesture;
            return;
        }

        const gesture = this.reflowTouchGesture;
        if (!gesture || gesture.pointerId !== input.pointerId) return;
        const distanceFromStart = Math.hypot(
            input.clientX - gesture.startClientX,
            input.clientY - gesture.startClientY,
        );

        if (phase === "move") {
            if (gesture.timer && distanceFromStart > 10) {
                clearTimeout(gesture.timer);
                gesture.timer = null;
                gesture.moved = true;
            }
            if (gesture.selecting && layer.doc) {
                this.selectionController.updateExternalSelection({
                    doc: layer.doc,
                    x: point.x,
                    y: point.y,
                });
                return;
            }
            if (this.flow === "scroll" && distanceFromStart > 8) {
                if (!gesture.scrolling) {
                    gesture.scrolling = true;
                    this.reflowScrollController.start({ x: input.clientX, y: input.clientY });
                } else {
                    this.reflowScrollController.move({ x: input.clientX, y: input.clientY });
                }
            }
            return;
        }

        if (gesture.timer) clearTimeout(gesture.timer);
        gesture.timer = null;
        if (gesture.scrolling) {
            this.reflowScrollController.end();
        } else if (gesture.selecting && layer.doc) {
            this.selectionController.endExternalSelection({
                doc: layer.doc,
                x: point.x,
                y: point.y,
                callback: this.options.onTextSelected,
            });
        } else if (phase === "up") {
            const dx = input.clientX - gesture.startClientX;
            const dy = input.clientY - gesture.startClientY;
            if (this.flow !== "scroll" && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
                if (dx > 0) this.prev();
                else this.next();
            } else if (target.kind === "highlight" && target.highlight) {
                this.activateReflowOverlay(target.highlight[0], target.highlight[1], layer.index ?? 0);
            } else if (target.kind === "interactive") {
                this.reflowInputBridge.activateTarget(target, point, {
                    clientX: input.clientX,
                    clientY: input.clientY,
                });
            } else {
                this.options.onViewportTap?.();
            }
        }
        this.reflowTouchGesture = null;
    }

    private handleReflowMultiTouch(phase: "start" | "move" | "end", pointers: ReflowPointerInput[]): void {
        this.cancelReflowGesture();
        if (phase === "end" || pointers.length < 2) {
            if (this.reflowPinch && this.flow !== "scroll") {
                this.setZoomLevel(this.reflowPinch.targetScale);
            }
            this.reflowPinch = null;
            return;
        }
        const [first, second] = pointers;
        const midX = (first.clientX + second.clientX) / 2;
        const midY = (first.clientY + second.clientY) / 2;
        const distance = Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
        if (phase === "start" || !this.reflowPinch) {
            this.reflowPinch = {
                startDistance: Math.max(distance, 1),
                startScale: this.getViewScale(),
                lastMidX: midX,
                lastMidY: midY,
                targetScale: this.getViewScale(),
            };
            return;
        }
        const pinch = this.reflowPinch;
        if (this.flow === "scroll") {
            this.reflowInputBridge.scrollBy(
                -(midX - pinch.lastMidX),
                -(midY - pinch.lastMidY),
            );
            pinch.lastMidX = midX;
            pinch.lastMidY = midY;
            return;
        }
        const geometry = this.reflowInputBridge.getGeometry();
        const mappedMid = this.reflowInputBridge.mapClientPoint(midX, midY);
        if (!geometry || !mappedMid) return;
        pinch.targetScale = pinch.startScale * (distance / pinch.startDistance);
        this.setZoomFocalPoint(
            midX - geometry.left,
            midY - geometry.top,
            pinch.targetScale,
            true,
        );
        pinch.lastMidX = midX;
        pinch.lastMidY = midY;
    }

    private activateReflowOverlay(value: string, range: Range, sectionIndex: number): void {
        this.handleShowAnnotation({ value, range, index: sectionIndex });
    }

    private cancelReflowScrollMomentum(): void {
        this.reflowScrollController.cancel("new-input");
    }

    private handleReflowHandleDrag(_role: "start" | "end", event: PointerEvent): void {
        const layer = this.reflowInputBridge.getLayer();
        if (!layer?.doc) return;
        const scaled = this.reflowInputBridge.mapClientPoint(event.clientX, event.clientY);
        if (!scaled) return;
        this.reflowHandleDragPoint = scaled.point;
        this.selectionController.updateExternalSelection({
            doc: layer.doc,
            x: scaled.point.x,
            y: scaled.point.y,
        });
    }

    private finishReflowHandleDrag(event: PointerEvent): void {
        const layer = this.reflowInputBridge.getLayer();
        if (!layer?.doc) {
            this.reflowHandleDragPoint = null;
            return;
        }
        const scaled = this.reflowInputBridge.mapClientPoint(event.clientX, event.clientY);
        const point = scaled?.point ?? this.reflowHandleDragPoint;
        this.reflowHandleDragPoint = null;
        if (!point) return;
        this.selectionController.updateExternalSelection({
            doc: layer.doc,
            x: point.x,
            y: point.y,
        });
        this.selectionController.endExternalSelection({
            doc: layer.doc,
            x: point.x,
            y: point.y,
            callback: this.options.onTextSelected,
        });
    }

    private cancelReflowGesture(): void {
        if (this.reflowTouchGesture?.timer) clearTimeout(this.reflowTouchGesture.timer);
        this.reflowTouchGesture = null;
        this.reflowPinch = null;
        this.reflowHandleDragPoint = null;
        this.pendingActivationTarget = null;
        this.pendingActivationPointerId = null;
        this.pendingActivationPoint = null;
        this.inkInteraction.cancelActiveGesture();
        this.selectionController.cancelExternalSelection();
        this.reflowScrollController.cancel("new-input");
    }
```

Extract the existing `show-annotation` listener body into `private handleShowAnnotation(detail: { value: string; range: Range; index?: number }): void` and call it from both the existing `view.addEventListener("show-annotation", ...)` handler and `activateReflowOverlay`. In `setInkDrawing`, update `this.reflowActiveTool = options.tool === "pen" || options.tool === "eraser" ? options.tool : this.reflowActiveTool`, then call `this.syncReflowInputSurface()`.

Call `syncReflowInputSurface()` in existing `load`/`relocate`/layout invalidation paths and at the end of `setInkDrawing`; call cleanup in `destroy()`:

```ts
        this.cancelReflowGesture();
        this.selectionController.destroy();
        this.reflowPointerRouter.detach();
        this.reflowInputSurface.destroy();
        this.reflowSelectionHandles.destroy();
        this.reflowInputBridge.destroy();
```

- [ ] **Step 4: Update `ReaderViewport.tsx` touch listener gating**

Add near the touch effect in `ReaderViewport.tsx`:

```ts
        const isReflowSurfaceActive = () => {
            const engine = getEngine?.() as any;
            return Boolean(engine?.isReflowInputSurfaceActive?.());
        };
```

At the top of `handleTouchStart`, `handleTouchMove`, `handleTouchEnd`, and `handleTouchCancel` add:

```ts
            if (isReflowSurfaceActive()) return;
```

This keeps PDF/comic/fixed-layout touch listeners intact while preventing duplicate reflow touch handling. Add `getEngine` to the effect dependency array where needed.

- [ ] **Step 5: Add engine integration and cleanup tests**

In `tests/reflow-input-engine.test.tsx` and `tests/reflow-gesture-runtime.test.tsx` add tests for:
- surface mount/rebind/dispose on section change and destroy;
- cursor update for link/text/tool and cursor auto-hide restoration;
- pointer cancellation/blur/visibility/tool change cancels gesture and clears preview/selection;
- momentum cancelled on new pointer/wheel/scrollbar/external scroll/panel open/navigation/layout/unmount;
- tap-to-toggle chrome and existing-highlight activation via bridge hooks;
- no iframe pointer listeners/capture on reflow path;
- fallback mode/touch select handle layer mounting and design-system style assertions.

- [ ] **Step 6: Run tests and commit**

Run:

```bash
pnpm test tests/reflow-input-engine.test.tsx tests/reflow-gesture-runtime.test.tsx tests/reader-text-selection.test.ts
```

Expected: PASS.

```bash
git add src/features/reader/engines/foliate-engine.ts src/features/reader/components/ReaderViewport.tsx src/features/reader/engines/foliate-selection.ts tests/reflow-input-engine.test.tsx tests/reflow-gesture-runtime.test.tsx tests/reader-text-selection.test.ts
git commit -s -m "feat(reader): wire runtime reflow input surface into engine" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 8: Runtime patch refresh, docs, e2e/manual verification

**Files:**
- Modify: `scripts/patches/*` via sync script output
- Modify: `docs/reader.md`
- Modify: `docs/annotations.md`
- Modify: `docs/modules.md`
- Modify: `docs/testing-e2e.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Refresh runtime patches**

Run:

```bash
bash scripts/sync-foliate-js.sh --refresh-patches
pnpm foliate:check
```

Expected: `pnpm foliate:check` passes and only owned runtime patches changed.

- [ ] **Step 2: Update documentation**

- `docs/reader.md`: runtime-managed reflow input surface, runtime content-input bridge, `touch-action: none`/pointer-driven Scroll matrix, momentum cancellation/mutual exclusion, Paged vs Scroll semantics, focus handoff, cursor/auto-hide, scrollbar layering, lifecycle cleanup.
- `docs/annotations.md`: parent-document reflow pen/eraser/highlighter/selection paths, single selection commit owner, handle layer fallback, focus-transfer behavior.
- `docs/modules.md`: new reader input modules and runtime bridge ownership.
- `docs/testing-e2e.md`: WebView2 + Wacom manual checklist and touch/scrollbar/cursor/momentum checklist.
- `CHANGELOG.md`: unreleased entry for reflow pen input isolation; mention no persisted format/sync protocol change.

- [ ] **Step 3: Run full gates and relevant E2E**

Run:

```bash
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
pnpm e2e --list
pnpm e2e reader-text-selection
pnpm e2e reflow-ink-scaling
pnpm e2e 04-highlight-workbench-export
```

Expected: all pass with no new design-system violations.

- [ ] **Step 4: Manual WebView2 + Wacom verification**

With Windows Ink enabled by default, verify:

- extended Pen/Eraser session;
- Highlighter pen selection after drawing;
- ordinary Copy/Define selection after drawing;
- switching among Pen/Eraser/Highlighter/ordinary selection without restart;
- Paged/Scroll pointer-driven touch scrolling, momentum, cancellation, and section handoff;
- content scrollbar and paged zoom pan-scrollbar drag;
- cursor hover/auto-hide behavior;
- focus loss/recovery, section replacement, tool switching, panel/popover opening, and reader unmount;
- no iframe pen pointer listener/capture regression.

Record results in the change verification notes.

- [ ] **Step 5: Final diff review and commit**

Run:

```bash
git status --short
git diff --check
git add scripts/patches docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md CHANGELOG.md
git commit -s -m "docs(reader): document reflow pen input isolation" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: only intended files committed; no unrelated working-tree changes swept in.

---

## Self-Review Notes

- Spec coverage: Tasks 1–7 cover geometry/runtime bridge, surface/router, ink, activation/cursor/scrollbar, selection single commit/focus-transfer, Scroll momentum/touch/multi-pointer/handles, and engine/Reader integration; Task 8 covers runtime patches, docs, e2e, and manual hardware verification.
- Default reflow touch policy is `touch-action: none` with pointer-driven Scroll panning/momentum; no native Scroll-mode touch path is assumed. A spike-validated native path may only be used if it preserves selection/drag/pointercancel semantics.
- The shadow-tree surface spike and fallback gate are mandatory before migration. If the spike fails, pause and update this plan with the concrete light-DOM fallback before executing Tasks 2+.
- No persisted ink/selection format, sync protocol, PDF input path, or Wacom setting change is included.

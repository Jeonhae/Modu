# Reflow Pen Primary After Focus Loss Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore reflow Pen/Eraser, Highlight, ordinary selection, page interaction, and visible selection-handle dragging with a pen after WebView2 reports fresh pen pointers as `isPrimary: false` following Alt+Tab focus loss.

**Architecture:** `ReflowPointerRouter` becomes the acceptance and normalization boundary for idle non-touch pen input: it accepts `pointerType: "pen"` with `button === 0` regardless of `isPrimary`, stores and emits a normalized copy with `isPrimary: true` for down/move/up/cancel (including stored-pointer cancel paths), and leaves mouse/unknown acceptance, touch `isPrimary`, active-pointer, and secondary-button rules unchanged. `ReflowSelectionHandleLayer` relaxes only its pen handle-down `isPrimary` gate; mouse, touch, and unknown non-primary handle input still fails, while pointerId matching, single-drag ownership, capture, and engine commit timing stay unchanged. No engine production code or ink-controller guard changes are needed.

**Tech Stack:** TypeScript, Vitest with jsdom (router, selection-handle, engine integration tests), Markdown documentation, and Windows/WebView2 + Wacom manual verification.

**Normative specification:** `openspec/changes/reflow-pen-primary-after-focus-loss/` (`proposal.md`, `design.md`, `tasks.md`, `specs/reflow-input/spec.md`, `specs/reader-ink/spec.md`). If this plan and the OpenSpec change disagree, stop and fix the disagreement rather than silently diverging.

---

## Execution Isolation and Scope Guardrails

- The current checkout may contain unrelated deleted/modified files, untracked i18n or OpenSpec files, and a pre-existing DEV-only diagnostics change in `src/features/reader/engines/foliate-engine.ts` plus untracked `src/features/reader/engines/reflow-pen-diagnostics.ts`. Never stage or commit those unrelated changes.
- Prefer a dedicated task worktree for implementation. If working in the current checkout, stage only the exact paths listed in each commit step and inspect `git diff --cached --stat` before committing.
- Do not import `reflow-pen-diagnostics.ts` from production code. The fix must not depend on it at runtime. Decide separately whether to keep or remove it; do not delete it without maintainer confirmation.
- Expected production edits are limited to:
  - `src/features/reader/engines/reflow-pointer-router.ts`
  - `src/features/reader/engines/reflow-selection-handles.ts`
- `src/features/reader/engines/foliate-engine.ts`, `src/features/reader/engines/foliate-ink-interaction.ts`, and `src/features/reader/engines/foliate-selection.ts` keep their existing behavior. If a test appears to require an engine change, first verify the test event shape and router normalization before editing engine code.

## File Structure

### Production

- **Modify `src/features/reader/engines/reflow-pointer-router.ts`**: accept idle non-primary pen pointerdowns; normalize accepted non-touch gestures to `isPrimary: true` on down/move/up/cancel and store normalized down/move inputs so stored-pointer cancellations emit primary.
- **Modify `src/features/reader/engines/reflow-selection-handles.ts`**: reject `isPrimary === false` only when `pointerType !== "pen"` in `handleDown`; keep the drag slot, button check, capture, and pointerId matching unchanged.

### Tests

- **Modify `tests/reflow-pointer-router.test.ts`**: add router acceptance, normalization, touch preservation, stored-pointer cancellation, rejection, and active-pointer regressions.
- **Modify `tests/reflow-selection-handles.test.ts`**: extend `pointerEvent` with a `pointerType` override; add non-primary pen drag/cancel/lost-capture and rejection/concurrency regressions while keeping the existing touch non-primary test green.
- **Modify `tests/reflow-input-engine.test.tsx`**: Task 1 adds engine regressions for non-primary pen draw, eraser on a seeded reflow stroke, Highlight and ordinary selection, highlight activation/viewport tap clicks, and a second active pointer; Task 2 adds the touch-created handle dragging regression with pen commit timing.
- **Run unchanged `tests/reflow-ink-external-input.test.ts`**: proves the ink controller's own `isPrimary` guard and direct/fallback input contract did not change.

### Documentation

- **Modify `docs/reader.md`**: router pen acceptance/normalization, ink primary-pointer distinction for external reflow input, and handle visibility/dragging/commit timing.
- **Modify `docs/annotations.md`**: matching router, selection-commit lifecycle, and runtime fallback-handle wording.
- **Modify `docs/modules.md`**: replace the runtime selection-handle "touch-only" summary.
- **Modify `docs/testing-e2e.md`**: Windows/Wacom hovering-pen Alt+Tab regression step, Windows handle drag check, and Browser/Android handle check.
- **Modify `CHANGELOG.md`**: one `[Unreleased] / Fixed` entry covering both router and handle rules.

---

### Task 1: Router acceptance and primary normalization (OpenSpec 1.1 and non-handle 1.2 regressions)

**Files:**
- Modify: `src/features/reader/engines/reflow-pointer-router.ts`
- Test: `tests/reflow-pointer-router.test.ts`
- Test: `tests/reflow-input-engine.test.tsx`

- [ ] **Step 1: Add the router regression tests**

Append the following tests inside the top-level `describe("reflow pointer router", ...)` in `tests/reflow-pointer-router.test.ts`, immediately before its final `});`.

```ts
    it("accepts consecutive idle non-primary pen gestures and normalizes down/move/up to primary", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 11, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 11, pointerType: "pen", isPrimary: false, clientX: 30 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerId: 11, pointerType: "pen", isPrimary: false, clientX: 40 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 12, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerId: 12, pointerType: "pen", isPrimary: false }));

        expect(onPointer.mock.calls.map(([phase, event]) => [phase, event.pointerId, event.isPrimary])).toEqual([
            ["down", 11, true],
            ["move", 11, true],
            ["up", 11, true],
            ["down", 12, true],
            ["up", 12, true],
        ]);
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("normalizes tracked non-touch move/up by tracked membership and leaves touch isPrimary as reported", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 21, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 21, pointerType: "", isPrimary: false, clientX: 30 }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 21, pointerType: "mouse", isPrimary: false, clientX: 40 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerId: 21, pointerType: "mouse", isPrimary: false, clientX: 50 }));

        expect(onPointer.mock.calls.map(([phase, event]) => [phase, event.pointerId, event.isPrimary, event.pointerType])).toEqual([
            ["down", 21, true, "pen"],
            ["move", 21, true, "mouse"],
            ["move", 21, true, "mouse"],
            ["up", 21, true, "mouse"],
        ]);

        onPointer.mockClear();
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 22, pointerType: "touch", isPrimary: true }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 22, pointerType: "touch", isPrimary: false, clientX: 30 }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 22, pointerType: "touch", isPrimary: true, clientX: 40 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerId: 22, pointerType: "touch", isPrimary: false, clientX: 50 }));

        expect(onPointer.mock.calls.map(([phase, event]) => [phase, event.isPrimary])).toEqual([
            ["down", true],
            ["move", false],
            ["move", true],
            ["up", false],
        ]);
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("normalizes non-primary pen cancellation and stored-pointer cancel paths to primary", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 31, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointercancel", { pointerId: 31, pointerType: "pen", isPrimary: false }));
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 31, isPrimary: true }));

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 32, pointerType: "pen", isPrimary: false }));
        router.cancelActive();
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 32, isPrimary: true }));

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 33, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerId: 33, pointerType: "pen", isPrimary: false }));
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 33, isPrimary: true }));

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 34, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 34, pointerType: "", isPrimary: false, clientX: 30 }));
        router.cancelActive();
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 34, isPrimary: true }));

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 35, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 35, pointerType: "mouse", isPrimary: false, clientX: 30 }));
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerId: 35, pointerType: "mouse", isPrimary: false }));
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 35, isPrimary: true }));

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 36, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 36, pointerType: "mouse", isPrimary: false, clientX: 30 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 37, isPrimary: true, clientX: 60 }));
        expect(onPointer).toHaveBeenCalledWith("cancel", expect.objectContaining({ pointerId: 36, isPrimary: true }));
        expect(onPointer).toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 37, isPrimary: true }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 37, isPrimary: true, clientX: 60 }));
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("keeps reported non-primary state on touch cancelActive and lostpointercapture", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);

        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 41, isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "touch", pointerId: 41, isPrimary: false, clientX: 30 }));
        router.cancelActive();
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 41, isPrimary: false }));

        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 42, isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "touch", pointerId: 42, isPrimary: false, clientX: 30 }));
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerType: "touch", pointerId: 42, isPrimary: false }));
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 42, isPrimary: false }));
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("keeps non-primary mouse/unknown, secondary buttons, and active-gesture pointers rejected", () => {
        const onPointer = vi.fn();
        const { target, setPointerCapture } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 61, pointerType: "mouse", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 62, pointerType: "unknown", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 63, pointerType: "pen", isPrimary: false, button: 2 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 64, pointerType: "mouse", isPrimary: true, button: 2 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 65, pointerType: "pen", isPrimary: true, button: 2 }));
        expect(onPointer).not.toHaveBeenCalled();
        expect(setPointerCapture).not.toHaveBeenCalled();
        expect(router.isActive()).toBe(false);

        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 66, pointerType: "pen", isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 67, pointerType: "pen", isPrimary: false, clientX: 50 }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 67, pointerType: "pen", isPrimary: false, clientX: 60 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerId: 67, pointerType: "pen", isPrimary: false, clientX: 60 }));
        expect(onPointer.mock.calls.map(([phase, event]) => [phase, event.pointerId])).toEqual([["down", 66]]);
        expect(setPointerCapture).toHaveBeenCalledTimes(1);
        expect(setPointerCapture).toHaveBeenCalledWith(66);

        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 66, pointerType: "pen", isPrimary: false, clientX: 30 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerId: 66, pointerType: "pen", isPrimary: false, clientX: 30 }));
        expect(onPointer.mock.calls.map(([phase, event]) => [phase, event.pointerId])).toEqual([
            ["down", 66],
            ["move", 66],
            ["up", 66],
        ]);
        router.detach();
    });
```

- [ ] **Step 2: Add the engine integration regressions**

In `tests/reflow-input-engine.test.tsx`, replace:

```ts
import { INK_PREVIEW_KEY } from "../src/features/reader/engines/foliate-ink-core";
```

with:

```ts
import {
    INK_PREVIEW_KEY,
    buildReflowInkAnnotationV2,
} from "../src/features/reader/engines/foliate-ink-core";
```

Append the following tests inside the top-level `describe("runtime reflow input engine integration", ...)`, immediately before its final `});`.

```ts
    it("draws and commits external ink from an idle non-primary pen across consecutive gestures", () => {
        const h = makeEngineHarness();
        try {
            h.engine.setInkDrawing({
                tool: "pen",
                color: "blue",
                widthLevel: 2,
                bookId: "book-1",
                onAdd: h.onInkAdd,
            });
            const surface = h.surface()!;
            for (const pointerId of [7, 8]) {
                dispatchPointer(surface, "pointerdown", {
                    pointerType: "pen", pointerId, clientX: 30, clientY: 30, isPrimary: false,
                });
                expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(true);
                dispatchPointer(surface, "pointermove", {
                    pointerType: "pen", pointerId, clientX: 70, clientY: 50, isPrimary: false,
                });
                dispatchPointer(surface, "pointerup", {
                    pointerType: "pen", pointerId, clientX: 90, clientY: 70, isPrimary: false,
                });
                expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(false);
            }
            expect(h.engine.getInkAnnotations()).toHaveLength(2);
            expect(h.onInkAdd).toHaveBeenCalledTimes(2);
        } finally {
            h.cleanup();
        }
    });

    it("erases an existing reflow stroke with an idle non-primary pen", () => {
        const h = makeEngineHarness();
        try {
            const onRemove = vi.fn();
            h.engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onRemove });
            const annotation = buildReflowInkAnnotationV2({
                id: "seed-stroke",
                bookId: "book-1",
                sectionIndex: 0,
                color: "blue",
                widthLevel: 2,
                points: [
                    { kind: "section", fx: 0.05, fy: 0.2 },
                    { kind: "section", fx: 0.35, fy: 0.2 },
                ],
            });
            expect(annotation).not.toBeNull();
            (h.engine as any).inkRenderer.addLocalStroke(annotation!, {
                sectionIndex: 0,
                doc: h.doc,
                points: [{ x: 20, y: 20 }, { x: 100, y: 20 }],
            });
            expect(h.engine.getInkAnnotations()).toHaveLength(1);

            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 9, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 9, clientX: 90, clientY: 30, isPrimary: false,
            });

            expect(h.engine.getInkAnnotations()).toHaveLength(0);
            expect(onRemove).toHaveBeenCalledTimes(1);
            expect(onRemove.mock.calls[0][0].id).toBe("seed-stroke");
        } finally {
            h.cleanup();
        }
    });

    it("starts Highlight and ordinary selection from an idle non-primary pen", () => {
        vi.useFakeTimers();
        try {
            for (const tool of ["highlighter", "none"] as const) {
                const h = makeEngineHarness();
                try {
                    h.engine.setReflowActiveTool(tool);
                    const controller = (h.engine as any).selectionController;
                    const beginSpy = vi.spyOn(controller, "beginExternalSelection");
                    const updateSpy = vi.spyOn(controller, "updateExternalSelection");
                    const endSpy = vi.spyOn(controller, "endExternalSelection");
                    const surface = h.surface()!;

                    dispatchPointer(surface, "pointerdown", {
                        pointerType: "pen", pointerId: 31, clientX: 30, clientY: 30, isPrimary: false,
                    });
                    expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({
                        pointerId: 31,
                        pointerType: "pen",
                        sectionIndex: 0,
                        x: 10,
                        y: 20,
                    }));
                    dispatchPointer(surface, "pointermove", {
                        pointerType: "pen", pointerId: 31, clientX: 130, clientY: 30, isPrimary: false,
                    });
                    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({
                        pointerType: "pen",
                        x: 110,
                        y: 20,
                    }));
                    dispatchPointer(surface, "pointerup", {
                        pointerType: "pen", pointerId: 31, clientX: 130, clientY: 30, isPrimary: false,
                    });
                    expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({
                        pointerType: "pen",
                    }));
                    vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 5);
                    expect(h.onTextSelected).toHaveBeenCalledTimes(1);
                    expect(h.onTextSelected.mock.calls[0][0]).toMatchObject({
                        sectionIndex: 0,
                        text: "Hello",
                    });
                } finally {
                    h.cleanup();
                }
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it("handles idle non-primary pen clicks as highlight activation and viewport taps", () => {
        const h = makeEngineHarness();
        try {
            const range = h.doc.createRange();
            range.setStart(h.doc.querySelector("p")!.firstChild as Text, 0);
            range.setEnd(h.doc.querySelector("p")!.firstChild as Text, 5);
            h.overlayer.hitTest.mockReturnValue(["annotation-1", range] as any);
            (h.engine as any).annotations = new Map([[
                "a1",
                {
                    id: "a1",
                    bookId: "book-1",
                    type: "highlight",
                    location: "annotation-1",
                    selectedText: "Hello",
                    color: "yellow",
                    createdAt: new Date(),
                },
            ]]);
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 41, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 41, clientX: 30, clientY: 30, isPrimary: false,
            });
            expect(h.onHighlightActivated).toHaveBeenCalledTimes(1);
            expect(h.onViewportTap).not.toHaveBeenCalled();

            h.overlayer.hitTest.mockReturnValue([]);
            (h.doc as any).elementFromPoint = vi.fn(() => null);
            (h.engine as any)._lastAnnotationActivatedAt = 0;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 42, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 42, clientX: 30, clientY: 30, isPrimary: false,
            });
            expect(h.onViewportTap).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
        }
    });

    it("ignores a second idle non-primary pen while another pen gesture is active", () => {
        const h = makeEngineHarness();
        try {
            h.engine.setInkDrawing({
                tool: "pen",
                color: "blue",
                widthLevel: 2,
                bookId: "book-1",
                onAdd: h.onInkAdd,
            });
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 61, clientX: 30, clientY: 30, isPrimary: false,
            });
            dispatchPointer(surface, "pointerdown", {
                pointerType: "pen", pointerId: 62, clientX: 200, clientY: 300, isPrimary: false,
            });
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 62, clientX: 220, clientY: 320, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 62, clientX: 220, clientY: 320, isPrimary: false,
            });
            expect((h.engine as any).inkInteraction.hasActiveGesture()).toBe(true);
            expect(h.onInkAdd).not.toHaveBeenCalled();
            dispatchPointer(surface, "pointermove", {
                pointerType: "pen", pointerId: 61, clientX: 70, clientY: 50, isPrimary: false,
            });
            dispatchPointer(surface, "pointerup", {
                pointerType: "pen", pointerId: 61, clientX: 90, clientY: 70, isPrimary: false,
            });
            expect(h.engine.getInkAnnotations()).toHaveLength(1);
            expect(h.onInkAdd).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
        }
    });
```

- [ ] **Step 3: Run the focused tests and verify the new cases fail for the current gate**

Run:

```powershell
pnpm test tests/reflow-pointer-router.test.ts tests/reflow-input-engine.test.tsx
```

Expected: the new pen acceptance/normalization router tests and all five new engine tests (draw, erase, selection, clicks, second-pointer rejection) fail because the current router returns at `if (input.isPrimary === false || input.button !== 0) return;` and never emits or activates the pen gesture. The new touch-preservation router test and every existing test in both files pass, guarding unchanged touch behavior. Do not change production code until this red result is observed.

- [ ] **Step 4: Implement the router acceptance and normalization**

In `src/features/reader/engines/reflow-pointer-router.ts`, add this private helper after `getActiveTouchCount()`:

```ts
    private normalizeTrackedPrimary(input: ReflowPointerInput, wasTouch: boolean): ReflowPointerInput {
        if (wasTouch || input.isPrimary) return input;
        return { ...input, isPrimary: true };
    }
```

Replace the non-touch pointerdown gate and tracking block in `handlePointerDown`:

```ts
        if (input.isPrimary === false || input.button !== 0) return;
        if (this.activePointerId !== null || this.multiTouchActive) return;
        if (this.pointers.has(input.pointerId)) return;
        this.expectedCaptureLoss.delete(input.pointerId);
        this.activePointerId = input.pointerId;
        this.pointers.set(input.pointerId, input);
        this.capturePointer(input.pointerId);
        this.handlers.onPointer("down", input);
```

with:

```ts
        if (input.button !== 0) return;
        if (input.isPrimary === false && input.pointerType !== "pen") return;
        if (this.activePointerId !== null || this.multiTouchActive) return;
        if (this.pointers.has(input.pointerId)) return;
        this.expectedCaptureLoss.delete(input.pointerId);
        const accepted = this.normalizeTrackedPrimary(input, false);
        this.activePointerId = input.pointerId;
        this.pointers.set(input.pointerId, accepted);
        this.capturePointer(input.pointerId);
        this.handlers.onPointer("down", accepted);
```

Replace `handlePointerMove`'s input storage and touch-membership check:

```ts
        const input = this.readInput(event, true);
        this.pointers.set(pointerId, input);
        if (this.touchPointers.has(pointerId)) {
            this.touchPointers.set(pointerId, input);
            if (this.multiTouchActive) {
                this.handlers.onMultiTouch?.("move", [...this.touchPointers.values()]);
                return;
            }
        }
        if (pointerId !== this.activePointerId) return;
        this.handlers.onPointer("move", input);
```

with:

```ts
        const wasTouch = this.touchPointers.has(pointerId);
        const input = this.normalizeTrackedPrimary(this.readInput(event, true), wasTouch);
        this.pointers.set(pointerId, input);
        if (wasTouch) {
            this.touchPointers.set(pointerId, input);
            if (this.multiTouchActive) {
                this.handlers.onMultiTouch?.("move", [...this.touchPointers.values()]);
                return;
            }
        }
        if (pointerId !== this.activePointerId) return;
        this.handlers.onPointer("move", input);
```

Replace the emission part of `finishPointer`:

```ts
        const wasTouch = this.touchPointers.has(pointerId);
        const wasMultiTouch = this.multiTouchActive;
        this.removeTrackedPointer(pointerId);
        if (wasTouch && wasMultiTouch) return;
        if (pointerId !== this.activePointerId) return;
        this.activePointerId = null;
        this.releaseCapture(pointerId);
        this.handlers.onPointer(phase, input);
```

with:

```ts
        const wasTouch = this.touchPointers.has(pointerId);
        const wasMultiTouch = this.multiTouchActive;
        const normalized = this.normalizeTrackedPrimary(input, wasTouch);
        this.removeTrackedPointer(pointerId);
        if (wasTouch && wasMultiTouch) return;
        if (pointerId !== this.activePointerId) return;
        this.activePointerId = null;
        this.releaseCapture(pointerId);
        this.handlers.onPointer(phase, normalized);
```

Do not change the touch branch, `readInput`, `cancelActive`, `cancelActiveForTouchArbitration`, or `handleLostPointerCapture`: accepted down/move inputs are stored normalized, so stored-pointer cancellation paths emit `isPrimary: true`; touch inputs are stored and emitted with their reported `isPrimary` unchanged.

- [ ] **Step 5: Run the focused tests and verify green**

Run:

```powershell
pnpm test tests/reflow-pointer-router.test.ts tests/reflow-input-engine.test.tsx
```

Expected: all tests in both files pass. The previously failing router and engine regressions now pass, including consecutive pen gestures, missing/`mouse` pointerType moves, touch non-primary preservation, stored-pointer cancellations, rejection cases, eraser commit, highlight/ordinary selection, click interaction, and second-pointer rejection. The engine handle-drag integration regression is intentionally added in Task 2 after the handle-layer gate is relaxed, so this task stays green before committing.

- [ ] **Step 6: Verify the ink controller suite is unchanged**

Run:

```powershell
pnpm test tests/reflow-ink-external-input.test.ts
```

Expected: all tests pass without editing `foliate-ink-interaction.ts` or `tests/reflow-ink-external-input.test.ts`.

- [ ] **Step 7: Commit the router fix and regression tests**

Run:

```bash
git add src/features/reader/engines/reflow-pointer-router.ts tests/reflow-pointer-router.test.ts tests/reflow-input-engine.test.tsx
git diff --cached --stat
git commit -s -m "fix(reader): accept and normalize reflow pen input" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: the staged diff contains only those three files. Do not stage `foliate-engine.ts`, `reflow-pen-diagnostics.ts`, or unrelated working-tree changes.

---

### Task 2: Selection-handle acceptance (OpenSpec 2.1 and the handle-drag part of 1.2)

**Files:**
- Modify: `src/features/reader/engines/reflow-selection-handles.ts`
- Test: `tests/reflow-selection-handles.test.ts`
- Test: `tests/reflow-input-engine.test.tsx`

- [ ] **Step 1: Extend the handle test event helper**

In `tests/reflow-selection-handles.test.ts`, replace the `pointerEvent` helper signature and assignment:

```ts
function pointerEvent(
    type: string,
    pointerId = 1,
    clientX = 0,
    clientY = 0,
    options: { button?: number; isPrimary?: boolean } = {},
): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
        pointerId,
        clientX,
        clientY,
        pointerType: "touch",
        button: options.button ?? 0,
        isPrimary: options.isPrimary ?? true,
    });
    return event;
}
```

with:

```ts
function pointerEvent(
    type: string,
    pointerId = 1,
    clientX = 0,
    clientY = 0,
    options: { button?: number; isPrimary?: boolean; pointerType?: string } = {},
): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
        pointerId,
        clientX,
        clientY,
        pointerType: options.pointerType ?? "touch",
        button: options.button ?? 0,
        isPrimary: options.isPrimary ?? true,
    });
    return event;
}
```

- [ ] **Step 2: Add the selection-handle regression tests**

Append the following tests inside the top-level `describe("reflow selection handles", ...)` in `tests/reflow-selection-handles.test.ts`, immediately before its final `});`.

```ts
    it("starts a drag from an idle non-primary pen and matches pointer events by pointerId", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const capture = pointerCaptureMock(start);

        const down = pointerEvent("pointerdown", 71, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(down);
        expect(callbacks.onDragStart).toHaveBeenCalledWith("start", down);
        expect(capture.set).toHaveBeenCalledWith(71);

        const move = pointerEvent("pointermove", 71, 15, 25, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(move);
        expect(callbacks.onDragMove).toHaveBeenCalledWith("start", move);

        // Wrong pointerId events do not move, finish, cancel, or end the drag.
        start.dispatchEvent(pointerEvent("pointermove", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerup", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointercancel", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("lostpointercapture", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        expect(callbacks.onDragMove).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        expect(callbacks.onDragCancel).not.toHaveBeenCalled();
        expect(capture.release).not.toHaveBeenCalled();

        const up = pointerEvent("pointerup", 71, 15, 25, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(up);
        expect(callbacks.onDragEnd).toHaveBeenCalledWith("start", up);
        expect(capture.release).toHaveBeenCalledWith(71);

        // pointercancel and lostpointercapture also match by pointerId for non-primary pen drags.
        start.dispatchEvent(pointerEvent("pointerdown", 73, 0, 0, { pointerType: "pen", isPrimary: false }));
        const cancel = pointerEvent("pointercancel", 73, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(cancel);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start", cancel);

        start.dispatchEvent(pointerEvent("pointerdown", 74, 0, 0, { pointerType: "pen", isPrimary: false }));
        const lost = pointerEvent("lostpointercapture", 74, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(lost);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start", lost);
        expect(callbacks.onDragEnd).toHaveBeenCalledTimes(1);
        layer.destroy();
    });

    it("rejects non-primary mouse/unknown, right-button pen, and a second pen down during a pen drag", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const end = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        const startCapture = pointerCaptureMock(start);
        const endCapture = pointerCaptureMock(end);

        start.dispatchEvent(pointerEvent("pointerdown", 81, 0, 0, { pointerType: "mouse", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 82, 0, 0, { pointerType: "unknown", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 83, 0, 0, { pointerType: "touch", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 84, 0, 0, { pointerType: "pen", isPrimary: false, button: 2 }));
        expect(callbacks.onDragStart).not.toHaveBeenCalled();
        expect(startCapture.set).not.toHaveBeenCalled();

        const down = pointerEvent("pointerdown", 85, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(down);
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragStart).toHaveBeenCalledWith("start", down);
        expect(startCapture.set).toHaveBeenCalledTimes(1);

        end.dispatchEvent(pointerEvent("pointerdown", 86, 0, 0, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 87, 0, 0, { pointerType: "pen", isPrimary: false }));
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);
        expect(startCapture.set).toHaveBeenCalledWith(85);
        expect(startCapture.set).toHaveBeenCalledTimes(1);
        expect(endCapture.set).not.toHaveBeenCalled();

        const move = pointerEvent("pointermove", 85, 20, 20, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(move);
        expect(callbacks.onDragMove).toHaveBeenCalledWith("start", move);
        const up = pointerEvent("pointerup", 85, 20, 20, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(up);
        expect(callbacks.onDragEnd).toHaveBeenCalledWith("start", up);
        expect(callbacks.onDragEnd).toHaveBeenCalledTimes(1);
        layer.destroy();
    });
```

- [ ] **Step 3: Add the engine handle-drag integration regression**

Append the following test inside the top-level `describe("runtime reflow input engine integration", ...)` in `tests/reflow-input-engine.test.tsx`, immediately before its final `});`.

```ts
    it("drags a visible touch-origin handle with an idle non-primary pen and commits via the non-touch delay", () => {
        vi.useFakeTimers();
        const h = makeEngineHarness();
        try {
            const surface = h.surface()!;
            dispatchPointer(surface, "pointerdown", {
                pointerType: "touch", pointerId: 50, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(200);
            expect(h.layerMount.querySelectorAll("button")).toHaveLength(2);
            dispatchPointer(surface, "pointerup", {
                pointerType: "touch", pointerId: 50, clientX: 30, clientY: 30,
            });
            vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY + 5);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
            h.onTextSelected.mockClear();

            const startHandle = h.layerMount.querySelector<HTMLButtonElement>('[data-role="start"]')!;
            expect(startHandle).not.toBeNull();
            const controller = (h.engine as any).selectionController;
            const beginSpy = vi.spyOn(controller, "beginExternalSelection");
            const updateSpy = vi.spyOn(controller, "updateExternalSelection");
            const endSpy = vi.spyOn(controller, "endExternalSelection");

            dispatchPointer(startHandle, "pointerdown", {
                pointerType: "pen", pointerId: 51, clientX: 30, clientY: 40, isPrimary: false,
            });
            expect(beginSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "pen",
                preserveSelection: true,
                anchorCaret: expect.objectContaining({ offset: 5 }),
            }));
            dispatchPointer(startHandle, "pointermove", {
                pointerType: "pen", pointerId: 51, clientX: 60, clientY: 40, isPrimary: false,
            });
            expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "pen",
                x: 40,
                y: 30,
            }));
            expect(h.onTextSelected).not.toHaveBeenCalled();

            dispatchPointer(startHandle, "pointerup", {
                pointerType: "pen", pointerId: 51, clientX: 60, clientY: 40, isPrimary: false,
            });
            expect(endSpy).toHaveBeenCalledWith(expect.objectContaining({
                pointerType: "pen",
            }));
            expect(h.onTextSelected).not.toHaveBeenCalled();
            vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY - 1);
            expect(h.onTextSelected).not.toHaveBeenCalled();
            vi.advanceTimersByTime(2);
            expect(h.onTextSelected).toHaveBeenCalledTimes(1);
        } finally {
            h.cleanup();
            vi.useRealTimers();
        }
    });
```

- [ ] **Step 4: Run the handle tests and verify the new cases fail**

Run:

```powershell
pnpm test tests/reflow-selection-handles.test.ts tests/reflow-input-engine.test.tsx
```

Expected: both new non-primary pen tests in `tests/reflow-selection-handles.test.ts` and the new engine handle-drag test fail because `handleDown` returns at `if (event.isPrimary === false) return;`. The existing "ignores non-primary, right-button, second-pointer, and non-matching pointer events" handle test still passes because its helper defaults to `pointerType: "touch"`. The Task 1 router and engine regressions continue to pass.

- [ ] **Step 5: Implement the handle-layer gate relaxation**

In `src/features/reader/engines/reflow-selection-handles.ts`, replace the gate in `handleDown`:

```ts
        if (this.drag !== null) return;
        if (event.isPrimary === false) return;
        if (typeof event.button === "number" && event.button !== 0) return;
```

with:

```ts
        if (this.drag !== null) return;
        if (event.isPrimary === false && event.pointerType !== "pen") return;
        if (typeof event.button === "number" && event.button !== 0) return;
```

Do not change `handleMove`, `handleUp`, `handleCancel`, `handleLostCapture`, pointer capture, or the drag slot. The engine callbacks derive `pointerType` from the raw handle event, and non-touch handle drags already commit through `SELECTION_CAPTURE_DELAY`.

- [ ] **Step 6: Run the handle and engine tests and verify green**

Run:

```powershell
pnpm test tests/reflow-selection-handles.test.ts tests/reflow-input-engine.test.tsx
```

Expected: all tests in both files pass, including the unchanged touch non-primary rejection, non-primary pen drag/move/up/cancel/lost-capture, non-matching pointerId rejection, mouse/unknown/touch/right-button rejection, second pen-down rejection during an active drag, the Task 1 engine regressions, and the new engine handle-drag test committing once through the non-touch capture delay.

- [ ] **Step 7: Commit the handle fix and tests**

Run:

```bash
git add src/features/reader/engines/reflow-selection-handles.ts tests/reflow-selection-handles.test.ts tests/reflow-input-engine.test.tsx
git diff --cached --stat
git commit -s -m "fix(reader): accept non-primary pen selection handles" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: the staged diff contains only those three files.

---

### Task 3: Update reader, annotation, module, E2E, and changelog documentation (OpenSpec 1.3, 2.2, and checklist part of 3.3)

**Files:**
- Modify: `docs/reader.md`
- Modify: `docs/annotations.md`
- Modify: `docs/modules.md`
- Modify: `docs/testing-e2e.md`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: Update `docs/reader.md` router rules**

In the "Pointer router and touch arbitration" paragraph, replace:

```text
Non-touch input accepts one primary pointer with `button === 0`; additional non-touch pointers
or non-primary buttons are ignored while an interaction is active. Touch tracks every pointer,
```

with:

```text
Non-touch input accepts one idle pointer with `button === 0`: an idle `pen` pointerdown is
accepted even when the browser reports `isPrimary: false` (for example after WebView2 focus loss
with a pen hovering), while a non-primary `mouse` or unknown/non-pen non-touch pointerdown is still
rejected. The router normalizes every accepted non-touch gesture to `isPrimary: true` on down,
move, up and cancel, including stored-pointer `cancelActive`, touch-arbitration cancel and
unexpected `lostpointercapture` paths; normalization follows tracked non-touch versus touch
membership rather than a later event's `pointerType`, and touch `isPrimary` is left as reported.
The normalized copy changes only `isPrimary`; the existing event-derived `pointerType` fallback
is unchanged. Additional non-touch pointers or secondary buttons are ignored while an interaction
is active. Touch tracks every pointer,
```

Keep the rest of the paragraph unchanged.

- [ ] **Step 2: Update the `docs/reader.md` ink primary-pointer paragraph**

In the reflow ink paragraph, replace:

```text
Only the primary pointer and primary button (`button === 0`) draw; one pointer is active at a time and pointer capture is used.
```

with:

```text
Only the primary pointer and primary button (`button === 0`) draw; one pointer is active at a time and pointer capture is used. Comic/fixed-layout and direct/fallback pointer input retain the controller's `isPrimary` guard, while external reflow pen input reaches that same guard only after `ReflowPointerRouter` accepts an idle pen pointer (regardless of browser `isPrimary`) and normalizes the gesture to `isPrimary: true` for down/move/up/cancel; the controller's own guard is unchanged.
```

- [ ] **Step 3: Update the `docs/reader.md` selection-handle paragraph**

In the selection-handle paragraph, replace:

```text
Handles appear only for touch-origin selections and handle drags
(`reflowSelectionTouchSelection`; mouse/pen selections stay handle-free) and refresh on
`selectionchange`, scroll, page relocations and pointer changes; non-editable keyboard input in
the window or focused iframe clears the touch-origin handle state and hides them. Handle drag
preserves the live selection, anchors the fixed opposite endpoint, uses
`selectionchange`/pointer updates without mid-drag commit, commits once on release (with the
same touch/drag/click settle timers), and cancels without committing on `pointercancel` or lost
capture; hiding/unmounting clears the active drag.
```

with:

```text
Handles appear only for touch-origin selections and handle drags
(`reflowSelectionTouchSelection`; mouse/pen selections stay handle-free), while a visible handle
can be dragged by mouse or pen, including an idle non-primary pen after focus loss; mouse, touch
and unknown non-primary handle input and pointerId matching remain unchanged. Handles refresh on
`selectionchange`, scroll, page relocations and pointer changes; non-editable keyboard input in
the window or focused iframe clears the touch-origin handle state and hides them. Handle drag
preserves the live selection, anchors the fixed opposite endpoint, uses
`selectionchange`/pointer updates without mid-drag commit, commits once on release
(touch-origin handle drags use touch settle, mouse/pen handle drags use the existing non-touch
drag capture delay, and non-drag releases use the existing click settle), and cancels without
committing on `pointercancel` or lost capture; hiding/unmounting clears the active drag.
```

- [ ] **Step 4: Update `docs/annotations.md` router and handle descriptions**

In the "Reflow parent-document pointer input" paragraph, after the existing sentence ending with "and transitions to two-finger pinch/pan.", insert:

```text
An idle `pen` pointerdown (`button === 0`) is accepted even when the browser reports `isPrimary: false`, and the router normalizes every emitted down/move/up/cancel input for an accepted gesture to `isPrimary: true` (including stored-pointer cancel paths and touch-arbitration cancellation); non-primary mouse/unknown non-touch pointers, secondary buttons, additional active-gesture pointers, and touch/multi-touch rules are unchanged.
```

In the "For external reflow pointer selection" paragraph, replace:

```text
handles appear only for touch-origin selections and handle drags (mouse/pen selections stay handle-free), positions are clamped inward to the mount bounds with the 16 px handle inset, and non-editable keyboard input clears touch-origin handle state and hides them. Handle drag starts with `preserveSelection` and the opposite endpoint as the fixed anchor, updates through the external selection API without mid-drag commits, commits once on release, and cancels without committing on `pointercancel` or lost capture.
```

with:

```text
handles appear only for touch-origin selections and handle drags (mouse/pen selections stay handle-free), while a visible handle can be dragged by mouse or pen, including an idle non-primary pen after focus loss, with mouse, touch, and unknown non-primary handle input and pointerId matching unchanged; positions are clamped inward to the mount bounds with the 16 px handle inset, and non-editable keyboard input clears touch-origin handle state and hides them. Handle drag starts with `preserveSelection` and the opposite endpoint as the fixed anchor, updates through the external selection API without mid-drag commits, commits once on release (touch-origin handle drags use touch settle, mouse/pen handle drags use the existing non-touch drag capture delay, and non-drag releases use the existing click settle), and cancels without committing on `pointercancel` or lost capture.
```

In the "Runtime fallback handles" bullet, replace:

```text
They appear only for touch-origin selections and handle drags (mouse/pen selections stay handle-free), clamp inward inside the mount bounds with the 16 px handle inset, and reposition on `selectionchange`, scrolling, page relocations and pointer changes; non-editable keyboard input clears the touch-origin handle state and hides them. They commit once after drag release with touch settle, and cancel a drag without committing on `pointercancel`/lost capture; hiding or unmounting clears the active drag.
```

with:

```text
They appear only for touch-origin selections and handle drags (mouse/pen selections stay handle-free), while a visible handle can be dragged by mouse or pen, including an idle non-primary pen after focus loss; mouse, touch and unknown non-primary handle input and pointerId matching remain unchanged. They clamp inward inside the mount bounds with the 16 px handle inset, and reposition on `selectionchange`, scrolling, page relocations and pointer changes; non-editable keyboard input clears the touch-origin handle state and hides them. Touch-origin handle drags commit once after drag release with touch settle, mouse/pen handle drags commit once through the existing non-touch drag capture delay, and non-drag releases use the existing click settle; they cancel a drag without committing on `pointercancel`/lost capture; hiding or unmounting clears the active drag.
```

- [ ] **Step 5: Update `docs/modules.md` and `CHANGELOG.md`**

In `docs/modules.md`, inside the "Reader reflow geometric Zoom" paragraph, replace:

```text
and runtime selection handles are touch-only, clamped to mount bounds and cleared by non-editable keyboard input.
```

with:

```text
and runtime selection handles are shown only for touch-origin selections or handle drags while a visible handle can be dragged by mouse or pen, including an idle non-primary pen after focus loss; they are clamped to mount bounds and cleared by non-editable keyboard input.
```

The `reflow-pointer-router.ts` module summary in the same paragraph ("pointer capture, single/multi-pointer and touch arbitration, coalesced events") remains accurate; no router-summary edit is required.

In `CHANGELOG.md`, directly under `## [Unreleased]` -> `### Fixed`, insert this entry before the existing "Reflow pen input isolation" bullet:

```markdown
- **Reflow pen recovery after focus loss** - Reflow input now accepts an idle `pen` pointerdown (`button === 0`) even when WebView2 reports `isPrimary: false` after Alt+Tab focus loss and normalizes the gesture's down/move/up/cancel input, including stored-pointer cancel paths, to `isPrimary: true`. Visible selection handles accept an idle non-primary pen drag while handles remain shown only for touch-origin selections or handle drags. This restores Pen/Eraser drawing, erasing, Highlight, ordinary selection, page interaction and pen handle dragging without reopening the reader; mouse, unknown/non-pen non-primary pointers, secondary buttons, active-pointer rules and touch/multi-touch behavior are unchanged.
```

- [ ] **Step 6: Update `docs/testing-e2e.md` checklists**

In the Windows WebView2 + Wacom with Windows Ink checklist, extend step 7 "Focus loss and handoff" by adding this sentence after "Escape/Undo/Redo and `Shift+Arrow` panning still work with the iframe focused.":

```text
   On Windows/WebView2 with a Wacom pen, also make a pen stroke, keep the pen hovering
   over reflow content while Alt+Tabbing away and back, then confirm without reopening
   the reader that pen draw/erase, Highlight, ordinary selection and page interaction
   work, a second pointer is rejected while drawing, and a pen can drag re-displayed
   touch-origin handles (create or re-show them with a touch long-press after focus
   return if deactivation hid them).
```

In the same Windows checklist, replace the final sentence of step 9:

```text
   Confirm runtime selection handles appear only for touch-origin
   selections/handle drags (mouse/pen selections are handle-free), clamp inward at the
   viewport edge with the 16 px inset, and disappear on non-editable keyboard input.
```

with:

```text
   Confirm runtime selection handles appear only for touch-origin
   selections/handle drags (mouse/pen selections are handle-free), can be dragged by
   mouse or pen including an idle non-primary pen after focus loss, clamp inward at the
   viewport edge with the 16 px inset, and disappear on non-editable keyboard input.
```

In the Browser and Android WebView checklist item 3 "Touch selection and handles", replace:

```text
   committing or leaving stale handles; handles are touch-only, clamp inward at the
   viewport edge, reposition on zoom/scroll/page/section changes, sit above the surface
   below parent popovers, and disappear on non-editable keyboard input.
```

with:

```text
   committing or leaving stale handles; handles appear only for touch-origin selections
   or handle drags (mouse/pen selections stay handle-free) and a visible handle can be
   dragged by mouse or pen, including an idle non-primary pen after focus loss; they
   clamp inward at the viewport edge, reposition on zoom/scroll/page/section changes,
   sit above the surface below parent popovers, and disappear on non-editable keyboard
   input.
```

- [ ] **Step 7: Verify stale wording is gone and required wording is present**

Run:

```powershell
rg -n 'handles are touch-only|runtime selection handles are touch-only' docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md
```

Expected: no matches (exit code 1). Then run:

```powershell
rg -n 'idle `pen`|non-primary pen|isPrimary: true|Comic/fixed-layout and direct/fallback pointer input retain' docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md
```

Expected: matches in the router, ink, handle, module, and checklist wording above. Read the edited paragraphs once to confirm they agree with `specs/reflow-input/spec.md` and `specs/reader-ink/spec.md`.

- [ ] **Step 8: Commit the documentation**

Run:

```bash
git add docs/reader.md docs/annotations.md docs/modules.md docs/testing-e2e.md CHANGELOG.md
git diff --cached --stat
git commit -s -m "docs(reader): document reflow pen recovery" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

Expected: the staged diff contains only those five documentation files.

---

### Task 4: Focused suite, full quality gates, manual Wacom verification, and OpenSpec follow-up (OpenSpec 3.1, 3.2, 3.3)

**Files:**
- Verify: `tests/reflow-pointer-router.test.ts`
- Verify: `tests/reflow-selection-handles.test.ts`
- Verify: `tests/reflow-input-engine.test.tsx`
- Verify: `tests/reflow-ink-external-input.test.ts`
- Verify: full repository gates
- Manual checklist: `docs/testing-e2e.md` (Windows WebView2 + Wacom with Windows Ink)

- [ ] **Step 1: Run the focused reflow input suite**

Run:

```powershell
pnpm test tests/reflow-pointer-router.test.ts tests/reflow-selection-handles.test.ts tests/reflow-input-engine.test.tsx tests/reflow-ink-external-input.test.ts
```

Expected: all four test files pass, exit code 0. This covers the router, selection-handle layer, engine integration, and unchanged external ink controller contract.

- [ ] **Step 2: Run the full pre-commit quality gates**

Run:

```powershell
pnpm gates
```

Expected: exit code 0. `pnpm gates` runs the full `AGENTS.md` gate set: Rust `fmt --check`, `clippy --all-features --all-targets -- -D warnings`, Rust workspace tests, `pnpm install --frozen-lockfile`, `pnpm gates:fast` (typecheck, design-system rules, full Vitest), `pnpm foliate:check`, and `pnpm build` including the startup bundle budget. If any gate fails, fix the underlying implementation or test issue rather than weakening assertions; rerun the complete gate command after the fix.

- [ ] **Step 3: Perform the Windows/WebView2 + Wacom manual regression**

Use a Windows build with WebView2 and a Wacom pen at Windows Ink default settings. Do not report this step as passed without actually running it on that hardware; if hardware is unavailable, record `NOT RUN` and do not archive the OpenSpec change.

1. Open a reflowable EPUB, activate Pen, and make one initial pen stroke over reflow content.
2. Keep the pen hovering over the reflow content while Alt+Tabbing away and back, so WebView2 has registered the pen pointer and focus loss occurs while the pen is hovering.
3. After focus returns, without leaving the reader or restarting the app, verify each of the following:
   - A new pen `pointerdown`/`move`/`up` draws and commits a stroke.
   - Eraser removes an existing reflow stroke with the pen.
   - Highlighter creates/merges a highlight from a pen drag.
   - With no tool active, a pen drag creates ordinary selection and a pen click activates an existing highlight or triggers the viewport click/tap interaction.
   - A second pen contact while a pen stroke is active is ignored while the first stroke continues.
   - For handles: if focus loss/deactivation cancelled interactions or hid handles, create or re-show touch-origin selection handles with a touch long-press after focus return, then drag a visible start/end handle with the pen, confirm no commit during the drag and one commit after release, and confirm the selection follows the drag.
4. Record the result with date, Windows version, WebView2 version, Wacom model, Windows Ink setting, and pass/fail per action in the handoff or PR description. Keep the checklist wording in `docs/testing-e2e.md` aligned with what was actually tested.

- [ ] **Step 4: Check OpenSpec task completion and archive only after manual verification**

Update `openspec/changes/reflow-pen-primary-after-focus-loss/tasks.md` checkboxes only for items whose verification has actually passed: 1.1 after Task 1, 1.2 and 2.1 after Task 2 (the engine handle-drag regression completes 1.2 there), 1.3 and 2.2 after Task 3, 3.1 after Task 4 Step 1, 3.2 after Task 4 Step 2, and 3.3 only after manual verification is recorded. Do not mark 3.3 complete when the hardware run is `NOT RUN`.

After implementation, full gates, and manual verification are all complete, archive the change with the repository's OpenSpec archive workflow (`openspec-archive-change` skill / OpenSpec archive command) and sync the resulting capability specs. Until then, leave the change active.

- [ ] **Step 5: Make the separate DEV-diagnostics decision**

Inspect the working tree for the pre-existing `reflow-pen-diagnostics.ts` and the diagnostic lines in `foliate-engine.ts`. Decide separately, with maintainer confirmation, whether to keep them in their own diagnostic commit with documentation or remove them. Never include them in the implementation commits for Tasks 1–3, and never make production behavior depend on them.

- [ ] **Step 6: Final reporting**

Report:
- files changed and commit hashes for Tasks 1–3;
- exact verification commands run and their results (focused suite, `pnpm test tests/reflow-ink-external-input.test.ts`, `pnpm gates`);
- the manual Wacom result, including `NOT RUN` if not performed;
- whether OpenSpec tasks were updated and whether the change was archived;
- any remaining risk or unverified area, including the DEV-only diagnostics decision.

Do not claim the fix is complete if the manual Wacom verification was not performed; report it as not end-to-end verified on the target hardware.

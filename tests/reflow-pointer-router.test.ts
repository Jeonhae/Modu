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

function pointerEvent(
    type: string,
    overrides: Partial<ReflowPointerInput> = {},
    extra: Record<string, unknown> = {},
): Event {
    return Object.assign(new Event(type, { bubbles: true, cancelable: true }), input(overrides), extra);
}

function createCapturingTarget(options: { dispatchLostOnRelease?: boolean } = {}) {
    const target = document.createElement("div");
    document.body.appendChild(target);
    const captured = new Set<number>();
    const setPointerCapture = vi.fn((pointerId: number) => {
        captured.add(pointerId);
    });
    const releasePointerCapture = vi.fn((pointerId: number) => {
        captured.delete(pointerId);
        if (options.dispatchLostOnRelease) {
            target.dispatchEvent(pointerEvent("lostpointercapture", { pointerId }));
        }
    });
    const hasPointerCapture = vi.fn((pointerId: number) => captured.has(pointerId));
    Object.assign(target, { setPointerCapture, releasePointerCapture, hasPointerCapture });
    return { target, setPointerCapture, releasePointerCapture, hasPointerCapture };
}

describe("reflow pointer router", () => {
    it("accepts one active pen/selection pointer and ignores secondary pointers/buttons", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown"));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 2, isPrimary: false }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 3, button: 2 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 4 }));
        target.dispatchEvent(pointerEvent("pointermove", { clientX: 15 }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 4, clientX: 99 }));
        target.dispatchEvent(pointerEvent("pointerup"));
        expect(onPointer).toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 1 }));
        expect(onPointer).toHaveBeenCalledWith("move", expect.objectContaining({ pointerId: 1, clientX: 15 }));
        expect(onPointer).toHaveBeenCalledWith("up", expect.objectContaining({ pointerId: 1 }));
        expect(onPointer).not.toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 2 }));
        expect(onPointer).not.toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 3 }));
        expect(onPointer).not.toHaveBeenCalledWith("down", expect.objectContaining({ pointerId: 4 }));
        expect(onPointer).not.toHaveBeenCalledWith("move", expect.objectContaining({ pointerId: 4 }));
        expect(onPointer).toHaveBeenCalledTimes(3);
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("cancels an active single-pointer gesture on a second touch and tracks both touch pointers", () => {
        const onPointer = vi.fn();
        const onMultiTouch = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer, onMultiTouch });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 2, isPrimary: false }));
        expect(onPointer).toHaveBeenCalledWith("cancel", expect.objectContaining({ pointerId: 1 }));
        expect(onMultiTouch).toHaveBeenCalledWith(
            "start",
            expect.arrayContaining([
                expect.objectContaining({ pointerId: 1 }),
                expect.objectContaining({ pointerId: 2 }),
            ]),
        );
        expect(router.getActiveTouchCount()).toBe(2);
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "touch", pointerId: 1, clientX: 30, clientY: 40 }));
        expect(onMultiTouch).toHaveBeenCalledWith(
            "move",
            expect.arrayContaining([expect.objectContaining({ pointerId: 1, clientX: 30, clientY: 40 })]),
        );
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 2 }));
        expect(onMultiTouch).toHaveBeenLastCalledWith("end", []);
        expect(router.getActiveTouchCount()).toBe(0);
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("emits multi-touch start only on the first transition and move for a third touch", () => {
        const onPointer = vi.fn();
        const onMultiTouch = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer, onMultiTouch });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 2 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 3 }));
        const startCalls = onMultiTouch.mock.calls.filter(([phase]) => phase === "start");
        expect(startCalls).toHaveLength(1);
        expect(onMultiTouch).toHaveBeenLastCalledWith("move", [
            expect.objectContaining({ pointerId: 1 }),
            expect.objectContaining({ pointerId: 2 }),
            expect.objectContaining({ pointerId: 3 }),
        ]);
        expect(router.getActiveTouchCount()).toBe(3);
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "touch", pointerId: 3, clientX: 80, clientY: 90 }));
        expect(onMultiTouch).toHaveBeenLastCalledWith("move", expect.arrayContaining([
            expect.objectContaining({ pointerId: 3, clientX: 80, clientY: 90 }),
        ]));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 2 }));
        expect(onMultiTouch).not.toHaveBeenCalledWith("end", []);
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 3 }));
        expect(onMultiTouch).toHaveBeenLastCalledWith("end", []);
        expect(router.getActiveTouchCount()).toBe(0);
        router.detach();
    });

    it.each([
        ["pen", true],
        ["pen", false],
        ["mouse", true],
        ["mouse", false],
    ] as const)(
        "cancels an active %s pointer before accepting a first touch (isPrimary=%s)",
        (activeType, touchPrimary) => {
            const onPointer = vi.fn();
            const onMultiTouch = vi.fn();
            const { target, releasePointerCapture } = createCapturingTarget();
            const router = new ReflowPointerRouter({ onPointer, onMultiTouch });
            router.attach(target);
            target.dispatchEvent(pointerEvent("pointerdown", { pointerType: activeType, pointerId: 10 }));
            target.dispatchEvent(pointerEvent("pointerdown", {
                pointerType: "touch",
                pointerId: 20,
                isPrimary: touchPrimary,
            }));
            expect(onPointer.mock.calls.map(([phase, event]) => [phase, event.pointerId])).toEqual([
                ["down", 10],
                ["cancel", 10],
                ["down", 20],
            ]);
            expect(releasePointerCapture).toHaveBeenCalledWith(10);
            expect(onMultiTouch).not.toHaveBeenCalled();
            expect(router.isActive()).toBe(true);
            expect(router.getActiveTouchCount()).toBe(1);
            target.dispatchEvent(pointerEvent("pointermove", { pointerType: activeType, pointerId: 10, clientX: 99 }));
            target.dispatchEvent(pointerEvent("pointerup", { pointerType: activeType, pointerId: 10 }));
            expect(onPointer).toHaveBeenCalledTimes(3);
            target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 20 }));
            expect(onPointer).toHaveBeenLastCalledWith("up", expect.objectContaining({ pointerId: 20 }));
            router.detach();
        },
    );

    it("handles pointercancel as cancellation and clears state", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "mouse" }));
        target.dispatchEvent(new Event("pointercancel", { bubbles: true }));
        expect(onPointer).toHaveBeenCalledWith("cancel", expect.objectContaining({ pointerId: 1 }));
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("cancels a single touch on pointercancel and clears touch tracking", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 5 }));
        expect(router.getActiveTouchCount()).toBe(1);
        target.dispatchEvent(pointerEvent("pointercancel", { pointerType: "touch", pointerId: 5 }));
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 5 }));
        expect(router.isActive()).toBe(false);
        expect(router.getActiveTouchCount()).toBe(0);
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "touch", pointerId: 5, clientX: 50 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 5 }));
        expect(onPointer).toHaveBeenCalledTimes(2);
        router.detach();
    });

    it("cancels an active pointer and emits onLostCapture once on unexpected capture loss", () => {
        const onPointer = vi.fn();
        const onLostCapture = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer, onLostCapture });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "pen", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerType: "pen", pointerId: 1 }));
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 1 }));
        expect(onLostCapture).toHaveBeenCalledTimes(1);
        expect(onLostCapture).toHaveBeenCalledWith(1);
        expect(router.isActive()).toBe(false);
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerType: "pen", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "pen", pointerId: 1, clientX: 99 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "pen", pointerId: 1 }));
        expect(onPointer).toHaveBeenCalledTimes(2);
        expect(onLostCapture).toHaveBeenCalledTimes(1);
        router.detach();
    });

    it("cleans active touch state on lostpointercapture", () => {
        const onPointer = vi.fn();
        const onLostCapture = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer, onLostCapture });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 7 }));
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerType: "touch", pointerId: 7 }));
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 7 }));
        expect(onLostCapture).toHaveBeenCalledWith(7);
        expect(router.isActive()).toBe(false);
        expect(router.getActiveTouchCount()).toBe(0);
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 7 }));
        expect(onPointer).toHaveBeenCalledTimes(2);
        router.detach();
    });

    it("updates multi-touch state when a tracked touch loses capture", () => {
        const onPointer = vi.fn();
        const onMultiTouch = vi.fn();
        const onLostCapture = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer, onMultiTouch, onLostCapture });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 2 }));
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerType: "touch", pointerId: 2 }));
        expect(onLostCapture).toHaveBeenCalledWith(2);
        expect(onMultiTouch).toHaveBeenLastCalledWith("move", [
            expect.objectContaining({ pointerId: 1 }),
        ]);
        expect(router.getActiveTouchCount()).toBe(1);
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 1 }));
        expect(onMultiTouch).toHaveBeenLastCalledWith("end", []);
        expect(router.getActiveTouchCount()).toBe(0);
        router.detach();
    });

    it("does not emit onLostCapture for normal pointerup even when release fires lostpointercapture synchronously", () => {
        const onPointer = vi.fn();
        const onLostCapture = vi.fn();
        const { target, setPointerCapture, releasePointerCapture } = createCapturingTarget({
            dispatchLostOnRelease: true,
        });
        const router = new ReflowPointerRouter({ onPointer, onLostCapture });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "pen", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "pen", pointerId: 1 }));
        expect(setPointerCapture).toHaveBeenCalledWith(1);
        expect(releasePointerCapture).toHaveBeenCalledWith(1);
        expect(onLostCapture).not.toHaveBeenCalled();
        expect(onPointer.mock.calls.map(([phase, event]) => [phase, event.pointerId])).toEqual([
            ["down", 1],
            ["up", 1],
        ]);
        router.detach();
    });

    it("releases capture and clears state on cancelActive without emitting lost capture", () => {
        const onPointer = vi.fn();
        const onLostCapture = vi.fn();
        const { target, releasePointerCapture } = createCapturingTarget({ dispatchLostOnRelease: true });
        const router = new ReflowPointerRouter({ onPointer, onLostCapture });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "pen", pointerId: 1 }));
        router.cancelActive();
        expect(onPointer).toHaveBeenLastCalledWith("cancel", expect.objectContaining({ pointerId: 1 }));
        expect(releasePointerCapture).toHaveBeenCalledWith(1);
        expect(router.isActive()).toBe(false);
        expect(onLostCapture).not.toHaveBeenCalled();
        router.cancelActive();
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "pen", pointerId: 1, clientX: 99 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "pen", pointerId: 1 }));
        expect(onPointer).toHaveBeenCalledTimes(2);
        expect(onLostCapture).not.toHaveBeenCalled();
        router.detach();
    });

    it("tracks pointers when capture methods throw", () => {
        const onPointer = vi.fn();
        const target = document.createElement("div");
        document.body.appendChild(target);
        const setPointerCapture = vi.fn(() => {
            throw new Error("capture failed");
        });
        const hasPointerCapture = vi.fn(() => {
            throw new Error("capture check failed");
        });
        const releasePointerCapture = vi.fn(() => {
            throw new Error("release failed");
        });
        Object.assign(target, { setPointerCapture, hasPointerCapture, releasePointerCapture });
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        expect(() => target.dispatchEvent(pointerEvent("pointerdown"))).not.toThrow();
        expect(setPointerCapture).toHaveBeenCalledWith(1);
        expect(router.isActive()).toBe(true);
        expect(() => target.dispatchEvent(pointerEvent("pointerup"))).not.toThrow();
        expect(router.isActive()).toBe(false);
        expect(onPointer).toHaveBeenLastCalledWith("up", expect.objectContaining({ pointerId: 1 }));
        router.detach();
    });

    it("tracks pointers when capture methods are missing", () => {
        const onPointer = vi.fn();
        const target = document.createElement("div");
        document.body.appendChild(target);
        Object.assign(target, {
            setPointerCapture: undefined,
            hasPointerCapture: undefined,
            releasePointerCapture: undefined,
        });
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown"));
        expect(router.isActive()).toBe(true);
        target.dispatchEvent(pointerEvent("pointerup"));
        expect(router.isActive()).toBe(false);
        expect(onPointer).toHaveBeenLastCalledWith("up", expect.objectContaining({ pointerId: 1 }));
        router.detach();
    });

    it("maps coalesced events only for accepted pointermove events", () => {
        const onPointer = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer });
        router.attach(target);
        const coalescedPoints = [
            Object.assign(new Event("pointermove"), { clientX: 11, clientY: 21 }),
            Object.assign(new Event("pointermove"), { clientX: 12, clientY: 22 }),
        ];
        const getCoalescedEvents = vi.fn(() => coalescedPoints);
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 99 }, { getCoalescedEvents }));
        expect(getCoalescedEvents).not.toHaveBeenCalled();
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 3, button: 2 }, { getCoalescedEvents }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 3 }, { getCoalescedEvents }));
        expect(getCoalescedEvents).not.toHaveBeenCalled();
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 1, clientX: 12, clientY: 22 }, { getCoalescedEvents }));
        expect(getCoalescedEvents).toHaveBeenCalledTimes(1);
        expect(onPointer).toHaveBeenCalledWith("move", expect.objectContaining({
            pointerId: 1,
            clientX: 12,
            clientY: 22,
            coalesced: [{ x: 11, y: 21 }, { x: 12, y: 22 }],
        }));
        const throwingCoalesced = vi.fn(() => {
            throw new Error("coalesced unavailable");
        });
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 1, clientX: 13, clientY: 23 }, {
            getCoalescedEvents: throwingCoalesced,
        }));
        expect(onPointer).toHaveBeenLastCalledWith("move", expect.objectContaining({
            pointerId: 1,
            clientX: 13,
            clientY: 23,
            coalesced: undefined,
        }));
        router.detach();
    });

    it("ignores unknown move/up/cancel/lostpointercapture events", () => {
        const onPointer = vi.fn();
        const onLostCapture = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer, onLostCapture });
        router.attach(target);
        for (const type of ["pointermove", "pointerup", "pointercancel"]) {
            target.dispatchEvent(pointerEvent(type, { pointerId: 42 }));
        }
        target.dispatchEvent(pointerEvent("lostpointercapture", { pointerId: 42 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerId: 43, button: 2 }));
        target.dispatchEvent(pointerEvent("pointermove", { pointerId: 43 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerId: 43 }));
        expect(onPointer).not.toHaveBeenCalled();
        expect(onLostCapture).not.toHaveBeenCalled();
        expect(router.isActive()).toBe(false);
        router.detach();
    });

    it("detach removes listeners and clears state, and reattaches to a new target", () => {
        const onPointer = vi.fn();
        const onMultiTouch = vi.fn();
        const first = document.createElement("div");
        const second = document.createElement("div");
        document.body.append(first, second);
        const router = new ReflowPointerRouter({ onPointer, onMultiTouch });
        router.attach(first);
        first.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 1 }));
        first.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 2 }));
        expect(router.getActiveTouchCount()).toBe(2);
        router.detach();
        expect(router.isActive()).toBe(false);
        expect(router.getActiveTouchCount()).toBe(0);
        const pointerCalls = onPointer.mock.calls.length;
        const multiCalls = onMultiTouch.mock.calls.length;
        first.dispatchEvent(pointerEvent("pointermove", { pointerType: "touch", pointerId: 1, clientX: 50 }));
        first.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 1 }));
        expect(onPointer).toHaveBeenCalledTimes(pointerCalls);
        expect(onMultiTouch).toHaveBeenCalledTimes(multiCalls);

        router.attach(second);
        router.attach(second);
        second.dispatchEvent(pointerEvent("pointerdown", { pointerType: "pen", pointerId: 9 }));
        expect(onPointer).toHaveBeenLastCalledWith("down", expect.objectContaining({ pointerId: 9 }));
        expect(onPointer).toHaveBeenCalledTimes(pointerCalls + 1);
        first.dispatchEvent(pointerEvent("pointerup", { pointerType: "pen", pointerId: 9 }));
        expect(onPointer).toHaveBeenLastCalledWith("down", expect.objectContaining({ pointerId: 9 }));
        second.dispatchEvent(pointerEvent("pointerup", { pointerType: "pen", pointerId: 9 }));
        expect(onPointer).toHaveBeenLastCalledWith("up", expect.objectContaining({ pointerId: 9 }));
        router.detach();
    });

    it("reset clears active and multi-touch state without emitting callbacks", () => {
        const onPointer = vi.fn();
        const onMultiTouch = vi.fn();
        const onLostCapture = vi.fn();
        const { target } = createCapturingTarget();
        const router = new ReflowPointerRouter({ onPointer, onMultiTouch, onLostCapture });
        router.attach(target);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 1 }));
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "touch", pointerId: 2 }));
        const pointerCalls = onPointer.mock.calls.length;
        const multiCalls = onMultiTouch.mock.calls.length;
        router.reset();
        expect(router.isActive()).toBe(false);
        expect(router.getActiveTouchCount()).toBe(0);
        expect(onPointer).toHaveBeenCalledTimes(pointerCalls);
        expect(onMultiTouch).toHaveBeenCalledTimes(multiCalls);
        expect(onLostCapture).not.toHaveBeenCalled();
        target.dispatchEvent(pointerEvent("pointermove", { pointerType: "touch", pointerId: 1, clientX: 50 }));
        target.dispatchEvent(pointerEvent("pointerup", { pointerType: "touch", pointerId: 2 }));
        expect(onPointer).toHaveBeenCalledTimes(pointerCalls);
        expect(onMultiTouch).toHaveBeenCalledTimes(multiCalls);
        target.dispatchEvent(pointerEvent("pointerdown", { pointerType: "pen", pointerId: 7 }));
        expect(onPointer).toHaveBeenLastCalledWith("down", expect.objectContaining({ pointerId: 7 }));
        router.detach();
    });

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
});

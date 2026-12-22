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
        expect(onMultiTouch).toHaveBeenCalledWith(
            "start",
            expect.arrayContaining([
                expect.objectContaining({ pointerId: 1 }),
                expect.objectContaining({ pointerId: 2 }),
            ]),
        );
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

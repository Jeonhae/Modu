export type ReflowPointerPhase = "down" | "move" | "up" | "cancel";

export interface ReflowPointerInput {
    pointerId: number;
    pointerType: "pen" | "mouse" | "touch" | string;
    button: number;
    isPrimary: boolean;
    clientX: number;
    clientY: number;
    pressure?: number;
    /**
     * Client coordinates reported by `getCoalescedEvents()` for an accepted
     * pointermove. These are viewport client coordinates; map them through the
     * content geometry before using them in content space.
     */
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
    private readonly expectedCaptureLoss = new Set<number>();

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
        this.reset();
        this.target = null;
    }

    isActive(): boolean {
        return this.activePointerId !== null;
    }

    getActiveTouchCount(): number {
        return this.touchPointers.size;
    }

    private normalizeTrackedPrimary(input: ReflowPointerInput, wasTouch: boolean): ReflowPointerInput {
        if (wasTouch || input.isPrimary) return input;
        return { ...input, isPrimary: true };
    }

    cancelActive(): void {
        const pointerId = this.activePointerId;
        if (pointerId === null) return;
        const active = this.pointers.get(pointerId);
        this.activePointerId = null;
        this.removeTrackedPointer(pointerId);
        this.releaseCapture(pointerId);
        if (active) this.handlers.onPointer("cancel", active);
    }

    reset(): void {
        const pointerIds = [...this.pointers.keys()];
        this.pointers.clear();
        this.touchPointers.clear();
        this.multiTouchActive = false;
        this.activePointerId = null;
        this.expectedCaptureLoss.clear();
        for (const pointerId of pointerIds) {
            this.releaseCapture(pointerId);
        }
    }

    private readonly handlePointerDown = (event: PointerEvent): void => {
        const input = this.readInput(event);
        if (input.pointerType === "touch") {
            if (this.pointers.has(input.pointerId)) return;
            if (this.activePointerId !== null) {
                this.cancelActiveForTouchArbitration();
            }
            this.expectedCaptureLoss.delete(input.pointerId);
            this.pointers.set(input.pointerId, input);
            this.touchPointers.set(input.pointerId, input);
            if (this.touchPointers.size > 1) {
                const phase = this.multiTouchActive ? "move" : "start";
                this.multiTouchActive = true;
                this.handlers.onMultiTouch?.(phase, [...this.touchPointers.values()]);
                return;
            }
            this.multiTouchActive = false;
            this.activePointerId = input.pointerId;
            this.capturePointer(input.pointerId);
            this.handlers.onPointer("down", input);
            return;
        }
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
    };

    private readonly handlePointerMove = (event: PointerEvent): void => {
        const pointerId = this.readPointerId(event);
        if (!this.pointers.has(pointerId)) return;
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
    };

    private readonly handlePointerUp = (event: PointerEvent): void => {
        this.finishPointer(this.readInput(event), "up");
    };

    private readonly handlePointerCancel = (event: PointerEvent): void => {
        this.finishPointer(this.readInput(event), "cancel");
    };

    private readonly handleLostPointerCapture = (event: PointerEvent): void => {
        const pointerId = this.readPointerId(event);
        if (!this.pointers.has(pointerId)) return;
        if (this.expectedCaptureLoss.delete(pointerId)) return;
        const pointer = this.pointers.get(pointerId);
        const wasActive = pointerId === this.activePointerId;
        if (wasActive) {
            this.activePointerId = null;
        }
        this.removeTrackedPointer(pointerId);
        if (wasActive && pointer) {
            this.handlers.onPointer("cancel", pointer);
        }
        this.handlers.onLostCapture?.(pointerId);
    };

    private cancelActiveForTouchArbitration(): void {
        const pointerId = this.activePointerId;
        if (pointerId === null) return;
        const active = this.pointers.get(pointerId);
        this.activePointerId = null;
        const preserveTouchTracking = active?.pointerType === "touch";
        if (!preserveTouchTracking) {
            this.removeTrackedPointer(pointerId);
        }
        this.releaseCapture(pointerId, preserveTouchTracking);
        if (active) this.handlers.onPointer("cancel", active);
    }

    private finishPointer(input: ReflowPointerInput, phase: "up" | "cancel"): void {
        const pointerId = input.pointerId;
        if (!this.pointers.has(pointerId)) return;
        const wasTouch = this.touchPointers.has(pointerId);
        const wasMultiTouch = this.multiTouchActive;
        const normalized = this.normalizeTrackedPrimary(input, wasTouch);
        this.removeTrackedPointer(pointerId);
        if (wasTouch && wasMultiTouch) return;
        if (pointerId !== this.activePointerId) return;
        this.activePointerId = null;
        this.releaseCapture(pointerId);
        this.handlers.onPointer(phase, normalized);
    }

    private removeTrackedPointer(pointerId: number): ReflowPointerInput | undefined {
        const pointer = this.pointers.get(pointerId);
        this.pointers.delete(pointerId);
        const wasTouch = this.touchPointers.delete(pointerId);
        if (wasTouch && this.multiTouchActive) {
            if (this.touchPointers.size === 0) {
                this.multiTouchActive = false;
                this.handlers.onMultiTouch?.("end", []);
            } else {
                this.handlers.onMultiTouch?.("move", [...this.touchPointers.values()]);
            }
        }
        return pointer;
    }

    private readPointerId(event: { pointerId?: number }): number {
        return typeof event.pointerId === "number" ? event.pointerId : 1;
    }

    private readInput(event: PointerEvent, includeCoalesced = false): ReflowPointerInput {
        const coalesced = includeCoalesced ? this.readCoalesced(event) : undefined;
        return {
            pointerId: this.readPointerId(event),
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

    private readCoalesced(event: PointerEvent): Array<{ x: number; y: number }> | undefined {
        if (typeof (event as any).getCoalescedEvents !== "function") return undefined;
        try {
            const coalesced = (event as any).getCoalescedEvents();
            if (!Array.isArray(coalesced)) return undefined;
            return coalesced.map((item: PointerEvent) => ({
                x: item.clientX,
                y: item.clientY,
            }));
        } catch {
            return undefined;
        }
    }

    private capturePointer(pointerId: number): void {
        const target = this.target;
        if (!target || typeof target.setPointerCapture !== "function") return;
        try {
            target.setPointerCapture(pointerId);
        } catch {
            // Synthetic events may reject capture; the router still tracks the pointer.
        }
    }

    private releaseCapture(pointerId: number, expectLostEvent = false): void {
        const target = this.target;
        if (!target) return;
        if (expectLostEvent) this.expectedCaptureLoss.add(pointerId);
        try {
            const shouldRelease = typeof target.hasPointerCapture === "function"
                ? target.hasPointerCapture(pointerId)
                : true;
            if (shouldRelease && typeof target.releasePointerCapture === "function") {
                target.releasePointerCapture(pointerId);
            } else if (expectLostEvent) {
                this.expectedCaptureLoss.delete(pointerId);
            }
        } catch {
            if (expectLostEvent) this.expectedCaptureLoss.delete(pointerId);
            // Capture may already be released or unsupported.
        }
    }
}

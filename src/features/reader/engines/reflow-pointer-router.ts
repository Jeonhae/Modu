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

    cancelActive(_reason: "cancel" | "lost-capture" = "cancel"): void {
        if (this.activePointerId === null) return;
        const pointerId = this.activePointerId;
        const active = this.pointers.get(pointerId);
        this.activePointerId = null;
        if (active) this.handlers.onPointer("cancel", active);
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

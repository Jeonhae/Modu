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

function isFiniteNumber(value: number): boolean {
    return typeof value === "number" && Number.isFinite(value);
}

/**
 * Pointer-driven scroll panning and momentum for the reflow scroll host.
 *
 * Pointer drag distance is inverted so dragging upward scrolls the content
 * downward (the natural touch/pan direction). Progress callbacks are coalesced
 * to at most one call per animation frame.
 */
export class ReflowScrollController {
    private host: HTMLElement | null = null;
    private active = false;
    private momentum = false;
    private lastPoint: ReflowScrollPoint | null = null;
    private velocity = 0;
    private rafId: number | null = null;
    private frameToken = 0;
    private lastFrameAt = 0;
    private pendingProgress: { top: number; left: number; deltaY: number } | null = null;

    constructor(private readonly callbacks: ReflowScrollControllerHost) {}

    setScrollHost(host: HTMLElement | null): void {
        if (this.host === host) return;
        this.cancel("layout");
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
        if (!this.host || !isFiniteNumber(point?.x) || !isFiniteNumber(point?.y)) return;
        this.active = true;
        this.lastPoint = { x: point.x, y: point.y };
        this.velocity = 0;
    }

    move(point: ReflowScrollPoint): void {
        if (!this.active || !this.host || !this.lastPoint) return;
        if (!isFiniteNumber(point?.x) || !isFiniteNumber(point?.y)) return;
        const dx = this.lastPoint.x - point.x;
        const dy = this.lastPoint.y - point.y;
        this.lastPoint = { x: point.x, y: point.y };
        this.velocity = dy;
        this.applyScroll(dx, dy, true);
    }

    end(): void {
        if (!this.active) return;
        this.active = false;
        if (this.host && isFiniteNumber(this.velocity) && Math.abs(this.velocity) > 0.5) {
            this.momentum = true;
            const now = performance.now();
            this.lastFrameAt = isFiniteNumber(now) ? now : 0;
            if (!this.scheduleFrame()) {
                this.momentum = false;
                this.velocity = 0;
            }
            return;
        }
        this.velocity = 0;
    }

    cancel(_reason: ReflowScrollCancelReason): void {
        this.active = false;
        this.momentum = false;
        this.lastPoint = null;
        this.velocity = 0;
        this.pendingProgress = null;
        this.frameToken += 1;
        const rafId = this.rafId;
        this.rafId = null;
        if (rafId !== null) {
            try {
                if (typeof cancelAnimationFrame === "function") {
                    cancelAnimationFrame(rafId);
                }
            } catch {
                // Animation frame cancellation may be unavailable in synthetic hosts.
            }
        }
    }

    onExternalScroll(): void {
        this.cancel("external-scroll");
    }

    private applyScroll(dx: number, dy: number, queueProgress: boolean): void {
        const host = this.host;
        if (!host) return;
        if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return;
        const beforeTop = isFiniteNumber(host.scrollTop) ? host.scrollTop : 0;
        const beforeLeft = isFiniteNumber(host.scrollLeft) ? host.scrollLeft : 0;
        host.scrollLeft = beforeLeft + dx;
        host.scrollTop = beforeTop + dy;
        const afterTop = isFiniteNumber(host.scrollTop) ? host.scrollTop : beforeTop;
        const afterLeft = isFiniteNumber(host.scrollLeft) ? host.scrollLeft : beforeLeft;
        const appliedDelta = afterTop - beforeTop;
        if (queueProgress) {
            this.pendingProgress = {
                top: afterTop,
                left: afterLeft,
                deltaY: appliedDelta,
            };
            this.scheduleFrame();
        }
    }

    private scheduleFrame(): boolean {
        if (this.rafId !== null) return true;
        if (typeof requestAnimationFrame !== "function") return false;
        const token = this.frameToken + 1;
        this.frameToken = token;
        let completed = false;
        try {
            const id = requestAnimationFrame((time) => {
                if (this.frameToken !== token) return;
                completed = true;
                this.rafId = null;
                this.tick(time);
            });
            // If the shim invoked the callback synchronously, the frame already
            // completed (and may have scheduled another frame of its own). Never
            // retain its returned id as a pending frame.
            if (!completed && this.frameToken === token && this.rafId === null) {
                this.rafId = id;
            }
            return true;
        } catch {
            return false;
        }
    }

    private tick(time: number): void {
        if (this.pendingProgress) {
            const progress = this.pendingProgress;
            this.pendingProgress = null;
            this.callbacks.onProgress(progress);
        }
        if (!this.momentum || !this.host) return;
        if (!isFiniteNumber(this.velocity)) {
            this.momentum = false;
            return;
        }
        let dt = 16;
        if (isFiniteNumber(time)) {
            dt = Math.max(1, time - this.lastFrameAt);
            this.lastFrameAt = time;
        }
        if (!isFiniteNumber(dt) || dt <= 0) dt = 16;
        this.velocity *= Math.pow(0.94, dt / 16);
        if (!isFiniteNumber(this.velocity) || Math.abs(this.velocity) < 0.5) {
            this.momentum = false;
            this.velocity = 0;
            return;
        }
        this.applyScroll(0, this.velocity * (dt / 16), true);
        this.scheduleFrame();
    }
}

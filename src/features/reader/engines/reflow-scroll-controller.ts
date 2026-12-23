export interface ReflowScrollPoint {
    x: number;
    y: number;
    timeStamp?: number;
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
    onBoundary?: (intent: { dx: number; dy: number }) => void;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

const MAX_FRAME_DT = 50;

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
    private lastPointAt: number | null = null;
    private velocity = 0;
    private rafId: number | null = null;
    private frameToken = 0;
    private lastFrameAt = 0;
    private pendingProgress: { top: number; left: number; deltaY: number } | null = null;
    private lastProgrammaticScroll: { top: number; left: number } | null = null;

    constructor(private readonly callbacks: ReflowScrollControllerHost) {}

    setScrollHost(host: HTMLElement | null): void {
        if (this.host === host) return;
        this.cancel("layout");
        this.host = host;
        // Positions from the previous host cannot identify scroll events on the
        // next host.
        this.lastProgrammaticScroll = null;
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
        this.lastPointAt = isFiniteNumber(point.timeStamp) ? point.timeStamp! : null;
        this.velocity = 0;
    }

    move(point: ReflowScrollPoint): void {
        if (!this.active || !this.host || !this.lastPoint) return;
        if (!isFiniteNumber(point?.x) || !isFiniteNumber(point?.y)) return;
        const dx = this.lastPoint.x - point.x;
        const dy = this.lastPoint.y - point.y;
        let velocity = dy;
        if (isFiniteNumber(point.timeStamp)) {
            if (this.lastPointAt !== null) {
                const rawDt = point.timeStamp! - this.lastPointAt;
                if (isFiniteNumber(rawDt) && rawDt > 0) {
                    const dt = Math.min(MAX_FRAME_DT, Math.max(1, rawDt));
                    velocity = dy * (16 / dt);
                }
            }
            this.lastPointAt = point.timeStamp!;
        } else {
            this.lastPointAt = null;
        }
        this.lastPoint = { x: point.x, y: point.y };
        this.velocity = velocity;
        const applied = this.applyScroll(dx, dy, true);
        const blockedX = dx !== 0 && Math.abs(dx - applied.appliedX) > 0.5
            ? dx - applied.appliedX
            : 0;
        const blockedY = dy !== 0 && Math.abs(dy - applied.appliedY) > 0.5
            ? dy - applied.appliedY
            : 0;
        if (blockedX !== 0 || blockedY !== 0) {
            this.callbacks.onBoundary?.({ dx: blockedX, dy: blockedY });
            if (!this.active) return;
        }
        if (!this.scheduleFrame()) {
            this.abandonFrame();
        }
    }

    end(): void {
        if (!this.active) return;
        this.active = false;
        if (this.host && isFiniteNumber(this.velocity) && Math.abs(this.velocity) > 0.5) {
            this.momentum = true;
            const now = performance.now();
            this.lastFrameAt = isFiniteNumber(now) ? now : 0;
            if (!this.scheduleFrame()) {
                this.abandonFrame();
            }
            return;
        }
        this.velocity = 0;
    }

    cancel(_reason: ReflowScrollCancelReason): void {
        this.active = false;
        this.momentum = false;
        this.lastPoint = null;
        this.lastPointAt = null;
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

    /**
     * Handles a scroll event from the scroll host. Events caused by our own
     * programmatic scroll write are ignored (and clear the matching marker).
     * Returns true when the event was treated as an external scroll and any
     * active pan/momentum was cancelled.
     */
    onExternalScroll(): boolean {
        const marker = this.lastProgrammaticScroll;
        this.lastProgrammaticScroll = null;
        const host = this.host;
        if (
            marker
            && host
            && isFiniteNumber(host.scrollTop)
            && isFiniteNumber(host.scrollLeft)
            && host.scrollTop === marker.top
            && host.scrollLeft === marker.left
        ) {
            return false;
        }
        this.cancel("external-scroll");
        return true;
    }

    private abandonFrame(): void {
        this.momentum = false;
        this.velocity = 0;
        this.pendingProgress = null;
    }

    private applyScroll(
        dx: number,
        dy: number,
        queueProgress: boolean,
    ): { appliedX: number; appliedY: number } {
        const host = this.host;
        if (!host) return { appliedX: 0, appliedY: 0 };
        if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return { appliedX: 0, appliedY: 0 };
        const beforeTop = isFiniteNumber(host.scrollTop) ? host.scrollTop : 0;
        const beforeLeft = isFiniteNumber(host.scrollLeft) ? host.scrollLeft : 0;
        host.scrollLeft = beforeLeft + dx;
        host.scrollTop = beforeTop + dy;
        const afterTop = isFiniteNumber(host.scrollTop) ? host.scrollTop : beforeTop;
        const afterLeft = isFiniteNumber(host.scrollLeft) ? host.scrollLeft : beforeLeft;
        const appliedX = afterLeft - beforeLeft;
        const appliedDeltaY = afterTop - beforeTop;
        this.lastProgrammaticScroll = { top: afterTop, left: afterLeft };
        if (queueProgress) {
            this.pendingProgress = {
                top: afterTop,
                left: afterLeft,
                deltaY: appliedDeltaY,
            };
        }
        return { appliedX, appliedY: appliedDeltaY };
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
            this.abandonFrame();
            return;
        }
        let dt = 16;
        if (isFiniteNumber(time)) {
            dt = Math.min(MAX_FRAME_DT, Math.max(1, time - this.lastFrameAt));
            this.lastFrameAt = time;
        }
        if (!isFiniteNumber(dt) || dt <= 0) dt = 16;
        this.velocity *= Math.pow(0.94, dt / 16);
        if (!isFiniteNumber(this.velocity) || Math.abs(this.velocity) < 0.5) {
            this.momentum = false;
            this.velocity = 0;
            return;
        }
        const requestedDelta = this.velocity * (dt / 16);
        const applied = this.applyScroll(0, requestedDelta, true);
        if (applied.appliedY === 0) {
            // The scroll host is already at its boundary; stop instead of
            // burning frames on a zero-delta scroll.
            this.momentum = false;
            this.velocity = 0;
            this.pendingProgress = null;
            const blockedY = Math.abs(requestedDelta) > 0.5 ? requestedDelta : 0;
            if (blockedY !== 0) {
                this.callbacks.onBoundary?.({ dx: 0, dy: blockedY });
            }
            return;
        }
        if (!this.scheduleFrame()) {
            this.abandonFrame();
        }
    }
}

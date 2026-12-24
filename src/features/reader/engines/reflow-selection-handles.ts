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
    onDragCancel?: (role: ReflowSelectionHandleRole, event?: PointerEvent) => void;
}

interface ReflowHandleDrag {
    role: ReflowSelectionHandleRole;
    pointerId: number;
    button: HTMLButtonElement;
}

function isFiniteNumber(value: number): boolean {
    return typeof value === "number" && Number.isFinite(value);
}

function isValidRole(role: unknown): role is ReflowSelectionHandleRole {
    return role === "start" || role === "end";
}

/**
 * Runtime-managed selection handle fallback layer, rendered in the parent
 * document above the reflow content layer.
 */
export class ReflowSelectionHandleLayer {
    readonly element: HTMLDivElement;
    private readonly buttons = new Map<ReflowSelectionHandleRole, HTMLButtonElement>();
    private host: HTMLElement | null = null;
    private drag: ReflowHandleDrag | null = null;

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
        if (this.host !== null) {
            this.unmount();
        } else {
            this.element.remove();
        }
        this.host = host;
        host.append(this.element);
    }

    unmount(): void {
        // Clear handles together with the host so a later mount cannot show
        // stale buttons. hide() also cancels/releases any active drag once.
        this.hide();
        this.element.remove();
        this.host = null;
    }

    show(positions: ReflowSelectionHandlePosition[]): void {
        const desired = new Map<ReflowSelectionHandleRole, { x: number; y: number }>();
        if (Array.isArray(positions)) {
            for (const position of positions) {
                if (!position || !isValidRole(position.role)) continue;
                if (!isFiniteNumber(position.x) || !isFiniteNumber(position.y)) continue;
                if (desired.has(position.role)) continue;
                desired.set(position.role, { x: position.x, y: position.y });
            }
        }

        // Remove roles that no longer have a handle; cancel a drag if its
        // handle is being removed.
        for (const [role, button] of [...this.buttons]) {
            if (desired.has(role)) continue;
            if (this.drag?.role === role) this.cancelActiveDrag();
            button.remove();
            this.buttons.delete(role);
        }

        // Update existing handles in place (preserving button identity and any
        // active pointer capture) and create handles for new roles.
        for (const [role, position] of desired) {
            let button = this.buttons.get(role);
            if (!button) {
                button = this.createButton(role);
                this.buttons.set(role, button);
                this.element.append(button);
            }
            button.style.left = `${position.x}px`;
            button.style.top = `${position.y}px`;
        }
    }

    hide(): void {
        this.cancelActiveDrag();
        for (const button of this.buttons.values()) button.remove();
        this.buttons.clear();
    }

    destroy(): void {
        this.hide();
        this.unmount();
    }

    private createButton(role: ReflowSelectionHandleRole): HTMLButtonElement {
        const button = document.createElement("button");
        button.type = "button";
        button.tabIndex = -1;
        button.setAttribute("aria-hidden", "true");
        button.dataset.role = role;
        Object.assign(button.style, {
            position: "absolute",
            width: "16px",
            height: "16px",
            borderRadius: "0",
            border: "0",
            background: "var(--color-accent)",
            pointerEvents: "auto",
            touchAction: "none",
        });
        button.addEventListener("pointerdown", (event) => this.handleDown(button, role, event));
        button.addEventListener("pointermove", (event) => this.handleMove(role, event));
        button.addEventListener("pointerup", (event) => this.handleUp(role, button, event));
        button.addEventListener("pointercancel", (event) => this.handleCancel(role, event));
        button.addEventListener("lostpointercapture", (event) => this.handleLostCapture(role, event));
        return button;
    }

    private readPointerId(event: PointerEvent): number {
        return isFiniteNumber(event.pointerId) ? event.pointerId : 0;
    }

    private releaseCapture(button: HTMLButtonElement, pointerId: number): void {
        try {
            if (button.hasPointerCapture?.(pointerId)) {
                button.releasePointerCapture?.(pointerId);
            }
        } catch {
            // Capture may already have been released.
        }
    }

    private cancelActiveDrag(event?: PointerEvent, releaseCapture = true): void {
        const drag = this.drag;
        if (!drag) return;
        this.drag = null;
        if (releaseCapture) this.releaseCapture(drag.button, drag.pointerId);
        if (event) {
            event.preventDefault();
            event.stopPropagation();
            this.callbacks.onDragCancel?.(drag.role, event);
        } else {
            this.callbacks.onDragCancel?.(drag.role);
        }
    }

    private handleDown(button: HTMLButtonElement, role: ReflowSelectionHandleRole, event: PointerEvent): void {
        if (this.drag !== null) return;
        if (event.isPrimary === false && event.pointerType !== "pen") return;
        if (typeof event.button === "number" && event.button !== 0) return;
        const pointerId = this.readPointerId(event);
        event.preventDefault();
        event.stopPropagation();
        this.drag = { role, pointerId, button };
        try {
            button.setPointerCapture?.(pointerId);
        } catch {
            // Synthetic events may reject capture.
        }
        this.callbacks.onDragStart(role, event);
    }

    private handleMove(role: ReflowSelectionHandleRole, event: PointerEvent): void {
        const drag = this.drag;
        if (!drag || drag.role !== role || drag.pointerId !== this.readPointerId(event)) return;
        event.preventDefault();
        event.stopPropagation();
        this.callbacks.onDragMove(role, event);
    }

    private handleUp(role: ReflowSelectionHandleRole, button: HTMLButtonElement, event: PointerEvent): void {
        const drag = this.drag;
        if (!drag || drag.role !== role || drag.pointerId !== this.readPointerId(event)) return;
        this.drag = null;
        event.preventDefault();
        event.stopPropagation();
        this.releaseCapture(button, drag.pointerId);
        this.callbacks.onDragEnd(role, event);
    }

    private handleCancel(role: ReflowSelectionHandleRole, event: PointerEvent): void {
        const drag = this.drag;
        if (!drag || drag.role !== role || drag.pointerId !== this.readPointerId(event)) return;
        this.cancelActiveDrag(event, true);
    }

    private handleLostCapture(role: ReflowSelectionHandleRole, event: PointerEvent): void {
        const drag = this.drag;
        if (!drag || drag.role !== role || drag.pointerId !== this.readPointerId(event)) return;
        // Capture is already gone; do not call releasePointerCapture again.
        this.cancelActiveDrag(event, false);
    }
}

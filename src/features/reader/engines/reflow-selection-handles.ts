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
        if (this.host !== null) this.hide();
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
        if (!Array.isArray(positions)) return;
        for (const position of positions) {
            if (!position || !isValidRole(position.role)) continue;
            if (!isFiniteNumber(position.x) || !isFiniteNumber(position.y)) continue;
            if (this.buttons.has(position.role)) continue;
            const button = document.createElement("button");
            button.type = "button";
            button.tabIndex = -1;
            button.setAttribute("aria-hidden", "true");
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
            const role = position.role;
            button.addEventListener("pointerdown", (event) => this.handleDown(button, role, event));
            button.addEventListener("pointermove", (event) => this.handleMove(role, event));
            button.addEventListener("pointerup", (event) => this.handleUp(role, button, event));
            button.addEventListener("pointercancel", (event) => this.handleUp(role, button, event));
            this.buttons.set(role, button);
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

    private handleDown(button: HTMLButtonElement, role: ReflowSelectionHandleRole, event: PointerEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.dragRole = role;
        try {
            button.setPointerCapture?.(event.pointerId);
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

    private handleUp(role: ReflowSelectionHandleRole, button: HTMLButtonElement, event: PointerEvent): void {
        if (this.dragRole !== role) return;
        this.dragRole = null;
        event.preventDefault();
        event.stopPropagation();
        try {
            if (button.hasPointerCapture?.(event.pointerId)) {
                button.releasePointerCapture?.(event.pointerId);
            }
        } catch {
            // Capture may already have been released.
        }
        this.callbacks.onDragEnd(role, event);
    }
}

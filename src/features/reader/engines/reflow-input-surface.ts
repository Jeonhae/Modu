import { annotationCursorToolForReflowTool, annotationToolCursorCss } from "../lib/annotation-tool-cursors";

export type ReflowInputCursor = string;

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
        const cursorTool = annotationCursorToolForReflowTool(tool);
        this.setCursor(cursorTool ? annotationToolCursorCss(cursorTool) : "default");
    }

    private applyPointerEvents(): void {
        this.element.style.pointerEvents = this.enabled ? "auto" : "none";
    }

    destroy(): void {
        this.unmount();
    }
}

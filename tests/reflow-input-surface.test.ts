// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReflowInputSurface } from "../src/features/reader/engines/reflow-input-surface";
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";

afterEach(() => {
    document.body.innerHTML = "";
});

describe("reflow input surface", () => {
    it("mounts a transparent non-focusable surface inside the content layer", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const surface = new ReflowInputSurface();
        surface.mount(host);
        expect(host.contains(surface.element)).toBe(true);
        expect(surface.element.getAttribute("aria-hidden")).toBe("true");
        expect(surface.element.dataset.moduReflowInputSurface).toBe("true");
        expect(surface.element.style.touchAction).toBe("none");
        expect(surface.element.style.background).toBe("transparent");
        expect(surface.element.style.position).toBe("absolute");
        expect(surface.element.style.pointerEvents).toBe("auto");
        expect(surface.element.tabIndex).toBe(-1);
        surface.setEnabled(false);
        expect(surface.element.style.pointerEvents).toBe("none");
        surface.setEnabled(true);
        expect(surface.element.style.pointerEvents).toBe("auto");
        surface.destroy();
        expect(host.contains(surface.element)).toBe(false);
    });

    it("applies cursor, touch action, and tool cursors", () => {
        const surface = new ReflowInputSurface();
        for (const cursor of ["default", "pointer", "text", "crosshair", "none"] as const) {
            surface.setCursor(cursor);
            expect(surface.element.style.cursor).toBe(cursor);
        }
        surface.setTouchAction("pan-y");
        expect(surface.element.style.touchAction).toBe("pan-y");
        surface.setTouchAction("none");
        expect(surface.element.style.touchAction).toBe("none");

        surface.setToolCursor("pen");
        expect(surface.element.style.cursor).toBe(annotationToolCursorCss("pen"));
        surface.setToolCursor("eraser");
        expect(surface.element.style.cursor).toBe(annotationToolCursorCss("eraser"));
        surface.setToolCursor("highlighter");
        expect(surface.element.style.cursor).toBe(annotationToolCursorCss("highlight"));
        surface.setToolCursor("none");
        expect(surface.element.style.cursor).toBe("default");
    });

    it("respects disabled state before mounting and mounts the same host idempotently", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const surface = new ReflowInputSurface();
        surface.setEnabled(false);
        surface.mount(host);
        expect(surface.element.style.pointerEvents).toBe("none");
        const appendSpy = vi.spyOn(host, "append");
        surface.mount(host);
        expect(appendSpy).not.toHaveBeenCalled();
        expect(host.children).toHaveLength(1);
        surface.setEnabled(true);
        expect(surface.element.style.pointerEvents).toBe("auto");
        surface.destroy();
    });

    it("rebinds to a new mount", () => {
        const first = document.createElement("div");
        const second = document.createElement("div");
        document.body.append(first, second);
        const surface = new ReflowInputSurface();
        surface.mount(first);
        surface.mount(second);
        expect(first.contains(surface.element)).toBe(false);
        expect(second.contains(surface.element)).toBe(true);
        surface.destroy();
    });

    it("remounts after unmount and destroys idempotently", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const surface = new ReflowInputSurface();
        surface.mount(host);
        surface.unmount();
        expect(host.contains(surface.element)).toBe(false);
        surface.mount(host);
        expect(host.contains(surface.element)).toBe(true);
        expect(host.children).toHaveLength(1);
        surface.destroy();
        expect(() => surface.destroy()).not.toThrow();
        expect(host.contains(surface.element)).toBe(false);
    });
});

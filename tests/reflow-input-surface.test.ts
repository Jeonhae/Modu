// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReflowInputSurface } from "../src/features/reader/engines/reflow-input-surface";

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
        expect(surface.element.style.touchAction).toBe("none");
        expect(surface.element.style.background).toBe("transparent");
        expect(surface.element.tabIndex).toBe(-1);
        surface.setEnabled(false);
        expect(surface.element.style.pointerEvents).toBe("none");
        surface.setEnabled(true);
        expect(surface.element.style.pointerEvents).toBe("auto");
        surface.destroy();
        expect(host.contains(surface.element)).toBe(false);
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
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReflowSelectionHandleLayer } from "../src/features/reader/engines/reflow-selection-handles";

function pointerEvent(type: string, pointerId = 1, clientX = 0, clientY = 0): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId, clientX, clientY, pointerType: "touch", button: 0 });
    return event;
}

function setPointerCaptureMock(element: Element, impl?: (id: number) => void): ReturnType<typeof vi.fn> {
    const mock = vi.fn(impl ?? (() => {}));
    Object.defineProperty(element, "setPointerCapture", {
        configurable: true,
        writable: true,
        value: mock,
    });
    return mock;
}

afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
});

describe("reflow selection handles", () => {
    it("mounts handles with design-system square corners and clears on hide", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const layer = new ReflowSelectionHandleLayer({
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
        });
        expect(layer.element.tagName).toBe("DIV");
        expect(layer.element.getAttribute("aria-hidden")).toBe("true");
        expect(layer.element.style.position).toBe("absolute");
        expect(["0", "0px"]).toContain(layer.element.style.inset);
        expect(layer.element.style.pointerEvents).toBe("none");
        expect(layer.element.style.zIndex).toBe("2");

        layer.mount(host);
        expect(host.contains(layer.element)).toBe(true);

        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const handles = layer.element.querySelectorAll("button");
        expect(handles).toHaveLength(2);
        const start = handles[0] as HTMLButtonElement;
        const end = handles[1] as HTMLButtonElement;
        expect(start.type).toBe("button");
        expect(start.dataset.role).toBe("start");
        expect(end.dataset.role).toBe("end");
        expect(parseFloat(start.style.borderRadius)).toBe(0);
        expect(start.style.borderRadius).toMatch(/^0(px)?$/);
        expect(parseFloat(start.style.border)).toBe(0);
        expect(start.style.border).toMatch(/^0(px)?$/);
        expect(start.style.width).toBe("16px");
        expect(start.style.height).toBe("16px");
        expect(start.style.left).toBe("10px");
        expect(start.style.top).toBe("20px");
        expect(end.style.left).toBe("80px");
        expect(start.style.background).toBe("var(--color-accent)");
        expect(start.style.pointerEvents).toBe("auto");
        expect(start.style.touchAction).toBe("none");
        expect(start.getAttribute("aria-hidden")).toBe("true");
        expect(end.getAttribute("aria-hidden")).toBe("true");

        layer.hide();
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
        layer.destroy();
        expect(host.contains(layer.element)).toBe(false);
    });

    it("replaces handles on show and ignores duplicate or invalid positions", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const layer = new ReflowSelectionHandleLayer({
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
        });
        layer.mount(host);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        layer.show([
            { x: 5, y: 6, role: "start" },
            { x: 7, y: 8, role: "start" },
            { x: 9, y: 10, role: "end" },
            { x: Number.NaN, y: 0, role: "end" },
        ]);
        const handles = layer.element.querySelectorAll("button");
        expect(handles).toHaveLength(2);
        expect((handles[0] as HTMLElement).dataset.role).toBe("start");
        expect((handles[0] as HTMLElement).style.left).toBe("5px");
        expect((handles[1] as HTMLElement).dataset.role).toBe("end");
        expect((handles[1] as HTMLElement).style.left).toBe("9px");
        layer.hide();
        layer.show([]);
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
        layer.destroy();
    });

    it("rebinds to a new host and removes handles on unmount", () => {
        const first = document.createElement("div");
        const second = document.createElement("div");
        document.body.append(first, second);
        const layer = new ReflowSelectionHandleLayer({
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
        });
        layer.mount(first);
        layer.show([{ x: 1, y: 2, role: "start" }]);
        layer.mount(second);
        expect(first.contains(layer.element)).toBe(false);
        expect(second.contains(layer.element)).toBe(true);
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
        layer.mount(second);
        expect(second.contains(layer.element)).toBe(true);
        layer.destroy();
        expect(second.contains(layer.element)).toBe(false);
    });

    it("reports drag start, move, and end with role and pointer capture", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const parentStart = vi.fn();
        const parentMove = vi.fn();
        const parentUp = vi.fn();
        host.addEventListener("pointerdown", parentStart);
        host.addEventListener("pointermove", parentMove);
        host.addEventListener("pointerup", parentUp);
        const onDragStart = vi.fn();
        const onDragMove = vi.fn();
        const onDragEnd = vi.fn();
        const layer = new ReflowSelectionHandleLayer({ onDragStart, onDragMove, onDragEnd });
        layer.mount(host);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const end = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        const capture = setPointerCaptureMock(start);

        const down = pointerEvent("pointerdown", 7, 10, 20);
        start.dispatchEvent(down);
        expect(onDragStart).toHaveBeenCalledTimes(1);
        expect(onDragStart).toHaveBeenCalledWith("start", down);
        expect(capture).toHaveBeenCalledWith(7);
        expect(down.defaultPrevented).toBe(true);
        expect(parentStart).not.toHaveBeenCalled();

        const move = pointerEvent("pointermove", 7, 15, 25);
        start.dispatchEvent(move);
        expect(onDragMove).toHaveBeenCalledTimes(1);
        expect(onDragMove).toHaveBeenCalledWith("start", move);
        expect(move.defaultPrevented).toBe(true);
        expect(parentMove).not.toHaveBeenCalled();

        // Moves from the other handle are ignored while dragging start.
        end.dispatchEvent(pointerEvent("pointermove", 7, 90, 25));
        expect(onDragMove).toHaveBeenCalledTimes(1);

        const up = pointerEvent("pointerup", 7, 20, 30);
        start.dispatchEvent(up);
        expect(onDragEnd).toHaveBeenCalledTimes(1);
        expect(onDragEnd).toHaveBeenCalledWith("start", up);
        expect(parentUp).not.toHaveBeenCalled();

        // After end, further moves and ups are ignored.
        start.dispatchEvent(pointerEvent("pointermove", 7, 30, 30));
        start.dispatchEvent(pointerEvent("pointerup", 7, 30, 30));
        expect(onDragMove).toHaveBeenCalledTimes(1);
        expect(onDragEnd).toHaveBeenCalledTimes(1);
        layer.destroy();
    });

    it("tolerates missing or throwing pointer capture and still reports the drag", () => {
        const layerCallbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(layerCallbacks);
        layer.show([{ x: 0, y: 0, role: "start" }]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        // No setPointerCapture on the element at all.
        const missingDown = pointerEvent("pointerdown", 1);
        const missingMove = pointerEvent("pointermove", 1);
        const missingCancel = pointerEvent("pointercancel", 1);
        start.dispatchEvent(missingDown);
        start.dispatchEvent(missingMove);
        start.dispatchEvent(missingCancel);
        expect(layerCallbacks.onDragStart).toHaveBeenCalledWith("start", missingDown);
        expect(layerCallbacks.onDragMove).toHaveBeenCalledWith("start", missingMove);
        expect(layerCallbacks.onDragEnd).toHaveBeenCalledWith("start", missingCancel);

        const throwingCallbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
        };
        const throwing = new ReflowSelectionHandleLayer(throwingCallbacks);
        throwing.show([{ x: 0, y: 0, role: "end" }]);
        const end = throwing.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        setPointerCaptureMock(end, () => {
            throw new Error("capture rejected");
        });
        const down = pointerEvent("pointerdown", 2);
        expect(() => end.dispatchEvent(down)).not.toThrow();
        const endMove = pointerEvent("pointermove", 2);
        end.dispatchEvent(endMove);
        const cancel = pointerEvent("pointercancel", 2);
        end.dispatchEvent(cancel);
        expect(throwingCallbacks.onDragStart).toHaveBeenCalledWith("end", down);
        expect(throwingCallbacks.onDragMove).toHaveBeenCalledWith("end", endMove);
        expect(throwingCallbacks.onDragEnd).toHaveBeenCalledWith("end", cancel);
        throwing.destroy();
        layer.destroy();
    });

    it("hide clears drag state so a stale button cannot keep dragging", () => {
        const onDragStart = vi.fn();
        const onDragMove = vi.fn();
        const onDragEnd = vi.fn();
        const layer = new ReflowSelectionHandleLayer({ onDragStart, onDragMove, onDragEnd });
        layer.show([{ x: 10, y: 20, role: "start" }]);
        const oldButton = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        oldButton.dispatchEvent(pointerEvent("pointerdown", 1));
        expect(onDragStart).toHaveBeenCalledTimes(1);

        layer.hide();
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
        oldButton.dispatchEvent(pointerEvent("pointermove", 1));
        oldButton.dispatchEvent(pointerEvent("pointerup", 1));
        expect(onDragMove).not.toHaveBeenCalled();
        expect(onDragEnd).not.toHaveBeenCalled();

        layer.show([{ x: 30, y: 40, role: "start" }]);
        const newButton = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        newButton.dispatchEvent(pointerEvent("pointerdown", 2));
        expect(onDragStart).toHaveBeenCalledTimes(2);
        newButton.dispatchEvent(pointerEvent("pointerup", 2));
        expect(onDragEnd).toHaveBeenCalledTimes(1);
        layer.destroy();
    });

    it("can be shown before mounting and destroyed multiple times", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const layer = new ReflowSelectionHandleLayer({
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
        });
        layer.show([{ x: 3, y: 4, role: "end" }]);
        expect(layer.element.querySelectorAll("button")).toHaveLength(1);
        layer.mount(host);
        expect(host.contains(layer.element)).toBe(true);
        expect(layer.element.querySelectorAll("button")).toHaveLength(1);
        layer.destroy();
        expect(() => layer.destroy()).not.toThrow();
        expect(host.contains(layer.element)).toBe(false);
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
    });
});

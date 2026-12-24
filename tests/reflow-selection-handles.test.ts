// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReflowSelectionHandleLayer } from "../src/features/reader/engines/reflow-selection-handles";

function pointerEvent(
    type: string,
    pointerId = 1,
    clientX = 0,
    clientY = 0,
    options: { button?: number; isPrimary?: boolean; pointerType?: string } = {},
): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, {
        pointerId,
        clientX,
        clientY,
        pointerType: options.pointerType ?? "touch",
        button: options.button ?? 0,
        isPrimary: options.isPrimary ?? true,
    });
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

function pointerCaptureMock(element: Element) {
    const captured = new Set<number>();
    const set = vi.fn((id: number) => {
        captured.add(id);
    });
    const has = vi.fn((id: number) => captured.has(id));
    const release = vi.fn((id: number) => {
        captured.delete(id);
    });
    Object.defineProperties(element, {
        setPointerCapture: { configurable: true, writable: true, value: set },
        hasPointerCapture: { configurable: true, writable: true, value: has },
        releasePointerCapture: { configurable: true, writable: true, value: release },
    });
    return { set, has, release };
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

    it("updates handle positions in place and ignores duplicate or invalid positions", () => {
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
        const initialStart = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const initialEnd = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        layer.show([
            { x: 5, y: 6, role: "start" },
            { x: 7, y: 8, role: "start" },
            { x: 9, y: 10, role: "end" },
            { x: Number.NaN, y: 0, role: "end" },
        ]);
        const handles = layer.element.querySelectorAll("button");
        expect(handles).toHaveLength(2);
        expect(handles[0]).toBe(initialStart);
        expect(handles[1]).toBe(initialEnd);
        expect((handles[0] as HTMLElement).dataset.role).toBe("start");
        expect((handles[0] as HTMLElement).style.left).toBe("5px");
        expect((handles[0] as HTMLElement).style.top).toBe("6px");
        expect((handles[1] as HTMLElement).dataset.role).toBe("end");
        expect((handles[1] as HTMLElement).style.left).toBe("9px");
        expect((handles[1] as HTMLElement).style.top).toBe("10px");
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
        const onDragCancel = vi.fn();
        const layer = new ReflowSelectionHandleLayer({ onDragStart, onDragMove, onDragEnd, onDragCancel });
        layer.mount(host);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const end = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        const capture = pointerCaptureMock(start);

        const down = pointerEvent("pointerdown", 7, 10, 20);
        start.dispatchEvent(down);
        expect(onDragStart).toHaveBeenCalledTimes(1);
        expect(onDragStart).toHaveBeenCalledWith("start", down);
        expect(capture.set).toHaveBeenCalledWith(7);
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
        expect(capture.release).toHaveBeenCalledWith(7);
        expect(parentUp).not.toHaveBeenCalled();
        expect(onDragCancel).not.toHaveBeenCalled();

        // After end, further moves and ups are ignored.
        start.dispatchEvent(pointerEvent("pointermove", 7, 30, 30));
        start.dispatchEvent(pointerEvent("pointerup", 7, 30, 30));
        expect(onDragMove).toHaveBeenCalledTimes(1);
        expect(onDragEnd).toHaveBeenCalledTimes(1);
        layer.destroy();
    });

    it("ignores non-primary, right-button, second-pointer, and non-matching pointer events", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const end = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        const capture = pointerCaptureMock(start);

        start.dispatchEvent(pointerEvent("pointerdown", 1, 0, 0, { isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 1, 0, 0, { button: 2 }));
        expect(callbacks.onDragStart).not.toHaveBeenCalled();
        expect(capture.set).not.toHaveBeenCalled();

        const down = pointerEvent("pointerdown", 5);
        start.dispatchEvent(down);
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);
        expect(capture.set).toHaveBeenCalledTimes(1);
        expect(capture.set).toHaveBeenCalledWith(5);

        // A second pointer (or another down from the same handle) cannot hijack.
        end.dispatchEvent(pointerEvent("pointerdown", 6));
        start.dispatchEvent(pointerEvent("pointerdown", 7));
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);
        expect(capture.set).toHaveBeenCalledTimes(1);

        // Moves, ups, and cancels from another pointer are ignored.
        start.dispatchEvent(pointerEvent("pointermove", 6, 10, 10));
        start.dispatchEvent(pointerEvent("pointerup", 6, 10, 10));
        start.dispatchEvent(pointerEvent("pointercancel", 6));
        expect(callbacks.onDragMove).not.toHaveBeenCalled();
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        expect(callbacks.onDragCancel).not.toHaveBeenCalled();

        // The original pointer still drives the drag.
        const move = pointerEvent("pointermove", 5, 20, 20);
        start.dispatchEvent(move);
        expect(callbacks.onDragMove).toHaveBeenCalledWith("start", move);
        const up = pointerEvent("pointerup", 5, 20, 20);
        start.dispatchEvent(up);
        expect(callbacks.onDragEnd).toHaveBeenCalledWith("start", up);
        expect(callbacks.onDragEnd).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragCancel).not.toHaveBeenCalled();
        layer.destroy();
    });

    it("invokes cancel instead of end on pointercancel and lost pointer capture", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([{ x: 10, y: 20, role: "start" }]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const capture = pointerCaptureMock(start);

        start.dispatchEvent(pointerEvent("pointerdown", 11));
        expect(capture.set).toHaveBeenCalledWith(11);

        const lost = pointerEvent("lostpointercapture", 11);
        start.dispatchEvent(lost);
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start", lost);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        // Capture is already gone, so releasePointerCapture is not called again.
        expect(capture.release).not.toHaveBeenCalled();

        // The lost capture ended the drag; a later up does not commit.
        start.dispatchEvent(pointerEvent("pointerup", 11));
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();

        start.dispatchEvent(pointerEvent("pointerdown", 12));
        const cancel = pointerEvent("pointercancel", 12);
        start.dispatchEvent(cancel);
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(2);
        expect(callbacks.onDragCancel).toHaveBeenLastCalledWith("start", cancel);
        expect(capture.release).toHaveBeenCalledWith(12);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        layer.destroy();
    });

    it("tolerates missing or throwing pointer capture and still reports the drag", () => {
        const layerCallbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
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
        expect(layerCallbacks.onDragCancel).toHaveBeenCalledWith("start", missingCancel);
        expect(layerCallbacks.onDragEnd).not.toHaveBeenCalled();

        const throwingCallbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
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
        expect(throwingCallbacks.onDragCancel).toHaveBeenCalledWith("end", cancel);
        expect(throwingCallbacks.onDragEnd).not.toHaveBeenCalled();
        throwing.destroy();
        layer.destroy();
    });

    it("repositions handles during an active drag without rebuilding or cancelling", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const end = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        const capture = pointerCaptureMock(start);
        start.dispatchEvent(pointerEvent("pointerdown", 21));

        layer.show([
            { x: 30, y: 40, role: "start" },
            { x: 90, y: 50, role: "end" },
        ]);
        expect(layer.element.querySelector('[data-role="start"]')).toBe(start);
        expect(layer.element.querySelector('[data-role="end"]')).toBe(end);
        expect(start.style.left).toBe("30px");
        expect(start.style.top).toBe("40px");
        expect(end.style.left).toBe("90px");
        expect(end.style.top).toBe("50px");
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragMove).not.toHaveBeenCalled();
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        expect(callbacks.onDragCancel).not.toHaveBeenCalled();
        expect(capture.set).toHaveBeenCalledTimes(1);
        expect(capture.release).not.toHaveBeenCalled();

        const move = pointerEvent("pointermove", 21, 35, 45);
        start.dispatchEvent(move);
        expect(callbacks.onDragMove).toHaveBeenCalledWith("start", move);
        const up = pointerEvent("pointerup", 21, 35, 45);
        start.dispatchEvent(up);
        expect(callbacks.onDragEnd).toHaveBeenCalledWith("start", up);
        layer.destroy();
    });

    it("cancels an active drag when show removes its handle role", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const capture = pointerCaptureMock(start);
        start.dispatchEvent(pointerEvent("pointerdown", 31));

        layer.show([{ x: 50, y: 60, role: "end" }]);
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start");
        expect(capture.release).toHaveBeenCalledWith(31);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        expect(layer.element.querySelectorAll("button")).toHaveLength(1);
        expect(layer.element.querySelector('[data-role="start"]')).toBeNull();
        expect(layer.element.querySelector('[data-role="end"]')).not.toBeNull();

        start.dispatchEvent(pointerEvent("pointermove", 31));
        start.dispatchEvent(pointerEvent("pointerup", 31));
        expect(callbacks.onDragMove).not.toHaveBeenCalled();
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        layer.destroy();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
    });

    it("cancels and releases an active drag on hide and destroy", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.mount(host);
        layer.show([{ x: 10, y: 20, role: "start" }]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const capture = pointerCaptureMock(start);
        start.dispatchEvent(pointerEvent("pointerdown", 31));
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);

        layer.hide();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start");
        expect(capture.release).toHaveBeenCalledWith(31);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
        layer.hide();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
        start.dispatchEvent(pointerEvent("pointermove", 31));
        start.dispatchEvent(pointerEvent("pointerup", 31));
        expect(callbacks.onDragMove).not.toHaveBeenCalled();
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();

        layer.show([{ x: 30, y: 40, role: "end" }]);
        const end = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        const endCapture = pointerCaptureMock(end);
        end.dispatchEvent(pointerEvent("pointerdown", 32));
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(2);
        layer.destroy();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(2);
        expect(callbacks.onDragCancel).toHaveBeenLastCalledWith("end");
        expect(endCapture.release).toHaveBeenCalledWith(32);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        layer.destroy();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(2);
    });

    it("cancels and releases an active drag on unmount", () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.mount(host);
        layer.show([{ x: 10, y: 20, role: "start" }]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const capture = pointerCaptureMock(start);
        start.dispatchEvent(pointerEvent("pointerdown", 41));

        layer.unmount();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start");
        expect(capture.release).toHaveBeenCalledWith(41);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        expect(host.contains(layer.element)).toBe(false);
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);

        layer.unmount();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
        layer.destroy();
        expect(callbacks.onDragCancel).toHaveBeenCalledTimes(1);
        expect(host.contains(layer.element)).toBe(false);
    });

    it("clears handles on unmount so remounting a new host has no stale buttons", () => {
        const first = document.createElement("div");
        const second = document.createElement("div");
        document.body.append(first, second);
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.mount(first);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        expect(layer.element.querySelectorAll("button")).toHaveLength(2);

        layer.unmount();
        expect(first.contains(layer.element)).toBe(false);
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);

        layer.mount(second);
        expect(second.contains(layer.element)).toBe(true);
        expect(layer.element.querySelectorAll("button")).toHaveLength(0);
        expect(callbacks.onDragCancel).not.toHaveBeenCalled();

        layer.show([{ x: 5, y: 6, role: "end" }]);
        const handles = layer.element.querySelectorAll("button");
        expect(handles).toHaveLength(1);
        expect((handles[0] as HTMLElement).dataset.role).toBe("end");
        expect((handles[0] as HTMLElement).style.left).toBe("5px");
        expect(layer.element.querySelector('[data-role="start"]')).toBeNull();
        layer.hide();
        layer.destroy();
        expect(callbacks.onDragCancel).not.toHaveBeenCalled();
    });

    it("hide clears drag state so a stale button cannot keep dragging", () => {
        const onDragStart = vi.fn();
        const onDragMove = vi.fn();
        const onDragEnd = vi.fn();
        const onDragCancel = vi.fn();
        const layer = new ReflowSelectionHandleLayer({ onDragStart, onDragMove, onDragEnd, onDragCancel });
        layer.show([{ x: 10, y: 20, role: "start" }]);
        const oldButton = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        oldButton.dispatchEvent(pointerEvent("pointerdown", 1));
        expect(onDragStart).toHaveBeenCalledTimes(1);

        layer.hide();
        expect(onDragCancel).toHaveBeenCalledTimes(1);
        expect(onDragCancel).toHaveBeenCalledWith("start");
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

    it("starts a drag from an idle non-primary pen and matches pointer events by pointerId", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const capture = pointerCaptureMock(start);

        const down = pointerEvent("pointerdown", 71, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(down);
        expect(callbacks.onDragStart).toHaveBeenCalledWith("start", down);
        expect(capture.set).toHaveBeenCalledWith(71);

        const move = pointerEvent("pointermove", 71, 15, 25, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(move);
        expect(callbacks.onDragMove).toHaveBeenCalledWith("start", move);

        // Wrong pointerId events do not move, finish, cancel, or end the drag.
        start.dispatchEvent(pointerEvent("pointermove", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerup", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointercancel", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("lostpointercapture", 72, 50, 50, { pointerType: "pen", isPrimary: false }));
        expect(callbacks.onDragMove).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragEnd).not.toHaveBeenCalled();
        expect(callbacks.onDragCancel).not.toHaveBeenCalled();
        expect(capture.release).not.toHaveBeenCalled();

        const up = pointerEvent("pointerup", 71, 15, 25, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(up);
        expect(callbacks.onDragEnd).toHaveBeenCalledWith("start", up);
        expect(capture.release).toHaveBeenCalledWith(71);

        // pointercancel and lostpointercapture also match by pointerId for non-primary pen drags.
        start.dispatchEvent(pointerEvent("pointerdown", 73, 0, 0, { pointerType: "pen", isPrimary: false }));
        const cancel = pointerEvent("pointercancel", 73, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(cancel);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start", cancel);

        start.dispatchEvent(pointerEvent("pointerdown", 74, 0, 0, { pointerType: "pen", isPrimary: false }));
        const lost = pointerEvent("lostpointercapture", 74, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(lost);
        expect(callbacks.onDragCancel).toHaveBeenCalledWith("start", lost);
        expect(callbacks.onDragEnd).toHaveBeenCalledTimes(1);
        layer.destroy();
    });

    it("rejects non-primary mouse/unknown, right-button pen, and a second pen down during a pen drag", () => {
        const callbacks = {
            onDragStart: vi.fn(),
            onDragMove: vi.fn(),
            onDragEnd: vi.fn(),
            onDragCancel: vi.fn(),
        };
        const layer = new ReflowSelectionHandleLayer(callbacks);
        layer.show([
            { x: 10, y: 20, role: "start" },
            { x: 80, y: 20, role: "end" },
        ]);
        const start = layer.element.querySelector<HTMLButtonElement>('[data-role="start"]')!;
        const end = layer.element.querySelector<HTMLButtonElement>('[data-role="end"]')!;
        const startCapture = pointerCaptureMock(start);
        const endCapture = pointerCaptureMock(end);

        start.dispatchEvent(pointerEvent("pointerdown", 81, 0, 0, { pointerType: "mouse", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 82, 0, 0, { pointerType: "unknown", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 83, 0, 0, { pointerType: "touch", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 84, 0, 0, { pointerType: "pen", isPrimary: false, button: 2 }));
        expect(callbacks.onDragStart).not.toHaveBeenCalled();
        expect(startCapture.set).not.toHaveBeenCalled();

        const down = pointerEvent("pointerdown", 85, 0, 0, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(down);
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);
        expect(callbacks.onDragStart).toHaveBeenCalledWith("start", down);
        expect(startCapture.set).toHaveBeenCalledTimes(1);

        end.dispatchEvent(pointerEvent("pointerdown", 86, 0, 0, { pointerType: "pen", isPrimary: false }));
        start.dispatchEvent(pointerEvent("pointerdown", 87, 0, 0, { pointerType: "pen", isPrimary: false }));
        expect(callbacks.onDragStart).toHaveBeenCalledTimes(1);
        expect(startCapture.set).toHaveBeenCalledWith(85);
        expect(startCapture.set).toHaveBeenCalledTimes(1);
        expect(endCapture.set).not.toHaveBeenCalled();

        const move = pointerEvent("pointermove", 85, 20, 20, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(move);
        expect(callbacks.onDragMove).toHaveBeenCalledWith("start", move);
        const up = pointerEvent("pointerup", 85, 20, 20, { pointerType: "pen", isPrimary: false });
        start.dispatchEvent(up);
        expect(callbacks.onDragEnd).toHaveBeenCalledWith("start", up);
        expect(callbacks.onDragEnd).toHaveBeenCalledTimes(1);
        layer.destroy();
    });
});

// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    ReflowScrollController,
    type ReflowScrollCancelReason,
} from "../src/features/reader/engines/reflow-scroll-controller";

const ALL_REASONS: ReflowScrollCancelReason[] = [
    "new-input",
    "wheel",
    "keyboard",
    "scrollbar",
    "navigation",
    "layout",
    "panel",
    "deactivation",
    "unmount",
    "external-scroll",
];

function createScrollHost(options: { scrollTop?: number; scrollLeft?: number } = {}): HTMLElement {
    const scrollHost = document.createElement("div");
    Object.defineProperties(scrollHost, {
        scrollTop: { writable: true, value: options.scrollTop ?? 0 },
        scrollLeft: { writable: true, value: options.scrollLeft ?? 0 },
        scrollHeight: { value: 2000 },
        clientHeight: { value: 600 },
        scrollWidth: { value: 1200 },
        clientWidth: { value: 600 },
    });
    document.body.appendChild(scrollHost);
    return scrollHost;
}

function stubFrames() {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 1;
    const request = vi.fn((cb: FrameRequestCallback) => {
        const id = nextFrame++;
        frames.set(id, cb);
        return id;
    });
    const cancel = vi.fn((id: number) => {
        frames.delete(id);
    });
    vi.stubGlobal("requestAnimationFrame", request);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    return {
        frames,
        request,
        cancel,
        flushNext(time = 16) {
            const entry = frames.entries().next();
            if (entry.done) return false;
            const [id, cb] = entry.value;
            frames.delete(id);
            cb(time);
            return true;
        },
        pendingCount() {
            return frames.size;
        },
    };
}

afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("reflow pointer scroll controller", () => {
    it("pans and coalesces progress once per animation frame", () => {
        const scrollHost = createScrollHost();
        const frame = stubFrames();
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 200, y: 300 });
        expect(controller.isActive()).toBe(true);
        controller.move({ x: 200, y: 200 });
        // Dragging upward scrolls the content down.
        expect(scrollHost.scrollTop).toBe(100);
        controller.move({ x: 200, y: 150 });
        expect(scrollHost.scrollTop).toBe(150);
        // Multiple moves still schedule a single frame.
        expect(frame.pendingCount()).toBe(1);
        expect(onProgress).not.toHaveBeenCalled();
        expect(frame.flushNext(16)).toBe(true);
        expect(onProgress).toHaveBeenCalledTimes(1);
        expect(onProgress).toHaveBeenLastCalledWith({ top: 150, left: 0, deltaY: 50 });
        expect(frame.pendingCount()).toBe(0);
        controller.cancel("new-input");
        expect(controller.isActive()).toBe(false);
    });

    it("tracks horizontal scroll along with vertical scroll", () => {
        const scrollHost = createScrollHost({ scrollLeft: 40 });
        const frame = stubFrames();
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 100, y: 100 });
        controller.move({ x: 70, y: 80 });
        expect(scrollHost.scrollLeft).toBe(70);
        expect(scrollHost.scrollTop).toBe(20);
        frame.flushNext(16);
        expect(onProgress).toHaveBeenCalledWith({ top: 20, left: 70, deltaY: 20 });
        controller.cancel("unmount");
    });

    it("starts momentum after a fast release and decays until threshold", () => {
        const scrollHost = createScrollHost();
        const frame = stubFrames();
        const now = vi.spyOn(performance, "now").mockReturnValue(1000);
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 10, y: 300 });
        controller.move({ x: 10, y: 200 });
        controller.end();
        expect(controller.hasMomentum()).toBe(true);
        expect(controller.isActive()).toBe(true);
        expect(frame.pendingCount()).toBe(1);

        let time = 1000;
        let frames = 0;
        while (controller.hasMomentum() && frames < 500) {
            time += 16;
            now.mockReturnValue(time);
            expect(frame.flushNext(time)).toBe(true);
            frames += 1;
        }
        expect(frames).toBeGreaterThan(1);
        expect(frames).toBeLessThan(500);
        expect(controller.hasMomentum()).toBe(false);
        expect(controller.isActive()).toBe(false);
        // Momentum keeps scrolling in the drag direction.
        expect(scrollHost.scrollTop).toBeGreaterThan(100);
        // No further frames are scheduled once momentum stops.
        expect(frame.pendingCount()).toBe(0);
        // The final progress update has been delivered.
        expect(onProgress).toHaveBeenCalled();
        const last = onProgress.mock.calls.at(-1)![0];
        expect(Number.isFinite(last.top)).toBe(true);
        expect(last.deltaY).toBeGreaterThan(0);
    });

    it("does not start momentum for a slow release", () => {
        const scrollHost = createScrollHost();
        const frame = stubFrames();
        const controller = new ReflowScrollController({ onProgress: vi.fn() });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 10, y: 100 });
        controller.move({ x: 10, y: 99.5 });
        controller.end();
        expect(controller.hasMomentum()).toBe(false);
        controller.start({ x: 10, y: 100 });
        controller.end();
        expect(controller.hasMomentum()).toBe(false);
        expect(frame.pendingCount()).toBeLessThanOrEqual(1);
    });

    it("cancels momentum on new input, wheel, scrollbar, and external scroll", () => {
        const scrollHost = createScrollHost({ scrollTop: 100 });
        stubFrames();
        const controller = new ReflowScrollController({ onProgress: vi.fn() });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 10, y: 10 });
        controller.move({ x: 10, y: 0 });
        controller.end();
        expect(controller.hasMomentum()).toBe(true);
        controller.cancel("wheel");
        expect(controller.hasMomentum()).toBe(false);
        expect(controller.isActive()).toBe(false);

        controller.start({ x: 10, y: 10 });
        controller.move({ x: 10, y: 0 });
        controller.end();
        expect(controller.hasMomentum()).toBe(true);
        controller.onExternalScroll();
        expect(controller.isActive()).toBe(false);
        expect(controller.hasMomentum()).toBe(false);

        controller.start({ x: 10, y: 10 });
        controller.move({ x: 10, y: 0 });
        controller.end();
        controller.cancel("scrollbar");
        expect(controller.hasMomentum()).toBe(false);

        // New input cancels prior momentum and restarts the pan.
        controller.start({ x: 10, y: 10 });
        controller.move({ x: 10, y: 0 });
        controller.end();
        expect(controller.hasMomentum()).toBe(true);
        controller.start({ x: 50, y: 50 });
        expect(controller.hasMomentum()).toBe(false);
        expect(controller.isActive()).toBe(true);
        controller.move({ x: 50, y: 40 });
        expect(scrollHost.scrollTop).toBe(150);
    });

    it.each(ALL_REASONS)("cancel(%s) fully resets state and cancels the frame", (reason) => {
        const scrollHost = createScrollHost();
        const frame = stubFrames();
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 10, y: 100 });
        controller.move({ x: 10, y: 60 });
        expect(frame.pendingCount()).toBe(1);
        const rafId = [...frame.frames.keys()][0]!;
        controller.cancel(reason);
        expect(frame.cancel).toHaveBeenCalledWith(rafId);
        expect(frame.pendingCount()).toBe(0);
        expect(controller.isActive()).toBe(false);
        expect(controller.hasMomentum()).toBe(false);
        // Idempotent second cancel does not re-cancel the same frame.
        controller.cancel(reason);
        expect(frame.cancel).toHaveBeenCalledTimes(1);
        // A stale callback invoked after cancel must not emit progress.
        expect(onProgress).not.toHaveBeenCalled();
    });

    it("never emits progress after cancel even if a stale frame callback runs", () => {
        const scrollHost = createScrollHost();
        const frames = new Map<number, FrameRequestCallback>();
        vi.stubGlobal("requestAnimationFrame", vi.fn((cb: FrameRequestCallback) => {
            frames.set(1, cb);
            return 1;
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 0, y: 100 });
        controller.move({ x: 0, y: 50 });
        const stale = frames.get(1)!;
        controller.cancel("unmount");
        stale(16);
        expect(onProgress).not.toHaveBeenCalled();
        expect(controller.isActive()).toBe(false);
    });

    it("cancels momentum and layout state when the scroll host changes or clears", () => {
        const first = createScrollHost();
        const second = createScrollHost();
        const frame = stubFrames();
        const controller = new ReflowScrollController({ onProgress: vi.fn() });
        controller.setScrollHost(first);
        controller.start({ x: 10, y: 100 });
        controller.move({ x: 10, y: 50 });
        controller.end();
        expect(controller.hasMomentum()).toBe(true);
        // Setting the same host again does not interrupt an active gesture.
        controller.cancel("layout");
        controller.start({ x: 10, y: 100 });
        controller.setScrollHost(first);
        expect(controller.isActive()).toBe(true);
        controller.setScrollHost(second);
        expect(controller.isActive()).toBe(false);
        expect(controller.hasMomentum()).toBe(false);
        expect(frame.pendingCount()).toBe(0);

        controller.start({ x: 10, y: 100 });
        controller.move({ x: 10, y: 80 });
        controller.setScrollHost(null);
        expect(controller.isActive()).toBe(false);
        expect(controller.hasMomentum()).toBe(false);
        expect(controller.isActive()).toBe(false);
    });

    it("is safe with a missing host, non-finite points, and zero-valued host geometry", () => {
        const frames = stubFrames();
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        // No host yet.
        controller.start({ x: 0, y: 0 });
        expect(controller.isActive()).toBe(false);
        controller.move({ x: 10, y: 10 });
        controller.end();
        expect(controller.hasMomentum()).toBe(false);
        expect(onProgress).not.toHaveBeenCalled();

        const zeroHost = document.createElement("div");
        Object.defineProperties(zeroHost, {
            scrollTop: { writable: true, value: 0 },
            scrollLeft: { writable: true, value: 0 },
            scrollHeight: { value: 0 },
            clientHeight: { value: 0 },
        });
        controller.setScrollHost(zeroHost);
        controller.start({ x: Number.NaN, y: 0 });
        expect(controller.isActive()).toBe(false);
        controller.start({ x: 0, y: 0 });
        controller.move({ x: Number.POSITIVE_INFINITY, y: 0 });
        controller.move({ x: 0, y: Number.NaN });
        expect(zeroHost.scrollTop).toBe(0);
        expect(zeroHost.scrollLeft).toBe(0);
        controller.move({ x: 0, y: -25 });
        expect(zeroHost.scrollTop).toBe(25);
        expect(Number.isFinite(zeroHost.scrollTop)).toBe(true);
        frames.flushNext(Number.NaN);
        expect(onProgress).toHaveBeenCalledTimes(1);
        const progress = onProgress.mock.calls[0]![0];
        expect(Number.isFinite(progress.top)).toBe(true);
        expect(Number.isFinite(progress.left)).toBe(true);
        expect(Number.isFinite(progress.deltaY)).toBe(true);
    });

    it("does not queue progress or scroll when no host is attached", () => {
        const frames = stubFrames();
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.start({ x: 0, y: 100 });
        controller.move({ x: 0, y: 0 });
        expect(frames.pendingCount()).toBe(0);
        expect(onProgress).not.toHaveBeenCalled();
        controller.end();
        expect(controller.hasMomentum()).toBe(false);
    });

    it("survives throwing or unavailable animation frame functions", () => {
        const scrollHost = createScrollHost();
        const controller = new ReflowScrollController({ onProgress: vi.fn() });
        controller.setScrollHost(scrollHost);

        vi.stubGlobal("requestAnimationFrame", vi.fn(() => {
            throw new Error("raf unavailable");
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn(() => {
            throw new Error("caf unavailable");
        }));
        expect(() => controller.start({ x: 0, y: 100 })).not.toThrow();
        expect(() => controller.move({ x: 0, y: 50 })).not.toThrow();
        expect(() => controller.end()).not.toThrow();
        expect(scrollHost.scrollTop).toBe(50);
        expect(() => controller.cancel("layout")).not.toThrow();
        expect(() => controller.cancel("layout")).not.toThrow();

        vi.stubGlobal("requestAnimationFrame", undefined);
        vi.stubGlobal("cancelAnimationFrame", undefined);
        controller.start({ x: 0, y: 100 });
        expect(() => controller.move({ x: 0, y: 80 })).not.toThrow();
        expect(() => controller.end()).not.toThrow();
        expect(() => controller.cancel("unmount")).not.toThrow();
        expect(scrollHost.scrollTop).toBe(70);
    });

    it("keeps rafId clear when requestAnimationFrame runs its callback synchronously", () => {
        const scrollHost = createScrollHost();
        const cancel = vi.fn();
        let nextId = 1;
        let frameTime = 0;
        vi.spyOn(performance, "now").mockImplementation(() => frameTime);
        vi.stubGlobal("requestAnimationFrame", vi.fn((cb: FrameRequestCallback) => {
            const id = nextId++;
            cb(frameTime);
            frameTime += 16;
            return id;
        }));
        vi.stubGlobal("cancelAnimationFrame", cancel);
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);

        controller.start({ x: 0, y: 100 });
        controller.move({ x: 0, y: 90 });
        // Each move flushes its own synchronous frame instead of being suppressed
        // by a stale rafId from the previous frame.
        expect(onProgress).toHaveBeenCalledTimes(1);
        expect(onProgress).toHaveBeenLastCalledWith({ top: 10, left: 0, deltaY: 10 });
        controller.move({ x: 0, y: 70 });
        expect(onProgress).toHaveBeenCalledTimes(2);
        expect(onProgress).toHaveBeenLastCalledWith({ top: 30, left: 0, deltaY: 20 });
        controller.move({ x: 0, y: 40 });
        expect(onProgress).toHaveBeenCalledTimes(3);
        expect(scrollHost.scrollTop).toBe(60);

        // end() schedules momentum through the synchronous shim and executes to
        // the velocity threshold without leaving state behind.
        controller.end();
        expect(scrollHost.scrollTop).toBeGreaterThan(60);
        expect(controller.hasMomentum()).toBe(false);
        expect(controller.isActive()).toBe(false);
        expect(onProgress.mock.calls.length).toBeGreaterThan(3);
        const finalProgress = onProgress.mock.calls.at(-1)![0];
        expect(Number.isFinite(finalProgress.top)).toBe(true);
        expect(finalProgress.deltaY).toBeGreaterThan(0);
        // No stale pending frame id should have been cancelled while running.
        expect(cancel).not.toHaveBeenCalled();

        // A pan that completed synchronously leaves no rafId for cancel to chase.
        controller.start({ x: 0, y: 100 });
        controller.move({ x: 0, y: 80 });
        const progressBeforeCancel = onProgress.mock.calls.length;
        expect(progressBeforeCancel).toBeGreaterThan(3);
        controller.cancel("wheel");
        expect(cancel).not.toHaveBeenCalled();
        expect(controller.isActive()).toBe(false);
        expect(controller.hasMomentum()).toBe(false);
    });

    it("handles negative deltaY from downward drags", () => {
        const scrollHost = createScrollHost({ scrollTop: 100 });
        vi.stubGlobal("requestAnimationFrame", vi.fn((cb: FrameRequestCallback) => {
            cb(16);
            return 1;
        }));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
        const onProgress = vi.fn();
        const controller = new ReflowScrollController({ onProgress });
        controller.setScrollHost(scrollHost);
        controller.start({ x: 0, y: 100 });
        controller.move({ x: 0, y: 160 });
        expect(scrollHost.scrollTop).toBe(40);
        expect(onProgress).toHaveBeenCalledWith({ top: 40, left: 0, deltaY: -60 });
        controller.cancel("unmount");
    });
});

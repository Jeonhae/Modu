// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoliateSelectionController } from "../src/features/reader/engines/foliate-selection";
import {
    SELECTION_KEYBOARD_SETTLE_DELAY,
    SELECTION_TAP_MAX_DISTANCE,
    SELECTION_TAP_MAX_DURATION,
    SELECTION_TOUCH_SETTLE_DELAY,
    isDragDistance,
    isTapGesture,
    isValidSectionIndex,
    matchesSelectionIdentity,
    selectionIdentityKey,
} from "../src/features/reader/lib/selection-lifecycle";
import { createReaderTextSelection } from "../src/features/reader/lib/selection-payload";

describe("selection lifecycle rules", () => {
    it("uses the view.js tap thresholds", () => {
        expect(SELECTION_TAP_MAX_DISTANCE).toBe(10);
        expect(SELECTION_TAP_MAX_DURATION).toBe(400);
        expect(SELECTION_TOUCH_SETTLE_DELAY).toBe(260);
        expect(SELECTION_KEYBOARD_SETTLE_DELAY).toBeGreaterThanOrEqual(150);
        expect(SELECTION_KEYBOARD_SETTLE_DELAY).toBeLessThanOrEqual(250);
        expect(isDragDistance(9)).toBe(false);
        expect(isDragDistance(10)).toBe(false);
        expect(isDragDistance(11)).toBe(true);
        expect(isTapGesture({ distance: 10, elapsed: 400, moved: false })).toBe(true);
        expect(isTapGesture({ distance: 9, elapsed: 399, moved: false })).toBe(true);
        expect(isTapGesture({ distance: 10, elapsed: 401, moved: false })).toBe(false);
        expect(isTapGesture({ distance: 10, elapsed: 400, moved: true })).toBe(false);
    });

    it("builds explicit section/cfi/text identity keys", () => {
        const a = selectionIdentityKey({ sectionIndex: 0, cfi: "cfi-a", text: "  hello  " });
        const b = selectionIdentityKey({ sectionIndex: 0, cfi: "cfi-a", text: "hello" });
        const otherSection = selectionIdentityKey({ sectionIndex: 1, cfi: "cfi-a", text: "hello" });
        expect(a).toBe(b);
        expect(a).toBe("0::cfi-a::hello");
        expect(otherSection).not.toBe(a);
    });

    it("validates required non-negative integer section indexes", () => {
        expect(isValidSectionIndex(0)).toBe(true);
        expect(isValidSectionIndex(12)).toBe(true);
        expect(isValidSectionIndex(-1)).toBe(false);
        expect(isValidSectionIndex(1.5)).toBe(false);
        expect(isValidSectionIndex(Number.NaN)).toBe(false);
        expect(isValidSectionIndex("0")).toBe(false);
    });

    it("requires a live selection to match section, cfi, and text", () => {
        const submitted = { sectionIndex: 0, cfi: "cfi-a", text: "hello" };
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-a", text: " hello " }, submitted)).toBe(true);
        expect(matchesSelectionIdentity({ sectionIndex: 1, cfi: "cfi-a", text: "hello" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-b", text: "hello" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-a", text: "hell" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity(null, submitted)).toBe(false);
    });

    it("rejects payload creation without a valid sectionIndex", () => {
        const anchor = new MouseEvent("mouseup", { clientX: 10, clientY: 20 });
        expect(createReaderTextSelection({ sectionIndex: 0, cfi: "cfi", text: "hello", anchor })).toMatchObject({
            sectionIndex: 0,
            cfi: "cfi",
            text: "hello",
        });
        for (const sectionIndex of [undefined, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(createReaderTextSelection({
                sectionIndex: sectionIndex as never,
                cfi: "cfi",
                text: "hello",
                anchor,
            })).toBeNull();
        }
    });
});

function makeSelectionControllerHarness() {
    const doc = document.implementation.createHTMLDocument("section");
    const listeners = new Map<string, Array<(event: any) => void>>();
    const winListeners = new Map<string, Array<(event: any) => void>>();
    const range = {
        startContainer: { ownerDocument: doc },
        cloneRange: () => range,
        getClientRects: () => [new DOMRect(10, 20, 30, 10)],
        getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
    };
    let selection: { isCollapsed: boolean; rangeCount: number; toString: () => string; getRangeAt: () => typeof range } = {
        isCollapsed: true,
        rangeCount: 0,
        toString: () => "",
        getRangeAt: () => range,
    };
    Object.defineProperty(doc, "getSelection", { configurable: true, value: () => selection });
    const add = (map: Map<string, Array<(event: any) => void>>, type: string, handler: (event: any) => void) => {
        const list = map.get(type) ?? [];
        list.push(handler);
        map.set(type, list);
    };
    const win: any = {
        addEventListener: (type: string, handler: (event: any) => void) => add(winListeners, type, handler),
        matchMedia: () => ({ matches: false }),
    };
    Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
    Object.defineProperty(doc, "addEventListener", {
        configurable: true,
        value: (type: string, handler: (event: any) => void) => add(listeners, type, handler),
    });
    const iframe = {
        contentDocument: doc,
        contentWindow: win,
        getBoundingClientRect: () => new DOMRect(100, 50, 600, 900),
    } as unknown as HTMLIFrameElement;
    const callback = vi.fn();
    const onSelectionInteractionStart = vi.fn();
    const onSelectionDragConfirmed = vi.fn();
    const controller = new FoliateSelectionController({
        getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
        getBook: () => ({}),
        getViewScale: () => 2,
        getCFIFromRange: () => "epubcfi(/6/2!/4/2,/1:0,/1:5)",
        pendingTimeouts: new Set(),
        setSelectionNavLockUntil: () => {},
        getLastAnnotationActivatedAt: () => 0,
        onSelectionInteractionStart,
        onSelectionDragConfirmed,
    });
    (controller as any).attachSelectionListenersToIframe(iframe, 0, callback);
    const fireDoc = (type: string, event: any = {}) => {
        for (const listener of listeners.get(type) ?? []) listener(event);
    };
    const fireWin = (type: string, event: any = {}) => {
        for (const listener of winListeners.get(type) ?? []) listener(event);
    };
    const setSelection = (text: string, collapsed = false) => {
        selection = collapsed
            ? { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range }
            : { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range };
        fireDoc("selectionchange");
    };
    return { controller, callback, onSelectionInteractionStart, onSelectionDragConfirmed, fireDoc, fireWin, setSelection };
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("FoliateSelectionController one-shot lifecycle", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
    });

    it("does not commit a slow mouse drag until pointerup and commits once", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        h.fireWin("pointermove", { pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        h.fireWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ sectionIndex: 0, cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)", text: "hello" });
    });

    it("discards mouse pointercancel and ignores trailing mouseup/selectionchange", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointercancel", { pointerType: "mouse", pointerId: 1 });
        h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        h.setSelection("hello");
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
    });

    it("ignores compatibility mouse events after touch but accepts a real mouse pointerdown", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).not.toHaveBeenCalled();

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("uses touch settle for native handle drags after touchend and starts one interaction per drag", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello");
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        const startsAfterFirstCommit = h.onSelectionInteractionStart.mock.calls.length;

        h.setSelection("hello world");
        vi.advanceTimersByTime(100);
        h.setSelection("hello world!");
        vi.advanceTimersByTime(100);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(startsAfterFirstCommit + 1);
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(2);
    });

    it("does not commit while Shift+Arrow is held and commits once after Shift release", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("cancels on section pagehide and ignores late pointerup", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pagehide", {});
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(50);
        expect(h.callback).not.toHaveBeenCalled();
    });
});

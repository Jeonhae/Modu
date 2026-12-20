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

function makeSelectionControllerHarness(options: { failRangeAnchor?: boolean } = {}) {
    const doc = document.implementation.createHTMLDocument("section");
    const listeners = new Map<string, Array<(event: any) => void>>();
    const winListeners = new Map<string, Array<(event: any) => void>>();
    const range = {
        startContainer: { ownerDocument: doc },
        cloneRange: () => {
            if (options.failRangeAnchor) throw new Error("force synthetic anchor");
            return range;
        },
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
    const remove = (map: Map<string, Array<(event: any) => void>>, type: string, handler: (event: any) => void) => {
        const list = map.get(type);
        if (!list) return;
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
        if (list.length === 0) map.delete(type);
    };
    const win: any = {
        addEventListener: (type: string, handler: (event: any) => void) => add(winListeners, type, handler),
        removeEventListener: (type: string, handler: (event: any) => void) => remove(winListeners, type, handler),
        matchMedia: () => ({ matches: false }),
    };
    Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
    Object.defineProperty(doc, "addEventListener", {
        configurable: true,
        value: (type: string, handler: (event: any) => void) => add(listeners, type, handler),
    });
    Object.defineProperty(doc, "removeEventListener", {
        configurable: true,
        value: (type: string, handler: (event: any) => void) => remove(listeners, type, handler),
    });
    const ownerDocListeners = new Map<string, Array<(event: any) => void>>();
    const ownerWinListeners = new Map<string, Array<(event: any) => void>>();
    const ownerWin: any = {
        addEventListener: (type: string, handler: (event: any) => void) => add(ownerWinListeners, type, handler),
        removeEventListener: (type: string, handler: (event: any) => void) => remove(ownerWinListeners, type, handler),
    };
    const ownerDoc: any = {
        visibilityState: "visible",
        defaultView: ownerWin,
        addEventListener: (type: string, handler: (event: any) => void) => add(ownerDocListeners, type, handler),
        removeEventListener: (type: string, handler: (event: any) => void) => remove(ownerDocListeners, type, handler),
    };
    const iframe = {
        contentDocument: doc,
        contentWindow: win,
        ownerDocument: ownerDoc,
        getBoundingClientRect: () => new DOMRect(100, 50, 600, 900),
    } as unknown as HTMLIFrameElement;
    const callback = vi.fn();
    const onSelectionCleared = vi.fn();
    const onSelectionInteractionStart = vi.fn();
    const onSelectionDragConfirmed = vi.fn();
    const contents: Array<{ index: number; doc: Document }> = [{ index: 0, doc }];
    const controller = new FoliateSelectionController({
        getView: () => ({ renderer: { getContents: () => contents } }),
        getBook: () => ({}),
        getViewScale: () => 2,
        getCFIFromRange: () => "epubcfi(/6/2!/4/2,/1:0,/1:5)",
        pendingTimeouts: new Set(),
        setSelectionNavLockUntil: () => {},
        getLastAnnotationActivatedAt: () => 0,
        onSelectionCleared,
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
    const fireOwnerWin = (type: string, event: any = {}) => {
        for (const listener of ownerWinListeners.get(type) ?? []) listener(event);
    };
    const fireOwnerDoc = (type: string, event: any = {}) => {
        for (const listener of ownerDocListeners.get(type) ?? []) listener(event);
    };
    const setSelectionValue = (text: string, collapsed = false) => {
        selection = collapsed
            ? { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range }
            : { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range };
    };
    const setSelection = (text: string, collapsed = false) => {
        setSelectionValue(text, collapsed);
        fireDoc("selectionchange");
    };
    const setOwnerVisibility = (state: "visible" | "hidden") => {
        ownerDoc.visibilityState = state;
        fireOwnerDoc("visibilitychange");
    };
    const setContents = (next: Array<{ index: number; doc: Document }>) => {
        contents.splice(0, contents.length, ...next);
    };
    return {
        controller,
        doc,
        callback,
        onSelectionCleared,
        onSelectionInteractionStart,
        onSelectionDragConfirmed,
        fireDoc,
        fireWin,
        fireOwnerWin,
        fireOwnerDoc,
        setSelection,
        setSelectionValue,
        setOwnerVisibility,
        setContents,
        ownerListenerCount: () =>
            [...ownerDocListeners.values()].reduce((total, list) => total + list.length, 0)
            + [...ownerWinListeners.values()].reduce((total, list) => total + list.length, 0),
        iframeListenerCount: () =>
            [...listeners.values()].reduce((total, list) => total + list.length, 0)
            + [...winListeners.values()].reduce((total, list) => total + list.length, 0),
    };
}

function runFallbackSelectionScript(
    doc: Document,
    getSelection: () => any,
    options: { cfi?: string; setSelectionNavLockUntil?: (until: number) => void } = {},
) {
    const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
    const win: any = { frameElement: frame, matchMedia: () => ({ matches: false }), parent: { postMessage: vi.fn() } };
    Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
    Object.defineProperty(doc, "getSelection", { configurable: true, value: getSelection });
    const controller = new FoliateSelectionController({
        getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
        getBook: () => ({}),
        getCFIFromRange: () => options.cfi ?? "cfi",
        pendingTimeouts: new Set(),
        setSelectionNavLockUntil: options.setSelectionNavLockUntil ?? (() => {}),
        getLastAnnotationActivatedAt: () => 0,
    });
    (controller as any).injectSelectionScript(doc, 0);
    const script = doc.head.querySelector("script") as HTMLScriptElement;
    const run = new Function("window", "document", "setTimeout", "clearTimeout", script.textContent ?? "");
    run(win, doc, window.setTimeout.bind(window), window.clearTimeout.bind(window));
    return {
        controller,
        win,
        postMessage: win.parent.postMessage as ReturnType<typeof vi.fn>,
    };
}

function dispatchFallbackPointer(doc: Document, type: string, props: Record<string, unknown>) {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, props);
    doc.dispatchEvent(event);
}

function dispatchFallbackTouch(doc: Document, type: string, touch: { clientX: number; clientY: number }) {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, { changedTouches: [touch], touches: type === "touchend" ? [] : [touch] });
    doc.dispatchEvent(event);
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

    it("cancels pending keyboard commits on Escape and ignores late keyup/selectionchange", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        h.fireDoc("keydown", { key: "Escape", shiftKey: false });
        h.fireDoc("keyup", { key: "Escape", shiftKey: false });
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        h.setSelection("hello");
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();

        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello again");
        h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello again" });
    });

    it("ignores late keyup and selectionchange after blur or pagehide", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        h.fireWin("blur", {});
        h.fireDoc("keyup", { key: "ArrowLeft", shiftKey: false });
        h.setSelection("hello");
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();

        const pagehideHarness = makeSelectionControllerHarness();
        pagehideHarness.fireDoc("keydown", { key: "Shift", shiftKey: true });
        pagehideHarness.setSelection("world");
        pagehideHarness.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        pagehideHarness.fireWin("pagehide", {});
        pagehideHarness.fireDoc("keyup", { key: "ArrowLeft", shiftKey: false });
        pagehideHarness.setSelection("world");
        vi.advanceTimersByTime(500);
        expect(pagehideHarness.callback).not.toHaveBeenCalled();

        const ownerBlurHarness = makeSelectionControllerHarness();
        ownerBlurHarness.fireDoc("keydown", { key: "Shift", shiftKey: true });
        ownerBlurHarness.setSelection("owner");
        ownerBlurHarness.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        ownerBlurHarness.fireOwnerWin("blur", {});
        ownerBlurHarness.fireDoc("keyup", { key: "ArrowLeft", shiftKey: false });
        vi.advanceTimersByTime(500);
        expect(ownerBlurHarness.callback).not.toHaveBeenCalled();
    });

    it("does not start interaction or schedule capture for bare touch taps over existing selection", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        let starts = h.onSelectionInteractionStart.mock.calls.length;

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts);
        expect(h.callback).toHaveBeenCalledTimes(1);

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello world");
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(300);
        expect(h.callback).toHaveBeenCalledTimes(2);
        starts = h.onSelectionInteractionStart.mock.calls.length;

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts);
        expect(h.callback).toHaveBeenCalledTimes(2);

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello again");
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(300);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts + 1);
        expect(h.callback).toHaveBeenCalledTimes(3);
    });

    it("clears touch timers and ignores selectionchange after scroll/pan movement", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello");
        const starts = h.onSelectionInteractionStart.mock.calls.length;
        expect(starts).toBe(1);
        h.fireWin("touchmove", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        h.fireWin("touchcancel", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(h.callback).not.toHaveBeenCalled();
        h.setSelection("hello");
        vi.advanceTimersByTime(400);
        expect(h.callback).not.toHaveBeenCalled();
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts);

        const touchendHarness = makeSelectionControllerHarness();
        touchendHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        touchendHarness.setSelection("world");
        touchendHarness.fireWin("touchmove", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        touchendHarness.fireWin("touchend", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(touchendHarness.callback).not.toHaveBeenCalled();
        touchendHarness.setSelection("world");
        vi.advanceTimersByTime(400);
        expect(touchendHarness.callback).not.toHaveBeenCalled();
    });

    it("clears drag state and commits at most once on owner-window pointerup", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireOwnerWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        h.fireOwnerWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("world");
        h.fireOwnerWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(2);
        expect(h.callback.mock.calls[1][0]).toMatchObject({ text: "world" });
    });

    it("commits a fallback mouseup released on the owner window after pointerdown", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireOwnerWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("cancels drag on owner-window pointercancel and recovers on next gesture", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireOwnerWin("pointercancel", { pointerType: "mouse", pointerId: 1 });
        h.fireOwnerWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        h.fireWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("world");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "world" });
    });

    it("removes owner and iframe listeners and clears pending timers on destroy", () => {
        const h = makeSelectionControllerHarness();
        expect(h.ownerListenerCount()).toBeGreaterThan(0);
        expect(h.iframeListenerCount()).toBeGreaterThan(0);
        h.setSelection("hello");
        h.controller.destroy();
        expect(h.ownerListenerCount()).toBe(0);
        expect(h.iframeListenerCount()).toBe(0);
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();
        h.setSelection("world");
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();

        const keyboardHarness = makeSelectionControllerHarness();
        keyboardHarness.fireDoc("keydown", { key: "Shift", shiftKey: true });
        keyboardHarness.setSelection("hello");
        keyboardHarness.fireDoc("keyup", { key: "Shift", shiftKey: false });
        keyboardHarness.controller.destroy();
        vi.advanceTimersByTime(500);
        expect(keyboardHarness.callback).not.toHaveBeenCalled();
    });

    it("clears the touch compatibility mouse guard on a real pointerdown in the same millisecond", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);

        const fallbackHarness = makeSelectionControllerHarness();
        fallbackHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        fallbackHarness.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        fallbackHarness.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 3, clientX: 10, clientY: 20 });
        fallbackHarness.setSelection("hello");
        fallbackHarness.fireWin("pointerup", { isPrimary: false, button: 0, pointerType: "mouse", pointerId: 3 });
        fallbackHarness.fireWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(fallbackHarness.callback).toHaveBeenCalledTimes(1);
    });

    it("commits a Ctrl+A selection while Control stays held and dedups repeats", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Control", ctrlKey: true });
        h.fireDoc("keydown", { key: "a", ctrlKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "a", ctrlKey: true });
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        h.setSelection("hello");
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("clears a pending long-press probe after its windows so later selectionchange is not hijacked", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchcancel", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(120);
        const starts = h.onSelectionInteractionStart.mock.calls.length;
        h.setSelection("hello");
        vi.advanceTimersByTime(20);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("cancels pending mouse, keyboard, and touch captures when a new pointerdown starts", () => {
        const mouseHarness = makeSelectionControllerHarness();
        mouseHarness.setSelection("hello");
        mouseHarness.fireWin("mouseup", { clientX: 10, clientY: 20 });
        mouseHarness.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(mouseHarness.callback).not.toHaveBeenCalled();
        mouseHarness.setSelection("hello");
        mouseHarness.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(mouseHarness.callback).toHaveBeenCalledTimes(1);

        const keyboardHarness = makeSelectionControllerHarness();
        keyboardHarness.fireDoc("keydown", { key: "Shift", shiftKey: true });
        keyboardHarness.setSelection("hello");
        keyboardHarness.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        keyboardHarness.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(300);
        expect(keyboardHarness.callback).not.toHaveBeenCalled();
        keyboardHarness.setSelection("hello");
        keyboardHarness.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(keyboardHarness.callback).toHaveBeenCalledTimes(1);

        const touchHarness = makeSelectionControllerHarness();
        touchHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        touchHarness.setSelection("hello");
        touchHarness.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(300);
        expect(touchHarness.callback).not.toHaveBeenCalled();
        touchHarness.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(touchHarness.callback).toHaveBeenCalledTimes(1);
    });

    it("cancels pending keyboard and capture timers on a new touch gesture", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "touch", pointerId: 7, clientX: 10, clientY: 20 });
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello world");
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(300);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello world" });

        const pointerHarness = makeSelectionControllerHarness();
        pointerHarness.fireDoc("keydown", { key: "Shift", shiftKey: true });
        pointerHarness.setSelection("world");
        pointerHarness.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        pointerHarness.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "touch", pointerId: 8, clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(500);
        expect(pointerHarness.callback).not.toHaveBeenCalled();
    });

    it("does not start interaction or re-commit an unchanged selection during touch selectionchange", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        const starts = h.onSelectionInteractionStart.mock.calls.length;

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello");
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts);
        expect(h.callback).toHaveBeenCalledTimes(1);

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello");
        vi.advanceTimersByTime(400);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts);
        expect(h.callback).toHaveBeenCalledTimes(1);

        const touchCommitHarness = makeSelectionControllerHarness();
        touchCommitHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        touchCommitHarness.setSelection("hello");
        touchCommitHarness.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(300);
        expect(touchCommitHarness.callback).toHaveBeenCalledTimes(1);
        const touchStarts = touchCommitHarness.onSelectionInteractionStart.mock.calls.length;
        touchCommitHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        touchCommitHarness.setSelection("hello");
        touchCommitHarness.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(touchCommitHarness.onSelectionInteractionStart.mock.calls.length).toBe(touchStarts);
        expect(touchCommitHarness.callback).toHaveBeenCalledTimes(1);
    });

    it("treats a changed selection arriving after touchend as a touch settlement", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        const starts = h.onSelectionInteractionStart.mock.calls.length;

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello world");
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts + 1);
        vi.advanceTimersByTime(100);
        expect(h.callback).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(2);
        expect(h.callback.mock.calls[1][0]).toMatchObject({ text: "hello world" });
    });

    it("resets the cancelled guard on a new touch gesture after Escape or blur", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.setSelection("old");
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        h.fireDoc("keydown", { key: "Escape", shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(h.callback).not.toHaveBeenCalled();
        const starts = h.onSelectionInteractionStart.mock.calls.length;

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("new selection");
        vi.advanceTimersByTime(300);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts + 1);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "new selection" });

        const blurHarness = makeSelectionControllerHarness();
        blurHarness.fireDoc("keydown", { key: "Shift", shiftKey: true });
        blurHarness.setSelection("old");
        blurHarness.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        blurHarness.fireWin("blur", {});
        vi.advanceTimersByTime(200);
        expect(blurHarness.callback).not.toHaveBeenCalled();
        const blurStarts = blurHarness.onSelectionInteractionStart.mock.calls.length;

        blurHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        blurHarness.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        blurHarness.setSelection("after blur");
        vi.advanceTimersByTime(300);
        expect(blurHarness.onSelectionInteractionStart.mock.calls.length).toBe(blurStarts + 1);
        expect(blurHarness.callback).toHaveBeenCalledTimes(1);
        expect(blurHarness.callback.mock.calls[0][0]).toMatchObject({ text: "after blur" });
    });

    it("clears a reported selection after mouse click collapse exactly once", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.onSelectionCleared).not.toHaveBeenCalled();

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        h.setSelection("", true);
        vi.advanceTimersByTime(500);
        expect(h.onSelectionCleared).not.toHaveBeenCalled();
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
        h.setSelection("", true);
        vi.advanceTimersByTime(100);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 3, clientX: 10, clientY: 20 });
        h.setSelection("again");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 3, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(2);
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 4, clientX: 40, clientY: 20 });
        h.setSelection("", true);
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 4, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(2);
    });

    it("clears a reported selection after keyboard collapse exactly once", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);

        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.setSelection("", true);
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(20);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(500);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("clears a reported selection after a touch tap collapse exactly once", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("", true);
        vi.advanceTimersByTime(100);
        expect(h.onSelectionCleared).not.toHaveBeenCalled();
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(20);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(300);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
    });

    it("ignores unrelated owner mouseup/pointerup without active pointer and preserves pending timers", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(50);
        h.fireOwnerWin("mouseup", { clientX: 200, clientY: 200 });
        h.fireOwnerDoc("mouseup", { clientX: 200, clientY: 200 });
        h.fireOwnerWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 9, clientX: 200, clientY: 200 });
        h.fireOwnerDoc("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 9, clientX: 200, clientY: 200 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(50);
        expect(h.callback).toHaveBeenCalledTimes(1);

        const touchHarness = makeSelectionControllerHarness();
        touchHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        touchHarness.setSelection("hello");
        touchHarness.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(100);
        touchHarness.fireOwnerWin("mouseup", { clientX: 200, clientY: 200 });
        touchHarness.fireOwnerDoc("mouseup", { clientX: 200, clientY: 200 });
        vi.advanceTimersByTime(100);
        expect(touchHarness.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(100);
        expect(touchHarness.callback).toHaveBeenCalledTimes(1);
    });

    it("commits once when the same owner pointerup/mouseup reaches both owner targets", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        const pointerup = { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 140, clientY: 70 };
        h.fireOwnerWin("pointerup", pointerup);
        h.fireOwnerDoc("pointerup", pointerup);
        h.fireOwnerWin("mouseup", { clientX: 140, clientY: 70 });
        h.fireOwnerDoc("mouseup", { clientX: 140, clientY: 70 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
    });

    it("converts owner-window release anchors into iframe-local fallback coordinates", () => {
        const h = makeSelectionControllerHarness({ failRangeAnchor: true });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireOwnerWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 120, clientY: 90 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0].position).toEqual({ x: 120, y: 90 });
    });

    it("allows native handle drags after a cancelled scroll", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchmove", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(h.callback).not.toHaveBeenCalled();
        const starts = h.onSelectionInteractionStart.mock.calls.length;
        h.setSelection("hello");
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts + 1);
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });

        const cancelHarness = makeSelectionControllerHarness();
        cancelHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        cancelHarness.fireWin("touchmove", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        cancelHarness.fireWin("touchcancel", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        vi.advanceTimersByTime(400);
        expect(cancelHarness.callback).not.toHaveBeenCalled();
        const cancelStarts = cancelHarness.onSelectionInteractionStart.mock.calls.length;
        cancelHarness.setSelection("world");
        expect(cancelHarness.onSelectionInteractionStart.mock.calls.length).toBe(cancelStarts + 1);
        vi.advanceTimersByTime(300);
        expect(cancelHarness.callback).toHaveBeenCalledTimes(1);
        expect(cancelHarness.callback.mock.calls[0][0]).toMatchObject({ text: "world" });
    });

    it("drops a pending capture when its section document has been replaced", () => {
        const h = makeSelectionControllerHarness();
        h.setSelection("hello");
        const otherDoc = document.implementation.createHTMLDocument("other");
        h.setContents([{ index: 1, doc: otherDoc }]);
        vi.advanceTimersByTime(50);
        expect(h.callback).not.toHaveBeenCalled();

        h.setContents([{ index: 0, doc: h.doc }]);
        h.setSelection("hello world");
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello world" });
    });

    it("does not start interaction or commit for pure scroll keys without a selection change", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        const starts = h.onSelectionInteractionStart.mock.calls.length;

        h.fireDoc("keydown", { key: "PageDown", shiftKey: false });
        h.fireDoc("keyup", { key: "PageDown", shiftKey: false });
        vi.advanceTimersByTime(500);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts);
        expect(h.callback).toHaveBeenCalledTimes(1);

        h.fireDoc("keydown", { key: "PageDown", shiftKey: false });
        h.setSelection("hello world");
        vi.advanceTimersByTime(200);
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts + 1);
        expect(h.callback).toHaveBeenCalledTimes(2);
        expect(h.callback.mock.calls[1][0]).toMatchObject({ text: "hello world" });
        h.fireDoc("keyup", { key: "PageDown", shiftKey: false });
        vi.advanceTimersByTime(300);
        expect(h.callback).toHaveBeenCalledTimes(2);
    });

    it("commits an Android long-press selection after touchcancel or touch pointercancel", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelectionValue("word");
        h.fireWin("touchcancel", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(30);
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "word" });

        const pointerHarness = makeSelectionControllerHarness();
        pointerHarness.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        pointerHarness.setSelectionValue("pen");
        pointerHarness.fireWin("pointercancel", { pointerType: "touch", pointerId: 5, clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(330);
        expect(pointerHarness.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(pointerHarness.callback).toHaveBeenCalledTimes(1);
        expect(pointerHarness.callback.mock.calls[0][0]).toMatchObject({ text: "pen" });
    });

    it("suppresses compatibility mouseup after a touch pointercancel", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("pointercancel", { pointerType: "touch", pointerId: 5, clientX: 10, clientY: 20 });
        h.setSelectionValue("ignored");
        h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).not.toHaveBeenCalled();
    });

    it("cancels pending state and listeners when the owner document becomes hidden", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.setOwnerVisibility("hidden");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
    });

    it("deduplicates fallback postMessage selections by section, cfi, and text", () => {
        const doc = document.implementation.createHTMLDocument("fallback");
        const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: { frameElement: frame, matchMedia: () => ({ matches: false }) } });
        const range = { cloneRange: () => range, getClientRects: () => [new DOMRect(10, 20, 30, 10)], getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }),
        });
        const callback = vi.fn();
        let cfi = "cfi-a";
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: () => cfi,
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        controller.setupIframeSelectionListener(callback);
        const message = (sectionIndex: number) => window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection", sectionIndex, text: "hello", clientX: 20, clientY: 30, rect: { left: 10, top: 15, width: 40, height: 18 } },
        }));
        message(0);
        message(0);
        expect(callback).toHaveBeenCalledTimes(1);
        cfi = "cfi-b";
        message(0);
        expect(callback).toHaveBeenCalledTimes(2);
        controller.destroy();
    });

    it("uses touch settle in the injected fallback script and ignores compatibility mouseup", async () => {
        vi.useFakeTimers();
        const doc = document.implementation.createHTMLDocument("fallback-script");
        const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
        const win: any = { frameElement: frame, matchMedia: () => ({ matches: false }), parent: { postMessage: vi.fn() } };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        const range = { getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
        let selected = false;
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => selected
                ? { isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range },
        });
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getCFIFromRange: () => "cfi",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        (controller as any).injectSelectionScript(doc, 0);
        const script = doc.head.querySelector("script") as HTMLScriptElement;
        const run = new Function("window", "document", "setTimeout", "clearTimeout", script.textContent ?? "");
        run(win, doc, window.setTimeout.bind(window), window.clearTimeout.bind(window));
        doc.dispatchEvent(new Event("touchstart"));
        selected = true;
        doc.dispatchEvent(new Event("touchend"));
        doc.dispatchEvent(new Event("selectionchange"));
        doc.dispatchEvent(new MouseEvent("mouseup"));
        vi.advanceTimersByTime(100);
        const messages = () => win.parent.postMessage.mock.calls.map(([data]: any[]) => data);
        expect(messages().some((data) => data?.type === "foliate-selection")).toBe(false);
        expect(messages()).toContainEqual(expect.objectContaining({
            type: "foliate-selection-interaction-start",
            sectionIndex: 0,
        }));
        vi.advanceTimersByTime(300);
        expect(win.parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "foliate-selection", sectionIndex: 0 }), "*");
        const types = messages().map((data) => data?.type);
        expect(types.lastIndexOf("foliate-selection")).toBeGreaterThan(types.indexOf("foliate-selection-interaction-start"));
        controller.destroy();
        vi.useRealTimers();
    });

    it("sets nav lock and resets fallback dedup on cleared and interaction-start messages", () => {
        const doc = document.implementation.createHTMLDocument("fallback-lifecycle");
        const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: { frameElement: frame, matchMedia: () => ({ matches: false }) } });
        const range = { cloneRange: () => range, getClientRects: () => [new DOMRect(10, 20, 30, 10)], getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }),
        });
        const order: string[] = [];
        const callback = vi.fn(() => order.push("callback"));
        const navLock = vi.fn(() => order.push("navLock"));
        const onSelectionCleared = vi.fn();
        const onSelectionInteractionStart = vi.fn();
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: () => "cfi-a",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: navLock,
            getLastAnnotationActivatedAt: () => 0,
            onSelectionCleared,
            onSelectionInteractionStart,
        });
        controller.setupIframeSelectionListener(callback);
        const message = (type: string) => window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type, sectionIndex: 0, text: "hello", clientX: 20, clientY: 30, rect: { left: 10, top: 15, width: 40, height: 18 } },
        }));
        const selection = () => message("foliate-selection");
        selection();
        expect(callback).toHaveBeenCalledTimes(1);
        expect(navLock).toHaveBeenCalledWith(Date.now() + 2000);
        expect(order.slice(0, 2)).toEqual(["navLock", "callback"]);

        selection();
        expect(callback).toHaveBeenCalledTimes(1);

        message("foliate-selection-cleared");
        expect(onSelectionCleared).toHaveBeenCalledTimes(1);
        selection();
        expect(callback).toHaveBeenCalledTimes(2);
        selection();
        expect(callback).toHaveBeenCalledTimes(2);

        message("foliate-selection-interaction-start");
        expect(onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        selection();
        expect(callback).toHaveBeenCalledTimes(3);
        controller.destroy();
    });

    it("detects a changed fallback selection when only the range nodes differ", () => {
        vi.useFakeTimers();
        const doc = document.implementation.createHTMLDocument("fallback-node-key");
        const nodeA = {};
        const nodeB = {};
        const makeRange = (node: any) => ({
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        });
        let currentRange = makeRange(nodeA);
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => ({
            isCollapsed: false,
            rangeCount: 1,
            toString: () => "hello",
            getRangeAt: () => currentRange,
        }));
        doc.dispatchEvent(new Event("touchstart"));
        doc.dispatchEvent(new Event("touchend"));
        currentRange = makeRange(nodeB);
        doc.dispatchEvent(new Event("selectionchange"));
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        expect(messages()).toContainEqual(expect.objectContaining({
            type: "foliate-selection-interaction-start",
            sectionIndex: 0,
        }));
        vi.advanceTimersByTime(300);
        expect(messages()).toContainEqual(expect.objectContaining({
            type: "foliate-selection",
            sectionIndex: 0,
            text: "hello",
        }));
        controller.destroy();
        vi.useRealTimers();
    });

    it("posts foliate-tap with hasSelection true when tapping over an existing fallback selection", () => {
        vi.useFakeTimers();
        const doc = document.implementation.createHTMLDocument("fallback-tap-selection");
        const node = {};
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => ({
            isCollapsed: false,
            rangeCount: 1,
            toString: () => "hello",
            getRangeAt: () => range,
        }));
        dispatchFallbackPointer(doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        dispatchFallbackPointer(doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
            type: "foliate-tap",
            sectionIndex: 0,
            hasSelection: true,
        }), "*");

        postMessage.mockClear();
        dispatchFallbackTouch(doc, "touchstart", { clientX: 10, clientY: 20 });
        dispatchFallbackTouch(doc, "touchend", { clientX: 10, clientY: 20 });
        expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
            type: "foliate-tap",
            sectionIndex: 0,
            hasSelection: true,
        }), "*");
        controller.destroy();
        vi.useRealTimers();
    });
});

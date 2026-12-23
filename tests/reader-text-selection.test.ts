// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoliateInkInteractionController } from "../src/features/reader/engines/foliate-ink-interaction";
import { FoliateSelectionController } from "../src/features/reader/engines/foliate-selection";
import {
    SELECTION_CAPTURE_DELAY,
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

describe("reflow drawing-mode selection styles", () => {
    it("restores selectable styles after Pen -> none and repeated Pen transitions", () => {
        const doc = document.implementation.createHTMLDocument("section");
        doc.documentElement.setAttribute("style", "");
        doc.body.setAttribute("style", "");
        const contents = [{ index: 0, doc, overlayer: null }];
        const renderer = {
            getContents: () => contents,
            findContent: () => contents[0],
            getAnchorCache: () => ({ generation: 0, clear: vi.fn() }),
            getV2MeasurementCache: () => ({}) as never,
            addLocalStroke: vi.fn(),
            removeLocalStroke: vi.fn(),
            getAnnotations: () => [],
            resolvePointsForAnnotation: vi.fn(() => []),
        };
        const interaction = new FoliateInkInteractionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getRenderScale: () => 1,
            isFixedLayout: () => false,
        }, renderer as never);
        interaction.configure({ tool: "pen" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("none");
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");
        interaction.configure({ tool: "pen" });
        interaction.configure({ tool: "none" });
        expect(doc.body.style.getPropertyValue("user-select")).toBe("");
    });
});

function makeSelectionControllerHarness(options: {
    failRangeAnchor?: boolean;
    setSelectionNavLockUntil?: (until: number) => void;
} = {}) {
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
    let selectionText = "";
    let selectionCollapsed = true;
    const selection: {
        isCollapsed: boolean;
        rangeCount: number;
        toString: () => string;
        getRangeAt: () => typeof range;
        setBaseAndExtent: ReturnType<typeof vi.fn>;
        removeAllRanges: ReturnType<typeof vi.fn>;
        addRange: ReturnType<typeof vi.fn>;
    } = {
        get isCollapsed() {
            return selectionCollapsed;
        },
        get rangeCount() {
            return selectionCollapsed ? 0 : 1;
        },
        toString: () => selectionCollapsed ? "" : selectionText,
        getRangeAt: () => range,
        setBaseAndExtent: vi.fn((baseNode: Node, baseOffset: number, extentNode: Node, extentOffset: number) => {
            if (baseNode === extentNode && baseNode && typeof (baseNode as Text).data === "string") {
                const start = Math.min(baseOffset, extentOffset);
                const end = Math.max(baseOffset, extentOffset);
                selectionText = (baseNode as Text).data.slice(start, end);
                selectionCollapsed = start === end;
                return;
            }
            selectionText = baseNode === extentNode && baseOffset === extentOffset ? "" : "selection";
            selectionCollapsed = selectionText.length === 0;
        }),
        removeAllRanges: vi.fn(() => {
            selectionCollapsed = true;
            selectionText = "";
        }),
        addRange: vi.fn((added: Range) => {
            let text = "";
            try {
                text = typeof added?.toString === "function" ? added.toString() : "";
            } catch {
            }
            selectionText = text;
            selectionCollapsed = text.length === 0;
        }),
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
        setSelectionNavLockUntil: options.setSelectionNavLockUntil ?? (() => {}),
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
        selectionCollapsed = collapsed || !text;
        selectionText = collapsed ? "" : text;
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
        iframe,
        ownerDoc,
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
    const frame = {
        getBoundingClientRect: () => new DOMRect(0, 0, 400, 600),
    } as any;
    const winListeners = new Map<string, Array<(event: any) => void>>();
    const parentWinListeners = new Map<string, Array<(event: any) => void>>();
    const parentDocListeners = new Map<string, Array<(event: any) => void>>();
    const addListener = (map: Map<string, Array<(event: any) => void>>, type: string, handler: (event: any) => void) => {
        const list = map.get(type) ?? [];
        list.push(handler);
        map.set(type, list);
    };
    const removeListener = (map: Map<string, Array<(event: any) => void>>, type: string, handler: (event: any) => void) => {
        const list = map.get(type);
        if (!list) return;
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
        if (list.length === 0) map.delete(type);
    };
    const parentDocument: any = {
        visibilityState: "visible",
        activeElement: null,
        hasFocus: () => true,
        addEventListener: (type: string, handler: (event: any) => void) => addListener(parentDocListeners, type, handler),
        removeEventListener: (type: string, handler: (event: any) => void) => removeListener(parentDocListeners, type, handler),
    };
    const parentWindow: any = {
        document: parentDocument,
        hasFocus: () => true,
        postMessage: vi.fn(),
        addEventListener: (type: string, handler: (event: any) => void) => addListener(parentWinListeners, type, handler),
        removeEventListener: (type: string, handler: (event: any) => void) => removeListener(parentWinListeners, type, handler),
    };
    const win: any = {
        frameElement: frame,
        matchMedia: () => ({ matches: false }),
        parent: parentWindow,
        addEventListener: (type: string, handler: (event: any) => void) => addListener(winListeners, type, handler),
        removeEventListener: (type: string, handler: (event: any) => void) => removeListener(winListeners, type, handler),
    };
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
    const fireWin = (type: string) => {
        const event = new Event(type);
        for (const handler of winListeners.get(type) ?? []) handler(event);
    };
    const fireParentWin = (type: string, props: Record<string, unknown> = {}) => {
        const event: any = { type, ...props };
        for (const handler of parentWinListeners.get(type) ?? []) handler(event);
    };
    const fireParentDoc = (type: string, props: Record<string, unknown> = {}) => {
        const event: any = { type, ...props };
        for (const handler of parentDocListeners.get(type) ?? []) handler(event);
    };
    return {
        controller,
        win,
        frame,
        parentDocument,
        parentWindow,
        fireWin,
        fireParentWin,
        fireParentDoc,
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

function dispatchFallbackKey(doc: Document, type: "keydown" | "keyup", key: string, props: Record<string, unknown> = {}) {
    const event = new Event(type, { bubbles: true });
    Object.assign(event, { key, shiftKey: false, ctrlKey: false, ...props });
    doc.dispatchEvent(event);
}

function makeTwoSectionHarness() {
    const ownerWinListeners = new Map<string, Array<(event: any) => void>>();
    const ownerDocListeners = new Map<string, Array<(event: any) => void>>();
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
    const countMap = (map: Map<string, Array<(event: any) => void>>) =>
        [...map.values()].reduce((total, list) => total + list.length, 0);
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
    const makeSection = (name: string) => {
        const doc = document.implementation.createHTMLDocument(name);
        const docListeners = new Map<string, Array<(event: any) => void>>();
        const winListeners = new Map<string, Array<(event: any) => void>>();
        const range = { cloneRange: () => range, getClientRects: () => [new DOMRect(10, 20, 30, 10)], getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
        let selection: any = { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range };
        Object.defineProperty(doc, "getSelection", { configurable: true, value: () => selection });
        Object.defineProperty(doc, "addEventListener", {
            configurable: true,
            value: (type: string, handler: (event: any) => void) => add(docListeners, type, handler),
        });
        Object.defineProperty(doc, "removeEventListener", {
            configurable: true,
            value: (type: string, handler: (event: any) => void) => remove(docListeners, type, handler),
        });
        const iframe = {
            contentDocument: doc,
            contentWindow: null as any,
            ownerDocument: ownerDoc,
            getBoundingClientRect: () => new DOMRect(100, 50, 600, 900),
        } as unknown as HTMLIFrameElement;
        const win: any = {
            frameElement: iframe,
            addEventListener: (type: string, handler: (event: any) => void) => add(winListeners, type, handler),
            removeEventListener: (type: string, handler: (event: any) => void) => remove(winListeners, type, handler),
            matchMedia: () => ({ matches: false }),
        };
        (iframe as any).contentWindow = win;
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        const fireDoc = (type: string, event: any = {}) => {
            for (const handler of docListeners.get(type) ?? []) handler(event);
        };
        const fireWin = (type: string, event: any = {}) => {
            for (const handler of winListeners.get(type) ?? []) handler(event);
        };
        const setSelection = (text: string) => {
            selection = text
                ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range };
            fireDoc("selectionchange");
        };
        return {
            doc,
            win,
            iframe,
            fireDoc,
            fireWin,
            setSelection,
            docListenerCount: () => countMap(docListeners),
            winListenerCount: () => countMap(winListeners),
        };
    };
    const first = makeSection("first");
    const second = makeSection("second");
    const contents = [{ index: 0, doc: first.doc }, { index: 1, doc: second.doc }];
    const callback = vi.fn();
    const controller = new FoliateSelectionController({
        getView: () => ({ renderer: { getContents: () => contents } }),
        getBook: () => ({}),
        getViewScale: () => 1,
        getCFIFromRange: (index: number) => `cfi-${index}`,
        pendingTimeouts: new Set(),
        setSelectionNavLockUntil: () => {},
        getLastAnnotationActivatedAt: () => 0,
    });
    controller.setupIframeSelectionListener(callback);
    return {
        controller,
        callback,
        contents,
        first,
        second,
        ownerDoc,
        ownerWin,
        ownerListenerCount: () => countMap(ownerWinListeners) + countMap(ownerDocListeners),
        ownerWinListenerCount: () => countMap(ownerWinListeners),
        ownerDocListenerCount: () => countMap(ownerDocListeners),
        fireOwnerWin: (type: string, event: any = {}) => {
            for (const handler of ownerWinListeners.get(type) ?? []) handler(event);
        },
        fireOwnerDoc: (type: string, event: any = {}) => {
            for (const handler of ownerDocListeners.get(type) ?? []) handler(event);
        },
    };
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
        h.setSelection("hello");
        h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(300);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("world");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(2);
        expect(h.callback.mock.calls[1][0]).toMatchObject({ text: "world" });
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

    it("notifies transient UI closure once per keyboard selection change", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        expect(h.onSelectionDragConfirmed).not.toHaveBeenCalled();
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello");
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        h.setSelection("hello");
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        h.setSelection("hello world");
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(2);
        h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(2);
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(2);
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello world" });
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(2);

        const plain = makeSelectionControllerHarness();
        plain.setSelectionValue("hello");
        plain.fireDoc("keyup", { key: "Shift", shiftKey: false });
        expect(plain.onSelectionDragConfirmed).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(plain.onSelectionDragConfirmed).not.toHaveBeenCalled();

        const touch = makeSelectionControllerHarness();
        touch.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        touch.setSelection("hello");
        touch.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(300);
        expect(touch.onSelectionDragConfirmed).not.toHaveBeenCalled();
        expect(touch.callback).toHaveBeenCalledTimes(1);
    });

    it("starts a fresh keyboard interaction for each gesture and recommits the same selection", () => {
        const h = makeSelectionControllerHarness();
        const runGesture = () => {
            h.fireDoc("keydown", { key: "Shift", shiftKey: true });
            h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
            h.setSelection("hello");
            h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
            h.fireDoc("keyup", { key: "Shift", shiftKey: false });
            vi.advanceTimersByTime(200);
        };
        runGesture();
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);

        runGesture();
        expect(h.callback).toHaveBeenCalledTimes(2);
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(2);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(2);

        const ctrl = makeSelectionControllerHarness();
        const runCtrlA = () => {
            ctrl.fireDoc("keydown", { key: "Control", ctrlKey: true });
            ctrl.fireDoc("keydown", { key: "a", ctrlKey: true });
            ctrl.setSelection("hello");
            ctrl.fireDoc("keyup", { key: "a", ctrlKey: true });
            vi.advanceTimersByTime(200);
        };
        runCtrlA();
        expect(ctrl.callback).toHaveBeenCalledTimes(1);
        expect(ctrl.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(ctrl.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        runCtrlA();
        expect(ctrl.callback).toHaveBeenCalledTimes(2);
        expect(ctrl.onSelectionInteractionStart).toHaveBeenCalledTimes(2);
        expect(ctrl.onSelectionDragConfirmed).toHaveBeenCalledTimes(2);
    });

    it("keeps one keyboard interaction across Shift+Arrow auto-repeat keydowns", () => {
        const h = makeSelectionControllerHarness();
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello");
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("hello");
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
    });

    it("uses touch settle for a selection appearing after the long-press cancel probe window", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchcancel", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(120);
        const starts = h.onSelectionInteractionStart.mock.calls.length;
        h.setSelection("hello");
        expect(h.onSelectionInteractionStart.mock.calls.length).toBe(starts + 1);
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });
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
        vi.advanceTimersByTime(450);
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
        vi.advanceTimersByTime(450);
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
        vi.advanceTimersByTime(450);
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
        const makeFallbackDoc = (name: string) => {
            const doc = document.implementation.createHTMLDocument(name);
            const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
            Object.defineProperty(doc, "defaultView", { configurable: true, value: { frameElement: frame, matchMedia: () => ({ matches: false }) } });
            const range = { cloneRange: () => range, getClientRects: () => [new DOMRect(10, 20, 30, 10)], getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
            Object.defineProperty(doc, "getSelection", {
                configurable: true,
                value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }),
            });
            return doc;
        };
        const doc = makeFallbackDoc("fallback");
        const secondDoc = makeFallbackDoc("fallback-2");
        const contents = [{ index: 0, doc }];
        const callback = vi.fn();
        let cfi = "cfi-a";
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: () => cfi,
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        controller.setupIframeSelectionListener(callback);
        const message = (sectionIndex: number, text = "hello") => window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection", sectionIndex, text, clientX: 20, clientY: 30, rect: { left: 10, top: 15, width: 40, height: 18 } },
        }));
        message(0);
        message(0);
        expect(callback).toHaveBeenCalledTimes(1);
        cfi = "cfi-b";
        message(0);
        expect(callback).toHaveBeenCalledTimes(2);
        message(0, "world");
        message(0, "world");
        expect(callback).toHaveBeenCalledTimes(3);
        contents.push({ index: 1, doc: secondDoc });
        message(1);
        message(1);
        expect(callback).toHaveBeenCalledTimes(4);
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
        expect(messages()).toContainEqual(expect.objectContaining({
            type: "foliate-selection-nav-lock",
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

        vi.advanceTimersByTime(900);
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

    it("handles fallback nav-lock and drag-confirmed messages without selection callbacks", () => {
        const doc = document.implementation.createHTMLDocument("fallback-parent-messages");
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
        const onSelectionDragConfirmed = vi.fn();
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
            onSelectionDragConfirmed,
        });
        controller.setupIframeSelectionListener(callback);
        const post = (data: any) => window.dispatchEvent(new MessageEvent("message", { source: window, data }));
        post({ type: "foliate-selection-nav-lock", sectionIndex: 0 });
        expect(navLock).toHaveBeenCalledWith(Date.now() + 2000);
        expect(order).toEqual(["navLock"]);

        const navCalls = navLock.mock.calls.length;
        post({ type: "foliate-selection-nav-lock", sectionIndex: 1 });
        post({ type: "foliate-selection-nav-lock", sectionIndex: -1 });
        post({ type: "foliate-selection-nav-lock" });
        expect(navLock).toHaveBeenCalledTimes(navCalls);

        post({ type: "foliate-selection-drag-confirmed", sectionIndex: 0 });
        expect(onSelectionDragConfirmed).toHaveBeenCalledTimes(1);

        post({
            type: "foliate-selection",
            sectionIndex: 0,
            text: "hello",
            clientX: 20,
            clientY: 30,
            rect: { left: 10, top: 15, width: 40, height: 18 },
        });
        expect(callback).toHaveBeenCalledTimes(1);
        expect(order.indexOf("navLock")).toBeLessThan(order.indexOf("callback"));
        expect(callback).toHaveBeenCalledTimes(1);
        expect(onSelectionCleared).not.toHaveBeenCalled();
        expect(onSelectionInteractionStart).not.toHaveBeenCalled();
        controller.destroy();
    });

    it("prunes fallback dedup keys for sections removed from the renderer", () => {
        const doc = document.implementation.createHTMLDocument("fallback-prune");
        const frame = { getBoundingClientRect: () => new DOMRect(0, 0, 400, 600) };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: { frameElement: frame, matchMedia: () => ({ matches: false }) } });
        const range = { cloneRange: () => range, getClientRects: () => [new DOMRect(10, 20, 30, 10)], getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }),
        });
        const contents: Array<{ index: number; doc: Document }> = [{ index: 0, doc }];
        const callback = vi.fn();
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => contents } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: () => "cfi-a",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        controller.setupIframeSelectionListener(callback);
        const message = () => window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection", sectionIndex: 0, text: "hello", clientX: 20, clientY: 30, rect: { left: 10, top: 15, width: 40, height: 18 } },
        }));
        message();
        message();
        expect(callback).toHaveBeenCalledTimes(1);

        const replacementDoc = document.implementation.createHTMLDocument("fallback-prune-other");
        contents.splice(0, contents.length, { index: 1, doc: replacementDoc });
        controller.setupIframeSelectionListener(callback);
        contents.splice(0, contents.length, { index: 0, doc });
        message();
        expect(callback).toHaveBeenCalledTimes(2);
        controller.destroy();
    });

    it("does not inject the fallback selection script twice for one document", () => {
        const doc = document.implementation.createHTMLDocument("fallback-once");
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [] } }),
            getBook: () => ({}),
            getCFIFromRange: () => "cfi",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        (controller as any).injectSelectionScript(doc, 0);
        (controller as any).injectSelectionScript(doc, 0);
        expect(doc.head.querySelectorAll("script")).toHaveLength(1);
        controller.destroy();
    });

    it("dedups rapid fallback taps", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-rapid-taps");
        const node = {};
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 0,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => ({
            isCollapsed: true,
            rangeCount: 0,
            toString: () => "",
            getRangeAt: () => range,
        }));
        const tap = () => {
            dispatchFallbackPointer(doc, "pointerdown", {
                isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
            });
            dispatchFallbackPointer(doc, "pointerup", {
                isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
            });
        };
        const taps = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-tap");
        tap();
        expect(taps()).toHaveLength(1);
        expect(taps()[0]).toMatchObject({ type: "foliate-tap", sectionIndex: 0, hasSelection: false });
        vi.advanceTimersByTime(50);
        tap();
        expect(taps()).toHaveLength(1);
        vi.advanceTimersByTime(150);
        tap();
        expect(taps()).toHaveLength(2);
        controller.destroy();
        vi.useRealTimers();
    });

    it("suppresses fallback taps shortly after a selection commit and allows them after 420ms", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-post-selection-tap");
        const node = {};
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        let selected = false;
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => selected
            ? { isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }
            : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        const taps = () => messages().filter((data) => data?.type === "foliate-tap");
        const tap = () => {
            dispatchFallbackPointer(doc, "pointerdown", {
                isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
            });
            dispatchFallbackPointer(doc, "pointerup", {
                isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
            });
        };
        selected = true;
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(12);
        expect(messages()).toContainEqual(expect.objectContaining({ type: "foliate-selection", sectionIndex: 0 }));
        tap();
        expect(taps()).toHaveLength(0);
        vi.advanceTimersByTime(900);
        tap();
        expect(taps()).toHaveLength(1);
        expect(taps()[0]).toMatchObject({ type: "foliate-tap", sectionIndex: 0, hasSelection: true });
        controller.destroy();
        vi.useRealTimers();
    });

    it("emits fallback drag-confirmed once for mouse drags and never for touch handle drags", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const mouseDoc = document.implementation.createHTMLDocument("fallback-mouse-drag");
        const mouseRange = { getBoundingClientRect: () => new DOMRect(10, 20, 30, 10) };
        const mouse = runFallbackSelectionScript(mouseDoc, () => ({
            isCollapsed: true,
            rangeCount: 0,
            toString: () => "",
            getRangeAt: () => mouseRange,
        }));
        const mouseMessages = () => mouse.postMessage.mock.calls.map(([data]: any[]) => data);
        dispatchFallbackPointer(mouseDoc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        dispatchFallbackPointer(mouseDoc, "pointermove", {
            pointerType: "mouse", pointerId: 1, clientX: 21, clientY: 20,
        });
        dispatchFallbackPointer(mouseDoc, "pointermove", {
            pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        dispatchFallbackPointer(mouseDoc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        expect(mouseMessages().filter((data) => data?.type === "foliate-selection-drag-confirmed")).toHaveLength(1);
        mouse.controller.destroy();

        const touchDoc = document.implementation.createHTMLDocument("fallback-touch-handle-drag");
        const node = {};
        let text = "";
        const getSelection = () => text
            ? {
                isCollapsed: false,
                rangeCount: 1,
                toString: () => text,
                getRangeAt: () => ({
                    startContainer: node,
                    startOffset: 0,
                    endContainer: node,
                    endOffset: text.length,
                    getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
                }),
            }
            : {
                isCollapsed: true,
                rangeCount: 0,
                toString: () => "",
                getRangeAt: () => ({
                    startContainer: node,
                    startOffset: 0,
                    endContainer: node,
                    endOffset: 0,
                    getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
                }),
            };
        const touch = runFallbackSelectionScript(touchDoc, getSelection);
        const touchMessages = () => touch.postMessage.mock.calls.map(([data]: any[]) => data);
        dispatchFallbackTouch(touchDoc, "touchstart", { clientX: 10, clientY: 20 });
        text = "hello";
        touchDoc.dispatchEvent(new Event("selectionchange"));
        expect(touchMessages().filter((data) => data?.type === "foliate-selection-interaction-start")).toHaveLength(1);
        dispatchFallbackTouch(touchDoc, "touchend", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(260);
        expect(touchMessages().filter((data) => data?.type === "foliate-selection")).toHaveLength(1);

        text = "hello world";
        touchDoc.dispatchEvent(new Event("selectionchange"));
        expect(touchMessages().filter((data) => data?.type === "foliate-selection-interaction-start")).toHaveLength(2);
        expect(touchMessages().filter((data) => data?.type === "foliate-selection")).toHaveLength(1);
        expect(touchMessages().filter((data) => data?.type === "foliate-selection-drag-confirmed")).toHaveLength(0);
        vi.advanceTimersByTime(260);
        expect(touchMessages().filter((data) => data?.type === "foliate-selection")).toHaveLength(2);
        expect(touchMessages().filter((data) => data?.type === "foliate-selection-drag-confirmed")).toHaveLength(0);
        touch.controller.destroy();
        vi.useRealTimers();
    });

    it("cancels fallback mouse pointercancel and ignores trailing mouseup", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-pointercancel");
        const node = {};
        let selected = false;
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => selected
            ? { isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }
            : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
        dispatchFallbackPointer(doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        selected = true;
        dispatchFallbackPointer(doc, "pointercancel", {
            pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        doc.dispatchEvent(new MouseEvent("mouseup", { clientX: 10, clientY: 20 }));
        dispatchFallbackPointer(doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(200);
        const selectionMessages = postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");
        expect(selectionMessages).toHaveLength(0);
        controller.destroy();
        vi.useRealTimers();
    });

    it("commits fallback keyboard selection once after Shift release debounce", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-keyboard");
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
        const selectionMessages = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");
        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(500);
        expect(selectionMessages()).toHaveLength(0);
        dispatchFallbackKey(doc, "keyup", "ArrowRight", { shiftKey: true });
        vi.advanceTimersByTime(500);
        expect(selectionMessages()).toHaveLength(0);
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        vi.advanceTimersByTime(100);
        expect(selectionMessages()).toHaveLength(0);
        vi.advanceTimersByTime(120);
        expect(selectionMessages()).toHaveLength(1);
        vi.advanceTimersByTime(500);
        expect(selectionMessages()).toHaveLength(1);
        controller.destroy();
        vi.useRealTimers();
    });

    it("posts fallback drag-confirmed on keyboard selection changes but not plain keyup", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-keyboard-drag-confirmed");
        const node = {};
        let text = "hello";
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => text
            ? {
                isCollapsed: false,
                rangeCount: 1,
                toString: () => text,
                getRangeAt: () => ({
                    startContainer: node,
                    startOffset: 0,
                    endContainer: node,
                    endOffset: text.length,
                    getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
                }),
            }
            : {
                isCollapsed: true,
                rangeCount: 0,
                toString: () => "",
                getRangeAt: () => ({
                    startContainer: node,
                    startOffset: 0,
                    endContainer: node,
                    endOffset: 0,
                    getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
                }),
            });
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        const dragMessages = () => messages().filter((data) => data?.type === "foliate-selection-drag-confirmed");
        const selectionMessages = () => messages().filter((data) => data?.type === "foliate-selection");
        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        expect(dragMessages()).toHaveLength(0);
        doc.dispatchEvent(new Event("selectionchange"));
        expect(dragMessages()).toHaveLength(1);
        doc.dispatchEvent(new Event("selectionchange"));
        expect(dragMessages()).toHaveLength(1);
        dispatchFallbackKey(doc, "keyup", "ArrowRight", { shiftKey: true });
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        expect(dragMessages()).toHaveLength(1);
        vi.advanceTimersByTime(200);
        expect(selectionMessages()).toHaveLength(1);
        expect(dragMessages()).toHaveLength(1);

        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        text = "hello world";
        doc.dispatchEvent(new Event("selectionchange"));
        expect(dragMessages()).toHaveLength(2);
        expect(messages().every((data) => data?.type !== "foliate-selection-drag-confirmed" || data.sectionIndex === 0)).toBe(true);
        controller.destroy();
        vi.useRealTimers();
    });

    it("starts a fresh fallback keyboard interaction for each same-identity gesture", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-keyboard-repeat-gesture");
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
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        const count = (type: string) => messages().filter((data) => data?.type === type).length;
        const runGesture = () => {
            dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
            dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
            doc.dispatchEvent(new Event("selectionchange"));
            dispatchFallbackKey(doc, "keyup", "ArrowRight", { shiftKey: true });
            dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
            vi.advanceTimersByTime(200);
        };
        runGesture();
        expect(count("foliate-selection")).toBe(1);
        expect(count("foliate-selection-interaction-start")).toBe(1);
        expect(count("foliate-selection-drag-confirmed")).toBe(1);
        runGesture();
        expect(count("foliate-selection")).toBe(2);
        expect(count("foliate-selection-interaction-start")).toBe(2);
        expect(count("foliate-selection-drag-confirmed")).toBe(2);
        controller.destroy();
        vi.useRealTimers();
    });

    it("keeps one fallback keyboard interaction across Shift+Arrow auto-repeat keydowns", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-keyboard-repeat-key");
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
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        const count = (type: string) => messages().filter((data) => data?.type === type).length;
        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        expect(count("foliate-selection-interaction-start")).toBe(1);
        expect(count("foliate-selection-drag-confirmed")).toBe(1);
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        expect(count("foliate-selection-interaction-start")).toBe(1);
        expect(count("foliate-selection-drag-confirmed")).toBe(1);
        dispatchFallbackKey(doc, "keyup", "ArrowRight", { shiftKey: true });
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(count("foliate-selection")).toBe(1);
        expect(count("foliate-selection-interaction-start")).toBe(1);
        expect(count("foliate-selection-drag-confirmed")).toBe(1);
        controller.destroy();
        vi.useRealTimers();
    });

    it("cancels fallback keyboard commits on Escape", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-keyboard-escape");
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
        const selectionMessages = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");
        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        dispatchFallbackKey(doc, "keyup", "ArrowRight", { shiftKey: true });
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        vi.advanceTimersByTime(50);
        dispatchFallbackKey(doc, "keydown", "Escape");
        dispatchFallbackKey(doc, "keyup", "Escape");
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(500);
        expect(selectionMessages()).toHaveLength(0);
        controller.destroy();
        vi.useRealTimers();
    });

    it("clears pending fallback keyboard state on blur and pagehide", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-keyboard-blur");
        const node = {};
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const { controller, postMessage, fireWin } = runFallbackSelectionScript(doc, () => ({
            isCollapsed: false,
            rangeCount: 1,
            toString: () => "hello",
            getRangeAt: () => range,
        }));
        const selectionMessages = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");
        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        vi.advanceTimersByTime(50);
        fireWin("blur");
        vi.advanceTimersByTime(500);
        expect(selectionMessages()).toHaveLength(0);

        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        vi.advanceTimersByTime(50);
        fireWin("pagehide");
        vi.advanceTimersByTime(500);
        expect(selectionMessages()).toHaveLength(0);
        controller.destroy();
        vi.useRealTimers();
    });

    it("posts foliate-selection-cleared once when the fallback selection collapses", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-clear");
        const node = {};
        let selected = true;
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => selected
            ? { isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }
            : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        const cleared = () => messages().filter((data) => data?.type === "foliate-selection-cleared");
        dispatchFallbackPointer(doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        dispatchFallbackPointer(doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        vi.advanceTimersByTime(420);
        expect(messages().filter((data) => data?.type === "foliate-selection")).toHaveLength(1);
        selected = false;
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(20);
        expect(cleared()).toHaveLength(1);
        expect(cleared()[0]).toMatchObject({ type: "foliate-selection-cleared", sectionIndex: 0 });
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(20);
        expect(cleared()).toHaveLength(1);
        controller.destroy();
        vi.useRealTimers();
    });

    it("posts fallback selection with a safe rect when range measurement throws", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-safe-rect");
        const node = {};
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => {
                throw new Error("detached range");
            },
        };
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => ({
            isCollapsed: false,
            rangeCount: 1,
            toString: () => "hello",
            getRangeAt: () => range,
        }));
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(20);
        const selection = postMessage.mock.calls
            .map(([data]: any[]) => data)
            .find((data) => data?.type === "foliate-selection");
        expect(selection).toMatchObject({
            type: "foliate-selection",
            sectionIndex: 0,
            text: "hello",
            clientX: 0,
            clientY: 0,
            rect: { left: 0, top: 0, width: 0, height: 0 },
        });
        controller.destroy();
        vi.useRealTimers();
    });

    it("keeps an active drag when owner blur only moves focus into the section iframe", () => {
        const h = makeSelectionControllerHarness();
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => true });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.ownerDoc.activeElement = h.iframe;
        h.ownerDoc.hasFocus = () => true;
        h.fireOwnerWin("blur", {});
        h.fireOwnerDoc("blur", {});
        h.fireWin("focus", {});
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });

        const realBlur = makeSelectionControllerHarness();
        realBlur.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        realBlur.setSelection("hello");
        realBlur.ownerDoc.activeElement = {};
        realBlur.fireOwnerWin("blur", {});
        realBlur.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(realBlur.callback).not.toHaveBeenCalled();

        const unfocused = makeSelectionControllerHarness();
        unfocused.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        unfocused.setSelection("hello");
        unfocused.ownerDoc.activeElement = unfocused.iframe;
        unfocused.ownerDoc.hasFocus = () => false;
        unfocused.fireOwnerWin("blur", {});
        unfocused.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(unfocused.callback).not.toHaveBeenCalled();
    });

    it("keeps an active drag when parent blur moves focus into a shadow-hosted iframe", () => {
        const h = makeSelectionControllerHarness();
        const innerHost = { id: "foliate-paginator" } as unknown as Element;
        const outerHost = { id: "foliate-view" } as unknown as Element;
        Object.defineProperty(h.iframe, "getRootNode", {
            configurable: true,
            value: () => ({ host: innerHost }),
        });
        Object.defineProperty(innerHost, "getRootNode", {
            configurable: true,
            value: () => ({ host: outerHost }),
        });
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => false });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("shadow hello");
        h.ownerDoc.activeElement = outerHost;
        h.ownerDoc.hasFocus = () => true;
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireOwnerDoc("blur", { target: h.ownerDoc });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "shadow hello" });
    });

    it("cancels owner blur when active element is outside the iframe shadow chain", () => {
        const h = makeSelectionControllerHarness();
        Object.defineProperty(h.iframe, "getRootNode", {
            configurable: true,
            value: () => ({ host: { id: "inner-host" } }),
        });
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => false });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("outside chain");
        h.ownerDoc.activeElement = { id: "unrelated" };
        h.ownerDoc.hasFocus = () => true;
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
    });

    it("keeps an active drag when only the section iframe reports focus", () => {
        const h = makeSelectionControllerHarness();
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => true });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("iframe focused");
        h.ownerDoc.activeElement = h.iframe;
        h.ownerDoc.hasFocus = () => false;
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "iframe focused" });
    });

    it("cancels owner blur while the reader document is hidden even with activeElement on the iframe", () => {
        const h = makeSelectionControllerHarness();
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => true });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hidden blur");
        h.ownerDoc.activeElement = h.iframe;
        h.ownerDoc.hasFocus = () => true;
        h.ownerDoc.visibilityState = "hidden";
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
    });

    it("cancels visible real deactivation with stale composed focus and accepts the next gesture", () => {
        const h = makeSelectionControllerHarness();
        const shadowHost = { id: "stale-host" } as unknown as Element;
        Object.defineProperty(h.iframe, "getRootNode", {
            configurable: true,
            value: () => ({ host: shadowHost }),
        });
        Object.defineProperty(h.doc, "hasFocus", { configurable: true, value: () => false });
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("stale");
        h.ownerDoc.activeElement = shadowHost;
        h.ownerDoc.hasFocus = () => false;
        h.fireOwnerWin("blur", { target: h.ownerDoc.defaultView });
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("next");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "next" });
    });

    it("ignores descendant element blur targets when deciding owner deactivation", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        const button = document.createElement("button");
        h.ownerDoc.activeElement = button;
        h.fireOwnerDoc("blur", { target: button });
        h.fireOwnerWin("blur", { target: button });
        h.ownerDoc.activeElement = h.iframe;
        h.ownerDoc.hasFocus = () => true;
        h.fireWin("focus", {});
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        h.fireWin("mouseup", { clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });

        const docBlur = makeSelectionControllerHarness();
        docBlur.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        docBlur.setSelection("hello");
        docBlur.ownerDoc.activeElement = {};
        docBlur.fireOwnerDoc("blur", { target: docBlur.ownerDoc });
        docBlur.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(docBlur.callback).not.toHaveBeenCalled();

        const windowBlur = makeSelectionControllerHarness();
        windowBlur.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        windowBlur.setSelection("hello");
        windowBlur.ownerDoc.activeElement = windowBlur.iframe;
        windowBlur.ownerDoc.hasFocus = () => false;
        windowBlur.fireOwnerWin("blur", { target: windowBlur.ownerWin });
        windowBlur.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(windowBlur.callback).not.toHaveBeenCalled();
    });

    it("defers selectionchange after a click release until the click settle expires", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        h.setSelection("hello world");
        vi.advanceTimersByTime(20);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(400);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello world" });

        const nextClick = makeSelectionControllerHarness();
        nextClick.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        nextClick.setSelection("first");
        nextClick.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        nextClick.fireWin("mouseup", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(100);
        nextClick.setSelection("first word");
        vi.advanceTimersByTime(100);
        nextClick.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        nextClick.setSelection("second");
        nextClick.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        nextClick.fireWin("mouseup", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(nextClick.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(320);
        expect(nextClick.callback).toHaveBeenCalledTimes(1);
        expect(nextClick.callback.mock.calls[0][0]).toMatchObject({ text: "second" });
    });

    it("defers multi-click selection commits and commits only the final selection once", () => {
        const h = makeSelectionControllerHarness();
        const click = (text: string) => {
            h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
            h.setSelection(text);
            h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
            h.fireWin("mouseup", { clientX: 10, clientY: 20 });
        };
        click("hello");
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        click("hello world");
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        click("hello world!");
        vi.advanceTimersByTime(399);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello world!" });

        const double = makeSelectionControllerHarness();
        const doubleClick = (text: string) => {
            double.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
            double.setSelection(text);
            double.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
            double.fireWin("mouseup", { clientX: 10, clientY: 20 });
        };
        doubleClick("first");
        vi.advanceTimersByTime(120);
        doubleClick("second");
        vi.advanceTimersByTime(420);
        expect(double.callback).toHaveBeenCalledTimes(1);
        expect(double.callback.mock.calls[0][0]).toMatchObject({ text: "second" });
    });

    it("prunes listeners for sections removed from renderer contents", () => {
        const h = makeTwoSectionHarness();
        expect(h.first.docListenerCount()).toBeGreaterThan(0);
        expect(h.first.winListenerCount()).toBeGreaterThan(0);
        const ownerBefore = h.ownerListenerCount();
        const ownerWinBefore = h.ownerWinListenerCount();
        const ownerDocBefore = h.ownerDocListenerCount();
        const cleanupBefore = (h.controller as any).attachedCleanups.size;
        expect(cleanupBefore).toBeGreaterThan(0);

        h.contents.splice(0, 1);
        h.controller.setupIframeSelectionListener(h.callback);

        expect(h.first.docListenerCount()).toBe(0);
        expect(h.first.winListenerCount()).toBe(0);
        expect(h.ownerWinListenerCount()).toBe(ownerWinBefore - 4);
        expect(h.ownerDocListenerCount()).toBe(ownerDocBefore - 5);
        expect(h.ownerListenerCount()).toBe(ownerBefore - 9);
        expect(h.second.docListenerCount()).toBeGreaterThan(0);
        expect(h.second.winListenerCount()).toBeGreaterThan(0);
        const cleanupAfterFirstPrune = (h.controller as any).attachedCleanups.size;
        expect(cleanupAfterFirstPrune).toBeGreaterThan(0);
        expect(cleanupAfterFirstPrune).toBeLessThan(cleanupBefore);

        h.second.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.second.setSelection("hello");
        h.second.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ sectionIndex: 1, cfi: "cfi-1", text: "hello" });

        h.contents.splice(0, 1);
        h.controller.setupIframeSelectionListener(h.callback);
        expect((h.controller as any).attachedCleanups.size).toBe(0);
        expect((h.controller as any).sectionCleanups.size).toBe(0);
        expect(h.ownerListenerCount()).toBe(0);
        expect(h.second.docListenerCount()).toBe(0);
        expect(h.second.winListenerCount()).toBe(0);

        h.controller.destroy();
        expect(h.ownerListenerCount()).toBe(0);
        expect(h.second.docListenerCount()).toBe(0);
        expect(h.second.winListenerCount()).toBe(0);
    });

    it("returns live selection only for the requested section index", () => {
        const staleDoc = document.implementation.createHTMLDocument("stale");
        const liveDoc = document.implementation.createHTMLDocument("live");
        const staleRange = { getBoundingClientRect: () => new DOMRect(0, 0, 10, 10) };
        const liveRange = { getBoundingClientRect: () => new DOMRect(20, 20, 10, 10) };
        Object.defineProperty(staleDoc, "getSelection", {
            configurable: true,
            value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "old", getRangeAt: () => staleRange }),
        });
        Object.defineProperty(liveDoc, "getSelection", {
            configurable: true,
            value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "new", getRangeAt: () => liveRange }),
        });
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc: staleDoc }, { index: 2, doc: liveDoc }] } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: (index) => `cfi-${index}`,
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        expect(controller.getSelectionFromDocument(2)).toMatchObject({
            text: "new",
            cfi: "cfi-2",
            sectionIndex: 2,
            range: liveRange,
        });
        expect(controller.getSelectionFromDocument(0)).toMatchObject({ text: "old", sectionIndex: 0 });
        expect(controller.getSelectionFromDocument()).toMatchObject({ text: "old", sectionIndex: 0 });
        expect(controller.getSelectionFromDocument(1)).toBeNull();
        expect(controller.getSelectionFromDocument(-1)).toBeNull();
        controller.destroy();
    });

    it("does not commit on touch pointerup before touch settle", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "touch", pointerId: 7, clientX: 10, clientY: 20 });
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "touch", pointerId: 7, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(100);
        expect(h.callback).not.toHaveBeenCalled();
        h.fireWin("touchend", { changedTouches: [{ clientX: 40, clientY: 20 }] });
        vi.advanceTimersByTime(300);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });
    });

    it("starts a new touch handle-drag interaction on first change even when selection returns", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.setSelection("hello");
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(300);
        expect(h.callback).toHaveBeenCalledTimes(1);
        const startsAfterA = h.onSelectionInteractionStart.mock.calls.length;
        h.setSelection("hello world");
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(startsAfterA + 1);
        h.setSelection("hello");
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(startsAfterA + 1);
        vi.advanceTimersByTime(100);
        expect(h.callback).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(200);
        expect(h.callback).toHaveBeenCalledTimes(2);
        expect(h.callback.mock.calls[1][0]).toMatchObject({ text: "hello" });
    });

    it("preserves an active mouse drag across same-section selection changes until release", () => {
        const h = makeSelectionControllerHarness();
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelection("hello");
        vi.advanceTimersByTime(200);
        expect(h.callback).not.toHaveBeenCalled();
        h.fireWin("pointermove", { pointerType: "mouse", pointerId: 1, clientX: 25, clientY: 20 });
        h.setSelection("hello world");
        vi.advanceTimersByTime(200);
        expect(h.callback).not.toHaveBeenCalled();
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 25, clientY: 20 });
        h.fireWin("mouseup", { clientX: 25, clientY: 20 });
        vi.advanceTimersByTime(20);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello world" });
    });

    it("defers fallback click-release commits across multi-clicks", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-multiclick");
        const node = {};
        let text = "hello";
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => ({
            isCollapsed: false,
            rangeCount: 1,
            toString: () => text,
            getRangeAt: () => ({
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: text.length,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            }),
        }));
        const selections = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");
        const click = (next: string) => {
            text = next;
            dispatchFallbackPointer(doc, "pointerdown", {
                isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
            });
            doc.dispatchEvent(new Event("selectionchange"));
            dispatchFallbackPointer(doc, "pointerup", {
                isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
            });
            doc.dispatchEvent(new MouseEvent("mouseup", { clientX: 10, clientY: 20 }));
        };
        click("hello");
        vi.advanceTimersByTime(100);
        expect(selections()).toHaveLength(0);
        click("hello world");
        vi.advanceTimersByTime(100);
        expect(selections()).toHaveLength(0);
        click("hello world!");
        vi.advanceTimersByTime(399);
        expect(selections()).toHaveLength(0);
        vi.advanceTimersByTime(20);
        expect(selections()).toHaveLength(1);
        expect(selections()[0]).toMatchObject({ type: "foliate-selection", text: "hello world!" });
        controller.destroy();
        vi.useRealTimers();
    });

    it("uses fallback touch settle after cancel when selection appears past the probe window", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-late-cancel");
        const node = {};
        let text = "";
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => text
            ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
            : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        dispatchFallbackTouch(doc, "touchstart", { clientX: 10, clientY: 20 });
        doc.dispatchEvent(new Event("touchcancel"));
        vi.advanceTimersByTime(120);
        text = "late";
        doc.dispatchEvent(new Event("selectionchange"));
        expect(messages()).toContainEqual(expect.objectContaining({
            type: "foliate-selection-interaction-start",
            sectionIndex: 0,
        }));
        vi.advanceTimersByTime(100);
        expect(messages().filter((data) => data?.type === "foliate-selection")).toHaveLength(0);
        vi.advanceTimersByTime(200);
        expect(messages().filter((data) => data?.type === "foliate-selection")).toHaveLength(1);
        controller.destroy();
        vi.useRealTimers();
    });

    it("releases and cancels fallback pointers from parent window hooks", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const makeHarness = () => {
            const doc = document.implementation.createHTMLDocument("fallback-parent-hooks");
            const node = {};
            let text = "";
            const range = {
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: 5,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            };
            const harness = runFallbackSelectionScript(doc, () => text
                ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
            return {
                ...harness,
                doc,
                setText: (value: string) => { text = value; },
                selections: () => harness.postMessage.mock.calls
                    .map(([data]: any[]) => data)
                    .filter((data) => data?.type === "foliate-selection"),
            };
        };

        const release = makeHarness();
        release.setText("outside");
        dispatchFallbackPointer(release.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        release.doc.dispatchEvent(new Event("selectionchange"));
        release.fireParentWin("pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(20);
        expect(release.selections()).toHaveLength(1);
        expect(release.selections()[0]).toMatchObject({ text: "outside" });
        release.controller.destroy();

        const hidden = makeHarness();
        hidden.setText("hidden");
        dispatchFallbackPointer(hidden.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        hidden.parentDocument.visibilityState = "hidden";
        hidden.fireParentDoc("visibilitychange");
        dispatchFallbackPointer(hidden.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(hidden.selections()).toHaveLength(0);
        hidden.controller.destroy();
        vi.useRealTimers();
    });

    it("defers fallback selectionchange after click pointerup until the click settle expires", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-click-selectionchange");
        const node = {};
        let text = "hello";
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => ({
            isCollapsed: false,
            rangeCount: 1,
            toString: () => text,
            getRangeAt: () => ({
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: text.length,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            }),
        }));
        const selections = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");
        dispatchFallbackPointer(doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        doc.dispatchEvent(new Event("selectionchange"));
        dispatchFallbackPointer(doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        doc.dispatchEvent(new MouseEvent("mouseup", { clientX: 10, clientY: 20 }));
        text = "hello world";
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(20);
        expect(selections()).toHaveLength(0);
        vi.advanceTimersByTime(400);
        expect(selections()).toHaveLength(1);
        expect(selections()[0]).toMatchObject({ type: "foliate-selection", text: "hello world" });
        controller.destroy();
        vi.useRealTimers();
    });

    it("ignores fallback parent blur when focus moves into the iframe but cancels on real blur", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const makeHarness = () => {
            const doc = document.implementation.createHTMLDocument("fallback-parent-blur");
            Object.defineProperty(doc, "hasFocus", { configurable: true, value: () => true });
            const node = {};
            let text = "";
            const range = {
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: 5,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            };
            const harness = runFallbackSelectionScript(doc, () => text
                ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
            return {
                ...harness,
                doc,
                setText: (value: string) => { text = value; },
                selections: () => harness.postMessage.mock.calls
                    .map(([data]: any[]) => data)
                    .filter((data) => data?.type === "foliate-selection"),
            };
        };

        const focused = makeHarness();
        focused.setText("focused");
        dispatchFallbackPointer(focused.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        const button = document.createElement("button");
        focused.parentDocument.activeElement = button;
        focused.fireParentWin("blur", { target: button });
        focused.parentDocument.activeElement = focused.frame;
        focused.parentDocument.hasFocus = () => true;
        focused.fireParentWin("blur");
        dispatchFallbackPointer(focused.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(20);
        expect(focused.selections()).toHaveLength(1);
        expect(focused.selections()[0]).toMatchObject({ text: "focused" });
        focused.controller.destroy();

        const real = makeHarness();
        Object.defineProperty(real.doc, "hasFocus", { configurable: true, value: () => false });
        real.parentDocument.hasFocus = () => false;
        real.setText("real");
        dispatchFallbackPointer(real.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        real.parentDocument.activeElement = {};
        real.fireParentWin("blur", { target: real.parentWindow });
        dispatchFallbackPointer(real.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(real.selections()).toHaveLength(0);
        real.controller.destroy();
        vi.useRealTimers();
    });

    it("keeps fallback drag across shadow-host focus transfer and missing frameElement", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const makeHarness = (docHasFocus: boolean, parentHasFocus: boolean) => {
            const doc = document.implementation.createHTMLDocument("fallback-focus-transfer");
            Object.defineProperty(doc, "hasFocus", { configurable: true, value: () => docHasFocus });
            const node = {};
            let text = "";
            const range = {
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: 5,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            };
            const harness = runFallbackSelectionScript(doc, () => text
                ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
            harness.parentDocument.hasFocus = () => parentHasFocus;
            return {
                ...harness,
                doc,
                setText: (value: string) => { text = value; },
                selections: () => harness.postMessage.mock.calls
                    .map(([data]: any[]) => data)
                    .filter((data) => data?.type === "foliate-selection"),
            };
        };

        const shadow = makeHarness(false, true);
        shadow.setText("shadow");
        const shadowHost = { id: "shadow-host" } as unknown as Element;
        shadow.parentDocument.activeElement = shadowHost;
        (shadow.frame as any).getRootNode = () => ({ host: shadowHost });
        dispatchFallbackPointer(shadow.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        shadow.fireParentWin("blur", { target: shadow.parentWindow });
        dispatchFallbackPointer(shadow.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(20);
        expect(shadow.selections()).toHaveLength(1);
        expect(shadow.selections()[0]).toMatchObject({ text: "shadow" });
        shadow.controller.destroy();

        const missingFrame = makeHarness(true, false);
        missingFrame.setText("missing-frame");
        missingFrame.win.frameElement = undefined;
        dispatchFallbackPointer(missingFrame.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        missingFrame.fireParentWin("blur", { target: missingFrame.parentWindow });
        dispatchFallbackPointer(missingFrame.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(20);
        expect(missingFrame.selections()).toHaveLength(1);
        expect(missingFrame.selections()[0]).toMatchObject({ text: "missing-frame" });
        missingFrame.controller.destroy();
        vi.useRealTimers();
    });

    it("cancels fallback drag on hidden owner blur, stale deactivation, and parentDocument blur", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const makeHarness = (docHasFocus: boolean, parentHasFocus: boolean) => {
            const doc = document.implementation.createHTMLDocument("fallback-focus-cancel");
            Object.defineProperty(doc, "hasFocus", { configurable: true, value: () => docHasFocus });
            const node = {};
            let text = "";
            const range = {
                startContainer: node,
                startOffset: 0,
                endContainer: node,
                endOffset: 5,
                getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
            };
            const harness = runFallbackSelectionScript(doc, () => text
                ? { isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => range }
                : { isCollapsed: true, rangeCount: 0, toString: () => "", getRangeAt: () => range });
            harness.parentDocument.hasFocus = () => parentHasFocus;
            return {
                ...harness,
                doc,
                setText: (value: string) => { text = value; },
                selections: () => harness.postMessage.mock.calls
                    .map(([data]: any[]) => data)
                    .filter((data) => data?.type === "foliate-selection"),
            };
        };

        const hidden = makeHarness(true, true);
        hidden.setText("hidden");
        hidden.parentDocument.activeElement = hidden.frame;
        hidden.parentDocument.visibilityState = "hidden";
        dispatchFallbackPointer(hidden.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        hidden.fireParentWin("blur", { target: hidden.parentWindow });
        dispatchFallbackPointer(hidden.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(hidden.selections()).toHaveLength(0);
        hidden.controller.destroy();

        const stale = makeHarness(false, false);
        stale.setText("stale");
        const shadowHost = { id: "stale-host" } as unknown as Element;
        stale.parentDocument.activeElement = shadowHost;
        (stale.frame as any).getRootNode = () => ({ host: shadowHost });
        dispatchFallbackPointer(stale.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        stale.fireParentWin("blur", { target: stale.parentWindow });
        dispatchFallbackPointer(stale.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(stale.selections()).toHaveLength(0);
        stale.controller.destroy();

        const docBlur = makeHarness(false, false);
        docBlur.setText("doc-blur");
        docBlur.parentDocument.activeElement = {};
        dispatchFallbackPointer(docBlur.doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        docBlur.fireParentDoc("blur", { target: docBlur.parentDocument });
        dispatchFallbackPointer(docBlur.doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        vi.advanceTimersByTime(100);
        expect(docBlur.selections()).toHaveLength(0);
        docBlur.controller.destroy();
        vi.useRealTimers();
    });

    function makeExternalHarness(text = "hello world") {
        const h = makeSelectionControllerHarness();
        const p = h.doc.createElement("p");
        p.textContent = text;
        h.doc.body.append(p);
        const textNode = p.firstChild as Text;
        (h.doc as any).caretRangeFromPoint = vi.fn((x: number) => {
            const range = h.doc.createRange();
            range.setStart(textNode, x < 50 ? 0 : 5);
            range.collapse(true);
            return range;
        });
        h.controller.setupIframeSelectionListener(h.callback);
        return { ...h, p, textNode };
    }

    it("owns an external reflow selection, confirms drag, defers commit, and suppresses iframe auto-capture", () => {
        const navLock = vi.fn();
        const h = makeSelectionControllerHarness({ setSelectionNavLockUntil: navLock });
        const p = h.doc.createElement("p");
        p.textContent = "hello world";
        h.doc.body.append(p);
        const text = p.firstChild as Text;
        (h.doc as any).caretRangeFromPoint = vi.fn((x: number) => {
            const range = h.doc.createRange();
            range.setStart(text, x < 50 ? 0 : 5);
            range.collapse(true);
            return range;
        });
        h.controller.setupIframeSelectionListener(h.callback);
        const selection = h.doc.getSelection() as any;

        expect(h.controller.beginExternalSelection({ pointerType: "mouse", pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10 })).toBe(true);
        expect(h.onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(selection.setBaseAndExtent).toHaveBeenCalledWith(text, 0, text, 0);
        expect(h.onSelectionDragConfirmed).not.toHaveBeenCalled();

        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        expect(selection.setBaseAndExtent).toHaveBeenLastCalledWith(text, 0, text, 5);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 120, y: 10 })).toBe(true);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);

        // An iframe selectionchange during the external gesture must not schedule auto-capture.
        h.setSelection("hello");
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();
        expect(h.controller.updateExternalSelection({
            doc: document.implementation.createHTMLDocument("other"),
            x: 100,
            y: 10,
        })).toBe(false);

        const beforeEnd = Date.now();
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY - 1);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({
            sectionIndex: 0,
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "hello",
            viewScale: 2,
        });
        expect(selection.setBaseAndExtent).toHaveBeenLastCalledWith(text, 0, text, 5);
        expect(navLock).toHaveBeenCalledTimes(1);
        expect(navLock.mock.calls[0][0]).toBeGreaterThanOrEqual(beforeEnd + 2000);

        // A second end without begin does not commit again.
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        vi.advanceTimersByTime(500);
        expect(h.callback).toHaveBeenCalledTimes(1);

        // A fresh external gesture recommits the same selection identity.
        expect(h.controller.beginExternalSelection({ pointerType: "mouse", pointerId: 2, doc: h.doc, sectionIndex: 0, x: 10, y: 10 })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 1);
        expect(h.callback).toHaveBeenCalledTimes(2);
        h.controller.destroy();
    });

    it("uses click settle for non-drag releases and touch settle for touch selections", () => {
        const mouse = makeExternalHarness();
        (mouse.doc as any).caretRangeFromPoint = vi.fn((x: number) => {
            const range = mouse.doc.createRange();
            range.setStart(mouse.textNode, x < 15 ? 0 : x < 25 ? 2 : 5);
            range.collapse(true);
            return range;
        });
        expect(mouse.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: mouse.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(mouse.controller.updateExternalSelection({ doc: mouse.doc, x: 20, y: 10 })).toBe(true);
        expect(mouse.onSelectionDragConfirmed).not.toHaveBeenCalled();
        mouse.controller.endExternalSelection({ pointerType: "mouse", doc: mouse.doc, x: 20, y: 10 });
        vi.advanceTimersByTime(399);
        expect(mouse.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(mouse.callback).toHaveBeenCalledTimes(1);
        expect(mouse.callback.mock.calls[0][0]).toMatchObject({ text: "he" });
        mouse.controller.destroy();

        const touch = makeExternalHarness();
        (touch.doc as any).caretRangeFromPoint = vi.fn((x: number) => {
            const range = touch.doc.createRange();
            range.setStart(touch.textNode, x < 15 ? 0 : x < 25 ? 2 : 5);
            range.collapse(true);
            return range;
        });
        expect(touch.controller.beginExternalSelection({
            pointerId: 2, doc: touch.doc, sectionIndex: 0, x: 10, y: 10, pointerType: "touch",
        })).toBe(true);
        expect(touch.controller.updateExternalSelection({ doc: touch.doc, x: 100, y: 10 })).toBe(true);
        expect(touch.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        touch.controller.endExternalSelection({ doc: touch.doc, x: 100, y: 10, pointerType: "touch" });
        vi.advanceTimersByTime(SELECTION_TOUCH_SETTLE_DELAY - 1);
        expect(touch.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(touch.callback).toHaveBeenCalledTimes(1);
        expect(touch.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });
        touch.controller.destroy();
    });

    it("resolves final end coordinates and confirms drag once at release", () => {
        const h = makeExternalHarness();
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.onSelectionDragConfirmed).not.toHaveBeenCalled();
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY - 1);
        expect(h.callback).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });
        h.controller.destroy();
    });

    it("collapses stale selections on begin and notifies cleared on tap or collapsed end", () => {
        const h = makeExternalHarness();
        h.setSelectionValue("stale");
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
        expect(h.doc.getSelection()?.isCollapsed).toBe(true);
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 10, y: 10 });
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
        h.controller.destroy();

        const collapsed = makeExternalHarness();
        expect(collapsed.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: collapsed.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(collapsed.onSelectionCleared).not.toHaveBeenCalled();
        expect(collapsed.controller.updateExternalSelection({ doc: collapsed.doc, x: 100, y: 10 })).toBe(true);
        expect(collapsed.doc.getSelection()?.isCollapsed).toBe(false);
        collapsed.controller.endExternalSelection({ pointerType: "mouse", doc: collapsed.doc, x: 10, y: 10 });
        vi.advanceTimersByTime(500);
        expect(collapsed.callback).not.toHaveBeenCalled();
        expect(collapsed.onSelectionCleared).toHaveBeenCalledTimes(1);
        collapsed.controller.destroy();

        const stubborn = makeExternalHarness();
        stubborn.setSelectionValue("stale");
        const selection = stubborn.doc.getSelection() as any;
        selection.setBaseAndExtent.mockImplementation(() => {});
        selection.removeAllRanges.mockImplementation(() => {});
        expect(stubborn.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: stubborn.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(stubborn.onSelectionCleared).toHaveBeenCalledTimes(1);
        stubborn.controller.endExternalSelection({ pointerType: "mouse", doc: stubborn.doc, x: 10, y: 10 });
        vi.advanceTimersByTime(500);
        expect(stubborn.callback).not.toHaveBeenCalled();
        stubborn.controller.destroy();
    });

    it("records committed identity before releasing suppression so queued selectionchange cannot duplicate", () => {
        const h = makeExternalHarness();
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        // Queued selectionchange delivered in the same task after end.
        h.setSelection("hello");
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY);
        expect(h.callback).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(1);
        // Delivered after suppression release: shared identity map dedups it.
        h.setSelection("hello");
        vi.advanceTimersByTime(500);
        expect(h.callback).toHaveBeenCalledTimes(1);
        h.controller.destroy();
    });

    it("cancels without commit, blocks queued partial selectionchange, and allows a later gesture to commit", () => {
        const h = makeExternalHarness();
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        expect(h.onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        h.controller.cancelExternalSelection();
        expect(h.onSelectionCleared).toHaveBeenCalledTimes(1);
        h.setSelection("hello");
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();
        h.fireDoc("selectionchange");
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();

        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 2, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 1);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "hello" });
        h.controller.destroy();
    });

    it("cancels pending external commit timers", () => {
        const h = makeExternalHarness();
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        h.controller.cancelExternalSelection();
        vi.advanceTimersByTime(1000);
        expect(h.callback).not.toHaveBeenCalled();
        h.controller.destroy();
    });

    it("validates external starts, doc ownership, and callback overrides", () => {
        const h = makeExternalHarness();
        const empty = document.implementation.createHTMLDocument("empty");
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: empty, sectionIndex: 0, x: 10, y: 10,
        })).toBe(false);
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: Number.NaN, y: 10,
        })).toBe(false);
        expect(h.controller.beginExternalSelection({
            pointerType: "stylus" as any,
            pointerId: 1,
            doc: h.doc,
            sectionIndex: 0,
            x: 10,
            y: 10,
        })).toBe(false);
        expect(h.onSelectionInteractionStart).not.toHaveBeenCalled();

        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 2, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        const other = document.implementation.createHTMLDocument("other");
        h.controller.endExternalSelection({ pointerType: "mouse", doc: other, x: 100, y: 10 });
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();

        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 3, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        const override = vi.fn();
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10, callback: override });
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 1);
        expect(override).toHaveBeenCalledTimes(1);
        expect(h.callback).not.toHaveBeenCalled();
        h.controller.destroy();
    });

    it("does not suppress non-gesture selectionchange in another section during an external gesture", () => {
        const h = makeTwoSectionHarness();
        const p = h.first.doc.createElement("p");
        p.textContent = "hello";
        h.first.doc.body.append(p);
        const text = p.firstChild as Text;
        (h.first.doc as any).caretRangeFromPoint = vi.fn(() => {
            const range = h.first.doc.createRange();
            range.setStart(text, 0);
            range.collapse(true);
            return range;
        });
        const firstSelection = h.first.doc.getSelection() as any;
        firstSelection.setBaseAndExtent = vi.fn();
        firstSelection.removeAllRanges = vi.fn();
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.first.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        h.second.setSelection("other section");
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 1);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({
            sectionIndex: 1,
            cfi: "cfi-1",
            text: "other section",
        });
        h.controller.cancelExternalSelection();
        vi.advanceTimersByTime(1);
        h.controller.destroy();
    });

    it("shares committed selection identity across external and fallback postMessage paths", () => {
        const h = makeExternalHarness();
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 1);
        expect(h.callback).toHaveBeenCalledTimes(1);

        const postSelection = () => window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: {
                type: "foliate-selection",
                sectionIndex: 0,
                text: "hello",
                clientX: 20,
                clientY: 30,
                rect: { left: 10, top: 15, width: 40, height: 18 },
            },
        }));
        postSelection();
        expect(h.callback).toHaveBeenCalledTimes(1);
        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection-interaction-start", sectionIndex: 0 },
        }));
        postSelection();
        expect(h.callback).toHaveBeenCalledTimes(2);
        h.controller.destroy();
    });

    it("clears external gesture state and pending timers on destroy", () => {
        const h = makeExternalHarness();
        expect(h.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: h.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(h.controller.updateExternalSelection({ doc: h.doc, x: 100, y: 10 })).toBe(true);
        h.controller.destroy();
        h.controller.endExternalSelection({ pointerType: "mouse", doc: h.doc, x: 100, y: 10 });
        h.setSelection("hello");
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();

        const pending = makeExternalHarness();
        expect(pending.controller.beginExternalSelection({ pointerType: "mouse",
            pointerId: 1, doc: pending.doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(pending.controller.updateExternalSelection({ doc: pending.doc, x: 100, y: 10 })).toBe(true);
        pending.controller.endExternalSelection({ pointerType: "mouse", doc: pending.doc, x: 100, y: 10 });
        pending.controller.destroy();
        vi.advanceTimersByTime(1000);
        expect(pending.callback).not.toHaveBeenCalled();
    });

    it("owns an external gesture on a fallback document through the controller API", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-external-controller");
        const p = doc.createElement("p");
        p.textContent = "hello world";
        doc.body.append(p);
        const textNode = p.firstChild as Text;
        (doc as any).caretRangeFromPoint = vi.fn((x: number) => {
            const range = doc.createRange();
            range.setStart(textNode, x < 50 ? 0 : 5);
            range.collapse(true);
            return range;
        });
        let collapsed = true;
        let selected = "";
        const range = {
            startContainer: textNode,
            startOffset: 0,
            endContainer: textNode,
            endOffset: 5,
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const selection: any = {
            get isCollapsed() {
                return collapsed;
            },
            get rangeCount() {
                return collapsed ? 0 : 1;
            },
            toString: () => collapsed ? "" : selected,
            getRangeAt: () => range,
            setBaseAndExtent: vi.fn((baseNode: Node, baseOffset: number, extentNode: Node, extentOffset: number) => {
                if (baseNode === textNode && extentNode === textNode) {
                    const start = Math.min(baseOffset, extentOffset);
                    const end = Math.max(baseOffset, extentOffset);
                    selected = textNode.data.slice(start, end);
                    collapsed = start === end;
                    return;
                }
                selected = baseOffset === extentOffset ? "" : "selected";
                collapsed = selected.length === 0;
            }),
            removeAllRanges: vi.fn(() => {
                collapsed = true;
                selected = "";
            }),
            addRange: vi.fn(),
        };
        const { controller, postMessage } = runFallbackSelectionScript(doc, () => selection);
        const selections = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");
        const callback = vi.fn();

        expect(controller.beginExternalSelection({
            pointerType: "mouse", pointerId: 1, doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(controller.updateExternalSelection({ doc, x: 100, y: 10 })).toBe(true);
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(100);
        expect(selections()).toHaveLength(0);

        controller.cancelExternalSelection();
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(500);
        expect(selections()).toHaveLength(0);

        expect(controller.beginExternalSelection({
            pointerType: "mouse", pointerId: 2, doc, sectionIndex: 0, x: 10, y: 10,
        })).toBe(true);
        expect(controller.updateExternalSelection({ doc, x: 100, y: 10 })).toBe(true);
        controller.endExternalSelection({ pointerType: "mouse", doc, x: 100, y: 10, callback });
        vi.advanceTimersByTime(500);
        expect(callback).toHaveBeenCalledTimes(1);
        expect(callback.mock.calls[0][0]).toMatchObject({ sectionIndex: 0, text: "hello" });
        expect(selections()).toHaveLength(0);
        controller.destroy();
        vi.useRealTimers();
    });

    it("suppresses injected fallback auto-capture while external selection owns the document", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-external-owner");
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
        const selections = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");

        doc.dispatchEvent(new Event("selectionchange"));
        (doc as any).__modu_external_selection_active = true;
        vi.advanceTimersByTime(100);
        expect(selections()).toHaveLength(0);

        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(100);
        expect(selections()).toHaveLength(0);

        (doc as any).__modu_external_selection_active = false;
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(20);
        expect(selections()).toHaveLength(1);
        controller.destroy();
        vi.useRealTimers();
    });

    it("gates attached iframe pointer and touch handlers in external reflow input mode while keeping keyboard selection", () => {
        vi.useFakeTimers();
        const h = makeSelectionControllerHarness();
        h.doc.documentElement.style.touchAction = "manipulation";
        h.doc.body.style.touchAction = "manipulation";
        h.controller.setExternalReflowInput(true);
        expect((h.doc as any).__modu_reflow_external_input).toBe(true);
        expect(h.doc.documentElement.getAttribute("data-modu-reflow-external-input")).toBe("true");
        expect(h.doc.documentElement.style.getPropertyValue("touch-action")).toBe("");
        expect(h.doc.body.style.getPropertyValue("touch-action")).toBe("");

        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20 });
        h.setSelectionValue("external pointer");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(500);
        expect(h.onSelectionInteractionStart).not.toHaveBeenCalled();
        expect(h.callback).not.toHaveBeenCalled();

        h.fireWin("touchstart", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        h.fireWin("touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
        vi.advanceTimersByTime(500);
        expect(h.callback).not.toHaveBeenCalled();

        // Keyboard selection remains functional in external input mode.
        h.fireDoc("keydown", { key: "Shift", shiftKey: true });
        h.fireDoc("keydown", { key: "ArrowRight", shiftKey: true });
        h.setSelection("keyboard selection");
        h.fireDoc("keyup", { key: "ArrowRight", shiftKey: true });
        h.fireDoc("keyup", { key: "Shift", shiftKey: false });
        vi.advanceTimersByTime(SELECTION_KEYBOARD_SETTLE_DELAY + 5);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "keyboard selection" });

        // Default iframe pointer behavior returns when external mode is disabled.
        h.callback.mockClear();
        h.controller.setExternalReflowInput(false);
        expect((h.doc as any).__modu_reflow_external_input).toBeUndefined();
        expect(h.doc.documentElement.hasAttribute("data-modu-reflow-external-input")).toBe(false);
        h.fireWin("pointerdown", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 10, clientY: 20 });
        h.setSelection("default pointer");
        h.fireWin("pointerup", { isPrimary: true, button: 0, pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 20 });
        vi.advanceTimersByTime(SELECTION_CAPTURE_DELAY + 5);
        expect(h.callback).toHaveBeenCalledTimes(1);
        expect(h.callback.mock.calls[0][0]).toMatchObject({ text: "default pointer" });

        h.controller.destroy();
        expect((h.doc as any).__modu_reflow_external_input).toBeUndefined();
        expect(h.doc.documentElement.hasAttribute("data-modu-reflow-external-input")).toBe(false);
        vi.useRealTimers();
    });

    it("gates injected fallback pointer handling in external reflow input mode while keeping keyboard selection", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-external-reflow-input");
        const node = {};
        let selectedText = "hello";
        const range = {
            startContainer: node,
            startOffset: 0,
            endContainer: node,
            endOffset: 5,
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        const { controller, postMessage, fireWin } = runFallbackSelectionScript(doc, () => (
            selectedText
                ? {
                    isCollapsed: false,
                    rangeCount: 1,
                    toString: () => selectedText,
                    getRangeAt: () => range,
                }
                : {
                    isCollapsed: true,
                    rangeCount: 0,
                    toString: () => "",
                    getRangeAt: () => range,
                }
        ));
        const messages = () => postMessage.mock.calls.map(([data]: any[]) => data);
        const selections = () => messages().filter((data) => data?.type === "foliate-selection");

        controller.setExternalReflowInput(true);
        expect((doc as any).__modu_reflow_external_input).toBe(true);
        expect(doc.documentElement.getAttribute("data-modu-reflow-external-input")).toBe("true");
        dispatchFallbackPointer(doc, "pointerdown", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 10, clientY: 20,
        });
        dispatchFallbackPointer(doc, "pointerup", {
            isPrimary: true, button: 0, pointerType: "mouse", pointerId: 1, clientX: 40, clientY: 20,
        });
        dispatchFallbackTouch(doc, "touchstart", { clientX: 10, clientY: 20 });
        dispatchFallbackTouch(doc, "touchend", { clientX: 10, clientY: 20 });
        vi.advanceTimersByTime(500);
        expect(messages().some((data) => data?.type === "foliate-selection-interaction-start")).toBe(false);
        expect(messages().some((data) => data?.type === "foliate-tap")).toBe(false);
        expect(selections()).toHaveLength(0);

        // Keyboard selection and its non-gesture selectionchange commit still work.
        selectedText = "keyboard fallback";
        dispatchFallbackKey(doc, "keydown", "Shift", { shiftKey: true });
        dispatchFallbackKey(doc, "keydown", "ArrowRight", { shiftKey: true });
        doc.dispatchEvent(new Event("selectionchange"));
        dispatchFallbackKey(doc, "keyup", "ArrowRight", { shiftKey: true });
        dispatchFallbackKey(doc, "keyup", "Shift", { shiftKey: false });
        vi.advanceTimersByTime(200);
        expect(selections()).toHaveLength(1);
        expect(selections()[0]).toMatchObject({ type: "foliate-selection", text: "keyboard fallback" });

        // Disabling restores fallback pointer/touch handling.
        postMessage.mockClear();
        vi.advanceTimersByTime(500);
        controller.setExternalReflowInput(false);
        dispatchFallbackTouch(doc, "touchstart", { clientX: 10, clientY: 20 });
        dispatchFallbackTouch(doc, "touchend", { clientX: 10, clientY: 20 });
        expect(messages().some((data) => data?.type === "foliate-tap")).toBe(true);
        controller.destroy();
        expect((doc as any).__modu_reflow_external_input).toBeUndefined();
        expect(doc.documentElement.hasAttribute("data-modu-reflow-external-input")).toBe(false);
        void fireWin;
        vi.useRealTimers();
    });

    it("suppresses injected fallback auto-capture through the DOM attribute flag", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-12-20T00:00:00Z"));
        const doc = document.implementation.createHTMLDocument("fallback-attr-external-owner");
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
        const selections = () => postMessage.mock.calls
            .map(([data]: any[]) => data)
            .filter((data) => data?.type === "foliate-selection");

        doc.documentElement.setAttribute("data-modu-external-selection-active", "true");
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(100);
        expect(selections()).toHaveLength(0);

        doc.documentElement.removeAttribute("data-modu-external-selection-active");
        doc.dispatchEvent(new Event("selectionchange"));
        vi.advanceTimersByTime(20);
        expect(selections()).toHaveLength(1);
        controller.destroy();
        vi.useRealTimers();
    });

    it("tracks external suppression flags through DOM attributes across gestures and destroy", () => {
        const h = makeSelectionControllerHarness();
        const textNode = h.doc.createTextNode("hello");
        h.doc.body.append(textNode);
        h.doc.documentElement.setAttribute("data-modu-reflow-external-input", "true");
        h.controller.setExternalReflowInput(true);
        expect(h.controller.beginExternalSelection({
            pointerId: 1,
            pointerType: "touch",
            doc: h.doc,
            sectionIndex: 0,
            x: 10,
            y: 10,
            anchorCaret: { node: textNode, offset: 0 },
        })).toBe(true);
        expect(h.doc.documentElement.getAttribute("data-modu-external-selection-active")).toBe("true");
        h.controller.destroy();
        expect(h.doc.documentElement.hasAttribute("data-modu-reflow-external-input")).toBe(false);
        expect(h.doc.documentElement.hasAttribute("data-modu-external-selection-active")).toBe(false);
    });
});

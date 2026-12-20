import type { FootnoteData } from "./foliate-engine";
import { normalizeViewScale } from "../lib/reader-view-scale";
import {
    createReaderTextSelection,
    type ReaderTextSelection,
} from "../lib/selection-payload";
import {
    SELECTION_CAPTURE_DELAY,
    SELECTION_COMPAT_MOUSE_WINDOW_MS,
    SELECTION_KEYBOARD_SETTLE_DELAY,
    SELECTION_TOUCH_SETTLE_DELAY,
    isDragDistance,
    isTapGesture,
    isValidSectionIndex,
    selectionDistance,
    selectionIdentityKey,
} from "../lib/selection-lifecycle";

export interface FoliateSelectionHost {
    getView: () => any;
    getBook: () => any;
    getViewScale?: () => number;
    getCFIFromRange: (index: number, range: Range) => string;
    pendingTimeouts: Set<number>;
    setSelectionNavLockUntil: (until: number) => void;
    getLastAnnotationActivatedAt: () => number;
    onSelectionCleared?: () => void;
    onViewportTap?: () => void;
    shouldForceViewportTap?: () => boolean;
    onFootnote?: (data: FootnoteData) => void;
    onSelectionInteractionStart?: () => void;
    onSelectionDragConfirmed?: () => void;
}

export class FoliateSelectionController {
    private iframeListenersAttached = new WeakSet<Document>();
    private selectionCheckInterval: ReturnType<typeof setInterval> | null = null;
    private postMessageHandler: ((event: MessageEvent) => void) | null = null;
    private postMessageSelectionKeys = new Map<number, string>();
    private attachedCleanups = new Set<() => void>();
    private lastTapNotifiedAt = 0;

    constructor(private readonly host: FoliateSelectionHost) {}

    getSelectionFromDocument(): { text: string; cfi: string; sectionIndex: number; range: Range } | null {
        const view = this.host.getView();
        const book = this.host.getBook();
        if (!view || !book) {
            return null;
        }

        try {
            const contents = view.renderer?.getContents?.() || [];

            for (const content of contents) {
                if (!content || typeof content.index !== "number") continue;

                const doc = content.doc;
                if (!doc) continue;

                const selection = doc.getSelection();
                if (selection && !selection.isCollapsed) {
                    const text = selection.toString().trim();
                    if (text) {
                        const range = selection.getRangeAt(0);
                        const cfi = this.host.getCFIFromRange(content.index, range);
                        if (cfi && isValidSectionIndex(content.index)) {
                            return { text, cfi, sectionIndex: content.index, range };
                        }
                    }
                }
            }
        } catch {
        }
        return null;
    }

    isInteractiveTapTarget(target: EventTarget | null): boolean {
        if (!(target instanceof Element)) {
            return false;
        }

        if (
            target.closest(
                'a,button,input,textarea,select,summary,label,[role="button"],[contenteditable="true"],[data-no-viewport-tap]',
            )
        ) {
            return true;
        }

        if (target instanceof SVGElement) {
            return true;
        }

        return false;
    }

    notifyViewportTap(target: EventTarget | null): void {
        if (!this.host.onViewportTap) {
            return;
        }
        // A tap that just activated a highlight must not also toggle the
        // viewport chrome / close the annotation popover it opened. The
        // highlight overlay uses pointer-events:none, so event.target cannot
        // tell us this; use the activation timestamp instead.
        if (Date.now() - this.host.getLastAnnotationActivatedAt() < 420) {
            return;
        }
        if (this.isInteractiveTapTarget(target)) {
            return;
        }
        this.lastTapNotifiedAt = Date.now();
        this.host.onViewportTap();
    }

    private shouldForceViewportTap(): boolean {
        return this.host.shouldForceViewportTap?.() ?? false;
    }

    setupIframeSelectionListener(
        callback: (selection: ReaderTextSelection) => void,
    ): void {
        const view = this.host.getView();
        if (!view?.renderer) return;

        if (!this.postMessageHandler) {
            this.postMessageHandler = (event: MessageEvent) => {
                const contents = this.host.getView()?.renderer?.getContents?.() || [];
                if (
                    event.source !== window
                    && !contents.some((c: any) => c.doc?.defaultView === event.source)
                ) {
                    return;
                }
                if (event.data?.type === "foliate-selection") {
                    const { sectionIndex, text, clientX, clientY, rect } = event.data;
                    const content = contents.find((c: any) => c.index === sectionIndex);

                    if (content?.doc) {
                        const doc = content.doc;
                        const selection = doc.getSelection();
                        const frameElement = doc.defaultView?.frameElement;
                        const frameRect = frameElement && typeof frameElement.getBoundingClientRect === "function"
                            ? frameElement.getBoundingClientRect()
                            : null;

                        if (selection && !selection.isCollapsed) {
                            try {
                                const range = selection.getRangeAt(0);
                                const cfi = this.host.getCFIFromRange(sectionIndex, range);

                                if (cfi) {
                                    const scale = normalizeViewScale(this.host.getViewScale?.() ?? 1);
                                    let payload: ReaderTextSelection | null = null;
                                    try {
                                        const cloned = typeof range.cloneRange === "function" ? range.cloneRange() : range;
                                        payload = createReaderTextSelection({
                                            cfi,
                                            sectionIndex,
                                            text,
                                            anchor: cloned,
                                            viewScale: scale,
                                        });
                                    } catch {
                                        payload = null;
                                    }
                                    if (!payload) {
                                        try {
                                            const localX = clientX || (rect?.left + rect?.width / 2) || 0;
                                            const localY = clientY || rect?.top || 0;
                                            const syntheticEvent = new MouseEvent("mouseup", {
                                                clientX: frameRect ? frameRect.left + localX * scale : localX,
                                                clientY: frameRect ? frameRect.top + localY * scale : localY,
                                                bubbles: true,
                                            });
                                            payload = createReaderTextSelection({
                                                cfi,
                                                sectionIndex,
                                                text,
                                                anchor: syntheticEvent,
                                                viewScale: scale,
                                            });
                                        } catch {
                                            payload = null;
                                        }
                                    }
                                    if (payload) {
                                        const key = selectionIdentityKey({ sectionIndex, cfi, text: payload.text });
                                        if (this.postMessageSelectionKeys.get(sectionIndex) === key) {
                                            return;
                                        }
                                        this.postMessageSelectionKeys.set(sectionIndex, key);
                                        try {
                                            callback(payload);
                                        } catch {
                                        }
                                    }
                                }
                            } catch {
                            }
                        }
                    }
                } else if (event.data?.type === "foliate-selection-cleared") {
                    if (isValidSectionIndex(event.data.sectionIndex)) {
                        this.postMessageSelectionKeys.delete(event.data.sectionIndex);
                    }
                    this.host.onSelectionCleared?.();
                } else if (event.data?.type === "foliate-tap") {
                    const hasSelection = Boolean(event.data?.hasSelection);
                    if (hasSelection && !this.shouldForceViewportTap()) {
                        return;
                    }
                    this.notifyViewportTap(null);
                } else if (event.data?.type === "foliate-footnote") {
                    this.host.onFootnote?.({
                        text: event.data.text,
                        html: event.data.html,
                        title: event.data.title,
                        href: event.data.href,
                        rect: event.data.rect,
                    });
                }
            };

            window.addEventListener("message", this.postMessageHandler);
        }

        const contents = view.renderer.getContents?.() || [];

        for (const content of contents) {
            const doc = content.doc;
            const win = doc?.defaultView;
            if (!doc || !win) {
                continue;
            }

            if (this.iframeListenersAttached.has(doc)) {
                continue;
            }

            this.iframeListenersAttached.add(doc);

            const iframeElement = doc.defaultView?.frameElement as HTMLIFrameElement;
            if (iframeElement) {
                this.attachSelectionListenersToIframe(iframeElement, content.index, callback);
            } else {
                this.injectSelectionScript(doc, content.index);
            }
        }
    }

    private attachSelectionListenersToIframe(
        iframe: HTMLIFrameElement,
        index: number,
        callback: (selection: ReaderTextSelection) => void,
    ): void {
        try {
            const doc = iframe.contentDocument;
            const win = iframe.contentWindow;

            if (!doc || !win) {
                return;
            }

            if ((doc as any).__modu_selection_attached) {
                return;
            }
            (doc as any).__modu_selection_attached = true;

            if (doc.documentElement) {
                doc.documentElement.style.touchAction = "manipulation";
            }
            if (doc.body) {
                doc.body.style.touchAction = "manipulation";
            }

            let lastSelectionKey = "";
            let hasReportedSelection = false;
            let captureTimeout: number | null = null;
            let keyboardTimeout: number | null = null;
            let lastSelectionCapturedAt = 0;
            let pointer: {
                id: number;
                type: "mouse" | "pen";
                x: number;
                y: number;
                at: number;
                moved: boolean;
                dragConfirmed: boolean;
            } | null = null;
            let touchInputContext = false;
            let touchSequenceActive = false;
            let touchMoved = false;
            let touchSelectionStarted = false;
            let touchDragInteractionStarted = false;
            let pendingLongPress = false;
            let lastTouchStartX = 0;
            let lastTouchStartY = 0;
            let lastTouchEndedAt = 0;
            let lastTouchSelectionEndedAt = 0;
            let lastNonTouchDownAt = 0;
            let touchStartAt = 0;
            let touchStartSelectionKey = "";
            let cancelledGesture = false;
            let keyboardInteractionActive = false;
            let lastKeyboardAt = 0;
            const heldKeys = new Set<string>();
            const MOVEMENT_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);
            const SCROLL_KEYS = new Set([" ", "PageUp", "PageDown"]);
            const longPressTimers = new Set<number>();

            const getEventPoint = (event?: MouseEvent | PointerEvent | TouchEvent): { x: number; y: number } | null => {
                if (!event) {
                    return null;
                }
                if ("changedTouches" in event && event.changedTouches.length > 0) {
                    const touch = event.changedTouches[0];
                    return { x: touch.clientX, y: touch.clientY };
                }
                if ("clientX" in event && typeof event.clientX === "number") {
                    return { x: event.clientX, y: event.clientY };
                }
                return null;
            };
            const clearCaptureTimer = () => {
                if (captureTimeout !== null) {
                    window.clearTimeout(captureTimeout);
                    this.host.pendingTimeouts.delete(captureTimeout);
                    captureTimeout = null;
                }
            };
            const clearKeyboardTimer = () => {
                if (keyboardTimeout !== null) {
                    window.clearTimeout(keyboardTimeout);
                    this.host.pendingTimeouts.delete(keyboardTimeout);
                    keyboardTimeout = null;
                }
            };
            const clearLongPressTimers = () => {
                for (const timerId of longPressTimers) {
                    window.clearTimeout(timerId);
                    this.host.pendingTimeouts.delete(timerId);
                }
                longPressTimers.clear();
            };
            const trackedAdd = <T extends EventTarget>(
                target: T | null | undefined,
                type: string,
                handler: (event: any) => void,
                options?: boolean | AddEventListenerOptions,
            ) => {
                if (!target || typeof target.addEventListener !== "function") return;
                target.addEventListener(type, handler as EventListener, options);
                const cleanup = () => {
                    if (typeof target.removeEventListener === "function") {
                        target.removeEventListener(type, handler as EventListener, options);
                    }
                    this.attachedCleanups.delete(cleanup);
                };
                this.attachedCleanups.add(cleanup);
            };
            this.attachedCleanups.add(() => {
                clearCaptureTimer();
                clearKeyboardTimer();
                clearLongPressTimers();
            });
            const startInteraction = () => {
                clearCaptureTimer();
                clearKeyboardTimer();
                lastSelectionKey = "";
                this.host.onSelectionInteractionStart?.();
            };
            const isExtensionKeyHeld = () =>
                heldKeys.has("Shift")
                || [...heldKeys].some((key) => MOVEMENT_KEYS.has(key));
            const isEditableEventTarget = (target: EventTarget | null) => {
                const element = target as HTMLElement | null;
                return Boolean(element && (
                    element.tagName === "INPUT"
                    || element.tagName === "TEXTAREA"
                    || element.isContentEditable
                ));
            };
            const getCurrentSelection = () => {
                const selection = doc.getSelection();
                if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
                const text = selection.toString().trim();
                if (!text) return null;
                const range = selection.getRangeAt(0);
                const cfi = this.host.getCFIFromRange(index, range);
                if (!cfi || !isValidSectionIndex(index)) return null;
                return { selection, range, text, cfi };
            };
            const currentSelectionKey = () => {
                const current = getCurrentSelection();
                return current ? selectionIdentityKey({ sectionIndex: index, cfi: current.cfi, text: current.text }) : "";
            };
            const isSectionCurrent = () => {
                try {
                    const contents = this.host.getView()?.renderer?.getContents?.() || [];
                    return contents.some((content: any) => content?.index === index && content?.doc === doc);
                } catch {
                    return false;
                }
            };
            const hasRecentTouchEnd = () =>
                lastTouchEndedAt > 0
                && lastNonTouchDownAt < lastTouchEndedAt
                && Date.now() - lastTouchEndedAt <= SELECTION_COMPAT_MOUSE_WINDOW_MS;
            const isCompatibilityMouse = (event: unknown) =>
                hasRecentTouchEnd()
                && !(event && (event as { pointerType?: string }).pointerType);
            const hasRecentTouchSelectionEnd = () =>
                lastTouchSelectionEndedAt > 0
                && lastNonTouchDownAt < lastTouchSelectionEndedAt
                && Date.now() - lastTouchSelectionEndedAt <= SELECTION_COMPAT_MOUSE_WINDOW_MS;
            const isTouchLike = (event: { pointerType?: string } | undefined) => event?.pointerType === "touch";
            const clearGestureState = () => {
                clearCaptureTimer();
                clearKeyboardTimer();
                clearLongPressTimers();
                pointer = null;
                touchInputContext = false;
                touchSequenceActive = false;
                touchMoved = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                pendingLongPress = false;
                touchStartSelectionKey = "";
                lastTouchSelectionEndedAt = 0;
                heldKeys.clear();
                keyboardInteractionActive = false;
                lastKeyboardAt = 0;
            };

            const scheduleSelectionCapture = (
                event?: MouseEvent | PointerEvent | TouchEvent,
                delay: number = SELECTION_CAPTURE_DELAY,
            ) => {
                clearCaptureTimer();
                const timerId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(timerId);
                    captureTimeout = null;
                    if (!this.host.getView()) return;
                    if (cancelledGesture || pointer || touchMoved) return;
                    if (!isSectionCurrent()) return;
                    try {
                        const current = getCurrentSelection();
                        if (!current) {
                            if (touchSequenceActive) return;
                            if (hasReportedSelection) {
                                hasReportedSelection = false;
                                lastSelectionKey = "";
                                this.host.onSelectionCleared?.();
                            }
                            return;
                        }
                        if (touchSequenceActive) return;
                        const selectionKey = selectionIdentityKey({
                            sectionIndex: index,
                            cfi: current.cfi,
                            text: current.text,
                        });
                        if (selectionKey === lastSelectionKey) return;

                        const scale = normalizeViewScale(this.host.getViewScale?.() ?? 1);
                        let payload: ReaderTextSelection | null = null;
                        try {
                            payload = createReaderTextSelection({
                                sectionIndex: index,
                                cfi: current.cfi,
                                text: current.text,
                                anchor: typeof current.range.cloneRange === "function" ? current.range.cloneRange() : current.range,
                                viewScale: scale,
                            });
                        } catch {
                            payload = null;
                        }
                        if (!payload) {
                            try {
                                const rect = current.range.getBoundingClientRect();
                                const point = getEventPoint(event) ?? { x: rect.left + rect.width / 2, y: rect.top };
                                const iframeRect = iframe.getBoundingClientRect();
                                const syntheticEvent = new MouseEvent("mouseup", {
                                    clientX: iframeRect.left + point.x * scale,
                                    clientY: iframeRect.top + point.y * scale,
                                    bubbles: true,
                                });
                                payload = createReaderTextSelection({
                                    sectionIndex: index,
                                    cfi: current.cfi,
                                    text: current.text,
                                    anchor: syntheticEvent,
                                    viewScale: scale,
                                });
                            } catch {
                                payload = null;
                            }
                        }
                        if (!payload) return;
                        lastSelectionKey = selectionKey;
                        hasReportedSelection = true;
                        lastSelectionCapturedAt = Date.now();
                        this.host.setSelectionNavLockUntil(Date.now() + 2000);
                        if (touchInputContext) {
                            // A new selection-changing handle drag starts a fresh
                            // interaction on its first change; after commit reset the
                            // flags for the next drag.
                            touchSelectionStarted = false;
                            touchDragInteractionStarted = false;
                        }
                        try {
                            callback(payload);
                        } catch {
                        }
                    } catch {
                    }
                }, delay);
                captureTimeout = timerId;
                this.host.pendingTimeouts.add(timerId);
            };

            const scheduleTouchSettle = (event?: TouchEvent | PointerEvent, delay = SELECTION_TOUCH_SETTLE_DELAY) => {
                scheduleSelectionCapture(event as TouchEvent | PointerEvent | MouseEvent | undefined, delay);
            };
            const scheduleKeyboardCommit = () => {
                clearKeyboardTimer();
                const timerId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(timerId);
                    keyboardTimeout = null;
                    if (cancelledGesture || pointer || touchMoved || touchSequenceActive) return;
                    if (isExtensionKeyHeld()) return;
                    scheduleSelectionCapture(undefined, 0);
                }, SELECTION_KEYBOARD_SETTLE_DELAY);
                keyboardTimeout = timerId;
                this.host.pendingTimeouts.add(timerId);
            };
            const probeLongPress = (event?: TouchEvent | PointerEvent) => {
                if (touchMoved || cancelledGesture) return;
                clearLongPressTimers();
                pendingLongPress = true;
                const check = () => {
                    if (!pendingLongPress || touchMoved || !isSectionCurrent()) return;
                    const key = currentSelectionKey();
                    if (!key || key === touchStartSelectionKey) return;
                    pendingLongPress = false;
                    cancelledGesture = false;
                    touchInputContext = true;
                    if (!touchSelectionStarted) {
                        touchSelectionStarted = true;
                        touchDragInteractionStarted = false;
                        startInteraction();
                    }
                    scheduleTouchSettle(event);
                };
                const timerId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(timerId);
                    longPressTimers.delete(timerId);
                    check();
                }, 30);
                longPressTimers.add(timerId);
                this.host.pendingTimeouts.add(timerId);
                const laterId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(laterId);
                    longPressTimers.delete(laterId);
                    if (!pendingLongPress || touchMoved) return;
                    check();
                    if (pendingLongPress) pendingLongPress = false;
                }, 80);
                longPressTimers.add(laterId);
                this.host.pendingTimeouts.add(laterId);
            };

            trackedAdd(doc, "contextmenu", (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); }, true);
            trackedAdd(win, "contextmenu", (event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); }, true);
            const suppressDoubleTapZoom = (event: Event) => event.preventDefault();
            trackedAdd(doc, "dblclick", suppressDoubleTapZoom, true);
            trackedAdd(win, "dblclick", suppressDoubleTapZoom, true);

            trackedAdd(win, "pointerdown", (event: PointerEvent) => {
                if (!event.isPrimary || event.button !== 0) return;
                if (isTouchLike(event)) {
                    cancelledGesture = false;
                    touchMoved = false;
                    lastTouchSelectionEndedAt = 0;
                    clearCaptureTimer();
                    clearKeyboardTimer();
                    heldKeys.clear();
                    keyboardInteractionActive = false;
                    lastKeyboardAt = 0;
                    return;
                }
                cancelledGesture = false;
                clearCaptureTimer();
                clearKeyboardTimer();
                heldKeys.clear();
                keyboardInteractionActive = false;
                lastKeyboardAt = 0;
                lastTouchEndedAt = 0;
                lastTouchSelectionEndedAt = 0;
                lastNonTouchDownAt = Date.now();
                pointer = {
                    id: typeof event.pointerId === "number" ? event.pointerId : 1,
                    type: event.pointerType === "pen" ? "pen" : "mouse",
                    x: event.clientX,
                    y: event.clientY,
                    at: Date.now(),
                    moved: false,
                    dragConfirmed: false,
                };
                touchInputContext = false;
                touchSequenceActive = false;
                touchMoved = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                pendingLongPress = false;
                startInteraction();
            }, true);

            trackedAdd(win, "pointermove", (event: PointerEvent) => {
                if (isTouchLike(event) && pointer === null) return;
                if (!pointer || pointer.id !== (typeof event.pointerId === "number" ? event.pointerId : pointer.id)) return;
                const distance = selectionDistance(event.clientX - pointer.x, event.clientY - pointer.y);
                if (isDragDistance(distance)) {
                    pointer.moved = true;
                    if (!pointer.dragConfirmed) {
                        pointer.dragConfirmed = true;
                        this.host.onSelectionDragConfirmed?.();
                    }
                }
            }, true);

            const handleTouchStart = (event: TouchEvent) => {
                const touch = event.changedTouches?.[0] ?? event.touches?.[0];
                touchStartAt = Date.now();
                touchStartSelectionKey = currentSelectionKey();
                lastTouchSelectionEndedAt = 0;
                cancelledGesture = false;
                clearCaptureTimer();
                clearKeyboardTimer();
                clearLongPressTimers();
                heldKeys.clear();
                keyboardInteractionActive = false;
                lastKeyboardAt = 0;
                touchSequenceActive = true;
                touchMoved = false;
                touchInputContext = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                pendingLongPress = false;
                lastNonTouchDownAt = 0;
                if (touch) {
                    lastTouchStartX = touch.clientX;
                    lastTouchStartY = touch.clientY;
                }
            };
            const markTouchMoved = (touch?: { clientX: number; clientY: number }) => {
                if (!touch) return;
                if (isDragDistance(selectionDistance(touch.clientX - lastTouchStartX, touch.clientY - lastTouchStartY))) {
                    touchMoved = true;
                    pendingLongPress = false;
                    touchInputContext = false;
                    touchSelectionStarted = false;
                    touchDragInteractionStarted = false;
                    clearCaptureTimer();
                    clearKeyboardTimer();
                    clearLongPressTimers();
                }
            };
            const finishMovedTouchCancellation = () => {
                touchSequenceActive = false;
                touchMoved = false;
                touchInputContext = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                pendingLongPress = false;
                clearCaptureTimer();
                clearKeyboardTimer();
                clearLongPressTimers();
                touchStartSelectionKey = currentSelectionKey();
                lastTouchSelectionEndedAt = lastTouchEndedAt;
            };

            trackedAdd(win, "touchstart", (event: TouchEvent) => handleTouchStart(event), { capture: true, passive: true });
            trackedAdd(win, "touchmove", (event: TouchEvent) => {
                markTouchMoved(event.changedTouches?.[0] ?? event.touches?.[0]);
            }, { capture: true, passive: true });

            trackedAdd(win, "pointercancel", (event: PointerEvent) => {
                if (isTouchLike(event)) {
                    lastTouchEndedAt = Date.now();
                    if (touchMoved) {
                        finishMovedTouchCancellation();
                        return;
                    }
                    touchSequenceActive = false;
                    probeLongPress(event);
                    return;
                }
                pointer = null;
                cancelledGesture = true;
                clearCaptureTimer();
                clearKeyboardTimer();
                touchInputContext = false;
                touchSequenceActive = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                pendingLongPress = false;
            }, true);

            trackedAdd(win, "touchend", (event: TouchEvent) => {
                lastTouchEndedAt = Date.now();
                touchSequenceActive = false;
                if (touchMoved) {
                    finishMovedTouchCancellation();
                    return;
                }
                lastTouchSelectionEndedAt = lastTouchEndedAt;
                const touch = event.changedTouches?.[0];
                const current = getCurrentSelection();
                if (!current) {
                    if (hasReportedSelection) scheduleSelectionCapture(event, SELECTION_CAPTURE_DELAY);
                } else if (touchInputContext || touchSelectionStarted) {
                    scheduleTouchSettle(event);
                }
                const elapsed = Date.now() - touchStartAt;
                const distance = touch ? selectionDistance(touch.clientX - lastTouchStartX, touch.clientY - lastTouchStartY) : 0;
                const isTap = isTapGesture({ distance, elapsed, moved: touchMoved });
                if (!isTap) return;
                const TAP_DEDUP_MS = 150;
                if (Date.now() - this.lastTapNotifiedAt < TAP_DEDUP_MS) return;
                if (Date.now() - lastSelectionCapturedAt < 420) return;
                if (current && !this.shouldForceViewportTap()) return;
                this.notifyViewportTap((event.target as EventTarget | null) ?? null);
            }, { capture: true, passive: true });

            trackedAdd(win, "touchcancel", (event: TouchEvent) => {
                lastTouchEndedAt = Date.now();
                touchSequenceActive = false;
                if (touchMoved) {
                    finishMovedTouchCancellation();
                    return;
                }
                probeLongPress(event);
            }, { capture: true, passive: true });

            trackedAdd(doc, "selectionchange", () => {
                const sel = doc.getSelection();
                const nonCollapsed = Boolean(sel && !sel.isCollapsed && sel.toString().trim().length > 0);
                if (nonCollapsed) this.host.setSelectionNavLockUntil(Date.now() + 2000);
                if (pointer) return;
                if (touchMoved) return;
                const key = nonCollapsed ? currentSelectionKey() : "";
                if (!nonCollapsed) touchStartSelectionKey = "";
                const touchSelectionChanged = Boolean(key) && key !== touchStartSelectionKey;
                if (cancelledGesture) {
                    if (!(touchSequenceActive && nonCollapsed && touchSelectionChanged)) return;
                    cancelledGesture = false;
                }
                if (touchSequenceActive || touchInputContext || pendingLongPress) {
                    if (!nonCollapsed) {
                        touchInputContext = false;
                        touchSelectionStarted = false;
                        touchDragInteractionStarted = false;
                        pendingLongPress = false;
                        if (hasReportedSelection) scheduleSelectionCapture(undefined, SELECTION_CAPTURE_DELAY);
                        return;
                    }
                    if (!touchInputContext) {
                        if (!touchSelectionChanged) {
                            if (pendingLongPress) pendingLongPress = false;
                            return;
                        }
                        cancelledGesture = false;
                        touchInputContext = true;
                        touchSelectionStarted = true;
                        touchDragInteractionStarted = false;
                        startInteraction();
                    } else if (lastSelectionKey) {
                        // A native handle drag after a prior commit/attempt starts a
                        // fresh interaction on its first selection-changing move.
                        if (key && key !== lastSelectionKey && !touchDragInteractionStarted) {
                            touchDragInteractionStarted = true;
                            startInteraction();
                            touchSelectionStarted = true;
                        }
                    }
                    pendingLongPress = false;
                    scheduleTouchSettle();
                    return;
                }
                if (!touchSequenceActive && nonCollapsed && hasRecentTouchSelectionEnd()) {
                    // A touch selection change can arrive just after touchend
                    // (e.g. double-tap word selection). Treat it as a touch
                    // settlement only when the selection actually changed.
                    if (!touchSelectionChanged) return;
                    cancelledGesture = false;
                    touchInputContext = true;
                    touchSelectionStarted = true;
                    touchDragInteractionStarted = false;
                    pendingLongPress = false;
                    startInteraction();
                    scheduleTouchSettle();
                    return;
                }
                if (!nonCollapsed) {
                    if (hasReportedSelection) scheduleSelectionCapture(undefined, SELECTION_CAPTURE_DELAY);
                    return;
                }
                if (isExtensionKeyHeld()) return;
                if (keyboardInteractionActive || Date.now() - lastKeyboardAt < 500) {
                    if (!keyboardInteractionActive) {
                        keyboardInteractionActive = true;
                        startInteraction();
                    }
                    scheduleKeyboardCommit();
                    return;
                }
                scheduleSelectionCapture(undefined, SELECTION_CAPTURE_DELAY);
            }, true);

            trackedAdd(win, "mouseup", (event: MouseEvent) => {
                if (isCompatibilityMouse(event)) return;
                if (cancelledGesture) {
                    pointer = null;
                    return;
                }
                pointer = null;
                clearCaptureTimer();
                scheduleSelectionCapture(event, SELECTION_CAPTURE_DELAY);
            }, true);

            trackedAdd(win, "pointerup", (event: PointerEvent) => {
                if (isTouchLike(event)) return;
                if (!event.isPrimary || event.button !== 0) {
                    pointer = null;
                    return;
                }
                if (cancelledGesture) {
                    pointer = null;
                    return;
                }
                const active = pointer;
                const elapsed = active ? Date.now() - active.at : 0;
                const distance = active ? selectionDistance(event.clientX - active.x, event.clientY - active.y) : 0;
                const isTap = active
                    ? isTapGesture({ distance, elapsed, moved: active.moved })
                    : false;
                pointer = null;
                clearCaptureTimer();
                scheduleSelectionCapture(event, SELECTION_CAPTURE_DELAY);
                if (!isTap) return;
                const TAP_DEDUP_MS = 150;
                if (Date.now() - this.lastTapNotifiedAt < TAP_DEDUP_MS) return;
                if (Date.now() - lastSelectionCapturedAt < 420) return;
                const current = getCurrentSelection();
                if (current && !this.shouldForceViewportTap()) return;
                this.notifyViewportTap(event.target);
            }, true);

            const handleKeyDown = (event: KeyboardEvent) => {
                if (isEditableEventTarget(event.target)) return;
                touchInputContext = false;
                lastTouchEndedAt = 0;
                lastTouchSelectionEndedAt = 0;
                if (event.key === "Escape") {
                    clearCaptureTimer();
                    clearKeyboardTimer();
                    clearLongPressTimers();
                    keyboardInteractionActive = false;
                    heldKeys.clear();
                    cancelledGesture = true;
                    lastKeyboardAt = 0;
                    return;
                }
                lastKeyboardAt = Date.now();
                heldKeys.add(event.key);
                const isSelectionKey = event.key === "Shift" || MOVEMENT_KEYS.has(event.key) || (event.ctrlKey && event.key.toLowerCase() === "a");
                if (isSelectionKey) {
                    cancelledGesture = false;
                    touchMoved = false;
                    clearCaptureTimer();
                    if (!keyboardInteractionActive) {
                        keyboardInteractionActive = true;
                        startInteraction();
                    }
                }
                if (isExtensionKeyHeld()) {
                    clearKeyboardTimer();
                }
            };
            const handleKeyUp = (event: KeyboardEvent) => {
                if (cancelledGesture) return;
                if (event.key === "Escape") return;
                if (isEditableEventTarget(event.target)) return;
                touchInputContext = false;
                heldKeys.delete(event.key);
                if (isExtensionKeyHeld()) return;
                const isPureScrollKey = SCROLL_KEYS.has(event.key);
                const current = getCurrentSelection();
                if (keyboardInteractionActive || (!isPureScrollKey && current)) {
                    scheduleKeyboardCommit();
                }
            };
            trackedAdd(doc, "keydown", handleKeyDown, true);
            trackedAdd(doc, "keyup", handleKeyUp, true);

            const cancelForInterruption = () => {
                clearGestureState();
                cancelledGesture = true;
            };
            trackedAdd(win, "pagehide", cancelForInterruption);
            trackedAdd(win, "unload", cancelForInterruption);
            trackedAdd(win, "blur", cancelForInterruption);

            const ownerDocument =
                (iframe as unknown as { ownerDocument?: Document | null }).ownerDocument
                ?? (typeof document !== "undefined" ? document : null);
            const ownerWindow = ownerDocument?.defaultView
                ?? (typeof window !== "undefined" ? window : null);

            const toIframeLocalEvent = (event: MouseEvent | PointerEvent): MouseEvent => {
                const frameRect = iframe.getBoundingClientRect();
                const scale = normalizeViewScale(this.host.getViewScale?.() ?? 1);
                const clientX = typeof event.clientX === "number" && Number.isFinite(event.clientX)
                    ? event.clientX
                    : frameRect.left;
                const clientY = typeof event.clientY === "number" && Number.isFinite(event.clientY)
                    ? event.clientY
                    : frameRect.top;
                return {
                    clientX: (clientX - frameRect.left) / scale,
                    clientY: (clientY - frameRect.top) / scale,
                } as MouseEvent;
            };

            const handleOwnerPointerUp = (event: PointerEvent) => {
                if (isTouchLike(event)) return;
                if (event && typeof event.isPrimary === "boolean" && !event.isPrimary) return;
                if (event && typeof event.button === "number" && event.button !== 0) {
                    pointer = null;
                    return;
                }
                if (cancelledGesture) {
                    pointer = null;
                    return;
                }
                const active = pointer;
                if (active && typeof event.pointerId === "number" && active.id !== event.pointerId) return;
                pointer = null;
                if (!active) return;
                clearCaptureTimer();
                scheduleSelectionCapture(toIframeLocalEvent(event), SELECTION_CAPTURE_DELAY);
            };

            const handleOwnerPointerCancel = (event: PointerEvent) => {
                if (isTouchLike(event)) return;
                if (pointer && typeof event?.pointerId === "number" && pointer.id !== event.pointerId) return;
                if (!pointer) return;
                pointer = null;
                cancelledGesture = true;
                clearCaptureTimer();
                clearKeyboardTimer();
                clearLongPressTimers();
                touchInputContext = false;
                touchSequenceActive = false;
                touchSelectionStarted = false;
                touchDragInteractionStarted = false;
                pendingLongPress = false;
            };

            const handleOwnerMouseUp = (event: MouseEvent) => {
                if (isCompatibilityMouse(event)) return;
                if (cancelledGesture) {
                    pointer = null;
                    return;
                }
                const active = pointer;
                pointer = null;
                if (!active) return;
                clearCaptureTimer();
                scheduleSelectionCapture(toIframeLocalEvent(event), SELECTION_CAPTURE_DELAY);
            };

            trackedAdd(ownerWindow, "pointerup", handleOwnerPointerUp, true);
            trackedAdd(ownerWindow, "pointercancel", handleOwnerPointerCancel, true);
            trackedAdd(ownerWindow, "mouseup", handleOwnerMouseUp, true);
            trackedAdd(ownerWindow, "blur", cancelForInterruption);
            if (ownerDocument) {
                trackedAdd(ownerDocument, "pointerup", handleOwnerPointerUp, true);
                trackedAdd(ownerDocument, "pointercancel", handleOwnerPointerCancel, true);
                trackedAdd(ownerDocument, "mouseup", handleOwnerMouseUp, true);
                const onVisibility = () => {
                    if (ownerDocument.visibilityState === "hidden") cancelForInterruption();
                };
                trackedAdd(ownerDocument, "visibilitychange", onVisibility);
            }
        } catch {
        }
    }

    private injectSelectionScript(doc: Document, index: number): void {
        const script = doc.createElement("script");
        script.textContent = `
            (function() {
                let lastSelection = '';
                let pointerDownX = 0;
                let pointerDownY = 0;
                let pointerDownAt = 0;
                let pointerMoved = false;
                const SELECTION_CAPTURE_DELAY = 24;
                const TAP_MAX_DISTANCE = 12;
                const TAP_MAX_DURATION = 350;

                function postSelection(clientX, clientY) {
                    var selection = document.getSelection();
                    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
                        if (lastSelection) {
                            window.parent.postMessage({
                                type: 'foliate-selection-cleared',
                                sectionIndex: ${index},
                            }, '*');
                        }
                        lastSelection = '';
                        return false;
                    }

                    var text = selection.toString().trim();
                    if (!text) {
                        if (lastSelection) {
                            window.parent.postMessage({
                                type: 'foliate-selection-cleared',
                                sectionIndex: ${index},
                            }, '*');
                        }
                        lastSelection = '';
                        return false;
                    }

                    if (text === lastSelection) {
                        return false;
                    }

                    lastSelection = text;
                    var range = selection.getRangeAt(0);
                    var rect = range.getBoundingClientRect();
                    window.parent.postMessage({
                        type: 'foliate-selection',
                        sectionIndex: ${index},
                        text: text,
                        clientX: Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2,
                        clientY: Number.isFinite(clientY) ? clientY : rect.top,
                        rect: {
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height
                        }
                    }, '*');
                    return true;
                }

                document.addEventListener('pointerdown', function(e) {
                    if (!e.isPrimary || e.button !== 0) {
                        return;
                    }
                    pointerDownX = e.clientX;
                    pointerDownY = e.clientY;
                    pointerDownAt = Date.now();
                    pointerMoved = false;
                });

                document.addEventListener('pointermove', function(e) {
                    if (pointerDownAt === 0) {
                        return;
                    }
                    var distance = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
                    if (distance > TAP_MAX_DISTANCE) {
                        pointerMoved = true;
                    }
                });

                function handleCancel(e) {
                    pointerDownAt = 0;
                    pointerMoved = false;
                    var touch = e && e.changedTouches && e.changedTouches.length > 0
                        ? e.changedTouches[0]
                        : null;
                    var clientX = touch ? touch.clientX : (e && typeof e.clientX === 'number' ? e.clientX : undefined);
                    var clientY = touch ? touch.clientY : (e && typeof e.clientY === 'number' ? e.clientY : undefined);
                    setTimeout(function() {
                        postSelection(clientX, clientY);
                    }, 30);
                    setTimeout(function() {
                        postSelection();
                    }, 80);
                }

                document.addEventListener('pointercancel', handleCancel, true);
                document.addEventListener('touchcancel', handleCancel, { passive: true });

                document.addEventListener('contextmenu', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                }, true);

                document.addEventListener('pointerup', function(e) {
                    const elapsed = Date.now() - pointerDownAt;
                    const distance = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
                    const isTap =
                        pointerDownAt > 0
                        && !pointerMoved
                        && elapsed <= TAP_MAX_DURATION
                        && distance <= TAP_MAX_DISTANCE;
                    pointerDownAt = 0;
                    pointerMoved = false;

                    if (isTap) {
                        var sel = document.getSelection();
                        var hasSel = Boolean(
                            sel
                            && !sel.isCollapsed
                            && sel.toString().trim().length > 0,
                        );
                        if (!hasSel) {
                            window.parent.postMessage({
                                type: 'foliate-tap',
                                sectionIndex: ${index},
                                hasSelection: false,
                            }, '*');
                            return;
                        }
                    }

                    // Check selection after a short delay
                    setTimeout(function() {
                        var hasSelection = postSelection(e.clientX, e.clientY);
                        if (isTap) {
                            window.parent.postMessage({
                                type: 'foliate-tap',
                                sectionIndex: ${index},
                                hasSelection: hasSelection,
                            }, '*');
                        }
                    }, SELECTION_CAPTURE_DELAY);
                });

                document.addEventListener('touchend', function(e) {
                    setTimeout(function() {
                        var touch = e.changedTouches && e.changedTouches.length > 0
                            ? e.changedTouches[0]
                            : null;
                        postSelection(touch ? touch.clientX : undefined, touch ? touch.clientY : undefined);
                    }, SELECTION_CAPTURE_DELAY);
                }, { passive: true });

                document.addEventListener('selectionchange', function() {
                    setTimeout(function() {
                        postSelection();
                    }, SELECTION_CAPTURE_DELAY);
                });
            })();
        `;

        if (doc.head) {
            doc.head.appendChild(script);
        } else if (doc.body) {
            doc.body.appendChild(script);
        }
    }

    clearSelection(): void {
        const view = this.host.getView();
        if (!view) return;

        try {
            const contents = view.renderer?.getContents?.() || [];
            for (const content of contents) {
                const doc = content.doc;
                if (doc) {
                    doc.getSelection()?.removeAllRanges();
                }
            }
        } catch {
        }
    }

    destroy(): void {
        if (this.selectionCheckInterval) {
            clearInterval(this.selectionCheckInterval);
            this.selectionCheckInterval = null;
        }
        if (this.postMessageHandler) {
            window.removeEventListener("message", this.postMessageHandler);
            this.postMessageHandler = null;
        }
        for (const cleanup of [...this.attachedCleanups]) {
            cleanup();
        }
        this.attachedCleanups.clear();
        this.postMessageSelectionKeys.clear();
    }
}

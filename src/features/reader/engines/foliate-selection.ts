import type { FootnoteData } from "./foliate-engine";
import { normalizeViewScale } from "../lib/reader-view-scale";
import {
    resolveCaretFromPoint,
    setSelectionFromCaret,
    type ReflowCaret,
} from "./reflow-selection-adapter";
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

const SELECTION_CLICK_SETTLE_DELAY = 400;

function isComposedActiveElementWithinIframe(ownerDocument: Document | null, iframe: HTMLIFrameElement): boolean {
    try {
        if (!ownerDocument) return false;
        const active = ownerDocument.activeElement;
        if (!active) return false;
        let node: Node | null = iframe;
        while (node) {
            if (node === active) return true;
            const root: Node | null = typeof (node as Node & { getRootNode?: () => Node }).getRootNode === "function"
                ? (node as Node & { getRootNode: () => Node }).getRootNode()
                : null;
            const host: Element | null = root && "host" in root ? (root as ShadowRoot).host : null;
            node = host === node ? null : host;
        }
    } catch {
        return false;
    }
    return false;
}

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

export type ExternalSelectionPointerType = "touch" | "pen" | "mouse";

function isExternalSelectionPointerType(value: unknown): value is ExternalSelectionPointerType {
    return value === "touch" || value === "pen" || value === "mouse";
}

interface ExternalSelectionGestureState {
    pointerId: number;
    pointerType: ExternalSelectionPointerType;
    sectionIndex: number;
    doc: Document;
    anchor: ReflowCaret;
    x: number;
    y: number;
    startedAt: number;
    moved: boolean;
    dragConfirmed: boolean;
    hadLiveSelection: boolean;
    clearedNotified: boolean;
    staleSelectionKey: string | null;
}

export class FoliateSelectionController {
    private iframeListenersAttached = new WeakSet<Document>();
    private selectionCheckInterval: ReturnType<typeof setInterval> | null = null;
    private postMessageHandler: ((event: MessageEvent) => void) | null = null;
    private selectionCommitKeys = new Map<number, string>();
    private attachedCleanups = new Set<() => void>();
    private sectionCleanups = new Map<Document, Set<() => void>>();
    private lastTapNotifiedAt = 0;
    private externalReflowInput = false;
    private externalGestureActive = false;
    private externalGestureDoc: Document | null = null;
    private externalGestureCallback: ((selection: ReaderTextSelection) => void) | null = null;
    private externalGestureAnchor: ExternalSelectionGestureState | null = null;
    private externalGestureCommitTimer: number | null = null;
    private externalGestureReleaseTimer: number | null = null;
    private externalGestureGeneration = 0;
    private externalPendingCommit: {
        state: ExternalSelectionGestureState;
        doc: Document;
        generation: number;
    } | null = null;

    constructor(private readonly host: FoliateSelectionHost) {}

    /** True while an external pointer selection gesture owns the document. */
    hasActiveExternalGesture(): boolean {
        return this.externalGestureAnchor !== null;
    }

    getSelectionFromDocument(sectionIndex?: number): { text: string; cfi: string; sectionIndex: number; range: Range } | null {
        const view = this.host.getView();
        const book = this.host.getBook();
        if (!view || !book) {
            return null;
        }
        if (sectionIndex !== undefined && !isValidSectionIndex(sectionIndex)) {
            return null;
        }

        try {
            const contents = view.renderer?.getContents?.() || [];

            for (const content of contents) {
                if (!content || typeof content.index !== "number") continue;
                if (sectionIndex !== undefined && content.index !== sectionIndex) continue;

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

    /**
     * Reflow input can be owned by the runtime-managed parent-document
     * surface. In that mode iframe pointer/touch handlers (attached or
     * injected fallback) must not start their own selection gestures, while
     * keyboard selection and non-gesture selectionchange handling remain.
     */
    setExternalReflowInput(enabled: boolean): void {
        if (this.externalReflowInput === enabled) return;
        this.externalReflowInput = enabled;
        try {
            const contents = this.host.getView()?.renderer?.getContents?.() || [];
            for (const content of contents) {
                const doc = content?.doc as Document | undefined;
                if (doc) this.applyExternalReflowFlag(doc, enabled);
            }
        } catch {
            // Detached views have no documents to update.
        }
    }

    private applyExternalReflowFlag(doc: Document | null, enabled: boolean): void {
        if (!doc) return;
        try {
            if (enabled) (doc as any).__modu_reflow_external_input = true;
            else delete (doc as any).__modu_reflow_external_input;
        } catch {
            // Ignore documents that reject expando flags.
        }
        try {
            const root = doc.documentElement;
            if (root) {
                if (enabled) root.setAttribute('data-modu-reflow-external-input', 'true');
                else root.removeAttribute('data-modu-reflow-external-input');
                if (enabled) {
                    const html = root as HTMLElement;
                    if (html.style?.getPropertyValue?.('touch-action') === 'manipulation') {
                        html.style.removeProperty('touch-action');
                    }
                    const body = doc.body as HTMLElement | null;
                    if (body?.style?.getPropertyValue?.('touch-action') === 'manipulation') {
                        body.style.removeProperty('touch-action');
                    }
                }
            }
        } catch {
            // Cross-realm or minimal documents may not support DOM attributes.
        }
    }

    private isExternalReflowInputFor(doc: Document | null): boolean {
        if (this.externalReflowInput) return true;
        if (!doc) return false;
        try {
            if ((doc as any).__modu_reflow_external_input) return true;
            return Boolean(doc.documentElement?.hasAttribute?.('data-modu-reflow-external-input'));
        } catch {
            return false;
        }
    }

    setupIframeSelectionListener(
        callback: (selection: ReaderTextSelection) => void,
    ): void {
        this.externalGestureCallback = callback;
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
                        if (this.isExternalSelectionSuppressed(doc)) return;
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
                                        if (this.selectionCommitKeys.get(sectionIndex) === key) {
                                            return;
                                        }
                                        this.selectionCommitKeys.set(sectionIndex, key);
                                        this.host.setSelectionNavLockUntil(Date.now() + 2000);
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
                } else if (event.data?.type === "foliate-selection-nav-lock") {
                    const sectionIndex = event.data.sectionIndex;
                    if (
                        isValidSectionIndex(sectionIndex)
                        && contents.some((content: any) => content?.index === sectionIndex)
                    ) {
                        this.host.setSelectionNavLockUntil(Date.now() + 2000);
                    }
                } else if (event.data?.type === "foliate-selection-interaction-start") {
                    if (isValidSectionIndex(event.data.sectionIndex)) {
                        this.selectionCommitKeys.delete(event.data.sectionIndex);
                    }
                    this.host.onSelectionInteractionStart?.();
                } else if (event.data?.type === "foliate-selection-drag-confirmed") {
                    this.host.onSelectionDragConfirmed?.();
                } else if (event.data?.type === "foliate-selection-cleared") {
                    if (isValidSectionIndex(event.data.sectionIndex)) {
                        this.selectionCommitKeys.delete(event.data.sectionIndex);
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
        this.pruneDetachedSections(contents);
        const activeSectionIndexes = new Set(contents.map((content: any) => content?.index));
        for (const sectionIndex of [...this.selectionCommitKeys.keys()]) {
            if (!activeSectionIndexes.has(sectionIndex)) {
                this.selectionCommitKeys.delete(sectionIndex);
            }
        }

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

    private pruneDetachedSections(contents: any[]): void {
        const activeDocs = new Set<Document>();
        for (const content of contents) {
            if (content?.doc) activeDocs.add(content.doc as Document);
        }
        for (const [doc, cleanups] of [...this.sectionCleanups]) {
            if (activeDocs.has(doc)) continue;
            this.sectionCleanups.delete(doc);
            this.iframeListenersAttached.delete(doc);
            for (const cleanup of [...cleanups]) {
                cleanup();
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
            this.applyExternalReflowFlag(doc, this.externalReflowInput);

            if (!this.isExternalReflowInputFor(doc)) {
                if (doc.documentElement) {
                    doc.documentElement.style.touchAction = "manipulation";
                }
                if (doc.body) {
                    doc.body.style.touchAction = "manipulation";
                }
            }

            const sectionCleanups = new Set<() => void>();
            this.sectionCleanups.set(doc, sectionCleanups);
            const addCleanup = (cleanup: () => void): (() => void) => {
                let active = true;
                const wrapped = () => {
                    if (!active) return;
                    active = false;
                    sectionCleanups.delete(wrapped);
                    this.attachedCleanups.delete(wrapped);
                    cleanup();
                };
                sectionCleanups.add(wrapped);
                this.attachedCleanups.add(wrapped);
                return wrapped;
            };
            addCleanup(() => {
                try {
                    delete (doc as any).__modu_selection_attached;
                } catch {
                }
            });

            let lastSelectionKey = "";
            let lastKeyboardDragKey = "";
            let hasReportedSelection = false;
            let captureTimeout: number | null = null;
            let keyboardTimeout: number | null = null;
            let pointerReleaseHandled = false;
            let clickReleasePending = false;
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
            let keyboardInputSeq = 0;
            let keyboardGestureClosedSeq = 0;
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
                clickReleasePending = false;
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
                addCleanup(() => {
                    if (typeof target.removeEventListener === "function") {
                        target.removeEventListener(type, handler as EventListener, options);
                    }
                });
            };
            addCleanup(() => {
                clearCaptureTimer();
                clearKeyboardTimer();
                clearLongPressTimers();
            });
            const startInteraction = () => {
                clearCaptureTimer();
                clearKeyboardTimer();
                lastSelectionKey = "";
                lastKeyboardDragKey = "";
                this.selectionCommitKeys.delete(index);
                this.host.onSelectionInteractionStart?.();
            };
            const closeKeyboardGesture = () => {
                keyboardInteractionActive = false;
                keyboardGestureClosedSeq = keyboardInputSeq;
                lastKeyboardDragKey = "";
            };
            const startKeyboardInteraction = () => {
                keyboardInteractionActive = true;
                keyboardGestureClosedSeq = keyboardInputSeq;
                lastKeyboardDragKey = "";
                startInteraction();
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
            const confirmKeyboardSelectionDrag = (selectionKey: string) => {
                if (!selectionKey || selectionKey === lastKeyboardDragKey) return;
                lastKeyboardDragKey = selectionKey;
                this.host.onSelectionDragConfirmed?.();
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
            const releaseCaptureDelay = (
                active: { x: number; y: number; moved: boolean; dragConfirmed: boolean },
                clientX: number,
                clientY: number,
            ) => {
                const distance = Number.isFinite(clientX) && Number.isFinite(clientY)
                    ? selectionDistance(clientX - active.x, clientY - active.y)
                    : 0;
                const drag = active.moved || active.dragConfirmed || isDragDistance(distance);
                return drag ? SELECTION_CAPTURE_DELAY : SELECTION_CLICK_SETTLE_DELAY;
            };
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
                closeKeyboardGesture();
                lastKeyboardAt = 0;
                pointerReleaseHandled = false;
            };

            const scheduleSelectionCapture = (
                event?: MouseEvent | PointerEvent | TouchEvent,
                delay: number = SELECTION_CAPTURE_DELAY,
            ) => {
                clearCaptureTimer();
                if (this.isExternalSelectionSuppressed(doc)) return;
                const timerId = window.setTimeout(() => {
                    this.host.pendingTimeouts.delete(timerId);
                    captureTimeout = null;
                    clickReleasePending = false;
                    if (this.isExternalSelectionSuppressed(doc)) return;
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
                                this.selectionCommitKeys.delete(index);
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
                        if (this.selectionCommitKeys.get(index) === selectionKey) {
                            lastSelectionKey = selectionKey;
                            hasReportedSelection = true;
                            return;
                        }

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
                        this.selectionCommitKeys.set(index, selectionKey);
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
            const scheduleAutoSelectionCapture = () => {
                if (clickReleasePending) {
                    scheduleSelectionCapture(undefined, SELECTION_CLICK_SETTLE_DELAY);
                    clickReleasePending = true;
                } else {
                    scheduleSelectionCapture(undefined, SELECTION_CAPTURE_DELAY);
                }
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
                if (this.isExternalReflowInputFor(doc)) return;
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
                    pointerReleaseHandled = false;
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
                pointerReleaseHandled = false;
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
                if (this.isExternalReflowInputFor(doc)) return;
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
                if (this.isExternalReflowInputFor(doc)) return;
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
                pointerReleaseHandled = false;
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
                if (this.isExternalReflowInputFor(doc)) return;
                markTouchMoved(event.changedTouches?.[0] ?? event.touches?.[0]);
            }, { capture: true, passive: true });

            trackedAdd(win, "pointercancel", (event: PointerEvent) => {
                if (this.isExternalReflowInputFor(doc)) return;
                if (isTouchLike(event)) {
                    lastTouchEndedAt = Date.now();
                    lastTouchSelectionEndedAt = lastTouchEndedAt;
                    if (touchMoved) {
                        finishMovedTouchCancellation();
                        return;
                    }
                    touchSequenceActive = false;
                    probeLongPress(event);
                    return;
                }
                pointer = null;
                pointerReleaseHandled = false;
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
                if (this.isExternalReflowInputFor(doc)) return;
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
                if (this.isExternalReflowInputFor(doc)) return;
                lastTouchEndedAt = Date.now();
                lastTouchSelectionEndedAt = lastTouchEndedAt;
                touchSequenceActive = false;
                if (touchMoved) {
                    finishMovedTouchCancellation();
                    return;
                }
                probeLongPress(event);
            }, { capture: true, passive: true });

            trackedAdd(doc, "selectionchange", () => {
                if (this.isExternalSelectionSuppressed(doc)) return;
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
                    closeKeyboardGesture();
                    if (hasReportedSelection) scheduleAutoSelectionCapture();
                    return;
                }
                if (isExtensionKeyHeld()) {
                    if (keyboardInteractionActive) confirmKeyboardSelectionDrag(key);
                    return;
                }
                if (keyboardInteractionActive || Date.now() - lastKeyboardAt < 500) {
                    if (!keyboardInteractionActive) {
                        if (keyboardInputSeq <= keyboardGestureClosedSeq) {
                            scheduleKeyboardCommit();
                            return;
                        }
                        startKeyboardInteraction();
                    }
                    confirmKeyboardSelectionDrag(key);
                    scheduleKeyboardCommit();
                    return;
                }
                scheduleAutoSelectionCapture();
            }, true);

            trackedAdd(win, "mouseup", (event: MouseEvent) => {
                if (this.isExternalReflowInputFor(doc)) return;
                if (isCompatibilityMouse(event)) return;
                if (cancelledGesture) {
                    pointer = null;
                    pointerReleaseHandled = false;
                    return;
                }
                if (pointerReleaseHandled) {
                    pointerReleaseHandled = false;
                    return;
                }
                const active = pointer;
                pointer = null;
                clearCaptureTimer();
                const delay = active
                    ? releaseCaptureDelay(active, event.clientX, event.clientY)
                    : SELECTION_CAPTURE_DELAY;
                scheduleSelectionCapture(event, delay);
                clickReleasePending = active !== null && delay === SELECTION_CLICK_SETTLE_DELAY;
            }, true);

            trackedAdd(win, "pointerup", (event: PointerEvent) => {
                if (this.isExternalReflowInputFor(doc)) return;
                if (isTouchLike(event)) return;
                if (!event.isPrimary || event.button !== 0) {
                    pointer = null;
                    pointerReleaseHandled = false;
                    return;
                }
                if (cancelledGesture) {
                    pointer = null;
                    pointerReleaseHandled = false;
                    return;
                }
                const active = pointer;
                if (!active) {
                    pointer = null;
                    return;
                }
                const elapsed = Date.now() - active.at;
                const distance = selectionDistance(event.clientX - active.x, event.clientY - active.y);
                const isTap = isTapGesture({ distance, elapsed, moved: active.moved });
                pointer = null;
                pointerReleaseHandled = true;
                clearCaptureTimer();
                const delay = releaseCaptureDelay(active, event.clientX, event.clientY);
                scheduleSelectionCapture(event, delay);
                clickReleasePending = delay === SELECTION_CLICK_SETTLE_DELAY;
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
                    closeKeyboardGesture();
                    heldKeys.clear();
                    cancelledGesture = true;
                    lastKeyboardAt = 0;
                    return;
                }
                const wasExtending = isExtensionKeyHeld();
                keyboardInputSeq += 1;
                lastKeyboardAt = Date.now();
                heldKeys.add(event.key);
                const isSelectionKey = event.key === "Shift" || MOVEMENT_KEYS.has(event.key) || (event.ctrlKey && event.key.toLowerCase() === "a");
                if (isSelectionKey) {
                    cancelledGesture = false;
                    touchMoved = false;
                    clearCaptureTimer();
                    if (!wasExtending) lastKeyboardDragKey = "";
                    if (!keyboardInteractionActive) {
                        startKeyboardInteraction();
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
                const hadKeyboardInteraction = keyboardInteractionActive;
                closeKeyboardGesture();
                const isPureScrollKey = SCROLL_KEYS.has(event.key);
                const current = getCurrentSelection();
                if (hadKeyboardInteraction || (!isPureScrollKey && current)) {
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
                if (this.isExternalReflowInputFor(doc)) return;
                if (isTouchLike(event)) return;
                if (event && typeof event.isPrimary === "boolean" && !event.isPrimary) return;
                if (event && typeof event.button === "number" && event.button !== 0) {
                    pointer = null;
                    pointerReleaseHandled = false;
                    return;
                }
                if (cancelledGesture) {
                    pointer = null;
                    pointerReleaseHandled = false;
                    return;
                }
                const active = pointer;
                if (active && typeof event.pointerId === "number" && active.id !== event.pointerId) return;
                pointer = null;
                if (!active) return;
                pointerReleaseHandled = true;
                clearCaptureTimer();
                const localEvent = toIframeLocalEvent(event);
                const delay = releaseCaptureDelay(active, localEvent.clientX, localEvent.clientY);
                scheduleSelectionCapture(localEvent, delay);
                clickReleasePending = delay === SELECTION_CLICK_SETTLE_DELAY;
            };

            const handleOwnerPointerCancel = (event: PointerEvent) => {
                if (this.isExternalReflowInputFor(doc)) return;
                if (isTouchLike(event)) return;
                if (pointer && typeof event?.pointerId === "number" && pointer.id !== event.pointerId) return;
                if (!pointer) return;
                pointer = null;
                pointerReleaseHandled = false;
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
                if (this.isExternalReflowInputFor(doc)) return;
                if (isCompatibilityMouse(event)) return;
                if (cancelledGesture) {
                    pointer = null;
                    pointerReleaseHandled = false;
                    return;
                }
                if (pointerReleaseHandled) {
                    pointerReleaseHandled = false;
                    return;
                }
                const active = pointer;
                pointer = null;
                if (!active) return;
                clearCaptureTimer();
                const localEvent = toIframeLocalEvent(event);
                const delay = releaseCaptureDelay(active, localEvent.clientX, localEvent.clientY);
                scheduleSelectionCapture(localEvent, delay);
                clickReleasePending = delay === SELECTION_CLICK_SETTLE_DELAY;
            };

            const isFocusInsideSectionIframe = () => {
                try {
                    if (!ownerDocument) return false;
                    if (ownerDocument.visibilityState === "hidden") return false;

                    const innerDocument = iframe.contentDocument;
                    if (innerDocument && typeof innerDocument.hasFocus === "function" && innerDocument.hasFocus()) {
                        return true;
                    }

                    const parentHasFocus = typeof ownerDocument.hasFocus === "function"
                        ? ownerDocument.hasFocus()
                        : null;
                    if (parentHasFocus === false) return false;

                    return isComposedActiveElementWithinIframe(ownerDocument, iframe);
                } catch {
                    return false;
                }
            };
            const isOwnerDeactivationBlurTarget = (event?: Event) => {
                const target = event?.target ?? null;
                if (!target) return true;
                return target === ownerWindow || target === ownerDocument;
            };
            const handleOwnerBlur = (event?: Event) => {
                if (!isOwnerDeactivationBlurTarget(event)) return;
                if (isFocusInsideSectionIframe()) return;
                cancelForInterruption();
            };

            trackedAdd(ownerWindow, "pointerup", handleOwnerPointerUp, true);
            trackedAdd(ownerWindow, "pointercancel", handleOwnerPointerCancel, true);
            trackedAdd(ownerWindow, "mouseup", handleOwnerMouseUp, true);
            trackedAdd(ownerWindow, "blur", handleOwnerBlur, true);
            if (ownerDocument) {
                trackedAdd(ownerDocument, "pointerup", handleOwnerPointerUp, true);
                trackedAdd(ownerDocument, "pointercancel", handleOwnerPointerCancel, true);
                trackedAdd(ownerDocument, "mouseup", handleOwnerMouseUp, true);
                trackedAdd(ownerDocument, "blur", handleOwnerBlur, true);
                const onVisibility = () => {
                    if (ownerDocument.visibilityState === "hidden") cancelForInterruption();
                };
                trackedAdd(ownerDocument, "visibilitychange", onVisibility);
            }
        } catch {
        }
    }

    private injectSelectionScript(doc: Document, index: number): void {
        if ((doc as any).__modu_selection_attached_fallback) {
            return;
        }
        // Fallback listeners have no explicit teardown; they are document-scoped
        // and released when the replaced section document is collected. The
        // marker prevents reinjecting the script into the same document.
        (doc as any).__modu_selection_attached_fallback = true;
        this.applyExternalReflowFlag(doc, this.externalReflowInput);
        const script = doc.createElement("script");
        script.textContent = `
            (function() {
                let lastSelection = '';
                let lastSelectionKey = '';
                let lastSelectionPostedAt = -Infinity;
                let lastTapPostedAt = -Infinity;
                let captureTimer = null;
                let keyboardTimer = null;
                let pointer = null;
                let touchInputContext = false;
                let pointerReleaseHandled = false;
                let clickReleasePending = false;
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
                let touchStartSelectionKey = '';
                let cancelledGesture = false;
                let keyboardInteractionActive = false;
                let keyboardInputSeq = 0;
                let keyboardGestureClosedSeq = 0;
                let lastKeyboardAt = 0;
                let lastKeyboardDragKey = '';
                const heldKeys = new Set();
                const longPressTimers = new Set();
                const nodeIds = new WeakMap();
                let nextNodeId = 1;
                const CAPTURE_DELAY = 12;
                const CLICK_SETTLE_DELAY = 400;
                const TOUCH_SETTLE_DELAY = 260;
                const KEYBOARD_SETTLE_DELAY = 180;
                const TAP_MAX_DISTANCE = 10;
                const TAP_MAX_DURATION = 400;
                const COMPAT_WINDOW = 1000;
                const MOVEMENT_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
                const SCROLL_KEYS = new Set([' ', 'PageUp', 'PageDown']);

                function isExternalSelectionSuppressed() {
                    return Boolean(
                        document.__modu_external_selection_active
                        || document.documentElement?.hasAttribute?.('data-modu-external-selection-active')
                    );
                }

                function isExternalReflowInput() {
                    return Boolean(
                        document.__modu_reflow_external_input
                        || document.documentElement?.hasAttribute?.('data-modu-reflow-external-input')
                    );
                }

                function isNodeObject(value) {
                    return Boolean(value) && (typeof value === 'object' || typeof value === 'function');
                }

                function nodeId(node) {
                    if (!isNodeObject(node)) return '';
                    var id = nodeIds.get(node);
                    if (!id) {
                        id = nextNodeId++;
                        nodeIds.set(node, id);
                    }
                    return String(id);
                }

                function selectionData() {
                    var sel = document.getSelection();
                    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
                    var text = sel.toString().trim();
                    if (!text) return null;
                    return { sel: sel, text: text, range: sel.getRangeAt(0) };
                }

                function selectionKeyOf(data) {
                    if (!data) return '';
                    var range = data.range;
                    var startOffset = range && typeof range.startOffset === 'number' ? range.startOffset : 0;
                    var endOffset = range && typeof range.endOffset === 'number' ? range.endOffset : 0;
                    if (!range || !isNodeObject(range.startContainer) || !isNodeObject(range.endContainer)) {
                        return data.text + '|' + startOffset + '|' + endOffset;
                    }
                    return data.text
                        + '|' + nodeId(range.startContainer) + ':' + startOffset
                        + '|' + nodeId(range.endContainer) + ':' + endOffset;
                }

                function currentSelectionKey() {
                    return selectionKeyOf(selectionData());
                }

                function isEditableEventTarget(target) {
                    var element = target;
                    return Boolean(element && (
                        element.tagName === 'INPUT'
                        || element.tagName === 'TEXTAREA'
                        || element.isContentEditable
                    ));
                }

                function isExtensionKeyHeld() {
                    return heldKeys.has('Shift')
                        || Array.from(heldKeys).some(function(k) { return MOVEMENT_KEYS.has(k); });
                }

                function hasRecentTouchEnd() {
                    return lastTouchEndedAt > 0
                        && lastNonTouchDownAt < lastTouchEndedAt
                        && Date.now() - lastTouchEndedAt <= COMPAT_WINDOW;
                }

                function hasRecentTouchSelectionEnd() {
                    return lastTouchSelectionEndedAt > 0
                        && lastNonTouchDownAt < lastTouchSelectionEndedAt
                        && Date.now() - lastTouchSelectionEndedAt <= COMPAT_WINDOW;
                }

                function isCompatibilityMouse(e) {
                    return hasRecentTouchEnd() && !(e && e.pointerType);
                }

                function clearCapture() {
                    if (captureTimer !== null) {
                        clearTimeout(captureTimer);
                        captureTimer = null;
                    }
                    clickReleasePending = false;
                }

                function clearKeyboard() {
                    if (keyboardTimer !== null) {
                        clearTimeout(keyboardTimer);
                        keyboardTimer = null;
                    }
                }

                function clearLongPressTimers() {
                    longPressTimers.forEach(function(timerId) {
                        clearTimeout(timerId);
                    });
                    longPressTimers.clear();
                }

                function clearGestureState() {
                    clearCapture();
                    clearKeyboard();
                    clearLongPressTimers();
                    pointer = null;
                    touchInputContext = false;
                    touchSequenceActive = false;
                    touchMoved = false;
                    touchSelectionStarted = false;
                    touchDragInteractionStarted = false;
                    pendingLongPress = false;
                    touchStartSelectionKey = '';
                    lastTouchSelectionEndedAt = 0;
                    heldKeys.clear();
                    closeKeyboardGesture();
                    lastKeyboardAt = 0;
                    pointerReleaseHandled = false;
                }

                function emitStart() {
                    window.parent.postMessage({
                        type: 'foliate-selection-interaction-start',
                        sectionIndex: ${index},
                    }, '*');
                }

                function emitDragConfirmed() {
                    window.parent.postMessage({
                        type: 'foliate-selection-drag-confirmed',
                        sectionIndex: ${index},
                    }, '*');
                }

                function confirmKeyboardSelectionDrag(key) {
                    if (!key || key === lastKeyboardDragKey) return;
                    lastKeyboardDragKey = key;
                    emitDragConfirmed();
                }

                function emitNavLock() {
                    window.parent.postMessage({
                        type: 'foliate-selection-nav-lock',
                        sectionIndex: ${index},
                    }, '*');
                }

                function startInteraction() {
                    clearCapture();
                    clearKeyboard();
                    clearLongPressTimers();
                    lastSelectionKey = '';
                    lastKeyboardDragKey = '';
                    emitStart();
                }

                function closeKeyboardGesture() {
                    keyboardInteractionActive = false;
                    keyboardGestureClosedSeq = keyboardInputSeq;
                    lastKeyboardDragKey = '';
                }

                function startKeyboardInteraction() {
                    keyboardInteractionActive = true;
                    keyboardGestureClosedSeq = keyboardInputSeq;
                    lastKeyboardDragKey = '';
                    startInteraction();
                }

                function startTouchInteraction() {
                    touchSelectionStarted = true;
                    touchDragInteractionStarted = false;
                    startInteraction();
                }

                function postSelection(clientX, clientY) {
                    if (isExternalSelectionSuppressed()) return false;
                    var data = selectionData();
                    if (!data) {
                        if (lastSelection) {
                            window.parent.postMessage({
                                type: 'foliate-selection-cleared',
                                sectionIndex: ${index},
                            }, '*');
                        }
                        lastSelection = '';
                        lastSelectionKey = '';
                        return false;
                    }
                    var rect = { left: 0, top: 0, width: 0, height: 0 };
                    try {
                        if (data.range && typeof data.range.getBoundingClientRect === 'function') {
                            var measured = data.range.getBoundingClientRect();
                            if (measured) rect = measured;
                        }
                    } catch (err) {
                    }
                    lastSelection = data.text;
                    lastSelectionKey = selectionKeyOf(data);
                    lastSelectionPostedAt = Date.now();
                    window.parent.postMessage({
                        type: 'foliate-selection',
                        sectionIndex: ${index},
                        text: data.text,
                        clientX: Number.isFinite(clientX) ? clientX : rect.left + rect.width / 2,
                        clientY: Number.isFinite(clientY) ? clientY : rect.top,
                        rect: {
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                        },
                    }, '*');
                    if (touchInputContext) {
                        touchSelectionStarted = false;
                        touchDragInteractionStarted = false;
                    }
                    return true;
                }

                function scheduleCapture(delay, x, y) {
                    clearCapture();
                    if (isExternalSelectionSuppressed()) return;
                    captureTimer = setTimeout(function() {
                        captureTimer = null;
                        clickReleasePending = false;
                        if (isExternalSelectionSuppressed()) return;
                        if (cancelledGesture || pointer || touchMoved || touchSequenceActive) return;
                        postSelection(x, y);
                    }, delay);
                }

                function scheduleTouchSettle(x, y) {
                    scheduleCapture(TOUCH_SETTLE_DELAY, x, y);
                }

                function scheduleAutoCapture() {
                    if (isExternalSelectionSuppressed()) return;
                    if (clickReleasePending) {
                        scheduleCapture(CLICK_SETTLE_DELAY);
                        clickReleasePending = true;
                    } else {
                        scheduleCapture(CAPTURE_DELAY);
                    }
                }

                function scheduleKeyboard() {
                    clearKeyboard();
                    keyboardTimer = setTimeout(function() {
                        keyboardTimer = null;
                        if (cancelledGesture || pointer || touchMoved || touchSequenceActive) return;
                        if (isExtensionKeyHeld()) return;
                        scheduleCapture(0);
                    }, KEYBOARD_SETTLE_DELAY);
                }

                function probeLongPress(x, y) {
                    if (touchMoved || cancelledGesture) return;
                    clearLongPressTimers();
                    pendingLongPress = true;
                    var check = function() {
                        if (!pendingLongPress || touchMoved) return;
                        var key = currentSelectionKey();
                        if (!key || key === touchStartSelectionKey) return;
                        pendingLongPress = false;
                        cancelledGesture = false;
                        touchInputContext = true;
                        if (!touchSelectionStarted) {
                            startTouchInteraction();
                        }
                        scheduleTouchSettle(x, y);
                    };
                    var firstTimer = setTimeout(function() {
                        longPressTimers.delete(firstTimer);
                        check();
                    }, 30);
                    longPressTimers.add(firstTimer);
                    var secondTimer = setTimeout(function() {
                        longPressTimers.delete(secondTimer);
                        if (!pendingLongPress || touchMoved) return;
                        check();
                        if (pendingLongPress) pendingLongPress = false;
                    }, 80);
                    longPressTimers.add(secondTimer);
                }

                function finishMovedTouchCancellation() {
                    touchSequenceActive = false;
                    touchMoved = false;
                    touchInputContext = false;
                    touchSelectionStarted = false;
                    touchDragInteractionStarted = false;
                    pendingLongPress = false;
                    clearCapture();
                    clearKeyboard();
                    clearLongPressTimers();
                    touchStartSelectionKey = currentSelectionKey();
                    lastTouchSelectionEndedAt = lastTouchEndedAt;
                }

                function onTouchStart(e) {
                    if (isExternalReflowInput()) return;
                    var t = (e.changedTouches && e.changedTouches[0])
                        || (e.touches && e.touches[0])
                        || null;
                    touchStartAt = Date.now();
                    touchStartSelectionKey = currentSelectionKey();
                    lastTouchSelectionEndedAt = 0;
                    cancelledGesture = false;
                    clearCapture();
                    clearKeyboard();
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
                    pointerReleaseHandled = false;
                    if (t) {
                        lastTouchStartX = t.clientX;
                        lastTouchStartY = t.clientY;
                    }
                }

                function onTouchMove(e) {
                    if (isExternalReflowInput()) return;
                    var t = (e.changedTouches && e.changedTouches[0])
                        || (e.touches && e.touches[0])
                        || null;
                    if (!t) return;
                    if (Math.hypot(t.clientX - lastTouchStartX, t.clientY - lastTouchStartY) > TAP_MAX_DISTANCE) {
                        touchMoved = true;
                        pendingLongPress = false;
                        touchInputContext = false;
                        touchSelectionStarted = false;
                        touchDragInteractionStarted = false;
                        clearCapture();
                        clearKeyboard();
                        clearLongPressTimers();
                    }
                }

                function handleKeyDown(e) {
                    if (isEditableEventTarget(e.target)) return;
                    touchInputContext = false;
                    lastTouchEndedAt = 0;
                    lastTouchSelectionEndedAt = 0;
                    if (e.key === 'Escape') {
                        clearCapture();
                        clearKeyboard();
                        clearLongPressTimers();
                        closeKeyboardGesture();
                        heldKeys.clear();
                        cancelledGesture = true;
                        lastKeyboardAt = 0;
                        return;
                    }
                    var wasExtending = isExtensionKeyHeld();
                    keyboardInputSeq += 1;
                    lastKeyboardAt = Date.now();
                    heldKeys.add(e.key);
                    var isSelectionKey = e.key === 'Shift'
                        || MOVEMENT_KEYS.has(e.key)
                        || (e.ctrlKey && e.key.toLowerCase() === 'a');
                    if (isSelectionKey) {
                        cancelledGesture = false;
                        touchMoved = false;
                        clearCapture();
                        if (!wasExtending) lastKeyboardDragKey = '';
                        if (!keyboardInteractionActive) {
                            startKeyboardInteraction();
                        }
                    }
                    if (isExtensionKeyHeld()) {
                        clearKeyboard();
                    }
                }

                function handleKeyUp(e) {
                    if (cancelledGesture) return;
                    if (e.key === 'Escape') return;
                    if (isEditableEventTarget(e.target)) return;
                    touchInputContext = false;
                    heldKeys.delete(e.key);
                    if (isExtensionKeyHeld()) return;
                    var hadKeyboardInteraction = keyboardInteractionActive;
                    closeKeyboardGesture();
                    var isPureScrollKey = SCROLL_KEYS.has(e.key);
                    var current = selectionData();
                    if (hadKeyboardInteraction || (!isPureScrollKey && current)) {
                        scheduleKeyboard();
                    }
                }

                function cancelForInterruption() {
                    clearGestureState();
                    cancelledGesture = true;
                }

                function handlePointerCancel(e) {
                    if (e.pointerType === 'touch') {
                        lastTouchEndedAt = Date.now();
                        lastTouchSelectionEndedAt = lastTouchEndedAt;
                        if (touchMoved) {
                            finishMovedTouchCancellation();
                            return;
                        }
                        touchSequenceActive = false;
                        probeLongPress(e.clientX, e.clientY);
                        return;
                    }
                    pointer = null;
                    pointerReleaseHandled = false;
                    cancelledGesture = true;
                    clearCapture();
                    clearKeyboard();
                    clearLongPressTimers();
                    touchInputContext = false;
                    touchSequenceActive = false;
                    touchSelectionStarted = false;
                    touchDragInteractionStarted = false;
                    pendingLongPress = false;
                }

                function releasePointerAt(e, clientX, clientY) {
                    if (e.pointerType === 'touch') return;
                    if (e.isPrimary === false || (typeof e.button === 'number' && e.button !== 0)) {
                        pointer = null;
                        pointerReleaseHandled = false;
                        return;
                    }
                    if (cancelledGesture) {
                        pointer = null;
                        pointerReleaseHandled = false;
                        return;
                    }
                    var active = pointer;
                    if (!active) {
                        pointer = null;
                        return;
                    }
                    var elapsed = Date.now() - active.at;
                    var distance = Math.hypot(clientX - active.x, clientY - active.y);
                    var isTap = !active.moved && elapsed <= TAP_MAX_DURATION && distance <= TAP_MAX_DISTANCE;
                    pointer = null;
                    pointerReleaseHandled = true;
                    clearCapture();
                    var drag = active.moved || active.confirmed || distance > TAP_MAX_DISTANCE;
                    scheduleCapture(drag ? CAPTURE_DELAY : CLICK_SETTLE_DELAY, clientX, clientY);
                    clickReleasePending = !drag;
                    if (!isTap) return;
                    if (Date.now() - lastSelectionPostedAt < 420) return;
                    if (Date.now() - lastTapPostedAt < 150) return;
                    lastTapPostedAt = Date.now();
                    window.parent.postMessage({
                        type: 'foliate-tap',
                        sectionIndex: ${index},
                        hasSelection: Boolean(selectionData()),
                    }, '*');
                }

                function releaseMouseAt(e, clientX, clientY) {
                    if (isCompatibilityMouse(e)) return;
                    if (cancelledGesture) {
                        pointer = null;
                        pointerReleaseHandled = false;
                        return;
                    }
                    if (pointerReleaseHandled) {
                        pointerReleaseHandled = false;
                        return;
                    }
                    var active = pointer;
                    pointer = null;
                    if (!active) {
                        clearCapture();
                        scheduleCapture(CAPTURE_DELAY, clientX, clientY);
                        clickReleasePending = false;
                        return;
                    }
                    clearCapture();
                    var distance = Math.hypot(clientX - active.x, clientY - active.y);
                    var drag = active.moved || active.confirmed || distance > TAP_MAX_DISTANCE;
                    scheduleCapture(drag ? CAPTURE_DELAY : CLICK_SETTLE_DELAY, clientX, clientY);
                    clickReleasePending = !drag;
                }

                function toLocalPoint(e) {
                    var x = e && typeof e.clientX === 'number' ? e.clientX : 0;
                    var y = e && typeof e.clientY === 'number' ? e.clientY : 0;
                    try {
                        var frame = window.frameElement;
                        if (frame && typeof frame.getBoundingClientRect === 'function') {
                            var rect = frame.getBoundingClientRect();
                            x = x - rect.left;
                            y = y - rect.top;
                        }
                    } catch (err) {
                    }
                    return { x: x, y: y };
                }

                function isFocusInsideIframe() {
                    try {
                        var parentWindow = window.parent;
                        if (!parentWindow || parentWindow === window) return false;
                        var parentDoc = parentWindow.document;
                        if (!parentDoc) return false;
                        if (parentDoc.visibilityState === 'hidden') return false;
                        if (typeof document.hasFocus === 'function' && document.hasFocus()) return true;
                        var parentHasFocus = typeof parentDoc.hasFocus === 'function' ? parentDoc.hasFocus() : null;
                        if (parentHasFocus === false) return false;
                        var frame = window.frameElement;
                        if (!frame) return false;
                        var node = frame;
                        while (node) {
                            if (node === parentDoc.activeElement) return true;
                            var root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
                            var host = root && root.host ? root.host : null;
                            node = host === node ? null : host;
                        }
                        return false;
                    } catch (err) {
                        return false;
                    }
                }

                function isParentDeactivationBlurTarget(e) {
                    var target = e && e.target ? e.target : null;
                    if (!target) return true;
                    try {
                        var parentWindow = window.parent;
                        if (!parentWindow) return false;
                        if (target === parentWindow) return true;
                        var parentDoc = parentWindow.document;
                        if (parentDoc && target === parentDoc) return true;
                    } catch (err) {
                    }
                    return false;
                }

                function handleParentBlur(e) {
                    if (!isParentDeactivationBlurTarget(e)) return;
                    if (isFocusInsideIframe()) return;
                    cancelForInterruption();
                }

                function addParentListener(target, type, handler, options) {
                    try {
                        if (target && typeof target.addEventListener === 'function') {
                            target.addEventListener(type, handler, options);
                        }
                    } catch (err) {
                    }
                }

                (function attachParentListeners() {
                    var parentWindow = null;
                    try {
                        parentWindow = window.parent;
                    } catch (err) {
                        return;
                    }
                    if (!parentWindow || parentWindow === window) return;
                    addParentListener(parentWindow, 'pointerup', function(e) {
                        if (isExternalReflowInput()) return;
                        if (e && e.pointerType === 'touch') return;
                        var point = toLocalPoint(e);
                        releasePointerAt(e, point.x, point.y);
                    }, true);
                    addParentListener(parentWindow, 'pointercancel', function(e) {
                        if (isExternalReflowInput()) return;
                        handlePointerCancel(e);
                    }, true);
                    addParentListener(parentWindow, 'mouseup', function(e) {
                        if (isExternalReflowInput()) return;
                        if (isCompatibilityMouse(e)) return;
                        if (cancelledGesture) {
                            pointer = null;
                            pointerReleaseHandled = false;
                            return;
                        }
                        if (pointerReleaseHandled) {
                            pointerReleaseHandled = false;
                            return;
                        }
                        if (!pointer) return;
                        var point = toLocalPoint(e);
                        releaseMouseAt(e, point.x, point.y);
                    }, true);
                    addParentListener(parentWindow, 'blur', handleParentBlur, true);
                    var parentDoc = null;
                    try {
                        parentDoc = parentWindow.document;
                    } catch (err) {
                    }
                    if (!parentDoc) return;
                    addParentListener(parentDoc, 'blur', handleParentBlur, true);
                    addParentListener(parentDoc, 'pointerup', function(e) {
                        if (isExternalReflowInput()) return;
                        if (e && e.pointerType === 'touch') return;
                        var point = toLocalPoint(e);
                        releasePointerAt(e, point.x, point.y);
                    }, true);
                    addParentListener(parentDoc, 'pointercancel', function(e) {
                        if (isExternalReflowInput()) return;
                        handlePointerCancel(e);
                    }, true);
                    addParentListener(parentDoc, 'mouseup', function(e) {
                        if (isExternalReflowInput()) return;
                        if (isCompatibilityMouse(e)) return;
                        if (cancelledGesture) {
                            pointer = null;
                            pointerReleaseHandled = false;
                            return;
                        }
                        if (pointerReleaseHandled) {
                            pointerReleaseHandled = false;
                            return;
                        }
                        if (!pointer) return;
                        var point = toLocalPoint(e);
                        releaseMouseAt(e, point.x, point.y);
                    }, true);
                    addParentListener(parentDoc, 'visibilitychange', function() {
                        try {
                            if (parentDoc.visibilityState === 'hidden') cancelForInterruption();
                        } catch (err) {
                        }
                    }, false);
                })();

                document.addEventListener('contextmenu', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                }, true);

                document.addEventListener('dblclick', function(e) {
                    e.preventDefault();
                }, true);

                document.addEventListener('pointerdown', function(e) {
                    if (isExternalReflowInput()) return;
                    if (!e.isPrimary || e.button !== 0) return;
                    if (e.pointerType === 'touch') {
                        cancelledGesture = false;
                        touchMoved = false;
                        lastTouchSelectionEndedAt = 0;
                        pointerReleaseHandled = false;
                        clearCapture();
                        clearKeyboard();
                        clearLongPressTimers();
                        heldKeys.clear();
                        keyboardInteractionActive = false;
                        lastKeyboardAt = 0;
                        return;
                    }
                    cancelledGesture = false;
                    clearCapture();
                    clearKeyboard();
                    clearLongPressTimers();
                    heldKeys.clear();
                    keyboardInteractionActive = false;
                    lastKeyboardAt = 0;
                    lastTouchEndedAt = 0;
                    lastTouchSelectionEndedAt = 0;
                    lastNonTouchDownAt = Date.now();
                    pointerReleaseHandled = false;
                    pointer = {
                        id: typeof e.pointerId === 'number' ? e.pointerId : 1,
                        x: e.clientX,
                        y: e.clientY,
                        at: Date.now(),
                        moved: false,
                        confirmed: false,
                    };
                    touchInputContext = false;
                    touchSequenceActive = false;
                    touchMoved = false;
                    touchSelectionStarted = false;
                    touchDragInteractionStarted = false;
                    pendingLongPress = false;
                    startInteraction();
                }, true);

                document.addEventListener('pointermove', function(e) {
                    if (isExternalReflowInput()) return;
                    if (e.pointerType === 'touch' && pointer === null) return;
                    if (!pointer) return;
                    if (typeof e.pointerId === 'number' && e.pointerId !== pointer.id) return;
                    var distance = Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y);
                    if (distance > TAP_MAX_DISTANCE) {
                        pointer.moved = true;
                        if (!pointer.confirmed) {
                            pointer.confirmed = true;
                            emitDragConfirmed();
                        }
                    }
                }, true);

                document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
                document.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });

                document.addEventListener('pointercancel', function(e) {
                    if (isExternalReflowInput()) return;
                    handlePointerCancel(e);
                }, true);

                document.addEventListener('touchend', function(e) {
                    if (isExternalReflowInput()) return;
                    lastTouchEndedAt = Date.now();
                    touchSequenceActive = false;
                    if (touchMoved) {
                        finishMovedTouchCancellation();
                        return;
                    }
                    lastTouchSelectionEndedAt = lastTouchEndedAt;
                    var t = (e.changedTouches && e.changedTouches[0])
                        || (e.touches && e.touches[0])
                        || null;
                    var current = selectionData();
                    if (!current) {
                        if (lastSelection) scheduleCapture(CAPTURE_DELAY);
                    } else if (touchInputContext || touchSelectionStarted) {
                        scheduleTouchSettle(t ? t.clientX : undefined, t ? t.clientY : undefined);
                    }
                    var elapsed = Date.now() - touchStartAt;
                    var distance = t ? Math.hypot(t.clientX - lastTouchStartX, t.clientY - lastTouchStartY) : 0;
                    var isTap = !touchMoved && elapsed <= TAP_MAX_DURATION && distance <= TAP_MAX_DISTANCE;
                    if (!isTap) return;
                    if (Date.now() - lastSelectionPostedAt < 420) return;
                    if (Date.now() - lastTapPostedAt < 150) return;
                    lastTapPostedAt = Date.now();
                    window.parent.postMessage({
                        type: 'foliate-tap',
                        sectionIndex: ${index},
                        hasSelection: Boolean(current),
                    }, '*');
                }, { capture: true, passive: true });

                document.addEventListener('touchcancel', function(e) {
                    if (isExternalReflowInput()) return;
                    lastTouchEndedAt = Date.now();
                    lastTouchSelectionEndedAt = lastTouchEndedAt;
                    touchSequenceActive = false;
                    if (touchMoved) {
                        finishMovedTouchCancellation();
                        return;
                    }
                    var t = (e.changedTouches && e.changedTouches[0])
                        || (e.touches && e.touches[0])
                        || null;
                    probeLongPress(t ? t.clientX : undefined, t ? t.clientY : undefined);
                }, { capture: true, passive: true });

                document.addEventListener('mouseup', function(e) {
                    if (isExternalReflowInput()) return;
                    releaseMouseAt(e, e.clientX, e.clientY);
                }, true);

                document.addEventListener('pointerup', function(e) {
                    if (isExternalReflowInput()) return;
                    releasePointerAt(e, e.clientX, e.clientY);
                }, true);

                document.addEventListener('selectionchange', function() {
                    if (isExternalSelectionSuppressed()) return;
                    var data = selectionData();
                    var nonCollapsed = Boolean(data);
                    if (nonCollapsed) emitNavLock();
                    if (pointer) return;
                    if (touchMoved) return;
                    var key = nonCollapsed ? selectionKeyOf(data) : '';
                    if (!nonCollapsed) touchStartSelectionKey = '';
                    var touchSelectionChanged = Boolean(key) && key !== touchStartSelectionKey;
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
                            if (lastSelection) scheduleCapture(CAPTURE_DELAY);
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
                            if (key && key !== lastSelectionKey && !touchDragInteractionStarted) {
                                touchDragInteractionStarted = true;
                                touchSelectionStarted = true;
                                startInteraction();
                            }
                        }
                        pendingLongPress = false;
                        scheduleTouchSettle();
                        return;
                    }
                    if (!touchSequenceActive && nonCollapsed && hasRecentTouchSelectionEnd()) {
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
                        closeKeyboardGesture();
                        if (lastSelection) scheduleAutoCapture();
                        return;
                    }
                    if (isExtensionKeyHeld()) {
                        if (keyboardInteractionActive) confirmKeyboardSelectionDrag(key);
                        return;
                    }
                    if (keyboardInteractionActive || Date.now() - lastKeyboardAt < 500) {
                        if (!keyboardInteractionActive) {
                            if (keyboardInputSeq <= keyboardGestureClosedSeq) {
                                scheduleKeyboard();
                                return;
                            }
                            startKeyboardInteraction();
                        }
                        confirmKeyboardSelectionDrag(key);
                        scheduleKeyboard();
                        return;
                    }
                    scheduleAutoCapture();
                }, true);

                document.addEventListener('keydown', handleKeyDown, true);
                document.addEventListener('keyup', handleKeyUp, true);

                if (typeof window.addEventListener === 'function') {
                    window.addEventListener('pagehide', cancelForInterruption);
                    window.addEventListener('unload', cancelForInterruption);
                    window.addEventListener('blur', cancelForInterruption);
                }
            })();
        `;

        if (doc.head) {
            doc.head.appendChild(script);
        } else if (doc.body) {
            doc.body.appendChild(script);
        }
    }

    private suppressExternalDocument(doc: Document | null, active: boolean): void {
        if (!doc) return;
        try {
            (doc as any).__modu_external_selection_active = active;
        } catch {
        }
        try {
            const root = doc.documentElement;
            if (root) {
                if (active) root.setAttribute('data-modu-external-selection-active', 'true');
                else root.removeAttribute('data-modu-external-selection-active');
            }
        } catch {
            // Cross-realm or minimal documents may not support DOM attributes.
        }
    }

    private setExternalSelectionSuppressed(doc: Document | null, active: boolean): void {
        this.externalGestureActive = active;
        if (doc && active) this.externalGestureDoc = doc;
        this.suppressExternalDocument(doc, active);
    }

    private isExternalSelectionSuppressed(doc: Document | null): boolean {
        if (!doc) return false;
        if (this.externalGestureActive && this.externalGestureDoc === doc) return true;
        try {
            if ((doc as any).__modu_external_selection_active) return true;
            return Boolean(doc.documentElement?.hasAttribute?.('data-modu-external-selection-active'));
        } catch {
            return false;
        }
    }

    private getDocumentSelection(doc: Document | null): Selection | null {
        if (!doc) return null;
        try {
            return doc.getSelection?.() ?? null;
        } catch {
            return null;
        }
    }

    private hasNonCollapsedSelection(doc: Document | null): boolean {
        const selection = this.getDocumentSelection(doc);
        if (!selection) return false;
        try {
            return Boolean(!selection.isCollapsed && selection.rangeCount > 0);
        } catch {
            return false;
        }
    }

    private readSelectionSnapshot(
        sectionIndex: number,
        doc: Document | null,
    ): { text: string; cfi: string; range: Range; key: string } | null {
        if (!doc || !isValidSectionIndex(sectionIndex)) return null;
        try {
            const selection = doc.getSelection();
            if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
            const text = selection.toString().trim();
            if (!text) return null;
            const range = selection.getRangeAt(0);
            const cfi = this.host.getCFIFromRange(sectionIndex, range);
            if (!cfi) return null;
            return {
                text,
                cfi,
                range,
                key: selectionIdentityKey({ sectionIndex, cfi, text }),
            };
        } catch {
            return null;
        }
    }

    private clearExternalCommitTimer(): void {
        if (this.externalGestureCommitTimer !== null) {
            window.clearTimeout(this.externalGestureCommitTimer);
            this.host.pendingTimeouts.delete(this.externalGestureCommitTimer);
            this.externalGestureCommitTimer = null;
        }
        this.externalPendingCommit = null;
    }

    private clearExternalReleaseTimer(): void {
        if (this.externalGestureReleaseTimer !== null) {
            window.clearTimeout(this.externalGestureReleaseTimer);
            this.host.pendingTimeouts.delete(this.externalGestureReleaseTimer);
            this.externalGestureReleaseTimer = null;
        }
    }

    private scheduleExternalSuppressionRelease(doc: Document | null, generation: number): void {
        if (!doc) {
            this.externalGestureActive = false;
            this.externalGestureDoc = null;
            return;
        }
        this.clearExternalReleaseTimer();
        const timerId = window.setTimeout(() => {
            this.host.pendingTimeouts.delete(timerId);
            if (this.externalGestureReleaseTimer === timerId) {
                this.externalGestureReleaseTimer = null;
            }
            if (this.externalGestureGeneration !== generation) return;
            this.externalGestureActive = false;
            if (this.externalGestureDoc === doc) this.externalGestureDoc = null;
            this.suppressExternalDocument(doc, false);
        }, 0);
        this.externalGestureReleaseTimer = timerId;
        this.host.pendingTimeouts.add(timerId);
    }

    private collapseExternalSelection(doc: Document | null, anchor: ReflowCaret): void {
        if (!doc) return;
        try {
            setSelectionFromCaret(doc, anchor, anchor);
        } catch {
        }
        const selection = this.getDocumentSelection(doc);
        if (!selection) return;
        try {
            if (!selection.isCollapsed && selection.rangeCount > 0 && typeof selection.removeAllRanges === "function") {
                selection.removeAllRanges();
            }
        } catch {
        }
    }

    private syncExternalSelectionState(state: ExternalSelectionGestureState, drag: boolean): void {
        const snapshot = this.readSelectionSnapshot(state.sectionIndex, state.doc);
        if (snapshot) {
            state.hadLiveSelection = true;
            if (state.staleSelectionKey) {
                const sameAsStale = snapshot.key === state.staleSelectionKey;
                if (!sameAsStale || drag) {
                    if (this.selectionCommitKeys.get(state.sectionIndex) === state.staleSelectionKey) {
                        this.selectionCommitKeys.delete(state.sectionIndex);
                    }
                    state.staleSelectionKey = null;
                }
            }
            return;
        }
        if (state.staleSelectionKey) {
            if (this.selectionCommitKeys.get(state.sectionIndex) === state.staleSelectionKey) {
                this.selectionCommitKeys.delete(state.sectionIndex);
            }
            state.staleSelectionKey = null;
        }
    }

    private abortExternalGestureState(
        state: ExternalSelectionGestureState,
        generation: number,
    ): void {
        const doc = state.doc;
        try {
            const partial = this.readSelectionSnapshot(state.sectionIndex, doc);
            if (partial) {
                this.selectionCommitKeys.set(state.sectionIndex, partial.key);
            }
            this.collapseExternalSelection(doc, state.anchor);
            if ((state.hadLiveSelection || partial) && !state.clearedNotified) {
                state.clearedNotified = true;
                this.host.onSelectionCleared?.();
            }
            this.externalGestureActive = true;
            this.externalGestureDoc = doc;
            this.suppressExternalDocument(doc, true);
            this.scheduleExternalSuppressionRelease(doc, generation);
        } catch {
            this.externalGestureActive = false;
            if (this.externalGestureDoc === doc) this.externalGestureDoc = null;
            this.suppressExternalDocument(doc, false);
        }
    }

    private commitExternalSelection(
        state: ExternalSelectionGestureState,
        doc: Document,
        callback: ((selection: ReaderTextSelection) => void) | null,
        tap: boolean,
    ): void {
        const snapshot = this.readSelectionSnapshot(state.sectionIndex, doc);
        if (!snapshot) {
            if (state.hadLiveSelection && !state.clearedNotified) {
                state.clearedNotified = true;
                this.host.onSelectionCleared?.();
            }
            if (state.staleSelectionKey) {
                this.selectionCommitKeys.set(state.sectionIndex, state.staleSelectionKey);
            }
            return;
        }
        const sameAsStale = Boolean(state.staleSelectionKey && snapshot.key === state.staleSelectionKey);
        if (sameAsStale && (tap || (!state.moved && !state.dragConfirmed))) {
            this.selectionCommitKeys.set(state.sectionIndex, snapshot.key);
            if (state.hadLiveSelection && !state.clearedNotified) {
                state.clearedNotified = true;
                this.host.onSelectionCleared?.();
            }
            return;
        }
        if (this.selectionCommitKeys.get(state.sectionIndex) === snapshot.key) return;
        if (!callback) return;
        const payload = createReaderTextSelection({
            cfi: snapshot.cfi,
            sectionIndex: state.sectionIndex,
            text: snapshot.text,
            anchor: typeof snapshot.range.cloneRange === "function" ? snapshot.range.cloneRange() : snapshot.range,
            viewScale: this.host.getViewScale?.() ?? 1,
        });
        if (!payload) return;
        this.selectionCommitKeys.set(state.sectionIndex, snapshot.key);
        this.host.setSelectionNavLockUntil(Date.now() + 2000);
        callback(payload);
    }

    beginExternalSelection(input: {
        pointerId: number;
        pointerType: ExternalSelectionPointerType;
        doc: Document;
        sectionIndex: number;
        x: number;
        y: number;
        /** Optional fixed anchor caret (used when dragging a selection handle). */
        anchorCaret?: ReflowCaret;
        /** Preserve the live selection instead of collapsing it on begin. */
        preserveSelection?: boolean;
    }): boolean {
        if (
            !input?.doc
            || !isValidSectionIndex(input.sectionIndex)
            || !isExternalSelectionPointerType(input.pointerType)
        ) {
            return false;
        }
        const usesAnchorCaret = Boolean(
            input.anchorCaret
            && input.anchorCaret.node
            && typeof input.anchorCaret.offset === "number",
        );
        const anchor = usesAnchorCaret
            ? input.anchorCaret!
            : resolveCaretFromPoint(input.doc, input.x, input.y);
        if (!anchor) return false;
        this.clearExternalCommitTimer();
        this.clearExternalReleaseTimer();
        this.externalGestureGeneration += 1;
        const previousDoc = this.externalGestureDoc;
        if (previousDoc && previousDoc !== input.doc) {
            this.suppressExternalDocument(previousDoc, false);
        }
        this.selectionCommitKeys.delete(input.sectionIndex);
        const hadSelection = this.hasNonCollapsedSelection(input.doc);
        this.setExternalSelectionSuppressed(input.doc, true);
        if (!input.preserveSelection) {
            this.collapseExternalSelection(input.doc, anchor);
        }
        const remaining = this.readSelectionSnapshot(input.sectionIndex, input.doc);
        let staleSelectionKey: string | null = null;
        if (remaining) {
            staleSelectionKey = remaining.key;
            this.selectionCommitKeys.set(input.sectionIndex, remaining.key);
        }
        this.externalGestureAnchor = {
            pointerId: input.pointerId,
            pointerType: input.pointerType,
            sectionIndex: input.sectionIndex,
            doc: input.doc,
            anchor,
            x: input.x,
            y: input.y,
            startedAt: Date.now(),
            moved: false,
            dragConfirmed: false,
            hadLiveSelection: hadSelection,
            clearedNotified: hadSelection,
            staleSelectionKey,
        };
        this.host.onSelectionInteractionStart?.();
        if (hadSelection && !input.preserveSelection) this.host.onSelectionCleared?.();
        return true;
    }

    updateExternalSelection(input: {
        doc: Document;
        x: number;
        y: number;
        pointerType?: ExternalSelectionPointerType;
        /** Explicit focus caret (word/paragraph expansion) instead of hit-testing x/y. */
        focusCaret?: ReflowCaret;
    }): boolean {
        const state = this.externalGestureAnchor;
        if (!state || !input?.doc || state.doc !== input.doc) return false;
        if (input.pointerType !== undefined) {
            if (!isExternalSelectionPointerType(input.pointerType)) return false;
            state.pointerType = input.pointerType;
        }
        if (typeof input.x === "number" && Number.isFinite(input.x)
            && typeof input.y === "number" && Number.isFinite(input.y)) {
            const distance = selectionDistance(input.x - state.x, input.y - state.y);
            if (isDragDistance(distance)) state.moved = true;
            const drag = state.moved || state.dragConfirmed;
            if (drag && !state.dragConfirmed) {
                state.dragConfirmed = true;
                this.host.onSelectionDragConfirmed?.();
            }
        }
        const explicitFocus = input.focusCaret;
        const focus = explicitFocus
            && explicitFocus.node
            && typeof explicitFocus.offset === "number"
            && Number.isFinite(explicitFocus.offset)
            ? explicitFocus
            : resolveCaretFromPoint(input.doc, input.x, input.y);
        if (!focus) return false;
        const applied = setSelectionFromCaret(input.doc, state.anchor, focus);
        if (applied) {
            this.syncExternalSelectionState(state, state.moved || state.dragConfirmed);
        }
        return applied;
    }

    endExternalSelection(input: {
        doc: Document;
        x: number;
        y: number;
        pointerType: ExternalSelectionPointerType;
        callback?: (selection: ReaderTextSelection) => void;
        /** Explicit focus caret (word/paragraph expansion) instead of x/y hit-testing. */
        focusCaret?: ReflowCaret;
    }): void {
        const state = this.externalGestureAnchor;
        if (!state) return;
        this.externalGestureAnchor = null;
        const targetDoc = input?.doc ?? null;
        if (
            !targetDoc
            || state.doc !== targetDoc
            || !isExternalSelectionPointerType(input?.pointerType)
        ) {
            if (targetDoc && targetDoc !== state.doc) {
                this.suppressExternalDocument(targetDoc, false);
            }
            this.clearExternalCommitTimer();
            this.clearExternalReleaseTimer();
            this.externalGestureGeneration += 1;
            this.abortExternalGestureState(state, this.externalGestureGeneration);
            return;
        }
        const hasEndPoint = typeof input?.x === "number" && Number.isFinite(input.x)
            && typeof input?.y === "number" && Number.isFinite(input.y);
        const releaseX = hasEndPoint ? input.x : state.x;
        const releaseY = hasEndPoint ? input.y : state.y;
        const distance = selectionDistance(releaseX - state.x, releaseY - state.y);
        if (isDragDistance(distance)) state.moved = true;
        const drag = state.moved || state.dragConfirmed || isDragDistance(distance);
        if (drag && !state.dragConfirmed) {
            state.dragConfirmed = true;
            this.host.onSelectionDragConfirmed?.();
        }
        const explicitFocus = input.focusCaret;
        const explicitFocusValid = Boolean(
            explicitFocus
            && explicitFocus.node
            && typeof explicitFocus.offset === "number"
            && Number.isFinite(explicitFocus.offset),
        );
        if (explicitFocus && explicitFocusValid) {
            setSelectionFromCaret(targetDoc, state.anchor, explicitFocus);
        } else if (hasEndPoint) {
            const focus = resolveCaretFromPoint(targetDoc, input.x, input.y);
            if (focus) {
                setSelectionFromCaret(targetDoc, state.anchor, focus);
            }
        }
        this.syncExternalSelectionState(state, drag);

        const elapsed = Math.max(0, Date.now() - state.startedAt);
        const isTouch = input.pointerType === "touch" || state.pointerType === "touch";
        const tap = isTapGesture({
            distance,
            elapsed,
            moved: state.moved || state.dragConfirmed,
        });
        const delay = isTouch
            ? SELECTION_TOUCH_SETTLE_DELAY
            : drag
                ? SELECTION_CAPTURE_DELAY
                : SELECTION_CLICK_SETTLE_DELAY;
        const generation = this.externalGestureGeneration;
        const callback = input?.callback ?? this.externalGestureCallback;
        this.clearExternalCommitTimer();
        this.clearExternalReleaseTimer();
        this.externalPendingCommit = { state, doc: targetDoc, generation };
        const timerId = window.setTimeout(() => {
            this.host.pendingTimeouts.delete(timerId);
            if (this.externalGestureCommitTimer === timerId) {
                this.externalGestureCommitTimer = null;
            }
            const pending = this.externalPendingCommit;
            if (!pending || pending.generation !== generation || this.externalGestureGeneration !== generation) {
                return;
            }
            this.externalPendingCommit = null;
            try {
                this.commitExternalSelection(state, targetDoc, callback, tap);
            } catch {
                // Selection may have been collapsed or the section document replaced.
            } finally {
                this.scheduleExternalSuppressionRelease(targetDoc, generation);
            }
        }, delay);
        this.externalGestureCommitTimer = timerId;
        this.host.pendingTimeouts.add(timerId);
    }

    cancelExternalSelection(doc?: Document): void {
        const state = this.externalGestureAnchor ?? this.externalPendingCommit?.state ?? null;
        this.externalGestureAnchor = null;
        this.clearExternalCommitTimer();
        this.clearExternalReleaseTimer();
        this.externalGestureGeneration += 1;
        const generation = this.externalGestureGeneration;
        if (state) {
            if (doc && doc !== state.doc) {
                this.suppressExternalDocument(doc, false);
            }
            this.abortExternalGestureState(state, generation);
            return;
        }
        const gestureDoc = this.externalGestureDoc ?? doc ?? null;
        if (doc && gestureDoc && doc !== gestureDoc) {
            this.suppressExternalDocument(doc, false);
        }
        if (gestureDoc) {
            this.externalGestureActive = true;
            this.externalGestureDoc = gestureDoc;
            this.suppressExternalDocument(gestureDoc, true);
            this.scheduleExternalSuppressionRelease(gestureDoc, generation);
        } else {
            this.externalGestureActive = false;
            this.externalGestureDoc = null;
            if (doc) this.suppressExternalDocument(doc, false);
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
        const externalDocs = new Set<Document>();
        if (this.externalGestureAnchor?.doc) {
            externalDocs.add(this.externalGestureAnchor.doc);
        }
        if (this.externalGestureDoc) {
            externalDocs.add(this.externalGestureDoc);
        }
        if (this.externalPendingCommit?.doc) {
            externalDocs.add(this.externalPendingCommit.doc);
        }
        this.clearExternalCommitTimer();
        this.clearExternalReleaseTimer();
        this.externalGestureGeneration += 1;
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
        this.sectionCleanups.clear();
        this.selectionCommitKeys.clear();
        try {
            const contents = this.host.getView()?.renderer?.getContents?.() || [];
            for (const content of contents) {
                if (content?.doc) externalDocs.add(content.doc as Document);
            }
        } catch {
        }
        for (const doc of externalDocs) {
            try {
                delete (doc as any).__modu_external_selection_active;
            } catch {
            }
            this.suppressExternalDocument(doc, false);
            this.applyExternalReflowFlag(doc, false);
        }
        this.externalGestureAnchor = null;
        this.externalGestureActive = false;
        this.externalGestureDoc = null;
        this.externalGestureCallback = null;
        this.externalReflowInput = false;
    }
}

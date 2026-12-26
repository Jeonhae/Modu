import {
    INK_DEFAULT_COLOR,
    INK_DEFAULT_WIDTH,
} from "../../../core/lib/ink-annotation";
import type {
    Annotation,
    HighlightColor,
    InkPointAnchorV2,
    InkWidthLevel,
} from "../../../core/types";
import type { InkAnchorPoint } from "../lib/ink-anchors";
import { clampComicPagePoint, comicPointToPage, type Point } from "../lib/comic-ink-coordinates";
import { simplifyStroke } from "../lib/ink-stroke";
import {
    createReflowV2PointAnchor,
    isValidReflowV2Anchor,
    quantizeReflowV2Anchor,
} from "../lib/reflow-ink-v2";
import {
    buildComicInkAnnotation,
    buildReflowInkAnnotationV2,
    computeInkOverlayOffset,
    convertInkPointsToOverlay,
    DEFAULT_ERASER_TOLERANCE,
    DEFAULT_INK_FONT_SIZE,
    eraserHitsStroke,
    formatInkColor,
    formatInkWidth,
    getComicDisplayScale,
    getInkStrokeStyle,
    getRenderablePageInk,
    getRenderableReflowInk,
    inkOverlayContextFor,
    INK_PREVIEW_KEY,
    normalizeInkColor,
    normalizeInkWidthLevel,
    type ComicPageSurface,
} from "./foliate-ink-core";
import type { FoliateInkRenderer } from "./foliate-ink-render-cache";
import { resolveEraserTolerance } from "../lib/reader-view-scale";
import {
    annotationCursorToolForComicTool,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";

export type FoliateInkTool = "none" | "pen" | "eraser";

/**
 * External pointer input for reflowable ink.
 *
 * Coordinates (`clientX`/`clientY` and every entry in `coalesced`) are
 * section-local CSS pixels despite the client-prefixed names, matching the
 * coordinates of iframe pointer events. Callers that capture coordinates on a
 * parent surface must map them through reflow input geometry first.
 */
export interface ReflowInkPointerInput {
    phase: "down" | "move" | "up" | "cancel";
    pointerId: number;
    pointerType: string;
    button?: number;
    isPrimary?: boolean;
    clientX: number;
    clientY: number;
    pressure?: number;
    coalesced?: Array<{ x: number; y: number }>;
    doc: Document;
    sectionIndex: number;
}

export interface FoliateInkDrawingOptions {
    tool?: FoliateInkTool;
    color?: HighlightColor;
    widthLevel?: InkWidthLevel;
    bookId?: string;
    onAdd?: (annotation: Annotation) => void;
    onRemove?: (annotation: Annotation) => void;
    onHighlightRemove?: (removed: Annotation[]) => void;
}

export interface FoliateInkInteractionHost {
    getView(): any;
    getRenderScale(): number;
    getViewScale?(): number;
    isFixedLayout(): boolean;
    /** Whether the active format is a CBZ/CBR comic (paged or scroll). */
    isComic?(): boolean;
    getComicSurfaces?(): ComicPageSurface[];
    eraseReflowHighlights?(input: {
        doc: Document;
        sectionIndex: number;
        points: Array<{ x: number; y: number }>;
    }): Annotation[];
}

interface InkStyleAliasSnapshot {
    property: string;
    value: string;
    priority: string;
}

interface InkStyleSnapshot {
    value: string;
    priority: string;
    aliasSnapshots?: InkStyleAliasSnapshot[];
}

interface InkCursorSnapshot {
    value: string;
    priority: string;
}

interface InkDocSession {
    scopeTarget: EventTarget;
    doc: Document | null;
    win: Window | null;
    sectionIndex: number | null;
    styles: Map<Element, Map<string, InkStyleSnapshot>>;
    /** Original inline cursor declarations for comic page targets only. */
    cursors: Map<Element, InkCursorSnapshot>;
    cleanup: () => void;
}

interface InkPenGesture {
    kind: "pen";
    pointerId: number;
    doc: Document;
    sectionIndex: number;
    captureTarget: Element | null;
    captured: boolean;
    external: boolean;
    points: InkAnchorPoint[];
    color: HighlightColor;
    widthLevel: InkWidthLevel;
    bookId: string;
}

interface InkEraserGesture {
    kind: "eraser";
    pointerId: number;
    doc: Document;
    sectionIndex: number;
    captureTarget: Element | null;
    captured: boolean;
    external: boolean;
    lastPoint: InkAnchorPoint | null;
}

interface ComicPenGesture {
    kind: "comic-pen";
    pointerId: number;
    scope: EventTarget;
    surface: ComicPageSurface;
    captureTarget: Element | null;
    captured: boolean;
    points: InkAnchorPoint[];
    color: HighlightColor;
    widthLevel: InkWidthLevel;
    bookId: string;
}

interface ComicEraserGesture {
    kind: "comic-eraser";
    pointerId: number;
    scope: EventTarget;
    surface: ComicPageSurface;
    captureTarget: Element | null;
    captured: boolean;
    lastPoint: InkAnchorPoint | null;
}

type InkGesture = InkPenGesture | InkEraserGesture | ComicPenGesture | ComicEraserGesture;

function createReflowInkEvent(input: ReflowInkPointerInput): Event & Record<string, any> {
    const event = new Event(`external-${input.phase}`, { cancelable: true }) as any;
    Object.assign(event, {
        clientX: input.clientX,
        clientY: input.clientY,
        pointerId: input.pointerId,
        pointerType: input.pointerType,
        button: input.button ?? 0,
        isPrimary: input.isPrimary !== false,
        pressure: input.pressure,
        preventDefault: () => {},
        stopPropagation: () => {},
        stopImmediatePropagation: () => {},
    });
    if (input.coalesced?.length) {
        event.getCoalescedEvents = () => input.coalesced!.map((point) => ({
            clientX: point.x,
            clientY: point.y,
        }));
    }
    return event;
}

/**
 * Reflowable ink pointer interaction: drawing/erasing mode configuration,
 * per-section document listeners and style suppression, gesture lifecycle and
 * cancellation, pen stroke anchoring/commit and whole-stroke erasing.
 */
export class FoliateInkInteractionController {
    private tool: FoliateInkTool = "none";
    private color: HighlightColor = INK_DEFAULT_COLOR;
    private widthLevel: InkWidthLevel = INK_DEFAULT_WIDTH;
    private bookId = "";
    private onAdd: ((annotation: Annotation) => void) | null = null;
    private onRemove: ((annotation: Annotation) => void) | null = null;
    private onHighlightRemove: ((removed: Annotation[]) => void) | null = null;
    private readonly docSessions: Map<Document, InkDocSession> = new Map();
    private readonly comicScopeSessions: Map<EventTarget, InkDocSession> = new Map();
    private gesture: InkGesture | null = null;
    private externalReflowInput = false;
    private cancelledTouchByMultitouch = false;
    private globalListenersAttached = false;
    private globalListenerCleanup: Array<() => void> = [];

    constructor(
        private readonly host: FoliateInkInteractionHost,
        private readonly renderer: FoliateInkRenderer,
    ) {}

    configure(options: FoliateInkDrawingOptions = {}): void {
        const nextTool: FoliateInkTool = options.tool === "pen"
            || options.tool === "eraser"
            || options.tool === "none"
            ? options.tool
            : this.tool;
        if (options.color !== undefined) {
            this.color = normalizeInkColor(options.color);
        }
        if (options.widthLevel !== undefined) {
            this.widthLevel = normalizeInkWidthLevel(options.widthLevel);
        }
        if (typeof options.bookId === "string") {
            this.bookId = options.bookId;
        }
        if (options.onAdd !== undefined) {
            this.onAdd = options.onAdd;
        }
        if (options.onRemove !== undefined) {
            this.onRemove = options.onRemove;
        }
        if (options.onHighlightRemove !== undefined) {
            this.onHighlightRemove = options.onHighlightRemove;
        }

        const toolChanged = nextTool !== this.tool;
        if (toolChanged) {
            this.cancelActiveGesture();
            this.tool = nextTool;
        }
        this.syncRendererInkTool();
        if (toolChanged) {
            if (nextTool === "none") {
                this.detachAllSessions();
                return;
            }
            this.attachGlobalListeners();
            this.syncLoadedDocuments();
            return;
        }

        if (nextTool !== "none") {
            this.attachGlobalListeners();
            this.syncLoadedDocuments();
        }
    }

    private syncRendererInkTool(): void {
        try {
            const renderer = this.host.getView?.()?.renderer;
            if (!renderer || typeof renderer.setAttribute !== "function") return;
            renderer.setAttribute("ink-tool", this.tool);
        } catch {
            // Renderer may not be mounted yet or may be detached.
        }
    }

    isDrawingSupported(): boolean {
        return this.tool !== "none" && (this.host.isComic?.() === true || !this.host.isFixedLayout());
    }

    hasActiveGesture(): boolean {
        return this.gesture !== null;
    }

    /**
     * Switch reflow ink between the default in-iframe listeners and external
     * pointer input (for example the reflow input surface/router). Enabling
     * external mode detaches any iframe reflow sessions and restores styles;
     * comic and fixed-layout behavior is unchanged.
     */
    setExternalReflowInput(enabled: boolean): void {
        if (this.externalReflowInput === enabled) return;
        this.externalReflowInput = enabled;
        if (enabled) {
            if (this.host.isComic?.() !== true) {
                this.detachAllDocSessions();
            }
            return;
        }
        this.cancelActiveGesture();
        this.syncLoadedDocuments();
    }

    private usesExternalReflowInput(): boolean {
        return this.externalReflowInput && this.host.isComic?.() !== true;
    }

    handleReflowPointer(input: ReflowInkPointerInput): boolean {
        if (!this.isDrawingSupported() || this.host.isComic?.() === true || this.host.isFixedLayout()) {
            return false;
        }
        if (!this.externalReflowInput) {
            this.setExternalReflowInput(true);
        }
        const session = this.ensureReflowExternalSession(input.doc, input.sectionIndex);
        const event = createReflowInkEvent(input);
        if (input.phase === "down") {
            this.handlePointerDown(session, event, { capture: false, stop: false, external: true });
        } else if (input.phase === "move") {
            this.handlePointerMove(session, event);
        } else if (input.phase === "up") {
            this.handlePointerUp(session, event);
        } else {
            this.handlePointerCancel(session, event);
        }
        return true;
    }

    private ensureReflowExternalSession(doc: Document, sectionIndex: number): InkDocSession {
        // Never reuse an iframe document session for external input: external
        // sessions attach no listeners and own no drawing styles.
        return {
            scopeTarget: doc,
            doc,
            win: doc.defaultView ?? null,
            sectionIndex,
            styles: new Map(),
            cursors: new Map(),
            cleanup: () => {},
        };
    }

    cancelActiveGesture(): void {
        const gesture = this.gesture;
        if (!gesture) return;
        this.gesture = null;
        this.releasePointer(gesture);
        if (gesture.kind === "pen") {
            this.clearPreview(gesture);
        } else if (gesture.kind === "comic-pen") {
            this.clearComicPreview(gesture.surface);
        }
    }

    private getComicSurfaces(): ComicPageSurface[] {
        try {
            const surfaces = this.host.getComicSurfaces?.();
            return Array.isArray(surfaces) ? surfaces : [];
        } catch {
            return [];
        }
    }

    syncLoadedDocuments(): void {
        this.syncRendererInkTool();
        if (!this.isDrawingSupported()) {
            this.cancelActiveGesture();
            this.detachAllDocSessions();
            this.detachAllComicScopeSessions();
            return;
        }
        if (this.usesExternalReflowInput()) {
            for (const [doc, session] of Array.from(this.docSessions.entries())) {
                this.detachDocSession(doc, session);
            }
            return;
        }
        const activeDocs = new Set<Document>();
        for (const content of this.renderer.getContents()) {
            const doc = content?.doc;
            if (!doc || typeof doc.addEventListener !== "function") continue;
            activeDocs.add(doc);
            this.ensureDocSession(
                doc,
                typeof content.index === "number" ? content.index : null,
            );
        }
        const activeScopeRoots = new Set<EventTarget>();
        if (this.host.isComic?.() === true) {
            for (const surface of this.getComicSurfaces()) {
                if (!surface) continue;
                if (surface.doc && typeof surface.doc.addEventListener === "function") {
                    activeDocs.add(surface.doc);
                    this.ensureDocSession(surface.doc, surface.sectionIndex);
                }
                if (!surface.doc && surface.eventRoot
                    && typeof surface.eventRoot.addEventListener === "function") {
                    activeScopeRoots.add(surface.eventRoot);
                    this.ensureComicScopeSession(surface.eventRoot);
                }
            }
        }
        for (const [doc, session] of Array.from(this.docSessions.entries())) {
            if (!activeDocs.has(doc)) {
                this.detachDocSession(doc, session);
            }
        }
        for (const [root, session] of Array.from(this.comicScopeSessions.entries())) {
            if (!activeScopeRoots.has(root)) {
                this.detachComicScopeSession(root, session);
            }
        }
        for (const session of this.docSessions.values()) {
            this.applyDrawingStyles(session);
        }
        for (const session of this.comicScopeSessions.values()) {
            this.applyDrawingStyles(session);
        }
    }

    ensureDocSession(doc: Document, sectionIndex: number | null): void {
        if (!this.isDrawingSupported()) return;
        if (!doc || typeof doc.addEventListener !== "function") return;
        if (this.usesExternalReflowInput()) {
            const existing = this.docSessions.get(doc);
            if (existing) this.detachDocSession(doc, existing);
            return;
        }

        const existing = this.docSessions.get(doc);
        if (existing) {
            if (sectionIndex !== null && existing.sectionIndex === null) {
                existing.sectionIndex = sectionIndex;
            }
            this.applyDrawingStyles(existing);
            return;
        }
        const session = this.createScopeSession(doc, doc, sectionIndex);
        this.docSessions.set(doc, session);
        this.applyDrawingStyles(session);
    }

    private ensureComicScopeSession(root: EventTarget): void {
        if (!this.isDrawingSupported()) return;
        if (!root || typeof root.addEventListener !== "function") return;
        const existing = this.comicScopeSessions.get(root);
        if (existing) {
            this.applyDrawingStyles(existing);
            return;
        }
        let win: Window | null = null;
        try {
            const ownerDocument = (root as ShadowRoot).ownerDocument
                ?? (root as Document);
            win = ownerDocument?.defaultView ?? (typeof window !== "undefined" ? window : null);
        } catch {
            win = typeof window !== "undefined" ? window : null;
        }
        const session = this.createScopeSession(root, null, null, win);
        this.comicScopeSessions.set(root, session);
        this.applyDrawingStyles(session);
    }

    private createScopeSession(
        scopeTarget: EventTarget,
        doc: Document | null,
        sectionIndex: number | null,
        winOverride?: Window | null,
    ): InkDocSession {
        this.attachGlobalListeners();
        const win = winOverride !== undefined ? winOverride : (doc?.defaultView ?? null);
        const session: InkDocSession = {
            scopeTarget,
            doc,
            win,
            sectionIndex,
            styles: new Map(),
            cursors: new Map(),
            cleanup: () => undefined,
        };

        const onPointerDown = (event: Event) => this.handlePointerDown(session, event);
        const onPointerMove = (event: Event) => this.handlePointerMove(session, event);
        const onPointerUp = (event: Event) => this.handlePointerUp(session, event);
        const onPointerCancel = (event: Event) => this.handlePointerCancel(session, event);
        const onLostPointerCapture = (event: Event) => this.handleLostPointerCapture(session, event);
        const onPointerLeave = (event: Event) => this.handlePointerLeave(session, event);
        const onPointerOut = (event: Event) => this.handlePointerOut(session, event);
        const onBlur = () => this.handleBlur(session);
        const onSuppress = (event: Event) => this.handleSuppressEvent(session, event);
        const onTouch = (event: Event) => this.handleTouchEvent(session, event);

        const removals: Array<() => void> = [];
        const add = (
            target: EventTarget | null | undefined,
            type: string,
            listener: EventListener,
            options?: AddEventListenerOptions | boolean,
        ) => {
            if (!target || typeof target.addEventListener !== "function") return;
            target.addEventListener(type, listener, options);
            removals.push(() => {
                try {
                    target.removeEventListener(type, listener, options);
                } catch {
                    // Detached documents can reject removal; nothing else to do.
                }
            });
        };

        const pointerOptions: AddEventListenerOptions = { capture: true, passive: false };
        add(scopeTarget, "pointerdown", onPointerDown, pointerOptions);
        add(scopeTarget, "pointermove", onPointerMove, pointerOptions);
        add(scopeTarget, "pointerup", onPointerUp, pointerOptions);
        add(scopeTarget, "pointercancel", onPointerCancel, pointerOptions);
        add(scopeTarget, "lostpointercapture", onLostPointerCapture, true);
        add(scopeTarget, "pointerleave", onPointerLeave, true);
        if (doc) {
            add(doc, "pointerleave", onPointerLeave, true);
            add(doc.documentElement, "pointerleave", onPointerLeave, true);
        } else if (typeof (scopeTarget as ShadowRoot).host === "object") {
            add((scopeTarget as ShadowRoot).host, "pointerleave", onPointerLeave, true);
        }
        add(scopeTarget, "pointerout", onPointerOut, true);
        add(scopeTarget, "contextmenu", onSuppress, true);
        add(scopeTarget, "selectstart", onSuppress, true);
        add(scopeTarget, "dragstart", onSuppress, true);
        add(scopeTarget, "click", onSuppress, true);
        add(scopeTarget, "dblclick", onSuppress, true);
        add(scopeTarget, "touchstart", onTouch, { capture: true, passive: false });
        add(scopeTarget, "touchmove", onTouch, { capture: true, passive: false });
        add(scopeTarget, "touchend", onTouch, { capture: true, passive: false });
        add(scopeTarget, "touchcancel", onTouch, { capture: true, passive: false });
        add(win, "blur", onBlur as EventListener);
        add(win, "pointerleave", onPointerLeave, true);

        session.cleanup = () => {
            while (removals.length > 0) {
                removals.pop()?.();
            }
        };
        return session;
    }

    detachAllSessions(): void {
        this.cancelActiveGesture();
        this.cancelledTouchByMultitouch = false;
        this.detachAllDocSessions();
        this.detachAllComicScopeSessions();
        this.removeGlobalListeners();
    }

    applyStylesToDocument(doc: Document): void {
        if (this.usesExternalReflowInput()) return;
        const session = this.docSessions.get(doc);
        if (session) this.applyDrawingStyles(session);
    }

    destroy(): void {
        this.externalReflowInput = false;
        this.detachAllSessions();
    }

    private gestureScope(gesture: InkGesture): EventTarget {
        if (gesture.kind === "comic-pen" || gesture.kind === "comic-eraser") {
            return gesture.scope;
        }
        return gesture.doc;
    }

    private gestureMatchesSession(gesture: InkGesture, session: InkDocSession): boolean {
        return this.gestureScope(gesture) === session.scopeTarget;
    }

    private isExternalInputGesture(gesture: InkGesture): boolean {
        return (gesture.kind === "pen" || gesture.kind === "eraser") && gesture.external;
    }

    private isActiveSession(session: InkDocSession): boolean {
        return session.doc
            ? this.docSessions.get(session.doc) === session
            : this.comicScopeSessions.get(session.scopeTarget) === session;
    }

    private detachDocSession(doc: Document, session: InkDocSession): void {
        if (this.gesture && this.gestureMatchesSession(this.gesture, session)) {
            this.cancelActiveGesture();
        }
        try {
            session.cleanup();
        } catch {
            // Ignore teardown errors on unloaded documents.
        }
        this.restoreDrawingStyles(session);
        if (this.docSessions.get(doc) === session) {
            this.docSessions.delete(doc);
        }
    }

    private detachComicScopeSession(root: EventTarget, session: InkDocSession): void {
        if (this.gesture && this.gestureMatchesSession(this.gesture, session)) {
            this.cancelActiveGesture();
        }
        try {
            session.cleanup();
        } catch {
            // Ignore teardown errors on unloaded documents.
        }
        this.restoreDrawingStyles(session);
        if (this.comicScopeSessions.get(root) === session) {
            this.comicScopeSessions.delete(root);
        }
    }

    private detachAllDocSessions(): void {
        this.cancelActiveGesture();
        for (const [doc, session] of Array.from(this.docSessions.entries())) {
            try {
                session.cleanup();
            } catch {
                // Ignore teardown errors on unloaded documents.
            }
            this.restoreDrawingStyles(session);
            if (this.docSessions.get(doc) === session) {
                this.docSessions.delete(doc);
            }
        }
    }

    private detachAllComicScopeSessions(): void {
        this.cancelActiveGesture();
        for (const [root, session] of Array.from(this.comicScopeSessions.entries())) {
            try {
                session.cleanup();
            } catch {
                // Ignore teardown errors on removed comic surfaces.
            }
            this.restoreDrawingStyles(session);
            if (this.comicScopeSessions.get(root) === session) {
                this.comicScopeSessions.delete(root);
            }
        }
    }

    private isEventInsideInkSession(event: Event): boolean {
        const target = event.target as Node | null;
        if (!target || typeof target !== "object") return false;
        const owner = target.nodeType === 9 ? target as Document : target.ownerDocument;
        if (owner && this.docSessions.has(owner)) return true;
        if (this.comicScopeSessions.size === 0) return false;
        try {
            if (typeof (event as Event & { composedPath?: () => EventTarget[] }).composedPath === "function") {
                const path = (event as Event & { composedPath: () => EventTarget[] }).composedPath();
                for (const entry of path) {
                    if (this.comicScopeSessions.has(entry)) return true;
                }
            }
        } catch {
            // Fall back to root-node inspection below.
        }
        try {
            const root = typeof (target as Node & { getRootNode?: () => Node }).getRootNode === "function"
                ? (target as Node & { getRootNode: () => Node }).getRootNode()
                : null;
            if (root && this.comicScopeSessions.has(root as unknown as EventTarget)) return true;
        } catch {
            // No root node available.
        }
        return false;
    }

    private attachGlobalListeners(): void {
        if (typeof window === "undefined" || this.globalListenersAttached) return;
        this.globalListenersAttached = true;
        const register = (
            target: EventTarget,
            type: string,
            listener: EventListener,
            options?: AddEventListenerOptions | boolean,
        ): void => {
            target.addEventListener(type, listener, options);
            this.globalListenerCleanup.push(() => {
                try {
                    target.removeEventListener(type, listener, options);
                } catch {
                    // Ignore removal failures on test/global event targets.
                }
            });
        };
        const endStaleGesture = (event: Event) => {
            if (!this.gesture) return;
            // External reflow gestures are owned by the external pointer/router
            // path; parent capture listeners must not cancel them before the
            // explicit up/cancel call arrives. Window blur still cancels below.
            if (this.isExternalInputGesture(this.gesture)) return;
            // Events originating inside the section iframe are handled by the
            // document session listeners; parent-level events while a gesture
            // is still open mean the pointer ended or started outside the
            // iframe (for example after a missed pointerup).
            if (this.isEventInsideInkSession(event)) return;
            this.cancelActiveGesture();
        };
        const onBlur = () => {
            this.cancelActiveGesture();
        };
        register(window, "blur", onBlur as EventListener);
        register(window, "pointerup", endStaleGesture as EventListener, true);
        register(window, "pointercancel", endStaleGesture as EventListener, true);
        register(window, "pointerdown", endStaleGesture as EventListener, true);
        if (typeof document !== "undefined") {
            register(document, "pointerup", endStaleGesture as EventListener, true);
            register(document, "pointercancel", endStaleGesture as EventListener, true);
            register(document, "pointerdown", endStaleGesture as EventListener, true);
        }
    }

    private removeGlobalListeners(): void {
        if (!this.globalListenersAttached && this.globalListenerCleanup.length === 0) return;
        this.globalListenersAttached = false;
        const handlers = this.globalListenerCleanup;
        this.globalListenerCleanup = [];
        for (const remove of handlers) remove();
    }

    private resolveUserSelectProperty(element: Element): { property: string; aliases: string[] } {
        const style = (element as HTMLElement).style as CSSStyleDeclaration | undefined;
        const supportsStandard = (() => {
            try {
                const ownerWindow = element.ownerDocument?.defaultView;
                const css = ownerWindow?.CSS ?? (typeof CSS !== "undefined" ? CSS : undefined);
                if (css && typeof css.supports === "function") {
                    return css.supports("user-select", "none");
                }
            } catch {
                // Fall back to style property probing below.
            }
            return Boolean(style && "userSelect" in style);
        })();
        return supportsStandard
            ? { property: "user-select", aliases: ["user-select", "-webkit-user-select"] }
            : { property: "-webkit-user-select", aliases: ["user-select", "-webkit-user-select"] };
    }

    private applyDrawingStyles(session: InkDocSession): void {
        if (!this.isDrawingSupported()) return;
        const elements = new Set<Element>();
        if (session.doc) {
            if (session.doc.documentElement) elements.add(session.doc.documentElement);
            if (session.doc.body) elements.add(session.doc.body);
        }
        if (this.host.isComic?.() === true) {
            for (const surface of this.getComicSurfaces()) {
                if (!surface || surface.eventRoot !== session.scopeTarget) continue;
                for (const element of surface.styleElements) {
                    if (element) elements.add(element);
                }
            }
        }
        // Prune elements that left the active surface set (for example a
        // scroll comic's evicted <img>). Restoring and deleting the snapshot
        // releases detached images and their decoded bitmaps immediately.
        for (const [element, properties] of Array.from(session.styles.entries())) {
            if (elements.has(element)) continue;
            this.restoreElementDrawingStyles(element, properties);
            session.styles.delete(element);
        }
        for (const element of elements) {
            this.suppressStyle(session, element, "touch-action", "none");
            const userSelect = this.resolveUserSelectProperty(element);
            this.suppressStyle(session, element, userSelect.property, "none", userSelect.aliases);
        }
        this.applyComicToolCursors(session);
    }

    private applyComicToolCursors(session: InkDocSession): void {
        if (this.host.isComic?.() !== true) {
            this.restoreComicToolCursors(session);
            return;
        }
        const cursorTool = annotationCursorToolForComicTool(this.tool);
        if (!cursorTool || !this.isDrawingSupported()) {
            this.restoreComicToolCursors(session);
            return;
        }
        const cursor = annotationToolCursorCss(cursorTool);
        const targets = new Set<Element>();
        for (const surface of this.getComicSurfaces()) {
            if (!surface || surface.eventRoot !== session.scopeTarget) continue;
            for (const element of surface.cursorElements) {
                if (element) targets.add(element);
            }
        }
        for (const [element, snapshot] of Array.from(session.cursors.entries())) {
            if (targets.has(element)) continue;
            this.restoreElementComicCursor(element, snapshot);
            session.cursors.delete(element);
        }
        for (const element of targets) {
            const style = (element as HTMLElement).style;
            if (!style) continue;
            if (!session.cursors.has(element)) {
                session.cursors.set(element, {
                    value: style.getPropertyValue("cursor"),
                    priority: style.getPropertyPriority("cursor"),
                });
            }
            try {
                style.setProperty("cursor", cursor, "important");
            } catch {
                // Ignore unsupported style properties on minimal test DOMs.
            }
        }
    }

    private restoreElementComicCursor(element: Element, snapshot: InkCursorSnapshot): void {
        const style = (element as HTMLElement).style;
        if (!style) return;
        try {
            if (snapshot.value) {
                style.setProperty("cursor", snapshot.value, snapshot.priority);
            } else {
                style.removeProperty("cursor");
            }
        } catch {
            // Ignore restore errors on detached elements.
        }
    }

    private restoreComicToolCursors(session: InkDocSession): void {
        for (const [element, snapshot] of session.cursors) {
            this.restoreElementComicCursor(element, snapshot);
        }
        session.cursors.clear();
    }

    private restoreElementDrawingStyles(
        element: Element,
        properties: Map<string, InkStyleSnapshot>,
    ): void {
        const style = (element as HTMLElement).style;
        if (!style) return;
        for (const [property, saved] of properties) {
            try {
                if (saved.aliasSnapshots && saved.aliasSnapshots.length > 0) {
                    for (const alias of saved.aliasSnapshots) {
                        if (alias.value) {
                            style.setProperty(alias.property, alias.value, alias.priority);
                        } else {
                            style.removeProperty(alias.property);
                        }
                    }
                } else if (saved.value) {
                    style.setProperty(property, saved.value, saved.priority);
                } else {
                    style.removeProperty(property);
                }
            } catch {
                // Ignore restore errors on detached elements.
            }
        }
    }

    private suppressStyle(
        session: InkDocSession,
        element: Element,
        property: string,
        value: string,
        aliases: string[] = [],
    ): void {
        const style = (element as HTMLElement).style;
        if (!style) return;
        let properties = session.styles.get(element);
        if (!properties) {
            properties = new Map();
            session.styles.set(element, properties);
        }
        const currentValue = style.getPropertyValue(property);
        const currentPriority = style.getPropertyPriority(property);
        const saved = properties.get(property);
        if (!saved) {
            const aliasSnapshots = aliases.length > 0
                ? Array.from(new Set([property, ...aliases])).map((aliasProperty) => ({
                    property: aliasProperty,
                    value: style.getPropertyValue(aliasProperty),
                    priority: style.getPropertyPriority(aliasProperty),
                }))
                : undefined;
            properties.set(property, {
                value: currentValue,
                priority: currentPriority,
                aliasSnapshots,
            });
        } else if (saved.aliasSnapshots) {
            for (const alias of saved.aliasSnapshots) {
                const aliasValue = style.getPropertyValue(alias.property);
                const aliasPriority = style.getPropertyPriority(alias.property);
                if (aliasValue !== value && aliasValue !== alias.value) {
                    // Another owner (for example foliate-selection's manipulation
                    // value) changed an alias while drawing mode was active;
                    // adopt it as the value to restore on exit.
                    alias.value = aliasValue;
                    alias.priority = aliasPriority;
                }
            }
            const savedProperty = saved.aliasSnapshots.find((alias) => alias.property === property);
            if (savedProperty) {
                saved.value = savedProperty.value;
                saved.priority = savedProperty.priority;
            }
        } else if (currentValue !== value && currentValue !== saved.value) {
            // Another owner (for example foliate-selection's manipulation
            // value) changed the base style while drawing mode was active;
            // adopt it as the value to restore on exit.
            saved.value = currentValue;
            saved.priority = currentPriority;
        }
        try {
            style.setProperty(property, value, "important");
        } catch {
            try {
                (style as unknown as Record<string, string>)[property] = value;
            } catch {
                // Ignore unsupported style properties on minimal test DOMs.
            }
        }
    }

    private restoreDrawingStyles(session: InkDocSession): void {
        for (const [element, properties] of session.styles) {
            this.restoreElementDrawingStyles(element, properties);
        }
        session.styles.clear();
        this.restoreComicToolCursors(session);
    }

    private stopEvent(event: Event): void {
        try {
            event.preventDefault?.();
        } catch {
            // Ignore non-cancelable synthetic events.
        }
        const stopImmediate = (event as Event & { stopImmediatePropagation?: () => void })
            .stopImmediatePropagation;
        try {
            if (typeof stopImmediate === "function") stopImmediate.call(event);
        } catch {
            // Ignore synthetic event implementations without stopImmediatePropagation.
        }
        try {
            event.stopPropagation?.();
        } catch {
            // Ignore.
        }
    }

    private readPointerId(event: Event): number {
        const raw = (event as { pointerId?: unknown }).pointerId;
        return typeof raw === "number" && Number.isFinite(raw) ? raw : 1;
    }

    private readPointerButton(event: Event): number | undefined {
        const raw = (event as { button?: unknown }).button;
        return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
    }

    private readPointerPoint(event: Event): InkAnchorPoint | null {
        const candidate = event as { clientX?: unknown; clientY?: unknown };
        if (
            typeof candidate.clientX !== "number"
            || typeof candidate.clientY !== "number"
            || !Number.isFinite(candidate.clientX)
            || !Number.isFinite(candidate.clientY)
        ) {
            return null;
        }
        return { x: candidate.clientX, y: candidate.clientY };
    }

    private readMovePoints(event: Event): InkAnchorPoint[] {
        const points: InkAnchorPoint[] = [];
        const coalesced = (event as Event & { getCoalescedEvents?: () => Event[] }).getCoalescedEvents;
        if (typeof coalesced === "function") {
            try {
                const list = coalesced.call(event);
                if (Array.isArray(list)) {
                    for (const entry of list) {
                        const point = this.readPointerPoint(entry);
                        if (point) points.push(point);
                    }
                }
            } catch {
                // Fall back to the dispatched event coordinates.
            }
        }
        if (points.length === 0) {
            const point = this.readPointerPoint(event);
            if (point) points.push(point);
        }
        return points;
    }

    private resolveCaptureTarget(event: Event, doc: Document): Element | null {
        const candidates: Array<Element | null> = [
            event.target && typeof event.target === "object" && (event.target as Node).nodeType === 1
                ? event.target as Element
                : null,
            doc.documentElement ?? null,
            doc.body ?? null,
        ];
        for (const candidate of candidates) {
            if (candidate && typeof (candidate as { setPointerCapture?: unknown }).setPointerCapture === "function") {
                return candidate;
            }
        }
        return candidates[0] ?? null;
    }

    private resolveSessionCaptureTarget(
        event: Event,
        session: InkDocSession,
        surface: ComicPageSurface,
    ): Element | null {
        const candidates: Array<Element | null> = [
            event.target && typeof event.target === "object" && (event.target as Node).nodeType === 1
                ? event.target as Element
                : null,
            surface.image,
            surface.image?.parentElement ?? null,
            session.doc?.documentElement ?? null,
            session.doc?.body ?? null,
            (session.scopeTarget as ShadowRoot).host ?? null,
            ...surface.styleElements,
        ];
        for (const candidate of candidates) {
            if (!candidate) continue;
            if (typeof (candidate as { setPointerCapture?: unknown }).setPointerCapture === "function") {
                return candidate;
            }
        }
        return candidates.find(Boolean) ?? null;
    }

    private capturePointer(target: Element | null, pointerId: number): boolean {
        if (!target) return false;
        try {
            const capture = (target as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture;
            if (typeof capture === "function") {
                capture.call(target, pointerId);
                return true;
            }
        } catch {
            // Synthetic events can reject capture; pointer events still arrive on the document.
        }
        return false;
    }

    private releasePointer(gesture: InkGesture): void {
        if (!gesture.captureTarget) return;
        try {
            const release = (gesture.captureTarget as Element & { releasePointerCapture?: (id: number) => void })
                .releasePointerCapture;
            if (typeof release === "function") release.call(gesture.captureTarget, gesture.pointerId);
        } catch {
            // Capture may already be released.
        }
    }

    private resolveContentForSession(
        session: InkDocSession,
    ): { content: any; sectionIndex: number } | null {
        if (!session.doc) return null;
        const contents = this.renderer.getContents();
        let content = contents.find((entry) => entry?.doc === session.doc) ?? null;
        if (!content && session.sectionIndex !== null) {
            const byIndex = contents.find((entry) => entry?.index === session.sectionIndex);
            if (byIndex && (!byIndex.doc || byIndex.doc === session.doc)) {
                content = byIndex;
            }
        }
        if (!content && session.sectionIndex !== null && contents.length === 1) {
            content = contents[0];
        }
        if (!content) return null;
        const rawIndex = content.index;
        const sectionIndex = typeof rawIndex === "number" && Number.isInteger(rawIndex)
            ? rawIndex
            : session.sectionIndex;
        if (typeof sectionIndex !== "number" || sectionIndex < 0) return null;
        if (session.sectionIndex === null) session.sectionIndex = sectionIndex;
        return { content, sectionIndex };
    }

    private isPointInsideComicSurface(
        surface: ComicPageSurface,
        point: InkAnchorPoint | null,
    ): boolean {
        if (!point) return false;
        const rect = surface.getImageRect();
        if (!rect || !(rect.width > 0) || !(rect.height > 0)) return false;
        return point.x >= rect.left && point.x <= rect.left + rect.width
            && point.y >= rect.top && point.y <= rect.top + rect.height;
    }

    private findComicSurfaceForEvent(
        session: InkDocSession,
        event: Event,
        point: InkAnchorPoint | null,
    ): ComicPageSurface | null {
        if (this.host.isComic?.() !== true) return null;
        const surfaces = this.getComicSurfaces().filter((surface) => surface != null);
        if (surfaces.length === 0) return null;
        if (session.doc) {
            let candidate: ComicPageSurface | undefined = surfaces.find((surface) => surface.doc === session.doc);
            if (!candidate && session.sectionIndex !== null) {
                const byIndex = surfaces.find((surface) => surface.sectionIndex === session.sectionIndex);
                if (byIndex && (!byIndex.doc || byIndex.doc === session.doc)) candidate = byIndex;
            }
            return candidate && this.isPointInsideComicSurface(candidate, point) ? candidate : null;
        }
        const rooted = surfaces.filter((surface) => surface.eventRoot === session.scopeTarget);
        if (rooted.length === 0) return null;
        const target = event.target as Node | null;
        let path: EventTarget[] = [];
        try {
            const composedPath = (event as Event & { composedPath?: () => EventTarget[] }).composedPath;
            if (typeof composedPath === "function") path = composedPath.call(event);
        } catch {
            path = [];
        }
        for (const surface of rooted) {
            const image = surface.image;
            const page = image?.parentElement ?? null;
            const targetMatches = Boolean(
                (image && (target === image || path.includes(image)))
                || (page && (target === page || path.includes(page))),
            );
            if (targetMatches) {
                // A pointer-down on a specific page image starts only on that
                // page and only inside its current image rect; never fall back
                // to another page's geometry or clamp an edge stroke.
                return this.isPointInsideComicSurface(surface, point) ? surface : null;
            }
        }
        if (point) {
            const hits = rooted.filter((surface) => this.isPointInsideComicSurface(surface, point));
            if (hits.length > 0) return hits[hits.length - 1];
        }
        return null;
    }

    private startComicGesture(
        session: InkDocSession,
        event: Event,
        surface: ComicPageSurface,
        point: InkAnchorPoint,
        pointerId: number,
    ): void {
        if (!this.isPointInsideComicSurface(surface, point)) return;
        const captureTarget = this.resolveSessionCaptureTarget(event, session, surface);
        const captured = this.capturePointer(captureTarget, pointerId);
        if (this.tool === "eraser") {
            const gesture: ComicEraserGesture = {
                kind: "comic-eraser",
                pointerId,
                scope: session.scopeTarget,
                surface,
                captureTarget,
                captured,
                lastPoint: point,
            };
            this.gesture = gesture;
            this.eraseComicAlongSegment(gesture, [point]);
            return;
        }
        const gesture: ComicPenGesture = {
            kind: "comic-pen",
            pointerId,
            scope: session.scopeTarget,
            surface,
            captureTarget,
            captured,
            points: [point],
            color: this.color,
            widthLevel: this.widthLevel,
            bookId: this.bookId,
        };
        this.gesture = gesture;
        this.updateComicPreview(gesture);
    }

    private handlePointerDown(
        session: InkDocSession,
        event: Event,
        options: { capture?: boolean; stop?: boolean; external?: boolean } = {},
    ): void {
        if (!this.isDrawingSupported()) return;
        const pointerId = this.readPointerId(event);
        const isPrimary = (event as { isPrimary?: unknown }).isPrimary;
        if (this.gesture) {
            // A second pointer or touch cancels the unfinished stroke/preview
            // without committing and is not stopped, so the paginator can own
            // the pinch/pan gesture that follows.
            this.cancelActiveGesture();
            this.cancelledTouchByMultitouch = true;
            return;
        }
        const button = this.readPointerButton(event);
        if (button !== undefined && button !== 0) {
            if (options.stop !== false) this.stopEvent(event);
            return;
        }
        if (isPrimary === false) {
            if (options.stop !== false) this.stopEvent(event);
            return;
        }

        if (options.stop !== false) this.stopEvent(event);

        const point = this.readPointerPoint(event);
        if (!point) return;
        if (this.host.isComic?.() === true) {
            const surface = this.findComicSurfaceForEvent(session, event, point);
            if (!surface) return;
            this.startComicGesture(session, event, surface, point, pointerId);
            return;
        }
        const resolved = this.resolveContentForSession(session);
        if (!resolved || !session.doc) return;
        const doc = session.doc;
        const shouldCapture = options.capture !== false;
        const captureTarget = shouldCapture ? this.resolveCaptureTarget(event, doc) : null;
        const captured = shouldCapture ? this.capturePointer(captureTarget, pointerId) : false;

        if (this.tool === "eraser") {
            const gesture: InkEraserGesture = {
                kind: "eraser",
                pointerId,
                doc,
                sectionIndex: resolved.sectionIndex,
                captureTarget,
                captured,
                external: options.external === true,
                lastPoint: point,
            };
            this.gesture = gesture;
            this.eraseAlongSegment(gesture, [point]);
            return;
        }

        const gesture: InkPenGesture = {
            kind: "pen",
            pointerId,
            doc,
            sectionIndex: resolved.sectionIndex,
            captureTarget,
            captured,
            external: options.external === true,
            points: [point],
            color: this.color,
            widthLevel: this.widthLevel,
            bookId: this.bookId,
        };
        this.gesture = gesture;
    }

    private handlePointerMove(session: InkDocSession, event: Event): void {
        if (!this.isDrawingSupported()) return;
        const gesture = this.gesture;
        if (!gesture || !this.gestureMatchesSession(gesture, session)) return;
        const pointerId = this.readPointerId(event);
        if (gesture.pointerId !== pointerId) return;
        this.stopEvent(event);

        const positions = this.readMovePoints(event);
        if (positions.length === 0) return;

        if (gesture.kind === "comic-pen") {
            for (const point of positions) gesture.points.push(point);
            this.updateComicPreview(gesture);
            return;
        }
        if (gesture.kind === "comic-eraser") {
            const segment = gesture.lastPoint ? [gesture.lastPoint, ...positions] : positions;
            gesture.lastPoint = positions[positions.length - 1];
            this.eraseComicAlongSegment(gesture, segment);
            return;
        }

        if (gesture.kind === "pen") {
            for (const point of positions) gesture.points.push(point);
            this.updatePreview(gesture);
            return;
        }

        const segment = gesture.lastPoint ? [gesture.lastPoint, ...positions] : positions;
        gesture.lastPoint = positions[positions.length - 1];
        this.eraseAlongSegment(gesture, segment);
    }

    private handlePointerUp(session: InkDocSession, event: Event): void {
        if (!this.isDrawingSupported()) return;
        const gesture = this.gesture;
        if (!gesture || !this.gestureMatchesSession(gesture, session)) return;
        const pointerId = this.readPointerId(event);
        if (gesture.pointerId !== pointerId) return;
        const button = this.readPointerButton(event);
        if (button !== undefined && button !== 0) return;
        this.stopEvent(event);

        this.gesture = null;
        this.releasePointer(gesture);

        if (gesture.kind === "comic-pen") {
            const finalPoint = this.readPointerPoint(event);
            if (finalPoint) {
                const last = gesture.points[gesture.points.length - 1];
                if (!last || last.x !== finalPoint.x || last.y !== finalPoint.y) {
                    gesture.points.push(finalPoint);
                }
            }
            this.clearComicPreview(gesture.surface);
            this.finishComicPenStroke(gesture);
            return;
        }
        if (gesture.kind === "comic-eraser") {
            const finalPoint = this.readPointerPoint(event);
            if (finalPoint) {
                const segment = gesture.lastPoint ? [gesture.lastPoint, finalPoint] : [finalPoint];
                gesture.lastPoint = finalPoint;
                this.eraseComicAlongSegment(gesture, segment);
            }
            return;
        }

        if (gesture.kind === "pen") {
            const finalPoint = this.readPointerPoint(event);
            if (finalPoint) {
                const last = gesture.points[gesture.points.length - 1];
                if (!last || last.x !== finalPoint.x || last.y !== finalPoint.y) {
                    gesture.points.push(finalPoint);
                }
            }
            this.clearPreview(gesture);
            this.finishPenStroke(gesture);
            return;
        }

        const finalPoint = this.readPointerPoint(event);
        if (finalPoint) {
            const segment = gesture.lastPoint ? [gesture.lastPoint, finalPoint] : [finalPoint];
            gesture.lastPoint = finalPoint;
            this.eraseAlongSegment(gesture, segment);
        }
    }

    private handlePointerCancel(session: InkDocSession, event: Event): void {
        const gesture = this.gesture;
        if (!gesture || !this.gestureMatchesSession(gesture, session)) return;
        if (gesture.pointerId !== this.readPointerId(event)) return;
        this.stopEvent(event);
        this.cancelActiveGesture();
    }

    private handleLostPointerCapture(session: InkDocSession, event: Event): void {
        const gesture = this.gesture;
        if (!gesture || !this.gestureMatchesSession(gesture, session)) return;
        if (gesture.pointerId !== this.readPointerId(event)) return;
        this.cancelActiveGesture();
    }

    private handlePointerLeave(session: InkDocSession, event: Event): void {
        const gesture = this.gesture;
        if (!gesture || !this.gestureMatchesSession(gesture, session)) return;
        const rawId = (event as { pointerId?: unknown }).pointerId;
        if (typeof rawId === "number" && Number.isFinite(rawId) && rawId !== gesture.pointerId) return;
        if (!gesture.captured) {
            this.cancelActiveGesture();
        }
    }

    private isRelatedTargetInsideDocument(doc: Document, related: unknown): boolean {
        if (!related || typeof related !== "object") return false;
        try {
            if (related === doc) return true;
            const node = related as Node;
            if (node.ownerDocument === doc) return true;
            if (node.nodeType === 9) return node === doc;
            if (typeof doc.contains === "function" && doc.contains(node)) return true;
        } catch {
            return false;
        }
        return false;
    }

    private isRelatedTargetInsideSession(session: InkDocSession, related: unknown): boolean {
        if (session.doc) return this.isRelatedTargetInsideDocument(session.doc, related);
        if (!related || typeof related !== "object") return false;
        try {
            if (related === session.scopeTarget) return true;
            const node = related as Node;
            const root = typeof (node as Node & { getRootNode?: () => Node }).getRootNode === "function"
                ? (node as Node & { getRootNode: () => Node }).getRootNode()
                : null;
            if (root === session.scopeTarget) return true;
            if (session.scopeTarget instanceof ShadowRoot) {
                return session.scopeTarget.contains(node);
            }
        } catch {
            return false;
        }
        return false;
    }

    private handlePointerOut(session: InkDocSession, event: Event): void {
        const gesture = this.gesture;
        if (!gesture || !this.gestureMatchesSession(gesture, session)) return;
        const rawId = (event as { pointerId?: unknown }).pointerId;
        if (typeof rawId === "number" && Number.isFinite(rawId) && rawId !== gesture.pointerId) return;
        const related = (event as { relatedTarget?: unknown }).relatedTarget;
        if (this.isRelatedTargetInsideSession(session, related)) return;
        if (!gesture.captured) {
            this.cancelActiveGesture();
        }
    }

    private handleBlur(session: InkDocSession): void {
        const gesture = this.gesture;
        if (!gesture || !this.gestureMatchesSession(gesture, session)) return;
        this.cancelActiveGesture();
    }

    private handleSuppressEvent(session: InkDocSession, event: Event): void {
        if (!this.isDrawingSupported()) return;
        if (!this.isActiveSession(session)) return;
        this.stopEvent(event);
    }

    private handleTouchEvent(session: InkDocSession, event: Event): void {
        if (!this.isDrawingSupported()) return;
        if (!this.isActiveSession(session)) return;
        const touches = (event as TouchEvent).touches;
        const touchCount = touches && typeof touches.length === "number" ? touches.length : 0;
        if (touchCount >= 2) {
            this.cancelActiveGesture();
            this.cancelledTouchByMultitouch = true;
            return;
        }
        if (event.type === "touchstart" && touchCount === 1) {
            this.cancelledTouchByMultitouch = false;
            this.stopEvent(event);
            return;
        }
        if (this.cancelledTouchByMultitouch) {
            if (touchCount === 0) this.cancelledTouchByMultitouch = false;
            return;
        }
        this.stopEvent(event);
    }

    private clearPreview(gesture: InkPenGesture): void {
        const content = this.renderer.findContent(gesture.sectionIndex, gesture.doc);
        const overlayer = content?.overlayer;
        if (overlayer && typeof overlayer.removeInk === "function") {
            try {
                overlayer.removeInk(INK_PREVIEW_KEY);
            } catch {
                // Preview cleanup is best-effort.
            }
        }
    }

    private updatePreview(gesture: InkPenGesture): void {
        if (gesture.points.length < 2) return;
        const content = this.renderer.findContent(gesture.sectionIndex, gesture.doc);
        const overlayer = content?.overlayer;
        if (!overlayer || typeof overlayer.addInk !== "function") return;
        const offset = computeInkOverlayOffset(inkOverlayContextFor(
            gesture.doc,
            overlayer,
            this.host.getViewScale?.() ?? 1,
        ));
        const overlayPoints = convertInkPointsToOverlay(gesture.points, offset);
        if (overlayPoints.length < 2) return;
        try {
            overlayer.addInk(
                INK_PREVIEW_KEY,
                overlayPoints,
                formatInkColor(gesture.color),
                formatInkWidth(gesture.widthLevel, this.host.getRenderScale()),
            );
        } catch {
            // A live preview failure must not abort the stroke.
        }
    }

    private finishPenStroke(gesture: InkPenGesture): void {
        const simplified = simplifyStroke(gesture.points);
        if (simplified.length < 2) return;
        const content = this.renderer.findContent(gesture.sectionIndex, gesture.doc);
        if (!content) return;

        const doc = gesture.doc;
        const anchors: InkPointAnchorV2[] = [];
        for (const point of simplified) {
            let anchor: InkPointAnchorV2 | null = null;
            try {
                anchor = createReflowV2PointAnchor(
                    doc,
                    this.host.getView(),
                    gesture.sectionIndex,
                    point,
                    {
                        fallbackFontSize: this.host.getRenderScale() * DEFAULT_INK_FONT_SIZE,
                        cache: this.renderer.getV2MeasurementCache(),
                    },
                );
            } catch {
                anchor = null;
            }
            if (!anchor) continue;
            const normalized = quantizeReflowV2Anchor(anchor);
            if (isValidReflowV2Anchor(normalized)) anchors.push(normalized);
        }
        if (anchors.length < 2) return;

        const annotation = buildReflowInkAnnotationV2({
            bookId: gesture.bookId,
            sectionIndex: gesture.sectionIndex,
            color: gesture.color,
            widthLevel: gesture.widthLevel,
            points: anchors,
        });
        if (!annotation) return;

        this.renderer.addLocalStroke(annotation, {
            sectionIndex: gesture.sectionIndex,
            doc,
            points: simplified,
        });
        try {
            this.onAdd?.(annotation);
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[foliate] ink add callback failed', error);
        }
    }

    private clearComicPreview(surface: ComicPageSurface): void {
        const overlayer = surface.overlayer;
        if (overlayer && typeof overlayer.removeInk === "function") {
            try {
                overlayer.removeInk(INK_PREVIEW_KEY);
            } catch {
                // Preview cleanup is best-effort.
            }
        }
    }

    private comicDisplayScale(surface: ComicPageSurface): number {
        const raw = surface.getDisplayScale
            ? surface.getDisplayScale()
            : getComicDisplayScale(surface.doc);
        return Number.isFinite(raw) && raw > 0 ? raw : 1;
    }

    private updateComicPreview(gesture: ComicPenGesture): void {
        if (gesture.points.length < 2) return;
        const surface = gesture.surface;
        const overlayer = surface.overlayer;
        if (!overlayer || typeof overlayer.addInk !== "function") return;
        const overlayPoints: InkAnchorPoint[] = [];
        for (const point of gesture.points) {
            const normalized = surface.pointerToNormalized(point);
            if (!normalized) continue;
            const clamped = clampComicPagePoint(normalized);
            const mapped = surface.normalizedToOverlay(clamped);
            if (!mapped || !Number.isFinite(mapped.x) || !Number.isFinite(mapped.y)) continue;
            overlayPoints.push({ x: mapped.x, y: mapped.y });
        }
        if (overlayPoints.length < 2) return;
        try {
            overlayer.addInk(
                INK_PREVIEW_KEY,
                overlayPoints,
                formatInkColor(gesture.color),
                formatInkWidth(gesture.widthLevel, this.host.getRenderScale())
                    / this.comicDisplayScale(surface),
            );
        } catch {
            // A live preview failure must not abort the stroke.
        }
    }

    private finishComicPenStroke(gesture: ComicPenGesture): void {
        const surface = gesture.surface;
        const rect = surface.getImageRect();
        if (!rect || !(rect.width > 0) || !(rect.height > 0)) return;
        const maxX = rect.left + rect.width;
        const maxY = rect.top + rect.height;
        // Clip raw display points to the source page image before simplifying
        // in image-local CSS pixels so a stroke never spills to another page.
        const localPoints: Point[] = [];
        for (const point of gesture.points) {
            if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
            const x = Math.min(maxX, Math.max(rect.left, point.x));
            const y = Math.min(maxY, Math.max(rect.top, point.y));
            localPoints.push({ x: x - rect.left, y: y - rect.top });
        }
        const simplified = simplifyStroke(localPoints);
        if (simplified.length < 2) return;
        const normalizedPoints: Point[] = [];
        for (const point of simplified) {
            const display = { x: point.x + rect.left, y: point.y + rect.top };
            normalizedPoints.push(clampComicPagePoint(comicPointToPage(display, rect)));
        }
        const annotation = buildComicInkAnnotation({
            bookId: gesture.bookId,
            pageNumber: surface.pageNumber,
            color: gesture.color,
            widthLevel: gesture.widthLevel,
            points: normalizedPoints,
        });
        if (!annotation) return;
        if (typeof this.renderer.addLocalPageStroke === "function") {
            this.renderer.addLocalPageStroke(annotation);
        } else {
            this.renderer.add(annotation);
        }
        try {
            this.onAdd?.(annotation);
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[foliate] ink add callback failed', error);
        }
    }

    private eraseComicAlongSegment(gesture: ComicEraserGesture, eraserPoints: InkAnchorPoint[]): void {
        if (eraserPoints.length === 0) return;
        const surface = gesture.surface;
        if (!surface.getImageRect()) return;
        const displayScale = this.comicDisplayScale(surface);
        const targets: Annotation[] = [];
        for (const annotation of this.renderer.getAnnotations()) {
            const payload = getRenderablePageInk(annotation);
            if (!payload || payload.pageNumber !== surface.pageNumber) continue;
            const displayPoints: InkAnchorPoint[] = [];
            for (const normalized of payload.points) {
                const mapped = surface.normalizedToDisplay(normalized);
                if (!mapped || !Number.isFinite(mapped.x) || !Number.isFinite(mapped.y)) continue;
                displayPoints.push({ x: mapped.x, y: mapped.y });
            }
            if (displayPoints.length < 2) continue;
            const style = getInkStrokeStyle(annotation, this.host.getRenderScale());
            if (eraserHitsStroke(displayPoints, eraserPoints, {
                strokeWidth: style.width / displayScale,
                tolerance: DEFAULT_ERASER_TOLERANCE / displayScale,
            })) {
                targets.push(annotation);
            }
        }
        for (const annotation of targets) {
            const removed = this.renderer.removeLocalStroke(annotation.id);
            if (!removed) continue;
            try {
                this.onRemove?.(removed);
            } catch (error) {
                if (import.meta.env.DEV) console.warn('[foliate] ink remove callback failed', error);
            }
        }
    }

    private eraseAlongSegment(gesture: InkEraserGesture, eraserPoints: InkAnchorPoint[]): void {
        if (eraserPoints.length === 0) return;
        const doc = gesture.doc;
        const targets: Annotation[] = [];
        for (const annotation of this.renderer.getAnnotations()) {
            const payload = getRenderableReflowInk(annotation);
            if (!payload || payload.sectionIndex !== gesture.sectionIndex) continue;
            const points = this.renderer.resolvePointsForAnnotation(
                annotation,
                payload,
                gesture.sectionIndex,
                doc,
            );
            if (points.length < 2) continue;
            const style = getInkStrokeStyle(annotation, this.host.getRenderScale());
            if (eraserHitsStroke(points, eraserPoints, {
                strokeWidth: style.width,
                tolerance: resolveEraserTolerance(
                    DEFAULT_ERASER_TOLERANCE,
                    this.host.getViewScale?.() ?? 1,
                ),
            })) {
                targets.push(annotation);
            }
        }

        for (const annotation of targets) {
            const removed = this.renderer.removeLocalStroke(annotation.id);
            if (!removed) continue;
            try {
                this.onRemove?.(removed);
            } catch (error) {
                if (import.meta.env.DEV) console.warn('[foliate] ink remove callback failed', error);
            }
        }

        let removedHighlights: Annotation[] | null = null;
        try {
            const result = this.host.eraseReflowHighlights?.({
                doc,
                sectionIndex: gesture.sectionIndex,
                points: eraserPoints,
            });
            if (Array.isArray(result) && result.length > 0) {
                removedHighlights = result;
            }
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[foliate] reflow highlight erase failed', error);
        }
        if (removedHighlights) {
            const unique = new Map<string, Annotation>();
            for (const annotation of removedHighlights) {
                unique.set(annotation.id, annotation);
            }
            const batch = Array.from(unique.values()).sort((a, b) =>
                a.id < b.id ? -1 : a.id > b.id ? 1 : 0
            );
            try {
                this.onHighlightRemove?.(batch);
            } catch (error) {
                if (import.meta.env.DEV) console.warn('[foliate] highlight remove callback failed', error);
            }
        }
    }
}

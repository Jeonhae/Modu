import {
    INK_DEFAULT_COLOR,
    INK_DEFAULT_WIDTH,
} from "../../../core/lib/ink-annotation";
import type { Annotation, HighlightColor, InkPointAnchor, InkWidthLevel } from "../../../core/types";
import { createInkPointAnchor, sectionBoxForDocument, type InkAnchorPoint } from "../lib/ink-anchors";
import { simplifyStroke } from "../lib/ink-stroke";
import {
    buildReflowInkAnnotation,
    computeInkOverlayOffset,
    convertInkPointsToOverlay,
    DEFAULT_ERASER_TOLERANCE,
    eraserHitsStroke,
    formatInkColor,
    formatInkWidth,
    getInkStrokeStyle,
    getRenderableReflowInk,
    inkOverlayContextFor,
    INK_PREVIEW_KEY,
    isValidInkPointAnchor,
    normalizeInkColor,
    normalizeInkWidthLevel,
    quantizeInkAnchor,
} from "./foliate-ink-core";
import type { FoliateInkRenderer } from "./foliate-ink-render-cache";

export type FoliateInkTool = "none" | "pen" | "eraser";

export interface FoliateInkDrawingOptions {
    tool?: FoliateInkTool;
    color?: HighlightColor;
    widthLevel?: InkWidthLevel;
    bookId?: string;
    onAdd?: (annotation: Annotation) => void;
    onRemove?: (annotation: Annotation) => void;
}

export interface FoliateInkInteractionHost {
    getView(): any;
    getRenderScale(): number;
    isFixedLayout(): boolean;
}

interface InkStyleSnapshot {
    value: string;
    priority: string;
}

interface InkDocSession {
    doc: Document;
    win: Window | null;
    sectionIndex: number | null;
    styles: Map<Element, Map<string, InkStyleSnapshot>>;
    cleanup: () => void;
}

interface InkPenGesture {
    kind: "pen";
    pointerId: number;
    doc: Document;
    sectionIndex: number;
    captureTarget: Element | null;
    captured: boolean;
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
    lastPoint: InkAnchorPoint | null;
}

type InkGesture = InkPenGesture | InkEraserGesture;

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
    private readonly docSessions: Map<Document, InkDocSession> = new Map();
    private gesture: InkGesture | null = null;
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

        const toolChanged = nextTool !== this.tool;
        if (toolChanged) {
            this.cancelActiveGesture();
            this.tool = nextTool;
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

    isDrawingSupported(): boolean {
        return this.tool !== "none" && !this.host.isFixedLayout();
    }

    hasActiveGesture(): boolean {
        return this.gesture !== null;
    }

    cancelActiveGesture(): void {
        const gesture = this.gesture;
        if (!gesture) return;
        this.gesture = null;
        this.releasePointer(gesture);
        if (gesture.kind === "pen") {
            this.clearPreview(gesture);
        }
    }

    syncLoadedDocuments(): void {
        if (!this.isDrawingSupported()) {
            this.cancelActiveGesture();
            this.detachAllDocSessions();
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
        for (const [doc, session] of Array.from(this.docSessions.entries())) {
            if (!activeDocs.has(doc)) {
                this.detachDocSession(doc, session);
            }
        }
    }

    ensureDocSession(doc: Document, sectionIndex: number | null): void {
        if (!this.isDrawingSupported()) return;
        if (!doc || typeof doc.addEventListener !== "function") return;

        const existing = this.docSessions.get(doc);
        if (existing) {
            if (sectionIndex !== null && existing.sectionIndex === null) {
                existing.sectionIndex = sectionIndex;
            }
            this.applyDrawingStyles(existing);
            return;
        }

        this.attachGlobalListeners();
        const win = doc.defaultView ?? null;
        const session: InkDocSession = {
            doc,
            win,
            sectionIndex,
            styles: new Map(),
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
        add(doc, "pointerdown", onPointerDown, pointerOptions);
        add(doc, "pointermove", onPointerMove, pointerOptions);
        add(doc, "pointerup", onPointerUp, pointerOptions);
        add(doc, "pointercancel", onPointerCancel, pointerOptions);
        add(doc, "lostpointercapture", onLostPointerCapture, true);
        add(doc, "pointerleave", onPointerLeave, true);
        add(doc.documentElement, "pointerleave", onPointerLeave, true);
        add(doc, "pointerout", onPointerOut, true);
        add(doc, "contextmenu", onSuppress, true);
        add(doc, "selectstart", onSuppress, true);
        add(doc, "dragstart", onSuppress, true);
        add(doc, "click", onSuppress, true);
        add(doc, "dblclick", onSuppress, true);
        add(doc, "touchstart", onTouch, { capture: true, passive: false });
        add(doc, "touchmove", onTouch, { capture: true, passive: false });
        add(doc, "touchend", onTouch, { capture: true, passive: false });
        add(doc, "touchcancel", onTouch, { capture: true, passive: false });
        add(win, "blur", onBlur as EventListener);
        add(win, "pointerleave", onPointerLeave, true);

        session.cleanup = () => {
            while (removals.length > 0) {
                removals.pop()?.();
            }
        };
        this.docSessions.set(doc, session);
        this.applyDrawingStyles(session);
    }

    detachAllSessions(): void {
        this.cancelActiveGesture();
        this.detachAllDocSessions();
        this.removeGlobalListeners();
    }

    applyStylesToDocument(doc: Document): void {
        const session = this.docSessions.get(doc);
        if (session) this.applyDrawingStyles(session);
    }

    destroy(): void {
        this.detachAllSessions();
    }

    private detachDocSession(doc: Document, session: InkDocSession): void {
        if (this.gesture?.doc === doc) {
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

    private isEventInsideInkSession(event: Event): boolean {
        const target = event.target as Node | null;
        if (!target || typeof target !== "object") return false;
        const owner = target.nodeType === 9 ? target as Document : target.ownerDocument;
        return Boolean(owner && this.docSessions.has(owner));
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

    private applyDrawingStyles(session: InkDocSession): void {
        if (!this.isDrawingSupported()) return;
        const elements: Element[] = [];
        if (session.doc.documentElement) elements.push(session.doc.documentElement);
        if (session.doc.body) elements.push(session.doc.body);
        for (const element of elements) {
            for (const property of ["touch-action", "user-select", "-webkit-user-select"]) {
                this.suppressStyle(session, element, property, "none");
            }
        }
    }

    private suppressStyle(
        session: InkDocSession,
        element: Element,
        property: string,
        value: string,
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
            properties.set(property, { value: currentValue, priority: currentPriority });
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
            const style = (element as HTMLElement).style;
            if (!style) continue;
            for (const [property, saved] of properties) {
                try {
                    if (saved.value) {
                        style.setProperty(property, saved.value, saved.priority);
                    } else {
                        style.removeProperty(property);
                    }
                } catch {
                    // Ignore restore errors on detached elements.
                }
            }
        }
        session.styles.clear();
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

    private handlePointerDown(session: InkDocSession, event: Event): void {
        if (!this.isDrawingSupported()) return;
        const button = this.readPointerButton(event);
        if (button !== undefined && button !== 0) return;
        const pointerId = this.readPointerId(event);
        const isPrimary = (event as { isPrimary?: unknown }).isPrimary;
        if (isPrimary === false) {
            this.stopEvent(event);
            if (this.gesture?.kind === "pen" && this.gesture.pointerId !== pointerId) {
                this.cancelActiveGesture();
            }
            return;
        }

        this.stopEvent(event);
        if (this.gesture) {
            if (this.gesture.kind === "pen") {
                if (this.gesture.pointerId !== pointerId) {
                    this.cancelActiveGesture();
                }
                return;
            }
            // A new primary pointerdown always ends a stale eraser gesture
            // (for example after a pointerup was missed outside the iframe)
            // and starts a fresh eraser gesture with the new pointer.
            this.cancelActiveGesture();
        }

        const point = this.readPointerPoint(event);
        if (!point) return;
        const resolved = this.resolveContentForSession(session);
        if (!resolved) return;
        const captureTarget = this.resolveCaptureTarget(event, session.doc);
        const captured = this.capturePointer(captureTarget, pointerId);

        if (this.tool === "eraser") {
            const gesture: InkEraserGesture = {
                kind: "eraser",
                pointerId,
                doc: session.doc,
                sectionIndex: resolved.sectionIndex,
                captureTarget,
                captured,
                lastPoint: point,
            };
            this.gesture = gesture;
            this.eraseAlongSegment(gesture, [point]);
            return;
        }

        const gesture: InkPenGesture = {
            kind: "pen",
            pointerId,
            doc: session.doc,
            sectionIndex: resolved.sectionIndex,
            captureTarget,
            captured,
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
        if (!gesture || gesture.doc !== session.doc) return;
        const pointerId = this.readPointerId(event);
        if (gesture.pointerId !== pointerId) return;
        this.stopEvent(event);

        const positions = this.readMovePoints(event);
        if (positions.length === 0) return;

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
        if (!gesture || gesture.doc !== session.doc) return;
        const pointerId = this.readPointerId(event);
        if (gesture.pointerId !== pointerId) return;
        const button = this.readPointerButton(event);
        if (button !== undefined && button !== 0) return;
        this.stopEvent(event);

        this.gesture = null;
        this.releasePointer(gesture);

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
        if (!gesture || gesture.doc !== session.doc) return;
        if (gesture.pointerId !== this.readPointerId(event)) return;
        this.stopEvent(event);
        this.cancelActiveGesture();
    }

    private handleLostPointerCapture(session: InkDocSession, event: Event): void {
        const gesture = this.gesture;
        if (!gesture || gesture.doc !== session.doc) return;
        if (gesture.pointerId !== this.readPointerId(event)) return;
        this.cancelActiveGesture();
    }

    private handlePointerLeave(session: InkDocSession, event: Event): void {
        const gesture = this.gesture;
        if (!gesture || gesture.doc !== session.doc) return;
        const rawId = (event as { pointerId?: unknown }).pointerId;
        if (typeof rawId === "number" && Number.isFinite(rawId) && rawId !== gesture.pointerId) return;
        if (gesture.kind === "pen" || !gesture.captured) {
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

    private handlePointerOut(session: InkDocSession, event: Event): void {
        const gesture = this.gesture;
        if (!gesture || gesture.doc !== session.doc) return;
        const rawId = (event as { pointerId?: unknown }).pointerId;
        if (typeof rawId === "number" && Number.isFinite(rawId) && rawId !== gesture.pointerId) return;
        const related = (event as { relatedTarget?: unknown }).relatedTarget;
        if (this.isRelatedTargetInsideDocument(session.doc, related)) return;
        if (gesture.kind === "pen" || !gesture.captured) {
            this.cancelActiveGesture();
        }
    }

    private handleBlur(session: InkDocSession): void {
        const gesture = this.gesture;
        if (!gesture || gesture.doc !== session.doc) return;
        this.cancelActiveGesture();
    }

    private handleSuppressEvent(session: InkDocSession, event: Event): void {
        if (!this.isDrawingSupported()) return;
        if (!this.docSessions.has(session.doc)) return;
        this.stopEvent(event);
    }

    private handleTouchEvent(session: InkDocSession, event: Event): void {
        if (!this.isDrawingSupported()) return;
        if (!this.docSessions.has(session.doc)) return;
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
        const offset = computeInkOverlayOffset(inkOverlayContextFor(gesture.doc, overlayer));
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
        const sectionBox = sectionBoxForDocument(doc);
        const anchors: InkPointAnchor[] = [];
        for (const point of simplified) {
            let anchor: InkPointAnchor;
            try {
                anchor = createInkPointAnchor(
                    doc,
                    this.host.getView(),
                    gesture.sectionIndex,
                    point,
                    sectionBox,
                    this.renderer.getAnchorCache(),
                );
            } catch {
                continue;
            }
            anchor = quantizeInkAnchor(anchor);
            if (isValidInkPointAnchor(anchor)) anchors.push(anchor);
        }
        if (anchors.length < 2) return;

        const annotation = buildReflowInkAnnotation({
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
                tolerance: DEFAULT_ERASER_TOLERANCE,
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
}

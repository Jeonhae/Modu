import './comic-strip';
import { ComicFlowController, comicBookForFlow, isComicFormat } from './comic-flow';
import { readCbrAsCbz } from '../../../core/lib/cbr';

import type {
    DocLocation,
    DocMetadata,
    TocItem,
    HighlightColor,
    Annotation,
    SearchResult,
    ReadingFlow,
    PageLayout,
    ThemeSettings,
    ReaderTheme,
    BookFormat,
} from '../../../core/types';
import { isFixedLayout } from '../../../core/types';
import { computeTextSelectionRects } from '../foliate/selection-rects';
import { isNativeRangeFile, openNativeRangeFile, type BookSource } from '../../../core/lib/native-range-file';
import {
    isInkAnnotation,
    isTextAnnotation,
} from '../../../core/lib/ink-annotation';
import { getInkLocationTarget } from '../../../core/lib/ink-navigation';
import {
    computeInkOverlayOffset,
    getComicDisplayScale,
    inkOverlayContextFor,
    type ComicPageSurface,
} from './foliate-ink-core';
import {
    formatReaderFontSizePx,
    resolveInkBaseScale,
    resolveReaderFontSize,
} from '../lib/reader-typography';
import { normalizeViewScale, resolveKeyboardPanStep } from '../lib/reader-view-scale';
import { shouldPanWithKeyboard } from '../lib/reflow-gesture-rules';
import { baseRectToVisualRect } from '../lib/reader-view-geometry';
import {
    comicPointToPage,
    pagePointToComic,
    type Point as ComicPoint,
    type Rect as ComicRect,
} from '../lib/comic-ink-coordinates';
import {
    FoliateInkInteractionController,
    type FoliateInkDrawingOptions,
} from './foliate-ink-interaction';
import { FoliateInkRenderer } from './foliate-ink-render-cache';
import { getInkShortcutAction, isInkShortcutEditableTarget, type InkShortcutAction } from '../lib/ink-keyboard';
import { 
    registerEngineStyleCallback,
    getCurrentReaderSettings,
} from '../../../core/lib/design-tokens';
import { isTauri, isWebKitGTK } from '../../../core/lib/env';
import { toDocMetadata } from './doc-metadata';
import { collectAudioSections } from './audio-sections';
import { Overlayer } from '../foliate-js-runtime/overlayer.js';
import { useLibraryStore } from '../../../core/store';
import { isUserRelocation } from '../lib/resume-progress';
import {
    applyRendererLayoutAttributes,
    buildFoliateStyles,
    computeFoliateCssKey,
    extractTocItems,
    getHighlightColor,
    SELECTION_FILL,
    SELECTION_OVERLAY_CLASS,
} from './foliate-styles';
import { FoliateSelectionController, type ExternalSelectionPointerType } from './foliate-selection';
import {
    ReflowInputBridge,
    type ReflowActiveTool,
    type ReflowContentLayer,
    type ReflowPoint,
    type ReflowPointTarget,
} from './reflow-input-bridge';
import { ReflowInputSurface, type ReflowInputCursor } from './reflow-input-surface';
import {
    expandSelectionAtCaret,
    resolveCaretFromPoint,
    type ReflowCaret,
} from './reflow-selection-adapter';
import {
    ReflowPointerRouter,
    type ReflowPointerInput,
    type ReflowPointerPhase,
} from './reflow-pointer-router';
import {
    ReflowScrollController,
    type ReflowScrollCancelReason,
} from './reflow-scroll-controller';
import {
    ReflowSelectionHandleLayer,
    type ReflowSelectionHandleRole,
} from './reflow-selection-handles';
import {
    createReaderTextSelection,
    type ReaderTextSelection,
} from '../lib/selection-payload';
import {
    annotationCursorToolForReflowTool,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";

const READER_SEARCH_EXACT_LIMIT = 120;
const MIN_READER_ZOOM_LEVEL = 0.2;
const MIN_PAGED_READER_ZOOM_LEVEL = 1.0;
const MAX_READER_ZOOM_LEVEL = 4.0;
const READER_ZOOM_STEP = 0.1;
const REFLOW_CURSOR_AUTOHIDE_DELAY_MS = 1000;
const REFLOW_MULTI_CLICK_MAX_DELAY_MS = 400;
const REFLOW_MULTI_CLICK_MAX_DISTANCE = 10;
const REFLOW_DOUBLE_TAP_MAX_DELAY_MS = 280;
const REFLOW_DOUBLE_TAP_MAX_DISTANCE = 28;
const REFLOW_DOUBLE_TAP_DEFAULT_ZOOM_PERCENT = 130;
const READER_OPEN_TIMEOUT_MS = 20000;
const READER_INITIAL_NAVIGATION_TIMEOUT_MS = 15000;
const READER_INITIAL_NAVIGATION_RETRIES = 1;

// Parsed foliate Book models, keyed by stable book identity (materialized
// path or filename+size) so repeat opens skip EPUB OPF/nav re-parsing. The
// Book keeps its source File/Blob alive, so the cache is intentionally small.
const BOOK_MODEL_CACHE_LIMIT = 2;
/** `MediaOverlay` in foliate-js-runtime/epub.js. Fires `highlight`, `unhighlight`, `finished`, `error`. */
export interface MediaOverlayPlayer extends EventTarget {
    pause(): void;
    resume(): void;
    stop(): void;
    prev(): void;
    next(): void;
    setVolume(volume: number): void;
    setRate(rate: number): void;
}

const bookModelCache = new Map<string, { book: unknown; cleanup: () => void }>();

function baseStyleKey(
    settings: NonNullable<ReturnType<typeof getCurrentReaderSettings>>,
    flow: ReadingFlow,
    layout: PageLayout,
    theme: ReaderTheme,
): string {
    return [
        settings.fontSize,
        settings.lineHeight,
        settings.fontFamily,
        settings.letterSpacing,
        settings.wordSpacing,
        settings.textAlign,
        settings.hyphenation,
        settings.forcePublisherStyles ?? false,
        settings.enableAnimations ?? false,
        flow,
        layout,
        theme,
    ].join('|');
}

function isBookInModelCache(book: unknown): boolean {
    if (!book) return false;
    for (const entry of bookModelCache.values()) {
        if (entry.book === book) return true;
    }
    return false;
}

function readComicRect(element: Element | null | undefined): ComicRect | null {
    if (!element || typeof (element as unknown as { getBoundingClientRect?: unknown }).getBoundingClientRect !== 'function') {
        return null;
    }
    try {
        const rect = (element as Element).getBoundingClientRect();
        if (!rect || typeof rect !== 'object') return null;
        const left = rect.left;
        const top = rect.top;
        const width = rect.width;
        const height = rect.height;
        if (![left, top, width, height].every((value) => typeof value === 'number' && Number.isFinite(value))) {
            return null;
        }
        if (width <= 0 || height <= 0) return null;
        return { left, top, width, height };
    } catch {
        return null;
    }
}

interface ComicPageElementInfo {
    index: number;
    page: HTMLElement;
    image: HTMLImageElement | null;
}

interface ReaderSearchExcerpt {
    pre?: string;
    match?: string;
    post?: string;
}

export interface FootnoteData {
    text: string;
    html?: string;
    title?: string;
    href?: string;
    rect?: { top: number; left: number; right: number; bottom: number; width: number; height: number };
}

export interface FoliateEngineOptions {
    onLocationChange?: (location: DocLocation) => void;
    onReady?: (metadata: DocMetadata, toc: TocItem[]) => void;
    onError?: (error: Error) => void;
    onTextSelected?: (selection: ReaderTextSelection) => void;
    onTextSelectionCleared?: () => void;
    onSelectionInteractionStart?: () => void;
    onSelectionDragConfirmed?: () => void;
    onHighlightActivated?: (selection: ReaderTextSelection) => void;
    onViewportTap?: () => void;
    onZoomGestureChange?: (zoomPercent: number, focal?: { x: number; y: number }) => void;
    shouldForceViewportTap?: () => boolean;
    onFootnote?: (data: FootnoteData) => void;
    /** Ink undo/redo shortcut forwarded from a focused section iframe. */
    onInkShortcut?: (action: InkShortcutAction) => boolean;
    /** Escape forwarded from a focused section iframe. */
    onInkEscape?: () => boolean;
}

export type { FoliateInkDrawingOptions, FoliateInkTool } from './foliate-ink-interaction';

export class FoliateEngine {
    private container: HTMLElement | null = null;
    private view: any = null;
    private book: any = null;
    private options: FoliateEngineOptions = {};
    private annotations: Map<string, Annotation> = new Map();
    private annotationLocations: Map<string, Annotation> = new Map();
    private readonly inkRenderer: FoliateInkRenderer;
    private readonly inkInteraction: FoliateInkInteractionController;
    private inkGlobalLayoutListenersAttached = false;
    private inkContainerResizeObserver: ResizeObserver | null = null;
    private _inkKeyboardAttached = new WeakSet<Document>();
    private readonly docComicOverlays = new WeakMap<Document, Map<number, { overlayer: any; element: Element }>>();
    private readonly pageComicOverlays = new Map<HTMLElement, { overlayer: any; element: Element }>();
    private readonly attachedComicRenderers = new WeakSet<object>();

    private handleReflowLayoutChange(): void {
        this.cancelReflowGesture('layout');
        this.syncReflowInputSurface();
        this.refreshReflowSelectionHandles();
    }

    private readonly handleGlobalInkResize = (): void => {
        this.handleReflowLayoutChange();
        if (!this.view || !this.book) return;
        this.invalidateInkLayout();
    };
    /** location → spine index, resolved once through foliate (null = unresolvable). */
    private annotationSectionCache: Map<string, number | null> = new Map();
    /** Overlayers that already hold every annotation of their section. */
    private populatedOverlayers: WeakSet<object> = new WeakSet();
    /** Section documents whose selection is drawn by the overlayer. */
    private selectionOverlayDocs: WeakSet<Document> = new WeakSet();
    private currentLocation: DocLocation | null = null;
    private sectionFractions: number[] = [];
    private sectionPageCounts: Map<number, number> = new Map();

    private comicFlowController = new ComicFlowController();
    private format: BookFormat = 'epub';
    private isFixedLayoutFormat = false;

    private layout: PageLayout = 'single';
    private flow: ReadingFlow = 'paged';
    private zoom_level = 1;
    
    private selectionNavLockUntil = 0;
    private theme: ReaderTheme = 'light';
    
    private pendingUpdateFrame: number | null = null;

    private _lastCssSettingsKey = '';
    private _lastBaseStyleKey = '';
    /** Exactly what was last passed to `renderer.setStyles`: foliate's base sheet and ours. */
    private _lastCssResult: string | [string, string] | null = null;
    private _lastAnnotationActivatedAt = 0;

    private unsubscribeFromStyles: (() => void) | null = null;

    private _keyboardAttached = new WeakSet<Document>();

    private _awaitingInitialRelocate = false;
    
    private _lastSectionIndex = -1;
    
    private _navigationInProgress = false;

    private pendingTimeouts: Set<number> = new Set();
    private readonly selectionController: FoliateSelectionController;
    private readonly reflowInputBridge: ReflowInputBridge;
    private readonly reflowInputSurface: ReflowInputSurface;
    private readonly reflowPointerRouter: ReflowPointerRouter;
    private readonly reflowScrollController: ReflowScrollController;
    private readonly reflowSelectionHandles: ReflowSelectionHandleLayer;
    private reflowSurfaceMount: HTMLElement | null = null;
    private reflowSurfaceSupported = false;
    private reflowSurfaceLayerVersion = -1;
    private reflowBoundLayerDoc: Document | null = null;
    private reflowScrollHost: HTMLElement | null = null;
    private reflowInputEnabled = true;
    private reflowActiveTool: ReflowActiveTool = 'none';
    private reflowDesiredCursor: ReflowInputCursor = 'default';
    private reflowCursorHidden = false;
    private reflowCursorIdleTimer: ReturnType<typeof setTimeout> | null = null;
    private reflowCursorAutoHideOverride: boolean | null = null;
    private reflowHoverFrame: number | null = null;
    private reflowHoverClient: { x: number; y: number } | null = null;
    private reflowRouterCallbackDepth = 0;
    private reflowPreviousZoomPercent = REFLOW_DOUBLE_TAP_DEFAULT_ZOOM_PERCENT;
    private reflowClickState: {
        count: number;
        time: number;
        clientX: number;
        clientY: number;
    } | null = null;
    private reflowDoubleTap: {
        time: number;
        clientX: number;
        clientY: number;
    } | null = null;
    private pendingActivationTarget: ReflowPointTarget | null = null;
    private pendingActivationPointerId: number | null = null;
    private pendingActivationClient: { x: number; y: number } | null = null;
    private pendingActivationAt = 0;
    private reflowTouchGesture: {
        pointerId: number;
        startClientX: number;
        startClientY: number;
        startPoint: ReflowPoint;
        startTime: number;
        lastClientX: number;
        lastClientY: number;
        doc: Document | null;
        sectionIndex: number;
        lastMoveTime: number | null;
        lastMoveX: number;
        lastMoveY: number;
        velocityX: number;
        velocityY: number;
        velocitySamples: number;
        moved: boolean;
        selecting: boolean;
        scrolling: boolean;
        panned: boolean;
        activationOnly: boolean;
        selectionFocusCaret: ReflowCaret | null;
        stageNotified: boolean;
        timer: ReturnType<typeof setTimeout> | null;
    } | null = null;
    private reflowPinch: {
        startDistance: number;
        startScale: number;
        lastMidX: number;
        lastMidY: number;
        targetScale: number;
        lastFocal: { x: number; y: number } | null;
        stageNotified: boolean;
    } | null = null;
    private reflowSelectionTouchSelection = false;
    private readonly reflowExternalInputFlagRenderers = new WeakSet<object>();
    private reflowWheelStageTimer: ReturnType<typeof setTimeout> | null = null;
    private reflowWheelStageNotified = false;
    private reflowHandleDragPoint: ReflowPoint | null = null;
    private reflowHandleDragDoc: Document | null = null;
    private reflowHandleDragPointerType: ExternalSelectionPointerType | null = null;
    private reflowHandleSuppressDepth = 0;
    private reflowFocusHandoffInProgress = false;
    private reflowSelectionPointer: {
        pointerId: number;
        pointerType: ExternalSelectionPointerType;
        doc: Document;
        sectionIndex: number;
        startPoint: ReflowPoint;
        startClientX: number;
        startClientY: number;
        startTime: number;
        moved: boolean;
        targetKind: ReflowPointTarget['kind'];
        hadSelection: boolean;
        multiClick: number;
        selectionFocusCaret: ReflowCaret | null;
        selectionStarted: boolean;
    } | null = null;

    private readonly handleReflowWheel = (event: WheelEvent): void => {
        if (!this.isReflowSurfaceSupported()) return;
        this.reflowScrollController.cancel('wheel');
        if (event.ctrlKey || event.metaKey) return;
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1;
        const dx = (Number.isFinite(event.deltaX) ? event.deltaX : 0) * unit;
        const dy = (Number.isFinite(event.deltaY) ? event.deltaY : 0) * unit;
        if (!dx && !dy) return;
        let handled = false;
        const renderer = this.view?.renderer as any;
        if (renderer && typeof renderer.scrollStageBy === 'function') {
            if (this.flow === 'scroll') {
                this.notifyReflowWheelStageStart();
                renderer.scrollStageBy(dx, dy, false);
                handled = true;
            } else if (this.getViewScale() > 1) {
                this.notifyReflowWheelStageStart();
                renderer.scrollStageBy(dx, dy, false);
                handled = true;
            }
        }
        if (!handled && this.flow === 'scroll' && renderer && typeof renderer.scrollBy === 'function') {
            this.notifyReflowWheelStageStart();
            handled = this.reflowInputBridge.scrollBy(dx, dy);
        }
        if (handled) {
            try {
                event.preventDefault();
                event.stopPropagation();
            } catch {
                // Synthetic wheel events may not support preventDefault.
            }
        }
        this.refreshReflowSelectionHandles();
    };

    private readonly handleReflowSurfaceTouch = (event: TouchEvent): void => {
        if (!this.isReflowSurfaceSupported()) return;
        // The pointer router owns reflow touch gestures; keep native touch
        // events from also reaching legacy host/paginator touch listeners.
        event.stopPropagation();
    };

    private readonly suppressReflowSurfaceEvent = (event: Event): void => {
        if (!this.isReflowSurfaceSupported()) return;
        event.preventDefault();
        event.stopPropagation();
    };

    private readonly handleReflowSurfaceHover = (event: PointerEvent): void => {
        if (!this.isReflowSurfaceSupported()) return;
        if (event.pointerType === 'touch') return;
        if (this.isReflowPointerInteractionActive()) return;
        this.reflowHoverClient = { x: event.clientX, y: event.clientY };
        if (this.reflowHoverFrame !== null) return;
        if (typeof requestAnimationFrame !== 'function') {
            this.flushReflowHover();
            return;
        }
        let completed = false;
        const frame = requestAnimationFrame(() => {
            completed = true;
            this.reflowHoverFrame = null;
            this.flushReflowHover();
        });
        if (!completed) {
            this.reflowHoverFrame = frame;
        }
    };

    private flushReflowHover(): void {
        const client = this.reflowHoverClient;
        this.reflowHoverClient = null;
        if (!client) return;
        if (!this.isReflowSurfaceSupported()) return;
        if (this.isReflowPointerInteractionActive()) return;
        this.syncReflowInputSurface();
        const mapped = this.mapReflowClientPoint(client.x, client.y);
        if (!mapped) {
            this.applyReflowToolCursor();
            this.showReflowCursor(true);
            return;
        }
        const target = this.reflowInputBridge.resolvePointTarget(mapped.point);
        this.applyReflowCursor(target);
        this.showReflowCursor(true);
    }

    private readonly handleReflowHostScroll = (): void => {
        const external = this.reflowScrollController.onExternalScroll();
        if (external) this.refreshReflowSelectionHandles();
    };

    private readonly handleReflowWindowKeyDown = (event: KeyboardEvent): void => {
        if (isInkShortcutEditableTarget(event.target)) return;
        this.clearReflowTouchSelectionForKeyboard();
        if (!this.reflowScrollController.isActive()) return;
        switch (event.key) {
            case 'ArrowLeft':
            case 'ArrowRight':
            case 'ArrowUp':
            case 'ArrowDown':
            case 'PageUp':
            case 'PageDown':
            case ' ':
            case 'Home':
            case 'End':
                this.reflowScrollController.cancel('keyboard');
                break;
        }
    };

    private readonly handleReflowDeactivation = (): void => {
        this.cancelReflowInteractions('deactivation');
    };

    private readonly handleReflowWindowBlur = (): void => {
        // Focus handoff into the section iframe can surface as a parent-window
        // blur without being a true application deactivation.
        if (this.reflowFocusHandoffInProgress || this.isReflowContentFocused()) return;
        this.cancelReflowInteractions('deactivation');
    };

    /** True while keyboard focus is inside the active reflow section document. */
    public isReflowContentFocused(): boolean {
        try {
            const doc = this.reflowInputBridge.getLayer()?.doc;
            return Boolean(doc && typeof doc.hasFocus === 'function' && doc.hasFocus());
        } catch {
            return false;
        }
    }

    private readonly handleReflowVisibilityChange = (): void => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            this.cancelReflowInteractions('deactivation');
        }
    };

    private readonly handleReflowSelectionChange = (): void => {
        this.refreshReflowSelectionHandles();
    };

    constructor(options: FoliateEngineOptions = {}) {
        this.options = options;
        this.inkRenderer = new FoliateInkRenderer({
            getView: () => this.view,
            getBook: () => this.book,
            getRenderScale: () => this.getInkRenderScale(),
            getViewScale: () => this.getViewScale(),
            isComic: () => this.isComicInkContext(),
            getComicSurfaces: () => this.getComicInkSurfaces(),
        });
        this.inkInteraction = new FoliateInkInteractionController({
            getView: () => this.view,
            getRenderScale: () => this.getInkRenderScale(),
            getViewScale: () => this.getViewScale(),
            isFixedLayout: () => this.isFixedLayoutFormat,
            isComic: () => this.isComicInkContext(),
            getComicSurfaces: () => this.getComicInkSurfaces(),
            eraseReflowHighlights: (input) => this.eraseReflowHighlights(input),
        }, this.inkRenderer);
        this.selectionController = new FoliateSelectionController({
            getView: () => this.view,
            getBook: () => this.book,
            getViewScale: () => this.getViewScale(),
            getCFIFromRange: (index, range) => this.getCFIFromRange(index, range),
            pendingTimeouts: this.pendingTimeouts,
            setSelectionNavLockUntil: (until) => { this.selectionNavLockUntil = until; },
            getLastAnnotationActivatedAt: () => this._lastAnnotationActivatedAt,
            onSelectionCleared: () => this.options.onTextSelectionCleared?.(),
            onViewportTap: () => this.options.onViewportTap?.(),
            shouldForceViewportTap: () => this.options.shouldForceViewportTap?.() ?? false,
            onFootnote: (data) => this.options.onFootnote?.(data),
            onSelectionInteractionStart: () => this.options.onSelectionInteractionStart?.(),
            onSelectionDragConfirmed: () => this.options.onSelectionDragConfirmed?.(),
        });
        this.reflowInputBridge = new ReflowInputBridge({
            getRenderer: () => this.view?.renderer,
            getViewScale: () => this.getViewScale(),
        });
        this.reflowInputSurface = new ReflowInputSurface();
        this.reflowScrollController = new ReflowScrollController({
            onProgress: (position) => {
                try {
                    const renderer = this.view?.renderer as any;
                    if (renderer && typeof renderer.applyExternalScrollProgress === 'function') {
                        renderer.applyExternalScrollProgress(position);
                    } else if (renderer && typeof renderer.dispatchEvent === 'function') {
                        renderer.dispatchEvent(
                            new CustomEvent("reflow-scroll-progress", { detail: position }),
                        );
                    }
                } catch {
                    // Scroll progress notifications are best-effort.
                }
                this.refreshReflowSelectionHandles();
            },
            onBoundary: (intent) => {
                this.handleReflowScrollBoundary(intent);
            },
        });
        this.reflowPointerRouter = new ReflowPointerRouter({
            onPointer: (phase, input) => this.withReflowRouterCallback(
                () => this.handleReflowPointer(phase, input),
            ),
            onMultiTouch: (phase, pointers) => this.withReflowRouterCallback(
                () => this.handleReflowMultiTouch(phase, pointers),
            ),
            onLostCapture: () => this.withReflowRouterCallback(() => {
                // Only cancel when a reflow gesture is still genuinely active.
                // Normal pointerup releases capture after the pointer was removed
                // and must not discard pending selection commits or momentum.
                if (this.hasActiveReflowInteraction()) {
                    this.cancelReflowInteractions('deactivation');
                }
            }),
        });
        this.reflowSelectionHandles = new ReflowSelectionHandleLayer({
            onDragStart: (role, event) => this.handleReflowHandleDragStart(role, event),
            onDragMove: (_role, event) => this.handleReflowHandleDrag(_role, event),
            onDragEnd: (_role, event) => this.finishReflowHandleDrag(event),
            onDragCancel: () => this.cancelReflowHandleDrag(),
        });
        if (typeof window !== 'undefined') {
            window.addEventListener('keydown', this.handleReflowWindowKeyDown, true);
            window.addEventListener('blur', this.handleReflowWindowBlur);
            window.addEventListener('pagehide', this.handleReflowDeactivation);
        }
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', this.handleReflowVisibilityChange);
        }
        this.reflowInputSurface.element.addEventListener('wheel', this.handleReflowWheel, { passive: false });
        this.reflowInputSurface.element.addEventListener('pointermove', this.handleReflowSurfaceHover);
        this.reflowInputSurface.element.addEventListener('touchstart', this.handleReflowSurfaceTouch, { passive: true });
        this.reflowInputSurface.element.addEventListener('touchmove', this.handleReflowSurfaceTouch, { passive: true });
        this.reflowInputSurface.element.addEventListener('touchend', this.handleReflowSurfaceTouch, { passive: true });
        this.reflowInputSurface.element.addEventListener('touchcancel', this.handleReflowSurfaceTouch, { passive: true });
        this.reflowInputSurface.element.addEventListener('contextmenu', this.suppressReflowSurfaceEvent);
        this.reflowInputSurface.element.addEventListener('dblclick', this.suppressReflowSurfaceEvent);
        this.ensureGlobalInkListeners();
        this.syncReflowExternalInputRuntimeFlag(this.isReflowSurfaceSupported());
    }

    public isReflowInputSurfaceActive(): boolean {
        return Boolean(this.reflowSurfaceMount)
            && this.reflowInputEnabled
            && this.isReflowSurfaceSupported();
    }

    private isReflowSurfaceSupported(): boolean {
        return !this.isFixedLayoutFormat
            && !isComicFormat(this.format)
            && !this.isComicInkContext();
    }

    /** Enable/disable the runtime reflow input surface (loading/error states). */
    public setReflowInputEnabled(enabled: boolean): void {
        const next = Boolean(enabled);
        if (this.reflowInputEnabled === next) return;
        this.reflowInputEnabled = next;
        if (!next) this.cancelReflowInteractions('deactivation');
        this.syncReflowInputSurface();
        this.applyReflowToolCursor();
        this.resetReflowCursorAutoHide();
    }

    /** Select the active reflow pointer tool (pen/eraser/highlighter/none). */
    public setReflowActiveTool(tool: ReflowActiveTool): void {
        const next: ReflowActiveTool = tool === 'pen' || tool === 'eraser' || tool === 'highlighter'
            ? tool
            : 'none';
        if (this.reflowActiveTool === next) return;
        this.cancelReflowGesture('deactivation');
        this.reflowActiveTool = next;
        this.syncReflowInputSurface();
        this.applyReflowToolCursor();
        this.resetReflowCursorAutoHide();
    }

    /** Cancel every active reflow interaction (pointer, selection, ink, scroll, handles). */
    public cancelReflowInteractions(reason: ReflowScrollCancelReason = 'deactivation'): void {
        this.cancelReflowGesture(reason, { preserveSelectionHandles: reason === 'panel' });
        if (this.reflowRouterCallbackDepth === 0) {
            this.reflowPointerRouter.reset();
        }
    }

    /**
     * Control cursor auto-hide on the runtime surface. The Foliate view's
     * `autohide-cursor` attribute remains supported as the default source when
     * this API has not been called. There is no ReaderSettings cursor-autohide
     * field yet, so callers that add one should forward it here.
     */
    public setReflowCursorAutoHide(enabled: boolean): void {
        const next = Boolean(enabled);
        this.reflowCursorAutoHideOverride = next;
        try {
            if (this.view) {
                if (next && typeof this.view.setAttribute === 'function') {
                    this.view.setAttribute('autohide-cursor', '');
                } else if (!next && typeof this.view.removeAttribute === 'function') {
                    this.view.removeAttribute('autohide-cursor');
                }
            }
        } catch {
            // Detached views may not expose attribute mutation.
        }
        this.applyReflowToolCursor();
        this.resetReflowCursorAutoHide();
    }

    public syncReflowInputSurface(): void {
        const layerChanged = this.reflowInputBridge.sync();
        const layer: ReflowContentLayer | null = this.reflowInputBridge.getLayer();
        const layerVersion = this.reflowInputBridge.getLayerVersion();
        const supported = this.isReflowSurfaceSupported();
        const mount = supported ? (layer?.mount ?? null) : null;
        const hadPreviousLayer = this.reflowSurfaceLayerVersion >= 0;
        const versionChanged = layerVersion !== this.reflowSurfaceLayerVersion;
        this.syncReflowExternalInputRuntimeFlag(supported);
        if (hadPreviousLayer && (layerChanged || versionChanged)) {
            this.cancelReflowGesture('navigation');
        } else if (!supported && (hadPreviousLayer || this.reflowSurfaceSupported)) {
            this.cancelReflowGesture('layout');
        }
        if (!supported || !mount) this.endReflowExternalSelectionPointer();
        this.reflowSurfaceLayerVersion = layerVersion;
        this.reflowSurfaceSupported = supported;

        const doc = layer?.doc ?? null;
        this.bindReflowLayerDoc(doc);

        const previousMount = this.reflowSurfaceMount;
        if (mount) {
            this.withReflowHandleSuppression(() => {
                this.reflowInputSurface.mount(mount);
                this.reflowSelectionHandles.mount(mount);
            });
            this.reflowInputSurface.setTouchAction('none');
            this.reflowInputSurface.setEnabled(this.reflowInputEnabled);
            this.reflowPointerRouter.attach(this.reflowInputSurface.element);
            this.reflowSurfaceMount = mount;
        } else {
            this.reflowPointerRouter.detach();
            this.withReflowHandleSuppression(() => {
                this.reflowInputSurface.setEnabled(false);
                this.reflowInputSurface.unmount();
                this.reflowSelectionHandles.unmount();
            });
            this.reflowSurfaceMount = null;
        }

        const host = supported && mount ? this.reflowInputBridge.getScrollHost() : null;
        this.setReflowScrollHost(host);

        const external = supported && Boolean(mount);
        this.selectionController.setExternalReflowInput(external);
        this.inkInteraction.setExternalReflowInput(external);

        if (!supported || !mount) {
            this.hideReflowSelectionHandlesSafely();
        } else if (previousMount !== mount || layerChanged || versionChanged) {
            this.refreshReflowSelectionHandles();
        }
        if (!supported || !mount || previousMount !== mount || layerChanged || versionChanged) {
            this.applyReflowToolCursor();
            this.resetReflowCursorAutoHide();
        }
    }

    private bindReflowLayerDoc(doc: Document | null): void {
        if (this.reflowBoundLayerDoc === doc) return;
        const previous = this.reflowBoundLayerDoc;
        if (previous && typeof previous.removeEventListener === 'function') {
            try {
                previous.removeEventListener('selectionchange', this.handleReflowSelectionChange);
            } catch {
                // Detached documents ignore listener removal.
            }
        }
        this.reflowBoundLayerDoc = doc;
        if (doc && typeof doc.addEventListener === 'function') {
            try {
                doc.addEventListener('selectionchange', this.handleReflowSelectionChange);
            } catch {
                // Minimal fake documents may not support listeners.
            }
        }
    }

    private setReflowScrollHost(host: HTMLElement | null): void {
        if (this.reflowScrollHost === host) {
            this.reflowScrollController.setScrollHost(host);
            return;
        }
        const previous = this.reflowScrollHost;
        if (previous && typeof previous.removeEventListener === 'function') {
            try {
                previous.removeEventListener('scroll', this.handleReflowHostScroll);
            } catch {
                // Detached hosts ignore listener removal.
            }
        }
        this.reflowScrollHost = host;
        this.reflowScrollController.setScrollHost(host);
        if (host && typeof host.addEventListener === 'function') {
            host.addEventListener('scroll', this.handleReflowHostScroll, { passive: true });
        }
    }

    private mapReflowClientPoint(
        clientX: number,
        clientY: number,
        allowOutside = false,
    ): { layer: ReflowContentLayer; point: ReflowPoint } | null {
        const mapped = this.reflowInputBridge.mapClientPoint(clientX, clientY);
        if (mapped) return mapped;
        if (!allowOutside) return null;
        const geometry = this.reflowInputBridge.getGeometry();
        const layer = this.reflowInputBridge.getLayer();
        if (!geometry || !layer || !(geometry.scale > 0)) return null;
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
        const x = (clientX - geometry.left) / geometry.scale;
        const y = (clientY - geometry.top) / geometry.scale;
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        return { layer, point: { x, y } };
    }

    private mapReflowCoalescedPoints(
        coalesced: Array<{ x: number; y: number }> | undefined,
    ): Array<{ x: number; y: number }> | undefined {
        if (!coalesced || coalesced.length === 0) return undefined;
        const geometry = this.reflowInputBridge.getGeometry();
        if (!geometry || !(geometry.scale > 0)) return undefined;
        const result: Array<{ x: number; y: number }> = [];
        for (const point of coalesced) {
            if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
            const x = (point.x - geometry.left) / geometry.scale;
            const y = (point.y - geometry.top) / geometry.scale;
            if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
            result.push({ x, y });
        }
        return result.length > 0 ? result : undefined;
    }

    private withReflowRouterCallback<T>(callback: () => T): T {
        this.reflowRouterCallbackDepth += 1;
        try {
            return callback();
        } finally {
            this.reflowRouterCallbackDepth -= 1;
        }
    }

    private hasActiveReflowInteraction(): boolean {
        try {
            return Boolean(
                this.reflowPointerRouter.isActive()
                || this.reflowPointerRouter.getActiveTouchCount() > 0
                || this.reflowTouchGesture
                || this.reflowPinch
                || this.reflowSelectionPointer
                || this.reflowHandleDragDoc
                || this.reflowHandleDragPoint
                || this.pendingActivationTarget
                || this.inkInteraction.hasActiveGesture()
                || this.selectionController.hasActiveExternalGesture(),
            );
        } catch {
            return false;
        }
    }

    private withReflowHandleSuppression<T>(callback: () => T): T {
        this.reflowHandleSuppressDepth += 1;
        try {
            return callback();
        } finally {
            this.reflowHandleSuppressDepth -= 1;
        }
    }

    private cancelReflowHoverFrame(): void {
        if (this.reflowHoverFrame !== null && typeof cancelAnimationFrame === 'function') {
            try {
                cancelAnimationFrame(this.reflowHoverFrame);
            } catch {
                // Synthetic animation frames may not support cancellation.
            }
        }
        this.reflowHoverFrame = null;
        this.reflowHoverClient = null;
    }

    private isReflowPointerInteractionActive(): boolean {
        try {
            return Boolean(
                this.reflowPointerRouter.isActive()
                || this.reflowPointerRouter.getActiveTouchCount() > 0
                || this.reflowTouchGesture
                || this.reflowPinch
                || this.reflowSelectionPointer
                || this.reflowHandleDragDoc
                || this.pendingActivationTarget
                || this.inkInteraction.hasActiveGesture(),
            );
        } catch {
            return false;
        }
    }

    private isReflowCursorAutohideEnabled(): boolean {
        if (this.reflowCursorAutoHideOverride !== null) {
            return this.reflowCursorAutoHideOverride;
        }
        try {
            return Boolean(
                this.view
                && typeof this.view.hasAttribute === 'function'
                && this.view.hasAttribute('autohide-cursor'),
            );
        } catch {
            return false;
        }
    }

    private clearReflowCursorIdleTimer(): void {
        if (this.reflowCursorIdleTimer !== null) {
            clearTimeout(this.reflowCursorIdleTimer);
            this.reflowCursorIdleTimer = null;
        }
    }

    private toolCursorForActiveTool(): ReflowInputCursor {
        const tool = annotationCursorToolForReflowTool(this.reflowActiveTool);
        return tool ? annotationToolCursorCss(tool) : 'default';
    }

    private setReflowDesiredCursor(cursor: ReflowInputCursor): void {
        this.reflowDesiredCursor = cursor;
        if (!this.reflowCursorHidden) {
            this.reflowInputSurface.setCursor(cursor);
        }
    }

    private applyReflowToolCursor(): void {
        this.setReflowDesiredCursor(this.toolCursorForActiveTool());
    }

    private showReflowCursor(scheduleHide = true): void {
        this.clearReflowCursorIdleTimer();
        this.reflowCursorHidden = false;
        this.reflowInputSurface.setCursor(this.reflowDesiredCursor);
        if (!scheduleHide) return;
        if (!this.isReflowCursorAutohideEnabled()) return;
        if (!this.isReflowSurfaceSupported() || !this.reflowInputEnabled || !this.reflowSurfaceMount) return;
        this.reflowCursorIdleTimer = setTimeout(() => {
            this.reflowCursorIdleTimer = null;
            this.hideReflowCursor();
        }, REFLOW_CURSOR_AUTOHIDE_DELAY_MS);
    }

    private hideReflowCursor(): void {
        if (!this.isReflowCursorAutohideEnabled()) return;
        if (!this.isReflowSurfaceSupported() || !this.reflowInputEnabled || !this.reflowSurfaceMount) return;
        this.reflowCursorHidden = true;
        this.reflowInputSurface.setCursor('none');
    }

    private resetReflowCursorAutoHide(): void {
        this.clearReflowCursorIdleTimer();
        this.reflowCursorHidden = false;
        this.reflowInputSurface.setCursor(this.reflowDesiredCursor);
    }

    private applyReflowCursor(target: ReflowPointTarget | null): void {
        if (!target) {
            this.applyReflowToolCursor();
            return;
        }
        this.setReflowDesiredCursor(
            this.reflowInputBridge.getCursorForTarget(target, this.reflowActiveTool),
        );
    }

    private normalizeSelectionPointerType(pointerType: string): ExternalSelectionPointerType {
        if (pointerType === 'touch') return 'touch';
        if (pointerType === 'pen') return 'pen';
        return 'mouse';
    }

    private getReflowFocalPoint(clientX: number, clientY: number): { x: number; y: number } {
        let left = 0;
        let top = 0;
        try {
            const container = this.container;
            const rect = container && typeof container.getBoundingClientRect === 'function'
                ? container.getBoundingClientRect()
                : null;
            if (rect) {
                if (Number.isFinite(rect.left)) left = rect.left;
                if (Number.isFinite(rect.top)) top = rect.top;
            }
        } catch {
            left = 0;
            top = 0;
        }
        return { x: clientX - left, y: clientY - top };
    }

    private notifyReflowStageTransformStart(): void {
        try {
            if (this.container && typeof this.container.dispatchEvent === 'function') {
                this.container.dispatchEvent(new CustomEvent('stage-transform-start', {
                    bubbles: true,
                    composed: true,
                    detail: { reflowZoom: true },
                }));
            }
        } catch {
            // Stage-transform notification is best-effort.
        }
    }

    private resetReflowWheelStageNotification(): void {
        if (this.reflowWheelStageTimer !== null) {
            clearTimeout(this.reflowWheelStageTimer);
            this.reflowWheelStageTimer = null;
        }
        this.reflowWheelStageNotified = false;
    }

    private notifyReflowWheelStageStart(): void {
        if (!this.reflowWheelStageNotified) {
            this.reflowWheelStageNotified = true;
            this.notifyReflowStageTransformStart();
        }
        if (this.reflowWheelStageTimer !== null) clearTimeout(this.reflowWheelStageTimer);
        this.reflowWheelStageTimer = setTimeout(() => {
            this.reflowWheelStageTimer = null;
            this.reflowWheelStageNotified = false;
        }, 200);
    }

    private syncReflowExternalInputRuntimeFlag(enabled: boolean): void {
        try {
            const renderer = this.view?.renderer as any;
            if (!renderer) return;
            const hasAttribute = typeof renderer.hasAttribute === 'function'
                ? Boolean(renderer.hasAttribute('external-reflow-input'))
                : false;
            if (enabled) {
                const marked = this.reflowExternalInputFlagRenderers.has(renderer);
                if (marked || hasAttribute) {
                    this.reflowExternalInputFlagRenderers.add(renderer);
                    return;
                }
                if (typeof renderer.setAttribute === 'function') {
                    renderer.setAttribute('external-reflow-input', '');
                    this.reflowExternalInputFlagRenderers.add(renderer);
                }
                return;
            }
            if (this.reflowExternalInputFlagRenderers.has(renderer) || hasAttribute) {
                if (typeof renderer.removeAttribute === 'function') {
                    renderer.removeAttribute('external-reflow-input');
                }
                this.reflowExternalInputFlagRenderers.delete(renderer);
            }
        } catch {
            // Detached or minimal renderers may not expose attributes.
        }
    }

    private syncReflowExternalSelectionPointer(
        clientX: number,
        clientY: number,
        pointerType: ExternalSelectionPointerType,
    ): void {
        try {
            const renderer = this.view?.renderer as any;
            if (renderer && typeof renderer.updateExternalSelectionPointer === 'function') {
                renderer.updateExternalSelectionPointer(clientX, clientY, pointerType);
            }
        } catch {
            // Auto-pan/page-turn hooks are best-effort.
        }
    }

    private endReflowExternalSelectionPointer(): void {
        try {
            const renderer = this.view?.renderer as any;
            if (renderer && typeof renderer.endExternalSelectionPointer === 'function') {
                renderer.endExternalSelectionPointer();
            }
        } catch {
            // Auto-pan/page-turn cleanup is best-effort.
        }
    }

    private getActiveReflowSelectionContext(): {
        doc: Document | null;
        sectionIndex: number;
    } | null {
        const pointer = this.reflowSelectionPointer;
        if (pointer?.selectionStarted) {
            return { doc: pointer.doc, sectionIndex: pointer.sectionIndex };
        }
        const touch = this.reflowTouchGesture;
        if (touch?.selecting) {
            return { doc: touch.doc, sectionIndex: touch.sectionIndex };
        }
        if (this.reflowHandleDragDoc) {
            const layer = this.reflowInputBridge.getLayer();
            if (layer?.doc === this.reflowHandleDragDoc
                && typeof layer.index === 'number') {
                return { doc: layer.doc, sectionIndex: layer.index };
            }
        }
        return null;
    }

    private clearReflowTouchSelectionForKeyboard(): void {
        if (!this.reflowSelectionTouchSelection) return;
        this.reflowSelectionTouchSelection = false;
        this.refreshReflowSelectionHandles();
    }

    private handleReflowScrollBoundary(intent: { dx: number; dy: number }): void {
        const renderer = this.view?.renderer as any;
        if (this.flow !== 'scroll' || !renderer) return;
        if (Date.now() < this.selectionNavLockUntil) return;
        const delta = renderer.scrollProp === 'scrollLeft'
            ? intent.dx
            : intent.dy;
        if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) return;
        const atBoundary = delta > 0
            ? renderer.atEnd === true
            : renderer.atStart === true;
        if (atBoundary) return;
        this.reflowScrollController.cancel('navigation');
        if (delta > 0) void this.next();
        else void this.prev();
    }

    private handoffReflowFocus(layer: ReflowContentLayer, target: ReflowPointTarget): void {
        if (target.kind !== 'text' && target.kind !== 'interactive') return;
        try {
            this.reflowFocusHandoffInProgress = true;
            if (target.kind === 'interactive') {
                const element = target.element as HTMLElement | null;
                if (element && typeof element.focus === 'function') {
                    element.focus({ preventScroll: true });
                    return;
                }
            }
            const win = layer.doc?.defaultView as (Window & { focus?: () => void }) | null;
            if (win && typeof win.focus === 'function') win.focus();
        } catch {
            // Focus transfer is best-effort and must never cancel the gesture.
        } finally {
            this.reflowFocusHandoffInProgress = false;
        }
    }

    private setPendingReflowActivation(
        target: ReflowPointTarget,
        input: ReflowPointerInput,
    ): void {
        this.pendingActivationTarget = target;
        this.pendingActivationPointerId = input.pointerId;
        this.pendingActivationClient = { x: input.clientX, y: input.clientY };
        this.pendingActivationAt = Number.isFinite(input.timeStamp) ? input.timeStamp! : Date.now();
    }

    private clearPendingReflowActivation(): void {
        this.pendingActivationTarget = null;
        this.pendingActivationPointerId = null;
        this.pendingActivationClient = null;
        this.pendingActivationAt = 0;
    }

    private activatePendingReflowTarget(
        layer: ReflowContentLayer,
        input: ReflowPointerInput,
        point: ReflowPoint,
    ): boolean {
        const target = this.pendingActivationTarget;
        if (!target) return false;
        this.clearPendingReflowActivation();
        if (target.kind === 'highlight' && target.highlight) {
            this.activateReflowOverlay(target.highlight[0], target.highlight[1], layer.index ?? 0);
            return true;
        }
        if (target.kind === 'interactive') {
            this.reflowInputBridge.activateTarget(target, point, {
                clientX: input.clientX,
                clientY: input.clientY,
            });
            return true;
        }
        return false;
    }

    private nextReflowClickCount(input: ReflowPointerInput): number {
        const now = Date.now();
        const previous = this.reflowClickState;
        const within = Boolean(
            previous
            && now - previous.time <= REFLOW_MULTI_CLICK_MAX_DELAY_MS
            && Math.hypot(
                input.clientX - previous.clientX,
                input.clientY - previous.clientY,
            ) <= REFLOW_MULTI_CLICK_MAX_DISTANCE,
        );
        const count = within ? Math.min(3, previous!.count + 1) : 1;
        this.reflowClickState = {
            count,
            time: now,
            clientX: input.clientX,
            clientY: input.clientY,
        };
        return count;
    }

    private tryStartReflowMultiClickSelection(
        layer: ReflowContentLayer,
        input: ReflowPointerInput,
        point: ReflowPoint,
        target: ReflowPointTarget,
        pointerType: ExternalSelectionPointerType,
        clickCount: number,
    ): boolean {
        const doc = layer.doc;
        if (!doc || clickCount < 2) return false;
        const caret = resolveCaretFromPoint(doc, point.x, point.y);
        if (!caret) return false;
        const expanded = expandSelectionAtCaret(
            doc,
            caret,
            clickCount >= 3 ? "paragraph" : "word",
        );
        if (!expanded) return false;
        const sectionIndex = typeof layer.index === 'number' ? layer.index : 0;
        const started = this.selectionController.beginExternalSelection({
            pointerId: input.pointerId,
            pointerType,
            doc,
            sectionIndex,
            x: point.x,
            y: point.y,
            anchorCaret: expanded.anchor,
            preserveSelection: true,
        });
        if (!started) return false;
        this.selectionController.updateExternalSelection({
            doc,
            x: point.x,
            y: point.y,
            pointerType,
            focusCaret: expanded.focus,
        });
        this.reflowSelectionTouchSelection = false;
        this.reflowSelectionPointer = {
            pointerId: input.pointerId,
            pointerType,
            doc,
            sectionIndex,
            startPoint: point,
            startClientX: input.clientX,
            startClientY: input.clientY,
            startTime: Date.now(),
            moved: false,
            targetKind: target.kind,
            hadSelection: false,
            multiClick: clickCount,
            selectionFocusCaret: expanded.focus,
            selectionStarted: true,
        };
        this.refreshReflowSelectionHandles();
        return true;
    }

    private panReflowPagedStage(dx: number, dy: number): void {
        if (!dx && !dy) return;
        const renderer = this.view?.renderer as any;
        if (renderer && typeof renderer.scrollStageBy === 'function') {
            try {
                renderer.scrollStageBy(dx, dy, false);
                return;
            } catch {
                // Fall through to the generic renderer scroll API.
            }
        }
        if (renderer && typeof renderer.scrollBy === 'function') {
            try {
                renderer.scrollBy(dx, dy);
            } catch {
                // Paged pan is best-effort while a section is settling.
            }
        }
    }

    private performReflowDoubleTapZoom(input: ReflowPointerInput): void {
        this.syncReflowInputSurface();
        const focal = this.getReflowFocalPoint(input.clientX, input.clientY);
        const focalX = focal.x;
        const focalY = focal.y;
        const currentPercent = Math.round(this.getViewScale() * 100);
        const targetPercent = currentPercent === 100
            ? this.reflowPreviousZoomPercent
            : 100;
        const targetScale = targetPercent / 100;
        this.notifyReflowStageTransformStart();
        this.setZoomFocalPoint(focalX, focalY, targetScale, true);
        this.setZoomLevel(targetScale);
        this.options.onZoomGestureChange?.(
            Math.round(this.getZoomLevel() * 100),
            { x: focalX, y: focalY },
        );
    }

    private handleReflowPointer(phase: ReflowPointerPhase, input: ReflowPointerInput): void {
        this.syncReflowInputSurface();
        if (!this.isReflowSurfaceSupported()) return;
        if (phase === 'cancel') {
            this.cancelReflowGesture('deactivation');
            return;
        }
        const allowOutside = phase !== 'down';
        const mapped = this.mapReflowClientPoint(input.clientX, input.clientY, allowOutside);
        if (!mapped) {
            if (phase === 'up') this.cancelReflowGesture('deactivation');
            return;
        }
        const layer = mapped.layer;
        const point = mapped.point;
        const doc = layer.doc;
        const target = this.reflowInputBridge.resolvePointTarget(point);
        this.applyReflowCursor(target);
        if (input.pointerType !== 'touch') this.showReflowCursor(true);

        const inkToolActive = this.reflowActiveTool === 'pen' || this.reflowActiveTool === 'eraser';
        if (input.pointerType === 'touch' && !inkToolActive) {
            this.handleReflowTouchPointer(phase, input, layer, point, target);
            return;
        }

        if (inkToolActive) {
            if (!doc) return;
            if (phase === 'down') {
                this.reflowScrollController.cancel('new-input');
                this.clearPendingReflowActivation();
                this.selectionController.cancelExternalSelection();
                this.reflowSelectionPointer = null;
                this.reflowClickState = null;
            }
            const sectionIndex = typeof layer.index === 'number' ? layer.index : 0;
            const coalesced = phase === 'move'
                ? this.mapReflowCoalescedPoints(input.coalesced)
                : undefined;
            this.inkInteraction.handleReflowPointer({
                phase,
                pointerId: input.pointerId,
                pointerType: input.pointerType,
                button: input.button,
                isPrimary: input.isPrimary,
                clientX: point.x,
                clientY: point.y,
                pressure: input.pressure,
                ...(coalesced ? { coalesced } : {}),
                doc,
                sectionIndex,
            });
            return;
        }

        const pointerType = this.normalizeSelectionPointerType(input.pointerType);

        if (phase === 'down') {
            this.reflowScrollController.cancel('new-input');
            this.clearPendingReflowActivation();
            this.reflowTouchGesture = null;
            if (!doc) return;
            this.handoffReflowFocus(layer, target);
            const hadSelection = Boolean(
                (() => {
                    try {
                        const selection = doc.getSelection?.();
                        return selection && !selection.isCollapsed && selection.rangeCount > 0;
                    } catch {
                        return false;
                    }
                })(),
            );
            const sectionIndex = typeof layer.index === 'number' ? layer.index : 0;
            if (target.kind === 'interactive') {
                this.setPendingReflowActivation(target, input);
                return;
            }
            if (target.kind === 'highlight') {
                this.setPendingReflowActivation(target, input);
                this.reflowSelectionTouchSelection = false;
                this.reflowSelectionPointer = {
                    pointerId: input.pointerId,
                    pointerType,
                    doc,
                    sectionIndex,
                    startPoint: point,
                    startClientX: input.clientX,
                    startClientY: input.clientY,
                    startTime: Date.now(),
                    moved: false,
                    targetKind: target.kind,
                    hadSelection,
                    multiClick: 0,
                    selectionFocusCaret: null,
                    selectionStarted: false,
                };
                this.refreshReflowSelectionHandles();
                return;
            }
            const clickCount = this.nextReflowClickCount(input);
            if (clickCount >= 2
                && this.tryStartReflowMultiClickSelection(layer, input, point, target, pointerType, clickCount)) {
                return;
            }
            this.reflowSelectionTouchSelection = false;
            this.reflowSelectionPointer = {
                pointerId: input.pointerId,
                pointerType,
                doc,
                sectionIndex,
                startPoint: point,
                startClientX: input.clientX,
                startClientY: input.clientY,
                startTime: Date.now(),
                moved: false,
                targetKind: target.kind,
                hadSelection,
                multiClick: clickCount >= 2 ? clickCount : 0,
                selectionFocusCaret: null,
                selectionStarted: true,
            };
            const started = this.selectionController.beginExternalSelection({
                pointerId: input.pointerId,
                pointerType,
                doc,
                sectionIndex,
                x: point.x,
                y: point.y,
            });
            if (started) {
                this.syncReflowExternalSelectionPointer(input.clientX, input.clientY, pointerType);
            }
            this.refreshReflowSelectionHandles();
            return;
        }

        if (phase === 'move') {
            if (this.pendingActivationTarget) {
                const client = this.pendingActivationClient;
                if (client && Math.hypot(input.clientX - client.x, input.clientY - client.y) > 10) {
                    const active = this.reflowSelectionPointer;
                    this.clearPendingReflowActivation();
                    if (active
                        && active.pointerId === input.pointerId
                        && active.doc === doc
                        && active.targetKind === 'highlight'
                        && !active.selectionStarted) {
                        active.moved = true;
                        active.selectionStarted = true;
                        const started = this.selectionController.beginExternalSelection({
                            pointerId: active.pointerId,
                            pointerType: active.pointerType,
                            doc: active.doc,
                            sectionIndex: active.sectionIndex,
                            x: active.startPoint.x,
                            y: active.startPoint.y,
                        });
                        if (started) {
                            this.selectionController.updateExternalSelection({
                                doc: active.doc,
                                x: point.x,
                                y: point.y,
                                pointerType: active.pointerType,
                            });
                            this.syncReflowExternalSelectionPointer(
                                input.clientX,
                                input.clientY,
                                active.pointerType,
                            );
                            this.refreshReflowSelectionHandles();
                        }
                    }
                }
                return;
            }
            const active = this.reflowSelectionPointer;
            if (!active || active.pointerId !== input.pointerId) return;
            if (active.doc !== doc) return;
            if (active.multiClick > 1) return;
            if (!active.selectionStarted) return;
            if (Math.hypot(input.clientX - active.startClientX, input.clientY - active.startClientY) > 10) {
                active.moved = true;
            }
            this.selectionController.updateExternalSelection({
                doc,
                x: point.x,
                y: point.y,
                pointerType,
            });
            this.syncReflowExternalSelectionPointer(input.clientX, input.clientY, pointerType);
            this.refreshReflowSelectionHandles();
            return;
        }

        if (phase === 'up') {
            this.endReflowExternalSelectionPointer();
            if (this.pendingActivationTarget) {
                const pendingPointerId = this.pendingActivationPointerId;
                const deferred = this.reflowSelectionPointer;
                if (deferred && !deferred.selectionStarted) this.reflowSelectionPointer = null;
                if (pendingPointerId === input.pointerId) {
                    this.activatePendingReflowTarget(layer, input, point);
                } else {
                    this.clearPendingReflowActivation();
                }
                return;
            }
            const active = this.reflowSelectionPointer;
            this.reflowSelectionPointer = null;
            if (!active || active.pointerId !== input.pointerId) {
                this.refreshReflowSelectionHandles();
                return;
            }
            if (active.doc === doc && active.selectionStarted) {
                this.selectionController.endExternalSelection({
                    doc,
                    x: point.x,
                    y: point.y,
                    pointerType: active.pointerType,
                    callback: this.options.onTextSelected,
                    ...(active.multiClick > 1 && active.selectionFocusCaret
                        ? { focusCaret: active.selectionFocusCaret }
                        : {}),
                });
            }
            const elapsed = Date.now() - active.startTime;
            if (active.multiClick < 2
                && !active.moved
                && elapsed <= 400
                && active.targetKind !== 'interactive'
                && active.targetKind !== 'highlight'
                && Date.now() - this._lastAnnotationActivatedAt >= 420) {
                this.options.onViewportTap?.();
            }
            this.refreshReflowSelectionHandles();
        }
    }

    private handleReflowTouchPointer(
        phase: ReflowPointerPhase,
        input: ReflowPointerInput,
        layer: ReflowContentLayer,
        point: ReflowPoint,
        target: ReflowPointTarget,
    ): void {
        const doc = layer.doc;
        const sectionIndex = typeof layer.index === 'number' ? layer.index : 0;
        if (phase === 'down') {
            this.reflowScrollController.cancel('new-input');
            this.clearPendingReflowActivation();
            this.reflowSelectionPointer = null;
            this.reflowClickState = null;
            if (!doc) return;
            this.handoffReflowFocus(layer, target);
            const activationOnly = target.kind === 'interactive';
            if (activationOnly || target.kind === 'highlight') {
                this.setPendingReflowActivation(target, input);
            }
            const gesture: NonNullable<FoliateEngine['reflowTouchGesture']> = {
                pointerId: input.pointerId,
                startClientX: input.clientX,
                startClientY: input.clientY,
                startPoint: point,
                startTime: Date.now(),
                lastClientX: input.clientX,
                lastClientY: input.clientY,
                doc,
                sectionIndex,
                lastMoveTime: Number.isFinite(input.timeStamp) ? input.timeStamp! : Date.now(),
                lastMoveX: input.clientX,
                lastMoveY: input.clientY,
                velocityX: 0,
                velocityY: 0,
                velocitySamples: 0,
                moved: false,
                selecting: false,
                scrolling: false,
                panned: false,
                activationOnly,
                selectionFocusCaret: null,
                stageNotified: false,
                timer: null,
            };
            if (!activationOnly) {
                const timer = setTimeout(() => {
                    gesture.timer = null;
                    if (gesture.moved
                        || this.reflowTouchGesture !== gesture
                        || !doc
                        || this.reflowInputBridge.getLayer()?.doc !== doc) {
                        return;
                    }
                    this.clearPendingReflowActivation();
                    this.reflowSelectionTouchSelection = true;
                    const caret = resolveCaretFromPoint(
                        doc,
                        gesture.startPoint.x,
                        gesture.startPoint.y,
                    );
                    const wordRange = caret
                        ? expandSelectionAtCaret(doc, caret, "word")
                        : null;
                    if (wordRange) {
                        const started = this.selectionController.beginExternalSelection({
                            pointerId: input.pointerId,
                            pointerType: 'touch',
                            doc,
                            sectionIndex,
                            x: gesture.startPoint.x,
                            y: gesture.startPoint.y,
                            anchorCaret: wordRange.anchor,
                            preserveSelection: true,
                        });
                        if (started) {
                            this.selectionController.updateExternalSelection({
                                doc,
                                x: gesture.startPoint.x,
                                y: gesture.startPoint.y,
                                pointerType: 'touch',
                                focusCaret: wordRange.focus,
                            });
                            gesture.selectionFocusCaret = wordRange.focus;
                            gesture.selecting = true;
                            this.syncReflowExternalSelectionPointer(
                                input.clientX,
                                input.clientY,
                                'touch',
                            );
                            this.refreshReflowSelectionHandles();
                        }
                        return;
                    }
                    const started = this.selectionController.beginExternalSelection({
                        pointerId: input.pointerId,
                        pointerType: 'touch',
                        doc,
                        sectionIndex,
                        x: gesture.startPoint.x,
                        y: gesture.startPoint.y,
                    });
                    if (started) {
                        gesture.selecting = true;
                        this.syncReflowExternalSelectionPointer(
                            input.clientX,
                            input.clientY,
                            'touch',
                        );
                        this.refreshReflowSelectionHandles();
                    }
                }, 200);
                gesture.timer = timer;
            }
            this.reflowTouchGesture = gesture;
            return;
        }

        const gesture = this.reflowTouchGesture;
        if (!gesture || gesture.pointerId !== input.pointerId) return;
        const distanceFromStart = Math.hypot(
            input.clientX - gesture.startClientX,
            input.clientY - gesture.startClientY,
        );

        if (phase === 'move') {
            this.updateReflowTouchVelocity(gesture, input);
            if (this.pendingActivationClient
                && Math.hypot(
                    input.clientX - this.pendingActivationClient.x,
                    input.clientY - this.pendingActivationClient.y,
                ) > 10) {
                this.clearPendingReflowActivation();
            }
            if (gesture.timer && distanceFromStart > 10) {
                clearTimeout(gesture.timer);
                gesture.timer = null;
                gesture.moved = true;
            }
            if (gesture.selecting && doc && this.reflowInputBridge.getLayer()?.doc === doc) {
                gesture.selectionFocusCaret = null;
                this.selectionController.updateExternalSelection({
                    doc,
                    x: point.x,
                    y: point.y,
                    pointerType: 'touch',
                });
                this.syncReflowExternalSelectionPointer(input.clientX, input.clientY, 'touch');
                this.refreshReflowSelectionHandles();
                return;
            }
            if (this.flow === 'scroll' && distanceFromStart > 8) {
                gesture.moved = true;
                this.reflowDoubleTap = null;
                if (!gesture.scrolling) {
                    if (gesture.timer) {
                        clearTimeout(gesture.timer);
                        gesture.timer = null;
                    }
                    gesture.scrolling = true;
                    this.reflowScrollController.start({
                        x: input.clientX,
                        y: input.clientY,
                        timeStamp: input.timeStamp,
                    });
                } else {
                    this.reflowScrollController.move({
                        x: input.clientX,
                        y: input.clientY,
                        timeStamp: input.timeStamp,
                    });
                }
            } else if (this.flow !== 'scroll'
                && this.getViewScale() > 1
                && distanceFromStart > 8) {
                gesture.moved = true;
                this.reflowDoubleTap = null;
                if (gesture.timer) {
                    clearTimeout(gesture.timer);
                    gesture.timer = null;
                }
                if (!gesture.panned) {
                    gesture.panned = true;
                }
                if (!gesture.stageNotified) {
                    gesture.stageNotified = true;
                    this.notifyReflowStageTransformStart();
                }
                const panDx = gesture.lastClientX - input.clientX;
                const panDy = gesture.lastClientY - input.clientY;
                if (panDx || panDy) {
                    this.panReflowPagedStage(panDx, panDy);
                    gesture.lastClientX = input.clientX;
                    gesture.lastClientY = input.clientY;
                }
            }
            return;
        }

        if (gesture.timer) {
            clearTimeout(gesture.timer);
            gesture.timer = null;
        }
        this.endReflowExternalSelectionPointer();
        if (gesture.scrolling) {
            this.reflowScrollController.end();
            this.reflowTouchGesture = null;
            this.clearPendingReflowActivation();
            this.refreshReflowSelectionHandles();
            return;
        }
        if (gesture.panned) {
            this.reflowTouchGesture = null;
            this.clearPendingReflowActivation();
            this.refreshReflowSelectionHandles();
            return;
        }
        if (gesture.selecting && doc && this.reflowInputBridge.getLayer()?.doc === doc) {
            this.selectionController.endExternalSelection({
                doc,
                x: point.x,
                y: point.y,
                pointerType: 'touch',
                callback: this.options.onTextSelected,
                ...(gesture.selectionFocusCaret
                    ? { focusCaret: gesture.selectionFocusCaret }
                    : {}),
            });
            this.reflowTouchGesture = null;
            this.clearPendingReflowActivation();
            this.refreshReflowSelectionHandles();
            return;
        }
        this.reflowTouchGesture = null;

        const elapsed = Date.now() - gesture.startTime;
        const isTap = !gesture.moved && distanceFromStart <= 10 && elapsed <= 400;
        if (isTap && this.reflowActiveTool === 'none') {
            const now = Date.now();
            const previousTap = this.reflowDoubleTap;
            const isDoubleTap = Boolean(
                previousTap
                && now - previousTap.time <= REFLOW_DOUBLE_TAP_MAX_DELAY_MS
                && Math.hypot(
                    input.clientX - previousTap.clientX,
                    input.clientY - previousTap.clientY,
                ) <= REFLOW_DOUBLE_TAP_MAX_DISTANCE,
            );
            if (isDoubleTap && !this.pendingActivationTarget) {
                this.reflowDoubleTap = null;
                this.clearPendingReflowActivation();
                this.performReflowDoubleTapZoom(input);
                return;
            }
            if (this.pendingActivationTarget) {
                this.reflowDoubleTap = null;
            } else {
                this.reflowDoubleTap = { time: now, clientX: input.clientX, clientY: input.clientY };
            }
        } else if (!isTap) {
            this.reflowDoubleTap = null;
        }

        if (this.pendingActivationTarget) {
            const activationElapsed = (Number.isFinite(input.timeStamp) ? input.timeStamp! : Date.now()) - this.pendingActivationAt;
            if (this.pendingActivationPointerId === input.pointerId && distanceFromStart <= 10 && activationElapsed <= 500) {
                this.activatePendingReflowTarget(layer, input, point);
            } else {
                this.clearPendingReflowActivation();
            }
            return;
        }

        const dx = input.clientX - gesture.startClientX;
        const dy = input.clientY - gesture.startClientY;
        if (this.flow !== 'scroll' && this.getViewScale() <= 1 && !isTap) {
            const renderer = this.view?.renderer as any;
            if (renderer && typeof renderer.handleExternalSwipe === 'function') {
                let width = 0;
                try {
                    const rawWidth = this.container?.getBoundingClientRect?.().width;
                    width = typeof rawWidth === 'number' && Number.isFinite(rawWidth)
                        ? rawWidth
                        : 0;
                } catch {
                    width = 0;
                }
                renderer.handleExternalSwipe({
                    dx,
                    dy,
                    elapsed,
                    width,
                    ...(gesture.velocitySamples > 0
                        ? {
                            velocityX: gesture.velocityX,
                            velocityY: gesture.velocityY,
                        }
                        : {}),
                });
                return;
            }
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
                if (dx > 0) void this.prev();
                else void this.next();
                return;
            }
        }
        if (!gesture.moved && distanceFromStart <= 10) {
            if (target.kind === 'highlight' && target.highlight) {
                this.activateReflowOverlay(target.highlight[0], target.highlight[1], sectionIndex);
            } else if (target.kind === 'interactive') {
                this.reflowInputBridge.activateTarget(target, point, {
                    clientX: input.clientX,
                    clientY: input.clientY,
                });
            } else if (Date.now() - this._lastAnnotationActivatedAt >= 420) {
                this.options.onViewportTap?.();
            }
        }
    }

    private updateReflowTouchVelocity(
        gesture: NonNullable<FoliateEngine['reflowTouchGesture']>,
        input: ReflowPointerInput,
    ): void {
        const time = typeof input.timeStamp === 'number' && Number.isFinite(input.timeStamp)
            ? input.timeStamp
            : Date.now();
        const lastTime = gesture.lastMoveTime;
        const dx = gesture.lastMoveX - input.clientX;
        const dy = gesture.lastMoveY - input.clientY;
        if (lastTime !== null && Number.isFinite(time) && time > lastTime) {
            const dt = time - lastTime;
            const alpha = 0.7;
            gesture.velocityX = alpha * (dx / dt) + (1 - alpha) * gesture.velocityX;
            gesture.velocityY = alpha * (dy / dt) + (1 - alpha) * gesture.velocityY;
            gesture.velocitySamples += 1;
        }
        gesture.lastMoveTime = Number.isFinite(time) ? time : null;
        gesture.lastMoveX = input.clientX;
        gesture.lastMoveY = input.clientY;
    }

    private handleReflowMultiTouch(
        phase: 'start' | 'move' | 'end',
        pointers: ReflowPointerInput[],
    ): void {
        this.syncReflowInputSurface();
        this.cancelSinglePointerReflowState();
        if (phase === 'end' || pointers.length < 2) {
            const pinch = this.reflowPinch;
            this.reflowPinch = null;
            if (pinch) {
                this.setZoomLevel(pinch.targetScale);
                this.options.onZoomGestureChange?.(
                    Math.round(this.getZoomLevel() * 100),
                    pinch.lastFocal ?? undefined,
                );
            }
            return;
        }
        const [first, second] = pointers;
        if (!first || !second) return;
        const midX = (first.clientX + second.clientX) / 2;
        const midY = (first.clientY + second.clientY) / 2;
        const distance = Math.max(1, Math.hypot(
            first.clientX - second.clientX,
            first.clientY - second.clientY,
        ));
        if (!this.reflowPinch) {
            const scale = this.getViewScale();
            this.reflowPinch = {
                startDistance: distance,
                startScale: scale,
                lastMidX: midX,
                lastMidY: midY,
                targetScale: scale,
                lastFocal: null,
                stageNotified: true,
            };
            this.notifyReflowStageTransformStart();
            return;
        }
        const pinch = this.reflowPinch;
        const geometry = this.reflowInputBridge.getGeometry();
        if (!geometry) return;
        const targetScale = pinch.startScale * (distance / pinch.startDistance);
        pinch.targetScale = targetScale;
        const focal = this.getReflowFocalPoint(midX, midY);
        const focalX = focal.x;
        const focalY = focal.y;
        pinch.lastFocal = { x: focalX, y: focalY };
        if (this.flow === 'scroll') {
            const dx = midX - pinch.lastMidX;
            const dy = midY - pinch.lastMidY;
            if (dx || dy) {
                this.reflowInputBridge.scrollBy(dx ? -dx : 0, dy ? -dy : 0);
            }
            pinch.lastMidX = midX;
            pinch.lastMidY = midY;
            this.setZoomFocalPoint(focalX, focalY, targetScale, true);
            return;
        }
        pinch.lastMidX = midX;
        pinch.lastMidY = midY;
        this.setZoomFocalPoint(focalX, focalY, targetScale, true);
    }

    private cancelSinglePointerReflowState(): void {
        if (this.reflowTouchGesture?.timer) {
            clearTimeout(this.reflowTouchGesture.timer);
        }
        this.reflowTouchGesture = null;
        this.clearPendingReflowActivation();
        this.reflowSelectionPointer = null;
        this.reflowHandleDragPoint = null;
        this.reflowHandleDragDoc = null;
        this.reflowHandleDragPointerType = null;
        this.reflowDoubleTap = null;
        this.reflowClickState = null;
        this.inkInteraction.cancelActiveGesture();
        this.selectionController.cancelExternalSelection();
        this.reflowScrollController.cancel('new-input');
        this.endReflowExternalSelectionPointer();
        this.hideReflowSelectionHandlesSafely();
    }

    private hideReflowSelectionHandlesSafely(): void {
        this.withReflowHandleSuppression(() => {
            this.reflowSelectionHandles.hide();
        });
    }

    private activateReflowOverlay(value: string, range: Range, sectionIndex: number): void {
        this.handleShowAnnotation({ value, range, index: sectionIndex });
    }

    private handleReflowHandleDragStart(
        role: ReflowSelectionHandleRole,
        event: PointerEvent,
    ): void {
        this.reflowScrollController.cancel('new-input');
        this.syncReflowInputSurface();
        const layer = this.reflowInputBridge.getLayer();
        const doc = layer?.doc ?? null;
        if (!layer || !doc) return;
        const mapped = this.mapReflowClientPoint(event.clientX, event.clientY, true);
        if (!mapped) return;
        let anchorCaret: { node: Node; offset: number } | null = null;
        try {
            const selection = doc.getSelection?.();
            if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
                const range = selection.getRangeAt(0);
                anchorCaret = role === 'start'
                    ? { node: range.endContainer, offset: range.endOffset }
                    : { node: range.startContainer, offset: range.startOffset };
            }
        } catch {
            anchorCaret = null;
        }
        if (!anchorCaret) {
            this.reflowHandleDragPoint = null;
            this.reflowHandleDragDoc = null;
            this.reflowHandleDragPointerType = null;
            return;
        }
        const pointerType = this.normalizeSelectionPointerType(event.pointerType || 'mouse');
        this.reflowHandleDragPoint = mapped.point;
        this.reflowHandleDragDoc = doc;
        this.reflowHandleDragPointerType = pointerType;
        this.reflowSelectionTouchSelection = true;
        const started = this.selectionController.beginExternalSelection({
            pointerId: event.pointerId,
            pointerType,
            doc,
            sectionIndex: typeof layer.index === 'number' ? layer.index : 0,
            x: mapped.point.x,
            y: mapped.point.y,
            anchorCaret,
            preserveSelection: true,
        });
        if (started) {
            this.syncReflowExternalSelectionPointer(event.clientX, event.clientY, pointerType);
        }
    }

    private handleReflowHandleDrag(
        _role: ReflowSelectionHandleRole,
        event: PointerEvent,
    ): void {
        this.syncReflowInputSurface();
        const doc = this.reflowHandleDragDoc ?? this.reflowInputBridge.getLayer()?.doc ?? null;
        if (!doc) return;
        const mapped = this.mapReflowClientPoint(event.clientX, event.clientY, true);
        if (!mapped) return;
        const pointerType = event.pointerType
            ? this.normalizeSelectionPointerType(event.pointerType)
            : this.reflowHandleDragPointerType ?? 'touch';
        this.reflowHandleDragPointerType = pointerType;
        this.reflowHandleDragPoint = mapped.point;
        this.selectionController.updateExternalSelection({
            doc,
            x: mapped.point.x,
            y: mapped.point.y,
            pointerType,
        });
        this.syncReflowExternalSelectionPointer(event.clientX, event.clientY, pointerType);
        this.refreshReflowSelectionHandles();
    }

    private finishReflowHandleDrag(event: PointerEvent): void {
        this.syncReflowInputSurface();
        const doc = this.reflowHandleDragDoc ?? this.reflowInputBridge.getLayer()?.doc ?? null;
        const mapped = this.mapReflowClientPoint(event.clientX, event.clientY, true);
        const point = mapped?.point ?? this.reflowHandleDragPoint;
        const pointerType = event.pointerType
            ? this.normalizeSelectionPointerType(event.pointerType)
            : this.reflowHandleDragPointerType ?? 'touch';
        this.reflowHandleDragPoint = null;
        this.reflowHandleDragDoc = null;
        this.reflowHandleDragPointerType = null;
        if (!doc || !point) {
            this.endReflowExternalSelectionPointer();
            this.refreshReflowSelectionHandles();
            return;
        }
        this.selectionController.updateExternalSelection({
            doc,
            x: point.x,
            y: point.y,
            pointerType,
        });
        this.selectionController.endExternalSelection({
            doc,
            x: point.x,
            y: point.y,
            pointerType,
            callback: this.options.onTextSelected,
        });
        this.endReflowExternalSelectionPointer();
        this.refreshReflowSelectionHandles();
    }

    private cancelReflowHandleDrag(): void {
        if (this.reflowHandleSuppressDepth > 0) return;
        this.reflowHandleDragPoint = null;
        this.reflowHandleDragDoc = null;
        this.reflowHandleDragPointerType = null;
        const doc = this.reflowInputBridge.getLayer()?.doc ?? undefined;
        this.selectionController.cancelExternalSelection(doc);
        this.endReflowExternalSelectionPointer();
        this.refreshReflowSelectionHandles();
    }

    private cancelReflowGesture(
        reason: ReflowScrollCancelReason = 'new-input',
        options: { preserveSelectionHandles?: boolean } = {},
    ): void {
        this.cancelReflowHoverFrame();
        if (this.reflowTouchGesture?.timer) {
            clearTimeout(this.reflowTouchGesture.timer);
        }
        this.reflowTouchGesture = null;
        this.reflowPinch = null;
        this.reflowHandleDragPoint = null;
        this.reflowHandleDragDoc = null;
        this.reflowHandleDragPointerType = null;
        this.reflowSelectionPointer = null;
        this.clearPendingReflowActivation();
        this.inkInteraction.cancelActiveGesture();
        this.selectionController.cancelExternalSelection();
        this.reflowScrollController.cancel(reason);
        this.endReflowExternalSelectionPointer();
        this.resetReflowWheelStageNotification();
        if (options.preserveSelectionHandles) {
            // Panel/popover opening stops scroll momentum and in-flight
            // gestures, but a committed selection and its handles stay usable.
            this.refreshReflowSelectionHandles();
        } else {
            this.hideReflowSelectionHandlesSafely();
        }
        this.reflowClickState = null;
        this.reflowDoubleTap = null;
        this.resetReflowCursorAutoHide();
        if (this.reflowRouterCallbackDepth === 0) {
            this.reflowPointerRouter.reset();
        }
    }

    private refreshReflowSelectionHandles(): void {
        if (this.reflowHandleSuppressDepth > 0) return;
        if (!this.isReflowSurfaceSupported()) {
            this.hideReflowSelectionHandlesSafely();
            return;
        }
        this.reflowInputBridge.sync();
        const layer = this.reflowInputBridge.getLayer();
        const geometry = this.reflowInputBridge.getGeometry();
        const mount = this.reflowSurfaceMount;
        if (!layer?.doc || !geometry || !mount) {
            this.hideReflowSelectionHandlesSafely();
            return;
        }
        let selection: Selection | null = null;
        try {
            selection = layer.doc.getSelection?.() ?? null;
        } catch {
            selection = null;
        }
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
            this.reflowSelectionTouchSelection = false;
            this.hideReflowSelectionHandlesSafely();
            return;
        }
        if (!this.reflowSelectionTouchSelection) {
            this.hideReflowSelectionHandlesSafely();
            return;
        }
        let range: Range | null = null;
        try {
            range = selection.getRangeAt(0);
        } catch {
            range = null;
        }
        if (!range) {
            this.reflowSelectionTouchSelection = false;
            this.hideReflowSelectionHandlesSafely();
            return;
        }
        const rects: Array<{ left: number; top: number; right: number; bottom: number }> = [];
        const addRect = (raw: any): void => {
            if (!raw) return;
            const left = Number(raw.left);
            const top = Number(raw.top);
            if (!Number.isFinite(left) || !Number.isFinite(top)) return;
            let right = Number(raw.right);
            let bottom = Number(raw.bottom);
            const width = Number(raw.width);
            const height = Number(raw.height);
            if (!Number.isFinite(right)) right = left + (Number.isFinite(width) ? width : 0);
            if (!Number.isFinite(bottom)) bottom = top + (Number.isFinite(height) ? height : 0);
            if (right < left || bottom < top) return;
            rects.push({ left, top, right, bottom });
        };
        try {
            if (typeof range.getClientRects === 'function') {
                const rawRects = range.getClientRects();
                if (rawRects) {
                    for (let index = 0; index < rawRects.length; index += 1) {
                        addRect(rawRects[index]);
                    }
                }
            }
            if (rects.length === 0 && typeof range.getBoundingClientRect === 'function') {
                addRect(range.getBoundingClientRect());
            }
        } catch {
            // Selection geometry may be unavailable for detached documents.
        }
        if (rects.length === 0) {
            this.hideReflowSelectionHandlesSafely();
            return;
        }
        let mountLeft = 0;
        let mountTop = 0;
        let mountRectWidth = 0;
        let mountRectHeight = 0;
        try {
            const mountRect = typeof mount.getBoundingClientRect === 'function'
                ? mount.getBoundingClientRect()
                : null;
            if (mountRect) {
                if (Number.isFinite(mountRect.left)) mountLeft = mountRect.left;
                if (Number.isFinite(mountRect.top)) mountTop = mountRect.top;
                if (Number.isFinite(mountRect.width)) mountRectWidth = mountRect.width;
                if (Number.isFinite(mountRect.height)) mountRectHeight = mountRect.height;
            }
        } catch {
            mountLeft = 0;
            mountTop = 0;
            mountRectWidth = 0;
            mountRectHeight = 0;
        }
        const scale = geometry.scale > 0 ? geometry.scale : 1;
        // Range rects are iframe-local CSS pixels; the handle layer is a child
        // of the (scaled) mount, so convert only the frame/mount inset by scale.
        const baseX = (geometry.left - mountLeft) / scale;
        const baseY = (geometry.top - mountTop) / scale;
        const first = rects[0];
        const last = rects[rects.length - 1];
        const startX = baseX + first.left;
        const startY = baseY + first.bottom;
        const endX = baseX + last.right;
        const endY = baseY + last.bottom;
        if (!Number.isFinite(startX) || !Number.isFinite(startY)
            || !Number.isFinite(endX) || !Number.isFinite(endY)) {
            this.hideReflowSelectionHandlesSafely();
            return;
        }
        const handleSize = 16;
        const mountWidth = mount.clientWidth > 0
            ? mount.clientWidth
            : mountRectWidth > 0
                ? mountRectWidth / scale
                : geometry.width / scale;
        const mountHeight = mount.clientHeight > 0
            ? mount.clientHeight
            : mountRectHeight > 0
                ? mountRectHeight / scale
                : geometry.height / scale;
        const clampX = (value: number) => Math.max(
            0,
            Math.min(Math.max(0, mountWidth - handleSize), value),
        );
        const clampY = (value: number) => Math.max(
            0,
            Math.min(Math.max(0, mountHeight - handleSize), value),
        );
        this.reflowSelectionHandles.show([
            { x: clampX(startX), y: clampY(startY), role: 'start' },
            { x: clampX(endX), y: clampY(endY), role: 'end' },
        ]);
    }

    private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, operation: string): Promise<T> {
        let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

        try {
            return await Promise.race([
                promise,
                new Promise<T>((_, reject) => {
                    timeoutHandle = setTimeout(() => {
                        reject(new Error(`Timed out while ${operation}.`));
                    }, timeoutMs);
                }),
            ]);
        } finally {
            if (timeoutHandle) {
                clearTimeout(timeoutHandle);
            }
        }
    }

    // Initial open-path navigation runs while the spine, CSS, and native
    // prefetch are still settling, so a single short timeout produces
    // false-positive "Timed out" errors (#105). Retry once with the longer
    // initial-navigation budget before surfacing.
    private async goToWithRetry(
        target: string | { index: number; fraction: number },
        operation: string,
    ): Promise<unknown> {
        let lastError: unknown = null;
        for (let attempt = 0; attempt <= READER_INITIAL_NAVIGATION_RETRIES; attempt++) {
            try {
                return await this.withTimeout(
                    this.view.goTo(target),
                    READER_INITIAL_NAVIGATION_TIMEOUT_MS,
                    operation,
                );
            } catch (err) {
                lastError = err;
            }
        }
        throw lastError;
    }

    private getMinZoomLevelForFlow(flow: ReadingFlow = this.flow): number {
        if (flow === 'scroll') {
            return MIN_READER_ZOOM_LEVEL;
        }
        return MIN_PAGED_READER_ZOOM_LEVEL;
    }

    private clampZoomLevel(level: number, flow: ReadingFlow = this.flow): number {
        return Math.max(
            this.getMinZoomLevelForFlow(flow),
            Math.min(MAX_READER_ZOOM_LEVEL, level),
        );
    }

    private applyZoomToDocument(doc: Document): void {
        const root = doc.documentElement;
        if (!root) {
            return;
        }

        if (this.isFixedLayoutFormat) {
            root.style.removeProperty('transform');
            root.style.removeProperty('transform-origin');
            root.style.removeProperty('width');
            root.style.removeProperty('zoom');
        } else {
            root.style.removeProperty('transform');
            root.style.removeProperty('transform-origin');
            root.style.removeProperty('width');
            root.style.removeProperty('zoom');
            root.style.removeProperty('--reader-zoom');
            root.style.removeProperty('font-size');

            const currentSettings = getCurrentReaderSettings();
            root.style.setProperty('font-size', formatReaderFontSizePx(currentSettings?.fontSize), 'important');
        }
    }

    public getViewScale(): number {
        return this.isFixedLayoutFormat ? 1 : normalizeViewScale(this.zoom_level);
    }

    private applyRendererViewScale(): void {
        if (this.isFixedLayoutFormat) return;
        try {
            const renderer = this.view?.renderer;
            if (!renderer) return;
            if (typeof renderer.setAttribute === 'function') {
                renderer.setAttribute('view-scale', String(this.getViewScale()));
            }
        } catch {
            // A failed or detached renderer must not break zoom settings.
        }
    }

    private syncBaseStyleKey(): void {
        const currentSettings = getCurrentReaderSettings();
        this._lastBaseStyleKey = currentSettings
            ? baseStyleKey(currentSettings, this.flow, this.layout, this.theme)
            : '';
    }

    async init(container: HTMLElement): Promise<void> {
        this.container = container;
        this.syncReflowExternalInputRuntimeFlag(this.isReflowSurfaceSupported());

        this.ensureGlobalInkListeners();
        if (typeof ResizeObserver !== "undefined" && !this.inkContainerResizeObserver) {
            try {
                this.inkContainerResizeObserver = new ResizeObserver(() => {
                    this.handleReflowLayoutChange();
                    if (!this.view || !this.book) return;
                    this.invalidateInkLayout();
                });
                this.inkContainerResizeObserver.observe(container);
            } catch {
                this.inkContainerResizeObserver = null;
            }
        }
        
        this.unsubscribeFromStyles = registerEngineStyleCallback(() => {
            this.handleExternalStyleChange();
        });
    }

    /** The book's Media Overlay player, or null when it has no synced narration. */
    public getMediaOverlay(): MediaOverlayPlayer | null {
        return this.view?.mediaOverlay ?? null;
    }

    /** Starts synced narration at the beginning of the current section. */
    public async startMediaOverlay(): Promise<void> {
        if (this.view?.mediaOverlay) await this.view.startMediaOverlay();
    }

    public getVisibleTextForTts(): { text: string; startWordId: string } | null {
        if (!this.view?.renderer?.getContents) return null;
        
        const contents = this.view.renderer.getContents();
        if (!contents || contents.length === 0) return null;

        const visibleRange = (this.view as any)?.lastLocation?.range as Range | undefined;
        const parts: string[] = [];

        for (const content of contents) {
            const doc = content.document || content.doc;
            if (!doc || !doc.body) continue;

            if (visibleRange) {
                
                let rangeText = "";
                try { rangeText = visibleRange.toString(); } catch {  }
                rangeText = rangeText.trim();
                if (!rangeText) {
                    
                    try {
                        const frag = visibleRange.cloneContents();
                        const w = doc.createElement("div");
                        w.appendChild(frag);
                        rangeText = (w.textContent || '').trim();
                    } catch {  }
                }
                if (!rangeText) {
                    
                    const body = doc.body as HTMLElement;
                    rangeText = (body.innerText || '').trim();
                }
                if (rangeText) parts.push(rangeText);
            } else {
                const body = doc.body as HTMLElement;
                const bodyText = (body.innerText || '').trim();
                if (bodyText) parts.push(bodyText);
            }
        }

        if (parts.length === 0) return null;
        return { text: parts.join("\n"), startWordId: "" };
    }

    public getNextPageTextForTts(): { text: string; startWordId: string } | null {
        if (!this.view?.renderer?.getContents) return null;

        const contents = this.view.renderer.getContents();
        if (!contents || contents.length === 0) return null;

        const visibleRange = (this.view as any)?.lastLocation?.range as Range | undefined;
        let fullText = "";

        for (const content of contents) {
            const doc = content.document || content.doc;
            if (!doc || !doc.body) continue;

            if (visibleRange) {
                try {
                    const afterRange = doc.createRange();
                    afterRange.setStart(visibleRange.endContainer, visibleRange.endOffset);
                    afterRange.setEndAfter(doc.body.lastChild || doc.body);
                    const text = afterRange.toString().trim();
                    if (text) fullText += (fullText ? "\n" : "") + text;
                } catch {
                    // Fallback to body text if boundary points are in different nodes
                }
            } else {
                const body = doc.body as HTMLElement;
                const text = (body.innerText || '').trim();
                if (text) fullText += (fullText ? "\n" : "") + text;
            }
        }

        if (!fullText.trim()) return null;
        return { text: fullText.trim().slice(0, 2500), startWordId: "" };
    }

    async open(
        source: BookSource | ArrayBuffer | string,
        _filename: string = 'document.epub',
        initialLocation?: string,
        layout: PageLayout = 'double',
        _savedLocations?: string,
        flow: ReadingFlow = 'paged',
        zoom: number = 100,
        _margins: number = 10,
        format: BookFormat = 'epub',
        nativeFilePath?: string,
    ): Promise<void> {
        
        this.format = format;
        this.isFixedLayoutFormat = isFixedLayout(format);
        this._lastCssSettingsKey = '';
        this._lastBaseStyleKey = '';
        this._lastCssResult = null;
        if (!this.container) {
            throw new Error('Engine not initialized');
        }

        this.inkInteraction.detachAllSessions();
        this.inkRenderer.resetForNewBook();
        this.clearPageComicOverlays();
        this.ensureGlobalInkListeners();

        try {
            
            const { makeBook } = await import('../foliate-js-runtime/view.js');

            let file: File | Blob;
            if (isNativeRangeFile(source)) {
                // Read ranges from disk; zip.js only uses size/slice/arrayBuffer.
                file = source as unknown as File;
            } else if (source instanceof File) {
                file = source;
            } else if (source instanceof Blob) {
                file = new File([source], _filename, { type: source.type || 'application/epub+zip' });
            } else {
                const buffer = typeof source === 'string' ? new TextEncoder().encode(source) : source;
                file = new File([buffer], _filename, { type: 'application/epub+zip' });
            }

            if (format === 'cbr' && isTauri()) {
                try {
                    const targetPath = nativeFilePath || (source as { path?: string })?.path;
                    if (targetPath) {
                        const cbzName = _filename.replace(/\.cbr$/i, '.cbz');
                        const { invoke } = await import('@tauri-apps/api/core');
                        const cachedCbzPath = await invoke<string>('prepare_cbr_as_cbz', { path: targetPath }).catch(() => '');
                        const ranged = cachedCbzPath
                            ? await openNativeRangeFile(cachedCbzPath, cbzName, 'application/vnd.comicbook+zip')
                            : null;
                        if (ranged) {
                            file = ranged as unknown as File;
                        } else {
                            const cbzBytes = await readCbrAsCbz(targetPath);
                            file = new File([cbzBytes], cbzName, {
                                type: 'application/vnd.comicbook+zip',
                            });
                        }
                    }
                } catch (e) {
                    throw new Error(`Failed to convert CBR to CBZ: ${e}`);
                }
            }

            const bookCacheKey = nativeFilePath ?? `${_filename}:${file.size}`;
            const cachedEntry = bookModelCache.get(bookCacheKey);
            if (cachedEntry) {
                // Refresh LRU recency on hit so actively reopened books stay warm.
                bookModelCache.delete(bookCacheKey);
                bookModelCache.set(bookCacheKey, cachedEntry);
                this.book = cachedEntry.book;
            } else {
                this.book = await makeBook(file,
                    nativeFilePath ? import('../../../core/lib/tauri-epub-bridge')
                        .then(m => m.tryNativePrefetchEpub(nativeFilePath)) : undefined
                );
                // Build a cleanup fn that destroys the book's internal resources
                const bookRef = this.book;
                const cleanup = () => {
                    try { (bookRef as { destroy?: () => void }).destroy?.(); } catch { /* ignore */ }
                };
                bookModelCache.set(bookCacheKey, { book: this.book, cleanup });
                if (bookModelCache.size > BOOK_MODEL_CACHE_LIMIT) {
                    const [oldestKey, oldestEntry] = bookModelCache.entries().next().value as [string, { book: unknown; cleanup: () => void }];
                    if (oldestKey !== undefined) {
                        oldestEntry.cleanup();
                        bookModelCache.delete(oldestKey);
                    }
                }
            }
            this.annotationSectionCache.clear();

            this.view = document.createElement('foliate-view');
            this.view.style.width = '100%';
            this.view.style.height = '100%';
            this.view.style.display = 'block';
            this.container.appendChild(this.view);

            this.setupEventListeners();

            this.flow = flow;
            await this.withTimeout(
                this.view.open(isComicFormat(this.format) ? comicBookForFlow(this.book, flow) : this.book),
                READER_OPEN_TIMEOUT_MS,
                'opening the book',
            );
            this.attachComicRendererEvents();

            if (this.view.mediaOverlay) {
                // Changing the rate of playing audio silences WebKitGTK; the overlay
                // restarts the phrase at the new rate there instead.
                this.view.mediaOverlay.restartOnRateChange = isWebKitGTK();
            }

            this.sectionFractions = this.view.getSectionFractions() || [];
            this.sectionPageCounts.clear();
            
            if (this.sectionFractions.length === 0) {
                
                this.sectionFractions = [0, 1];
            }

            this.layout = layout;
            this.flow = flow;
            this.zoom_level = this.clampZoomLevel(zoom / 100, this.flow);
            this.rememberReflowPreviousZoom(this.zoom_level);

            const initialSettings = getCurrentReaderSettings();
            if (initialSettings) {
                this.theme = initialSettings.theme;
            }
            this.syncBaseStyleKey();
            this.applySettingsSync(true);

            // Build/apply the reader CSS concurrently with the first navigation;
            // the content container stays hidden until onReady, so any re-layout
            // from setStyles is not visible. We still await it before onReady.
            const settingsApplied = this.applySettingsAsync().catch(() => undefined);

            this.applyZoomSync();

            const metadata = this.extractMetadata();
            const toc = this.extractToc();

            this._awaitingInitialRelocate = true;
            
            this._navigationInProgress = true;
            
            try {
                if (initialLocation) {
                    try {
                        const result = await this.goToWithRetry(
                            initialLocation,
                            'restoring saved location',
                        );
                        if (!result) {
                            
                            await this.goToWithRetry(
                                { index: 0, fraction: 0 },
                                'navigating to the start',
                            );
                        } else {
                        }
                } catch (err) {
                    
                    await this.goToWithRetry(
                        { index: 0, fraction: 0 },
                        'navigating to the start',
                    );
                    
                    if (this.options.onLocationChange) {
                        this.options.onLocationChange({ cfi: '', percentage: 0, tocItem: undefined, pageItem: undefined, pageInfo: undefined });
                    }
                }
                } else {
                    await this.goToWithRetry(
                        { index: 0, fraction: 0 },
                        'navigating to the start',
                    );
                }

                this.applyZoomSync();
                this.scheduleSettingsUpdate();
            } finally {
                this._navigationInProgress = false;
            }

            await settingsApplied;

            this.options.onReady?.(metadata, toc);

        } catch (error) {
            this.options.onError?.(error as Error);
            throw error;
        }
    }

    private setupEventListeners(): void {
        if (!this.view) return;

        this.view.addEventListener('load', (e: any) => {
            const detail = e.detail;
            this.cancelReflowGesture('navigation');
            this.invalidateInkLayout({ refreshNow: false, schedule: true });
            this.syncReflowInputSurface();
            if (detail?.doc) {
                this.inkInteraction.ensureDocSession(
                    detail.doc,
                    typeof detail.index === 'number' ? detail.index : null,
                );
                if (!this._inkKeyboardAttached.has(detail.doc)
                    && typeof detail.doc.addEventListener === 'function') {
                    this._inkKeyboardAttached.add(detail.doc);
                    detail.doc.addEventListener(
                        'keydown',
                        (ev: KeyboardEvent) => this.handleInkKeyboardShortcut(ev),
                        { capture: true, passive: false },
                    );
                }
            }
            if (detail?.doc?.documentElement) {
                
                this.applyZoomToDocument(detail.doc);

                const doc = detail.doc;
                const win = doc?.defaultView;
                if (win && !this._keyboardAttached.has(doc)) {
                    this._keyboardAttached.add(doc);
                    win.addEventListener('keydown', (ev: KeyboardEvent) => {
                        const editable = isInkShortcutEditableTarget(ev.target);
                        if (editable) return;
                        this.clearReflowTouchSelectionForKeyboard();
                        if (this.reflowScrollController.isActive()) {
                            switch (ev.key) {
                                case 'ArrowLeft':
                                case 'ArrowRight':
                                case 'ArrowUp':
                                case 'ArrowDown':
                                case 'PageUp':
                                case 'PageDown':
                                case ' ':
                                case 'Home':
                                case 'End':
                                    this.reflowScrollController.cancel('keyboard');
                                    break;
                            }
                        }
                        const arrowKey = ev.key === 'ArrowLeft'
                            || ev.key === 'ArrowRight'
                            || ev.key === 'ArrowUp'
                            || ev.key === 'ArrowDown';
                        if (ev.shiftKey && arrowKey) {
                            let selectionExtending = false;
                            try {
                                const winSelection = win.getSelection?.();
                                const docSelection = doc.getSelection?.();
                                selectionExtending = Boolean(
                                    (winSelection && winSelection.rangeCount > 0 && !winSelection.isCollapsed)
                                    || (docSelection && docSelection.rangeCount > 0 && !docSelection.isCollapsed),
                                );
                            } catch {
                                selectionExtending = false;
                            }
                            // Native Shift+Arrow selection extension wins without
                            // preventDefault or any page/scroll movement.
                            if (!shouldPanWithKeyboard({ editable, selectionExtending })) return;
                            if (!this.isFixedLayoutFormat) {
                                let dx = 0;
                                let dy = 0;
                                const step = resolveKeyboardPanStep(doc.defaultView?.innerWidth ?? 800);
                                switch (ev.key) {
                                    case 'ArrowLeft': dx = -step; break;
                                    case 'ArrowRight': dx = step; break;
                                    case 'ArrowUp': dy = -step; break;
                                    case 'ArrowDown': dy = step; break;
                                }
                                ev.preventDefault();
                                this.panBy(dx, dy);
                                return;
                            }
                            // Fixed-layout keeps its existing page-navigation
                            // path below, matching the outer viewport handler.
                        }
                        switch (ev.key) {
                            case 'ArrowLeft': ev.preventDefault(); this.prev(); break;
                            case 'ArrowRight': ev.preventDefault(); this.next(); break;
                            case 'ArrowUp': case 'PageUp':
                                ev.preventDefault();
                                if (this.flow === 'scroll') this.scrollUp();
                                else this.prev();
                                break;
                            case 'ArrowDown': case 'PageDown': case ' ':
                                ev.preventDefault();
                                if (this.flow === 'scroll') this.scrollDown();
                                else this.next();
                                break;
                            case 'Home': ev.preventDefault(); this.goToFraction(0); break;
                            case 'End': ev.preventDefault(); this.goToFraction(0.999); break;
                        }
                    }, { capture: true, passive: false });
                }
            }
        });

        this.view.addEventListener('relocate', (e: any) => {
            const detail = e.detail;
            const renderer = this.view?.renderer as any;
            const relocateSectionIndex = typeof detail?.index === 'number'
                ? detail.index
                : typeof detail?.section?.current === 'number'
                    ? detail.section.current
                    : -1;
            const relocateReason = detail?.reason;
            const activeSelection = this.getActiveReflowSelectionContext();
            const preserveSelection = relocateReason !== 'selection'
                && (relocateReason === 'page'
                    || relocateReason === 'snap'
                    || relocateReason === 'scroll')
                && activeSelection !== null
                && relocateSectionIndex >= 0
                && activeSelection.sectionIndex === relocateSectionIndex;
            const preserveScroll = relocateReason === 'scroll'
                && (this.reflowScrollController.isActive()
                    || Boolean(this.reflowTouchGesture?.scrolling));
            if (relocateReason !== 'selection' && !preserveSelection && !preserveScroll) {
                this.cancelReflowGesture('navigation');
            }
            this.syncReflowInputSurface();
            if (preserveSelection) {
                const stillActive = this.getActiveReflowSelectionContext();
                if (stillActive
                    && stillActive.sectionIndex === relocateSectionIndex) {
                    this.refreshReflowSelectionHandles();
                }
            }
            if (this.inkInteraction.hasActiveGesture()) {
                this.cancelActiveInkGesture();
            }
            if (this.inkRenderer.shouldInvalidateForPagination(relocateSectionIndex)) {
                // Async font/image reflow can repaginate a section without an
                // outer resize/setter call; relocate reports the new page
                // count/layout metrics for the same section.
                this.invalidateInkLayout();
            }
            if (this.isComicInkContext()) {
                this.attachComicRendererEvents();
                this.inkInteraction.syncLoadedDocuments();
                this.refreshLoadedInkSections(false);
            }
            
            let cfi = detail.cfi || '';
            
            if (!cfi && detail.section?.current != null && detail.section.current >= 0 && this.view?.getCFI) {
                try {
                    cfi = this.view.getCFI(detail.section.current, detail.range) || '';
                    if (!cfi) {
                        cfi = `section-${detail.section.current}`;
                    }
                } catch (err) {
                    cfi = `section-${detail.section.current}`;
                }
            }
            
            const isPaginator = renderer && typeof renderer.page === 'number' && typeof renderer.pages === 'number' && !renderer.scrolled;
            const isSingleSection = !detail.section || detail.section.total <= 1;
            const sectionIndex = typeof detail.index === 'number' ? detail.index
                : typeof detail.section?.current === 'number' ? detail.section.current : 0;
            const totalSections = detail.section?.total ?? this.book?.sections?.length ?? 1;
            const isLastSection = sectionIndex >= totalSections - 1;
            const sectionPages = isPaginator ? Math.max(1, renderer.pages > 2 ? renderer.pages - 2 : renderer.pages) : 1;
            const isScrolledAtEnd = !!(renderer?.scrolled && isLastSection && (
                renderer.atEnd || (typeof renderer.start === "number" && typeof renderer.viewSize === "number" && typeof renderer.size === "number" && renderer.start + renderer.size >= renderer.viewSize - 20)
            ));
            const isAtEnd = !!(renderer?.atEnd || isScrolledAtEnd || (isPaginator && isLastSection && renderer.page >= sectionPages));

            let pageInfo: DocLocation['pageInfo'] | undefined;
            if (isPaginator) {
                this.sectionPageCounts.set(sectionIndex, sectionPages);
                if (isSingleSection) {
                    const currentPage = isAtEnd ? sectionPages : Math.max(1, Math.min(sectionPages, renderer.page ?? 1));
                    pageInfo = {
                        currentPage,
                        endPage: currentPage,
                        totalPages: sectionPages,
                        range: `${currentPage}`,
                        isEstimated: false,
                    };
                } else {
                    const sectionSizes: number[] = this.book?.sections?.map((s: any) =>
                        (s.linear !== 'no' && s.size > 0 ? s.size : 0)
                    ) || [];
                    const currentSectionSize = sectionSizes[sectionIndex] || 0;
                    const bytesPerPage = currentSectionSize > 0 ? currentSectionSize / sectionPages : 1500;

                    let pagesBefore = 0;
                    for (let i = 0; i < sectionIndex; i++) {
                        if (this.sectionPageCounts.has(i)) {
                            pagesBefore += this.sectionPageCounts.get(i)!;
                        } else {
                            const size_i = sectionSizes[i] || 0;
                            pagesBefore += Math.max(1, Math.round(size_i / bytesPerPage));
                        }
                    }

                    let pagesAfter = 0;
                    for (let i = sectionIndex + 1; i < totalSections; i++) {
                        if (this.sectionPageCounts.has(i)) {
                            pagesAfter += this.sectionPageCounts.get(i)!;
                        } else {
                            const size_i = sectionSizes[i] || 0;
                            pagesAfter += Math.max(1, Math.round(size_i / bytesPerPage));
                        }
                    }

                    const rawCurrentPage = pagesBefore + Math.max(1, Math.min(sectionPages, renderer.page ?? 1));
                    const totalPages = Math.max(rawCurrentPage, pagesBefore + sectionPages + pagesAfter);
                    const currentPage = isAtEnd ? totalPages : rawCurrentPage;
                    pageInfo = {
                        currentPage,
                        endPage: currentPage,
                        totalPages,
                        range: `${currentPage}`,
                        isEstimated: true,
                    };
                }
            } else if (isComicFormat(this.format) && typeof detail.section?.current === 'number') {
                const currentPage = detail.section.current + 1;
                pageInfo = { currentPage, endPage: currentPage, totalPages: this.book.sections.length,
                    range: String(currentPage), isEstimated: false };
            } else if (detail.location) {
                const totalLoc = detail.location.total;
                const currentLoc = isAtEnd ? totalLoc : Math.min(totalLoc, detail.location.current + 1);
                pageInfo = {
                    currentPage: currentLoc,
                    endPage: isAtEnd ? totalLoc : Math.min(totalLoc, detail.location.next + 1),
                    totalPages: totalLoc,
                    range: `${currentLoc}`,
                    isEstimated: true,
                };
            }

            let fraction: number;
            if (isAtEnd) {
                fraction = 1.0;
            } else if (pageInfo && pageInfo.totalPages > 0 && pageInfo.currentPage >= pageInfo.totalPages) {
                fraction = 1.0;
            } else if (isPaginator && pageInfo && pageInfo.totalPages > 0 && isSingleSection) {
                fraction = Math.max(0, Math.min(1, pageInfo.currentPage / pageInfo.totalPages));
            } else {
                const rawFraction = detail.fraction;
                fraction = typeof rawFraction === 'number' && isFinite(rawFraction)
                    ? Math.max(0, Math.min(1, rawFraction))
                    : NaN;
                if (!isFinite(fraction)) {
                    if (pageInfo && pageInfo.totalPages > 1) {
                        fraction = Math.max(
                            0,
                            Math.min(1, (pageInfo.currentPage - 1) / (pageInfo.totalPages - 1)),
                        );
                    } else if (
                        typeof detail.section?.current === 'number'
                        && detail.section.current >= 0
                        && this.sectionFractions.length > detail.section.current + 1
                    ) {
                        const start = this.sectionFractions[detail.section.current];
                        const end = this.sectionFractions[detail.section.current + 1];
                        if (isFinite(start) && isFinite(end)) {
                            fraction = Math.max(0, Math.min(1, (start + end) / 2));
                        }
                    }
                }
            }
            if (!isFinite(fraction)) {
                fraction = this.currentLocation?.percentage ?? 0;
            }
            
            const location: DocLocation = {
                cfi,
                percentage: fraction,
                tocItem: detail.tocItem,
                pageItem: detail.pageItem,
                pageInfo,
                ...(isUserRelocation(detail.reason) ? { byUser: true } : {}),
            };

            this.currentLocation = location;

            if (sectionIndex >= 0 && sectionIndex !== this._lastSectionIndex) {
                this._lastSectionIndex = sectionIndex;
                if (!this._navigationInProgress) {
                    requestAnimationFrame(() => {
                        this.applyZoomSync();
                        this.scheduleSettingsUpdate();
                    });
                }
            }

            if (this._awaitingInitialRelocate) {
                this._awaitingInitialRelocate = false;
                requestAnimationFrame(() => {
                    this.applyZoomSync();
                    this.scheduleSettingsUpdate();
                });
            }

            this.options.onLocationChange?.(location);

            if (detail.reason === 'selection') {
                const sectionIndex = typeof detail.index === 'number' ? detail.index : -1;
                this.renderAnnotationsForSection(sectionIndex, true);
            }
        });

        this.view.history?.addEventListener('index-change', () => {
            if (this.options.onLocationChange && this.currentLocation) {
                this.options.onLocationChange(this.currentLocation);
            }
        });

        this.view.history?.addEventListener('popstate', (_e: any) => {
        });

        this.view.addEventListener('create-overlay', (e: any) => {
            const index = e?.detail?.index;
            if (typeof index === 'number') {
                this.renderAnnotationsForSection(index);
                const doc = (this.view?.renderer?.getContents?.() || []).find((c: any) => c.index === index)?.doc;
                if (doc) this.attachSelectionOverlay(doc);
                if (typeof requestAnimationFrame === 'function') {
                    requestAnimationFrame(() => {
                        this.renderInkForSection(index, false);
                    });
                }
            }
        });

        this.view.addEventListener('load', (e: any) => {
            const detail = e.detail;
            
            requestAnimationFrame(() => {
                this.syncReflowInputSurface();
                if (this.options.onTextSelected) {
                    this.setupIframeSelectionListener(this.options.onTextSelected);
                }
                this.inkInteraction.syncLoadedDocuments();
                if (detail?.doc) {
                    this.inkInteraction.ensureDocSession(
                        detail.doc,
                        typeof detail.index === 'number' ? detail.index : null,
                    );
                    this.inkInteraction.applyStylesToDocument(detail.doc);
                }
                if (typeof detail?.index === 'number') {
                    this.renderAnnotationsForSection(detail.index);
                }
                if (detail?.doc) this.attachSelectionOverlay(detail.doc);
            });
        });

        this.view.addEventListener('draw-annotation', (e: any) => {
            const { draw, annotation } = e.detail;
            
            if (!draw || !annotation) {
                return;
            }

            const color = this.getHighlightColor(annotation.color || 'yellow');
            try {
                draw(Overlayer.highlight, { color });
            } catch (err) {
                console.error('[draw-annotation] failed to draw highlight', err);
            }
        });

        this.view.addEventListener('show-annotation', (e: any) => {
            this.handleShowAnnotation(e.detail);
        });
    }

    private handleShowAnnotation(detail: { value: string; range: Range; index?: number }): void {
        const { value, range, index } = detail ?? ({} as { value: string; range: Range; index?: number });
        const sectionIndex = typeof index === "number" && index >= 0 ? index : 0;

        let annotation = this.annotationLocations.get(value);
        if (!annotation) {
            annotation = Array.from(this.annotations.values())
                .find(a => a.location === value);
            if (annotation) {
                this.annotationLocations.set(value, annotation);
            }
        }

        if (!annotation && value) {
            annotation = Array.from(this.annotations.values())
                .find(a => a.location && value.startsWith(a.location));
        }

        if (!annotation || !this.options.onHighlightActivated) {
            return;
        }

        const points = range && typeof range.getBoundingClientRect === 'function'
            ? range
            : (range && typeof range.cloneRange === 'function' ? range.cloneRange() : undefined);
        let selection = points
            ? createReaderTextSelection({
                cfi: annotation.location,
                sectionIndex,
                text: annotation.selectedText || '',
                anchor: points,
                annotationId: annotation.id,
                viewScale: this.getViewScale(),
            })
            : null;

        if (!selection) {
            const rect = range?.getBoundingClientRect?.();
            const rangeDoc = range?.startContainer?.ownerDocument;
            const frameElement = rangeDoc?.defaultView?.frameElement;
            const frameRect = frameElement && typeof frameElement.getBoundingClientRect === 'function'
                ? frameElement.getBoundingClientRect()
                : null;
            const visualRect = rect
                ? baseRectToVisualRect(
                    { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
                    { left: frameRect?.left ?? 0, top: frameRect?.top ?? 0 },
                    this.getViewScale(),
                )
                : null;
            const syntheticEvent = new MouseEvent('click', {
                clientX: visualRect ? visualRect.left + visualRect.width / 2 : window.innerWidth / 2,
                clientY: visualRect ? visualRect.top : window.innerHeight / 2,
                bubbles: true,
            });
            selection = createReaderTextSelection({
                cfi: annotation.location,
                sectionIndex,
                text: annotation.selectedText || '',
                anchor: syntheticEvent,
                annotationId: annotation.id,
                viewScale: this.getViewScale(),
            });
        }

        if (selection) {
            this._lastAnnotationActivatedAt = Date.now();
            this.options.onHighlightActivated(selection);
        }
    }

    private getHighlightColor(colorName: string): string {
        return getHighlightColor(colorName);
    }

    private handleExternalStyleChange(): void {
        const currentSettings = getCurrentReaderSettings();
        if (!currentSettings) return;
        const previousZoom = this.zoom_level;
        
        this.theme = currentSettings.theme;
        if (currentSettings.flow && currentSettings.flow !== this.flow) {
            this.flow = currentSettings.flow;
        }
        if (currentSettings.layout) {
            this.layout = currentSettings.layout;
        }
        this.zoom_level = this.clampZoomLevel(currentSettings.zoom / 100, this.flow);
        this.rememberReflowPreviousZoom(this.zoom_level);

        const nextBaseKey = baseStyleKey(currentSettings, this.flow, this.layout, this.theme);
        const baseChanged = nextBaseKey !== this._lastBaseStyleKey;
        const zoomChanged = this.zoom_level !== previousZoom;
        this._lastBaseStyleKey = nextBaseKey;

        if (zoomChanged || baseChanged) {
            this.cancelReflowGesture('layout');
        }
        if (baseChanged || (zoomChanged && this.isFixedLayoutFormat)) {
            // Bust the CSS cache so applySettingsAsync always recomputes with new typography/theme.
            this._lastCssSettingsKey = '';
            if (!zoomChanged) this.clearZoomFocalPoint();

            // Apply sync layout changes first, then push new CSS to the iframe immediately
            // without waiting for a RAF so theme changes are instant.
            this.applySettingsSync();
            this.applySettingsAsync().catch(() => undefined);
            this.invalidateInkLayout({ refreshNow: false, schedule: true });
        } else if (zoomChanged) {
            // Reflow Zoom is view-only: cancel an active Pen/Eraser gesture
            // without invalidating the resolved ink layout or scheduling redraw.
            this.cancelActiveInkGesture();
            this.applyRendererViewScale();
            this.applyZoomSync();
        } else {
            // The external update clamped/rejected a pending gesture zoom.
            this.clearZoomFocalPoint();
        }
        this.syncReflowInputSurface();
    }

    private extractMetadata(): DocMetadata {
        if (!this.book) {
            return { title: '', author: '' };
        }

        return toDocMetadata(this.book.metadata);
    }

    private extractToc(): TocItem[] {
        return extractTocItems(this.book?.toc);
    }

    private applySettingsSync(layoutFirst = false): void {
        if (!this.view?.renderer || typeof this.view.renderer.setAttribute !== 'function') return;
        const applyLayout = () => applyRendererLayoutAttributes({
            renderer: this.view!.renderer,
            flow: this.flow,
            layout: this.layout,
            zoomLevel: this.zoom_level,
            isFixedLayoutFormat: this.isFixedLayoutFormat,
            currentSettings: getCurrentReaderSettings(),
        });
        // Opening must establish scroll flow before view-scale so the renderer
        // never center-pans a scrolled chapter as paged.
        if (layoutFirst) applyLayout();
        this.applyRendererViewScale();
        this.applyZoomSync();
        if (!layoutFirst) applyLayout();
    }

    private async applySettingsAsync(): Promise<void> {
        if (!this.view?.renderer) return;
        if (isComicFormat(this.format)) {
            const view = this.view;
            const switched = await this.comicFlowController.ensure(view, this.book,
                () => this.flow, this._lastSectionIndex,
                () => this.applySettingsSync(), () => this.view === view);
            if (this.view !== view) return;
            if (switched) {
                this._lastCssSettingsKey = '';
                this.attachComicRendererEvents();
                this.inkInteraction.syncLoadedDocuments();
                this.invalidateInkLayout();
            }
        }

        const currentSettings = getCurrentReaderSettings();
        if (!currentSettings) return;

        const cssKey = computeFoliateCssKey(
            currentSettings,
            this.theme,
            this.zoom_level,
            this.flow,
            this.isFixedLayoutFormat,
        );
        const renderer = this.view.renderer;

        if (this._lastCssSettingsKey === cssKey && this._lastCssResult) {
            if (renderer.setStyles) renderer.setStyles(this._lastCssResult);
            return;
        }

        if (renderer.setStyles) {
            const styles = buildFoliateStyles({
                currentSettings,
                themeName: this.theme,
                format: this.format,
                flow: this.flow,
                zoomLevel: this.zoom_level,
                isFixedLayoutFormat: this.isFixedLayoutFormat,
                mediaActiveClass: this.book?.media?.activeClass,
                viewStyle: this.view?.style,
            });
            renderer.setStyles(styles);
            this._lastCssResult = styles;
            this._lastCssSettingsKey = cssKey;
        }
    }

    private scheduleSettingsUpdate(): void {
        if (this.pendingUpdateFrame) {
            cancelAnimationFrame(this.pendingUpdateFrame);
        }
        
        this.pendingUpdateFrame = requestAnimationFrame(() => {
            this.pendingUpdateFrame = null;
            this.applySettingsSync();
            this.applySettingsAsync().catch(console.error);
        });
    }

    async goTo(target: string | number): Promise<void> {
        if (!this.view) return;
        this.cancelReflowGesture('navigation');
        this._navigationInProgress = true;
        try {
            await this.view.goTo(target);
            this.applyZoomSync();
            this.syncReflowInputSurface();
            this.scheduleSettingsUpdate();
        } finally {
            this._navigationInProgress = false;
        }
    }

    async goToFraction(fraction: number): Promise<void> {
        if (!this.view) return;
        this.cancelReflowGesture('navigation');
        this._navigationInProgress = true;
        try {
            const clampedFraction = Math.max(0, Math.min(1, fraction));
            await this.view.goToFraction(clampedFraction);
            this.applyZoomSync();
            this.syncReflowInputSurface();
            this.scheduleSettingsUpdate();
        } finally {
            this._navigationInProgress = false;
        }
    }

    async next(distance?: number): Promise<void> {
        if (!this.view?.renderer) return;
        if (Date.now() < this.selectionNavLockUntil) return;
        this.cancelReflowGesture('navigation');
        this._navigationInProgress = true;
        try {
            await this.view.next(distance);
            this.applyZoomSync();
            this.syncReflowInputSurface();
            // scheduleSettingsUpdate() keeps font-size/theme in sync on
            // page turns (matches the same call in goTo / goToFraction).
            // The old 350ms *setTimeout* workaround has been removed — styles
            // are now eagerly injected in afterLoad on chapter boundary. This
            // immediate RAF call is non-thrashing and covers within-chapter
            // turns as well.
            this.scheduleSettingsUpdate();
        } finally {
            this._navigationInProgress = false;
        }
    }

    async prev(distance?: number): Promise<void> {
        if (!this.view?.renderer) return;
        if (Date.now() < this.selectionNavLockUntil) return;
        this.cancelReflowGesture('navigation');
        this._navigationInProgress = true;
        try {
            await this.view.prev(distance);
            this.applyZoomSync();
            this.syncReflowInputSurface();
            this.scheduleSettingsUpdate();
        } finally {
            this._navigationInProgress = false;
        }
    }

    async scrollUp(distance?: number): Promise<void> {
        if (Date.now() < this.selectionNavLockUntil) return;
        this.cancelReflowGesture('navigation');
        if (this.flow === 'scroll') {
            this._navigationInProgress = true;
            try {
                const scrollDistance = distance ?? this.getScrollDistance();
                await this.view?.prev?.(scrollDistance);
                this.applyZoomSync();
                this.syncReflowInputSurface();
            } finally {
                this._navigationInProgress = false;
            }
        } else {
            await this.prev();
        }
    }

    async scrollDown(distance?: number): Promise<void> {
        if (Date.now() < this.selectionNavLockUntil) return;
        this.cancelReflowGesture('navigation');
        if (this.flow === 'scroll') {
            this._navigationInProgress = true;
            try {
                const scrollDistance = distance ?? this.getScrollDistance();
                await this.view?.next?.(scrollDistance);
                this.applyZoomSync();
                this.syncReflowInputSurface();
            } finally {
                this._navigationInProgress = false;
            }
        } else {
            await this.next();
        }
    }

    private getScrollDistance(): number {
        const currentSettings = getCurrentReaderSettings();
        if (!currentSettings) return 48;

        return resolveReaderFontSize(currentSettings.fontSize) * currentSettings.lineHeight * 3;
    }

    async goLeft(): Promise<void> {
        if (!this.view?.renderer) return;
        if (Date.now() < this.selectionNavLockUntil) return;
        this.cancelReflowGesture('navigation');
        await this.view.goLeft();
        this.syncReflowInputSurface();
    }

    async goRight(): Promise<void> {
        if (!this.view?.renderer) return;
        if (Date.now() < this.selectionNavLockUntil) return;
        this.cancelReflowGesture('navigation');
        await this.view.goRight();
        this.syncReflowInputSurface();
    }

    goBack(): void {
        this.cancelReflowGesture('navigation');
        this.view?.history?.back();
    }

    goForward(): void {
        this.cancelReflowGesture('navigation');
        this.view?.history?.forward();
    }

    setZoomFocalPoint(
        focalX: number,
        focalY: number,
        targetScale?: number,
        stageNotified = false,
    ): void {
        if (this.isFixedLayoutFormat) return;
        if (!Number.isFinite(focalX) || !Number.isFinite(focalY)) return;
        const renderer = this.view?.renderer as any;
        if (renderer && typeof renderer.setZoomFocalPoint === 'function') {
            if (typeof targetScale === 'number' && Number.isFinite(targetScale) && targetScale > 0) {
                if (stageNotified) renderer.setZoomFocalPoint(focalX, focalY, targetScale, true);
                else renderer.setZoomFocalPoint(focalX, focalY, targetScale);
            } else if (stageNotified) {
                renderer.setZoomFocalPoint(focalX, focalY, null, true);
            } else {
                renderer.setZoomFocalPoint(focalX, focalY);
            }
        }
    }

    clearZoomFocalPoint(): void {
        try {
            const renderer = this.view?.renderer as any;
            if (renderer && typeof renderer.clearZoomFocalPoint === 'function') {
                renderer.clearZoomFocalPoint();
            }
        } catch {
            // A failed or detached renderer must not break zoom settings.
        }
    }

    panBy(dx: number, dy: number): void {
        if (this.isFixedLayoutFormat) return;
        const safeDx = Number.isFinite(dx) ? dx : 0;
        const safeDy = Number.isFinite(dy) ? dy : 0;
        if (safeDx === 0 && safeDy === 0) return;
        const renderer = this.view?.renderer as any;
        if (renderer && typeof renderer.scrollStageBy === 'function') {
            renderer.scrollStageBy(safeDx, safeDy);
            return;
        }
        if (this.flow === 'scroll' && this.container) {
            const container = this.container as HTMLElement & {
                scrollBy?: (x: number, y: number) => void;
                scrollLeft?: number;
                scrollTop?: number;
            };
            if (typeof (container as unknown as EventTarget).dispatchEvent === 'function') {
                container.dispatchEvent(new CustomEvent('stage-transform-start', {
                    bubbles: true,
                    composed: true,
                }));
            }
            try {
                if (typeof container.scrollBy === 'function') {
                    container.scrollBy(safeDx, safeDy);
                } else {
                    container.scrollLeft = (container.scrollLeft ?? 0) + safeDx;
                    container.scrollTop = (container.scrollTop ?? 0) + safeDy;
                }
            } catch {
                // Ignore scroll failures on detached or non-scroll containers.
            }
        }
    }

    canGoBack(): boolean {
        return this.view?.history?.canGoBack || false;
    }

    canGoForward(): boolean {
        return this.view?.history?.canGoForward || false;
    }

    setLayout(layout: PageLayout): void {
        if (this.layout === layout) return;
        this.cancelReflowGesture('layout');
        this.layout = layout;
        this.syncBaseStyleKey();
        this.scheduleSettingsUpdate();
        this.invalidateInkLayout({ refreshNow: false });
        this.syncReflowInputSurface();
    }

    setFlow(flow: ReadingFlow): void {
        if (this.flow === flow) return;
        this.cancelReflowGesture('layout');
        this.flow = flow;
        this.syncBaseStyleKey();
        const clampedZoom = this.clampZoomLevel(this.zoom_level);
        if (clampedZoom !== this.zoom_level) {
            this.rememberReflowPreviousZoom(clampedZoom);
            this.zoom_level = clampedZoom;
            this.applyZoomSync();
        }
        if (!this.isFixedLayoutFormat) {
            this.applyRendererViewScale();
        }
        
        if (this.isFixedLayoutFormat && this.view?.renderer) {
            if (this.flow !== 'scroll') {
                const zoomValue = this.zoom_level === 1.0 ? 'fit-page' : this.zoom_level;
                this.view.renderer.setAttribute('zoom', String(zoomValue));
            } else {
                this.view.renderer.removeAttribute('zoom');
            }
        }
        this.scheduleSettingsUpdate();
        this.invalidateInkLayout({ refreshNow: false });
        this.syncReflowInputSurface();
    }

    zoomIn(): void {
        this.setZoomLevel(this.zoom_level + READER_ZOOM_STEP);
    }

    zoomOut(): void {
        this.setZoomLevel(this.zoom_level - READER_ZOOM_STEP);
    }

    zoomRestore(): void {
        this.setZoomLevel(1.0);
    }

    private rememberReflowPreviousZoom(level: number): void {
        if (!Number.isFinite(level)) return;
        const percent = Math.round(level * 100);
        if (percent > 0 && percent !== 100) {
            this.reflowPreviousZoomPercent = percent;
        }
    }

    setZoomLevel(level: number): void {
        const newLevel = this.clampZoomLevel(level);
        if (this.zoom_level === newLevel) return;

        this.cancelReflowGesture('layout');
        this.rememberReflowPreviousZoom(newLevel);
        this.zoom_level = newLevel;
        if (this.isFixedLayoutFormat) {
            this._lastCssSettingsKey = '';
            this.applySettingsSync();
            this.applySettingsAsync().catch(() => undefined);
            this.invalidateInkLayout();
            this.syncReflowInputSurface();
            return;
        }
        this.applyRendererViewScale();
        this.applyZoomSync();
        this.syncReflowInputSurface();
        this.refreshReflowSelectionHandles();
    }

    setZoom(zoom: number): void {
        this.setZoomLevel(zoom / 100);
    }

    getZoomLevel(): number {
        return this.zoom_level;
    }

    private applyZoomSync(): void {
        let renderer: any;
        try {
            renderer = this.view?.renderer;
        } catch {
            return;
        }
        if (!renderer) {
            return;
        }

        let contents: any[] = [];
        try {
            if (typeof renderer.getContents === 'function') {
                const rawContents = renderer.getContents();
                contents = Array.isArray(rawContents) ? rawContents : [];
            }
        } catch {
            contents = [];
        }

        for (const content of contents) {
            try {
                const doc = content?.doc;
                if (!doc?.documentElement) continue;
                const root = doc.documentElement;
                if (this.isFixedLayoutFormat) {
                    this.applyZoomToDocument(doc);
                } else {
                    const currentSettings = getCurrentReaderSettings();
                    const expectedFontSizeStr = formatReaderFontSizePx(currentSettings?.fontSize);
                    const currentFontSize = root.style.getPropertyValue('font-size');

                    if (currentFontSize !== expectedFontSizeStr) {
                        this.applyZoomToDocument(doc);
                    }
                }
            } catch {
                // A failed or malformed section document must not break zoom sync.
            }
        }

        let canRender = false;
        try {
            canRender = typeof renderer.render === 'function';
        } catch {
            canRender = false;
        }
        if (!this.isFixedLayoutFormat && canRender) {
            let currentSize = 0;
            try {
                currentSize = renderer.size ?? 0;
            } catch {
                return;
            }
            if (currentSize === 0) {
                try {
                    renderer.render();
                } catch {
                    return;
                }
                this._retryIfBrokenLayout(0);
            }
        }
    }

    private _retryIfBrokenLayout(retries: number): void {
        if (retries >= 3) return;
        try {
            const renderer = this.view?.renderer as any;
            const pages = renderer?.pages;
            const viewSize = renderer?.viewSize;
            if (Number.isFinite(pages) && pages > 0 && Number.isFinite(viewSize) && viewSize > 0) return;
        } catch {
            return;
        }
        requestAnimationFrame(() => {
            try {
                if (typeof this.view?.renderer?.render === 'function') {
                    this.view.renderer.render();
                }
            } catch {
                
            }
            this._retryIfBrokenLayout(retries + 1);
        });
    }

    setMargins(_margins: number): void {
    }

    applyTheme(settings: ThemeSettings): void {
        const previousFlow = this.flow;
        const previousLayout = this.layout;
        if (settings.flow) {
            this.flow = settings.flow;
            this.zoom_level = this.clampZoomLevel(this.zoom_level, this.flow);
        }
        if (settings.layout) this.layout = settings.layout;
        if (settings.zoom) {
            this.zoom_level = this.clampZoomLevel(settings.zoom / 100);
            this.rememberReflowPreviousZoom(this.zoom_level);
        }

        const baseChanged = this.flow !== previousFlow || this.layout !== previousLayout;
        if (baseChanged || Boolean(settings.zoom)) {
            this.cancelReflowGesture('layout');
        }
        const fixedLayoutZoom = this.isFixedLayoutFormat && Boolean(settings.zoom);
        if (fixedLayoutZoom) {
            this._lastCssSettingsKey = '';
            this.applySettingsSync();
            this.applySettingsAsync().catch(() => undefined);
            this.invalidateInkLayout();
        } else if (settings.zoom) {
            this.cancelActiveInkGesture();
            this.applyRendererViewScale();
            this.applyZoomSync();
        }
        if (baseChanged) {
            this.syncBaseStyleKey();
            if (!fixedLayoutZoom) {
                this.applyRendererViewScale();
                this.scheduleSettingsUpdate();
                this.invalidateInkLayout({ refreshNow: false });
            }
        }
        this.syncReflowInputSurface();
    }

    setTheme(theme: ReaderTheme): void {
        if (this.theme === theme) return;
        this.theme = theme;
        this.syncBaseStyleKey();
        this.scheduleSettingsUpdate();
    }

    async addHighlight(cfi: string, text: string, color: HighlightColor, bookId?: string): Promise<Annotation> {
        
        const annotation: Annotation = {
            id: crypto.randomUUID(),
            bookId: bookId || '',
            type: 'highlight',
            location: cfi,
            selectedText: text,
            color,
            createdAt: new Date(),
        };

        this.annotations.set(annotation.id, annotation);
        this.annotationLocations.set(annotation.location, annotation);
        
        try {
            await this.view?.addAnnotation?.({
                value: cfi,
                color: color,
                selectedText: text,
            });
            const contents = this.view?.renderer?.getContents?.() || [];
            for (const content of contents) {
                content.overlayer?.redraw();
            }
        } catch (e) {
        }

        return annotation;
    }

    async addAnnotation(annotation: Annotation): Promise<void> {
        if (!isTextAnnotation(annotation)) return;
        this.annotations.set(annotation.id, annotation);
        if (!annotation.location) return;
        this.annotationLocations.set(annotation.location, annotation);

        try {
            await this.view?.addAnnotation?.({
                value: annotation.location,
                color: annotation.color,
                selectedText: annotation.selectedText,
            });
            const contents = this.view?.renderer?.getContents?.() || [];
            for (const content of contents) {
                content.overlayer?.redraw();
            }
        } catch (e) {
        }
    }

    async removeHighlight(id: string): Promise<void> {
        let annotation = this.annotations.get(id);
        if (!annotation) {
            annotation = this.annotationLocations.get(id);
        }
        if (!annotation) {
            return;
        }
        
        this.annotations.delete(annotation.id);
        if (annotation.location) {
            this.annotationLocations.delete(annotation.location);
        }
        
        try {
            if (this.view?.deleteAnnotation) {
                await this.view.deleteAnnotation({ value: annotation.location });
                const contents = this.view?.renderer?.getContents?.() || [];
                for (const content of contents) {
                    content.overlayer?.redraw();
                }
            } else {
                
                await this.view.goTo({ index: 0, fraction: 0 });
                
                if (this.options.onLocationChange) {
                    this.options.onLocationChange({ cfi: '', percentage: 0, tocItem: undefined, pageItem: undefined, pageInfo: undefined });
                }
            }
        } catch (e) {
        }
    }

    /**
     * Erase text highlights and notes whose rendered overlay lies along a path
     * in the given section document. Removes matching records synchronously
     * without redrawing, awaiting storage, or touching foliate's annotation
     * model; callers persist the returned records.
     */
    public eraseReflowHighlights(input: {
        doc: Document;
        sectionIndex: number;
        points: Array<{ x: number; y: number }>;
    }): Annotation[] {
        const contents = this.view?.renderer?.getContents?.() || [];
        const matchedContent = contents.find(
            (content: any) => content?.doc === input.doc && content?.index === input.sectionIndex,
        );
        const bridgeLayer = this.reflowInputBridge.getLayer();
        const bridgeMatches = Boolean(
            bridgeLayer
            && bridgeLayer.doc === input.doc
            && bridgeLayer.index === input.sectionIndex,
        );
        const content = matchedContent ?? (bridgeMatches ? bridgeLayer : null);
        const overlayer = content?.overlayer;
        if (!overlayer || typeof overlayer.hitTestPath !== 'function') {
            return [];
        }

        const geometry = bridgeMatches ? this.reflowInputBridge.getGeometry() : null;
        const geometryScale = geometry?.scale;
        const padding = bridgeMatches
            && typeof geometryScale === 'number'
            && Number.isFinite(geometryScale)
            && geometryScale > 0
            ? 4 / geometryScale
            : 4 / normalizeViewScale(this.getViewScale());

        let keys: unknown;
        try {
            keys = overlayer.hitTestPath(input.points, padding);
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[foliate] reflow highlight hit test failed', error);
            return [];
        }
        if (!Array.isArray(keys) || keys.length === 0) {
            return [];
        }

        const overlayers = new Set<any>();
        for (const loaded of contents) {
            if (loaded?.overlayer) overlayers.add(loaded.overlayer);
        }
        if (content?.overlayer) overlayers.add(content.overlayer);
        if (bridgeMatches && bridgeLayer?.overlayer) overlayers.add(bridgeLayer.overlayer);

        const removed: Annotation[] = [];
        const touchedKeys = new Set<string>();
        for (const key of keys) {
            if (typeof key !== 'string' || touchedKeys.has(key)) continue;
            const matching: Annotation[] = [];
            for (const annotation of this.annotations.values()) {
                if (annotation.location === key && isTextAnnotation(annotation)) {
                    matching.push(annotation);
                }
            }
            if (matching.length === 0) continue;
            for (const annotation of matching) {
                this.annotations.delete(annotation.id);
                removed.push(annotation);
            }
            touchedKeys.add(key);
        }
        if (touchedKeys.size === 0) {
            return [];
        }

        for (const key of touchedKeys) {
            this.annotationLocations.delete(key);
            for (const target of overlayers) {
                if (!target || typeof target.remove !== 'function') continue;
                try {
                    target.remove(key);
                } catch (error) {
                    if (import.meta.env.DEV) console.warn('[foliate] reflow highlight overlayer remove failed', error);
                }
            }
        }

        return removed.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }

    /** The text a CFI covers in a currently loaded section ('' when it cannot be resolved). */
    async resolveCfiText(cfi: string): Promise<string> {
        try {
            const resolved = await this.view?.resolveNavigation?.(cfi);
            if (!resolved) return '';
            const contents = this.view?.renderer?.getContents?.() || [];
            const content = contents.find((c: any) => c.index === resolved.index);
            if (!content?.doc) return '';
            const range = typeof resolved.anchor === 'function'
                ? resolved.anchor(content.doc)
                : resolved.anchor;
            return typeof range?.toString === 'function' ? range.toString().trim() : '';
        } catch {
            return '';
        }
    }

    async removeAnnotation(id: string): Promise<void> {
        await this.removeHighlight(id);
    }

    private findComicPageImage(doc: Document): Element | null {
        try {
            return doc.querySelector?.('img') ?? null;
        } catch {
            return null;
        }
    }

    private readComicPageImageRect(doc: Document, image: Element | null): ComicRect | null {
        return readComicRect(image)
            ?? readComicRect(doc.documentElement)
            ?? readComicRect(doc.body);
    }

    private ensureDocComicOverlayer(doc: Document, index: number): any {
        let map = this.docComicOverlays.get(doc);
        if (!map) {
            map = new Map();
            this.docComicOverlays.set(doc, map);
        }
        let entry = map.get(index);
        if (!entry) {
            const overlayer = new Overlayer() as any;
            const element = overlayer.element as Element;
            try {
                const style = (element as HTMLElement).style;
                style.position = 'absolute';
                style.left = '0';
                style.top = '0';
                style.width = '100%';
                style.height = '100%';
                style.pointerEvents = 'none';
            } catch {
                // Minimal test DOMs may not expose CSSStyleDeclaration.
            }
            entry = { overlayer, element };
            map.set(index, entry);
        }
        const parent = doc.body ?? doc.documentElement;
        if (parent && entry.element.parentNode !== parent) {
            try {
                parent.appendChild(entry.element);
            } catch {
                // Detached documents may reject insertion; rendering is skipped.
            }
        }
        try {
            const style = (entry.element as HTMLElement).style;
            const imageRect = this.readComicPageImageRect(doc, this.findComicPageImage(doc));
            const viewport = readComicRect(doc.documentElement);
            if (style && imageRect && viewport) {
                const left = Math.max(0, imageRect.left);
                const top = Math.max(0, imageRect.top);
                const right = Math.max(0, viewport.width - (imageRect.left + imageRect.width));
                const bottom = Math.max(0, viewport.height - (imageRect.top + imageRect.height));
                style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px)`;
            }
        } catch {
            // Clipping style is best-effort; stroke coordinates are still clipped.
        }
        return entry.overlayer;
    }

    private disposePageComicOverlay(page: HTMLElement, entry: { overlayer: any; element: Element }): void {
        try {
            entry.overlayer?.clearInk?.();
        } catch {
            // Clearing a detached overlay is best-effort.
        }
        try {
            entry.element?.remove?.();
        } catch {
            // Fall back to parent removal below.
        }
        try {
            if (entry.element?.parentNode) entry.element.parentNode.removeChild(entry.element);
        } catch {
            // Ignore teardown failures on detached pages.
        }
        if (this.pageComicOverlays.get(page) === entry) {
            this.pageComicOverlays.delete(page);
        }
    }

    private clearPageComicOverlays(): void {
        for (const [page, entry] of Array.from(this.pageComicOverlays.entries())) {
            this.disposePageComicOverlay(page, entry);
        }
    }

    private ensurePageComicOverlayer(page: HTMLElement, image: HTMLImageElement | null): any {
        let entry = this.pageComicOverlays.get(page);
        if (entry && entry.element.parentNode !== page) {
            // ComicStrip replaces page children when images load/evict; the old
            // overlay (and its #inkElements paths) must not be retained forever.
            this.disposePageComicOverlay(page, entry);
            entry = undefined;
        }
        if (!entry) {
            const overlayer = new Overlayer() as any;
            const element = overlayer.element as Element;
            try {
                const style = (element as HTMLElement).style;
                style.position = 'absolute';
                style.left = '0';
                style.top = '0';
                style.width = '100%';
                style.height = '100%';
                style.pointerEvents = 'none';
            } catch {
                // Minimal test DOMs may not expose CSSStyleDeclaration.
            }
            entry = { overlayer, element };
            try {
                page.appendChild(entry.element);
            } catch {
                // A detached page cannot host an overlay.
            }
            this.pageComicOverlays.set(page, entry);
        }
        try {
            const style = (entry.element as HTMLElement).style;
            const pageRect = readComicRect(page);
            const imageRect = readComicRect(image) ?? pageRect;
            if (style && pageRect && imageRect) {
                const left = Math.max(0, imageRect.left - pageRect.left);
                const top = Math.max(0, imageRect.top - pageRect.top);
                const right = Math.max(0, pageRect.width - (imageRect.left - pageRect.left) - imageRect.width);
                const bottom = Math.max(0, pageRect.height - (imageRect.top - pageRect.top) - imageRect.height);
                style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px)`;
            }
        } catch {
            // Clipping style is best-effort; stroke coordinates are still clipped.
        }
        return entry.overlayer;
    }

    private getComicStripPages(renderer: any): ComicPageElementInfo[] {
        if (!renderer) return [];
        const results: ComicPageElementInfo[] = [];
        try {
            if (typeof renderer.getInkPages === 'function') {
                const list = renderer.getInkPages();
                if (Array.isArray(list)) {
                    for (const item of list) {
                        const index = item?.index;
                        const page = item?.page as HTMLElement | null;
                        if (!page || typeof page.querySelector !== 'function'
                            || typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
                            continue;
                        }
                        const image = (item?.image as HTMLImageElement | null | undefined)
                            ?? (page.querySelector('img') as HTMLImageElement | null);
                        results.push({ index, page, image: image ?? null });
                    }
                    return results;
                }
            }
            const root = renderer.shadowRoot;
            if (root && typeof root.querySelectorAll === 'function') {
                const pages = Array.from(root.querySelectorAll('.page')) as HTMLElement[];
                for (const page of pages) {
                    const rawIndex = page?.dataset?.page;
                    if (rawIndex === undefined) continue;
                    const index = Number(rawIndex);
                    if (!Number.isInteger(index) || index < 0) continue;
                    const image = (page.querySelector?.('img') as HTMLImageElement | null) ?? null;
                    results.push({ index, page, image });
                }
            }
        } catch {
            return results;
        }
        return results;
    }

    private getComicPageEventRoot(page: HTMLElement): EventTarget {
        try {
            const root = typeof page.getRootNode === 'function' ? page.getRootNode() : null;
            if (root && root !== page && typeof (root as EventTarget).addEventListener === 'function') {
                return root as unknown as EventTarget;
            }
        } catch {
            // Fall through to the owner document/page.
        }
        if (page.ownerDocument && typeof page.ownerDocument.addEventListener === 'function') {
            return page.ownerDocument;
        }
        return page;
    }

    private isComicInkContext(): boolean {
        if (isComicFormat(this.format) || this.isFixedLayoutFormat) return true;
        const renderer = this.view?.renderer;
        return Boolean(renderer && typeof renderer.getInkPages === 'function');
    }

    /**
     * Current comic page surfaces for both paged fixed-layout iframes and the
     * continuous scroll strip. Each surface exposes its live image rect and
     * normalized <-> overlay/display conversions; managed overlayers use the
     * dedicated Overlayer ink group and never touch text highlight maps.
     */
    public getComicInkSurfaces(): ComicPageSurface[] {
        if (!this.isComicInkContext() || !this.view) return [];
        const renderer = this.view.renderer;
        const surfaces: ComicPageSurface[] = [];
        const seen = new Set<number>();
        let contents: any[] = [];
        try {
            const raw = renderer?.getContents?.();
            if (Array.isArray(raw)) contents = raw;
        } catch {
            contents = [];
        }
        for (const content of contents) {
            const doc = content?.doc as Document | null;
            const index = content?.index;
            if (!doc || typeof doc.querySelector !== 'function'
                || typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
                continue;
            }
            if (seen.has(index)) continue;
            seen.add(index);
            const image = this.findComicPageImage(doc);
            const overlayer = content?.overlayer && typeof content.overlayer.addInk === 'function'
                ? content.overlayer
                : this.ensureDocComicOverlayer(doc, index);
            const managed = !(content?.overlayer && typeof content.overlayer.addInk === 'function');
            const getImageRect = () => this.readComicPageImageRect(doc, image);
            const overlayOrigin = (): ComicPoint => {
                if (managed) return { x: 0, y: 0 };
                try {
                    const offset = computeInkOverlayOffset(inkOverlayContextFor(
                        doc,
                        overlayer,
                        this.getViewScale(),
                    ));
                    return { x: -offset.dx, y: -offset.dy };
                } catch {
                    return { x: 0, y: 0 };
                }
            };
            const styleElements: Element[] = [];
            if (doc.documentElement) styleElements.push(doc.documentElement);
            if (doc.body) styleElements.push(doc.body);
            const cursorElements: Element[] = [];
            if (doc.documentElement) cursorElements.push(doc.documentElement);
            if (doc.body) cursorElements.push(doc.body);
            surfaces.push({
                sectionIndex: index,
                pageNumber: index + 1,
                doc,
                image,
                overlayer,
                eventRoot: doc,
                styleElements,
                cursorElements,
                getImageRect,
                getDisplayScale: () => getComicDisplayScale(doc),
                normalizedToOverlay: (normalized: ComicPoint) => {
                    const rect = getImageRect();
                    if (!rect) return null;
                    const display = pagePointToComic(normalized, rect);
                    const origin = overlayOrigin();
                    return { x: display.x - origin.x, y: display.y - origin.y };
                },
                normalizedToDisplay: (normalized: ComicPoint) => {
                    const rect = getImageRect();
                    if (!rect) return null;
                    return pagePointToComic(normalized, rect);
                },
                pointerToNormalized: (point: ComicPoint) => {
                    const rect = getImageRect();
                    if (!rect) return null;
                    return comicPointToPage(point, rect);
                },
            });
        }

        const activeScrollPages = new Set<HTMLElement>();
        for (const pageInfo of this.getComicStripPages(renderer)) {
            const { index, page, image } = pageInfo;
            if (seen.has(index) || !image) continue;
            const rect = readComicRect(image) ?? readComicRect(page);
            if (!rect) continue;
            seen.add(index);
            activeScrollPages.add(page);
            const overlayer = this.ensurePageComicOverlayer(page, image);
            const getImageRect = () => readComicRect(image) ?? readComicRect(page);
            const pageOrigin = (): ComicPoint => {
                const pageRect = readComicRect(page);
                return pageRect ? { x: pageRect.left, y: pageRect.top } : { x: 0, y: 0 };
            };
            const styleElements: Element[] = [];
            if (page && typeof (page as unknown as { style?: unknown }).style === 'object') {
                styleElements.push(page);
            }
            if (image && typeof (image as unknown as { style?: unknown }).style === 'object') {
                styleElements.push(image);
            }
            const scroller = page.parentElement;
            if (scroller && scroller !== page && typeof (scroller as unknown as { style?: unknown }).style === 'object') {
                styleElements.push(scroller);
            }
            const cursorElements: Element[] = [];
            if (page && typeof (page as unknown as { style?: unknown }).style === 'object') {
                cursorElements.push(page);
            }
            if (image && typeof (image as unknown as { style?: unknown }).style === 'object') {
                cursorElements.push(image);
            }
            surfaces.push({
                sectionIndex: index,
                pageNumber: index + 1,
                doc: null,
                image,
                overlayer,
                eventRoot: this.getComicPageEventRoot(page),
                styleElements,
                cursorElements,
                getImageRect,
                getDisplayScale: () => 1,
                normalizedToOverlay: (normalized: ComicPoint) => {
                    const imageRect = getImageRect();
                    if (!imageRect) return null;
                    const display = pagePointToComic(normalized, imageRect);
                    const origin = pageOrigin();
                    return { x: display.x - origin.x, y: display.y - origin.y };
                },
                normalizedToDisplay: (normalized: ComicPoint) => {
                    const imageRect = getImageRect();
                    if (!imageRect) return null;
                    return pagePointToComic(normalized, imageRect);
                },
                pointerToNormalized: (point: ComicPoint) => {
                    const imageRect = getImageRect();
                    if (!imageRect) return null;
                    return comicPointToPage(point, imageRect);
                },
            });
        }
        for (const [page, entry] of Array.from(this.pageComicOverlays.entries())) {
            if (!activeScrollPages.has(page)) {
                this.disposePageComicOverlay(page, entry);
            }
        }
        return surfaces;
    }

    private attachComicRendererEvents(): void {
        if (!this.isComicInkContext()) return;
        const renderer = this.view?.renderer;
        if (!renderer || typeof renderer !== 'object' || this.attachedComicRenderers.has(renderer)) {
            return;
        }
        this.attachedComicRenderers.add(renderer);
        if (typeof (renderer as EventTarget).addEventListener !== 'function') return;
        (renderer as EventTarget).addEventListener('load', (event: Event) => {
            if (!this.isComicInkContext()) return;
            const detail = (event as CustomEvent).detail;
            const index = typeof detail?.index === 'number' && Number.isInteger(detail.index)
                ? detail.index
                : undefined;
            this.handleComicSurfaceChange(index);
        });
        (renderer as EventTarget).addEventListener('unload', (event: Event) => {
            if (!this.isComicInkContext()) return;
            const detail = (event as CustomEvent).detail;
            const index = typeof detail?.index === 'number' && Number.isInteger(detail.index)
                ? detail.index
                : undefined;
            this.handleComicSurfaceChange(index);
        });
    }

    private handleComicSurfaceChange(index?: number): void {
        try {
            this.inkInteraction.syncLoadedDocuments();
            if (typeof index === 'number' && index >= 0) {
                this.renderInkForSection(index, true);
            } else {
                this.refreshLoadedInkSections(false);
            }
        } catch {
            // Comic page loading must never be blocked by ink refresh failures.
        }
    }

    /**
     * Configure ink drawing/erasing. Reflowable books anchor strokes to
     * content; CBZ/CBR comics draw normalized page ink on their paged or scroll
     * page surfaces; PDFs use their separate PDFAnnotationLayer.
     */
    public setInkDrawing(options: FoliateInkDrawingOptions = {}): void {
        this.ensureGlobalInkListeners();
        this.attachComicRendererEvents();
        const previousTool = this.reflowActiveTool;
        if (options.tool === "pen" || options.tool === "eraser") {
            this.reflowActiveTool = options.tool;
        } else if (options.tool === "none") {
            this.reflowActiveTool = "none";
        }
        this.syncReflowInputSurface();
        this.inkInteraction.configure(options);
        if (this.reflowActiveTool !== previousTool) {
            this.cancelReflowGesture('deactivation');
        }
        this.syncReflowInputSurface();
        this.applyReflowToolCursor();
        if (this.reflowActiveTool !== previousTool) {
            this.resetReflowCursorAutoHide();
        }
    }

    /** Force a layout-generation bump and redraw of loaded ink overlayers. */
    public refreshInkLayout(): void {
        this.invalidateInkLayout();
    }

    public getInkLayoutGeneration(): number {
        return this.inkRenderer.getLayoutGeneration();
    }

    private getInkRenderScale(): number {
        const currentSettings = getCurrentReaderSettings();
        const baseScale = resolveInkBaseScale(currentSettings?.fontSize);
        if (this.isFixedLayoutFormat) {
            return baseScale * normalizeViewScale(this.zoom_level);
        }
        return baseScale;
    }

    private renderInkForSection(sectionIndex: number, force = false): void {
        this.inkRenderer.renderForSection(sectionIndex, force);
    }

    private refreshLoadedInkSections(force = false): void {
        this.inkRenderer.refreshLoadedSections(force);
    }

    private invalidateInkLayout(
        options: { refreshNow?: boolean; schedule?: boolean; cancelGesture?: boolean } = {},
    ): void {
        if (options.cancelGesture !== false) {
            this.inkInteraction.cancelActiveGesture();
        }
        this.inkRenderer.invalidateLayout({
            refreshNow: options.refreshNow,
            schedule: options.schedule,
        });
    }

    private cancelActiveInkGesture(): void {
        this.inkInteraction.cancelActiveGesture();
    }

    private ensureGlobalInkListeners(): void {
        if (typeof window === "undefined" || this.inkGlobalLayoutListenersAttached) return;
        this.inkGlobalLayoutListenersAttached = true;
        window.addEventListener("resize", this.handleGlobalInkResize);
        window.addEventListener("orientationchange", this.handleGlobalInkResize);
    }

    private removeGlobalInkListeners(): void {
        if (typeof window === "undefined" || !this.inkGlobalLayoutListenersAttached) return;
        this.inkGlobalLayoutListenersAttached = false;
        window.removeEventListener("resize", this.handleGlobalInkResize);
        window.removeEventListener("orientationchange", this.handleGlobalInkResize);
    }

    private handleInkKeyboardShortcut(event: KeyboardEvent): void {
        if (isInkShortcutEditableTarget(event.target)) return;
        const stopHandled = () => {
            event.preventDefault();
            event.stopPropagation();
            const stopImmediate = (event as KeyboardEvent & { stopImmediatePropagation?: () => void })
                .stopImmediatePropagation;
            if (typeof stopImmediate === "function") stopImmediate.call(event);
        };
        const shortcut = getInkShortcutAction(event);
        if (shortcut) {
            if (this.options.onInkShortcut?.(shortcut)) stopHandled();
            return;
        }
        if (event.key === "Escape") {
            if (this.options.onInkEscape?.()) stopHandled();
        }
    }

    async addInkAnnotation(annotation: Annotation): Promise<void> {
        if (!isInkAnnotation(annotation)) return;
        this.inkRenderer.add(annotation);
    }

    async updateInkAnnotation(annotation: Annotation): Promise<void> {
        if (!isInkAnnotation(annotation)) return;
        this.inkRenderer.update(annotation);
    }

    async removeInkAnnotation(id: string): Promise<void> {
        this.inkRenderer.remove(id);
    }

    getInkAnnotations(): Annotation[] {
        return this.inkRenderer.getAnnotations();
    }

    /**
     * Jump to an ink stroke through its dedicated page/anchor identity. Never
     * falls back to a placeholder-text search.
     */
    async goToInkAnnotation(annotation: Annotation): Promise<void> {
        if (!this.view || !isInkAnnotation(annotation)) return;
        this.cancelActiveInkGesture();
        this.inkRenderer.add(annotation);
        const target = getInkLocationTarget(annotation);
        if (target.kind === "unknown") return;

        this._navigationInProgress = true;
        try {
            if (target.kind === "cfi") {
                await this.view.goTo(target.cfi);
            } else if (target.kind === "section") {
                // Numeric targets resolve directly to that spine section; a
                // { index, fraction: 0 } object would let fraction win in
                // foliate's resolveNavigation and jump to the book start.
                await this.view.goTo(target.sectionIndex);
            } else {
                // Fixed-layout comic pages use one section per image page,
                // addressed from zero while the persisted identity is 1-based.
                await this.view.goTo(Math.max(0, target.pageNumber - 1));
            }
            this.applyZoomSync();
            this.scheduleSettingsUpdate();
            if (this.isComicInkContext()) {
                this.attachComicRendererEvents();
                this.inkInteraction.syncLoadedDocuments();
            }
            this.refreshLoadedInkSections(false);
        } catch {
            // Dedicated ink navigation never falls back to text search.
        } finally {
            this._navigationInProgress = false;
        }
    }

    getAnnotations(): Annotation[] {
        return Array.from(this.annotations.values());
    }

    getAnnotationsByBookId(bookId: string): Annotation[] {
        return Array.from(this.annotations.values()).filter(a => a.bookId === bookId);
    }

    private annotationSectionIndex(location: string): number | null {
        const cached = this.annotationSectionCache.get(location);
        if (cached !== undefined) return cached;
        let index: number | null = null;
        try {
            const resolved = this.view?.resolveNavigation?.(location);
            if (Number.isInteger(resolved?.index) && resolved.index >= 0) index = resolved.index;
        } catch {
            index = null;
        }
        this.annotationSectionCache.set(location, index);
        return index;
    }

    /**
     * Draw the highlights/notes that belong to one loaded section. Each
     * annotation's section is resolved once and cached, so a chapter turn costs
     * O(annotations in that chapter) instead of re-resolving every CFI in the
     * book. `force` redraws an overlayer that was already populated (after the
     * annotation set changed); otherwise repeated load/create-overlay events for
     * the same overlayer are no-ops.
     */
    /**
     * Draw this document's text selection in the overlayer from text-only rects
     * (glyph boxes, like PDF) instead of the native paint, which floods block
     * margins and the blank space between paragraphs. The native highlight is
     * made transparent only once an overlayer that can draw it is present.
     */
    private attachSelectionOverlay(doc: Document): void {
        if (!doc?.documentElement) return;
        const findOverlayer = () =>
            (this.view?.renderer?.getContents?.() || []).find((content: any) => content.doc === doc)?.overlayer;
        const enable = () => {
            if (typeof findOverlayer()?.setSelection !== 'function') return false;
            doc.documentElement.classList.add(SELECTION_OVERLAY_CLASS);
            return true;
        };
        if (this.selectionOverlayDocs.has(doc)) {
            enable();
            return;
        }
        this.selectionOverlayDocs.add(doc);
        enable();

        let frame = 0;
        const update = () => {
            frame = 0;
            const overlayer = findOverlayer();
            if (typeof overlayer?.setSelection !== 'function') return;
            enable();
            const selection = doc.getSelection();
            if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
                overlayer.setSelection(null);
                return;
            }
            // A live clone: after a re-layout the overlayer recomputes rects from it.
            const range = selection.getRangeAt(0).cloneRange();
            overlayer.setSelection(() => computeTextSelectionRects(range), SELECTION_FILL);
        };
        doc.addEventListener('selectionchange', () => {
            if (frame === 0) frame = requestAnimationFrame(update);
        });
    }

    async renderAnnotationsForSection(sectionIndex: number, force = false): Promise<void> {
        if (!this.view || !this.book || sectionIndex < 0) {
            return;
        }
        const contents = this.view.renderer?.getContents?.() || [];
        const content = contents.find((c: any) => c.index === sectionIndex);
        if (!content) {
            if (this.isComicInkContext()) {
                this.renderInkForSection(sectionIndex, force);
            }
            return;
        }
        this.renderInkForSection(sectionIndex, force);
        const overlayer = content.overlayer;
        if (!overlayer) return;
        if (!force && this.populatedOverlayers.has(overlayer)) return;
        this.populatedOverlayers.add(overlayer);

        const docText = content?.doc?.body?.textContent || '';

        for (const annotation of this.annotations.values()) {
            if (!isTextAnnotation(annotation) || !annotation.location) continue;
            let index = this.annotationSectionIndex(annotation.location);

            // Resilient text check: if the CFI index didn't point here, check if text belongs to this section
            if (index !== sectionIndex && annotation.selectedText && docText && content?.doc) {
                const snippet = annotation.selectedText.trim().slice(0, 30);
                if (snippet && docText.includes(snippet)) {
                    const range = this.findRangeByText(content.doc, annotation.selectedText);
                    if (range) {
                        const newCfi = this.view.getCFI?.(sectionIndex, range);
                        if (newCfi) {
                            this.selfHealAnnotation(annotation, newCfi);
                            index = sectionIndex;
                        }
                    }
                }
            }

            // Unresolvable CFIs keep the old behaviour: foliate decides per section.
            if (index !== null && index !== sectionIndex) continue;
            try {
                await this.view?.addAnnotation?.({
                    value: annotation.location,
                    color: annotation.color,
                    selectedText: annotation.selectedText,
                });
            } catch (e) {
            }
        }
    }

    private selfHealAnnotation(annotation: Annotation, newCfi: string): void {
        if (!annotation || !newCfi || annotation.location === newCfi) return;
        const oldLocation = annotation.location;
        annotation.location = newCfi;
        this.annotations.set(annotation.id, annotation);
        if (oldLocation) {
            this.annotationLocations.delete(oldLocation);
            this.annotationSectionCache.delete(oldLocation);
        }
        this.annotationLocations.set(newCfi, annotation);
        const newSecIndex = this.annotationSectionIndex(newCfi);
        if (typeof newSecIndex === 'number') {
            this.annotationSectionCache.set(newCfi, newSecIndex);
        }

        try {
            useLibraryStore.getState().updateAnnotation(annotation.id, { location: newCfi });
        } catch (e) {
            console.warn('[foliate] store updateAnnotation failed during self-heal', e);
        }
    }

    async loadAnnotations(annotations: Annotation[]): Promise<void> {
        if (!this.view || !this.book) {
            return;
        }

        this.annotations.clear();
        this.annotationLocations.clear();
        this.inkRenderer.loadInkAnnotations(annotations);

        const toRender = annotations.filter(
            (a) => a.location && isTextAnnotation(a),
        );
        for (const annotation of toRender) {
            this.annotations.set(annotation.id, annotation);
            this.annotationLocations.set(annotation.location, annotation);
        }

        const contents = this.view.renderer?.getContents?.() || [];
        for (const content of contents) {
            if (typeof content.index === 'number') {
                await this.renderAnnotationsForSection(content.index, true);
                content.overlayer?.redraw();
            }
        }
        if (this.isComicInkContext()) {
            this.attachComicRendererEvents();
            this.inkInteraction.syncLoadedDocuments();
            this.refreshLoadedInkSections(false);
        }
    }

    findRangeByText(doc: Document, text: string): Range | null {
        if (!text || !doc.body) return null;
        const target = text.trim();
        if (!target) return null;

        const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, null);
        let node: Text | null;
        const textNodes: Text[] = [];
        let fullText = '';
        while ((node = walker.nextNode() as Text | null)) {
            textNodes.push(node);
            fullText += node.nodeValue || '';
        }
        const index = fullText.indexOf(target);
        if (index === -1) return null;

        let cur = 0;
        let startNode: Text | null = null;
        let startOffset = 0;
        let endNode: Text | null = null;
        let endOffset = 0;
        const endIndex = index + target.length;

        for (const tn of textNodes) {
            const len = tn.nodeValue?.length || 0;
            if (!startNode && cur + len > index) {
                startNode = tn;
                startOffset = index - cur;
            }
            if (startNode && cur + len >= endIndex) {
                endNode = tn;
                endOffset = endIndex - cur;
                break;
            }
            cur += len;
        }

        if (startNode && endNode) {
            try {
                const range = doc.createRange();
                range.setStart(startNode, startOffset);
                range.setEnd(endNode, endOffset);
                return range;
            } catch {
                return null;
            }
        }
        return null;
    }

    async goToAnnotation(annotation: Annotation): Promise<void> {
        if (!this.view) return;
        this.annotations.set(annotation.id, annotation);
        if (annotation.location) {
            this.annotationLocations.set(annotation.location, annotation);
        }

        let navSucceeded = false;

        // 1. Try native navigation first if location is present
        if (annotation.location) {
            try {
                const resolved = this.view.resolveNavigation?.(annotation.location);
                if (resolved && typeof resolved.index === 'number') {
                    await this.goTo(annotation.location);
                    const contents = this.view.renderer?.getContents?.() || [];
                    const currentContent = contents.find((c: any) => c.index === resolved.index);
                    if (annotation.selectedText && currentContent?.doc) {
                        const range = this.findRangeByText(currentContent.doc, annotation.selectedText);
                        if (range) {
                            navSucceeded = true;
                            const el = range.startContainer.parentElement;
                            if (el && typeof el.scrollIntoView === 'function') {
                                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }
                            const cleanCfi = this.view.getCFI?.(resolved.index, range);
                            if (cleanCfi && cleanCfi !== annotation.location) {
                                this.selfHealAnnotation(annotation, cleanCfi);
                            }
                        }
                    } else if (!annotation.selectedText) {
                        navSucceeded = true;
                    }
                }
            } catch {
                navSucceeded = false;
            }
        }

        // 2. If direct navigation didn't locate the text, fallback to text search across the book
        if (!navSucceeded && annotation.selectedText && typeof this.view.search === 'function') {
            const raw = annotation.selectedText.trim();
            const query = raw.length > 50 ? raw.slice(0, 50).trim() : raw;
            if (query) {
                try {
                    const searchIter = this.view.search({
                        query,
                        matchCase: false,
                        matchDiacritics: false,
                        matchWholeWords: false,
                    });
                    for await (const res of searchIter) {
                        if (res && typeof res === 'object' && 'cfi' in res && typeof res.cfi === 'string') {
                            const newCfi = res.cfi;
                            await this.goTo(newCfi);
                            this.selfHealAnnotation(annotation, newCfi);
                            navSucceeded = true;
                            break;
                        }
                    }
                } catch (e) {
                    console.warn('[foliate] fallback search for highlight failed', e);
                }
            }
        }

        // 3. Re-render and redraw the overlayer for the target section
        try {
            const currentCfi = annotation.location;
            if (currentCfi) {
                const resolved = this.view.resolveNavigation?.(currentCfi);
                const sectionIndex = resolved?.index;
                if (typeof sectionIndex === 'number') {
                    await this.renderAnnotationsForSection(sectionIndex, true);
                    const contents = this.view.renderer?.getContents?.() || [];
                    const targetContent = contents.find((c: any) => c.index === sectionIndex);
                    targetContent?.overlayer?.redraw();
                }
            }
        } catch {
            // Ignore resolution errors during redraw
        }
    }

    async *search(query: string, options?: { matchCase?: boolean; wholeWord?: boolean }): AsyncGenerator<SearchResult | { progress: number } | 'done'> {
        if (!this.book || !this.view) return;

        const normalizedQuery = query.trim();
        if (!normalizedQuery) {
            yield 'done';
            return;
        }

        let exactMatchCount = 0;
        const yieldedCFIs = new Set<string>();

        try {
            const searchIterator = this.view.search({
                query: normalizedQuery,
                matchCase: options?.matchCase ?? false,
                matchDiacritics: false,
                matchWholeWords: options?.wholeWord ?? false,
            });

            for await (const result of searchIterator) {
                if (result === 'done') {
                    break;
                }

                if (
                    result
                    && typeof result === 'object'
                    && 'progress' in result
                    && typeof result.progress === 'number'
                ) {
                    yield { progress: result.progress };
                    continue;
                }

                if (!result || typeof result !== 'object') {
                    continue;
                }

                if ('cfi' in result && typeof result.cfi === 'string' && result.cfi) {
                    if (!yieldedCFIs.has(result.cfi)) {
                        yieldedCFIs.add(result.cfi);
                        yield {
                            cfi: result.cfi,
                            excerpt: this.normalizeSearchExcerpt((result as { excerpt?: unknown }).excerpt),
                        };
                        exactMatchCount++;
                    }
                }

                if ('subitems' in result && Array.isArray(result.subitems)) {
                    for (const subitem of result.subitems) {
                        if (!subitem || typeof subitem !== 'object') {
                            continue;
                        }
                        if (!('cfi' in subitem) || typeof subitem.cfi !== 'string' || !subitem.cfi) {
                            continue;
                        }

                        if (yieldedCFIs.has(subitem.cfi)) {
                            continue;
                        }

                        yieldedCFIs.add(subitem.cfi);
                        yield {
                            cfi: subitem.cfi,
                            excerpt: this.normalizeSearchExcerpt(
                                (subitem as { excerpt?: unknown }).excerpt,
                            ),
                        };
                        exactMatchCount++;

                        if (exactMatchCount >= READER_SEARCH_EXACT_LIMIT) {
                            break;
                        }
                    }
                }

                if (exactMatchCount >= READER_SEARCH_EXACT_LIMIT) {
                    break;
                }
            }
        } catch (error) {
        }

        // Literal matches only. The former fallbacks (fuzzy subsequence
        // ranking of whole chapters, and "a number jumps to that section")
        // produced results that contained no match at all.
        yield 'done';
    }

    private normalizeSearchExcerpt(excerpt: unknown): string {
        if (typeof excerpt === 'string') {
            return excerpt;
        }

        if (excerpt && typeof excerpt === 'object') {
            const parsedExcerpt = excerpt as ReaderSearchExcerpt;
            const pre = parsedExcerpt.pre || '';
            const match = parsedExcerpt.match || '';
            const post = parsedExcerpt.post || '';
            const normalized = `${pre}${match}${post}`.trim();
            if (normalized) {
                return normalized;
            }
        }

        return '';
    }

    /** Text of every narratable section with its chapter name, for Save-as-Audiobook generation
     *  (see audio-sections.ts: TOC names, no cover, contents page or non-linear items). */
    public async getAllSectionsForAudio(): Promise<{ id: string; title: string; text: string }[]> {
        const book = this.book as any;
        if (!book) return [];
        return collectAudioSections({
            sections: book.sections || [],
            toc: book.toc,
            landmarks: book.landmarks,
            navPath: book.resources?.navPath,
            coverHref: book.resources?.cover?.href,
            resolveIndex: (href: string) => book.resolveHref?.(href)?.index,
        });
    }

    clearSearch(): void {
        this.view?.clearSearch?.();
    }

    getCurrentLocation(): DocLocation | null {
        return this.currentLocation;
    }

    getSectionFractions(): number[] {
        return this.sectionFractions;
    }

    getCFIFromRange(index: number, range: Range): string {
        if (!this.view?.getCFI) return '';
        try {
            return this.view.getCFI(index, range);
        } catch (e) {
            return '';
        }
    }

    getSelectionFromDocument(sectionIndex?: number): { text: string; cfi: string; sectionIndex: number; range: Range } | null {
        return this.selectionController.getSelectionFromDocument(sectionIndex);
    }

    setupIframeSelectionListener(callback: (selection: ReaderTextSelection) => void): void {
        this.selectionController.setupIframeSelectionListener(callback);
    }

    clearSelection(): void {
        this.selectionController.clearSelection();
        this.refreshReflowSelectionHandles();
    }

    getCurrentSectionIndex(): number {
        const contents = this.view?.renderer?.getContents?.() || [];
        if (contents.length > 0) {
            return contents[0].index;
        }
        return -1;
    }

    getDocumentForSection(index: number): Document | null {
        const contents = this.view?.renderer?.getContents?.() || [];
        const content = contents.find((c: { index: number }) => c.index === index);
        return content?.doc || null;
    }

    getFormat(): BookFormat {
        return this.format;
    }

    isFixedLayout(): boolean {
        return this.isFixedLayoutFormat;
    }

    isReflowable(): boolean {
        return !this.isFixedLayoutFormat;
    }

    destroy(): void {
        this.clearReflowCursorIdleTimer();
        this.cancelReflowHoverFrame();
        this.cancelReflowInteractions('unmount');
        this.clearReflowCursorIdleTimer();
        this.cancelReflowHoverFrame();
        if (typeof window !== 'undefined') {
            window.removeEventListener('keydown', this.handleReflowWindowKeyDown, true);
            window.removeEventListener('blur', this.handleReflowWindowBlur);
            window.removeEventListener('pagehide', this.handleReflowDeactivation);
        }
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', this.handleReflowVisibilityChange);
        }
        try {
            this.reflowInputSurface.element.removeEventListener('wheel', this.handleReflowWheel);
            this.reflowInputSurface.element.removeEventListener('pointermove', this.handleReflowSurfaceHover);
            this.reflowInputSurface.element.removeEventListener('touchstart', this.handleReflowSurfaceTouch);
            this.reflowInputSurface.element.removeEventListener('touchmove', this.handleReflowSurfaceTouch);
            this.reflowInputSurface.element.removeEventListener('touchend', this.handleReflowSurfaceTouch);
            this.reflowInputSurface.element.removeEventListener('touchcancel', this.handleReflowSurfaceTouch);
            this.reflowInputSurface.element.removeEventListener('contextmenu', this.suppressReflowSurfaceEvent);
            this.reflowInputSurface.element.removeEventListener('dblclick', this.suppressReflowSurfaceEvent);
        } catch {
            // Detached surface elements ignore listener removal.
        }
        this.reflowPointerRouter.detach();
        this.setReflowScrollHost(null);
        this.bindReflowLayerDoc(null);
        this.reflowInputSurface.destroy();
        this.withReflowHandleSuppression(() => {
            this.reflowSelectionHandles.destroy();
        });
        this.reflowInputBridge.destroy();

        if (this.pendingUpdateFrame) {
            cancelAnimationFrame(this.pendingUpdateFrame);
            this.pendingUpdateFrame = null;
        }
        this.inkInteraction.destroy();
        this.inkRenderer.destroy();
        this.clearPageComicOverlays();
        this.removeGlobalInkListeners();
        if (this.inkContainerResizeObserver) {
            try {
                this.inkContainerResizeObserver.disconnect();
            } catch {
                // Ignore observer teardown failures.
            }
            this.inkContainerResizeObserver = null;
        }

        for (const timerId of this.pendingTimeouts) {
            window.clearTimeout(timerId);
        }
        this.pendingTimeouts.clear();
        this.selectionController.destroy();
        
        if (this.unsubscribeFromStyles) {
            this.unsubscribeFromStyles();
            this.unsubscribeFromStyles = null;
        }
        
        if (this.view) {
            this.view.close?.();
            this.view.remove?.();
            this.view = null;
        }
        this.annotations.clear();
        this.annotationLocations.clear();
        this.annotationSectionCache.clear();
        this.sectionPageCounts.clear();
        if (this.book && !isBookInModelCache(this.book)) {
            try { this.book.destroy?.(); } catch { /* ignore destroy errors */ }
        }
        this.book = null;
        this.container = null;
    }
}

export default FoliateEngine;

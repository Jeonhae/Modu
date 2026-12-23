
import { isNativeRangeFile, type BookSource } from "../../../core/lib/native-range-file";
import { useEffect, useRef, useCallback, forwardRef, useImperativeHandle, useState, memo } from 'react';
import { useDocumentReader } from '../hooks/useDocumentReader';
import { FootnotePopover } from './FootnotePopover';
import type { FootnoteData, MediaOverlayPlayer } from '../engines/foliate-engine';
import type { ReflowScrollCancelReason } from '../engines/reflow-scroll-controller';
import { cn } from "../../../core/lib/utils";
import { PageLoader } from "../../../ui";
import { isFixedLayout, type DocLocation, type DocMetadata, type TocItem, type HighlightColor, type Annotation, type BookFormat, type InkWidthLevel, type ReaderSettings } from "../../../core/types";
import type { ReaderAnnotationTool } from "../hooks/useReaderAnnotationController";
import { isInkShortcutEditableTarget, type InkShortcutAction } from "../lib/ink-keyboard";
import { shouldPanWithKeyboard } from "../lib/reflow-gesture-rules";
import { resolveKeyboardPanStep } from "../lib/reader-view-scale";
import type { ReaderTextSelection } from "../lib/selection-payload";

const FORMAT_EXTENSION_MAP: Record<BookFormat, string> = {
    epub: 'epub',
    mobi: 'mobi',
    azw: 'azw',
    azw3: 'azw3',
    fb2: 'fb2',
    cbz: 'cbz',
    cbr: 'cbr',
    pdf: 'pdf',
};

export interface ReaderViewportHandle {
    next: () => Promise<void>;
    prev: () => Promise<void>;
    goToFraction: (fraction: number) => void;
    goTo: (location: string) => Promise<void>;
    goToAnnotation: (annotation: Annotation) => Promise<void>;
    goToInkAnnotation: (annotation: Annotation) => Promise<void>;
    goBack: () => void;
    goForward: () => void;
    canGoBack: boolean;
    canGoForward: boolean;
    search: (query: string, options?: { matchCase?: boolean; wholeWord?: boolean }) => AsyncGenerator<any>;
    clearSearch: () => void;
    
    addHighlight: (cfi: string, text: string, color: HighlightColor) => Promise<Annotation>;
    addAnnotation: (annotation: Annotation) => Promise<void>;
    removeHighlight: (id: string) => Promise<void>;
    addInkAnnotation: (annotation: Annotation) => Promise<void>;
    removeInkAnnotation: (id: string) => Promise<void>;
    updateInkAnnotation: (annotation: Annotation) => Promise<void>;
    /** Text a CFI covers in a loaded section; '' when unresolved. */
    resolveCfiText: (cfi: string) => Promise<string>;
    loadAnnotations: (annotations: Annotation[]) => Promise<void>;
    getSelectionFromDocument: (sectionIndex?: number) => { text: string; cfi: string; sectionIndex: number } | null;
    clearSelection: () => void;
    cancelReflowInteractions: (reason?: ReflowScrollCancelReason) => void;
    
    getSectionFractions: () => number[];
    
    getVisibleTextForTts: () => { text: string; startWordId: string } | null;
    getAllSectionsForAudio: () => Promise<{ id: string; title: string; text: string }[]>;
    getNextPageTextForTts: () => { text: string; startWordId: string } | null;
    getMediaOverlay: () => MediaOverlayPlayer | null;
    startMediaOverlay: () => Promise<void>;
    getViewScale: () => number;
}

interface ReaderViewportProps {
    file: BookSource | null;
    settings: ReaderSettings;
    format?: BookFormat;
    className?: string;
    onReady?: (metadata: DocMetadata, toc: TocItem[]) => void;
    onLocationChange?: (location: DocLocation) => void;
    onError?: (error: Error) => void;
    onTextSelected?: (selection: ReaderTextSelection) => void;
    onTextSelectionCleared?: () => void;
    onSelectionInteractionStart?: () => void;
    onSelectionDragConfirmed?: () => void;
    onHighlightActivated?: (selection: ReaderTextSelection) => void;
    onLocationsSaved?: (locations: string) => void;
    onViewportTap?: () => void;
    shouldForceViewportTap?: () => boolean;
    onZoomGestureChange?: (zoom: number, focal?: { x: number; y: number }) => void;
    initialLocation?: string;
    savedLocations?: string;
    onHistoryChange?: (state: { canGoBack: boolean; canGoForward: boolean }) => void;
    
    nativeFilePath?: string;
    /**
     * Archive file name to use when `file` is a plain Blob and therefore carries
     * none. Purely a display hint — `document.<ext>` is the last resort.
     */
    filenameHint?: string;
    /** Active annotation tool; only pen/eraser enter foliate/comic ink drawing mode. */
    inkTool?: ReaderAnnotationTool;
    inkColor?: HighlightColor;
    inkWidth?: InkWidthLevel;
    /** Book id or `rss:{articleId}` for annotations created by drawing. */
    activeDocId?: string | null;
    onInkAnnotationAdd?: (annotation: Annotation) => void;
    onInkAnnotationRemove?: (annotation: Annotation) => void;
    onInkShortcut?: (action: InkShortcutAction) => boolean;
    onInkEscape?: () => boolean;
}

export const ReaderViewport = memo(forwardRef<ReaderViewportHandle, ReaderViewportProps>(({
    file,
    settings,
    format = 'epub',
    className,
    onReady,
    onLocationChange,
    onError,
    onTextSelected,
    onTextSelectionCleared,
    onSelectionInteractionStart,
    onSelectionDragConfirmed,
    onHighlightActivated,
    onLocationsSaved,
    onViewportTap,
    shouldForceViewportTap,
    onZoomGestureChange,
    initialLocation,
    savedLocations,
    onHistoryChange,
    nativeFilePath,
    filenameHint,
    inkTool = "none",
    inkColor = "blue",
    inkWidth = 2,
    activeDocId = null,
    onInkAnnotationAdd,
    onInkAnnotationRemove,
    onInkShortcut,
    onInkEscape,
}, ref) => {
    
    const [navDirection, setNavDirection] = useState<'next' | 'prev' | null>(null);
    const [pageAnnouncement, setPageAnnouncement] = useState("");
    const [footnote, setFootnote] = useState<FootnoteData | null>(null);
    const navTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    
    const pinchAnimationFrameRef = useRef<number | null>(null);
    const pendingPinchZoomRef = useRef<number | null>(null);
    const pinchActiveRef = useRef(false);
    const pinchStartDistanceRef = useRef(0);
    const pinchStartZoomRef = useRef(settings.zoom);
    const suppressSwipeRef = useRef(false);
    const previousNonDefaultZoomRef = useRef(settings.zoom !== 100 ? settings.zoom : 130);
    const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
    const currentZoomRef = useRef(settings.zoom);

    const showNavFeedback = useCallback((direction: 'next' | 'prev') => {
        setNavDirection(direction);
        if (navTimeoutRef.current) {
            clearTimeout(navTimeoutRef.current);
        }
        navTimeoutRef.current = setTimeout(() => {
            setNavDirection(null);
        }, 150);
    }, []);

    const {
        containerRef,
        isLoading,
        isInitialized,
        error,
        open,
        close,
        next,
        prev,
        goTo,
        goToAnnotation,
        goToInkAnnotation,
        goToFraction,
        goBack,
        goForward,
        panBy,
        canGoBack,
        canGoForward,
        search,
        clearSearch,
        getEngine,
        addHighlight,
        addAnnotation,
        removeHighlight,
        addInkAnnotation,
        removeInkAnnotation,
        updateInkAnnotation,
        loadAnnotations,
        clearSelection,
        getSelection,
        getVisibleTextForTts,
        getAllSectionsForAudio,
        getNextPageTextForTts,
    } = useDocumentReader({
        onReady,
        onLocationsGenerated: () => {},
        onLocationChange: (loc) => {
            if (loc.pageInfo) {
                setPageAnnouncement(`Page ${loc.pageInfo.currentPage} of ${loc.pageInfo.totalPages}`);
            }
            onLocationChange?.(loc);
        },
        onError,
        onTextSelected,
        onTextSelectionCleared,
        onSelectionInteractionStart,
        onSelectionDragConfirmed,
        onHighlightActivated,
        onLocationsSaved,
        onViewportTap,
        onZoomGestureChange,
        shouldForceViewportTap,
        onFootnote: setFootnote,
        onInkShortcut,
        onInkEscape,
    });

    useImperativeHandle(ref, () => ({
        next: () => next(),
        prev: () => prev(),
        goToFraction: (fraction) => goToFraction(fraction),
        goTo: async (location) => { await goTo(location); },
        goToAnnotation: async (annotation) => { await goToAnnotation(annotation); },
        goToInkAnnotation: async (annotation) => { await goToInkAnnotation(annotation); },
        goBack: () => goBack(),
        goForward: () => goForward(),
        canGoBack,
        canGoForward,
        search: (query: string, options?: { matchCase?: boolean; wholeWord?: boolean }) => search(query, options) as AsyncGenerator<any>,
        clearSearch: () => clearSearch(),
        addHighlight: (cfi: string, text: string, color: HighlightColor) => addHighlight(cfi, text, color),
        addAnnotation: (annotation: Annotation) => addAnnotation(annotation),
        removeHighlight: (id: string) => removeHighlight(id),
        addInkAnnotation: (annotation: Annotation) => addInkAnnotation(annotation),
        removeInkAnnotation: (id: string) => removeInkAnnotation(id),
        updateInkAnnotation: (annotation: Annotation) => updateInkAnnotation(annotation),
        resolveCfiText: async (cfi: string) => (await getEngine()?.resolveCfiText(cfi)) ?? '',
        loadAnnotations: (annotations: Annotation[]) => loadAnnotations(annotations),
        getSelectionFromDocument: (sectionIndex?: number) => getSelection(sectionIndex),
        clearSelection: () => clearSelection(),
        cancelReflowInteractions: (reason) => {
            getEngine()?.cancelReflowInteractions?.(reason);
        },
        getVisibleTextForTts: () => getVisibleTextForTts(),
        getAllSectionsForAudio: () => getAllSectionsForAudio(),
        getNextPageTextForTts: () => getNextPageTextForTts(),
        getSectionFractions: () => getEngine()?.getSectionFractions() ?? [],
        getMediaOverlay: () => getEngine()?.getMediaOverlay() ?? null,
        startMediaOverlay: async () => { await getEngine()?.startMediaOverlay(); },
        getViewScale: () => getEngine()?.getViewScale?.() ?? 1,
    }), [next, prev, goToFraction, goTo, goToAnnotation, goToInkAnnotation, goBack, goForward, canGoBack, canGoForward, search, clearSearch, addHighlight, addAnnotation, removeHighlight, addInkAnnotation, removeInkAnnotation, updateInkAnnotation, loadAnnotations, getSelection, clearSelection, getVisibleTextForTts, getAllSectionsForAudio, getNextPageTextForTts, getEngine]);

    const onHistoryChangeRef = useRef(onHistoryChange);
    onHistoryChangeRef.current = onHistoryChange;
    const onInkAnnotationAddRef = useRef(onInkAnnotationAdd);
    onInkAnnotationAddRef.current = onInkAnnotationAdd;
    const onInkAnnotationRemoveRef = useRef(onInkAnnotationRemove);
    onInkAnnotationRemoveRef.current = onInkAnnotationRemove;
    const onZoomGestureChangeRef = useRef(onZoomGestureChange);
    onZoomGestureChangeRef.current = onZoomGestureChange;

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        const handleViewZoomRequest = (event: Event) => {
            const detail = (event as CustomEvent<{
                zoomPercent?: unknown;
                focalX?: unknown;
                focalY?: unknown;
            }>).detail;
            const zoomPercent = detail?.zoomPercent;
            if (typeof zoomPercent !== "number" || !Number.isFinite(zoomPercent)) return;
            const focalX = detail?.focalX;
            const focalY = detail?.focalY;
            if (typeof focalX === "number" && Number.isFinite(focalX)
                && typeof focalY === "number" && Number.isFinite(focalY)) {
                getEngine()?.setZoomFocalPoint?.(focalX, focalY);
                onZoomGestureChangeRef.current?.(zoomPercent, { x: focalX, y: focalY });
                return;
            }
            onZoomGestureChangeRef.current?.(zoomPercent);
        };
        const handleStageTransformStart = () => {
            getEngine()?.cancelReflowInteractions?.("layout");
            setFootnote(null);
            window.dispatchEvent(new CustomEvent("modu-reader-stage-transform"));
        };
        const handleGlobalStageTransform = () => {
            getEngine()?.cancelReflowInteractions?.("panel");
        };
        container.addEventListener("view-zoom-request", handleViewZoomRequest);
        container.addEventListener("stage-transform-start", handleStageTransformStart);
        window.addEventListener("modu-reader-stage-transform", handleGlobalStageTransform);
        return () => {
            container.removeEventListener("view-zoom-request", handleViewZoomRequest);
            container.removeEventListener("stage-transform-start", handleStageTransformStart);
            window.removeEventListener("modu-reader-stage-transform", handleGlobalStageTransform);
        };
    }, [containerRef, getEngine]);

    useEffect(() => {
        const engine = getEngine();
        if (!engine) return;
        engine.setInkDrawing({
            tool: inkTool === "pen" || inkTool === "eraser" ? inkTool : "none",
            color: inkColor,
            widthLevel: inkWidth,
            bookId: activeDocId ?? "",
            onAdd: (annotation) => onInkAnnotationAddRef.current?.(annotation),
            onRemove: (annotation) => onInkAnnotationRemoveRef.current?.(annotation),
        });
        const reflowTool = inkTool === "pen" || inkTool === "eraser"
            ? inkTool
            : inkTool === "highlight"
                ? "highlighter"
                : "none";
        engine.setReflowActiveTool?.(reflowTool);
    }, [activeDocId, getEngine, inkColor, inkTool, inkWidth, isInitialized]);

    useEffect(() => {
        const engine = getEngine();
        engine?.setReflowInputEnabled?.(!isLoading && !error);
    }, [error, getEngine, isInitialized, isLoading]);

    useEffect(() => {
        onHistoryChangeRef.current?.({ canGoBack, canGoForward });
    }, [canGoBack, canGoForward]);

    useEffect(() => {
        if (!footnote) return;
        getEngine()?.cancelReflowInteractions?.("panel");
    }, [footnote, getEngine]);

    useEffect(() => {
        const handleBlur = () => {
            const engine = getEngine();
            if (engine?.isReflowContentFocused?.()) return;
            engine?.cancelReflowInteractions?.("deactivation");
        };
        const handleVisibility = () => {
            if (document.visibilityState === "hidden") {
                getEngine()?.cancelReflowInteractions?.("deactivation");
            }
        };
        window.addEventListener("blur", handleBlur);
        document.addEventListener("visibilitychange", handleVisibility);
        return () => {
            window.removeEventListener("blur", handleBlur);
            document.removeEventListener("visibilitychange", handleVisibility);
        };
    }, [getEngine]);

    useEffect(() => {
        return () => {
            getEngine()?.cancelReflowInteractions?.("unmount");
            close();
            if (navTimeoutRef.current) {
                clearTimeout(navTimeoutRef.current);
            }
            if (pinchAnimationFrameRef.current !== null) {
                cancelAnimationFrame(pinchAnimationFrameRef.current);
                pinchAnimationFrameRef.current = null;
            }
            pendingPinchZoomRef.current = null;
        };
        
    }, []);

    useEffect(() => {
        currentZoomRef.current = settings.zoom;
        if (settings.zoom !== 100) {
            previousNonDefaultZoomRef.current = settings.zoom;
        }
    }, [settings.zoom]);

    useEffect(() => {
        lastTapRef.current = null;
    }, [inkTool]);

    useEffect(() => {
        if (!file || !isInitialized) {
            return;
        }

        let cancelled = false;

        const openFile = async () => {
            try {
                const extension = FORMAT_EXTENSION_MAP[format] ?? 'epub';
                // Range files and `File`s already carry the real archive name —
                // comics read their title from it. Plain blobs do not, so fall
                // back to the book's own file name before the synthetic default.
                const filename = file instanceof File || isNativeRangeFile(file)
                    ? file.name
                    : (filenameHint || `document.${extension}`);
                await open(
                    file,
                    filename,
                    initialLocation,
                    settings.layout,
                    savedLocations,
                    settings.flow,
                    settings.zoom,
                    settings.margins,
                    format,
                    nativeFilePath
                );
            } catch (err) {
                if (!cancelled) {
                }
            }
        };

        openFile();

        return () => {
            cancelled = true;
        };
        
    }, [file, format, filenameHint, initialLocation, isInitialized, savedLocations]);

    useEffect(() => {
        const engine = getEngine();
        if (!engine) return;
        engine.setLayout?.(settings.layout);
        engine.setFlow?.(settings.flow);
    }, [getEngine, isInitialized, settings]);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const editable = isInkShortcutEditableTarget(e.target)
                || e.target instanceof HTMLInputElement
                || e.target instanceof HTMLTextAreaElement;
            if (editable) {
                return;
            }

            const isArrowKey = e.key === 'ArrowLeft'
                || e.key === 'ArrowRight'
                || e.key === 'ArrowUp'
                || e.key === 'ArrowDown';
            if (e.shiftKey && isArrowKey) {
                const currentSelection = getSelection();
                const selectionExtending = Boolean(e.shiftKey && currentSelection?.text?.trim());
                if (!shouldPanWithKeyboard({ editable, selectionExtending })) {
                    return;
                }
                if (!isFixedLayout(format)) {
                    e.preventDefault();
                    const step = resolveKeyboardPanStep(window.innerWidth);
                    let dx = 0;
                    let dy = 0;
                    if (e.key === 'ArrowLeft') dx = -step;
                    else if (e.key === 'ArrowRight') dx = step;
                    else if (e.key === 'ArrowUp') dy = -step;
                    else dy = step;
                    panBy(dx, dy);
                    return;
                }
                // Fixed-layout keeps its existing page-navigation path below.
            }

            switch (e.key) {
                case 'ArrowLeft':
                    e.preventDefault();
                    showNavFeedback('prev');
                    prev();
                    break;
                case 'ArrowRight':
                    e.preventDefault();
                    showNavFeedback('next');
                    next();
                    break;
                case 'ArrowUp':
                case 'PageUp':
                    e.preventDefault();
                    showNavFeedback('prev');
                    prev();
                    break;
                case 'ArrowDown':
                case 'PageDown':
                case ' ':
                    e.preventDefault();
                    showNavFeedback('next');
                    next();
                    break;
                case 'Home':
                    e.preventDefault();
                    goToFraction(0);
                    break;
                case 'End':
                    e.preventDefault();
                    goToFraction(0.999);
                    break;
            }
        };

        window.addEventListener('keydown', handleKeyDown, { passive: false });
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
        };
    }, [next, prev, goToFraction, showNavFeedback, panBy, getSelection, format]);

    useEffect(() => {
        
        return;
    }, []);


    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const MIN_ZOOM = settings.flow === "paged" ? 100 : 50;
        const MAX_ZOOM = 200;
        const SWIPE_THRESHOLD = 50;
        const DOUBLE_TAP_MAX_DELAY = 280;
        const DOUBLE_TAP_MAX_DISTANCE = 28;
        const TAP_MOVE_THRESHOLD = 12;
        const TAP_DURATION_THRESHOLD = 280;

        let touchStartX = 0;
        let touchStartY = 0;
        let touchStartTime = 0;

        const clampZoom = (value: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
        const getTouchDistance = (touchA: Touch, touchB: Touch) =>
            Math.hypot(touchA.clientX - touchB.clientX, touchA.clientY - touchB.clientY);
        const toFocalPoint = (clientX: number, clientY: number) => {
            const rect = container.getBoundingClientRect();
            return { x: clientX - rect.left, y: clientY - rect.top };
        };
        const isReaderHostTarget = (target: EventTarget | null): boolean => {
            if (!(target instanceof Element)) return false;
            return target.closest('foliate-view, foliate-paginator') !== null;
        };
        const isReflowSurfaceActive = (): boolean => {
            const engine = getEngine();
            return Boolean(engine?.isReflowInputSurfaceActive?.());
        };
        let pendingPinchFocal: { x: number; y: number } | null = null;
        let pinchGeneration = 0;
        let pinchStageNotified = false;
        const notifyStageTransformStart = () => {
            container.dispatchEvent(new CustomEvent("stage-transform-start", {
                bubbles: true,
                composed: true,
            }));
        };
        const notifyPinchStageStart = () => {
            if (pinchStageNotified) return;
            pinchStageNotified = true;
            notifyStageTransformStart();
        };
        const cancelPendingPinchZoom = () => {
            pinchGeneration += 1;
            if (pinchAnimationFrameRef.current !== null) {
                cancelAnimationFrame(pinchAnimationFrameRef.current);
                pinchAnimationFrameRef.current = null;
            }
            pendingPinchZoomRef.current = null;
            pendingPinchFocal = null;
        };

        const emitZoom = (nextZoom: number, focal?: { x: number; y: number }) => {
            const clampedZoom = clampZoom(Math.round(nextZoom));
            pendingPinchZoomRef.current = clampedZoom;
            pendingPinchFocal = focal ?? null;
            if (pinchAnimationFrameRef.current !== null) {
                return;
            }
            const generation = pinchGeneration;
            const frameId = requestAnimationFrame(() => {
                if (generation !== pinchGeneration) return;
                pinchAnimationFrameRef.current = null;
                const pendingZoom = pendingPinchZoomRef.current;
                pendingPinchZoomRef.current = null;
                const focalPoint = pendingPinchFocal;
                pendingPinchFocal = null;
                if (pendingZoom === null) {
                    return;
                }
                if (pendingZoom !== 100) {
                    previousNonDefaultZoomRef.current = pendingZoom;
                }
                const engine = getEngine();
                const scaleBefore = typeof engine?.getViewScale === "function"
                    ? engine.getViewScale()
                    : null;
                if (focalPoint) {
                    if (Math.round(currentZoomRef.current) === pendingZoom) {
                        engine?.clearZoomFocalPoint?.();
                    } else {
                        engine?.setZoomFocalPoint?.(
                            focalPoint.x,
                            focalPoint.y,
                            pendingZoom / 100,
                            true,
                        );
                    }
                }
                onZoomGestureChange?.(pendingZoom, focalPoint ?? undefined);
                if (focalPoint && scaleBefore !== null) {
                    const scaleAfter = typeof engine?.getViewScale === "function"
                        ? engine.getViewScale()
                        : scaleBefore;
                    // A rejected/clamped-to-current zoom leaves the armed focal
                    // stale; clear it so a later settings zoom still signals.
                    if (scaleAfter === scaleBefore) engine?.clearZoomFocalPoint?.();
                }
            });
            pinchAnimationFrameRef.current = frameId;
        };

        const handleTouchStart = (e: TouchEvent) => {
            if (isReflowSurfaceActive()) return;
            if (isReaderHostTarget(e.target)) return;
            if (e.touches.length === 2) {
                pinchActiveRef.current = true;
                suppressSwipeRef.current = true;
                pinchStartDistanceRef.current = getTouchDistance(e.touches[0], e.touches[1]);
                pinchStartZoomRef.current = currentZoomRef.current;
                notifyPinchStageStart();
                return;
            }

            if (e.touches.length !== 1) {
                return;
            }

            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchStartTime = performance.now();
        };

        const handleTouchMove = (e: TouchEvent) => {
            if (isReflowSurfaceActive()) return;
            if (isReaderHostTarget(e.target)) return;
            if (e.touches.length !== 2) {
                return;
            }

            if (!pinchActiveRef.current) {
                pinchActiveRef.current = true;
                pinchStartDistanceRef.current = getTouchDistance(e.touches[0], e.touches[1]);
                pinchStartZoomRef.current = currentZoomRef.current;
                notifyPinchStageStart();
            }

            const currentDistance = getTouchDistance(e.touches[0], e.touches[1]);
            if (pinchStartDistanceRef.current <= 0) {
                pinchStartDistanceRef.current = currentDistance;
                return;
            }

            const scaleFactor = currentDistance / pinchStartDistanceRef.current;
            suppressSwipeRef.current = true;
            const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
            const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
            emitZoom(
                pinchStartZoomRef.current * scaleFactor,
                toFocalPoint(midX, midY),
            );
            e.preventDefault();
        };

        const handleTouchEnd = (e: TouchEvent) => {
            if (isReflowSurfaceActive()) return;
            if (isReaderHostTarget(e.target)) return;
            if (pinchActiveRef.current) {
                if (e.touches.length < 2) {
                    pinchActiveRef.current = false;
                    pinchStageNotified = false;
                    pinchStartDistanceRef.current = 0;
                    pinchStartZoomRef.current = currentZoomRef.current;
                    if (e.touches.length === 0) {
                        setTimeout(() => {
                            suppressSwipeRef.current = false;
                        }, 0);
                    }
                }
                return;
            }

            if (e.changedTouches.length !== 1) {
                return;
            }

            const touchEndX = e.changedTouches[0].clientX;
            const touchEndY = e.changedTouches[0].clientY;
            const now = performance.now();
            const deltaX = touchEndX - touchStartX;
            const deltaY = touchEndY - touchStartY;

            const absDeltaX = Math.abs(deltaX);
            const absDeltaY = Math.abs(deltaY);
            const isTap = absDeltaX <= TAP_MOVE_THRESHOLD
                && absDeltaY <= TAP_MOVE_THRESHOLD
                && (now - touchStartTime) <= TAP_DURATION_THRESHOLD;

            if (isTap) {
                const previousTap = lastTapRef.current;
                if (inkTool === "none" && previousTap) {
                    const distanceSinceLastTap = Math.hypot(
                        touchEndX - previousTap.x,
                        touchEndY - previousTap.y,
                    );
                    if ((now - previousTap.time) <= DOUBLE_TAP_MAX_DELAY
                        && distanceSinceLastTap <= DOUBLE_TAP_MAX_DISTANCE) {
                        const targetZoom = currentZoomRef.current === 100
                            ? previousNonDefaultZoomRef.current || 130
                            : 100;
                        notifyStageTransformStart();
                        emitZoom(targetZoom, toFocalPoint(touchEndX, touchEndY));
                        suppressSwipeRef.current = true;
                        lastTapRef.current = null;
                        e.preventDefault();
                        setTimeout(() => {
                            suppressSwipeRef.current = false;
                        }, 0);
                        return;
                    }
                }

                lastTapRef.current = { time: now, x: touchEndX, y: touchEndY };
            } else {
                lastTapRef.current = null;
            }

            if (suppressSwipeRef.current || settings.flow === "scroll") {
                suppressSwipeRef.current = false;
                return;
            }

            const currentSelection = getSelection();
            if (currentSelection?.text?.trim()) {
                suppressSwipeRef.current = false;
                return;
            }

            if (absDeltaX > absDeltaY && absDeltaX > SWIPE_THRESHOLD) {
                e.preventDefault();
                if (deltaX > 0) {
                    showNavFeedback('prev');
                    prev();
                } else {
                    showNavFeedback('next');
                    next();
                }
            }

            suppressSwipeRef.current = false;
        };

        const handleTouchCancel = (e: TouchEvent) => {
            if (isReflowSurfaceActive()) return;
            if (isReaderHostTarget(e.target)) return;
            pinchActiveRef.current = false;
            pinchStageNotified = false;
            pinchStartDistanceRef.current = 0;
            suppressSwipeRef.current = false;
            lastTapRef.current = null;
            cancelPendingPinchZoom();
        };

        const seenEvents = new WeakSet<Event>();
        const oncePerEvent = <T extends TouchEvent>(handler: (event: T) => void) => (event: T) => {
            if (seenEvents.has(event)) return;
            seenEvents.add(event);
            handler(event);
        };
        const guardedStart = oncePerEvent(handleTouchStart);
        const guardedMove = oncePerEvent(handleTouchMove);
        const guardedEnd = oncePerEvent(handleTouchEnd);
        const guardedCancel = oncePerEvent(handleTouchCancel);

        const listenerTargets = [container, container.parentElement].filter(
            (target, index, list): target is HTMLElement => Boolean(target) && list.indexOf(target) === index,
        );

        for (const target of listenerTargets) {
            target.addEventListener('touchstart', guardedStart, { passive: true });
            target.addEventListener('touchmove', guardedMove, { passive: false });
            target.addEventListener('touchend', guardedEnd, { passive: false });
            target.addEventListener('touchcancel', guardedCancel, { passive: true });
        }
        
        return () => {
            cancelPendingPinchZoom();
            pinchActiveRef.current = false;
            pinchStageNotified = false;
            pinchStartDistanceRef.current = 0;
            suppressSwipeRef.current = false;
            for (const target of listenerTargets) {
                target.removeEventListener('touchstart', guardedStart);
                target.removeEventListener('touchmove', guardedMove);
                target.removeEventListener('touchend', guardedEnd);
                target.removeEventListener('touchcancel', guardedCancel);
            }
        };
    }, [getEngine, getSelection, inkTool, next, onZoomGestureChange, prev, settings.flow, showNavFeedback]);

    const displayError = error?.message?.replace(/\s+/g, " ").trim();

    return (
        <div className={cn('relative w-full h-full overflow-hidden', className)}>
            
            {isLoading && (
                <PageLoader
                    message="Loading book..."
                    className="absolute inset-0 z-20 bg-[var(--reader-bg)]"
                />
            )}

            {displayError && !isLoading && (
                <div className="absolute inset-0 flex items-center justify-center bg-[var(--color-background)] z-30">
                    <div className="mx-auto w-full max-w-[26rem] min-w-0 flex flex-col items-center gap-4 p-8 text-center">
                        <div className="w-16 h-16 bg-[var(--color-error)]/10 flex items-center justify-center">
                            <svg className="w-8 h-8 text-[color:var(--color-error)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                            </svg>
                        </div>
                        <h3 className="w-full break-words text-balance text-lg text-[color:var(--color-text-primary)]">
                            Failed to load book
                        </h3>
                        <p className="mx-auto w-full max-w-[24rem] break-words text-sm text-[color:var(--color-text-muted)] leading-relaxed">
                            {displayError}
                        </p>
                        <button
                            onClick={() => window.location.reload()}
                            className="ui-btn-primary"
                        >
                            Retry
                        </button>
                    </div>
                </div>
            )}

            <div
                ref={containerRef}
                className={cn(
                    'absolute inset-0 z-0 isolate reader-viewport',
                    settings.flow !== 'scroll' && 'custom-scrollbar',
                )}
                style={{
                    touchAction: settings.flow === 'scroll' ? 'pan-x pan-y pinch-zoom' : 'none',
                    overflow: 'hidden',
                    filter: `brightness(${settings.brightness}%)`,
                }}
            />
            
            {!isLoading && !error && settings.flow !== 'scroll' && (
                <>
                    <button
                        className="absolute inset-y-2 left-2 w-10 md:w-12 lg:w-16 z-20 opacity-0 hover:opacity-100 transition-opacity cursor-w-resize bg-transparent border-0 p-0"
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            showNavFeedback('prev');
                            prev();
                        }}
                        aria-label="Previous page"
                        type="button"
                    />
                    <button
                        className="absolute inset-y-2 right-2 w-10 md:w-12 lg:w-16 z-20 opacity-0 hover:opacity-100 transition-opacity cursor-e-resize bg-transparent border-0 p-0"
                        onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            showNavFeedback('next');
                            next();
                        }}
                        aria-label="Next page"
                        type="button"
                    />
                </>
            )}

            {navDirection && (
                <div
                    className={cn(
                        'absolute inset-y-0 w-16 pointer-events-none z-30 transition-opacity duration-150',
                        navDirection === 'next' ? 'right-0' : 'left-0',
                    )}
                    style={{
                        background: navDirection === 'next'
                            ? 'linear-gradient(to left, var(--color-overlay-subtle), transparent)'
                            : 'linear-gradient(to right, var(--color-overlay-subtle), transparent)'
                    }}
                />
            )}

            {footnote && (
                <FootnotePopover
                    footnote={footnote}
                    onClose={() => setFootnote(null)}
                    onJump={(href) => {
                        void goTo(href);
                    }}
                />
            )}

            <div role="status" aria-live="polite" className="sr-only">
                {pageAnnouncement}
            </div>
        </div>
    );
}));

ReaderViewport.displayName = 'ReaderViewport';

export default ReaderViewport;

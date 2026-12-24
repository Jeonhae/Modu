import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    HIGHLIGHT_COLORS,
    getHighlightSolidColor,
} from "../../../core/lib/design-tokens";
import {
    INK_WIDTH_VALUES,
    getAnnotationPageNumber,
    getInkColor,
    getInkWidthLevel,
    isInkAnnotation,
    isSupportedInkPayload,
} from "../../../core/lib/ink-annotation";
import { cn } from "../../../core/lib/utils";
import type { Annotation, HighlightColor, InkPagePayload } from "../../../core/types";
import { viewRotation } from "../engines/pdf-rotation";
import {
    annotationCursorToolForPdfMode,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";
import { quantize, simplifyStroke } from "../lib/ink-stroke";
import {
    canonicalPointToDisplay,
    clampCanonicalPoint,
    displayPointToCanonical,
    parseLegacyPdfDrawingPoints,
    rotatedViewportSize,
    type PageSize,
    type ViewportSize,
} from "../lib/pdf-ink-coordinates";

interface Point {
    x: number;
    y: number;
}

interface TextNoteEditorState {
    annotationId?: string;
    x: number;
    y: number;
    value: string;
}

interface PDFAnnotationLayerProps {
    pageNumber: number;
    annotations: Annotation[];
    mode: "none" | "highlight" | "pen" | "text" | "erase";
    scale: number;
    /** Viewer rotation in degrees; combined with the intrinsic PDF page rotation. */
    rotation?: number;
    /** Intrinsic PDF /Rotate for this page in degrees. */
    pageRotate?: number;
    /** Unrotated page width in layer-local units (CSS px at zoom 1, rotation 0). */
    pageWidth?: number;
    /** Unrotated page height in layer-local units (CSS px at zoom 1, rotation 0). */
    pageHeight?: number;
    highlightColor: HighlightColor;
    penColor: HighlightColor;
    penWidth: number;
    onAnnotationAdd: (annotation: Partial<Annotation>) => void;
    onAnnotationChange?: (annotation: Annotation) => void;
    onAnnotationRemove: (id: string) => void;
}

function setPointerCaptureSafe(element: Element | null | undefined, pointerId: number): void {
    if (!element || typeof element.setPointerCapture !== "function") {
        return;
    }
    try {
        element.setPointerCapture(pointerId);
    } catch {
        // Synthetic events / detached elements can reject capture.
    }
}

function releasePointerCaptureSafe(element: Element | null | undefined, pointerId: number | null): void {
    if (!element || pointerId === null || typeof element.releasePointerCapture !== "function") {
        return;
    }
    try {
        element.releasePointerCapture(pointerId);
    } catch {
        // Capture may already have been released by the browser.
    }
}

function buildSvgPathData(points: Point[]): string {
    return points
        .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
        .join(" ");
}

/**
 * Canonical page ink is only renderable with a complete stroke (at least two
 * points). Incomplete/malformed supported payloads fall back to legacy
 * drawingData when present instead of silently hiding the legacy stroke.
 */
function getRenderablePageInk(annotation: Annotation): InkPagePayload | null {
    const ink = annotation.ink;
    if (ink === undefined || !isSupportedInkPayload(ink) || ink.kind !== "page" || ink.points.length < 2) {
        return null;
    }
    return ink;
}

const PDF_HIGHLIGHT_COLORS: Record<HighlightColor, string> = HIGHLIGHT_COLORS;

function getAnnotationRects(annotation: Annotation): Array<{ x: number; y: number; width: number; height: number }> {
    if (annotation.rects && annotation.rects.length > 0) {
        return annotation.rects;
    }
    if (annotation.rect) {
        return [annotation.rect];
    }
    return [];
}

function getHighlightFill(color?: HighlightColor): string {
    const key = color || "yellow";
    return PDF_HIGHLIGHT_COLORS[key] || PDF_HIGHLIGHT_COLORS.yellow;
}

function pointInRect(point: Point, rect: { x: number; y: number; width: number; height: number }, padding: number): boolean {
    return (
        point.x >= rect.x - padding
        && point.y >= rect.y - padding
        && point.x <= rect.x + rect.width + padding
        && point.y <= rect.y + rect.height + padding
    );
}

function pointToSegmentDistance(point: Point, start: Point, end: Point): number {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (dx === 0 && dy === 0) {
        return Math.hypot(point.x - start.x, point.y - start.y);
    }

    const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy);
    const t = Math.max(0, Math.min(1, projection));
    const closestX = start.x + t * dx;
    const closestY = start.y + t * dy;
    return Math.hypot(point.x - closestX, point.y - closestY);
}

function isPointNearPolyline(point: Point, points: Point[], tolerance: number): boolean {
    if (points.length < 2) {
        return false;
    }
    for (let i = 1; i < points.length; i += 1) {
        if (pointToSegmentDistance(point, points[i - 1], points[i]) <= tolerance) {
            return true;
        }
    }
    return false;
}

export function PDFAnnotationLayer({
    pageNumber,
    annotations,
    mode,
    scale,
    rotation = 0,
    pageRotate = 0,
    pageWidth,
    pageHeight,
    highlightColor,
    penColor,
    penWidth,
    onAnnotationAdd,
    onAnnotationChange,
    onAnnotationRemove,
}: PDFAnnotationLayerProps) {
    const layerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const activePointerIdRef = useRef<number | null>(null);
    const eraserPointerIdRef = useRef<number | null>(null);
    const currentPathRef = useRef<Point[]>([]);
    const highlightDedupRef = useRef<string>("");
    const textEditorRef = useRef<HTMLTextAreaElement>(null);
    const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
    const [textNoteEditor, setTextNoteEditor] = useState<TextNoteEditorState | null>(null);
    const textNoteEditorFocusKey = textNoteEditor
        ? `${textNoteEditor.annotationId || "new"}:${textNoteEditor.x.toFixed(2)}:${textNoteEditor.y.toFixed(2)}`
        : null;

    const effectiveRotation = viewRotation({ rotate: pageRotate }, rotation);
    const pageSize = useMemo<PageSize>(() => {
        if (
            pageWidth !== undefined
            && pageHeight !== undefined
            && Number.isFinite(pageWidth)
            && Number.isFinite(pageHeight)
            && pageWidth > 0
            && pageHeight > 0
        ) {
            return { width: pageWidth, height: pageHeight };
        }
        const localWidth = Math.max(1, canvasSize.width / Math.max(scale, 0.01));
        const localHeight = Math.max(1, canvasSize.height / Math.max(scale, 0.01));
        const swap = effectiveRotation === 90 || effectiveRotation === 270;
        return swap
            ? { width: localHeight, height: localWidth }
            : { width: localWidth, height: localHeight };
    }, [canvasSize.height, canvasSize.width, effectiveRotation, pageHeight, pageWidth, scale]);
    const pageViewport = useMemo<ViewportSize>(
        () => rotatedViewportSize(pageSize, effectiveRotation),
        [effectiveRotation, pageSize],
    );

    const pageAnnotations = useMemo(
        () => annotations.filter((annotation) => getAnnotationPageNumber(annotation) === pageNumber),
        [annotations, pageNumber],
    );

    const syncCanvasSize = useCallback(() => {
        const layerNode = layerRef.current;
        if (!layerNode) {
            return;
        }
        const width = Math.max(1, Math.round(layerNode.clientWidth));
        const height = Math.max(1, Math.round(layerNode.clientHeight));
        setCanvasSize((currentSize) => {
            if (currentSize.width === width && currentSize.height === height) {
                return currentSize;
            }
            return { width, height };
        });
    }, []);

    useEffect(() => {
        syncCanvasSize();

        const layerNode = layerRef.current;
        if (!layerNode) {
            return;
        }
        if (typeof ResizeObserver === "undefined") {
            window.addEventListener("resize", syncCanvasSize);
            return () => {
                window.removeEventListener("resize", syncCanvasSize);
            };
        }

        const resizeObserver = new ResizeObserver(() => {
            syncCanvasSize();
        });
        resizeObserver.observe(layerNode);

        return () => {
            resizeObserver.disconnect();
        };
    }, [syncCanvasSize]);

    useEffect(() => {
        if (!textNoteEditorFocusKey) {
            return;
        }
        const frame = window.requestAnimationFrame(() => {
            textEditorRef.current?.focus();
        });
        return () => {
            window.cancelAnimationFrame(frame);
        };
    }, [textNoteEditorFocusKey]);

    useEffect(() => {
        if (mode !== "text") {
            setTextNoteEditor(null);
        }
    }, [mode]);

    // Drawing modes own pointer input and must not begin a text selection or
    // drag from the PDF layer; non-drawing modes keep normal selection intact.
    useEffect(() => {
        if (mode !== "pen" && mode !== "erase") {
            return;
        }
        const layerNode = layerRef.current;
        if (!layerNode) {
            return;
        }
        const suppressSelection = (event: Event) => {
            event.preventDefault();
        };
        layerNode.addEventListener("selectstart", suppressSelection);
        layerNode.addEventListener("dragstart", suppressSelection);
        return () => {
            layerNode.removeEventListener("selectstart", suppressSelection);
            layerNode.removeEventListener("dragstart", suppressSelection);
        };
    }, [mode]);

    const clearTempCanvas = useCallback(() => {
        const context = canvasRef.current?.getContext("2d");
        if (!context) {
            return;
        }
        context.clearRect(0, 0, context.canvas.width, context.canvas.height);
        context.beginPath();
    }, []);

    const getLocalPoint = useCallback((event: React.PointerEvent<HTMLElement>): Point | null => {
        const layerNode = layerRef.current;
        if (!layerNode || scale <= 0) {
            return null;
        }
        const rect = layerNode.getBoundingClientRect();
        return {
            x: (event.clientX - rect.left) / scale,
            y: (event.clientY - rect.top) / scale,
        };
    }, [scale]);

    const cancelDrawing = useCallback(() => {
        const pointerId = activePointerIdRef.current;
        if (pointerId === null && currentPathRef.current.length === 0) {
            return;
        }
        activePointerIdRef.current = null;
        currentPathRef.current = [];
        releasePointerCaptureSafe(layerRef.current, pointerId);
        clearTempCanvas();
    }, [clearTempCanvas]);

    const startDrawing = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current !== null || eraserPointerIdRef.current !== null) {
            return;
        }
        const localPoint = getLocalPoint(event);
        if (!localPoint) {
            return;
        }

        activePointerIdRef.current = event.pointerId;
        setPointerCaptureSafe(event.currentTarget, event.pointerId);
        currentPathRef.current = [localPoint];

        const context = canvasRef.current?.getContext("2d");
        if (!context) {
            return;
        }
        context.clearRect(0, 0, context.canvas.width, context.canvas.height);
        context.beginPath();
        context.moveTo(localPoint.x * scale, localPoint.y * scale);
    }, [getLocalPoint, scale]);

    const continueDrawing = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current === null || activePointerIdRef.current !== event.pointerId) {
            return;
        }
        const localPoint = getLocalPoint(event);
        if (!localPoint) {
            return;
        }

        currentPathRef.current.push(localPoint);
        const context = canvasRef.current?.getContext("2d");
        if (!context) {
            return;
        }
        context.lineWidth = penWidth * scale;
        context.lineCap = "round";
        context.lineJoin = "round";
        context.strokeStyle = getHighlightSolidColor(penColor);
        context.lineTo(localPoint.x * scale, localPoint.y * scale);
        context.stroke();
    }, [getLocalPoint, penColor, penWidth, scale]);

    const finishDrawing = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (activePointerIdRef.current === null || activePointerIdRef.current !== event.pointerId) {
            return;
        }
        const path = currentPathRef.current;
        activePointerIdRef.current = null;
        currentPathRef.current = [];
        releasePointerCaptureSafe(event.currentTarget, event.pointerId);
        clearTempCanvas();

        if (path.length <= 1 || !(scale > 0)) {
            return;
        }

        // Pointer points are layer-local (CSS px at zoom 1); process them in
        // displayed CSS pixels so the 2 px minimum and 0.75 px simplification
        // tolerance stay screen-scale independent, then persist quantized
        // layer-local legacy points alongside canonical page ink.
        const displayPoints = path.map((point) => ({
            x: point.x * scale,
            y: point.y * scale,
        }));
        const simplifiedDisplayPoints = simplifyStroke(displayPoints);
        if (simplifiedDisplayPoints.length < 2) {
            return;
        }
        const localPoints = simplifiedDisplayPoints.map((point) => ({
            x: quantize(point.x / scale),
            y: quantize(point.y / scale),
        }));
        const canonicalPoints = localPoints.map((point) => (
            clampCanonicalPoint(displayPointToCanonical(point, pageViewport, effectiveRotation))
        ));
        if (canonicalPoints.length < 2) {
            return;
        }

        const widthLevel = getInkWidthLevel({ strokeWidth: penWidth });
        onAnnotationAdd({
            type: "note",
            pdfAnnotationType: "drawing",
            drawingData: JSON.stringify(localPoints),
            ink: {
                version: 1,
                kind: "page",
                color: penColor,
                widthLevel,
                pageNumber,
                points: canonicalPoints,
            },
            pageNumber,
            location: `pdf:page:${pageNumber}`,
            selectedText: "Freehand annotation",
            color: penColor,
            strokeWidth: penWidth,
        });
    }, [
        clearTempCanvas,
        effectiveRotation,
        onAnnotationAdd,
        pageNumber,
        pageViewport,
        penColor,
        penWidth,
        scale,
    ]);

    const releaseEraserPointer = useCallback((target: Element | null | undefined) => {
        const pointerId = eraserPointerIdRef.current;
        if (pointerId === null) {
            return;
        }
        eraserPointerIdRef.current = null;
        releasePointerCaptureSafe(target ?? layerRef.current, pointerId);
    }, []);

    const canonicalPageToDisplayPoints = useCallback((points: Array<{ x: number; y: number }>): Point[] => (
        points.map((point) => canonicalPointToDisplay(point, pageViewport, effectiveRotation))
    ), [effectiveRotation, pageViewport]);

    // Mode/rotation/layout changes discard any unfinished stroke or eraser drag.
    useEffect(() => {
        if (activePointerIdRef.current !== null) {
            cancelDrawing();
        }
        if (eraserPointerIdRef.current !== null) {
            releasePointerCaptureSafe(layerRef.current, eraserPointerIdRef.current);
            eraserPointerIdRef.current = null;
        }
    }, [cancelDrawing, effectiveRotation, mode, pageHeight, pageNumber, pageWidth, scale]);

    // Losing window focus mid-stroke must discard the unfinished preview too.
    useEffect(() => {
        const handleWindowBlur = () => {
            if (activePointerIdRef.current !== null) {
                cancelDrawing();
            }
            if (eraserPointerIdRef.current !== null) {
                releasePointerCaptureSafe(layerRef.current, eraserPointerIdRef.current);
                eraserPointerIdRef.current = null;
            }
        };
        window.addEventListener("blur", handleWindowBlur);
        return () => {
            window.removeEventListener("blur", handleWindowBlur);
        };
    }, [cancelDrawing]);

    const openTextNoteEditor = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        const localPoint = getLocalPoint(event);
        if (!localPoint) {
            return;
        }
        setTextNoteEditor({
            x: localPoint.x,
            y: localPoint.y,
            value: "",
        });
    }, [getLocalPoint]);

    const openExistingTextNoteEditor = useCallback((annotation: Annotation) => {
        if (!annotation.rect) {
            return;
        }
        setTextNoteEditor({
            annotationId: annotation.id,
            x: annotation.rect.x,
            y: annotation.rect.y,
            value: annotation.textNoteContent || annotation.noteContent || "",
        });
    }, []);

    const saveTextNoteEditor = useCallback(() => {
        if (!textNoteEditor) {
            return;
        }

        const trimmedText = textNoteEditor.value.trim();
        const existingAnnotation = textNoteEditor.annotationId
            ? pageAnnotations.find((annotation) => annotation.id === textNoteEditor.annotationId)
            : undefined;

        if (!trimmedText) {
            if (existingAnnotation) {
                onAnnotationRemove(existingAnnotation.id);
            }
            setTextNoteEditor(null);
            return;
        }

        const baseRect = existingAnnotation?.rect || {
            x: textNoteEditor.x,
            y: textNoteEditor.y,
            width: 18 / Math.max(scale, 0.01),
            height: 18 / Math.max(scale, 0.01),
        };

        if (existingAnnotation) {
            const updatedAnnotation: Annotation = {
                ...existingAnnotation,
                textNoteContent: trimmedText,
                noteContent: trimmedText,
                selectedText: trimmedText,
                color: existingAnnotation.color || penColor,
                rect: baseRect,
                updatedAt: new Date(),
            };
            if (onAnnotationChange) {
                onAnnotationChange(updatedAnnotation);
            } else {
                onAnnotationAdd(updatedAnnotation);
            }
        } else {
            onAnnotationAdd({
                type: "note",
                pdfAnnotationType: "textNote",
                textNoteContent: trimmedText,
                noteContent: trimmedText,
                selectedText: trimmedText,
                pageNumber,
                location: `pdf:page:${pageNumber}`,
                color: penColor,
                rect: baseRect,
            });
        }

        setTextNoteEditor(null);
    }, [
        onAnnotationAdd,
        onAnnotationChange,
        onAnnotationRemove,
        pageAnnotations,
        pageNumber,
        penColor,
        scale,
        textNoteEditor,
    ]);

    const eraseAnnotationAtPoint = useCallback((point: Point) => {
        const padding = 4 / Math.max(scale, 0.01);

        for (let index = pageAnnotations.length - 1; index >= 0; index -= 1) {
            const annotation = pageAnnotations[index];

            if (annotation.pdfAnnotationType === "highlight" || annotation.type === "highlight") {
                const rects = getAnnotationRects(annotation);
                const hasHit = rects.some((rect) => pointInRect(point, rect, padding));
                if (hasHit) {
                    onAnnotationRemove(annotation.id);
                    return;
                }
            }

            const pageInk = getRenderablePageInk(annotation);
            if (pageInk) {
                const displayPoints = canonicalPageToDisplayPoints(pageInk.points);
                const strokeWidth = INK_WIDTH_VALUES[pageInk.widthLevel];
                const tolerance = Math.max(strokeWidth + 4, 8 / Math.max(scale, 0.01));
                if (isPointNearPolyline(point, displayPoints, tolerance)) {
                    onAnnotationRemove(annotation.id);
                    return;
                }
                continue;
            }

            if (annotation.pdfAnnotationType === "drawing") {
                const points = parseLegacyPdfDrawingPoints(annotation.drawingData);
                if (points.length >= 2) {
                    const strokeWidth = annotation.strokeWidth ?? 2;
                    const tolerance = Math.max(strokeWidth + 4, 8 / Math.max(scale, 0.01));
                    if (isPointNearPolyline(point, points, tolerance)) {
                        onAnnotationRemove(annotation.id);
                        return;
                    }
                }
                continue;
            }

            if (
                !isInkAnnotation(annotation)
                && (annotation.pdfAnnotationType === "textNote" || annotation.type === "note")
            ) {
                if (annotation.rect) {
                    const iconSize = Math.max(14, 18 * Math.min(1.3, Math.max(0.8, scale))) / Math.max(scale, 0.01);
                    const noteRect = {
                        x: annotation.rect.x,
                        y: annotation.rect.y,
                        width: Math.max(annotation.rect.width, iconSize),
                        height: Math.max(annotation.rect.height, iconSize),
                    };
                    if (pointInRect(point, noteRect, padding + 2)) {
                        onAnnotationRemove(annotation.id);
                        return;
                    }
                }
            }
        }
    }, [canonicalPageToDisplayPoints, onAnnotationRemove, pageAnnotations, scale]);

    const captureHighlightFromSelection = useCallback(() => {
        if (mode !== "highlight") {
            return;
        }
        const layerNode = layerRef.current;
        if (!layerNode || scale <= 0) {
            return;
        }
        const textLayerNode = layerNode.parentElement?.querySelector<HTMLDivElement>(".textLayer");
        if (!textLayerNode) {
            return;
        }

        const selection = document.getSelection();
        if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
            return;
        }

        const range = selection.getRangeAt(0);
        try {
            if (!range.intersectsNode(textLayerNode)) {
                return;
            }
        } catch {
            return;
        }

        let pageRange: Range;
        try {
            const nodeRange = document.createRange();
            nodeRange.selectNodeContents(textLayerNode);

            const startCmp = range.compareBoundaryPoints(Range.START_TO_START, nodeRange);
            const startContainer = startCmp < 0 ? nodeRange.startContainer : range.startContainer;
            const startOffset = startCmp < 0 ? nodeRange.startOffset : range.startOffset;

            const endCmp = range.compareBoundaryPoints(Range.END_TO_END, nodeRange);
            const endContainer = endCmp > 0 ? nodeRange.endContainer : range.endContainer;
            const endOffset = endCmp > 0 ? nodeRange.endOffset : range.endOffset;

            pageRange = document.createRange();
            pageRange.setStart(startContainer, startOffset);
            pageRange.setEnd(endContainer, endOffset);
        } catch {
            pageRange = range;
        }

        const selectedText = pageRange.toString().trim();
        if (!selectedText) {
            return;
        }

        const layerRect = layerNode.getBoundingClientRect();
        const EPSILON = 2;
        const rects = Array.from(pageRange.getClientRects())
            .filter((rect) => (
                rect.bottom >= layerRect.top - EPSILON &&
                rect.top <= layerRect.bottom + EPSILON &&
                rect.right >= layerRect.left - EPSILON &&
                rect.left <= layerRect.right + EPSILON
            ))
            .map((rect) => ({
                x: (rect.left - layerRect.left) / scale,
                y: (rect.top - layerRect.top) / scale,
                width: rect.width / scale,
                height: rect.height / scale,
            }))
            .filter((rect) => rect.width > 1 / scale && rect.height > 1 / scale);

        if (rects.length === 0) {
            return;
        }

        const firstRect = rects[0];
        const dedupKey = `${selectedText.slice(0, 80)}:${firstRect.x.toFixed(2)}:${firstRect.y.toFixed(2)}:${rects.length}`;
        if (highlightDedupRef.current === dedupKey) {
            return;
        }
        highlightDedupRef.current = dedupKey;
        window.setTimeout(() => {
            if (highlightDedupRef.current === dedupKey) {
                highlightDedupRef.current = "";
            }
        }, 250);

        onAnnotationAdd({
            type: "highlight",
            pdfAnnotationType: "highlight",
            pageNumber,
            location: `pdf:page:${pageNumber}`,
            selectedText,
            color: highlightColor,
            rects,
        });

        // Defer clearing selection so adjacent pages can capture their portion of a cross-page selection
        window.setTimeout(() => {
            const currentSel = window.getSelection();
            if (currentSel && !currentSel.isCollapsed) {
                currentSel.removeAllRanges();
            }
        }, 80);
    }, [highlightColor, mode, onAnnotationAdd, pageNumber, scale]);

    useEffect(() => {
        if (mode !== "highlight") {
            return;
        }

        const scheduleHighlightCapture = () => {
            window.requestAnimationFrame(() => {
                captureHighlightFromSelection();
            });
        };

        document.addEventListener("pointerup", scheduleHighlightCapture, true);
        document.addEventListener("keyup", scheduleHighlightCapture, true);

        return () => {
            document.removeEventListener("pointerup", scheduleHighlightCapture, true);
            document.removeEventListener("keyup", scheduleHighlightCapture, true);
        };
    }, [captureHighlightFromSelection, mode]);

    const handleLayerPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (mode === "pen" || mode === "erase") {
            // Suppress right-click / pen-barrel / non-primary pointer actions
            // and never start a stroke from them.
            event.preventDefault();
            event.stopPropagation();
            if (event.button !== 0) {
                return;
            }
            if (mode === "pen") {
                startDrawing(event);
                return;
            }
            if (eraserPointerIdRef.current !== null || activePointerIdRef.current !== null) {
                return;
            }
            const localPoint = getLocalPoint(event);
            if (!localPoint) {
                return;
            }
            eraserPointerIdRef.current = event.pointerId;
            setPointerCaptureSafe(event.currentTarget, event.pointerId);
            eraseAnnotationAtPoint(localPoint);
            return;
        }

        if (event.button !== 0) {
            return;
        }

        if (mode === "text") {
            event.preventDefault();
            event.stopPropagation();
            openTextNoteEditor(event);
        }
    }, [eraseAnnotationAtPoint, getLocalPoint, mode, openTextNoteEditor, startDrawing]);

    const handleLayerContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
        if (mode !== "pen" && mode !== "erase") {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
    }, [mode]);

    const handleLayerDragStart = useCallback((event: React.DragEvent<HTMLDivElement>) => {
        if (mode !== "pen" && mode !== "erase") {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
    }, [mode]);

    const handleLayerPointerMove = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (mode === "pen") {
            event.preventDefault();
            event.stopPropagation();
            continueDrawing(event);
            return;
        }

        if (mode === "erase") {
            if (eraserPointerIdRef.current === null || eraserPointerIdRef.current !== event.pointerId) {
                return;
            }
            if ((event.buttons & 1) !== 1) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            const localPoint = getLocalPoint(event);
            if (!localPoint) {
                return;
            }
            eraseAnnotationAtPoint(localPoint);
        }
    }, [continueDrawing, eraseAnnotationAtPoint, getLocalPoint, mode]);

    const handleLayerPointerUp = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (mode === "pen") {
            event.preventDefault();
            event.stopPropagation();
            finishDrawing(event);
            return;
        }
        if (mode === "erase") {
            event.preventDefault();
            event.stopPropagation();
            if (eraserPointerIdRef.current === event.pointerId) {
                releaseEraserPointer(event.currentTarget);
            }
        }
    }, [finishDrawing, mode, releaseEraserPointer]);

    const handleLayerPointerCancel = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (mode === "pen") {
            if (activePointerIdRef.current === null || activePointerIdRef.current !== event.pointerId) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            cancelDrawing();
            return;
        }
        if (mode === "erase") {
            if (eraserPointerIdRef.current !== event.pointerId) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            releaseEraserPointer(event.currentTarget);
        }
    }, [cancelDrawing, mode, releaseEraserPointer]);

    const handleLayerPointerLeave = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (
            mode !== "pen"
            || activePointerIdRef.current === null
            || activePointerIdRef.current !== event.pointerId
        ) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        cancelDrawing();
    }, [cancelDrawing, mode]);

    const handleLayerLostPointerCapture = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
        if (mode === "pen") {
            if (activePointerIdRef.current === null || activePointerIdRef.current !== event.pointerId) {
                return;
            }
            cancelDrawing();
            return;
        }
        if (mode === "erase" && eraserPointerIdRef.current === event.pointerId) {
            eraserPointerIdRef.current = null;
        }
    }, [cancelDrawing, mode]);

    const noteEditorPosition = useMemo(() => {
        if (!textNoteEditor) {
            return null;
        }

        const editorWidth = Math.min(300, Math.max(190, Math.round(canvasSize.width * 0.28)));
        const editorHeight = 132;
        const margin = 8;
        const desiredLeft = (textNoteEditor.x * scale) + 14;
        const desiredTop = (textNoteEditor.y * scale) + 18;
        const maxLeft = Math.max(margin, canvasSize.width - editorWidth - margin);
        const maxTop = Math.max(margin, canvasSize.height - editorHeight - margin);

        return {
            left: Math.min(Math.max(margin, desiredLeft), maxLeft),
            top: Math.min(Math.max(margin, desiredTop), maxTop),
            width: editorWidth,
        };
    }, [canvasSize.height, canvasSize.width, scale, textNoteEditor]);

    const toolCursor = mode === "pen" || mode === "text" || mode === "erase"
        ? annotationCursorToolForPdfMode(mode)
        : null;
    const toolCursorCss = toolCursor ? annotationToolCursorCss(toolCursor) : undefined;

    return (
        <div
            ref={layerRef}
            className={cn(
                "absolute inset-0 z-20",
                (mode === "pen" || mode === "text" || mode === "erase") && "touch-none",
                (mode === "pen" || mode === "erase") && "select-none",
                (mode === "none" || mode === "highlight") && "pointer-events-none",
            )}
            style={toolCursorCss ? { cursor: toolCursorCss } : undefined}
            onContextMenu={handleLayerContextMenu}
            onDragStart={handleLayerDragStart}
            onPointerDown={handleLayerPointerDown}
            onPointerMove={handleLayerPointerMove}
            onPointerUp={handleLayerPointerUp}
            onPointerCancel={handleLayerPointerCancel}
            onPointerLeave={handleLayerPointerLeave}
            onLostPointerCapture={handleLayerLostPointerCapture}
        >
            <canvas
                ref={canvasRef}
                className={cn(
                    "absolute inset-0 w-full h-full pointer-events-none",
                    mode === "pen" ? "opacity-100" : "opacity-0",
                )}
                width={canvasSize.width}
                height={canvasSize.height}
            />

            {pageAnnotations.map((annotation) => {
                const pageInk = getRenderablePageInk(annotation);
                if (pageInk) {
                    const displayPoints = pageInk.points.map((point) => {
                        const localPoint = canonicalPointToDisplay(
                            point,
                            pageViewport,
                            effectiveRotation,
                        );
                        return {
                            x: localPoint.x * scale,
                            y: localPoint.y * scale,
                        };
                    });
                    const pathData = buildSvgPathData(displayPoints);
                    const strokeWidth = INK_WIDTH_VALUES[getInkWidthLevel(annotation)] * scale;
                    const strokeColor = getHighlightSolidColor(getInkColor(annotation));

                    return (
                        <svg key={annotation.id} className="absolute inset-0 w-full h-full pointer-events-none">
                            <path
                                d={pathData}
                                stroke={strokeColor}
                                strokeWidth={strokeWidth}
                                fill="none"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                pointerEvents="none"
                            />
                        </svg>
                    );
                }

                if (annotation.pdfAnnotationType === "highlight") {
                    const rects = getAnnotationRects(annotation);
                    return rects.map((rect, index) => (
                        <div
                            key={`${annotation.id}-${index}`}
                            title={annotation.selectedText || "Highlight"}
                            className="absolute pointer-events-none"
                            style={{
                                left: `${rect.x * scale}px`,
                                top: `${(rect.y + Math.min(rect.height * 0.16, 1.4 / Math.max(scale, 0.01))) * scale}px`,
                                width: `${rect.width * scale}px`,
                                height: `${Math.max(
                                    (rect.height - (Math.min(rect.height * 0.16, 1.4 / Math.max(scale, 0.01)) * 2)),
                                    1 / Math.max(scale, 0.01),
                                ) * scale}px`,
                                backgroundColor: getHighlightFill(annotation.color),
                                mixBlendMode: "multiply",
                            }}
                        />
                    ));
                }

                if (annotation.pdfAnnotationType === "drawing" && annotation.drawingData) {
                    const points = parseLegacyPdfDrawingPoints(annotation.drawingData);
                    if (points.length < 2) {
                        return null;
                    }

                    // Legacy drawings were stored in layer-local coordinates and are
                    // rendered best-effort as-is; they were never rotation-corrected.
                    const pathData = buildSvgPathData(points.map((point) => ({
                        x: point.x * scale,
                        y: point.y * scale,
                    })));
                    const strokeWidth = (annotation.strokeWidth ?? 2) * scale;
                    const strokeColor = getHighlightSolidColor(annotation.color || penColor);

                    return (
                        <svg key={annotation.id} className="absolute inset-0 w-full h-full pointer-events-none">
                            <path
                                d={pathData}
                                stroke={strokeColor}
                                strokeWidth={strokeWidth}
                                fill="none"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                pointerEvents="none"
                            />
                        </svg>
                    );
                }

                if (!isInkAnnotation(annotation) && annotation.pdfAnnotationType === "textNote" && annotation.rect) {
                    const noteRect = annotation.rect;
                    const iconSize = Math.max(14, 18 * Math.min(1.3, Math.max(0.8, scale)));
                    const left = noteRect.x * scale;
                    const top = noteRect.y * scale;
                    const noteText = annotation.textNoteContent || annotation.noteContent || "";

                    return (
                        <button
                            key={annotation.id}
                            type="button"
                            title={noteText || "Note"}
                            className="absolute border flex items-center justify-center"
                            style={{
                                left: `${left}px`,
                                top: `${top}px`,
                                width: `${iconSize}px`,
                                height: `${iconSize}px`,
                                backgroundColor: getHighlightSolidColor(annotation.color || penColor),
                                color: "var(--color-text-inverse)",
                                borderColor: "var(--color-overlay-medium)",
                                pointerEvents: mode === "text" ? "auto" : "none",
                                cursor: "pointer",
                            }}
                            onPointerDown={(event) => {
                                event.stopPropagation();
                            }}
                            onClick={() => {
                                if (mode === "text") {
                                    openExistingTextNoteEditor(annotation);
                                }
                            }}
                        >
                            <span className="text-[var(--font-size-4xs)] leading-none">T</span>
                        </button>
                    );
                }

                return null;
            })}

            {textNoteEditor && noteEditorPosition && (
                <div
                    className="absolute border z-30 p-4"
                    style={{
                        left: `${noteEditorPosition.left}px`,
                        top: `${noteEditorPosition.top}px`,
                        width: `${noteEditorPosition.width}px`,
                        backgroundColor: "var(--color-surface)",
                        borderColor: "var(--color-border)",
                        borderRadius: "var(--radius-md, 6px)",
                        cursor: "default",
                    }}
                    onPointerDown={(event) => {
                        event.stopPropagation();
                    }}
                >
                    <textarea
                        ref={textEditorRef}
                        value={textNoteEditor.value}
                        onChange={(event) => {
                            const nextValue = event.target.value;
                            setTextNoteEditor((currentState) => {
                                if (!currentState) {
                                    return currentState;
                                }
                                return {
                                    ...currentState,
                                    value: nextValue,
                                };
                            });
                        }}
                        onKeyDown={(event) => {
                            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                                event.preventDefault();
                                saveTextNoteEditor();
                            }
                            if (event.key === "Escape") {
                                event.preventDefault();
                                setTextNoteEditor(null);
                            }
                        }}
                        className="w-full min-h-[var(--layout-annotation-editor-min-height)] resize-none border text-xs p-2.5 focus:outline-none focus:border-[var(--color-accent)] transition-colors"
                        placeholder="Write a note..."
                        style={{
                            color: "var(--color-text-primary)",
                            backgroundColor: "var(--color-background)",
                            borderColor: "var(--color-border)",
                            borderRadius: "var(--radius-sm, 4px)",
                            cursor: "text",
                        }}
                    />
                    <div className="mt-3 flex items-center justify-end gap-2">
                        <button
                            type="button"
                            className="px-3 py-1.5 text-[11px] border border-[var(--color-border)] hover:bg-[var(--color-surface-muted)] transition-colors"
                            style={{
                                color: "var(--color-text-secondary)",
                                borderRadius: "var(--radius-sm, 4px)",
                                cursor: "pointer",
                            }}
                            onClick={() => setTextNoteEditor(null)}
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            className="px-3 py-1.5 text-[11px] bg-[var(--color-accent)] text-[var(--color-accent-contrast)] hover:opacity-90 transition-opacity"
                            style={{
                                borderRadius: "var(--radius-sm, 4px)",
                                cursor: "pointer",
                            }}
                            onClick={saveTextNoteEditor}
                        >
                            Save
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}

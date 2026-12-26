import { isInkAnnotation, isSupportedInkPayload, isTextAnnotation } from "../../../core/lib/ink-annotation";
import { getInkLocationTarget } from "../../../core/lib/ink-navigation";
import type { Annotation } from "../../../core/types";
import type { InkHistoryOperation } from "../hooks/useReaderAnnotationController";
import type { InkShortcutAction } from "./ink-keyboard";

export interface ReaderInkMutationHandlers {
    applyAdd: (annotation: Annotation) => void;
    applyRemove: (id: string) => void;
    recordHistory: (operation: InkHistoryOperation) => void;
}

export interface ReflowInkChapterContext {
    chapterTitle?: string;
    chapterIndex?: number;
    articleTitle?: string;
}

function getReflowInkSectionIndex(annotation: Annotation): number | null {
    const ink = annotation.ink;
    if (!ink || !isSupportedInkPayload(ink) || ink.kind !== "reflow") return null;
    return ink.sectionIndex;
}

/**
 * Attach chapter/page location metadata to a newly created reflowable ink
 * annotation so the Ink tab never shows a generic fallback for real strokes.
 * Comic/PDF page ink and malformed payloads are returned unchanged.
 */
export function enrichReflowInkAnnotation(
    annotation: Annotation,
    context: ReflowInkChapterContext = {},
): Annotation {
    const sectionIndex = getReflowInkSectionIndex(annotation);
    if (sectionIndex === null) return annotation;
    const title = annotation.chapterTitle?.trim()
        || context.chapterTitle?.trim()
        || context.articleTitle?.trim()
        || `Section ${sectionIndex + 1}`;
    const contextChapterIndex = typeof context.chapterIndex === "number"
        && Number.isFinite(context.chapterIndex)
        ? context.chapterIndex
        : undefined;
    const chapterIndex = annotation.chapterIndex ?? contextChapterIndex ?? sectionIndex;
    if (annotation.chapterTitle === title && annotation.chapterIndex === chapterIndex) {
        return annotation;
    }
    return {
        ...annotation,
        chapterTitle: title,
        chapterIndex,
    };
}

/**
 * Reader-level reflow ink mutation handlers. Extracted so the exact history
 * ordering used by Reader.tsx is directly testable.
 */
export function applyReaderReflowInkAdd(
    annotation: Annotation,
    handlers: ReaderInkMutationHandlers,
    chapterContext?: ReflowInkChapterContext,
): void {
    const next = chapterContext
        ? enrichReflowInkAnnotation(annotation, chapterContext)
        : annotation;
    handlers.applyAdd(next);
    handlers.recordHistory({ kind: "add", annotation: next });
}

export function applyReaderReflowInkRemove(
    annotation: Annotation,
    handlers: ReaderInkMutationHandlers,
): void {
    handlers.recordHistory({ kind: "remove", annotation });
    handlers.applyRemove(annotation.id);
}

export interface ReaderReflowHighlightRemoveHandlers {
    removeAnnotation: (id: string) => void;
    removeLocalAnnotation: (id: string) => void;
    clearLastCreatedHighlight: () => void;
    closeNoteEditor: () => void;
    closeHighlightPopover: (options: { clearSelection?: boolean }) => void;
}

export interface ApplyReaderReflowHighlightRemoveInput {
    removed: readonly Annotation[];
    snapshot: readonly Annotation[];
    editingHighlightId: string | null;
    activeAnnotationId: string | null;
    lastCreatedHighlightId: string | null;
    handlers: ReaderReflowHighlightRemoveHandlers;
}

/**
 * Reader-level cleanup for a reflow Eraser highlight-removal batch. Sweeps
 * every present text record from one store snapshot at the removed ids and
 * exact locations, skips store-absent/non-text ids, and closes only matching
 * highlight UI without clearing the current engine selection. Text cleanup
 * never records ink history or calls engine/search/bookmark helpers.
 */
export function applyReaderReflowHighlightRemove({
    removed,
    snapshot,
    editingHighlightId,
    activeAnnotationId,
    lastCreatedHighlightId,
    handlers,
}: ApplyReaderReflowHighlightRemoveInput): void {
    if (removed.length === 0) return;

    const candidateIds = new Set<string>();
    const removedLocations = new Set<string>();
    for (const annotation of removed) {
        candidateIds.add(annotation.id);
        if (typeof annotation.location === "string") {
            removedLocations.add(annotation.location);
        }
    }

    const snapshotById = new Map<string, Annotation>();
    for (const annotation of snapshot) {
        snapshotById.set(annotation.id, annotation);
    }
    for (const annotation of snapshot) {
        if (isTextAnnotation(annotation) && removedLocations.has(annotation.location)) {
            candidateIds.add(annotation.id);
        }
    }

    const presentTextIds: string[] = [];
    for (const id of candidateIds) {
        const record = snapshotById.get(id);
        if (!record || !isTextAnnotation(record)) continue;
        presentTextIds.push(id);
    }
    if (presentTextIds.length === 0) return;

    let closeNoteEditorNeeded = false;
    let closePopoverNeeded = false;
    for (const id of presentTextIds) {
        handlers.removeAnnotation(id);
        handlers.removeLocalAnnotation(id);
        if (lastCreatedHighlightId === id) {
            handlers.clearLastCreatedHighlight();
        }
        if (editingHighlightId === id) {
            closeNoteEditorNeeded = true;
            closePopoverNeeded = true;
        } else if (activeAnnotationId === id) {
            closePopoverNeeded = true;
        }
    }

    if (closeNoteEditorNeeded) handlers.closeNoteEditor();
    if (closePopoverNeeded) handlers.closeHighlightPopover({ clearSelection: false });
}

export interface ReaderInkShortcutHandlers {
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
}

/** Run an ink undo/redo shortcut forwarded from a focused section iframe. */
export function dispatchReaderInkShortcut(
    action: InkShortcutAction,
    handlers: ReaderInkShortcutHandlers,
): boolean {
    const available = action === "undo" ? handlers.canUndo : handlers.canRedo;
    if (!available) return false;
    if (action === "undo") handlers.undo();
    else handlers.redo();
    return true;
}

export interface InkAnnotationDiff {
    added: Annotation[];
    removed: string[];
    updated: Annotation[];
}

export interface InkEngineHandle {
    addInkAnnotation?: (annotation: Annotation) => Promise<void> | void;
    removeInkAnnotation?: (id: string) => Promise<void> | void;
    updateInkAnnotation?: (annotation: Annotation) => Promise<void> | void;
}

/**
 * Compute the incremental ink changes between two annotation snapshots.
 * Text annotations never participate, so their edits stay on the isolated
 * highlight path.
 */
export function diffInkAnnotations(
    previous: readonly Annotation[],
    next: readonly Annotation[],
): InkAnnotationDiff {
    const previousInk = new Map<string, Annotation>();
    for (const annotation of previous) {
        if (isInkAnnotation(annotation)) previousInk.set(annotation.id, annotation);
    }
    const nextInk = new Map<string, Annotation>();
    for (const annotation of next) {
        if (isInkAnnotation(annotation)) nextInk.set(annotation.id, annotation);
    }

    const added: Annotation[] = [];
    const updated: Annotation[] = [];
    const removed: string[] = [];

    for (const [id, annotation] of nextInk) {
        const before = previousInk.get(id);
        if (!before) added.push(annotation);
        else if (before !== annotation) updated.push(annotation);
    }
    for (const id of previousInk.keys()) {
        if (!nextInk.has(id)) removed.push(id);
    }

    return { added, removed, updated };
}

function invokeEngineUpdate(result: Promise<void> | void): void {
    if (result && typeof (result as Promise<void>).catch === "function") {
        void (result as Promise<void>).catch(() => {});
    }
}

export function applyInkAnnotationDiff(
    handle: InkEngineHandle | null | undefined,
    diff: InkAnnotationDiff,
): void {
    if (!handle) return;
    for (const id of diff.removed) {
        invokeEngineUpdate(handle.removeInkAnnotation?.(id));
    }
    for (const annotation of diff.added) {
        invokeEngineUpdate(handle.addInkAnnotation?.(annotation));
    }
    for (const annotation of diff.updated) {
        invokeEngineUpdate(handle.updateInkAnnotation?.(annotation));
    }
}

export type InkReaderNavigation =
    | { kind: "pdf-page"; pageNumber: number }
    | { kind: "viewport-ink"; annotation: Annotation }
    | { kind: "none" };

/**
 * Ink navigation always uses the dedicated page/anchor identity. Unknown or
 * malformed ink resolves to `none` (never a text search or location fallback).
 */
export function resolveInkReaderNavigation(
    annotation: Annotation,
    isPdfFormat: boolean,
): InkReaderNavigation | null {
    if (!isInkAnnotation(annotation)) return null;
    const target = getInkLocationTarget(annotation);
    if (isPdfFormat) {
        return target.kind === "page"
            ? { kind: "pdf-page", pageNumber: target.pageNumber }
            : { kind: "none" };
    }
    if (target.kind === "unknown") return { kind: "none" };
    return { kind: "viewport-ink", annotation };
}

export interface InkReaderNavigationHandlers {
    isPdfFormat: boolean;
    pdfGoToPage?: (pageNumber: number) => void;
    viewportGoToInkAnnotation?: (annotation: Annotation) => Promise<void> | void;
}

/**
 * Run dedicated ink navigation. Returns false for non-ink annotations so the
 * caller can use the existing text annotation path.
 */
export async function navigateToInkAnnotation(
    annotation: Annotation,
    handlers: InkReaderNavigationHandlers,
): Promise<boolean> {
    const target = resolveInkReaderNavigation(annotation, handlers.isPdfFormat);
    if (!target) return false;
    if (target.kind === "pdf-page") {
        handlers.pdfGoToPage?.(target.pageNumber);
    } else if (target.kind === "viewport-ink") {
        await handlers.viewportGoToInkAnnotation?.(target.annotation);
    }
    return true;
}

export interface RemoveAnnotationFromPanelContext {
    annotationId: string;
    annotations: readonly Annotation[];
    activeDocId: string | null;
    isPdfFormat: boolean;
    getBookAnnotations: (bookId: string) => readonly Annotation[];
    onPdfRemove: (id: string) => void;
    onTextRemove: (id: string) => void;
    applyInkRemove: (id: string) => void;
    recordInkHistory: (operation: InkHistoryOperation) => void;
}

/**
 * Panel deletion routes each format through its single owner so an ink removal
 * pushes exactly one session history operation (PDF owns its removal in
 * `handlePdfAnnotationRemove`; non-PDF ink records here and uses the
 * mutation-only apply callback).
 */
export function removeAnnotationFromPanel(
    context: RemoveAnnotationFromPanelContext,
): "pdf" | "ink" | "text" {
    const {
        annotationId,
        annotations,
        activeDocId,
        isPdfFormat,
        getBookAnnotations,
        onPdfRemove,
        onTextRemove,
        applyInkRemove,
        recordInkHistory,
    } = context;

    if (isPdfFormat) {
        onPdfRemove(annotationId);
        return "pdf";
    }

    const existing = annotations.find((annotation) => annotation.id === annotationId)
        ?? (activeDocId ? getBookAnnotations(activeDocId).find((annotation) => annotation.id === annotationId) : undefined);
    if (existing && isInkAnnotation(existing)) {
        recordInkHistory({ kind: "remove", annotation: existing });
        applyInkRemove(annotationId);
        return "ink";
    }

    onTextRemove(annotationId);
    return "text";
}

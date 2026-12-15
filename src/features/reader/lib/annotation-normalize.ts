import { INK_WIDTH_VALUES } from "../../../core/lib/ink-annotation";
import type { Annotation, HighlightColor, InkWidthLevel } from "../../../core/types";

export interface NormalizePdfAnnotationContext {
    bookId: string;
    pageNumber: number;
    highlightColor: HighlightColor;
    inkColor: HighlightColor;
    inkWidth: InkWidthLevel;
    chapterInfo: {
        chapterTitle?: string;
        chapterIndex?: number;
    };
    id?: string;
    now?: Date;
}

/**
 * Normalizes a PDF annotation coming from the annotation layer into a complete
 * record. It preserves optional sync/ink fields (including the versioned `ink`
 * payload) through the store, SQLite and session history.
 */
export function normalizePdfAnnotation(
    partialAnnotation: Partial<Annotation>,
    context: NormalizePdfAnnotationContext,
): Annotation {
    const annotationId = partialAnnotation.id || context.id || crypto.randomUUID();
    const pageNumber = partialAnnotation.pageNumber ?? context.pageNumber;
    const isDrawing = partialAnnotation.pdfAnnotationType === "drawing";
    const isTextNote = partialAnnotation.pdfAnnotationType === "textNote";
    const isHighlightType = partialAnnotation.pdfAnnotationType === "highlight"
        || partialAnnotation.type === "highlight";
    const fallbackInkColor = partialAnnotation.ink?.color ?? context.inkColor;
    const annotationColor = partialAnnotation.color
        || (
            isHighlightType
                ? context.highlightColor
                : isDrawing || isTextNote
                    ? fallbackInkColor
                    : undefined
        );
    const annotationStrokeWidth = partialAnnotation.strokeWidth
        ?? (
            isDrawing
                ? INK_WIDTH_VALUES[partialAnnotation.ink?.widthLevel ?? context.inkWidth]
                : undefined
        );

    return {
        id: annotationId,
        bookId: context.bookId,
        referenceId: partialAnnotation.referenceId || context.bookId,
        type: partialAnnotation.type
            || (partialAnnotation.pdfAnnotationType === "highlight" ? "highlight" : "note"),
        location: partialAnnotation.location || `pdf:page:${pageNumber}`,
        selectedText: partialAnnotation.selectedText,
        noteContent: partialAnnotation.noteContent,
        color: annotationColor,
        createdAt: partialAnnotation.createdAt ? new Date(partialAnnotation.createdAt) : context.now ?? new Date(),
        updatedAt: partialAnnotation.updatedAt ? new Date(partialAnnotation.updatedAt) : undefined,
        baseUpdatedAt: partialAnnotation.baseUpdatedAt ? new Date(partialAnnotation.baseUpdatedAt) : undefined,
        pageNumber,
        pdfAnnotationType: partialAnnotation.pdfAnnotationType,
        drawingData: partialAnnotation.drawingData,
        textNoteContent: partialAnnotation.textNoteContent,
        rect: partialAnnotation.rect,
        rects: partialAnnotation.rects,
        strokeWidth: annotationStrokeWidth,
        chapterTitle: partialAnnotation.chapterTitle || context.chapterInfo.chapterTitle,
        chapterIndex: partialAnnotation.chapterIndex ?? context.chapterInfo.chapterIndex,
        ink: partialAnnotation.ink,
    };
}

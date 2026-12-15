import { isTextAnnotation } from "../../../core/lib/ink-annotation";
import type { Annotation } from "../../../core/types";

/** Index text highlights/notes by location; ink, legacy drawings and bookmarks are excluded. */
export function buildAnnotationsByLocation(annotations: readonly Annotation[]): Map<string, Annotation> {
    const byLocation = new Map<string, Annotation>();
    for (const annotation of annotations) {
        if (isTextAnnotation(annotation)) byLocation.set(annotation.location, annotation);
    }
    return byLocation;
}

/** Find the text highlight/note at a location in a book's annotation slice. */
export function findTextAnnotationAtLocation(
    annotations: readonly Annotation[],
    location: string | undefined,
): Annotation | undefined {
    if (!location) return undefined;
    return annotations.find((annotation) => annotation.location === location && isTextAnnotation(annotation));
}

/** Resolve the text annotation for a location, using the book slice only when the index misses. */
export function resolveTextAnnotationAtLocation(
    annotationsByLocation: ReadonlyMap<string, Annotation>,
    bookAnnotations: readonly Annotation[] | undefined,
    location: string,
): Annotation | undefined {
    return annotationsByLocation.get(location)
        ?? (bookAnnotations ? findTextAnnotationAtLocation(bookAnnotations, location) : undefined);
}

/** Resolve an editable highlight/note by id; stale ids pointing at ink or bookmarks return undefined. */
export function resolveEditableTextAnnotation(
    annotationId: string | null | undefined,
    annotationsById: ReadonlyMap<string, Annotation>,
    freshAnnotations: readonly Annotation[] = [],
): Annotation | undefined {
    if (!annotationId) return undefined;
    const candidate = annotationsById.get(annotationId)
        ?? freshAnnotations.find((annotation) => annotation.id === annotationId);
    return candidate && isTextAnnotation(candidate) ? candidate : undefined;
}

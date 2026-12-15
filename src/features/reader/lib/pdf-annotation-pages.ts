import { getAnnotationPageNumber } from "../../../core/lib/ink-annotation";
import type { Annotation } from "../../../core/types";

/** Group PDF annotations by their resolved page identity (ink payload aware). */
export function groupPdfAnnotationsByPage(annotations: readonly Annotation[]): Map<number, Annotation[]> {
    const grouped = new Map<number, Annotation[]>();
    for (const annotation of annotations) {
        const pageNumber = getAnnotationPageNumber(annotation);
        if (pageNumber == null) continue;
        const pageAnnotations = grouped.get(pageNumber);
        if (pageAnnotations) {
            pageAnnotations.push(annotation);
        } else {
            grouped.set(pageNumber, [annotation]);
        }
    }
    return grouped;
}

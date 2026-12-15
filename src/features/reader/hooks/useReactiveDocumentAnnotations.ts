import { useEffect, useRef, type RefObject } from "react";
import { useShallow } from "zustand/react/shallow";
import { useLibraryStore } from "../../../core/store";
import type { Annotation } from "../../../core/types";
import {
    applyInkAnnotationDiff,
    diffInkAnnotations,
    type InkEngineHandle,
} from "../lib/ink-reader";

export const EMPTY_DOCUMENT_ANNOTATIONS: Annotation[] = [];

/**
 * Reactive annotation slice for the open document, including synthetic RSS
 * EPUBs keyed as `rss:{articleId}`. The shallow comparison avoids re-renders
 * when annotations belonging to other documents change.
 */
export function useActiveDocumentAnnotations(activeDocId: string | null): Annotation[] {
    return useLibraryStore(useShallow((state) => (
        activeDocId ? state.getBookAnnotations(activeDocId) : EMPTY_DOCUMENT_ANNOTATIONS
    )));
}

export interface UseInkEngineSyncOptions {
    activeDocId: string | null;
    annotations: readonly Annotation[];
    enabled: boolean;
    engineRef: RefObject<InkEngineHandle | null>;
}

/**
 * Push incremental ink additions/removals/updates to the reflow engine as the
 * store-backed annotation slice changes. Initial loading still uses the full
 * `loadAnnotations` path once the document is ready.
 */
export function useInkEngineSync({
    activeDocId,
    annotations,
    enabled,
    engineRef,
}: UseInkEngineSyncOptions): void {
    const previousRef = useRef<{ docId: string | null; annotations: readonly Annotation[] }>({
        docId: activeDocId,
        annotations: [],
    });

    useEffect(() => {
        const previous = previousRef.current;
        previousRef.current = { docId: activeDocId, annotations };
        if (previous.docId !== activeDocId) return;
        if (!enabled || !engineRef.current) return;
        applyInkAnnotationDiff(
            engineRef.current,
            diffInkAnnotations(previous.annotations, annotations),
        );
    }, [activeDocId, annotations, enabled, engineRef]);
}

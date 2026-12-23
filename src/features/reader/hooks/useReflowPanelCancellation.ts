import { useEffect, useRef } from "react";

export interface ReflowOverlayOpenState {
    activePanel: string | null;
    annotationPanelOpen: boolean;
    showColorPicker: boolean;
    showNoteEditor: boolean;
    selectionBubble: boolean;
}

export interface ReflowCancellationTarget {
    cancelReflowInteractions?: (reason?: "panel") => void;
}

/** True when an overlay opens or switches to a different panel. */
export function didReflowOverlayOpen(
    previous: ReflowOverlayOpenState | null,
    next: ReflowOverlayOpenState,
): boolean {
    if (!previous) return false;
    if (!previous.activePanel && Boolean(next.activePanel)) return true;
    if (previous.activePanel && next.activePanel && previous.activePanel !== next.activePanel) return true;
    if (!previous.annotationPanelOpen && next.annotationPanelOpen) return true;
    if (!previous.showColorPicker && next.showColorPicker) return true;
    if (!previous.showNoteEditor && next.showNoteEditor) return true;
    if (!previous.selectionBubble && next.selectionBubble) return true;
    return false;
}

/**
 * Cancels active reflow interactions (pointer scroll momentum, gestures,
 * timers) when a reader panel, popover, dictionary, note editor, annotation
 * panel, or selection bubble transitions from closed to open. Re-renders while
 * an overlay remains open do not repeat the cancellation.
 */
export function useReflowPanelCancellation(
    readerRef: { current: ReflowCancellationTarget | null },
    state: ReflowOverlayOpenState,
): void {
    const previousRef = useRef<ReflowOverlayOpenState | null>(null);
    useEffect(() => {
        const previous = previousRef.current;
        previousRef.current = state;
        if (!didReflowOverlayOpen(previous, state)) return;
        readerRef.current?.cancelReflowInteractions?.("panel");
    }, [
        readerRef,
        state.activePanel,
        state.annotationPanelOpen,
        state.showColorPicker,
        state.showNoteEditor,
        state.selectionBubble,
    ]);
}

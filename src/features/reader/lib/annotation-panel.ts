import type { BookFormat, HighlightColor } from "../../../core/types";
import type { ReaderAnnotationTool } from "../hooks/useReaderAnnotationController";

export type PdfAnnotationMode = "none" | "highlight" | "pen" | "text" | "erase";

export type AnnotationColorTarget = "ink" | "highlight" | "none";

const REFLOWABLE_TEXT_FORMATS = new Set(["epub", "mobi", "azw", "azw3", "fb2"]);

export function isReflowableTextFormat(format: BookFormat | string | undefined): boolean {
    return typeof format === "string" && REFLOWABLE_TEXT_FORMATS.has(format);
}

export function isHighlightToolAvailable(format: BookFormat | string | undefined): boolean {
    return format === "pdf" || isReflowableTextFormat(format);
}

export function isAnnotationToolAvailable(
    format: BookFormat | string | undefined,
    tool: ReaderAnnotationTool,
): boolean {
    if (tool === "text") return format === "pdf";
    if (tool === "highlight") return isHighlightToolAvailable(format);
    return true;
}

export type ReaderBackAction =
    | "closeAnnotation"
    | "closeColorPicker"
    | "closeNoteEditor"
    | "closeSelectionBubble"
    | "closePanel"
    | "exitSpeedRead"
    | "navigateHistory"
    | "none";

export interface ReaderBackState {
    annotationPanelOpen: boolean;
    showColorPicker: boolean;
    showNoteEditor: boolean;
    showSelectionBubble?: boolean;
    activePanel: string | null;
    speedReadMode: boolean;
    canNavigateHistory: boolean;
}

export interface AnnotationColorChangeHandlers {
    onHighlightColorChange: (color: HighlightColor) => void;
    onInkColorChange: (color: HighlightColor) => void;
    /** Persist the ink preference; Highlight never touches the ink preference. */
    onInkPreferencePersist?: (color: HighlightColor) => void;
    /** Persist the shared PDF/reflow highlight preference. */
    onHighlightPreferencePersist?: (color: HighlightColor) => void;
}

/**
 * The PDF annotation layer still speaks the legacy `annotationMode` vocabulary.
 * Reflowable books have no PDF layer, so only Pen/Eraser could ever activate there
 * and the mapped mode stays `none`.
 */
export function mapAnnotationToolToPdfMode(
    tool: ReaderAnnotationTool,
    isPdfFormat: boolean,
): PdfAnnotationMode {
    if (!isPdfFormat) return "none";
    switch (tool) {
        case "pen":
            return "pen";
        case "eraser":
            return "erase";
        case "highlight":
            return "highlight";
        case "text":
            return "text";
        default:
            return "none";
    }
}

/** Pen and PDF Text notes share ink; PDF Highlight and reflow Highlighter share highlight. */
export function resolveAnnotationColorTarget(
    tool: ReaderAnnotationTool,
    _isPdfFormat: boolean,
): AnnotationColorTarget {
    if (tool === "eraser") return "none";
    if (tool === "highlight") return "highlight";
    return "ink";
}

export function applyAnnotationColorChange(
    tool: ReaderAnnotationTool,
    isPdfFormat: boolean,
    color: HighlightColor,
    handlers: AnnotationColorChangeHandlers,
): void {
    const target = resolveAnnotationColorTarget(tool, isPdfFormat);
    if (target === "none") return;
    if (target === "highlight") {
        handlers.onHighlightColorChange(color);
        handlers.onHighlightPreferencePersist?.(color);
        return;
    }
    handlers.onInkColorChange(color);
    handlers.onInkPreferencePersist?.(color);
}

/**
 * The top bar and annotation panel stay pinned whenever the panel is open, and
 * drawing mode keeps reflowable bottom navigation available even if the panel
 * closes.
 */
export function isReaderChromeVisible(
    showToolbar: boolean,
    activePanel: string | null,
    annotationPanelOpen: boolean,
    drawingMode = false,
): boolean {
    return showToolbar || activePanel !== null || annotationPanelOpen || drawingMode;
}

export function isAnnotationPanelPageNavigationEnabled(
    format: BookFormat | string | undefined,
): boolean {
    return format === "pdf" || format === "cbz" || format === "cbr";
}

/**
 * Android hardware back and Escape close the annotation controls before any
 * reader panel, reader mode, navigation history, or route change.
 */
export function resolveAndroidBackAction(state: ReaderBackState): ReaderBackAction {
    if (state.annotationPanelOpen) return "closeAnnotation";
    if (state.showColorPicker) return "closeColorPicker";
    if (state.showNoteEditor) return "closeNoteEditor";
    if (state.showSelectionBubble) return "closeSelectionBubble";
    if (state.activePanel) return "closePanel";
    if (state.speedReadMode) return "exitSpeedRead";
    if (state.canNavigateHistory) return "navigateHistory";
    return "none";
}

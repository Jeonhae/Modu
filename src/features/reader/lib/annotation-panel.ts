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

export const READER_ANNOTATION_SETTINGS_ID = "reader-annotation-settings";

export type AnnotationDismissAction =
    | "closeAnnotation"
    | "closeColorPicker"
    | "closeNoteEditor"
    | "closeSelectionBubble"
    | "exitAnnotationTool"
    | "none";

export type ReaderBackAction =
    | AnnotationDismissAction
    | "closePanel"
    | "exitSpeedRead"
    | "navigateHistory";

export interface ReaderBackState {
    annotationPanelOpen: boolean;
    showColorPicker: boolean;
    showNoteEditor: boolean;
    showSelectionBubble?: boolean;
    activeTool: ReaderAnnotationTool;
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
 * The top bar and annotation panel stay pinned whenever the panel is open or
 * any annotation tool is active.
 */
export function isReaderChromeVisible(
    showToolbar: boolean,
    activePanel: string | null,
    annotationPanelOpen: boolean,
    activeTool: ReaderAnnotationTool = "none",
): boolean {
    return showToolbar || activePanel !== null || annotationPanelOpen || activeTool !== "none";
}

export function shouldResetAnnotationForReaderPanel(panel: string | null): boolean {
    return panel !== "menu";
}

export function resolveAnnotationDismissAction(
    state: Pick<ReaderBackState, "annotationPanelOpen" | "showColorPicker" | "showNoteEditor" | "showSelectionBubble" | "activeTool">,
): AnnotationDismissAction {
    if (state.annotationPanelOpen) return "closeAnnotation";
    if (state.showColorPicker) return "closeColorPicker";
    if (state.showNoteEditor) return "closeNoteEditor";
    if (state.showSelectionBubble) return "closeSelectionBubble";
    if (state.activeTool !== "none") return "exitAnnotationTool";
    return "none";
}

export interface ReaderAnnotationUiState {
    activePanel: string | null;
    panelOpen: boolean;
    activeTool: ReaderAnnotationTool;
}

export type ReaderAnnotationUiAction =
    | { type: "toggle-panel"; panel: string | null }
    | { type: "toggle-tool" }
    | { type: "toggle-settings" };

export function applyReaderAnnotationUiAction(
    state: ReaderAnnotationUiState,
    action: ReaderAnnotationUiAction,
): ReaderAnnotationUiState {
    switch (action.type) {
        case "toggle-panel": {
            const activePanel = state.activePanel === action.panel ? null : action.panel;
            if (shouldResetAnnotationForReaderPanel(action.panel)) {
                return { activePanel, panelOpen: false, activeTool: "none" };
            }
            return { ...state, activePanel };
        }
        case "toggle-tool":
            return {
                activePanel: state.activeTool === "none" ? null : state.activePanel,
                panelOpen: state.panelOpen,
                activeTool: state.activeTool === "none" ? "pen" : "none",
            };
        case "toggle-settings":
            return {
                activePanel: state.panelOpen ? state.activePanel : null,
                panelOpen: !state.panelOpen,
                activeTool: state.activeTool,
            };
    }
}

export interface AnnotationDismissHandlers {
    closePanel: () => void;
    closeColorPicker: () => void;
    closeNoteEditor: () => void;
    clearReflowSelection: () => void;
    clearPdfSelection: () => void;
    exitTool: () => void;
}

export function dismissAnnotationLayers(
    state: Pick<ReaderBackState, "annotationPanelOpen" | "showColorPicker" | "showNoteEditor" | "showSelectionBubble" | "activeTool">,
    handlers: AnnotationDismissHandlers,
): boolean {
    const action = resolveAnnotationDismissAction(state);
    switch (action) {
        case "closeAnnotation":
            handlers.closePanel();
            return true;
        case "closeColorPicker":
            handlers.closeColorPicker();
            return true;
        case "closeNoteEditor":
            handlers.closeNoteEditor();
            return true;
        case "closeSelectionBubble":
            handlers.clearReflowSelection();
            handlers.clearPdfSelection();
            return true;
        case "exitAnnotationTool":
            handlers.exitTool();
            return true;
        default:
            return false;
    }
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
    const annotationAction = resolveAnnotationDismissAction(state);
    if (annotationAction !== "none") return annotationAction;
    if (state.activePanel) return "closePanel";
    if (state.speedReadMode) return "exitSpeedRead";
    if (state.canNavigateHistory) return "navigateHistory";
    return "none";
}

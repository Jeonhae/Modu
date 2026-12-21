import {
    ChevronLeft,
    ChevronRight,
    Eraser,
    Highlighter,
    Pencil,
    Redo2,
    Type,
    Undo2,
    X,
} from "lucide-react";
import { HIGHLIGHT_SOLID_COLORS } from "../../../core/lib/design-tokens";
import { INK_WIDTH_VALUES } from "../../../core/lib/ink-annotation";
import { cn } from "../../../core/lib/utils";
import type { BookFormat, HighlightColor, InkWidthLevel } from "../../../core/types";
import type { ReaderAnnotationTool } from "../hooks/useReaderAnnotationController";
import {
    READER_ANNOTATION_SETTINGS_ID,
    isAnnotationPanelPageNavigationEnabled,
    isHighlightToolAvailable,
    isReflowableTextFormat,
    type PdfAnnotationMode,
} from "../lib/annotation-panel";
import { FloatingPanel } from "../../../ui/Panel";

export interface ReaderAnnotationPanelProps {
    open: boolean;
    format: BookFormat | string;
    activeTool: ReaderAnnotationTool;
    inkColor: HighlightColor;
    inkWidth: InkWidthLevel;
    highlightColor: HighlightColor;
    annotationMode: PdfAnnotationMode;
    pageNumber: number;
    totalPages: number;
    onToolChange: (tool: ReaderAnnotationTool) => void;
    onColorChange: (color: HighlightColor) => void;
    onWidthChange: (width: InkWidthLevel) => void;
    onUndo: () => void;
    onRedo: () => void;
    onClose: () => void;
    onPrevPage: () => void;
    onNextPage: () => void;
    canUndo?: boolean;
    canRedo?: boolean;
    className?: string;
}

const COLOR_SWATCHES: Array<{ color: HighlightColor; label: string; fill: string }> = [
    { color: "yellow", label: "Yellow", fill: HIGHLIGHT_SOLID_COLORS.yellow },
    { color: "green", label: "Green", fill: HIGHLIGHT_SOLID_COLORS.green },
    { color: "blue", label: "Blue", fill: HIGHLIGHT_SOLID_COLORS.blue },
    { color: "red", label: "Red", fill: HIGHLIGHT_SOLID_COLORS.red },
    { color: "orange", label: "Orange", fill: HIGHLIGHT_SOLID_COLORS.orange },
    { color: "purple", label: "Purple", fill: HIGHLIGHT_SOLID_COLORS.purple },
];

const WIDTHS: Array<{ level: InkWidthLevel; label: string }> = [
    { level: 1, label: "Thin" },
    { level: 2, label: "Medium" },
    { level: 3, label: "Thick" },
];

const GROUP_LABEL_CLASS = "mb-2 block text-[10px] text-[color:var(--color-text-muted)]";
const CHOICE_ACTIVE_CLASS = "border-[var(--color-text-primary)] text-[color:var(--color-text-primary)]";
const CHOICE_INACTIVE_CLASS = "border-[var(--color-border)] text-[color:var(--color-text-secondary)] hover:border-[var(--color-text-muted)] hover:text-[color:var(--color-text-primary)]";

export function ReaderAnnotationPanel({
    open,
    format,
    activeTool,
    inkColor,
    inkWidth,
    highlightColor,
    pageNumber,
    totalPages,
    onToolChange,
    onColorChange,
    onWidthChange,
    onUndo,
    onRedo,
    onClose,
    onPrevPage,
    onNextPage,
    canUndo,
    canRedo,
    className,
}: ReaderAnnotationPanelProps) {
    const isPdf = format === "pdf";
    const showsHighlight = isHighlightToolAvailable(format);
    const showsPageNavigation = isAnnotationPanelPageNavigationEnabled(format);
    const hasActiveTool = activeTool !== "none";
    const isEraser = activeTool === "eraser";
    const isInkTool = activeTool === "pen" || activeTool === "eraser";
    const usesHighlightColor = activeTool === "highlight";
    const activeColor = !hasActiveTool || isEraser ? null : usesHighlightColor ? highlightColor : inkColor;
    const needsNavClearance = isReflowableTextFormat(format) && isInkTool;
    const mobileBottomOffset = needsNavClearance
        ? "calc(var(--safe-area-bottom) + var(--reader-navbar-height, 3.5rem))"
        : undefined;

    const tools: Array<{
        tool: ReaderAnnotationTool;
        label: string;
        title: string;
        icon: React.ReactNode;
    }> = [
        { tool: "pen", label: "Pen", title: "Freehand pen", icon: <Pencil className="h-4 w-4" /> },
        { tool: "eraser", label: "Eraser", title: "Eraser", icon: <Eraser className="h-4 w-4" /> },
        ...(showsHighlight ? [
            { tool: "highlight" as const, label: "Highlight", title: "Highlight text", icon: <Highlighter className="h-4 w-4" /> },
        ] : []),
        ...(isPdf ? [
            { tool: "text" as const, label: "Text", title: "Add note", icon: <Type className="h-4 w-4" /> },
        ] : []),
    ];

    return (
        <FloatingPanel
            visible={open}
            label="Annotation settings"
            modal={false}
            id={READER_ANNOTATION_SETTINGS_ID}
            dataReaderAnnotationPanel
            mobileBottomOffset={mobileBottomOffset}
            className={cn("overflow-hidden bg-[var(--color-surface)] text-[color:var(--color-text-primary)]", className)}
        >
            <div className="reader-panel-header flex shrink-0 items-center justify-between border-b border-[var(--color-border)] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                    <span className="inline-flex h-10 w-10 items-center justify-center bg-[var(--color-surface-muted)]">
                        <Pencil className="h-4 w-4 text-[color:var(--color-text-secondary)]" />
                    </span>
                    <span className="text-[11px] text-[color:var(--color-text-primary)]">Pen</span>
                </div>
                <button
                    type="button"
                    onClick={() => onClose()}
                    className="inline-flex h-10 w-10 items-center justify-center text-[color:var(--color-text-muted)] transition-colors hover:text-[color:var(--color-accent)]"
                    aria-label="Close annotation settings"
                    title="Close annotation settings"
                >
                    <X className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain px-5 pb-5 pt-4 [content-visibility:auto]">
                <section>
                    <h2 className={GROUP_LABEL_CLASS}>Mode</h2>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Mode">
                        {tools.map(({ tool, label, title, icon }) => {
                            const active = activeTool === tool;
                            return (
                                <button
                                    key={tool}
                                    type="button"
                                    aria-label={label}
                                    title={title}
                                    aria-pressed={active}
                                    onClick={() => onToolChange(tool)}
                                    className={cn("flex min-h-[52px] items-center justify-center gap-1.5 border px-2 py-2 text-[11px] transition-colors select-none", active ? CHOICE_ACTIVE_CLASS : CHOICE_INACTIVE_CLASS)}
                                >
                                    {icon}
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section>
                    <h2 className={GROUP_LABEL_CLASS}>Color</h2>
                    <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="Color">
                        {COLOR_SWATCHES.map((swatch) => {
                            const active = activeColor === swatch.color;
                            const disabled = isEraser || !hasActiveTool;
                            return (
                                <button
                                    key={swatch.color}
                                    type="button"
                                    aria-label={`${swatch.label} colour`}
                                    title={swatch.label}
                                    aria-pressed={active}
                                    disabled={disabled}
                                    onClick={() => {
                                        if (!disabled) onColorChange(swatch.color);
                                    }}
                                    className={cn("relative flex h-10 items-center justify-center border transition-colors disabled:cursor-not-allowed disabled:opacity-40", active ? "border-[var(--color-text-primary)]" : "border-[var(--color-border)] hover:border-[var(--color-text-muted)]")}
                                >
                                    <span
                                        aria-hidden="true"
                                        className={cn("block h-5 w-5 border", active ? "border-[var(--color-text-primary)]" : "border-[var(--color-overlay-subtle)]")}
                                        style={{ backgroundColor: swatch.fill }}
                                    />
                                    {active && (
                                        <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-3.5 w-3.5 items-center justify-center bg-[var(--color-text-primary)] text-[8px] leading-none text-[color:var(--color-surface)]">
                                            ✓
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section>
                    <h2 className={GROUP_LABEL_CLASS}>Thickness</h2>
                    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Thickness">
                        {WIDTHS.map(({ level, label }) => {
                            const active = isInkTool && inkWidth === level;
                            return (
                                <button
                                    key={level}
                                    type="button"
                                    aria-label={label}
                                    title={`${label} stroke`}
                                    aria-pressed={active}
                                    disabled={!isInkTool}
                                    onClick={() => onWidthChange(level)}
                                    className={cn("flex min-h-[46px] flex-col items-center justify-center gap-1.5 border px-2 py-1.5 text-[10px] transition-colors disabled:cursor-not-allowed disabled:opacity-40", active ? CHOICE_ACTIVE_CLASS : CHOICE_INACTIVE_CLASS)}
                                >
                                    <span aria-hidden="true" className="block w-5 bg-current" style={{ height: `${INK_WIDTH_VALUES[level]}px` }} />
                                    <span>{label}</span>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section>
                    <h2 className={GROUP_LABEL_CLASS}>History</h2>
                    <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="History">
                        <button
                            type="button"
                            aria-label="Undo"
                            title="Undo"
                            disabled={canUndo === false}
                            onClick={() => onUndo()}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 border border-[var(--color-border)] px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:border-[var(--color-text-muted)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <Undo2 className="h-4 w-4" aria-hidden="true" />
                            Undo
                        </button>
                        <button
                            type="button"
                            aria-label="Redo"
                            title="Redo"
                            disabled={canRedo === false}
                            onClick={() => onRedo()}
                            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 border border-[var(--color-border)] px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:border-[var(--color-text-muted)] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            <Redo2 className="h-4 w-4" aria-hidden="true" />
                            Redo
                        </button>
                    </div>
                </section>

                {showsPageNavigation && (
                    <section>
                        <h2 className={GROUP_LABEL_CLASS}>Page</h2>
                        <div className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2" role="group" aria-label="Page">
                            <button
                                type="button"
                                aria-label="Previous page"
                                title="Previous page"
                                onClick={() => onPrevPage()}
                                className="inline-flex h-9 items-center gap-1 px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:text-[color:var(--color-accent)]"
                            >
                                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                                Prev
                            </button>
                            <span role="status" aria-live="polite" className="font-mono text-xs text-[color:var(--color-text-secondary)]">
                                {totalPages > 0 ? `${pageNumber} / ${totalPages}` : `${pageNumber}`}
                            </span>
                            <button
                                type="button"
                                aria-label="Next page"
                                title="Next page"
                                onClick={() => onNextPage()}
                                className="inline-flex h-9 items-center gap-1 px-3 text-[11px] text-[color:var(--color-text-primary)] transition-colors hover:text-[color:var(--color-accent)]"
                            >
                                Next
                                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>
                    </section>
                )}
            </div>
        </FloatingPanel>
    );
}

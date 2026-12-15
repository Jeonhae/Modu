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
import { isAnnotationPanelPageNavigationEnabled, type PdfAnnotationMode } from "../lib/annotation-panel";
import { Button, IconButton } from "../../../ui";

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
    /** Measured top-bar height; falls back to safe-area + layout token. */
    topOffset?: number;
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

const CONTROL_CLASS = "h-10 w-10";

export function ReaderAnnotationPanel({
    open,
    format,
    activeTool,
    inkColor,
    inkWidth,
    highlightColor,
    annotationMode,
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
    topOffset,
    className,
}: ReaderAnnotationPanelProps) {
    if (!open) return null;

    const isPdf = format === "pdf";
    const showsPageNavigation = isAnnotationPanelPageNavigationEnabled(format);
    const effectiveTool: ReaderAnnotationTool = activeTool !== "none"
        ? activeTool
        : annotationMode === "erase"
            ? "eraser"
            : annotationMode === "highlight"
                ? "highlight"
                : annotationMode === "text"
                    ? "text"
                    : annotationMode === "pen"
                        ? "pen"
                        : "none";

    const isEraser = effectiveTool === "eraser";
    const usesHighlightColor = isPdf && effectiveTool === "highlight";
    const activeColor = usesHighlightColor ? highlightColor : inkColor;

    const tools: Array<{
        tool: ReaderAnnotationTool;
        label: string;
        title: string;
        icon: React.ReactNode;
    }> = [
        { tool: "pen", label: "Pen", title: "Freehand pen", icon: <Pencil className="h-4 w-4" /> },
        { tool: "eraser", label: "Eraser", title: "Eraser", icon: <Eraser className="h-4 w-4" /> },
        ...(isPdf ? [
            { tool: "highlight" as const, label: "Highlight", title: "Highlight text", icon: <Highlighter className="h-4 w-4" /> },
            { tool: "text" as const, label: "Text", title: "Add note", icon: <Type className="h-4 w-4" /> },
        ] : []),
    ];

    return (
        <div
            role="region"
            aria-label="Annotation tools"
            data-reader-annotation-panel
            className={cn(
                "pointer-events-auto fixed left-1/2 z-[var(--z-reader-sheet)] flex w-[min(calc(100vw-var(--spacing-sm)),var(--container-width-md))] max-w-[calc(100vw-var(--spacing-sm))] -translate-x-1/2 flex-col overflow-hidden border border-[var(--color-border)] bg-[var(--color-surface)] text-[color:var(--color-text-primary)]",
                "max-h-[calc(100dvh-var(--safe-area-top)-var(--safe-area-bottom)-var(--layout-reader-toolbar-height)-var(--spacing-lg))]",
                className,
            )}
            style={{
                top: topOffset !== undefined
                    ? `${topOffset}px`
                    : "calc(var(--safe-area-top) + var(--layout-reader-toolbar-height) + var(--spacing-xxs))",
            }}
        >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-2 py-1.5">
                <div
                    role="toolbar"
                    aria-label="Annotation tools"
                    className="flex min-w-0 flex-wrap items-center gap-1"
                >
                    {tools.map(({ tool, label, title, icon }) => {
                        const active = effectiveTool === tool;
                        return (
                            <IconButton
                                key={tool}
                                label={label}
                                title={title}
                                icon={icon}
                                aria-pressed={active}
                                onClick={() => onToolChange(tool)}
                                className={cn(
                                    CONTROL_CLASS,
                                    active && "border border-[var(--color-text-primary)] bg-[var(--color-surface-muted)] text-[color:var(--color-text-primary)]",
                                )}
                            />
                        );
                    })}
                </div>
                <Button
                    variant="ghost"
                    aria-label="Done"
                    title="Close annotation tools"
                    onClick={onClose}
                    className="h-9 gap-1.5 px-3"
                >
                    <X className="h-4 w-4" aria-hidden="true" />
                    Done
                </Button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2 [content-visibility:auto]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <div role="group" aria-label="Colour" className="flex flex-wrap items-center gap-1">
                        {COLOR_SWATCHES.map((swatch) => {
                            const active = activeColor === swatch.color;
                            return (
                                <IconButton
                                    key={swatch.color}
                                    label={`${swatch.label} colour`}
                                    title={swatch.label}
                                    disabled={isEraser}
                                    aria-pressed={active}
                                    onClick={() => {
                                        if (!isEraser) onColorChange(swatch.color);
                                    }}
                                    icon={(
                                        <span
                                            aria-hidden="true"
                                            className={cn(
                                                "block h-5 w-5 border",
                                                active
                                                    ? "border-[var(--color-text-primary)]"
                                                    : "border-[var(--color-overlay-subtle)]",
                                            )}
                                            style={{ backgroundColor: swatch.fill }}
                                        />
                                    )}
                                    className={CONTROL_CLASS}
                                />
                            );
                        })}
                    </div>

                    <div
                        role="group"
                        aria-label="Stroke width"
                        className="flex items-center gap-1 border-l border-[var(--color-border)] pl-3"
                    >
                        {WIDTHS.map(({ level, label }) => {
                            const active = inkWidth === level;
                            return (
                                <IconButton
                                    key={level}
                                    label={label}
                                    title={`${label} stroke`}
                                    aria-pressed={active}
                                    onClick={() => onWidthChange(level)}
                                    icon={(
                                        <span
                                            aria-hidden="true"
                                            className="block w-4 bg-current"
                                            style={{ height: `${INK_WIDTH_VALUES[level]}px` }}
                                        />
                                    )}
                                    className={cn(
                                        CONTROL_CLASS,
                                        active && "border border-[var(--color-text-primary)] bg-[var(--color-surface-muted)] text-[color:var(--color-text-primary)]",
                                    )}
                                />
                            );
                        })}
                    </div>

                    <div
                        role="group"
                        aria-label="History"
                        className="flex items-center gap-1 border-l border-[var(--color-border)] pl-3"
                    >
                        <IconButton
                            label="Undo"
                            title="Undo"
                            disabled={canUndo === false}
                            onClick={onUndo}
                            icon={<Undo2 className="h-4 w-4" />}
                            className={CONTROL_CLASS}
                        />
                        <IconButton
                            label="Redo"
                            title="Redo"
                            disabled={canRedo === false}
                            onClick={onRedo}
                            icon={<Redo2 className="h-4 w-4" />}
                            className={CONTROL_CLASS}
                        />
                    </div>
                </div>

                {showsPageNavigation && (
                    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--color-border)] pt-2">
                        <Button
                            variant="ghost"
                            aria-label="Previous page"
                            title="Previous page"
                            onClick={onPrevPage}
                            className="h-9 gap-1 px-3"
                        >
                            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                            Prev
                        </Button>
                        <span
                            role="status"
                            aria-live="polite"
                            className="font-mono text-xs text-[color:var(--color-text-secondary)]"
                        >
                            {totalPages > 0 ? `${pageNumber} / ${totalPages}` : `${pageNumber}`}
                        </span>
                        <Button
                            variant="ghost"
                            aria-label="Next page"
                            title="Next page"
                            onClick={onNextPage}
                            className="h-9 gap-1 px-3"
                        >
                            Next
                            <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}

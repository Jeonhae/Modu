
import { useState, useEffect, useRef } from "react";
import {
    ArrowLeft,
    Bookmark as BookmarkIcon,
    Search,
    Maximize2,
    Minimize2,
    Minus,
    X,
    EllipsisVertical,
    Type,
    Info,
    Headphones,
    Zap,
    Presentation,
    Printer,
    Pencil,
    Eraser,
    Highlighter,
    ChevronDown,
} from "lucide-react";
import { cn } from "../../../core/lib/utils";
import { isMobile, isTauri } from "../../../core/lib/env";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { DocMetadata, DocLocation } from "../../../core/types";
import { READER_ANNOTATION_SETTINGS_ID } from "../lib/annotation-panel";
import type { ReaderAnnotationTool } from "../hooks/useReaderAnnotationController";

interface WindowTitlebarProps {
    metadata: DocMetadata | null;
    location?: DocLocation | null;
    onBack: () => void;
    canGoBack?: boolean;
    canGoForward?: boolean;
    onGoBack?: () => void;
    onGoForward?: () => void;
    onPrevPage?: () => void;
    onNextPage?: () => void;
    onToggleToc: () => void;
    onToggleSettings: () => void;
    onToggleBookmarks: () => void;
    onToggleSearch: () => void;
    onToggleInfo: () => void;
    onToggleMenu: () => void;
    onAddBookmark?: () => void;
    isCurrentPageBookmarked?: boolean;
    activePanel: string | null;
    fullscreen?: boolean;
    onToggleFullscreen?: () => void;
    /** PDF: full-screen, one page at a time. */
    onPresent?: () => void;
    onPrint?: () => void;
    immersionMode?: boolean;
    onToggleImmersion?: () => void;
    speedReadMode?: boolean;
    onToggleSpeedRead?: () => void;
    /** Split top-bar annotation controls. */
    annotationPanelOpen?: boolean;
    onToggleAnnotationPanel?: () => void;
    activeTool?: ReaderAnnotationTool;
    onToggleAnnotationTool?: () => void;
    className?: string;
    
    hideReaderControls?: boolean;
    pdfControls?: any;
}

const ICON_BUTTON_CLASS = "inline-flex h-10 w-10 shrink-0 items-center justify-center p-0 text-[color:var(--color-text-secondary)] transition-colors duration-200 ease-out hover:text-[color:var(--color-accent)]";
const ICON_BUTTON_ACTIVE_CLASS = "border-[var(--color-text-primary)] bg-[var(--color-surface-muted)] text-[color:var(--color-text-primary)]";
const ICON_BUTTON_INACTIVE_CLASS = "border-transparent text-[color:var(--color-text-secondary)]";

const LONG_PRESS_DELAY_MS = 550;
const LONG_PRESS_MOVE_TOLERANCE_PX = 10;
const CLICK_SUPPRESSION_WINDOW_MS = 500;

const ANNOTATION_TOOL_META: Record<ReaderAnnotationTool, { label: string; Icon: typeof Pencil }> = {
    none: { label: "Pen", Icon: Pencil },
    pen: { label: "Pen", Icon: Pencil },
    eraser: { label: "Eraser", Icon: Eraser },
    highlight: { label: "Highlight", Icon: Highlighter },
    text: { label: "Text", Icon: Type },
};

function ToolbarButton({
    onClick,
    active,
    title,
    className,
    children,
    ...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "title" | "children"> & {
    onClick?: () => void;
    active?: boolean;
    title: string;
    children: React.ReactNode;
    'aria-label'?: string;
}) {
    return (
        <button
            type="button"
            {...rest}
            onClick={(e) => { e.stopPropagation(); onClick?.(); }}
            className={cn(
                ICON_BUTTON_CLASS,
                active ? ICON_BUTTON_ACTIVE_CLASS : ICON_BUTTON_INACTIVE_CLASS,
                className,
            )}
            title={title}
            aria-pressed={active}
        >
            {children}
        </button>
    );
}

interface MenuProps {
    isOpen: boolean;
    onClose: () => void;
    items: Array<{
        label: string;
        icon: React.ReactNode;
        onClick: () => void;
        active?: boolean;
        disabled?: boolean;
        mobileOnly?: boolean;
        ariaLabel?: string;
    }>;
    triggerRef: React.RefObject<HTMLButtonElement | null>;
}

function MobileMenu({ isOpen, onClose, items, triggerRef: _triggerRef }: MenuProps) {
    if (!isOpen) return null;

    return (
        <>
            <div
                className="fixed inset-0 z-[var(--z-reader-overlay)]"
                onClick={(e) => {
                    e.stopPropagation();
                    onClose();
                }}
            />
            <div
                className="absolute right-2 top-full mt-1.5 z-[calc(var(--z-reader-overlay)+1)] min-w-[13rem] max-w-[calc(100vw-1rem)] border border-[var(--color-border)] bg-[var(--color-surface)]/95 backdrop-blur-xl py-1 overflow-hidden transition-[opacity,transform] duration-200 ease-out"
            >
                {items.map((item, index) => (
                    <button
                        key={index}
                        aria-label={item.ariaLabel}
                        onClick={(e) => {
                            e.stopPropagation();
                            onClose();
                            item.onClick();
                        }}
                        disabled={item.disabled}
                        className={cn(
                            "flex w-full items-center gap-3 px-3.5 py-2.5 text-xs text-left transition-colors text-[color:var(--color-text-primary)]",
                            item.active
                                ? "bg-[var(--color-surface-muted)] text-[color:var(--color-accent)]"
                                : "hover:bg-[var(--color-surface-muted)]",
                            item.disabled && "opacity-50 cursor-not-allowed",
                            item.mobileOnly && "sm:hidden"
                        )}
                    >
                        <span className="w-4 h-4 flex items-center justify-center opacity-80 shrink-0">{item.icon}</span>
                        <span className="flex-1 truncate">{item.label}</span>
                    </button>
                ))}
            </div>
        </>
    );
}

export function WindowTitlebar({
    metadata,
    location,
    onBack,
    canGoBack: _canGoBack,
    canGoForward: _canGoForward,
    onGoBack: _onGoBack,
    onGoForward: _onGoForward,
    onPrevPage: _onPrevPage,
    onNextPage: _onNextPage,
    onToggleToc: _onToggleToc,
    onToggleSettings,
    onToggleBookmarks,
    onToggleSearch,
    onToggleInfo,
    onToggleMenu,
    onAddBookmark,
    isCurrentPageBookmarked,
    activePanel,
    fullscreen,
    onToggleFullscreen,
    onPresent,
    onPrint,
    immersionMode,
    onToggleImmersion,
    speedReadMode,
    onToggleSpeedRead,
    annotationPanelOpen,
    onToggleAnnotationPanel,
    activeTool,
    onToggleAnnotationTool,
    className,
}: WindowTitlebarProps) {
    const [isMaximized, setIsMaximized] = useState(false);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const isMenuOpen = activePanel === 'menu';

    const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
    const longPressActivatedRef = useRef(false);
    const suppressToolClickRef = useRef(false);
    const onToggleAnnotationPanelRef = useRef(onToggleAnnotationPanel);
    onToggleAnnotationPanelRef.current = onToggleAnnotationPanel;

    const clearLongPress = () => {
        if (longPressTimerRef.current !== null) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
        }
        longPressOriginRef.current = null;
    };

    const clearSuppressClick = () => {
        if (suppressClickTimerRef.current !== null) {
            clearTimeout(suppressClickTimerRef.current);
            suppressClickTimerRef.current = null;
        }
    };

    const clearAnnotationGesture = () => {
        clearLongPress();
        clearSuppressClick();
        longPressActivatedRef.current = false;
        suppressToolClickRef.current = false;
    };

    useEffect(() => () => {
        clearLongPress();
        clearSuppressClick();
    }, []);

    const isTauriRuntime = isTauri();
    const isMobileRuntime = isMobile();
    const showDesktopWindowControls = isTauriRuntime && !isMobileRuntime;

    useEffect(() => {
        if (!showDesktopWindowControls) return;
        const updateMaximizedState = async () => {
            try {
                const win = getCurrentWebviewWindow();
                const maximized = await win.isMaximized();
                setIsMaximized(maximized);
            } catch (err) {
                const isMax = window.innerWidth === window.screen.availWidth &&
                    window.innerHeight === window.screen.availHeight;
                setIsMaximized(isMax);
            }
        };
        window.addEventListener("resize", updateMaximizedState);
        updateMaximizedState();
        return () => window.removeEventListener("resize", updateMaximizedState);
    }, [showDesktopWindowControls]);

    const formatLocation = () => {
        if (!location) return null;
        if (location.pageInfo) {
            const totalStr = location.pageInfo.totalPages ? ` / ${location.pageInfo.totalPages}` : "";
            // The label already names the page ("Cover", "xii"); repeating the
            // physical number next to it just reads as noise and wraps the line.
            if (location.pageItem?.label && location.pageItem.label !== String(location.pageInfo.currentPage)) {
                return `${location.pageItem.label}${totalStr}`;
            }
            return `Page ${location.pageInfo.currentPage}${totalStr}`;
        }
        if (location.pageItem?.label) {
            return location.pageItem.label;
        }
        const percentage = Math.round((location.percentage || 0) * 100);
        return `${percentage}%`;
    };

    const handleMinimize = async () => {
        if (!showDesktopWindowControls) return;
        try { await getCurrentWebviewWindow().minimize(); } catch (err) {  }
    };
    const handleMaximize = async () => {
        if (!showDesktopWindowControls) return;
        try {
            const win = getCurrentWebviewWindow();
            if (isMaximized) await win.unmaximize(); else await win.maximize();
        } catch (err) {  }
    };
    const handleClose = async () => {
        if (!showDesktopWindowControls) return;
        try { await getCurrentWebviewWindow().close(); } catch (err) {  }
    };

    const menuItems: Array<{
        label: string;
        icon: React.ReactNode;
        onClick: () => void;
        active?: boolean;
        disabled?: boolean;
        mobileOnly?: boolean;
        ariaLabel?: string;
    }> = [
            { label: "Search", icon: <Search className="w-5 h-5" />, onClick: onToggleSearch, active: activePanel === "search", mobileOnly: true },
            { label: "Bookmark", icon: <BookmarkIcon className="w-5 h-5" />, onClick: () => onAddBookmark?.(), active: isCurrentPageBookmarked, mobileOnly: true },
            { label: "Reading Settings", icon: <Type className="w-5 h-5" />, onClick: onToggleSettings, active: activePanel === "settings", mobileOnly: true },
            ...(onToggleAnnotationPanel ? [{
                label: "Annotation settings",
                ariaLabel: "Open annotation settings",
                icon: <Pencil className="w-5 h-5" />,
                onClick: onToggleAnnotationPanel,
                active: Boolean(annotationPanelOpen),
                mobileOnly: true,
            }] : []),
            { label: "Annotations & Notes", icon: <BookmarkIcon className="w-5 h-5" />, onClick: onToggleBookmarks, active: activePanel === "bookmarks" },
            { label: "Book Info", icon: <Info className="w-5 h-5" />, onClick: onToggleInfo, active: activePanel === "info" },
        ];

    if (onToggleFullscreen && !isMobileRuntime) {
        menuItems.push({
            label: fullscreen ? "Exit Fullscreen" : "Fullscreen",
            icon: fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />,
            onClick: onToggleFullscreen,
            active: fullscreen,
        });
    }

    if (onPresent && !isMobileRuntime) {
        menuItems.push({ label: "Present", icon: <Presentation className="w-4 h-4" />, onClick: onPresent });
    }
    if (onPrint && !isMobileRuntime) {
        menuItems.push({ label: "Print…", icon: <Printer className="w-4 h-4" />, onClick: onPrint });
    }

    if (onToggleImmersion) {
        menuItems.push({
            label: immersionMode ? "Exit Immersion" : "Immersion Reading",
            icon: <Headphones className={cn("w-5 h-5", immersionMode && "fill-current")} />,
            onClick: onToggleImmersion,
            active: immersionMode,
            mobileOnly: true,
        });
    }
    if (onToggleSpeedRead) {
        menuItems.push({
            label: speedReadMode ? "Exit Speed Read" : "Speed Read",
            icon: <Zap className="w-5 h-5" />,
            onClick: onToggleSpeedRead,
            active: speedReadMode,
            mobileOnly: true,
        });
    }

    const activeAnnotationTool = activeTool ?? "none";
    const annotationToolMeta = ANNOTATION_TOOL_META[activeAnnotationTool];
    const ActiveAnnotationIcon = annotationToolMeta.Icon;
    const annotationToolActive = activeAnnotationTool !== "none";

    const scheduleSuppressionExpiry = () => {
        if (!suppressToolClickRef.current) return;
        clearSuppressClick();
        suppressClickTimerRef.current = setTimeout(() => {
            suppressClickTimerRef.current = null;
            suppressToolClickRef.current = false;
            longPressActivatedRef.current = false;
        }, CLICK_SUPPRESSION_WINDOW_MS);
    };

    const activateLongPressSettings = () => {
        longPressOriginRef.current = null;
        longPressActivatedRef.current = true;
        suppressToolClickRef.current = true;
        clearSuppressClick();
        onToggleAnnotationPanelRef.current?.();
    };

    const handleAnnotationToolPointerEnd = () => {
        clearLongPress();
        if (longPressActivatedRef.current) scheduleSuppressionExpiry();
    };

    const handleAnnotationToolClick = () => {
        if (suppressToolClickRef.current) {
            clearSuppressClick();
            suppressToolClickRef.current = false;
            return;
        }
        onToggleAnnotationTool?.();
    };

    const handleAnnotationToolKeyDown = () => {
        clearAnnotationGesture();
    };

    const handleAnnotationToolPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
        clearAnnotationGesture();
        if (!onToggleAnnotationPanel) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        longPressOriginRef.current = { x: event.clientX, y: event.clientY };
        longPressTimerRef.current = setTimeout(() => {
            longPressTimerRef.current = null;
            activateLongPressSettings();
        }, LONG_PRESS_DELAY_MS);
    };

    const handleAnnotationToolPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
        if (longPressTimerRef.current === null) return;
        const origin = longPressOriginRef.current;
        if (!origin) return;
        const deltaX = event.clientX - origin.x;
        const deltaY = event.clientY - origin.y;
        if (deltaX * deltaX + deltaY * deltaY > LONG_PRESS_MOVE_TOLERANCE_PX * LONG_PRESS_MOVE_TOLERANCE_PX) {
            clearLongPress();
        }
    };

    const handleAnnotationToolContextMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
        if (!onToggleAnnotationPanel) return;
        event.preventDefault();
        if (longPressTimerRef.current !== null) {
            clearLongPress();
            activateLongPressSettings();
            return;
        }
        if (longPressActivatedRef.current) return;
        onToggleAnnotationPanel();
    };

    return (
        <div
            // This bar draws the window controls for the reader, so it is also the
            // drag handle. Reader windows are frameless (like the main window), and
            // without a drag region they could not be moved at all. "deep": the
            // whole bar drags, not only the strip its row leaves uncovered; buttons
            // still click. Double-click maximizes through the drag region itself.
            data-tauri-drag-region={showDesktopWindowControls ? "deep" : undefined}
            className={cn(
                "w-full z-[var(--z-reader-sheet)] select-none reader-toolbar relative",
                "border-b border-[var(--color-border)] bg-[var(--color-surface)]",
                "pt-[max(var(--safe-area-top),2px)] lg:pt-0",
                className
            )}
        >
            <div className="h-12 lg:h-11 flex items-center gap-1 pl-3 pr-2">

                <div className="flex items-center gap-1 min-w-0 flex-1 lg:flex-none lg:max-w-[480px]">
                    <button
                        onClick={onBack}
                        data-tauri-drag-region={undefined}
                        className={cn(ICON_BUTTON_CLASS, "mr-1 sm:mr-2 shrink-0 text-[color:var(--color-text-primary)]")}
                        aria-label="Back to Library"
                        title="Back to Library"
                    >
                        <ArrowLeft className="w-5 h-5" />
                    </button>

                    <div className="flex-1 min-w-0 text-left overflow-hidden pr-1 sm:pr-2">
                        <h1
                            data-tauri-drag-region={undefined}
                            className="text-xs sm:text-sm truncate leading-tight text-[color:var(--color-text-primary)]"
                            title={metadata?.title}
                        >
                            {metadata?.title || "Loading..."}
                        </h1>
                        {formatLocation() && (
                            <div
                                className="text-[10px] sm:text-[11px] truncate font-mono mt-0.5 leading-tight text-[color:var(--color-text-secondary)]"
                            >
                                {formatLocation()}
                            </div>
                        )}
                    </div>
                </div>

                {/* Center Spacer (Desktop only to prevent taking mobile title space) */}
                <div className="hidden lg:block flex-1 min-w-0 pointer-events-none" />

                <div className="hidden sm:flex items-center gap-0.5 mr-0.5">
                    <ToolbarButton onClick={onToggleSearch} active={activePanel === "search"} title="Search" aria-label="Search">
                        <Search className="w-5 h-5" />
                    </ToolbarButton>

                    {onAddBookmark && (
                        <ToolbarButton
                            onClick={onAddBookmark}
                            active={isCurrentPageBookmarked}
                            title={isCurrentPageBookmarked ? "Remove Bookmark" : "Add Bookmark"}
                            aria-label={isCurrentPageBookmarked ? "Remove Bookmark" : "Add Bookmark"}
                        >
                            <BookmarkIcon className={cn("w-5 h-5", isCurrentPageBookmarked ? "fill-current" : "")} />
                        </ToolbarButton>
                    )}

                    {onToggleImmersion && (
                        <ToolbarButton
                            onClick={onToggleImmersion}
                            active={immersionMode}
                            title={immersionMode ? "Exit Immersion Reading" : "Immersion Reading"}
                            aria-label={immersionMode ? "Exit Immersion Reading" : "Immersion Reading"}
                        >
                            <Headphones className={cn("w-5 h-5", immersionMode && "fill-current")} />
                        </ToolbarButton>
                    )}
                    {onToggleSpeedRead && (
                        <ToolbarButton
                            onClick={onToggleSpeedRead}
                            active={speedReadMode}
                            title={speedReadMode ? "Exit Speed Read" : "Speed Read"}
                            aria-label={speedReadMode ? "Exit Speed Read" : "Speed Read"}
                        >
                            <Zap className="w-5 h-5" />
                        </ToolbarButton>
                    )}

                    <ToolbarButton onClick={onToggleSettings} active={activePanel === "settings"} title="Reading Settings" aria-label="Reading Settings">
                        <Type className="w-5 h-5" />
                    </ToolbarButton>
                </div>

                <div className="sm:hidden">
                    <ToolbarButton onClick={onToggleSettings} active={activePanel === "settings"} title="Reading Settings" aria-label="Reading Settings">
                        <Type className="w-5 h-5" />
                    </ToolbarButton>
                </div>

                {(onToggleAnnotationTool || onToggleAnnotationPanel) && (
                    <div className="flex items-center">
                        {onToggleAnnotationTool && (
                            <ToolbarButton
                                onClick={handleAnnotationToolClick}
                                onPointerDown={handleAnnotationToolPointerDown}
                                onPointerUp={handleAnnotationToolPointerEnd}
                                onPointerCancel={handleAnnotationToolPointerEnd}
                                onPointerLeave={handleAnnotationToolPointerEnd}
                                onPointerMove={handleAnnotationToolPointerMove}
                                onContextMenu={handleAnnotationToolContextMenu}
                                onKeyDown={handleAnnotationToolKeyDown}
                                active={annotationToolActive}
                                title={`${annotationToolMeta.label} tool`}
                                aria-label={`${annotationToolMeta.label} tool`}
                            >
                                <ActiveAnnotationIcon className="w-5 h-5" />
                            </ToolbarButton>
                        )}
                        {onToggleAnnotationPanel && (
                            <button
                                type="button"
                                onClick={(event) => {
                                    event.stopPropagation();
                                    onToggleAnnotationPanel();
                                }}
                                className={cn(
                                    ICON_BUTTON_CLASS,
                                    annotationPanelOpen ? ICON_BUTTON_ACTIVE_CLASS : ICON_BUTTON_INACTIVE_CLASS,
                                )}
                                title="Annotation settings"
                                aria-label="Annotation settings"
                                aria-expanded={Boolean(annotationPanelOpen)}
                                aria-controls={READER_ANNOTATION_SETTINGS_ID}
                            >
                                <ChevronDown className="w-4 h-4" />
                            </button>
                        )}
                    </div>
                )}

                <button
                    ref={menuButtonRef}
                    onClick={onToggleMenu}
                    className={cn(ICON_BUTTON_CLASS, isMenuOpen && ICON_BUTTON_ACTIVE_CLASS, "text-[color:var(--color-text-primary)]")}
                    aria-label="More options"
                >
                    <EllipsisVertical className="w-5 h-5" />
                </button>

                <MobileMenu
                    isOpen={isMenuOpen}
                    onClose={onToggleMenu}
                    items={menuItems}
                    triggerRef={menuButtonRef}
                />

                {showDesktopWindowControls && (
                    <div className="hidden lg:flex items-center ml-3 pl-3 border-l border-[var(--color-border)]">
                        <button onClick={handleMinimize} className={cn(ICON_BUTTON_CLASS, "!w-11 text-[color:var(--color-text-primary)]")} aria-label="Minimize"><Minus className="w-4 h-4" /></button>
                        <button onClick={handleMaximize} className={cn(ICON_BUTTON_CLASS, "!w-11 text-[color:var(--color-text-primary)]")} aria-label={isMaximized ? "Restore" : "Maximize"}><Maximize2 className="w-4 h-4" /></button>
                        <button onClick={handleClose} className={cn(ICON_BUTTON_CLASS, "!w-11 text-[color:var(--color-text-primary)] hover:text-[color:var(--color-error)]")} aria-label="Close"><X className="w-4 h-4" /></button>
                    </div>
                )}
            </div>
        </div>
    );
}

export default WindowTitlebar;

import { BookOpen, Copy } from "lucide-react";
import { MIN_SELECTION_HEIGHT, type TextSelection } from "../lib/selection-payload";
import { HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS } from "./highlights/HighlightPopover";

interface SelectionBubbleProps {
    selection: TextSelection;
    onDefine: () => void;
    onCopy: () => void;
}

/**
 * Copy and Define actions for a text selection, shared by PDF and reflowable
 * text. Highlights use the annotation tools and HighlightPopover.
 */
export function SelectionBubble({ selection, onDefine, onCopy }: SelectionBubbleProps) {
    const { x, y, height } = selection.position;
    const selectionHeight = height ?? MIN_SELECTION_HEIGHT;
    const above = y > 140;
    return (
        <div
            role="toolbar"
            aria-label="Selection actions"
            // Keep the selection: a mousedown here would collapse it.
            onPointerDown={(e) => e.preventDefault()}
            className="fixed z-[170] grid grid-cols-2 gap-1.5 border-2 border-[var(--color-border)] bg-[var(--color-surface)] p-1.5"
            style={{
                left: Math.min(Math.max(x, 110), window.innerWidth - 110),
                top: above ? y - 8 : y + selectionHeight + 8,
                transform: above ? "translate(-50%, -100%)" : "translateX(-50%)",
            }}
        >
            <button type="button" className={HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS} onClick={onCopy}>
                <Copy className="w-4 h-4 mr-2" /> Copy
            </button>
            <button type="button" className={HIGHLIGHT_POPOVER_ACTION_BUTTON_CLASS} onClick={onDefine}>
                <BookOpen className="w-4 h-4 mr-2" /> Define
            </button>
        </div>
    );
}

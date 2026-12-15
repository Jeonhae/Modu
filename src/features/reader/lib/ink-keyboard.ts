export type InkShortcutAction = "undo" | "redo";

interface EditableTargetLike {
    tagName?: string;
    isContentEditable?: boolean;
    parentElement?: EditableTargetLike | null;
    closest?: (selector: string) => { getAttribute?: (name: string) => string | null } | null;
}

/**
 * True when a keyboard event originates from a field where the browser owns
 * undo/redo (inputs, textareas, selects, and contenteditable regions).
 */
export function isInkShortcutEditableTarget(target: EventTarget | null | undefined): boolean {
    if (!target || typeof target !== "object") return false;
    let element = target as unknown as EditableTargetLike;
    if (!element.tagName && element.parentElement) element = element.parentElement;
    const tag = typeof element.tagName === "string" ? element.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select") return true;
    if (element.isContentEditable === true) return true;
    if (typeof element.closest === "function") {
        const editable = element.closest("[contenteditable]");
        if (editable) {
            const value = editable.getAttribute?.("contenteditable");
            if (value === null || value === undefined) return true;
            const normalized = value.toLowerCase();
            if (normalized === "" || normalized === "true" || normalized === "plaintext-only") return true;
        }
    }
    return false;
}

export function getInkShortcutAction(event: {
    key: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
}): InkShortcutAction | null {
    if (!event.ctrlKey && !event.metaKey) return null;
    const key = event.key.toLowerCase();
    if (key === "z") return event.shiftKey ? "redo" : "undo";
    if (event.ctrlKey && key === "y") return "redo";
    return null;
}

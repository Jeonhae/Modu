export interface ReflowCaret {
    node: Node;
    offset: number;
}

function isTextNode(node: Node | null | undefined): node is Text {
    return Boolean(node && node.nodeType === 3);
}

function caretFromRange(range: Range | null | undefined): ReflowCaret | null {
    if (!range) return null;
    const node = range.startContainer as Node | null;
    if (!isTextNode(node)) return null;
    const offset = range.startOffset;
    if (typeof offset !== "number" || !Number.isFinite(offset)) return null;
    return { node, offset };
}

export function resolveCaretFromPoint(doc: Document, x: number, y: number): ReflowCaret | null {
    if (!doc || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    try {
        if (typeof (doc as any).caretRangeFromPoint === "function") {
            const range = (doc as any).caretRangeFromPoint(x, y) as Range | null | undefined;
            if (range) {
                return caretFromRange(range);
            }
        }
        if (typeof (doc as any).caretPositionFromPoint === "function") {
            const position = (doc as any).caretPositionFromPoint(x, y);
            if (!position) return null;
            const node = position.offsetNode as Node | null | undefined;
            if (!isTextNode(node)) return null;
            const offset = position.offset ?? 0;
            if (typeof offset !== "number" || !Number.isFinite(offset)) return null;
            return { node, offset };
        }
    } catch {
        return null;
    }
    return null;
}

export function setSelectionFromCaret(
    doc: Document,
    anchor: ReflowCaret,
    focus: ReflowCaret,
): boolean {
    if (!doc) return false;
    let selection: Selection | null = null;
    try {
        selection = doc.getSelection?.() ?? null;
    } catch {
        return false;
    }
    if (!selection) return false;
    try {
        if (typeof selection.setBaseAndExtent === "function") {
            selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
            return true;
        }
        const range = doc.createRange();
        range.setStart(anchor.node, anchor.offset);
        range.setEnd(focus.node, focus.offset);
        if (range.collapsed && (anchor.node !== focus.node || anchor.offset > focus.offset)) {
            range.setStart(focus.node, focus.offset);
            range.setEnd(anchor.node, anchor.offset);
        }
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
    } catch {
        return false;
    }
}

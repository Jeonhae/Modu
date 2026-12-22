export interface ReflowCaret {
    node: Node;
    offset: number;
}

interface SimpleRect {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
}

const NON_CONTENT_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "HEAD",
    "TITLE",
    "META",
    "LINK",
]);

function isTextNode(node: Node | null | undefined): node is Text {
    return Boolean(node && node.nodeType === 3);
}

function isElementNode(node: Node | null | undefined): node is Element {
    return Boolean(node && node.nodeType === 1);
}

function caretFromRange(range: Range | null | undefined): ReflowCaret | null {
    if (!range) return null;
    const node = range.startContainer as Node | null;
    if (!isTextNode(node)) return null;
    const offset = range.startOffset;
    if (typeof offset !== "number" || !Number.isFinite(offset)) return null;
    return { node, offset };
}

function normalizeRect(value: any): SimpleRect | null {
    if (!value) return null;
    const left = Number(value.left);
    const top = Number(value.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
    let width = Number(value.width);
    let height = Number(value.height);
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
        width = Number(value.right) - left;
        height = Number(value.bottom) - top;
    }
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
    if (width <= 0 && height <= 0) return null;
    if (width < 0) width = 0;
    if (height < 0) height = 0;
    return {
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
    };
}

function isSelectableTextNode(node: Text): boolean {
    return typeof node.data === "string" && node.data.trim().length > 0;
}

function collectTextNodes(root: Node, out: Text[]): void {
    if (!root) return;
    if (isTextNode(root)) {
        if (isSelectableTextNode(root)) out.push(root);
        return;
    }
    if (isElementNode(root)) {
        const tag = (root.tagName || root.nodeName || "").toUpperCase();
        if (NON_CONTENT_TAGS.has(tag)) return;
    } else if (root.nodeType !== 9 && root.nodeType !== 11) {
        return;
    }
    for (let child = root.firstChild; child; child = child.nextSibling) {
        collectTextNodes(child, out);
    }
}

function collectSelectableTextNodes(doc: Document): Text[] {
    const root = doc?.body ?? doc?.documentElement;
    const out: Text[] = [];
    if (root) collectTextNodes(root, out);
    return out;
}

function getTextRects(doc: Document, node: Text): SimpleRect[] {
    const rects: SimpleRect[] = [];
    try {
        const range = doc.createRange();
        range.setStart(node, 0);
        range.setEnd(node, node.data.length);
        if (typeof range.getClientRects === "function") {
            const raw = range.getClientRects();
            if (raw) {
                for (let index = 0; index < raw.length; index += 1) {
                    const rect = normalizeRect(raw[index]);
                    if (rect) rects.push(rect);
                }
            }
        }
        if (rects.length === 0 && typeof range.getBoundingClientRect === "function") {
            const rect = normalizeRect(range.getBoundingClientRect());
            if (rect) rects.push(rect);
        }
    } catch {
    }
    if (rects.length > 0) return rects;

    let parent: Node | null = node.parentNode;
    let depth = 0;
    while (parent && depth < 4) {
        if (isElementNode(parent)) {
            try {
                const rect = normalizeRect(
                    typeof parent.getBoundingClientRect === "function"
                        ? parent.getBoundingClientRect()
                        : null,
                );
                if (rect) {
                    rects.push(rect);
                    break;
                }
            } catch {
            }
            depth += 1;
        }
        parent = parent.parentNode;
    }
    return rects;
}

function rectDistanceSquared(rect: SimpleRect, x: number, y: number): number {
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    return dx * dx + dy * dy;
}

function clampOffset(offset: number, length: number): number {
    if (!Number.isFinite(offset)) return 0;
    return Math.max(0, Math.min(length, Math.round(offset)));
}

function hintCaretFromElement(
    element: Element,
    offset: number,
): ReflowCaret | null {
    const tag = (element.tagName || element.nodeName || "").toUpperCase();
    if (tag === "BODY" || tag === "HTML" || tag === "HEAD" || NON_CONTENT_TAGS.has(tag)) {
        return null;
    }
    const texts: Text[] = [];
    collectTextNodes(element, texts);
    if (texts.length === 0) return null;
    const childCount = element.childNodes ? element.childNodes.length : 0;
    if (offset <= 0) {
        return { node: texts[0], offset: 0 };
    }
    if (offset >= childCount && childCount > 0) {
        const last = texts[texts.length - 1];
        return { node: last, offset: last.data.length };
    }
    if (childCount > 0 && offset > 0 && offset < childCount) {
        const after = element.childNodes[offset];
        const afterTexts: Text[] = [];
        if (after) collectTextNodes(after, afterTexts);
        if (afterTexts.length > 0) {
            return { node: afterTexts[0], offset: 0 };
        }
        const before = element.childNodes[offset - 1];
        const beforeTexts: Text[] = [];
        if (before) collectTextNodes(before, beforeTexts);
        if (beforeTexts.length > 0) {
            const last = beforeTexts[beforeTexts.length - 1];
            return { node: last, offset: last.data.length };
        }
    }
    return null;
}

function hasTextGeometryOutsidePoint(
    doc: Document,
    element: Element,
    x: number,
    y: number,
): boolean {
    const texts: Text[] = [];
    collectTextNodes(element, texts);
    let hasGeometry = false;
    for (const node of texts) {
        for (const rect of getTextRects(doc, node)) {
            hasGeometry = true;
            if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) {
                return false;
            }
        }
    }
    return hasGeometry;
}

function findNearestTextBoundary(doc: Document, x: number, y: number): ReflowCaret | null {
    const texts = collectSelectableTextNodes(doc);
    if (texts.length === 0) return null;

    let best: {
        node: Text;
        rect: SimpleRect;
        startOffset: number;
        endOffset: number;
        distance: number;
    } | null = null;

    for (const node of texts) {
        const rects = getTextRects(doc, node);
        if (rects.length === 0) continue;
        const total = node.data.length;
        for (let index = 0; index < rects.length; index += 1) {
            const rect = rects[index];
            const distance = rectDistanceSquared(rect, x, y);
            if (!best || distance < best.distance) {
                best = {
                    node,
                    rect,
                    startOffset: rects.length === 1 ? 0 : Math.round((total * index) / rects.length),
                    endOffset: rects.length === 1 ? total : Math.round((total * (index + 1)) / rects.length),
                    distance,
                };
            }
        }
    }

    if (!best) {
        const first = texts[0];
        return { node: first, offset: 0 };
    }

    const total = best.node.data.length;
    let offset: number;
    if (x < best.rect.left || y < best.rect.top) {
        offset = best.startOffset;
    } else if (x > best.rect.right || y > best.rect.bottom) {
        offset = best.endOffset;
    } else if (best.rect.width > 0 && best.endOffset > best.startOffset) {
        const ratio = Math.max(0, Math.min(1, (x - best.rect.left) / best.rect.width));
        offset = best.startOffset + (best.endOffset - best.startOffset) * ratio;
    } else {
        offset = best.startOffset;
    }
    return { node: best.node, offset: clampOffset(offset, total) };
}

export function resolveCaretFromPoint(doc: Document, x: number, y: number): ReflowCaret | null {
    if (!doc || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    let hintContainer: Node | null = null;
    let hintOffset: number | null = null;

    try {
        if (typeof (doc as any).caretRangeFromPoint === "function") {
            const range = (doc as any).caretRangeFromPoint(x, y) as Range | null | undefined;
            if (range) {
                const node = range.startContainer as Node | null;
                if (isTextNode(node)) {
                    const caret = caretFromRange(range);
                    if (caret) return caret;
                } else if (node) {
                    hintContainer = node;
                    hintOffset = typeof range.startOffset === "number" ? range.startOffset : null;
                }
            }
        }
    } catch {
    }

    if (!hintContainer) {
        try {
            if (typeof (doc as any).caretPositionFromPoint === "function") {
                const position = (doc as any).caretPositionFromPoint(x, y);
                if (position) {
                    const node = position.offsetNode as Node | null | undefined;
                    if (isTextNode(node)) {
                        const offset = position.offset ?? 0;
                        if (typeof offset === "number" && Number.isFinite(offset)) {
                            return { node, offset };
                        }
                    } else if (node) {
                        hintContainer = node;
                        hintOffset = typeof position.offset === "number" && Number.isFinite(position.offset)
                            ? position.offset
                            : null;
                    }
                }
            }
        } catch {
        }
    }

    if (hintContainer && hintOffset !== null && isElementNode(hintContainer)) {
        const outsideTextGeometry = hasTextGeometryOutsidePoint(doc, hintContainer, x, y);
        if (!outsideTextGeometry) {
            const hinted = hintCaretFromElement(hintContainer, hintOffset);
            if (hinted) return hinted;
        }
    }

    return findNearestTextBoundary(doc, x, y);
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

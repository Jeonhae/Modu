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

interface BlockCandidate {
    block: Element;
    texts: Text[];
}

interface TextCandidate {
    node: Text;
    rect: SimpleRect | null;
    lineRects: SimpleRect[];
    lineIndex: number;
}

interface CaretQueryResult {
    caret: ReflowCaret | null;
    hintContainer: Node | null;
    hintOffset: number | null;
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

const BLOCK_TAGS = new Set([
    "ADDRESS",
    "ARTICLE",
    "ASIDE",
    "BLOCKQUOTE",
    "BODY",
    "CAPTION",
    "DD",
    "DETAILS",
    "DIALOG",
    "DIV",
    "DL",
    "DT",
    "FIELDSET",
    "FIGCAPTION",
    "FIGURE",
    "FOOTER",
    "FORM",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "HEADER",
    "HTML",
    "LI",
    "MAIN",
    "NAV",
    "OL",
    "P",
    "PRE",
    "SECTION",
    "SUMMARY",
    "TABLE",
    "TBODY",
    "TD",
    "TFOOT",
    "TH",
    "THEAD",
    "TR",
    "UL",
]);

const MAX_CANDIDATE_BLOCKS = 8;
const MAX_CANDIDATE_TEXT_NODES = 64;
const MAX_TEXTS_PER_BLOCK = 24;
const RECT_EPSILON = 0.5;

function isTextNode(node: Node | null | undefined): node is Text {
    return Boolean(node && node.nodeType === 3);
}

function isElementNode(node: Node | null | undefined): node is Element {
    return Boolean(node && node.nodeType === 1);
}

function tagNameOf(element: Element): string {
    return (element.tagName || element.nodeName || "").toUpperCase();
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

function isHiddenOrNonContentElement(element: Element, doc: Document): boolean {
    const tag = tagNameOf(element);
    if (NON_CONTENT_TAGS.has(tag)) return true;
    try {
        if (element.hasAttribute("hidden")) return true;
        const ariaHidden = element.getAttribute("aria-hidden");
        if (ariaHidden && ariaHidden.toLowerCase() === "true") return true;
    } catch {
    }
    const inlineStyle = (element as HTMLElement).style;
    if (inlineStyle) {
        const display = (inlineStyle.display || "").toLowerCase();
        const visibility = (inlineStyle.visibility || "").toLowerCase();
        if (display === "none" || visibility === "hidden" || visibility === "collapse") {
            return true;
        }
    }
    try {
        const view = doc.defaultView
            ?? (typeof window !== "undefined" ? window : null);
        const computed = view?.getComputedStyle?.(element);
        if (computed) {
            const display = (computed.display || "").toLowerCase();
            const visibility = (computed.visibility || "").toLowerCase();
            if (display === "none" || visibility === "hidden" || visibility === "collapse") {
                return true;
            }
        }
    } catch {
    }
    return false;
}

function buildBlockCandidates(doc: Document): BlockCandidate[] {
    const root = doc?.body ?? doc?.documentElement;
    if (!root) return [];
    const buckets = new Map<Element, Text[]>();
    const order: Element[] = [];

    const visit = (node: Node, currentBlock: Element | null, isRoot: boolean): void => {
        if (isTextNode(node)) {
            if (!currentBlock || !isSelectableTextNode(node)) return;
            let list = buckets.get(currentBlock);
            if (!list) {
                list = [];
                buckets.set(currentBlock, list);
                order.push(currentBlock);
            }
            list.push(node);
            return;
        }
        if (isElementNode(node)) {
            if (isHiddenOrNonContentElement(node, doc)) return;
            let block = currentBlock;
            if (isRoot || BLOCK_TAGS.has(tagNameOf(node)) || block === null) {
                block = node;
            }
            for (let child = node.firstChild; child; child = child.nextSibling) {
                visit(child, block, false);
            }
            return;
        }
        if (node.nodeType === 9 || node.nodeType === 11) {
            for (let child = node.firstChild; child; child = child.nextSibling) {
                visit(child, currentBlock, false);
            }
        }
    };

    visit(root, isElementNode(root) ? root : null, true);
    const blocks: BlockCandidate[] = [];
    for (const block of order) {
        const texts = buckets.get(block);
        if (texts && texts.length > 0) blocks.push({ block, texts });
    }
    return blocks;
}

function getBlockCandidates(doc: Document): BlockCandidate[] {
    return buildBlockCandidates(doc);
}

function getElementRect(element: Element | null): SimpleRect | null {
    if (!element) return null;
    try {
        return normalizeRect(
            typeof element.getBoundingClientRect === "function"
                ? element.getBoundingClientRect()
                : null,
        );
    } catch {
        return null;
    }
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
            const rect = getElementRect(parent);
            if (rect) {
                rects.push(rect);
                break;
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

function clampValue(value: number, min: number, max: number): number {
    if (value < min) return min;
    if (value > max) return max;
    return value;
}

function clampOffset(offset: number, length: number): number {
    if (!Number.isFinite(offset)) return 0;
    return Math.max(0, Math.min(length, Math.round(offset)));
}

function rectsNearlyEqual(a: SimpleRect, b: SimpleRect): boolean {
    return Math.abs(a.left - b.left) <= RECT_EPSILON
        && Math.abs(a.top - b.top) <= RECT_EPSILON
        && Math.abs(a.right - b.right) <= RECT_EPSILON
        && Math.abs(a.bottom - b.bottom) <= RECT_EPSILON;
}

function hintCaretFromElement(element: Element, offset: number): ReflowCaret | null {
    const tag = tagNameOf(element);
    if (tag === "BODY" || tag === "HTML" || tag === "HEAD" || NON_CONTENT_TAGS.has(tag)) {
        return null;
    }
    const texts: Text[] = [];
    const visit = (node: Node): void => {
        if (isTextNode(node)) {
            if (isSelectableTextNode(node)) texts.push(node);
            return;
        }
        if (isElementNode(node)) {
            if (NON_CONTENT_TAGS.has(tagNameOf(node))) return;
        } else if (node.nodeType !== 9 && node.nodeType !== 11) {
            return;
        }
        for (let child = node.firstChild; child; child = child.nextSibling) visit(child);
    };
    visit(element);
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
        if (after) {
            const collect = (node: Node): void => {
                if (isTextNode(node)) {
                    if (isSelectableTextNode(node)) afterTexts.push(node);
                    return;
                }
                if (isElementNode(node) && NON_CONTENT_TAGS.has(tagNameOf(node))) return;
                for (let child = node.firstChild; child; child = child.nextSibling) collect(child);
            };
            collect(after);
        }
        if (afterTexts.length > 0) {
            return { node: afterTexts[0], offset: 0 };
        }
        const before = element.childNodes[offset - 1];
        const beforeTexts: Text[] = [];
        if (before) {
            const collect = (node: Node): void => {
                if (isTextNode(node)) {
                    if (isSelectableTextNode(node)) beforeTexts.push(node);
                    return;
                }
                if (isElementNode(node) && NON_CONTENT_TAGS.has(tagNameOf(node))) return;
                for (let child = node.firstChild; child; child = child.nextSibling) collect(child);
            };
            collect(before);
        }
        if (beforeTexts.length > 0) {
            const last = beforeTexts[beforeTexts.length - 1];
            return { node: last, offset: last.data.length };
        }
    }
    return null;
}

function queryCaretApis(doc: Document, x: number, y: number): CaretQueryResult {
    let hintContainer: Node | null = null;
    let hintOffset: number | null = null;

    try {
        if (typeof (doc as any).caretRangeFromPoint === "function") {
            const range = (doc as any).caretRangeFromPoint(x, y) as Range | null | undefined;
            if (range) {
                const node = range.startContainer as Node | null;
                if (isTextNode(node)) {
                    const caret = caretFromRange(range);
                    if (caret) return { caret, hintContainer: null, hintOffset: null };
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
                            return { caret: { node, offset }, hintContainer: null, hintOffset: null };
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

    return { caret: null, hintContainer, hintOffset };
}

function getElementFromPoint(doc: Document, x: number, y: number): Element | null {
    try {
        if (typeof (doc as any).elementFromPoint !== "function") return null;
        const element = (doc as any).elementFromPoint(x, y);
        return isElementNode(element) ? element : null;
    } catch {
        return null;
    }
}

function buildCandidateTexts(blocks: BlockCandidate[]): Text[] {
    const capped = blocks.map((entry) => entry.texts.slice(0, MAX_TEXTS_PER_BLOCK));
    const texts: Text[] = [];
    let offset = 0;
    while (texts.length < MAX_CANDIDATE_TEXT_NODES) {
        let added = false;
        for (const blockTexts of capped) {
            if (offset >= blockTexts.length) continue;
            texts.push(blockTexts[offset]);
            added = true;
            if (texts.length >= MAX_CANDIDATE_TEXT_NODES) break;
        }
        if (!added) break;
        offset += 1;
    }
    return texts;
}

function selectCandidateTextNodes(doc: Document, x: number, y: number): Text[] {
    const blocks = getBlockCandidates(doc);
    if (blocks.length === 0) return [];

    const elementAtPoint = getElementFromPoint(doc, x, y);
    let related = blocks;
    if (elementAtPoint) {
        const tag = tagNameOf(elementAtPoint);
        if (tag !== "BODY" && tag !== "HTML") {
            const filtered = blocks.filter((candidate) => {
                const block = candidate.block;
                const elementContainsBlock = typeof elementAtPoint.contains === "function"
                    && elementAtPoint.contains(block);
                const blockContainsElement = block === elementAtPoint
                    || (typeof block.contains === "function" && block.contains(elementAtPoint));
                return elementContainsBlock || blockContainsElement;
            });
            if (filtered.length > 0) related = filtered;
        }
    }

    const measured = related.map((entry, orderIndex) => {
        const rect = getElementRect(entry.block);
        return {
            entry,
            rect,
            orderIndex,
            distance: rect ? rectDistanceSquared(rect, x, y) : Number.POSITIVE_INFINITY,
            area: rect ? rect.width * rect.height : Number.POSITIVE_INFINITY,
        };
    });
    const hasGeometry = measured.some((item) => item.rect !== null);
    if (hasGeometry) {
        measured.sort((a, b) =>
            a.distance - b.distance
            || a.area - b.area
            || a.orderIndex - b.orderIndex
        );
    }
    let ordered = measured.map((item) => item.entry);
    if (ordered.length > MAX_CANDIDATE_BLOCKS) {
        ordered = ordered.slice(0, MAX_CANDIDATE_BLOCKS);
    }
    return buildCandidateTexts(ordered);
}

function findNearestTextCandidate(doc: Document, x: number, y: number): TextCandidate | null {
    const texts = selectCandidateTextNodes(doc, x, y);
    if (texts.length === 0) return null;

    let best: {
        node: Text;
        rect: SimpleRect;
        lineRects: SimpleRect[];
        lineIndex: number;
        distance: number;
    } | null = null;

    for (const node of texts) {
        const rects = getTextRects(doc, node);
        for (let index = 0; index < rects.length; index += 1) {
            const rect = rects[index];
            const distance = rectDistanceSquared(rect, x, y);
            if (!best || distance < best.distance) {
                best = {
                    node,
                    rect,
                    lineRects: rects,
                    lineIndex: index,
                    distance,
                };
            }
        }
    }

    if (best) {
        return {
            node: best.node,
            rect: best.rect,
            lineRects: best.lineRects,
            lineIndex: best.lineIndex,
        };
    }
    return {
        node: texts[0],
        rect: null,
        lineRects: [],
        lineIndex: 0,
    };
}

function getRangeRectsForOffsets(
    doc: Document,
    node: Text,
    start: number,
    end: number,
): SimpleRect[] {
    const from = Math.max(0, Math.min(start, end));
    const to = Math.min(node.data.length, Math.max(start, end));
    if (to <= from) return [];
    const rects: SimpleRect[] = [];
    try {
        const range = doc.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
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
    return rects;
}

function lowerBound(
    low: number,
    high: number,
    predicate: (index: number) => boolean,
): number {
    let lo = low;
    let hi = high;
    while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (predicate(mid)) hi = mid;
        else lo = mid + 1;
    }
    return lo;
}

function tryCharacterOffsetSearch(
    doc: Document,
    node: Text,
    targetRect: SimpleRect,
    pointX: number,
): number | null {
    const total = node.data.length;
    if (total <= 0) return 0;
    const rectCache = new Map<number, SimpleRect | null>();
    const rectAt = (index: number): SimpleRect | null => {
        if (index < 0 || index >= total) return null;
        if (rectCache.has(index)) return rectCache.get(index) ?? null;
        const rects = getRangeRectsForOffsets(doc, node, index, index + 1);
        let picked: SimpleRect | null = null;
        if (rects.length > 0) {
            const targetCenterY = targetRect.top + targetRect.height / 2;
            picked = rects.reduce((best, rect) => {
                const bestDistance = Math.abs(best.top + best.height / 2 - targetCenterY);
                const rectDistance = Math.abs(rect.top + rect.height / 2 - targetCenterY);
                return rectDistance < bestDistance ? rect : best;
            });
        }
        rectCache.set(index, picked);
        return picked;
    };

    const firstRect = rectAt(0);
    const lastRect = rectAt(total - 1);
    if (!firstRect || !lastRect) return null;
    if (total > 1 && rectsNearlyEqual(firstRect, lastRect)) return null;

    const rectCenterY = (rect: SimpleRect): number => rect.top + rect.height / 2;
    const lineStart = lowerBound(0, total, (index) => {
        const rect = rectAt(index);
        return Boolean(rect && rectCenterY(rect) >= targetRect.top - RECT_EPSILON);
    });
    const lineEnd = lowerBound(lineStart, total, (index) => {
        const rect = rectAt(index);
        return Boolean(rect && rectCenterY(rect) >= targetRect.bottom - RECT_EPSILON);
    });
    if (lineEnd <= lineStart) return null;

    const clampedX = clampValue(pointX, targetRect.left, targetRect.right);
    const insertion = lowerBound(lineStart, lineEnd, (index) => {
        const rect = rectAt(index);
        if (!rect) return false;
        const center = rect.left + rect.width / 2;
        return center >= clampedX;
    });
    return clampOffset(insertion, total);
}

function tryPrefixOffsetSearch(
    doc: Document,
    node: Text,
    targetRect: SimpleRect,
    pointX: number,
): number | null {
    const total = node.data.length;
    if (total <= 0) return 0;
    const prefixCache = new Map<number, SimpleRect[]>();
    const prefixRects = (count: number): SimpleRect[] => {
        if (count <= 0) return [];
        const cached = prefixCache.get(count);
        if (cached) return cached;
        const rects = getRangeRectsForOffsets(doc, node, 0, Math.min(count, total));
        prefixCache.set(count, rects);
        return rects;
    };
    const reachesLineAtOrBelow = (count: number, thresholdY: number): boolean => {
        const rects = prefixRects(count);
        for (const rect of rects) {
            if (rect.top + rect.height / 2 >= thresholdY) return true;
        }
        return false;
    };

    const lineStartCount = lowerBound(1, total + 1, (count) =>
        reachesLineAtOrBelow(count, targetRect.top - RECT_EPSILON)
    );
    if (lineStartCount > total) return null;
    const lineStart = Math.max(0, lineStartCount - 1);

    const nextLineCount = lowerBound(Math.max(1, lineStartCount), total + 1, (count) =>
        reachesLineAtOrBelow(count, targetRect.bottom - RECT_EPSILON)
    );
    const lineEnd = nextLineCount <= total ? Math.max(lineStart, nextLineCount - 1) : total;
    if (lineEnd < lineStart) return null;

    const clampedX = clampValue(pointX, targetRect.left, targetRect.right);
    if (lineEnd > lineStart + 1) {
        const lastRectForCount = (count: number): SimpleRect | null => {
            const rects = prefixRects(count);
            if (rects.length === 0) return null;
            return rects[rects.length - 1];
        };
        const firstLineRect = lastRectForCount(lineStart + 1);
        const lastLineRect = lastRectForCount(lineEnd);
        if (
            firstLineRect
            && lastLineRect
            && Math.abs(firstLineRect.right - lastLineRect.right) > RECT_EPSILON
        ) {
            const offsetForX = (offset: number): number | null => {
                if (offset <= lineStart) return targetRect.left;
                if (offset >= lineEnd) return lastLineRect.right;
                const rect = lastRectForCount(offset);
                return rect ? rect.right : null;
            };
            const firstAtOrAfter = lowerBound(lineStart, lineEnd + 1, (offset) => {
                const x = offsetForX(offset);
                return x !== null && x >= clampedX;
            });
            const candidates: number[] = [];
            if (firstAtOrAfter <= lineEnd) candidates.push(firstAtOrAfter);
            if (firstAtOrAfter - 1 >= lineStart) candidates.push(firstAtOrAfter - 1);
            let bestOffset: number | null = null;
            let bestDistance = Number.POSITIVE_INFINITY;
            for (const candidate of candidates) {
                const x = offsetForX(candidate);
                if (x === null) continue;
                const distance = Math.abs(x - clampedX);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    bestOffset = candidate;
                }
            }
            if (bestOffset !== null) return clampOffset(bestOffset, total);
        }
    }

    const ratio = targetRect.width > 0
        ? clampValue((clampedX - targetRect.left) / targetRect.width, 0, 1)
        : 0;
    return clampOffset(lineStart + Math.round((lineEnd - lineStart) * ratio), total);
}

function resolveOffsetWithinTextNode(
    doc: Document,
    candidate: TextCandidate,
    targetRect: SimpleRect,
    clampedX: number,
    originalX: number,
    originalY: number,
): number {
    const total = candidate.node.data.length;
    if (total <= 0) return 0;

    const charOffset = tryCharacterOffsetSearch(doc, candidate.node, targetRect, clampedX);
    if (charOffset !== null) return clampOffset(charOffset, total);

    const prefixOffset = tryPrefixOffsetSearch(doc, candidate.node, targetRect, clampedX);
    if (prefixOffset !== null) return clampOffset(prefixOffset, total);

    if (candidate.lineRects.length > 1) {
        const lineCount = candidate.lineRects.length;
        const start = Math.round((total * candidate.lineIndex) / lineCount);
        const end = Math.round((total * (candidate.lineIndex + 1)) / lineCount);
        if (originalX < targetRect.left || originalY < targetRect.top) return clampOffset(start, total);
        if (originalX > targetRect.right || originalY > targetRect.bottom) return clampOffset(end, total);
        const ratio = targetRect.width > 0
            ? clampValue((clampedX - targetRect.left) / targetRect.width, 0, 1)
            : 0;
        return clampOffset(start + (end - start) * ratio, total);
    }
    if (originalX < targetRect.left || originalY < targetRect.top) return 0;
    if (originalX > targetRect.right || originalY > targetRect.bottom) return total;
    const ratio = targetRect.width > 0
        ? clampValue((clampedX - targetRect.left) / targetRect.width, 0, 1)
        : 0;
    return clampOffset(total * ratio, total);
}

export function resolveCaretFromPoint(doc: Document, x: number, y: number): ReflowCaret | null {
    if (!doc || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    const initial = queryCaretApis(doc, x, y);
    if (initial.caret) return initial.caret;

    const candidate = findNearestTextCandidate(doc, x, y);
    if (!candidate) return null;

    if (!candidate.rect) {
        if (initial.hintContainer && initial.hintOffset !== null && isElementNode(initial.hintContainer)) {
            const hinted = hintCaretFromElement(initial.hintContainer, initial.hintOffset);
            if (hinted) return hinted;
        }
        return { node: candidate.node, offset: 0 };
    }

    const targetRect = candidate.rect;
    const clampedX = clampValue(x, targetRect.left, targetRect.right);
    const clampedY = clampValue(y, targetRect.top, targetRect.bottom);
    const requery = queryCaretApis(doc, clampedX, clampedY);
    if (requery.caret) return requery.caret;

    const offset = resolveOffsetWithinTextNode(
        doc,
        candidate,
        targetRect,
        clampedX,
        x,
        y,
    );
    return { node: candidate.node, offset };
}

export interface ReflowSelectionRange {
    anchor: ReflowCaret;
    focus: ReflowCaret;
}

export type ReflowSelectionGranularity = "word" | "paragraph";

function isWordCharacter(char: string): boolean {
    return Boolean(char) && /[\p{L}\p{N}_]/u.test(char);
}

interface WordSegmentBounds {
    index: number;
    end: number;
    isWordLike: boolean;
}

function collectWordSegments(text: string): WordSegmentBounds[] | null {
    const Segmenter = (Intl as unknown as { Segmenter?: new (
        locales?: string | string[],
        options?: { granularity?: string },
    ) => { segment: (value: string) => Iterable<{ segment: string; index: number; isWordLike?: boolean }> } }).Segmenter;
    if (typeof Segmenter !== "function") return null;
    try {
        const segmenter = new Segmenter(undefined, { granularity: "word" });
        const result: WordSegmentBounds[] = [];
        for (const part of segmenter.segment(text)) {
            if (!part || typeof part.segment !== "string" || typeof part.index !== "number") continue;
            if (part.segment.length <= 0) continue;
            const wordLike = typeof part.isWordLike === "boolean"
                ? part.isWordLike
                : Array.from(part.segment).some((char) => isWordCharacter(char));
            result.push({
                index: part.index,
                end: part.index + part.segment.length,
                isWordLike: wordLike,
            });
        }
        return result.length > 0 ? result : null;
    } catch {
        return null;
    }
}

function wordRangeForTextNode(node: Text, offset: number): ReflowSelectionRange | null {
    const text = node.data;
    const length = text.length;
    if (length <= 0) return null;
    const clamped = Math.max(0, Math.min(length, Math.round(Number.isFinite(offset) ? offset : 0)));
    let reference = Math.min(clamped, length - 1);
    if (reference > 0 && !isWordCharacter(text[reference] ?? "")
        && isWordCharacter(text[reference - 1] ?? "")) {
        reference -= 1;
    }

    const segments = collectWordSegments(text);
    if (segments) {
        const chosenIndex = segments.findIndex(
            (segment) => reference >= segment.index && reference < segment.end,
        );
        let chosen = chosenIndex >= 0
            ? segments[chosenIndex]
            : segments[segments.length - 1];
        if (chosen && !chosen.isWordLike) {
            let previousWord = null;
            for (let index = chosenIndex >= 0 ? chosenIndex - 1 : segments.length - 2; index >= 0; index -= 1) {
                if (segments[index].isWordLike) {
                    previousWord = segments[index];
                    break;
                }
            }
            let nextWord = null;
            const startIndex = chosenIndex >= 0 ? chosenIndex + 1 : segments.length;
            for (let index = startIndex; index < segments.length; index += 1) {
                if (segments[index].isWordLike) {
                    nextWord = segments[index];
                    break;
                }
            }
            chosen = previousWord ?? nextWord ?? chosen;
        }
        if (!chosen || chosen.end <= chosen.index) return null;
        return {
            anchor: { node, offset: chosen.index },
            focus: { node, offset: chosen.end },
        };
    }

    let start = reference;
    let end = reference + 1;
    if (isWordCharacter(text[reference] ?? "")) {
        while (start > 0 && isWordCharacter(text[start - 1] ?? "")) start -= 1;
        while (end < length && isWordCharacter(text[end] ?? "")) end += 1;
    } else if (/\s/.test(text[reference] ?? "")) {
        let foundReference = -1;
        for (let index = reference - 1; index >= 0; index -= 1) {
            if (isWordCharacter(text[index] ?? "")) {
                foundReference = index;
                break;
            }
        }
        if (foundReference < 0) {
            for (let index = reference + 1; index < length; index += 1) {
                if (isWordCharacter(text[index] ?? "")) {
                    foundReference = index;
                    break;
                }
            }
        }
        if (foundReference >= 0) {
            start = foundReference;
            end = foundReference + 1;
            while (start > 0 && isWordCharacter(text[start - 1] ?? "")) start -= 1;
            while (end < length && isWordCharacter(text[end] ?? "")) end += 1;
        } else {
            while (start > 0 && /\s/.test(text[start - 1] ?? "")) start -= 1;
            while (end < length && /\s/.test(text[end] ?? "")) end += 1;
        }
    } else {
        while (start > 0 && !/\s/.test(text[start - 1] ?? "") && !isWordCharacter(text[start - 1] ?? "")) {
            start -= 1;
        }
        while (end < length && !/\s/.test(text[end] ?? "") && !isWordCharacter(text[end] ?? "")) {
            end += 1;
        }
    }
    if (end <= start) return null;
    return {
        anchor: { node, offset: start },
        focus: { node, offset: end },
    };
}

function nearestBlockForParagraph(doc: Document, caret: ReflowCaret): Element | null {
    const node = caret.node;
    let element: Element | null = isElementNode(node)
        ? node
        : node && isElementNode(node.parentElement) ? node.parentElement : null;
    while (element) {
        const tag = tagNameOf(element);
        if (tag === "BODY" || tag === "HTML") break;
        if (BLOCK_TAGS.has(tag)) return element;
        element = isElementNode(element.parentElement) ? element.parentElement : null;
    }
    return isElementNode(doc.body) ? doc.body : isElementNode(doc.documentElement) ? doc.documentElement : null;
}

function paragraphRangeForCaret(doc: Document, caret: ReflowCaret): ReflowSelectionRange | null {
    const block = nearestBlockForParagraph(doc, caret);
    if (!block) return null;
    const texts: Text[] = [];
    const visit = (node: Node): void => {
        if (isTextNode(node)) {
            if (node.data.length > 0) texts.push(node);
            return;
        }
        if (isElementNode(node)) {
            const tag = tagNameOf(node);
            if (NON_CONTENT_TAGS.has(tag)) return;
            if (node !== block && isHiddenOrNonContentElement(node, doc)) return;
        } else if (node.nodeType !== 9 && node.nodeType !== 11) {
            return;
        }
        for (let child = node.firstChild; child; child = child.nextSibling) {
            visit(child);
        }
    };
    visit(block);
    if (texts.length === 0) return null;
    const first = texts[0];
    const last = texts[texts.length - 1];
    return {
        anchor: { node: first, offset: 0 },
        focus: { node: last, offset: last.data.length },
    };
}

/**
 * Expands a caret into a word or paragraph/block selection range. Word
 * boundaries use `Intl.Segmenter` when available (including CJK text) and fall
 * back to Unicode letter/number scanning; paragraph expansion selects all text
 * inside the nearest block ancestor, across text-node boundaries.
 */
export function expandSelectionAtCaret(
    doc: Document,
    caret: ReflowCaret,
    granularity: ReflowSelectionGranularity,
): ReflowSelectionRange | null {
    if (!doc || !caret || !caret.node) return null;
    if (typeof caret.offset !== "number" || !Number.isFinite(caret.offset)) return null;
    const node = caret.node;
    if (granularity === "paragraph") {
        return paragraphRangeForCaret(doc, caret);
    }
    if (!isTextNode(node)) return null;
    return wordRangeForTextNode(node, caret.offset);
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

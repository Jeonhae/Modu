import type {
    InkPointAnchorV2,
    InkReflowPayloadV2,
} from "../../../core/types";
import {
    cfiFromRange,
    elementsAtPoint,
    measureElementRect,
    measureRangeRect,
    prepareTextRange,
    readBox,
    readCaret,
    resolveLocatorTarget,
    textLengthOf,
    type Box,
    type InkAnchorPoint,
    type ReflowAnchorView,
    type ResolvedAnchorTarget,
} from "./ink-anchors";

export const DEFAULT_V2_FONT_SIZE = 18;
const MEDIA_BLOCK_TAGS = new Set(["IMG", "PICTURE", "SVG", "CANVAS", "VIDEO"]);
const V2_BLOCK_SELECTOR = [
    "p", "li", "blockquote", "figure", "figcaption", "img", "picture",
    "div", "section", "article", "aside", "pre", "table", "td", "th",
    "h1", "h2", "h3", "h4", "h5", "h6", "svg", "canvas", "video",
].join(",");
const V2_BLOCK_TAGS = new Set(V2_BLOCK_SELECTOR.split(",").map((tag) => tag.toUpperCase()));

export interface ReflowV2Context {
    view?: ReflowAnchorView | null;
    doc?: Document | null;
    sectionIndex?: number;
    fallbackFontSize?: number | null;
    cache?: ReflowV2MeasurementCache | null;
}

interface CachedBlock {
    element: Element;
    rect: Box;
    area: number;
    /** Computed lazily, only when distance and area tie exactly. */
    depth?: number;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function round5(value: number): number {
    if (!Number.isFinite(value)) return 0;
    const scaled = value * 100000;
    if (!Number.isFinite(scaled)) return value;
    const rounded = Math.round(scaled) / 100000;
    if (!Number.isFinite(rounded)) return value;
    return rounded === 0 ? 0 : rounded;
}

export function isValidReflowV2Anchor(value: unknown): value is InkPointAnchorV2 {
    if (!value || typeof value !== "object") return false;
    const point = value as Record<string, unknown>;
    if (point.kind === "text") {
        return typeof point.cfi === "string" && point.cfi.trim().length > 0
            && isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm);
    }
    if (point.kind === "block") {
        return typeof point.locator === "string" && point.locator.trim().length > 0
            && isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm);
    }
    if (point.kind === "box") {
        return typeof point.locator === "string" && point.locator.trim().length > 0
            && isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
    }
    if (point.kind === "section") {
        return isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
    }
    return false;
}

export function quantizeReflowV2Anchor(anchor: InkPointAnchorV2): InkPointAnchorV2 {
    if (!anchor || typeof anchor !== "object") return anchor;
    if (anchor.kind === "text") {
        return { kind: "text", cfi: anchor.cfi, dxEm: round5(anchor.dxEm), dyEm: round5(anchor.dyEm) };
    }
    if (anchor.kind === "block") {
        return { kind: "block", locator: anchor.locator, dxEm: round5(anchor.dxEm), dyEm: round5(anchor.dyEm) };
    }
    if (anchor.kind === "box") {
        return { kind: "box", locator: anchor.locator, fx: round5(anchor.fx), fy: round5(anchor.fy) };
    }
    if (anchor.kind === "section") {
        return { kind: "section", fx: round5(anchor.fx), fy: round5(anchor.fy) };
    }
    return anchor;
}

function scanBlockCandidates(
    doc: Document,
    measure: (element: Element) => Box | null = measureElementRect,
): CachedBlock[] {
    const candidates: CachedBlock[] = [];
    try {
        for (const element of Array.from(doc.querySelectorAll(V2_BLOCK_SELECTOR))) {
            const rect = measure(element);
            if (!rect) continue;
            candidates.push({ element, rect, area: rect.width * rect.height });
        }
    } catch {
        // Return what was measurable.
    }
    return candidates;
}

/**
 * Per-pass measurement cache for v2 reflow anchor resolution and creation.
 *
 * Reuse one instance across all points/annotations in a single layout pass so
 * computed font sizes, element rects, content-flow boxes and block scans are
 * measured at most once per element/document. The cache assumes a stable
 * layout: call `clear()` whenever layout, styles, font size, zoom,
 * pagination, or the loaded section document changes.
 */
export class ReflowV2MeasurementCache {
    private fonts = new WeakMap<Element, number>();
    private rects = new WeakMap<Element, Box | null>();
    private contentBoxes = new WeakMap<Document, Box | null>();
    private blocks = new WeakMap<Document, readonly CachedBlock[]>();

    clear(): void {
        this.fonts = new WeakMap();
        this.rects = new WeakMap();
        this.contentBoxes = new WeakMap();
        this.blocks = new WeakMap();
    }

    fontFor(element: Element, resolve: () => number): number {
        const cached = this.fonts.get(element);
        if (cached !== undefined) return cached;
        const value = resolve();
        this.fonts.set(element, value);
        return value;
    }

    rectFor(element: Element, measure: () => Box | null): Box | null {
        if (this.rects.has(element)) return this.rects.get(element) ?? null;
        const value = measure();
        this.rects.set(element, value);
        return value;
    }

    contentBoxFor(doc: Document, measure: () => Box | null): Box | null {
        if (this.contentBoxes.has(doc)) return this.contentBoxes.get(doc) ?? null;
        const value = measure();
        this.contentBoxes.set(doc, value);
        return value;
    }

    blocksFor(doc: Document): readonly CachedBlock[] {
        const cached = this.blocks.get(doc);
        if (cached) return cached;
        const candidates = scanBlockCandidates(
            doc,
            (element) => this.rectFor(element, () => measureElementRect(element)),
        );
        this.blocks.set(doc, candidates);
        return candidates;
    }
}

function isNodeLike(value: unknown): value is Node {
    return Boolean(
        value
        && typeof value === "object"
        && typeof (value as { nodeType?: unknown }).nodeType === "number",
    );
}

function isElement(value: unknown): value is Element {
    return Boolean(value && typeof value === "object" && (value as { nodeType?: unknown }).nodeType === 1);
}

function elementFromNode(node: Node | null | undefined): Element | null {
    if (!node) return null;
    if (node.nodeType === 1) return node as Element;
    return (node as { parentElement?: Element | null }).parentElement ?? null;
}

function elementFromTarget(target: ResolvedAnchorTarget): Element | null {
    const value = target.value as unknown;
    if (isElement(value)) return value;
    if (isNodeLike(value)) return elementFromNode(value);
    if (value && typeof value === "object") {
        try {
            const candidate = value as { startContainer?: unknown; commonAncestorContainer?: unknown };
            if (isElement(candidate.commonAncestorContainer)) return candidate.commonAncestorContainer as Element;
            if (isNodeLike(candidate.startContainer)) return elementFromNode(candidate.startContainer);
        } catch {
            return null;
        }
    }
    return null;
}

function readComputedFontSize(element: Element | null | undefined): number | null {
    if (!element) return null;
    try {
        const win = element.ownerDocument?.defaultView;
        if (!win || typeof win.getComputedStyle !== "function") return null;
        const parsed = Number.parseFloat(win.getComputedStyle(element).fontSize);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
        return null;
    }
}

export function resolveV2FontSize(element: Element | null | undefined, context: ReflowV2Context = {}): number {
    const fallback = isFiniteNumber(context.fallbackFontSize) && context.fallbackFontSize > 0
        ? context.fallbackFontSize
        : DEFAULT_V2_FONT_SIZE;
    const compute = () => {
        const own = readComputedFontSize(element);
        if (own) return own;
        const root = element?.ownerDocument?.documentElement ?? context.doc?.documentElement ?? null;
        const rootSize = readComputedFontSize(root);
        return rootSize ?? fallback;
    };
    if (element && context.cache) return context.cache.fontFor(element, compute);
    return compute();
}

export function computeContentFlowBox(doc: Document | null | undefined): Box | null {
    if (!doc) return null;
    const body = doc.body ?? null;
    if (body && typeof doc.createRange === "function") {
        try {
            const range = doc.createRange();
            range.selectNodeContents(body);
            const rect = readBox(range.getBoundingClientRect?.(), true);
            if (rect) return rect;
        } catch {
            // Fall through to element boxes.
        }
    }
    for (const element of [body, doc.documentElement]) {
        if (!element) continue;
        try {
            const rect = readBox(element.getBoundingClientRect?.(), true);
            if (rect) return rect;
        } catch {
            // Try the next candidate.
        }
    }
    return null;
}

export function contentFlowBoxForDocument(doc: Document | null | undefined, cache?: ReflowV2MeasurementCache | null): Box | null {
    if (!doc) return null;
    if (cache) return cache.contentBoxFor(doc, () => computeContentFlowBox(doc));
    return computeContentFlowBox(doc);
}

function isV2BlockElement(element: Element): boolean {
    try {
        if (typeof element.matches === "function" && element.matches(V2_BLOCK_SELECTOR)) return true;
    } catch {
        // Fall through to tag-name check.
    }
    const tag = (element as { tagName?: unknown; nodeName?: unknown }).tagName
        ?? (element as { nodeName?: unknown }).nodeName;
    return typeof tag === "string" && V2_BLOCK_TAGS.has(tag.toUpperCase());
}

function isMediaElement(element: Element): boolean {
    const tag = (element as { tagName?: unknown; nodeName?: unknown }).tagName
        ?? (element as { nodeName?: unknown }).nodeName;
    return typeof tag === "string" && MEDIA_BLOCK_TAGS.has(tag.toUpperCase());
}

function blockRectFor(element: Element, cache?: ReflowV2MeasurementCache | null): Box | null {
    if (cache) return cache.rectFor(element, () => measureElementRect(element));
    return measureElementRect(element);
}

function elementDepth(element: Element): number {
    let depth = 0;
    let current: Element | null = element;
    while (current && depth < 256) {
        depth += 1;
        current = current.parentElement ?? null;
    }
    return depth;
}

function candidateDepth(candidate: CachedBlock): number {
    if (candidate.depth === undefined) {
        candidate.depth = elementDepth(candidate.element);
    }
    return candidate.depth;
}

function findV2BlockAtPoint(doc: Document, point: InkAnchorPoint, cache?: ReflowV2MeasurementCache | null): CachedBlock | null {
    for (const element of elementsAtPoint(doc, point.x, point.y)) {
        if (!isV2BlockElement(element)) continue;
        const rect = blockRectFor(element, cache);
        if (!rect) continue;
        return { element, rect, area: rect.width * rect.height };
    }
    const candidates: readonly CachedBlock[] = cache ? cache.blocksFor(doc) : scanBlockCandidates(doc);
    let best: CachedBlock | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
        const r = candidate.rect;
        const dx = point.x < r.left ? r.left - point.x : point.x > r.left + r.width ? point.x - (r.left + r.width) : 0;
        const dy = point.y < r.top ? r.top - point.y : point.y > r.top + r.height ? point.y - (r.top + r.height) : 0;
        const distance = dx * dx + dy * dy;
        let better = !best || distance < bestDistance;
        if (!better && best && distance === bestDistance) {
            if (candidate.area < best.area) {
                better = true;
            } else if (
                candidate.area === best.area
                && candidateDepth(candidate) > candidateDepth(best)
            ) {
                better = true;
            }
        }
        if (better) {
            best = candidate;
            bestDistance = distance;
        }
    }
    return best;
}

function locatorForElement(view: ReflowAnchorView | null | undefined, sectionIndex: number, doc: Document, element: Element): string | null {
    try {
        const range = doc.createRange();
        range.selectNodeContents(element);
        return cfiFromRange(view, sectionIndex, range);
    } catch {
        return null;
    }
}

export function createReflowV2PointAnchor(
    doc: Document | null | undefined,
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
    point: InkAnchorPoint,
    options: Omit<ReflowV2Context, "doc" | "view" | "sectionIndex"> = {},
): InkPointAnchorV2 | null {
    if (!doc || !point || typeof point !== "object") return null;
    if (!isFiniteNumber(point.x) || !isFiniteNumber(point.y)) return null;
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0) return null;
    const context: ReflowV2Context = { ...options, doc, view, sectionIndex };

    const caret = readCaret(doc, point.x, point.y);
    if (caret?.node && caret.node.nodeType === 3) {
        const textNode = caret.node as Text;
        const length = textLengthOf(textNode);
        if (length > 0) {
            const start = Math.min(Math.max(caret.offset, 0), length - 1);
            const end = Math.min(start + 1, length);
            try {
                const range = doc.createRange();
                range.setStart(textNode, start);
                range.setEnd(textNode, end);
                const rect = measureRangeRect(range);
                const cfi = rect ? cfiFromRange(view, sectionIndex, range) : null;
                if (rect && cfi) {
                    const font = resolveV2FontSize(textNode.parentElement ?? null, context);
                    const dxEm = (point.x - rect.left) / font;
                    const dyEm = (point.y - rect.top) / font;
                    if (isFiniteNumber(dxEm) && isFiniteNumber(dyEm)) {
                        return quantizeReflowV2Anchor({
                            kind: "text",
                            cfi,
                            dxEm,
                            dyEm,
                        });
                    }
                }
            } catch { /* fall through */ }
        }
    }

    const block = findV2BlockAtPoint(doc, point, options.cache ?? null);
    if (block) {
        const locator = locatorForElement(view, sectionIndex, doc, block.element);
        if (locator) {
            const rect = block.rect;
            if (isMediaElement(block.element)) {
                const fx = (point.x - rect.left) / rect.width;
                const fy = (point.y - rect.top) / rect.height;
                if (isFiniteNumber(fx) && isFiniteNumber(fy)) {
                    return quantizeReflowV2Anchor({
                        kind: "box",
                        locator,
                        fx,
                        fy,
                    });
                }
            } else {
                const font = resolveV2FontSize(block.element, context);
                const dxEm = (point.x - rect.left) / font;
                const dyEm = (point.y - rect.top) / font;
                if (isFiniteNumber(dxEm) && isFiniteNumber(dyEm)) {
                    return quantizeReflowV2Anchor({
                        kind: "block",
                        locator,
                        dxEm,
                        dyEm,
                    });
                }
            }
        }
    }

    const box = contentFlowBoxForDocument(doc, options.cache ?? null);
    if (!box) return null;
    const fx = (point.x - box.left) / box.width;
    const fy = (point.y - box.top) / box.height;
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) return null;
    return quantizeReflowV2Anchor({ kind: "section", fx, fy });
}

function textElementForRange(range: Range): Element | null {
    const start = range.startContainer;
    if (start.nodeType === 3) return start.parentElement;
    return isElement(start) ? start : null;
}

function resolveTextRect(target: ResolvedAnchorTarget): { rect: Box; element: Element | null } | null {
    const value = target.value as unknown;
    if (!value || typeof value !== "object") return null;
    const range = value as Range;
    if (typeof range.startContainer === "undefined" || typeof range.setStart !== "function") return null;
    const prepared = prepareTextRange(range, target.doc);
    if (!prepared) return null;
    const rect = measureRangeRect(prepared) ?? (prepared !== range ? measureRangeRect(range) : null);
    if (!rect) return null;
    return { rect, element: textElementForRange(prepared) ?? textElementForRange(range) };
}

function pointFromEm(rect: Box, dxEm: number, dyEm: number, font: number): InkAnchorPoint | null {
    const point = { x: rect.left + dxEm * font, y: rect.top + dyEm * font };
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

export function resolveReflowV2PointAnchor(
    anchor: InkPointAnchorV2,
    context: ReflowV2Context = {},
): InkAnchorPoint | null {
    if (!isValidReflowV2Anchor(anchor)) return null;
    const ctx: ReflowV2Context = context ?? {};

    if (anchor.kind === "section") {
        const box = contentFlowBoxForDocument(ctx.doc ?? null, ctx.cache ?? null);
        if (!box) return null;
        const point = { x: box.left + anchor.fx * box.width, y: box.top + anchor.fy * box.height };
        return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
    }

    const locator = anchor.kind === "text" ? anchor.cfi : anchor.locator;
    let target: ResolvedAnchorTarget | null = null;
    try {
        target = resolveLocatorTarget(locator, {
            view: ctx.view,
            doc: ctx.doc ?? null,
            sectionIndex: ctx.sectionIndex,
        });
    } catch {
        target = null;
    }
    if (!target) return null;

    if (anchor.kind === "text") {
        let measured: { rect: Box; element: Element | null } | null = null;
        try {
            measured = resolveTextRect(target);
        } catch {
            measured = null;
        }
        if (!measured) return null;
        const font = resolveV2FontSize(measured.element, ctx);
        return pointFromEm(measured.rect, anchor.dxEm, anchor.dyEm, font);
    }

    if (anchor.kind === "block") {
        const element = elementFromTarget(target);
        const rect = element ? blockRectFor(element, ctx.cache ?? null) : null;
        if (!rect) return null;
        const font = resolveV2FontSize(element, ctx);
        return pointFromEm(rect, anchor.dxEm, anchor.dyEm, font);
    }

    const element = elementFromTarget(target);
    const rect = element ? blockRectFor(element, ctx.cache ?? null) : null;
    if (!rect) return null;
    const point = {
        x: rect.left + anchor.fx * rect.width,
        y: rect.top + anchor.fy * rect.height,
    };
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

export interface ResolveReflowV2StrokeOptions {
    allowAnchor?: (anchor: InkPointAnchorV2, index: number) => boolean;
}

export function resolveReflowV2StrokePoints(
    payload: Pick<InkReflowPayloadV2, "points"> | readonly InkPointAnchorV2[] | null | undefined,
    context: ReflowV2Context,
    options: ResolveReflowV2StrokeOptions = {},
): InkAnchorPoint[] {
    const raw: readonly unknown[] | null = Array.isArray(payload)
        ? payload
        : payload && typeof payload === "object" && Array.isArray((payload as { points?: unknown }).points)
            ? (payload as { points: readonly unknown[] }).points
            : null;
    if (!raw || raw.length < 2) return [];
    const result: InkAnchorPoint[] = [];
    raw.forEach((anchor, index) => {
        if (!isValidReflowV2Anchor(anchor)) return;
        if (options.allowAnchor) {
            try {
                if (!options.allowAnchor(anchor, index)) return;
            } catch {
                return;
            }
        }
        let point: InkAnchorPoint | null = null;
        try {
            point = resolveReflowV2PointAnchor(anchor, context);
        } catch {
            point = null;
        }
        if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
            result.push(point);
        }
    });
    return result.length < 2 ? [] : result;
}

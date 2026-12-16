import type { InkPointAnchor } from "../../../core/types";

/**
 * Reflowable ink anchor generation and resolution.
 *
 * Coordinate conventions
 * ----------------------
 * Every point, rect and section box handled here is in the **section
 * document's client/viewport CSS pixel space** — the same space returned by
 * `Range.getBoundingClientRect()`, `Element.getBoundingClientRect()`,
 * `document.caretPositionFromPoint()`, `document.elementsFromPoint()` and
 * `PointerEvent.clientX/clientY` inside the section iframe. Callers drawing
 * ink over a section must translate top-level window pointer coordinates into
 * that section's viewport (for example by subtracting the iframe's client
 * origin) before generating anchors, and draw resolved points back in the
 * same section-local space.
 *
 * Per-point anchors:
 *  - `text`: a single-character CFI (local to the spine section) plus
 *    `dx`/`dy` from the visual glyph box (`getBoundingClientRect` already
 *    accounts for RTL and vertical writing). Do not clamp offsets: a stroke
 *    may sit outside the character box.
 *  - `block`: a CFI locating the nearest content block plus `dx`/`dy` from
 *    its box.
 *  - `section`: normalized `fx`/`fy` in `[0, 1]` relative to the section box.
 *
 * jsdom has no layout engine: `getBoundingClientRect()` returns zero-sized
 * rects and caret/element hit-testing APIs are missing. Generation therefore
 * treats zero/invalid rects and missing APIs as "anchor unavailable" (falling
 * through the text -> block -> section hierarchy), and resolution returns
 * `null` for anything that cannot produce finite coordinates. Tests mock the
 * layout APIs.
 */

export interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface InkAnchorRect {
    left: number;
    top: number;
    width?: number;
    height?: number;
}

export interface InkAnchorPoint {
    x: number;
    y: number;
}

export interface ResolvedTextAnchor {
    kind: "text";
    rect: InkAnchorRect;
    dx: number;
    dy: number;
}

export interface ResolvedBlockAnchor {
    kind: "block";
    rect: InkAnchorRect;
    dx: number;
    dy: number;
}

export interface ResolvedSectionAnchor {
    kind: "section";
    fx: number;
    fy: number;
    sectionBox: Box;
}

export type ResolvedAnchor =
    | ResolvedTextAnchor
    | ResolvedBlockAnchor
    | ResolvedSectionAnchor;

/** Foliate view surface needed for CFI generation and lookup. */
export interface ReflowAnchorView {
    getCFI?(sectionIndex: number, range: Range): string;
    resolveNavigation?(target: string): unknown;
    resolveCFI?(target: string): unknown;
    renderer?: {
        getContents?(): unknown;
    } | null;
}

/** Context for resolving a stored point anchor against the current layout. */
export interface StoredAnchorResolutionContext {
    view?: ReflowAnchorView | null;
    doc?: Document | null;
    sectionIndex?: number;
    sectionBox?: Box | null;
    /** Resolve the loaded document for the section a CFI points at. */
    getDocument?: (sectionIndex: number) => Document | null | undefined;
    /** Optional custom section box provider for the current document. */
    getSectionBox?: (doc: Document) => Box | null | undefined;
}

/**
 * Reusable cache for the nearest-block candidate scan while anchoring many
 * points of one stroke in a stable layout.
 *
 * Candidate elements and their measured rects are cached per document. Bump
 * `generation` or call `clear()` when a section reloads, reflows, resizes,
 * zooms, or repaginates. Callers can reuse one cache across all points of a
 * stroke (and even across loaded section documents).
 */
export interface InkAnchorCache {
    generation: number;
    clear(): void;
}

const INK_BLOCK_SELECTOR = [
    "p",
    "li",
    "blockquote",
    "figure",
    "figcaption",
    "img",
    "picture",
    "div",
    "section",
    "article",
    "aside",
    "pre",
    "table",
    "td",
    "th",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "svg",
    "canvas",
].join(",");

const INK_BLOCK_TAGS = new Set(
    INK_BLOCK_SELECTOR.split(",").map((tag) => tag.toUpperCase()),
);

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function isFinitePoint(point: unknown): point is InkAnchorPoint {
    if (!point || typeof point !== "object") return false;
    const candidate = point as Record<string, unknown>;
    return isFiniteNumber(candidate.x) && isFiniteNumber(candidate.y);
}

function clampUnit(value: number): number {
    return Math.min(1, Math.max(0, value));
}

export function readBox(rect: unknown, requirePositive = false): Box | null {
    if (!rect || typeof rect !== "object") return null;
    const candidate = rect as Record<string, unknown>;
    if (
        !isFiniteNumber(candidate.left)
        || !isFiniteNumber(candidate.top)
        || !isFiniteNumber(candidate.width)
        || !isFiniteNumber(candidate.height)
    ) {
        return null;
    }
    if (candidate.width < 0 || candidate.height < 0) return null;
    if (requirePositive && (candidate.width <= 0 || candidate.height <= 0)) return null;
    return {
        left: candidate.left,
        top: candidate.top,
        width: candidate.width,
        height: candidate.height,
    };
}

function readMeasuredRect(rect: unknown): Box | null {
    return readBox(rect, true);
}

export function measureRangeRect(range: Range): Box | null {
    try {
        if (typeof (range as unknown as { getBoundingClientRect?: unknown }).getBoundingClientRect === "function") {
            const direct = readMeasuredRect(range.getBoundingClientRect());
            if (direct) return direct;
        }
    } catch {
        // Continue to client rects.
    }
    try {
        const rects = range.getClientRects?.();
        if (rects && typeof rects.length === "number") {
            for (let index = 0; index < rects.length; index += 1) {
                const rect = readMeasuredRect(rects[index]);
                if (rect) return rect;
            }
        }
    } catch {
        // No measurable rect.
    }
    return null;
}

export function measureElementRect(element: Element | null | undefined): Box | null {
    if (!element || typeof (element as unknown as { getBoundingClientRect?: unknown }).getBoundingClientRect !== "function") {
        return null;
    }
    try {
        return readMeasuredRect(element.getBoundingClientRect());
    } catch {
        return null;
    }
}

export function cfiFromRange(
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
    range: Range,
): string | null {
    if (!view || typeof view !== "object" && typeof view !== "function") return null;
    const getCFI = (view as { getCFI?: unknown }).getCFI;
    if (typeof getCFI !== "function") return null;
    try {
        const cfi = (getCFI as (index: number, targetRange: Range) => unknown).call(
            view,
            sectionIndex,
            range,
        );
        if (typeof cfi === "string" && cfi.trim().length > 0) return cfi;
    } catch {
        // CFI generation failed; the caller falls back to block/section.
    }
    return null;
}

export function readCaret(
    doc: Document,
    x: number,
    y: number,
): { node: Node; offset: number } | null {
    const docAny = doc as unknown as {
        caretPositionFromPoint?: (px: number, py: number) => unknown;
        caretRangeFromPoint?: (px: number, py: number) => unknown;
    };

    let first: { node: Node; offset: number } | null = null;
    try {
        if (typeof docAny.caretPositionFromPoint === "function") {
            const position = docAny.caretPositionFromPoint.call(doc, x, y);
            if (position && typeof position === "object" && "offsetNode" in position) {
                const candidate = position as { offsetNode?: Node | null; offset?: unknown };
                if (candidate.offsetNode) {
                    first = {
                        node: candidate.offsetNode,
                        offset: isFiniteNumber(candidate.offset) ? Math.trunc(candidate.offset) : 0,
                    };
                }
            }
        }
    } catch {
        // Fall back to caretRangeFromPoint.
    }

    if (first && first.node.nodeType === 3) return first;

    try {
        if (typeof docAny.caretRangeFromPoint === "function") {
            const range = docAny.caretRangeFromPoint.call(doc, x, y);
            if (range && typeof range === "object") {
                const candidate = range as Partial<Range>;
                if (candidate.startContainer) {
                    return {
                        node: candidate.startContainer,
                        offset: isFiniteNumber(candidate.startOffset)
                            ? Math.trunc(candidate.startOffset)
                            : 0,
                    };
                }
            }
        }
    } catch {
        // No usable caret range.
    }

    return first;
}

export function textLengthOf(node: Node): number {
    const candidate = node as unknown as { data?: unknown; textContent?: unknown; nodeValue?: unknown };
    if (typeof candidate.data === "string") return candidate.data.length;
    if (typeof candidate.textContent === "string") return candidate.textContent.length;
    if (typeof candidate.nodeValue === "string") return candidate.nodeValue.length;
    return 0;
}

/**
 * Convert a resolved anchor into section-local client coordinates. Returns
 * `null` when the anchor or any coordinate is malformed/non-finite.
 */
export function resolveReflowPoint(
    anchor: ResolvedAnchor | null | undefined,
): InkAnchorPoint | null {
    if (!anchor || typeof anchor !== "object") return null;
    const kind = (anchor as { kind?: unknown }).kind;

    if (kind === "section") {
        const sectionAnchor = anchor as ResolvedSectionAnchor;
        if (!isFiniteNumber(sectionAnchor.fx) || !isFiniteNumber(sectionAnchor.fy)) return null;
        const box = readBox(sectionAnchor.sectionBox);
        if (!box) return null;
        const point = {
            x: box.left + sectionAnchor.fx * box.width,
            y: box.top + sectionAnchor.fy * box.height,
        };
        return isFinitePoint(point) ? point : null;
    }

    if (kind === "text" || kind === "block") {
        const offsetAnchor = anchor as ResolvedTextAnchor | ResolvedBlockAnchor;
        if (!isFiniteNumber(offsetAnchor.dx) || !isFiniteNumber(offsetAnchor.dy)) return null;
        const rect = offsetAnchor.rect;
        if (!rect || typeof rect !== "object") return null;
        if (!isFiniteNumber(rect.left) || !isFiniteNumber(rect.top)) return null;
        if (rect.width !== undefined && (!isFiniteNumber(rect.width) || rect.width < 0)) return null;
        if (rect.height !== undefined && (!isFiniteNumber(rect.height) || rect.height < 0)) return null;
        const point = {
            x: rect.left + offsetAnchor.dx,
            y: rect.top + offsetAnchor.dy,
        };
        return isFinitePoint(point) ? point : null;
    }

    return null;
}

export function makeTextAnchor(
    doc: Document,
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
    point: InkAnchorPoint,
): InkPointAnchor | null {
    if (!doc || typeof doc !== "object" || typeof doc.createRange !== "function") return null;
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0) return null;
    if (!isFinitePoint(point)) return null;

    const caret = readCaret(doc, point.x, point.y);
    if (!caret || caret.node.nodeType !== 3) return null;

    const textNode = caret.node;
    const length = textLengthOf(textNode);
    if (length <= 0) return null;

    const start = Math.min(Math.max(caret.offset, 0), length - 1);
    const end = Math.min(start + 1, length);
    if (end <= start) return null;

    let range: Range;
    try {
        range = doc.createRange();
        range.setStart(textNode, start);
        range.setEnd(textNode, end);
    } catch {
        return null;
    }

    const rect = measureRangeRect(range);
    if (!rect) return null;

    const cfi = cfiFromRange(view, sectionIndex, range);
    if (!cfi) return null;

    const dx = point.x - rect.left;
    const dy = point.y - rect.top;
    if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return null;

    return { kind: "text", cfi, dx, dy };
}

function isElementCandidate(value: unknown): value is Element {
    return Boolean(value && typeof value === "object");
}

function isBlockElement(element: Element): boolean {
    try {
        if (typeof element.matches === "function" && element.matches(INK_BLOCK_SELECTOR)) {
            return true;
        }
    } catch {
        // Fall through to tag-name matching for minimal mocks.
    }
    const tagName = (element as unknown as { tagName?: unknown; nodeName?: unknown }).tagName
        ?? (element as unknown as { nodeName?: unknown }).nodeName;
    return typeof tagName === "string" && INK_BLOCK_TAGS.has(tagName.toUpperCase());
}

export function elementsAtPoint(doc: Document, x: number, y: number): Element[] {
    const results: Element[] = [];
    const docAny = doc as unknown as {
        elementsFromPoint?: (px: number, py: number) => unknown;
        elementFromPoint?: (px: number, py: number) => Element | null;
    };

    try {
        if (typeof docAny.elementsFromPoint === "function") {
            const found = docAny.elementsFromPoint.call(doc, x, y);
            if (found && typeof (found as Iterable<unknown>)[Symbol.iterator] === "function") {
                for (const element of Array.from(found as Iterable<unknown>)) {
                    if (isElementCandidate(element)) results.push(element);
                }
            }
        }
    } catch {
        // Fall back to elementFromPoint.
    }

    if (results.length === 0) {
        try {
            if (typeof docAny.elementFromPoint === "function") {
                let element = docAny.elementFromPoint.call(doc, x, y);
                const seen = new Set<unknown>();
                while (element && typeof element === "object" && !seen.has(element)) {
                    seen.add(element);
                    results.push(element);
                    element = (element as Element).parentElement ?? null;
                }
            }
        } catch {
            // No hit-testing support.
        }
    }

    return results;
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

interface CachedBlockCandidate {
    element: Element;
    rect: Box;
    area: number;
    /** Computed lazily, only when distance and area tie exactly. */
    depth?: number;
}

interface InkAnchorCacheState {
    generation: number;
    docs: WeakMap<Document, CachedBlockCandidate[]>;
}

const inkAnchorCacheStates = new WeakMap<InkAnchorCache, InkAnchorCacheState>();

/**
 * Create a layout-generation-aware block-scan cache. Reuse one instance for
 * all points of a stroke; bump `cache.generation` (or call `cache.clear()`)
 * when layout changes.
 */
export function createInkAnchorCache(generation = 0): InkAnchorCache {
    const state: InkAnchorCacheState = {
        generation: isFiniteNumber(generation) ? generation : 0,
        docs: new WeakMap(),
    };
    const cache: InkAnchorCache = {
        generation: state.generation,
        clear() {
            const current = inkAnchorCacheStates.get(cache);
            if (!current) return;
            current.docs = new WeakMap();
            current.generation = cache.generation;
        },
    };
    inkAnchorCacheStates.set(cache, state);
    return cache;
}

function buildBlockCandidates(doc: Document): CachedBlockCandidate[] | null {
    let elements: Element[];
    try {
        if (typeof doc.querySelectorAll !== "function") return null;
        elements = Array.from(doc.querySelectorAll(INK_BLOCK_SELECTOR));
    } catch {
        return null;
    }
    const candidates: CachedBlockCandidate[] = [];
    for (const element of elements) {
        const rect = measureElementRect(element);
        if (!rect) continue;
        candidates.push({
            element,
            rect,
            area: rect.width * rect.height,
        });
    }
    return candidates;
}

function blockCandidatesFor(
    doc: Document,
    cache: InkAnchorCache | null | undefined,
): CachedBlockCandidate[] | null {
    if (!cache) return buildBlockCandidates(doc);
    let state = inkAnchorCacheStates.get(cache);
    if (!state) {
        state = {
            generation: isFiniteNumber(cache.generation) ? cache.generation : 0,
            docs: new WeakMap(),
        };
        inkAnchorCacheStates.set(cache, state);
    }
    if (state.generation !== cache.generation) {
        state.generation = cache.generation;
        state.docs = new WeakMap();
    }
    const cached = state.docs.get(doc);
    if (cached) return cached;
    const built = buildBlockCandidates(doc);
    if (built) state.docs.set(doc, built);
    return built;
}

function candidateDepth(candidate: CachedBlockCandidate): number {
    if (candidate.depth === undefined) {
        candidate.depth = elementDepth(candidate.element);
    }
    return candidate.depth;
}

function findNearestBlock(
    doc: Document,
    point: InkAnchorPoint,
    cache?: InkAnchorCache | null,
): { element: Element; rect: Box } | null {
    const candidates = blockCandidatesFor(doc, cache);
    if (!candidates || candidates.length === 0) return null;

    let best: { candidate: CachedBlockCandidate; distance: number } | null = null;

    for (const candidate of candidates) {
        const rect = candidate.rect;
        const dx = point.x < rect.left
            ? rect.left - point.x
            : point.x > rect.left + rect.width
                ? point.x - (rect.left + rect.width)
                : 0;
        const dy = point.y < rect.top
            ? rect.top - point.y
            : point.y > rect.top + rect.height
                ? point.y - (rect.top + rect.height)
                : 0;
        const distance = dx * dx + dy * dy;
        let better = !best || distance < best.distance;
        if (!better && best && distance === best.distance) {
            if (candidate.area < best.candidate.area) {
                better = true;
            } else if (
                candidate.area === best.candidate.area
                && candidateDepth(candidate) > candidateDepth(best.candidate)
            ) {
                better = true;
            }
        }
        if (better) {
            best = { candidate, distance };
        }
    }

    return best
        ? { element: best.candidate.element, rect: best.candidate.rect }
        : null;
}

/**
 * Anchor a point to the nearest content block. Pass a shared `InkAnchorCache`
 * when anchoring multiple points in the same layout so the nearest-block
 * candidate scan measures blocks once per document/layout generation.
 */
export function blockAnchorForPoint(
    doc: Document,
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
    point: InkAnchorPoint,
    cache?: InkAnchorCache | null,
): InkPointAnchor | null {
    if (!doc || typeof doc !== "object" || typeof doc.createRange !== "function") return null;
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0) return null;
    if (!isFinitePoint(point)) return null;

    let block: Element | null = null;
    let blockRect: Box | null = null;
    for (const element of elementsAtPoint(doc, point.x, point.y)) {
        if (!isBlockElement(element)) continue;
        const rect = measureElementRect(element);
        if (!rect) continue;
        block = element;
        blockRect = rect;
        break;
    }

    if (!block || !blockRect) {
        const nearest = findNearestBlock(doc, point, cache);
        if (nearest) {
            block = nearest.element;
            blockRect = nearest.rect;
        }
    }
    if (!block || !blockRect) return null;

    let range: Range;
    try {
        range = doc.createRange();
        range.selectNodeContents(block);
    } catch {
        return null;
    }

    const cfi = cfiFromRange(view, sectionIndex, range);
    if (!cfi) return null;

    const dx = point.x - blockRect.left;
    const dy = point.y - blockRect.top;
    if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) return null;

    return { kind: "block", locator: cfi, dx, dy };
}

export function sectionAnchorForPoint(
    sectionBox: Box,
    point: InkAnchorPoint,
): InkPointAnchor {
    const box = sectionBox && typeof sectionBox === "object"
        ? sectionBox
        : { left: 0, top: 0, width: 0, height: 0 };
    const left = isFiniteNumber(box.left) ? box.left : 0;
    const top = isFiniteNumber(box.top) ? box.top : 0;
    const width = isFiniteNumber(box.width) && box.width > 0 ? box.width : 0;
    const height = isFiniteNumber(box.height) && box.height > 0 ? box.height : 0;
    const x = point && typeof point === "object" && isFiniteNumber(point.x) ? point.x : left;
    const y = point && typeof point === "object" && isFiniteNumber(point.y) ? point.y : top;
    return {
        kind: "section",
        fx: clampUnit((x - left) / Math.max(1, width)),
        fy: clampUnit((y - top) / Math.max(1, height)),
    };
}

export function sectionBoxForDocument(doc: Document | null | undefined): Box | null {
    if (!doc || typeof doc !== "object") return null;
    const root = doc.documentElement ?? null;
    const body = doc.body ?? null;
    let zeroFallback: Box | null = null;

    for (const element of [root, body]) {
        if (!element) continue;
        try {
            const rect = readBox(element.getBoundingClientRect?.());
            if (!rect) continue;
            if (rect.width > 0 && rect.height > 0) return rect;
            if (!zeroFallback) zeroFallback = rect;
        } catch {
            // Try the next candidate.
        }
    }
    return zeroFallback;
}

/**
 * Canonical reflow anchor factory: tries text -> block -> section fallback.
 * Reuse a shared `InkAnchorCache` across every point of one stroke.
 */
export function createInkPointAnchor(
    doc: Document | null | undefined,
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
    point: InkAnchorPoint,
    sectionBox?: Box | null,
    cache?: InkAnchorCache | null,
): InkPointAnchor {
    const resolvedBox = sectionBox ?? sectionBoxForDocument(doc) ?? { left: 0, top: 0, width: 0, height: 0 };

    if (!isFinitePoint(point)) {
        return sectionAnchorForPoint(resolvedBox, point);
    }

    if (doc) {
        try {
            const text = makeTextAnchor(doc, view, sectionIndex, point);
            if (text) return text;
        } catch {
            // Fall through to block anchoring.
        }
        try {
            const block = blockAnchorForPoint(doc, view, sectionIndex, point, cache);
            if (block) return block;
        } catch {
            // Fall through to section anchoring.
        }
    }

    return sectionAnchorForPoint(resolvedBox, point);
}

/** Alias of `createInkPointAnchor` for the full fallback hierarchy. */
export function makeReflowAnchor(
    doc: Document | null | undefined,
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
    point: InkAnchorPoint,
    sectionBox?: Box | null,
    cache?: InkAnchorCache | null,
): InkPointAnchor {
    return createInkPointAnchor(doc, view, sectionIndex, point, sectionBox, cache);
}

function isNodeLike(value: unknown): value is Node {
    return Boolean(
        value
        && typeof value === "object"
        && typeof (value as { nodeType?: unknown }).nodeType === "number",
    );
}

function isRangeLike(value: unknown): value is Range {
    if (!value || typeof value !== "object") return false;
    if (isNodeLike(value)) return false;
    const candidate = value as Record<string, unknown>;
    if (typeof candidate.getBoundingClientRect === "function") return true;
    if (
        candidate.startContainer != null
        && typeof candidate.startOffset === "number"
        && typeof candidate.endOffset === "number"
    ) {
        return true;
    }
    return typeof Range !== "undefined" && value instanceof Range;
}

function isElementLike(value: unknown): value is Element {
    if (!value || typeof value !== "object") return false;
    const candidate = value as Record<string, unknown>;
    if (candidate.nodeType === 1) return true;
    if (typeof candidate.getBoundingClientRect === "function" && !isRangeLike(value)) return true;
    return false;
}

function isResolvableTarget(value: unknown): boolean {
    return Boolean(value) && (isRangeLike(value) || isElementLike(value) || isNodeLike(value));
}

function documentFromValue(value: unknown): Document | null {
    if (!value || typeof value !== "object") return null;
    const candidate = value as {
        ownerDocument?: unknown;
        startContainer?: { ownerDocument?: unknown } | null;
    };
    const owner = candidate.ownerDocument
        ?? candidate.startContainer?.ownerDocument
        ?? null;
    return owner && typeof owner === "object" ? owner as Document : null;
}

function findLoadedDocument(
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
): Document | null {
    if (!view || typeof view !== "object" && typeof view !== "function") return null;
    const getContents = view.renderer?.getContents;
    if (typeof getContents !== "function") return null;
    try {
        const contents = getContents.call(view.renderer);
        if (!contents || typeof (contents as Iterable<unknown>)[Symbol.iterator] !== "function") {
            return null;
        }
        for (const entry of Array.from(contents as Iterable<unknown>)) {
            if (!entry || typeof entry !== "object") continue;
            const content = entry as { index?: unknown; doc?: unknown; document?: unknown };
            if (content.index !== sectionIndex) continue;
            const doc = content.doc ?? content.document;
            if (doc && typeof doc === "object") return doc as Document;
        }
    } catch {
        return null;
    }
    return null;
}

function selectDocumentForResolved(
    resolvedIndex: number | undefined,
    resolvedDoc: unknown,
    context: StoredAnchorResolutionContext,
): Document | null {
    if (resolvedDoc && typeof resolvedDoc === "object") return resolvedDoc as Document;

    const contextDoc = context.doc && typeof context.doc === "object"
        ? context.doc
        : null;

    // A CFI resolution without a section index has no cross-section identity
    // to check, so the caller's current document is the only document.
    if (resolvedIndex === undefined) return contextDoc;

    // When a CFI resolves to a section index, only trust context.doc if the
    // caller explicitly identified that same section. Otherwise a stored
    // anchor from another chapter could be measured against the wrong layout.
    if (contextDoc && context.sectionIndex === resolvedIndex) return contextDoc;

    if (typeof context.getDocument === "function") {
        try {
            const found = context.getDocument(resolvedIndex);
            if (found && typeof found === "object") return found;
        } catch {
            // Try the view's loaded contents next.
        }
    }
    const loaded = findLoadedDocument(context.view, resolvedIndex);
    if (loaded) return loaded;

    return null;
}

export interface ResolvedAnchorTarget {
    value: unknown;
    doc: Document | null;
}

export function resolveLocatorTarget(
    locator: string,
    context: StoredAnchorResolutionContext,
): ResolvedAnchorTarget | null {
    const view = context.view;
    if (!view || typeof view !== "object" && typeof view !== "function") return null;

    const viewAny = view as unknown as {
        resolveNavigation?: (target: string) => unknown;
        resolveCFI?: (target: string) => unknown;
    };
    const resolver = typeof viewAny.resolveNavigation === "function"
        ? viewAny.resolveNavigation
        : typeof viewAny.resolveCFI === "function"
            ? viewAny.resolveCFI
            : null;
    if (!resolver) return null;

    let resolved: unknown;
    try {
        resolved = resolver.call(view, locator);
    } catch {
        return null;
    }
    if (!resolved) return null;
    if (typeof (resolved as { then?: unknown }).then === "function") return null;

    if (isResolvableTarget(resolved)) {
        return {
            value: resolved,
            doc: documentFromValue(resolved) ?? context.doc ?? null,
        };
    }
    if (typeof resolved !== "object") return null;

    const wrapper = resolved as {
        index?: unknown;
        doc?: unknown;
        anchor?: unknown;
        range?: unknown;
    };
    const resolvedIndex = isFiniteNumber(wrapper.index) && Number.isInteger(wrapper.index) && wrapper.index >= 0
        ? wrapper.index
        : undefined;
    const anchorValue = "anchor" in wrapper
        ? wrapper.anchor
        : "range" in wrapper
            ? wrapper.range
            : undefined;

    if (typeof anchorValue === "function") {
        const doc = selectDocumentForResolved(resolvedIndex, wrapper.doc, context);
        if (!doc) return null;
        let applied: unknown;
        try {
            applied = (anchorValue as (targetDoc: Document) => unknown).call(wrapper, doc);
        } catch {
            return null;
        }
        if (!applied) return null;
        if (typeof (applied as { then?: unknown }).then === "function") return null;
        if (!isResolvableTarget(applied)) return null;
        return {
            value: applied,
            doc: documentFromValue(applied) ?? doc,
        };
    }

    if (isResolvableTarget(anchorValue)) {
        return {
            value: anchorValue,
            doc: documentFromValue(anchorValue)
                ?? (wrapper.doc && typeof wrapper.doc === "object" ? wrapper.doc as Document : null)
                ?? context.doc
                ?? null,
        };
    }

    return null;
}

function findTextNodeAt(container: Node, offset: number): { node: Node; offset: number } | null {
    if (container.nodeType === 3) {
        return { node: container, offset };
    }
    const childNodes = container.childNodes ? Array.from(container.childNodes) : [];
    if (childNodes.length === 0) return null;

    const collectFirstText = (node: Node): Node | null => {
        if (node.nodeType === 3) return textLengthOf(node) > 0 ? node : null;
        const children = node.childNodes ? Array.from(node.childNodes) : [];
        for (const child of children) {
            const found = collectFirstText(child);
            if (found) return found;
        }
        return null;
    };
    const collectLastText = (node: Node): Node | null => {
        if (node.nodeType === 3) return textLengthOf(node) > 0 ? node : null;
        const children = node.childNodes ? Array.from(node.childNodes) : [];
        for (let index = children.length - 1; index >= 0; index -= 1) {
            const found = collectLastText(children[index]);
            if (found) return found;
        }
        return null;
    };

    const nextStart = Math.max(0, Math.min(offset, childNodes.length));
    for (let index = nextStart; index < childNodes.length; index += 1) {
        const node = collectFirstText(childNodes[index]);
        if (node) return { node, offset: 0 };
    }
    for (let index = Math.min(offset, childNodes.length) - 1; index >= 0; index -= 1) {
        const node = collectLastText(childNodes[index]);
        if (node) return { node, offset: Math.max(0, textLengthOf(node) - 1) };
    }
    return null;
}

export function prepareTextRange(range: Range, doc: Document | null): Range | null {
    const candidate = range as unknown as {
        collapsed?: unknown;
        startContainer?: Node | null;
        startOffset?: unknown;
        endContainer?: Node | null;
        endOffset?: unknown;
        setStart?: (node: Node, offset: number) => void;
        setEnd?: (node: Node, offset: number) => void;
    };
    const startContainer = candidate.startContainer ?? null;
    const hasOffsets = Boolean(
        startContainer
        && isFiniteNumber(candidate.startOffset)
        && isFiniteNumber(candidate.endOffset),
    );
    const collapsed = candidate.collapsed === true
        || (candidate.collapsed === undefined
            && hasOffsets
            && candidate.endContainer === startContainer
            && candidate.startOffset === candidate.endOffset);

    if (!startContainer) {
        return collapsed ? null : range;
    }

    let textNode: Node | null = null;
    let startOffset = isFiniteNumber(candidate.startOffset) ? Math.trunc(candidate.startOffset) : 0;

    if (startContainer.nodeType === 3) {
        textNode = startContainer;
    } else if (collapsed) {
        const near = findTextNodeAt(startContainer, startOffset);
        if (!near) return null;
        textNode = near.node;
        startOffset = near.offset;
    }

    if (!textNode) {
        // A non-collapsed range whose boundaries are elements: use its rect
        // as-is (the caller validates it).
        return range;
    }

    const length = textLengthOf(textNode);
    if (length <= 0) return null;

    const clampedStart = startOffset >= length
        ? length - 1
        : Math.max(0, startOffset);
    const wantedEnd = Math.min(clampedStart + 1, length);

    if (
        !collapsed
        && candidate.startContainer === textNode
        && candidate.endContainer === textNode
        && candidate.startOffset === clampedStart
        && candidate.endOffset === wantedEnd
    ) {
        return range;
    }

    const ownerDoc = textNode.ownerDocument ?? startContainer.ownerDocument ?? doc;
    try {
        const next = ownerDoc && typeof ownerDoc.createRange === "function"
            ? ownerDoc.createRange()
            : null;
        if (next && typeof next.setStart === "function" && typeof next.setEnd === "function") {
            next.setStart(textNode, clampedStart);
            next.setEnd(textNode, wantedEnd);
            return next;
        }
    } catch {
        // Fall back to mutating the resolved range.
    }

    try {
        if (typeof candidate.setStart === "function" && typeof candidate.setEnd === "function") {
            candidate.setStart(textNode, clampedStart);
            candidate.setEnd(textNode, wantedEnd);
            return range;
        }
    } catch {
        // Unusable range.
    }
    return null;
}

function textTargetRect(target: ResolvedAnchorTarget): Box | null {
    if (!isRangeLike(target.value)) return null;
    const prepared = prepareTextRange(target.value, target.doc);
    if (!prepared) return null;
    const rect = measureRangeRect(prepared);
    if (rect) return rect;
    // jsdom ranges created through `doc.createRange()` lack layout mocks
    // that a test or shim may only attach to the originally resolved range.
    if (prepared !== target.value) return measureRangeRect(target.value);
    return null;
}

function blockTargetRect(target: ResolvedAnchorTarget): Box | null {
    const value = target.value;
    if (isRangeLike(value)) {
        const rangeCandidate = value as unknown as {
            commonAncestorContainer?: Node | null;
            startContainer?: Node | null;
        };
        const common = rangeCandidate.commonAncestorContainer;
        const element = common && common.nodeType === 1
            ? common as Element
            : rangeCandidate.startContainer?.parentElement ?? null;
        // Generation measured offsets from the block element's border box.
        // Prefer that same element box on resolution and only fall back to
        // the content range rect when the element itself is unmeasurable.
        const elementRect = measureElementRect(element);
        if (elementRect) return elementRect;
        return measureRangeRect(value);
    }
    if (isElementLike(value)) {
        return measureElementRect(value);
    }
    return null;
}

function resolveSectionPoint(
    anchor: { fx?: unknown; fy?: unknown },
    context: StoredAnchorResolutionContext,
): InkAnchorPoint | null {
    if (!isFiniteNumber(anchor.fx) || !isFiniteNumber(anchor.fy)) return null;

    let box: Box | null = readBox(context.sectionBox);
    if (!box && context.doc && typeof context.doc === "object") {
        if (typeof context.getSectionBox === "function") {
            try {
                box = readBox(context.getSectionBox(context.doc));
            } catch {
                box = null;
            }
        }
        if (!box) {
            box = sectionBoxForDocument(context.doc);
        }
    }
    if (!box) return null;

    return resolveReflowPoint({
        kind: "section",
        fx: clampUnit(anchor.fx),
        fy: clampUnit(anchor.fy),
        sectionBox: box,
    });
}

/**
 * Canonical stored-anchor resolver: maps a persisted `InkPointAnchor` to
 * current section-local client coordinates, or `null` when it cannot be
 * resolved safely in the current layout/section.
 */
export function resolveStoredAnchor(
    anchor: InkPointAnchor,
    context: StoredAnchorResolutionContext,
): InkAnchorPoint | null {
    if (!anchor || typeof anchor !== "object") return null;
    const ctx: StoredAnchorResolutionContext = context && typeof context === "object"
        ? context
        : {};
    const kind = (anchor as { kind?: unknown }).kind;

    if (kind === "section") {
        return resolveSectionPoint(anchor as { fx?: unknown; fy?: unknown }, ctx);
    }

    if (kind === "text") {
        const textAnchor = anchor as unknown as {
            cfi?: unknown;
            dx?: unknown;
            dy?: unknown;
        };
        if (typeof textAnchor.cfi !== "string" || textAnchor.cfi.trim().length === 0) return null;
        if (!isFiniteNumber(textAnchor.dx) || !isFiniteNumber(textAnchor.dy)) return null;
        const target = resolveLocatorTarget(textAnchor.cfi, ctx);
        if (!target) return null;
        const rect = textTargetRect(target);
        if (!rect) return null;
        return resolveReflowPoint({
            kind: "text",
            rect,
            dx: textAnchor.dx,
            dy: textAnchor.dy,
        });
    }

    if (kind === "block") {
        const blockAnchor = anchor as unknown as {
            locator?: unknown;
            dx?: unknown;
            dy?: unknown;
        };
        if (typeof blockAnchor.locator !== "string" || blockAnchor.locator.trim().length === 0) {
            return null;
        }
        if (!isFiniteNumber(blockAnchor.dx) || !isFiniteNumber(blockAnchor.dy)) return null;
        const target = resolveLocatorTarget(blockAnchor.locator, ctx);
        if (!target) return null;
        const rect = blockTargetRect(target);
        if (!rect) return null;
        return resolveReflowPoint({
            kind: "block",
            rect,
            dx: blockAnchor.dx,
            dy: blockAnchor.dy,
        });
    }

    return null;
}

/** Alias of `resolveStoredAnchor`. */
export function resolveInkPointAnchor(
    anchor: InkPointAnchor,
    context: StoredAnchorResolutionContext,
): InkAnchorPoint | null {
    return resolveStoredAnchor(anchor, context);
}

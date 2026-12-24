import { getHighlightSolidColor } from "../../../core/lib/design-tokens";
import {
    getInkColor,
    getInkWidthLevel,
    INK_DEFAULT_COLOR,
    INK_DEFAULT_WIDTH,
    INK_PLACEHOLDER_TEXT,
    isInkAnnotation,
    isSupportedInkPayload,
} from "../../../core/lib/ink-annotation";
import type {
    Annotation,
    HighlightColor,
    InkPagePayload,
    InkPointAnchor,
    InkPointAnchorV2,
    InkReflowPayload,
    InkReflowPayloadAny,
    InkReflowPayloadV2,
    InkWidthLevel,
} from "../../../core/types";
import {
    resolveReflowPoint,
    resolveStoredAnchor,
    type Box,
    type InkAnchorPoint,
    type ResolvedAnchor,
    type StoredAnchorResolutionContext,
} from "../lib/ink-anchors";
import { clampComicPagePoint, type Point, type Rect } from "../lib/comic-ink-coordinates";
import { isValidReflowV2Anchor, quantizeReflowV2Anchor } from "../lib/reflow-ink-v2";
import { quantize, strokeWidthForLevel } from "../lib/ink-stroke";
import { DEFAULT_READER_FONT_SIZE, resolveInkBaseScale } from "../lib/reader-typography";
import { normalizeViewScale } from "../lib/reader-view-scale";

/**
 * App-owned pure helpers for reflowable ink on the Foliate engine.
 *
 * Coordinate contract
 * -------------------
 * Section anchors and resolved points are in the section document's
 * client/viewport CSS pixel space (matching `Range.getBoundingClientRect()` and
 * pointer `clientX/clientY` inside the section iframe). Foliate's `Overlayer`
 * lives in the parent document; `sectionPointToOverlayPoint` translates from
 * the section viewport into the overlay's local coordinate space. In the real
 * paginator the iframe and the ink overlay share an origin (`paginator.js`
 * centres the iframe in the view element and positions the overlay at the same
 * column offset), so the offset is normally zero; the conversion still reads
 * both rects so nested/test layouts and offsets stay exact.
 */

/** Default reader body font size; width levels scale relative to this. */
export const DEFAULT_INK_FONT_SIZE = DEFAULT_READER_FONT_SIZE;
export const INK_PREVIEW_KEY = "__modu_ink_preview__";
export const DEFAULT_ERASER_TOLERANCE = 4;

const INK_COLORS: readonly HighlightColor[] = [
    "yellow",
    "green",
    "blue",
    "red",
    "orange",
    "purple",
];

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

export function isFiniteInkPoint(value: unknown): value is InkAnchorPoint {
    if (!value || typeof value !== "object") return false;
    const point = value as { x?: unknown; y?: unknown };
    return isFiniteNumber(point.x) && isFiniteNumber(point.y);
}

/** Copy finite `{ x, y }` points, dropping malformed entries. */
export function normalizeInkPoints(points: unknown): InkAnchorPoint[] {
    if (!Array.isArray(points)) return [];
    const normalized: InkAnchorPoint[] = [];
    for (const value of points) {
        if (!isFiniteInkPoint(value)) continue;
        normalized.push({ x: value.x, y: value.y });
    }
    return normalized;
}

/**
 * Stable SVG path data for a polyline. Returns `""` for fewer than two valid
 * points. Values are emitted as-is (no extra precision or rounding) so the
 * string matches the runtime overlayer writer.
 */
export function buildInkPathD(points: unknown): string {
    const valid = normalizeInkPoints(points);
    if (valid.length < 2) return "";
    let d = `M ${valid[0].x} ${valid[0].y}`;
    for (let index = 1; index < valid.length; index += 1) {
        d += ` L ${valid[index].x} ${valid[index].y}`;
    }
    return d;
}

export function isValidInkPointAnchor(value: unknown): value is InkPointAnchor {
    if (!value || typeof value !== "object") return false;
    const point = value as Record<string, unknown>;
    if (point.kind === "text") {
        return typeof point.cfi === "string"
            && point.cfi.trim().length > 0
            && isFiniteNumber(point.dx)
            && isFiniteNumber(point.dy);
    }
    if (point.kind === "block") {
        return typeof point.locator === "string"
            && point.locator.trim().length > 0
            && isFiniteNumber(point.dx)
            && isFiniteNumber(point.dy);
    }
    if (point.kind === "section") {
        return isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
    }
    return false;
}

/** Filter and structurally copy valid reflow anchors. */
export function filterValidInkAnchors(points: unknown): InkPointAnchor[] {
    if (!Array.isArray(points)) return [];
    const anchors: InkPointAnchor[] = [];
    for (const value of points) {
        if (!isValidInkPointAnchor(value)) continue;
        if (value.kind === "text") {
            anchors.push({ kind: "text", cfi: value.cfi, dx: value.dx, dy: value.dy });
        } else if (value.kind === "block") {
            anchors.push({ kind: "block", locator: value.locator, dx: value.dx, dy: value.dy });
        } else {
            anchors.push({ kind: "section", fx: value.fx, fy: value.fy });
        }
    }
    return anchors;
}

/**
 * Quantize anchor offsets relative to the anchored glyph/block box. Section
 * anchors stay normalized flow coordinates.
 */
export function quantizeInkAnchor(anchor: InkPointAnchor): InkPointAnchor {
    if (anchor.kind === "text") {
        return { kind: "text", cfi: anchor.cfi, dx: quantize(anchor.dx), dy: quantize(anchor.dy) };
    }
    if (anchor.kind === "block") {
        return {
            kind: "block",
            locator: anchor.locator,
            dx: quantize(anchor.dx),
            dy: quantize(anchor.dy),
        };
    }
    return { kind: "section", fx: anchor.fx, fy: anchor.fy };
}

export function normalizeInkColor(
    value: unknown,
    fallback: HighlightColor = INK_DEFAULT_COLOR,
): HighlightColor {
    return typeof value === "string" && (INK_COLORS as readonly string[]).includes(value)
        ? value as HighlightColor
        : fallback;
}

export function normalizeInkWidthLevel(
    value: unknown,
    fallback: InkWidthLevel = INK_DEFAULT_WIDTH,
): InkWidthLevel {
    return value === 1 || value === 2 || value === 3 ? value : fallback;
}

/** CSS colour for an ink stroke (design-token solid colour, with a safe fallback). */
export function formatInkColor(color: HighlightColor | string | null | undefined): string {
    return getHighlightSolidColor(normalizeInkColor(color));
}

/**
 * Resolve a width level to overlay CSS pixels. The width scales with the base
 * font size relative to the default reader body font.
 */
export function inkRenderScale(fontSize?: number | null): number {
    return resolveInkBaseScale(fontSize);
}

export function formatInkWidth(widthLevel: InkWidthLevel, scale: number): number {
    return strokeWidthForLevel(normalizeInkWidthLevel(widthLevel), scale);
}

export interface InkStrokeStyle {
    color: string;
    width: number;
    colorKey: HighlightColor;
    widthLevel: InkWidthLevel;
}

export function getInkStrokeStyle(
    annotation: Pick<Annotation, "ink" | "color" | "strokeWidth" | "pdfAnnotationType" | "drawingData">,
    scale: number,
): InkStrokeStyle {
    const colorKey = getInkColor(annotation);
    const widthLevel = getInkWidthLevel(annotation);
    return {
        color: formatInkColor(colorKey),
        width: formatInkWidth(widthLevel, scale),
        colorKey,
        widthLevel,
    };
}

/**
 * Supported, renderable reflow ink payload for an annotation. Unknown versions,
 * malformed payloads, legacy page drawings and strokes with fewer than two
 * points are skipped safely (`null`).
 */
export function getRenderableReflowInk(
    annotation: Annotation | null | undefined,
): InkReflowPayloadAny | null {
    if (!annotation || typeof annotation !== "object") return null;
    if (!isInkAnnotation(annotation)) return null;
    const ink = annotation.ink;
    if (ink === undefined || !isSupportedInkPayload(ink)) return null;
    if (ink.kind !== "reflow") return null;
    if (!Array.isArray(ink.points) || ink.points.length < 2) return null;
    return ink;
}

export function getInkAnnotationSectionIndex(
    annotation: Annotation | null | undefined,
): number | null {
    const ink = getRenderableReflowInk(annotation);
    return ink ? ink.sectionIndex : null;
}

/**
 * Supported, renderable fixed-page ink payload for an annotation. Unknown
 * versions, malformed payloads, legacy PDF drawings and strokes with fewer
 * than two points are skipped safely (`null`).
 */
export function getRenderablePageInk(
    annotation: Annotation | null | undefined,
): InkPagePayload | null {
    if (!annotation || typeof annotation !== "object") return null;
    if (!isInkAnnotation(annotation)) return null;
    const ink = annotation.ink;
    if (ink === undefined || !isSupportedInkPayload(ink)) return null;
    if (ink.kind !== "page") return null;
    if (!Array.isArray(ink.points) || ink.points.length < 2) return null;
    return ink;
}

/**
 * Section/page identity used for incremental engine rendering/cleanup. Reflow
 * strokes map to their source section; page ink maps its persisted 1-based
 * `pageNumber` to the zero-based comic section/page index.
 */
export function getInkAnnotationRenderSectionIndex(
    annotation: Annotation | null | undefined,
): number | null {
    const reflow = getRenderableReflowInk(annotation);
    if (reflow) return reflow.sectionIndex;
    if (!annotation || typeof annotation !== "object" || !isInkAnnotation(annotation)) return null;
    const ink = annotation.ink;
    if (ink === undefined || !isSupportedInkPayload(ink) || ink.kind !== "page") return null;
    return ink.pageNumber - 1;
}

/**
 * Minimal overlayer contract shared by Foliate's tracked Overlayer and the
 * engine-managed comic page overlays used where fixed-layout renderers do not
 * provide one (paged comics and the continuous comic strip).
 */
export interface FoliateInkOverlayerLike {
    element?: Element | null;
    addInk(key: string, points: readonly InkAnchorPoint[], color: string, width: number): void;
    removeInk?(key: string): void;
}

/**
 * Adapter surface for one rendered comic page (zero-based section index). The
 * event/display space is the section iframe viewport for paged comics and the
 * top-level reading viewport for scroll comics; `normalizedToOverlay` maps
 * canonical normalized page coordinates into the ink overlayer's local space.
 */
export interface ComicPageSurface {
    sectionIndex: number;
    pageNumber: number;
    doc: Document | null;
    image: Element | null;
    overlayer: FoliateInkOverlayerLike;
    /** Event target root receiving the page's pointer events. */
    eventRoot: EventTarget;
    /** Elements whose touch-action/user-select are suppressed while drawing. */
    styleElements: Element[];
    /** Elements that receive the active comic tool cursor; never the scroll scroller. */
    cursorElements: Element[];
    getImageRect(): Rect | null;
    /**
     * Ratio of displayed CSS pixels to overlay/event CSS pixels (for example
     * the fixed-layout iframe transform scale). Stroke widths are divided by
     * this so their on-screen thickness matches scroll/reflow ink.
     */
    getDisplayScale?(): number;
    normalizedToOverlay(normalized: Point): InkAnchorPoint | null;
    normalizedToDisplay(normalized: Point): InkAnchorPoint | null;
    pointerToNormalized(point: InkAnchorPoint): InkAnchorPoint | null;
}

/**
 * Displayed-to-inner CSS pixel ratio for a paged section document. The
 * fixed-layout renderer sizes iframes in page CSS pixels and scales them with
 * a CSS transform (`fit-page`, fit-width or numeric zoom), so overlay stroke
 * widths inside the iframe need this ratio to stay screen-equivalent.
 */
export function getComicDisplayScale(doc: Document | null | undefined): number {
    if (!doc || typeof doc !== "object") return 1;
    try {
        const view = doc.defaultView as (Window & { frameElement?: Element | null }) | null;
        const frame = view?.frameElement ?? null;
        if (!frame || typeof (frame as Element).getBoundingClientRect !== "function") return 1;
        const frameRect = (frame as Element).getBoundingClientRect();
        const frameWidth = Number.isFinite(frameRect?.width) ? frameRect.width : 0;
        const frameHeight = Number.isFinite(frameRect?.height) ? frameRect.height : 0;
        if (frameWidth <= 0 && frameHeight <= 0) return 1;
        const root = doc.documentElement ?? null;
        const rootRect = root && typeof root.getBoundingClientRect === "function"
            ? root.getBoundingClientRect()
            : null;
        const innerWidth = (root && typeof root.clientWidth === "number" && root.clientWidth > 0
            ? root.clientWidth
            : Number.isFinite(rootRect?.width) && (rootRect?.width ?? 0) > 0
                ? rootRect!.width
                : Number.isFinite(view?.innerWidth) && (view?.innerWidth ?? 0) > 0
                    ? view!.innerWidth
                    : 0);
        const innerHeight = (root && typeof root.clientHeight === "number" && root.clientHeight > 0
            ? root.clientHeight
            : Number.isFinite(rootRect?.height) && (rootRect?.height ?? 0) > 0
                ? rootRect!.height
                : Number.isFinite(view?.innerHeight) && (view?.innerHeight ?? 0) > 0
                    ? view!.innerHeight
                    : 0);
        const scaleX = innerWidth > 0 && frameWidth > 0 ? frameWidth / innerWidth : NaN;
        const scaleY = innerHeight > 0 && frameHeight > 0 ? frameHeight / innerHeight : NaN;
        const scale = Number.isFinite(scaleX) && scaleX > 0
            ? scaleX
            : Number.isFinite(scaleY) && scaleY > 0
                ? scaleY
                : 1;
        return Number.isFinite(scale) && scale > 0 ? scale : 1;
    } catch {
        return 1;
    }
}

export interface BuildComicPageInkPayloadInput {
    pageNumber: number;
    color?: HighlightColor | string | null;
    widthLevel?: InkWidthLevel | number | null;
    points: readonly (Point | unknown)[];
}

/** Build a validated versioned comic page ink payload, or `null` when unusable. */
export function buildComicPageInkPayload(
    input: BuildComicPageInkPayloadInput,
): InkPagePayload | null {
    if (!input || typeof input !== "object") return null;
    const pageNumber = input.pageNumber;
    if (!isFiniteNumber(pageNumber) || !Number.isInteger(pageNumber) || pageNumber < 1) {
        return null;
    }
    const points: Array<{ x: number; y: number }> = [];
    if (Array.isArray(input.points)) {
        for (const value of input.points) {
            if (!isFiniteInkPoint(value)) continue;
            points.push(clampComicPagePoint(value));
        }
    }
    if (points.length < 2) return null;
    return {
        version: 1,
        kind: "page",
        color: normalizeInkColor(input.color),
        widthLevel: normalizeInkWidthLevel(input.widthLevel),
        pageNumber,
        points,
    };
}

export interface BuildComicInkAnnotationInput extends BuildComicPageInkPayloadInput {
    bookId: string;
    id?: string;
    createdAt?: Date | string | number | null;
}

export interface ReflowStrokeResolveOptions {
    /** Optional guard (for example a cross-section check) before resolving. */
    allowAnchor?: (anchor: InkPointAnchor, index: number) => boolean;
    /** Optional coordinate conversion applied after resolution. */
    convert?: (point: InkAnchorPoint) => InkAnchorPoint;
}

/**
 * Resolve a reflow stroke's stored anchors against the current section layout.
 * Only unresolvable points are dropped; finite resolved points are returned in
 * order. Never throws.
 */
export function resolveReflowStrokePoints(
    payload: Pick<InkReflowPayload, "points"> | readonly InkPointAnchor[] | null | undefined,
    context: StoredAnchorResolutionContext,
    options: ReflowStrokeResolveOptions = {},
): InkAnchorPoint[] {
    let raw: unknown = null;
    if (Array.isArray(payload)) {
        raw = payload;
    } else if (payload && typeof payload === "object") {
        const points = (payload as { points?: unknown }).points;
        if (Array.isArray(points)) raw = points;
    }
    const anchors = filterValidInkAnchors(raw);
    const points: InkAnchorPoint[] = [];

    for (let index = 0; index < anchors.length; index += 1) {
        const anchor = anchors[index];
        if (options.allowAnchor) {
            let allowed = false;
            try {
                allowed = options.allowAnchor(anchor, index);
            } catch {
                allowed = false;
            }
            if (!allowed) continue;
        }

        let resolved: InkAnchorPoint | null = null;
        try {
            resolved = resolveStoredAnchor(anchor, context);
        } catch {
            resolved = null;
        }
        if (!isFiniteInkPoint(resolved)) continue;

        let point: unknown = { x: resolved.x, y: resolved.y };
        if (options.convert) {
            try {
                point = options.convert({ x: resolved.x, y: resolved.y });
            } catch {
                continue;
            }
        }
        if (!isFiniteInkPoint(point)) continue;
        points.push({ x: point.x, y: point.y });
    }

    return points;
}

function hasResolvedKind(value: unknown): value is ResolvedAnchor {
    return Boolean(value && typeof value === "object" && "kind" in (value as object));
}

/**
 * Convert a stroke payload (or raw point array) into finite points. With a
 * `resolve` callback, stored reflow anchors are passed to it and the returned
 * resolved anchor or `{ x, y }` point is normalized. Without a callback, raw
 * page/`{ x, y }` points are normalized and unresolved anchors yield `[]`.
 */
export function pointsForStroke(
    source: { points?: unknown } | readonly unknown[] | null | undefined,
    resolve?: ((anchor: InkPointAnchor, index: number) => InkAnchorPoint | ResolvedAnchor | null | undefined) | null,
): InkAnchorPoint[] {
    const raw = Array.isArray(source)
        ? source
        : source && typeof source === "object" && Array.isArray((source as { points?: unknown }).points)
            ? (source as { points: unknown[] }).points
            : null;
    if (!raw) return [];

    if (!resolve) return normalizeInkPoints(raw);

    const points: InkAnchorPoint[] = [];
    raw.forEach((value, index) => {
        if (!isValidInkPointAnchor(value)) return;
        let resolved: unknown;
        try {
            resolved = resolve(value, index);
        } catch {
            return;
        }
        let point: InkAnchorPoint | null = null;
        if (hasResolvedKind(resolved)) {
            point = resolveReflowPoint(resolved);
        } else if (isFiniteInkPoint(resolved)) {
            point = { x: resolved.x, y: resolved.y };
        }
        if (isFiniteInkPoint(point)) points.push({ x: point.x, y: point.y });
    });
    return points;
}

export interface InkOverlayContext {
    frameElement?: Element | null;
    overlayElement?: Element | null;
    frameRect?: Pick<Box, "left" | "top"> | null;
    overlayRect?: Pick<Box, "left" | "top"> | null;
    viewScale?: number;
}

export interface InkOverlayOffset {
    dx: number;
    dy: number;
}

function readOrigin(value: unknown): { left: number; top: number } | null {
    if (!value || typeof value !== "object") return null;
    const rect = value as { left?: unknown; top?: unknown };
    if (!isFiniteNumber(rect.left) || !isFiniteNumber(rect.top)) return null;
    return { left: rect.left, top: rect.top };
}

function measureElementOrigin(element: Element | null | undefined): { left: number; top: number } | null {
    if (!element || typeof (element as { getBoundingClientRect?: unknown }).getBoundingClientRect !== "function") {
        return null;
    }
    try {
        return readOrigin(element.getBoundingClientRect());
    } catch {
        return null;
    }
}

/** Translation from section-local client coordinates into overlay-local coordinates. */
export function computeInkOverlayOffset(context: InkOverlayContext | null | undefined): InkOverlayOffset {
    if (!context || typeof context !== "object") return { dx: 0, dy: 0 };
    const scale = normalizeViewScale(context.viewScale);
    const frame = readOrigin(context.frameRect) ?? measureElementOrigin(context.frameElement);
    const overlay = readOrigin(context.overlayRect) ?? measureElementOrigin(context.overlayElement);
    const dx = ((frame ? frame.left : 0) - (overlay ? overlay.left : 0)) / scale;
    const dy = ((frame ? frame.top : 0) - (overlay ? overlay.top : 0)) / scale;
    return {
        dx: Number.isFinite(dx) ? dx : 0,
        dy: Number.isFinite(dy) ? dy : 0,
    };
}

function resolveOffset(
    value: InkOverlayOffset | InkOverlayContext | null | undefined,
): InkOverlayOffset {
    if (value && typeof value === "object" && isFiniteNumber((value as InkOverlayOffset).dx)
        && isFiniteNumber((value as InkOverlayOffset).dy)) {
        return value as InkOverlayOffset;
    }
    return computeInkOverlayOffset(value as InkOverlayContext | null | undefined);
}

export function sectionPointToOverlayPoint(
    point: InkAnchorPoint,
    offsetOrContext?: InkOverlayOffset | InkOverlayContext | null,
): InkAnchorPoint {
    const offset = resolveOffset(offsetOrContext);
    return { x: point.x + offset.dx, y: point.y + offset.dy };
}

export function overlayPointToSectionPoint(
    point: InkAnchorPoint,
    offsetOrContext?: InkOverlayOffset | InkOverlayContext | null,
): InkAnchorPoint {
    const offset = resolveOffset(offsetOrContext);
    return { x: point.x - offset.dx, y: point.y - offset.dy };
}

export function convertInkPointsToOverlay(
    points: readonly InkAnchorPoint[],
    offsetOrContext?: InkOverlayOffset | InkOverlayContext | null,
): InkAnchorPoint[] {
    const offset = resolveOffset(offsetOrContext);
    const converted: InkAnchorPoint[] = [];
    for (const point of points) {
        if (!isFiniteInkPoint(point)) continue;
        converted.push({ x: point.x + offset.dx, y: point.y + offset.dy });
    }
    return converted;
}

/** Build the overlay coordinate context from a section document and overlayer. */
export function inkOverlayContextFor(
    doc: Document | null | undefined,
    overlayer: { element?: Element | null } | null | undefined,
    viewScale: number | null | undefined = 1,
): InkOverlayContext {
    let frameElement: Element | null = null;
    try {
        frameElement = (doc?.defaultView as { frameElement?: Element | null } | null | undefined)?.frameElement ?? null;
    } catch {
        frameElement = null;
    }
    let overlayElement: Element | null = null;
    try {
        overlayElement = overlayer?.element ?? null;
    } catch {
        overlayElement = null;
    }
    return { frameElement, overlayElement, viewScale: normalizeViewScale(viewScale) };
}

export interface BuildReflowInkPayloadInput {
    sectionIndex: number;
    color?: HighlightColor | string | null;
    widthLevel?: InkWidthLevel | number | null;
    points: readonly InkPointAnchor[] | readonly unknown[];
}

/** Build a validated versioned reflow ink payload, or `null` when unusable. */
export function buildReflowInkPayload(input: BuildReflowInkPayloadInput): InkReflowPayload | null {
    if (!input || typeof input !== "object") return null;
    const sectionIndex = input.sectionIndex;
    if (!isFiniteNumber(sectionIndex) || !Number.isInteger(sectionIndex) || sectionIndex < 0) {
        return null;
    }
    const points = filterValidInkAnchors(input.points);
    if (points.length < 2) return null;
    return {
        version: 1,
        kind: "reflow",
        color: normalizeInkColor(input.color),
        widthLevel: normalizeInkWidthLevel(input.widthLevel),
        sectionIndex,
        points,
    };
}

export interface BuildReflowInkAnnotationInput extends BuildReflowInkPayloadInput {
    bookId: string;
    id?: string;
    createdAt?: Date | string | number | null;
}

function createInkId(): string {
    try {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
            return crypto.randomUUID();
        }
    } catch {
        // Fall through to a non-crypto unique id for constrained test hosts.
    }
    return `ink-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function toDate(value: BuildReflowInkAnnotationInput["createdAt"]): Date {
    if (value instanceof Date && Number.isFinite(value.getTime())) return new Date(value.getTime());
    if (typeof value === "string" || typeof value === "number") {
        const parsed = new Date(value);
        if (Number.isFinite(parsed.getTime())) return parsed;
    }
    return new Date();
}

function getReflowInkLocation(payload: InkReflowPayloadAny): string {
    const first = payload.points[0];
    if (first?.kind === "text") return first.cfi;
    if (first?.kind === "block" || first?.kind === "box") return first.locator;
    return `section:${payload.sectionIndex}`;
}

/**
 * Build the complete legacy-visible `Annotation` envelope for a reflowable ink
 * stroke. Returns `null` for malformed input or fewer than two valid anchors.
 */
export function buildReflowInkAnnotation(
    input: BuildReflowInkAnnotationInput,
): Annotation | null {
    if (!input || typeof input !== "object" || typeof input.bookId !== "string") return null;
    const payload = buildReflowInkPayload(input);
    if (!payload) return null;
    const id = typeof input.id === "string" && input.id.trim().length > 0
        ? input.id
        : createInkId();
    return {
        id,
        bookId: input.bookId,
        type: "note",
        location: getReflowInkLocation(payload),
        selectedText: INK_PLACEHOLDER_TEXT,
        color: payload.color,
        createdAt: toDate(input.createdAt),
        ink: payload,
    };
}

export interface BuildReflowInkV2PayloadInput {
    sectionIndex: number;
    color?: HighlightColor | string | null;
    widthLevel?: InkWidthLevel | number | null;
    points: readonly InkPointAnchorV2[] | readonly unknown[];
}

function normalizeV2Anchors(points: readonly unknown[]): InkPointAnchorV2[] {
    const anchors: InkPointAnchorV2[] = [];
    for (const value of points) {
        if (!isValidReflowV2Anchor(value)) continue;
        anchors.push(quantizeReflowV2Anchor(value));
    }
    return anchors;
}

export function buildReflowInkPayloadV2(input: BuildReflowInkV2PayloadInput): InkReflowPayloadV2 | null {
    if (!input || typeof input !== "object") return null;
    if (!Number.isInteger(input.sectionIndex) || input.sectionIndex < 0) return null;
    const points = normalizeV2Anchors(Array.isArray(input.points) ? input.points : []);
    if (points.length < 2) return null;
    return {
        version: 2,
        kind: "reflow",
        color: normalizeInkColor(input.color),
        widthLevel: normalizeInkWidthLevel(input.widthLevel),
        sectionIndex: input.sectionIndex,
        points,
    };
}

export interface BuildReflowInkV2AnnotationInput extends BuildReflowInkV2PayloadInput {
    bookId: string;
    id?: string;
    createdAt?: Date | string | number | null;
}

export function buildReflowInkAnnotationV2(input: BuildReflowInkV2AnnotationInput): Annotation | null {
    if (!input || typeof input !== "object" || typeof input.bookId !== "string") return null;
    const payload = buildReflowInkPayloadV2(input);
    if (!payload) return null;
    const id = typeof input.id === "string" && input.id.trim().length > 0 ? input.id : createInkId();
    return {
        id,
        bookId: input.bookId,
        type: "note",
        location: getReflowInkLocation(payload),
        selectedText: INK_PLACEHOLDER_TEXT,
        color: payload.color,
        createdAt: toDate(input.createdAt),
        ink: payload,
    };
}

/**
 * Build the complete legacy-visible `Annotation` envelope for a comic page ink
 * stroke. `pageNumber` is the persisted 1-based section/page index; the
 * dedicated `ink:comic:{pageNumber}` location is only a compatibility field.
 */
export function buildComicInkAnnotation(
    input: BuildComicInkAnnotationInput,
): Annotation | null {
    if (!input || typeof input !== "object" || typeof input.bookId !== "string") return null;
    const payload = buildComicPageInkPayload(input);
    if (!payload) return null;
    const id = typeof input.id === "string" && input.id.trim().length > 0
        ? input.id
        : createInkId();
    return {
        id,
        bookId: input.bookId,
        type: "note",
        location: `ink:comic:${payload.pageNumber}`,
        selectedText: INK_PLACEHOLDER_TEXT,
        color: payload.color,
        createdAt: toDate(input.createdAt),
        pageNumber: payload.pageNumber,
        ink: payload,
    };
}

export interface EraserHitOptions {
    strokeWidth?: number;
    tolerance?: number;
}

export function pointToSegmentDistance(
    point: InkAnchorPoint,
    start: InkAnchorPoint,
    end: InkAnchorPoint,
): number {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) {
        return Math.hypot(point.x - start.x, point.y - start.y);
    }
    const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
    const t = projection < 0 ? 0 : projection > 1 ? 1 : projection;
    return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

export function pointToPolylineDistance(
    point: InkAnchorPoint,
    points: readonly InkAnchorPoint[],
): number {
    const valid = normalizeInkPoints(points);
    if (valid.length === 0) return Number.POSITIVE_INFINITY;
    if (valid.length === 1) return Math.hypot(point.x - valid[0].x, point.y - valid[0].y);
    let minimum = Number.POSITIVE_INFINITY;
    for (let index = 1; index < valid.length; index += 1) {
        const distance = pointToSegmentDistance(point, valid[index - 1], valid[index]);
        if (distance < minimum) minimum = distance;
    }
    return minimum;
}

function cross(a: InkAnchorPoint, b: InkAnchorPoint, c: InkAnchorPoint): number {
    return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: InkAnchorPoint, b: InkAnchorPoint, p: InkAnchorPoint): boolean {
    const epsilon = 1e-9;
    return p.x >= Math.min(a.x, b.x) - epsilon
        && p.x <= Math.max(a.x, b.x) + epsilon
        && p.y >= Math.min(a.y, b.y) - epsilon
        && p.y <= Math.max(a.y, b.y) + epsilon;
}

export function segmentsIntersect(
    a1: InkAnchorPoint,
    a2: InkAnchorPoint,
    b1: InkAnchorPoint,
    b2: InkAnchorPoint,
): boolean {
    const epsilon = 1e-9;
    const d1 = cross(b1, b2, a1);
    const d2 = cross(b1, b2, a2);
    const d3 = cross(a1, a2, b1);
    const d4 = cross(a1, a2, b2);
    if (((d1 > epsilon && d2 < -epsilon) || (d1 < -epsilon && d2 > epsilon))
        && ((d3 > epsilon && d4 < -epsilon) || (d3 < -epsilon && d4 > epsilon))) {
        return true;
    }
    if (Math.abs(d1) <= epsilon && onSegment(b1, b2, a1)) return true;
    if (Math.abs(d2) <= epsilon && onSegment(b1, b2, a2)) return true;
    if (Math.abs(d3) <= epsilon && onSegment(a1, a2, b1)) return true;
    if (Math.abs(d4) <= epsilon && onSegment(a1, a2, b2)) return true;
    return false;
}

export function segmentToSegmentDistance(
    a1: InkAnchorPoint,
    a2: InkAnchorPoint,
    b1: InkAnchorPoint,
    b2: InkAnchorPoint,
): number {
    if (segmentsIntersect(a1, a2, b1, b2)) return 0;
    return Math.min(
        pointToSegmentDistance(a1, b1, b2),
        pointToSegmentDistance(a2, b1, b2),
        pointToSegmentDistance(b1, a1, a2),
        pointToSegmentDistance(b2, a1, a2),
    );
}

/**
 * Hit-test an eraser polyline against one ink stroke polyline. Returns true
 * when any eraser segment comes within `strokeWidth / 2 + tolerance` of any
 * stroke segment (or a single-point tap is that close to the stroke).
 */
export function eraserHitsStroke(
    strokePoints: unknown,
    eraserPoints: unknown,
    options: EraserHitOptions = {},
): boolean {
    const stroke = normalizeInkPoints(strokePoints);
    const eraser = normalizeInkPoints(eraserPoints);
    if (stroke.length === 0 || eraser.length === 0) return false;

    const strokeWidth = isFiniteNumber(options.strokeWidth) && options.strokeWidth > 0
        ? options.strokeWidth
        : 0;
    const tolerance = isFiniteNumber(options.tolerance) && options.tolerance > 0
        ? options.tolerance
        : 0;
    const threshold = strokeWidth / 2 + tolerance;

    if (stroke.length === 1) {
        if (eraser.length === 1) {
            return Math.hypot(stroke[0].x - eraser[0].x, stroke[0].y - eraser[0].y) <= threshold;
        }
        return pointToPolylineDistance(stroke[0], eraser) <= threshold;
    }
    if (eraser.length === 1) {
        return pointToPolylineDistance(eraser[0], stroke) <= threshold;
    }

    for (let strokeIndex = 1; strokeIndex < stroke.length; strokeIndex += 1) {
        for (let eraserIndex = 1; eraserIndex < eraser.length; eraserIndex += 1) {
            const distance = segmentToSegmentDistance(
                stroke[strokeIndex - 1],
                stroke[strokeIndex],
                eraser[eraserIndex - 1],
                eraser[eraserIndex],
            );
            if (distance <= threshold) return true;
        }
    }
    return false;
}

import { pickVisibleAnchorRect } from "../foliate/selection-anchor";
import { baseRectToVisualRect } from "./reader-view-geometry";
import { normalizeViewScale } from "./reader-view-scale";
import { isValidSectionIndex } from "./selection-lifecycle";

export const MAX_SELECTION_BUBBLE_CHARS = 2000;
export const MIN_SELECTION_HEIGHT = 24;

const DEFAULT_VIEWPORT_WIDTH = 1024;
const DEFAULT_VIEWPORT_HEIGHT = 768;

export interface SelectionPosition {
    x: number;
    y: number;
    height?: number;
}

export interface TextSelection {
    text: string;
    position: SelectionPosition;
}

export interface SelectionFrameGeometry {
    frameOrigin: { left: number; top: number };
    viewScale: number;
}

export interface ReaderTextSelection extends TextSelection, SelectionFrameGeometry {
    cfi: string;
    sectionIndex: number;
    anchor?: Range | MouseEvent;
    annotationId?: string;
}

export type DictionaryOrigin = "existing-highlight" | "selection-bubble";

export interface SelectionViewport {
    width: number;
    height: number;
}

export interface CreateReaderTextSelectionInput {
    cfi: string;
    sectionIndex: number;
    text: string;
    anchor?: Range | MouseEvent;
    annotationId?: string;
    viewScale?: number;
    viewport?: SelectionViewport;
}

export function isSelectionWithinBubbleLimit(text: string): boolean {
    return text.trim().length <= MAX_SELECTION_BUBBLE_CHARS;
}

function positiveDimension(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function viewportOf(viewport?: SelectionViewport): SelectionViewport {
    const windowWidth = typeof window === "undefined" ? null : positiveDimension(window.innerWidth);
    const windowHeight = typeof window === "undefined" ? null : positiveDimension(window.innerHeight);
    return {
        width: positiveDimension(viewport?.width) ?? windowWidth ?? DEFAULT_VIEWPORT_WIDTH,
        height: positiveDimension(viewport?.height) ?? windowHeight ?? DEFAULT_VIEWPORT_HEIGHT,
    };
}

function isRangeAnchor(anchor: Range | MouseEvent): anchor is Range {
    const candidate = anchor as unknown as Partial<Range> & { clientX?: unknown };
    return typeof candidate === "object"
        && candidate !== null
        && typeof candidate.getBoundingClientRect === "function"
        && candidate.startContainer !== undefined;
}

function isMouseAnchor(anchor: Range | MouseEvent): anchor is MouseEvent {
    const candidate = anchor as unknown as { clientX?: unknown; clientY?: unknown };
    return typeof candidate?.clientX === "number"
        && Number.isFinite(candidate.clientX)
        && typeof candidate?.clientY === "number"
        && Number.isFinite(candidate.clientY);
}

function frameOriginOfRange(range: Range): { left: number; top: number } {
    const frameElement = range.startContainer?.ownerDocument?.defaultView?.frameElement;
    if (!frameElement || typeof frameElement.getBoundingClientRect !== "function") {
        return { left: 0, top: 0 };
    }
    const rect = frameElement.getBoundingClientRect();
    return {
        left: Number.isFinite(rect.left) ? rect.left : 0,
        top: Number.isFinite(rect.top) ? rect.top : 0,
    };
}

/**
 * Snapshot a completed text selection with its visual anchor position. The
 * returned payload is explicit so callers never read async selected state.
 */
export function createReaderTextSelection(
    input: CreateReaderTextSelectionInput,
): ReaderTextSelection | null {
    const text = input.text.trim();
    if (!input.cfi || (!text && !input.annotationId)) return null;
    if (!isValidSectionIndex(input.sectionIndex)) return null;

    const viewScale = normalizeViewScale(input.viewScale);
    const viewport = viewportOf(input.viewport);
    const frameOrigin = input.anchor && isRangeAnchor(input.anchor)
        ? frameOriginOfRange(input.anchor)
        : { left: 0, top: 0 };
    let position: SelectionPosition | null = null;

    if (input.anchor && isRangeAnchor(input.anchor)) {
        const range = input.anchor;
        const clientRects = typeof range.getClientRects === "function"
            ? Array.from(range.getClientRects())
            : [];
        const visualRects = clientRects.length > 0
            ? clientRects.map((rect) => baseRectToVisualRect(rect, frameOrigin, viewScale))
            : [baseRectToVisualRect(range.getBoundingClientRect(), frameOrigin, viewScale)];
        const target = pickVisibleAnchorRect(visualRects, {
            left: 0,
            top: 0,
            right: viewport.width,
            bottom: viewport.height,
        });
        if (target) {
            position = {
                x: target.left + target.width / 2,
                y: target.top,
                height: Math.max(target.height, MIN_SELECTION_HEIGHT),
            };
        }
    }

    if (!position && input.anchor && isMouseAnchor(input.anchor)) {
        position = { x: input.anchor.clientX, y: input.anchor.clientY };
    }

    if (!position) {
        position = { x: viewport.width / 2, y: viewport.height / 3 };
    }

    return {
        cfi: input.cfi,
        sectionIndex: input.sectionIndex,
        text,
        position,
        anchor: input.anchor,
        annotationId: input.annotationId,
        frameOrigin,
        viewScale,
    };
}

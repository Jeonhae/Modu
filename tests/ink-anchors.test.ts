// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InkPointAnchor } from "../src/core/types";
import * as CFI from "../src/features/reader/foliate-js-runtime/epubcfi.js";
import {
    blockAnchorForPoint,
    createInkAnchorCache,
    createInkPointAnchor,
    makeReflowAnchor,
    makeTextAnchor,
    resolveInkPointAnchor,
    resolveReflowPoint,
    resolveStoredAnchor,
    sectionAnchorForPoint,
    sectionBoxForDocument,
    type Box,
    type ReflowAnchorView,
    type ResolvedTextAnchor,
} from "../src/features/reader/lib/ink-anchors";

interface RectInit {
    left: number;
    top: number;
    width: number;
    height: number;
}

const rangeRectDescriptor = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
let rangeRectResolver: ((range: Range) => RectInit | null) | null = null;

function domRect(rect: RectInit): DOMRect {
    return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
    } as DOMRect;
}

function mockElementRect(element: Element, rect: RectInit): void {
    Object.defineProperty(element, "getBoundingClientRect", {
        configurable: true,
        writable: true,
        value: () => domRect(rect),
    });
}

function setDocumentMethod(name: string, value: unknown): void {
    Object.defineProperty(document, name, {
        configurable: true,
        writable: true,
        value,
    });
}

function makeTextFixture(text = "Hello") {
    const p = document.createElement("p");
    const textNode = document.createTextNode(text);
    p.appendChild(textNode);
    document.body.appendChild(p);
    return { p, textNode };
}

function makeRange(startContainer: Node, startOffset: number, endOffset = startOffset): Range {
    const range = document.createRange();
    range.setStart(startContainer, startOffset);
    range.setEnd(startContainer, endOffset);
    return range;
}

function setCaretPosition(node: Node | null, offset: number): ReturnType<typeof vi.fn> {
    const spy = vi.fn(() => (node ? { offsetNode: node, offset } : null));
    setDocumentMethod("caretPositionFromPoint", spy);
    return spy;
}

function fakeRange(rect: RectInit, extra: Record<string, unknown> = {}): Range {
    return {
        getBoundingClientRect: () => domRect(rect),
        collapsed: false,
        ...extra,
    } as unknown as Range;
}

beforeEach(() => {
    document.body.innerHTML = "";
    rangeRectResolver = null;
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        writable: true,
        value(this: Range) {
            const rect = rangeRectResolver?.(this);
            return domRect(rect ?? { left: 0, top: 0, width: 0, height: 0 });
        },
    });
});

afterEach(() => {
    for (const property of [
        "caretPositionFromPoint",
        "caretRangeFromPoint",
        "elementsFromPoint",
        "elementFromPoint",
    ]) {
        delete (document as unknown as Record<string, unknown>)[property];
    }
    delete (document.documentElement as unknown as Record<string, unknown>).getBoundingClientRect;
    delete (document.body as unknown as Record<string, unknown>).getBoundingClientRect;
    if (rangeRectDescriptor) {
        Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeRectDescriptor);
    } else {
        delete (Range.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
    }
    vi.restoreAllMocks();
});

describe("resolveReflowPoint", () => {
    it("resolves a text anchor offset from its glyph box", () => {
        const resolved: ResolvedTextAnchor = {
            kind: "text",
            rect: { left: 100, top: 50, width: 8, height: 16 },
            dx: 2,
            dy: -1,
        };
        const point = resolveReflowPoint(resolved);
        expect(point).not.toBeNull();
        expect(point).toEqual({ x: 102, y: 49 });
    });

    it("resolves block and section fallback anchors", () => {
        expect(resolveReflowPoint({
            kind: "block",
            rect: { left: 10, top: 20, width: 100, height: 40 },
            dx: 3,
            dy: 4,
        })).toEqual({ x: 13, y: 24 });
        expect(resolveReflowPoint({
            kind: "block",
            rect: { left: 10, top: 20 } as Box,
            dx: 3,
            dy: 4,
        })).toEqual({ x: 13, y: 24 });
        expect(resolveReflowPoint({
            kind: "section",
            fx: 0.5,
            fy: 0.25,
            sectionBox: { left: 0, top: 0, width: 400, height: 800 },
        })).toEqual({ x: 200, y: 200 });
    });

    it("supports offsets outside the glyph/block box", () => {
        expect(resolveReflowPoint({
            kind: "text",
            rect: { left: 100, top: 50, width: 8, height: 16 },
            dx: -20,
            dy: 30,
        })).toEqual({ x: 80, y: 80 });
    });

    it("returns null for malformed, non-finite, or unknown anchors", () => {
        expect(resolveReflowPoint(null as unknown as ResolvedTextAnchor)).toBeNull();
        expect(resolveReflowPoint(undefined as unknown as ResolvedTextAnchor)).toBeNull();
        expect(resolveReflowPoint({
            kind: "text",
            rect: { left: Number.NaN, top: 0, width: 1, height: 1 },
            dx: 0,
            dy: 0,
        })).toBeNull();
        expect(resolveReflowPoint({
            kind: "block",
            rect: { left: 0, top: 0, width: 10, height: 10 },
            dx: Number.POSITIVE_INFINITY,
            dy: 0,
        })).toBeNull();
        expect(resolveReflowPoint({
            kind: "section",
            fx: 0.5,
            fy: Number.NaN,
            sectionBox: { left: 0, top: 0, width: 100, height: 100 },
        })).toBeNull();
        expect(resolveReflowPoint({
            kind: "section",
            fx: 0.5,
            fy: 0.5,
            sectionBox: { left: 0, top: 0, width: Number.NaN, height: 100 },
        })).toBeNull();
        expect(resolveReflowPoint({ kind: "bogus" } as unknown as ResolvedTextAnchor)).toBeNull();
    });
});

describe("makeTextAnchor", () => {
    it("uses caretPositionFromPoint to build a single-character CFI anchor", () => {
        const { textNode } = makeTextFixture("Hello");
        const caretSpy = setCaretPosition(textNode, 2);
        rangeRectResolver = () => ({ left: 100, top: 50, width: 8, height: 16 });
        let cfiRange: Range | null = null;
        const view = {
            getCFI: vi.fn((_index: number, range: Range) => {
                cfiRange = range;
                return "epubcfi(/6/2!/4/2,/1:2,/1:3)";
            }),
        };

        const anchor = makeTextAnchor(document, view, 3, { x: 102, y: 49 });

        expect(anchor).toEqual({
            kind: "text",
            cfi: "epubcfi(/6/2!/4/2,/1:2,/1:3)",
            dx: 2,
            dy: -1,
        });
        expect(caretSpy).toHaveBeenCalledWith(102, 49);
        expect(view.getCFI).toHaveBeenCalledWith(3, expect.any(Range));
        expect(cfiRange).not.toBeNull();
        expect(cfiRange!.startContainer).toBe(textNode);
        expect(cfiRange!.startOffset).toBe(2);
        expect(cfiRange!.endOffset).toBe(3);
    });

    it("falls back to caretRangeFromPoint when caretPositionFromPoint is unavailable or returns null", () => {
        const { textNode } = makeTextFixture("Hello");
        const caretRangeSpy = vi.fn(() => makeRange(textNode, 1, 1));
        setDocumentMethod("caretRangeFromPoint", caretRangeSpy);
        rangeRectResolver = () => ({ left: 108, top: 50, width: 8, height: 16 });
        let cfiRange: Range | null = null;
        const view = {
            getCFI: vi.fn((_index: number, range: Range) => {
                cfiRange = range;
                return "epubcfi(/6/2!/4/2,/1:1,/1:2)";
            }),
        };

        const anchor = makeTextAnchor(document, view, 0, { x: 110, y: 54 });

        expect(caretRangeSpy).toHaveBeenCalledWith(110, 54);
        expect(anchor).toEqual({
            kind: "text",
            cfi: "epubcfi(/6/2!/4/2,/1:1,/1:2)",
            dx: 2,
            dy: 4,
        });
        expect(cfiRange!.startOffset).toBe(1);
        expect(cfiRange!.endOffset).toBe(2);

        setDocumentMethod("caretPositionFromPoint", vi.fn(() => null));
        const second = makeTextAnchor(document, view, 0, { x: 110, y: 54 });
        expect(second?.kind).toBe("text");
        expect(caretRangeSpy).toHaveBeenCalledTimes(2);
    });

    it("clamps offsets at the text boundaries and at the end of the node", () => {
        const { textNode } = makeTextFixture("Hello");
        setCaretPosition(textNode, 5);
        rangeRectResolver = () => ({ left: 132, top: 50, width: 8, height: 16 });
        const offsets: Array<[number, number]> = [];
        const view = {
            getCFI: vi.fn((_index: number, range: Range) => {
                offsets.push([range.startOffset, range.endOffset]);
                return "cfi";
            }),
        };

        expect(makeTextAnchor(document, view, 0, { x: 135, y: 55 })).toEqual({
            kind: "text",
            cfi: "cfi",
            dx: 3,
            dy: 5,
        });
        expect(offsets).toEqual([[4, 5]]);

        setCaretPosition(textNode, -3);
        makeTextAnchor(document, view, 0, { x: 135, y: 55 });
        expect(offsets[1]).toEqual([0, 1]);

        setCaretPosition(textNode, 99);
        makeTextAnchor(document, view, 0, { x: 135, y: 55 });
        expect(offsets[2]).toEqual([4, 5]);

        setCaretPosition(textNode, Number.NaN);
        makeTextAnchor(document, view, 0, { x: 135, y: 55 });
        expect(offsets[3]).toEqual([0, 1]);
    });

    it("keeps offsets relative to visual DOM rects for RTL and vertical writing", () => {
        const { textNode } = makeTextFixture("RTL");
        setCaretPosition(textNode, 1);
        let currentRect: RectInit = { left: 280, top: 50, width: 8, height: 16 };
        rangeRectResolver = () => currentRect;
        const view = { getCFI: vi.fn(() => "cfi-rtl") };

        const rtl = makeTextAnchor(document, view, 0, { x: 283, y: 54 });
        expect(rtl).toEqual({ kind: "text", cfi: "cfi-rtl", dx: 3, dy: 4 });
        expect(resolveReflowPoint({
            kind: "text",
            rect: currentRect,
            dx: (rtl as { dx: number }).dx,
            dy: (rtl as { dy: number }).dy,
        })).toEqual({ x: 283, y: 54 });

        currentRect = { left: 40, top: 120, width: 16, height: 8 };
        const vertical = makeTextAnchor(document, view, 0, { x: 36, y: 124 });
        expect(vertical).toEqual({ kind: "text", cfi: "cfi-rtl", dx: -4, dy: 4 });
        expect(resolveReflowPoint({
            kind: "text",
            rect: currentRect,
            dx: -4,
            dy: 4,
        })).toEqual({ x: 36, y: 124 });
    });

    it("returns null for non-finite points", () => {
        const { textNode } = makeTextFixture("Hello");
        const caretSpy = setCaretPosition(textNode, 1);
        rangeRectResolver = () => ({ left: 100, top: 50, width: 8, height: 16 });
        const view = { getCFI: vi.fn(() => "cfi") };

        expect(makeTextAnchor(document, view, 0, { x: Number.NaN, y: 10 })).toBeNull();
        expect(makeTextAnchor(document, view, 0, { x: 10, y: Number.POSITIVE_INFINITY })).toBeNull();
        expect(makeTextAnchor(document, view, 0, { x: 10, y: 10 })).not.toBeNull();
        expect(caretSpy).toHaveBeenCalledTimes(1);
    });

    it("returns null when the caret is not in a text node or the text node is empty", () => {
        const { p } = makeTextFixture("");
        setCaretPosition(p, 0);
        const view = { getCFI: vi.fn(() => "cfi") };

        expect(makeTextAnchor(document, view, 0, { x: 10, y: 10 })).toBeNull();
        expect(view.getCFI).not.toHaveBeenCalled();

        const emptyText = document.createTextNode("");
        p.appendChild(emptyText);
        setCaretPosition(emptyText, 0);
        expect(makeTextAnchor(document, view, 0, { x: 10, y: 10 })).toBeNull();
        expect(view.getCFI).not.toHaveBeenCalled();
    });

    it("returns null when CFI generation or the glyph rect is invalid", () => {
        const { textNode } = makeTextFixture("Hello");
        setCaretPosition(textNode, 1);
        rangeRectResolver = () => ({ left: 100, top: 50, width: 8, height: 16 });

        expect(makeTextAnchor(document, { getCFI: vi.fn(() => "") }, 0, { x: 101, y: 51 })).toBeNull();
        expect(makeTextAnchor(document, { getCFI: vi.fn(() => "   ") }, 0, { x: 101, y: 51 })).toBeNull();
        expect(makeTextAnchor(document, {
            getCFI: vi.fn(() => {
                throw new Error("bad cfi");
            }),
        }, 0, { x: 101, y: 51 })).toBeNull();
        expect(makeTextAnchor(document, null, 0, { x: 101, y: 51 })).toBeNull();

        rangeRectResolver = () => ({ left: 100, top: 50, width: 0, height: 16 });
        expect(makeTextAnchor(document, { getCFI: vi.fn(() => "cfi") }, 0, { x: 101, y: 51 })).toBeNull();
        rangeRectResolver = () => ({ left: 100, top: 50, width: 8, height: 0 });
        expect(makeTextAnchor(document, { getCFI: vi.fn(() => "cfi") }, 0, { x: 101, y: 51 })).toBeNull();
        rangeRectResolver = () => ({ left: Number.NaN, top: 50, width: 8, height: 16 });
        expect(makeTextAnchor(document, { getCFI: vi.fn(() => "cfi") }, 0, { x: 101, y: 51 })).toBeNull();
        rangeRectResolver = () => {
            throw new Error("layout unavailable");
        };
        expect(makeTextAnchor(document, { getCFI: vi.fn(() => "cfi") }, 0, { x: 101, y: 51 })).toBeNull();
    });

    it("returns null when caret APIs are missing or throw", () => {
        const view = { getCFI: vi.fn(() => "cfi") };
        expect(makeTextAnchor(document, view, 0, { x: 10, y: 10 })).toBeNull();

        setDocumentMethod("caretPositionFromPoint", vi.fn(() => {
            throw new Error("not supported");
        }));
        expect(makeTextAnchor(document, view, 0, { x: 10, y: 10 })).toBeNull();

        const { textNode } = makeTextFixture("Hello");
        setCaretPosition(textNode, 1);
        expect(makeTextAnchor(document, view, -1, { x: 10, y: 10 })).toBeNull();
        expect(makeTextAnchor(document, view, 1.5, { x: 10, y: 10 })).toBeNull();
        expect(makeTextAnchor(null as unknown as Document, view, 0, { x: 10, y: 10 })).toBeNull();
    });
});

describe("blockAnchorForPoint", () => {
    it("anchors to the first allowed content block under the point", () => {
        const p = document.createElement("p");
        const span = document.createElement("span");
        span.textContent = "text";
        p.appendChild(span);
        document.body.appendChild(p);
        mockElementRect(p, { left: 20, top: 30, width: 200, height: 40 });
        setDocumentMethod("elementsFromPoint", vi.fn(() => [span, p, document.body]));
        let cfiRange: Range | null = null;
        const view = {
            getCFI: vi.fn((_index: number, range: Range) => {
                cfiRange = range;
                return "epubcfi(/6/2!/4/2)";
            }),
        };

        const anchor = blockAnchorForPoint(document, view, 2, { x: 50, y: 70 });

        expect(anchor).toEqual({
            kind: "block",
            locator: "epubcfi(/6/2!/4/2)",
            dx: 30,
            dy: 40,
        });
        expect(view.getCFI).toHaveBeenCalledWith(2, expect.any(Range));
        expect(cfiRange!.commonAncestorContainer).toBe(p);
        expect(cfiRange!.startContainer).toBe(p);
        expect(cfiRange!.endOffset).toBe(p.childNodes.length);
    });

    it("matches every supported block tag", () => {
        const tags = [
            "p", "li", "blockquote", "figure", "figcaption", "img", "picture",
            "div", "section", "article", "aside", "pre", "table", "td", "th",
            "h1", "h2", "h3", "h4", "h5", "h6", "svg", "canvas",
        ];
        for (const tag of tags) {
            const element = document.createElement(tag);
            document.body.appendChild(element);
            mockElementRect(element, { left: 5, top: 6, width: 30, height: 20 });
            setDocumentMethod("elementsFromPoint", vi.fn(() => [element]));
            const view = { getCFI: vi.fn(() => `cfi-${tag}`) };
            expect(blockAnchorForPoint(document, view, 0, { x: 8, y: 9 })).toEqual({
                kind: "block",
                locator: `cfi-${tag}`,
                dx: 3,
                dy: 3,
            });
        }
    });

    it("falls back to elementFromPoint and walks up ancestors", () => {
        const p = document.createElement("p");
        const span = document.createElement("span");
        p.appendChild(span);
        document.body.appendChild(p);
        mockElementRect(p, { left: 10, top: 20, width: 100, height: 30 });
        setDocumentMethod("elementFromPoint", vi.fn(() => span));
        const view = { getCFI: vi.fn(() => "cfi-parent") };

        expect(blockAnchorForPoint(document, view, 0, { x: 12, y: 24 })).toEqual({
            kind: "block",
            locator: "cfi-parent",
            dx: 2,
            dy: 4,
        });
    });

    it("uses the nearest block when the point only hits the body/blank space", () => {
        const first = document.createElement("p");
        const second = document.createElement("p");
        first.textContent = "first";
        second.textContent = "second";
        document.body.append(first, second);
        mockElementRect(first, { left: 0, top: 0, width: 100, height: 20 });
        mockElementRect(second, { left: 0, top: 100, width: 100, height: 20 });
        setDocumentMethod("elementsFromPoint", vi.fn(() => [document.body]));
        let selected: Node | null = null;
        const view = {
            getCFI: vi.fn((_index: number, range: Range) => {
                selected = range.commonAncestorContainer;
                return "cfi-nearest";
            }),
        };

        expect(blockAnchorForPoint(document, view, 0, { x: 10, y: 105 })).toEqual({
            kind: "block",
            locator: "cfi-nearest",
            dx: 10,
            dy: 5,
        });
        expect(selected).toBe(second);
    });

    it("caches nearest-block measurements across points in one layout generation", () => {
        const first = document.createElement("p");
        const second = document.createElement("p");
        first.textContent = "first";
        second.textContent = "second";
        document.body.append(first, second);
        const firstRect = vi.fn(() => domRect({ left: 0, top: 0, width: 100, height: 20 }));
        const secondRect = vi.fn(() => domRect({ left: 0, top: 100, width: 100, height: 20 }));
        Object.defineProperty(first, "getBoundingClientRect", { configurable: true, value: firstRect });
        Object.defineProperty(second, "getBoundingClientRect", { configurable: true, value: secondRect });
        setDocumentMethod("elementsFromPoint", vi.fn(() => [document.body]));
        const view = { getCFI: vi.fn(() => "cfi-nearest") };
        const cache = createInkAnchorCache(1);

        expect(blockAnchorForPoint(document, view, 0, { x: 10, y: 105 }, cache)).toEqual({
            kind: "block",
            locator: "cfi-nearest",
            dx: 10,
            dy: 5,
        });
        expect(blockAnchorForPoint(document, view, 0, { x: 20, y: 10 }, cache)).toEqual({
            kind: "block",
            locator: "cfi-nearest",
            dx: 20,
            dy: 10,
        });
        expect(blockAnchorForPoint(document, view, 0, { x: 30, y: 110 }, cache)).toEqual({
            kind: "block",
            locator: "cfi-nearest",
            dx: 30,
            dy: 10,
        });
        expect(firstRect).toHaveBeenCalledTimes(1);
        expect(secondRect).toHaveBeenCalledTimes(1);

        cache.generation = 2;
        expect(blockAnchorForPoint(document, view, 0, { x: 30, y: 110 }, cache)).toEqual({
            kind: "block",
            locator: "cfi-nearest",
            dx: 30,
            dy: 10,
        });
        expect(firstRect).toHaveBeenCalledTimes(2);
        expect(secondRect).toHaveBeenCalledTimes(2);

        cache.clear();
        blockAnchorForPoint(document, view, 0, { x: 30, y: 110 }, cache);
        expect(firstRect).toHaveBeenCalledTimes(3);
        expect(secondRect).toHaveBeenCalledTimes(3);
    });

    it("returns null for missing/invalid blocks, rects, CFIs, or non-finite points", () => {
        const view = { getCFI: vi.fn(() => "cfi") };
        expect(blockAnchorForPoint(document, view, 0, { x: 1, y: 1 })).toBeNull();

        const p = document.createElement("p");
        document.body.appendChild(p);
        setDocumentMethod("elementsFromPoint", vi.fn(() => [p]));

        mockElementRect(p, { left: 0, top: 0, width: 0, height: 10 });
        expect(blockAnchorForPoint(document, view, 0, { x: 1, y: 1 })).toBeNull();

        mockElementRect(p, { left: 0, top: 0, width: 10, height: 10 });
        expect(blockAnchorForPoint(document, { getCFI: vi.fn(() => "") }, 0, { x: 1, y: 1 })).toBeNull();
        expect(blockAnchorForPoint(document, {
            getCFI: vi.fn(() => {
                throw new Error("cfi failure");
            }),
        }, 0, { x: 1, y: 1 })).toBeNull();
        expect(blockAnchorForPoint(document, view, 0, { x: Number.NaN, y: 1 })).toBeNull();
        expect(view.getCFI).not.toHaveBeenCalled();

        expect(blockAnchorForPoint(null as unknown as Document, view, 0, { x: 1, y: 1 })).toBeNull();
    });

    it("returns null when DOM point queries throw and there is no measurable block", () => {
        setDocumentMethod("elementsFromPoint", vi.fn(() => {
            throw new Error("no hit testing");
        }));
        setDocumentMethod("elementFromPoint", vi.fn(() => {
            throw new Error("no hit testing");
        }));
        expect(blockAnchorForPoint(document, { getCFI: vi.fn(() => "cfi") }, 0, { x: 1, y: 1 })).toBeNull();
    });
});

describe("sectionAnchorForPoint and sectionBoxForDocument", () => {
    it("normalizes and clamps a point relative to the section box", () => {
        const box = { left: 100, top: 200, width: 400, height: 800 };
        expect(sectionAnchorForPoint(box, { x: 300, y: 400 })).toEqual({
            kind: "section",
            fx: 0.5,
            fy: 0.25,
        });
        expect(sectionAnchorForPoint(box, { x: 0, y: 0 })).toEqual({
            kind: "section",
            fx: 0,
            fy: 0,
        });
        expect(sectionAnchorForPoint(box, { x: 9999, y: 9999 })).toEqual({
            kind: "section",
            fx: 1,
            fy: 1,
        });
    });

    it("handles degenerate boxes and non-finite inputs without NaN", () => {
        expect(sectionAnchorForPoint({ left: 0, top: 0, width: 0, height: 0 }, { x: 10, y: 20 })).toEqual({
            kind: "section",
            fx: 1,
            fy: 1,
        });
        expect(sectionAnchorForPoint({ left: 0, top: 0, width: 10, height: 10 }, { x: Number.NaN, y: 5 })).toEqual({
            kind: "section",
            fx: 0,
            fy: 0.5,
        });
        expect(sectionAnchorForPoint(
            { left: Number.NaN, top: 0, width: Number.NaN, height: -5 },
            { x: 5, y: 5 },
        )).toEqual({ kind: "section", fx: 1, fy: 1 });
        expect(sectionAnchorForPoint(
            null as unknown as Box,
            { x: 5, y: 5 },
        )).toEqual({ kind: "section", fx: 1, fy: 1 });
    });

    it("measures the section document box from the document element or body", () => {
        mockElementRect(document.documentElement, { left: 0, top: 10, width: 320, height: 480 });
        expect(sectionBoxForDocument(document)).toEqual({ left: 0, top: 10, width: 320, height: 480 });
        expect(sectionBoxForDocument(null)).toBeNull();

        mockElementRect(document.documentElement, { left: 0, top: 0, width: 0, height: 0 });
        mockElementRect(document.body, { left: 4, top: 6, width: 300, height: 400 });
        expect(sectionBoxForDocument(document)).toEqual({ left: 4, top: 6, width: 300, height: 400 });
    });
});

describe("makeReflowAnchor / createInkPointAnchor fallback hierarchy", () => {
    const box = { left: 0, top: 0, width: 200, height: 400 };

    it("prefers a text anchor and does not query blocks", () => {
        const { textNode } = makeTextFixture("Hello");
        setCaretPosition(textNode, 1);
        rangeRectResolver = () => ({ left: 10, top: 20, width: 8, height: 16 });
        const elementsSpy = vi.fn(() => []);
        setDocumentMethod("elementsFromPoint", elementsSpy);
        const view = { getCFI: vi.fn(() => "cfi-text") };

        const anchor = makeReflowAnchor(document, view, 0, { x: 13, y: 24 }, box);
        expect(anchor).toEqual({ kind: "text", cfi: "cfi-text", dx: 3, dy: 4 });
        expect(elementsSpy).not.toHaveBeenCalled();
    });

    it("falls back to a block when no text caret is available", () => {
        const p = document.createElement("p");
        p.textContent = "block";
        document.body.appendChild(p);
        mockElementRect(p, { left: 20, top: 40, width: 100, height: 50 });
        setDocumentMethod("elementsFromPoint", vi.fn(() => [p]));
        const view = { getCFI: vi.fn(() => "cfi-block") };

        const anchor = createInkPointAnchor(document, view, 2, { x: 25, y: 45 }, box);
        expect(anchor).toEqual({ kind: "block", locator: "cfi-block", dx: 5, dy: 5 });
    });

    it("reuses a cache across createInkPointAnchor points in one stroke", () => {
        const first = document.createElement("p");
        const second = document.createElement("p");
        first.textContent = "first";
        second.textContent = "second";
        document.body.append(first, second);
        const firstRect = vi.fn(() => domRect({ left: 0, top: 0, width: 100, height: 20 }));
        const secondRect = vi.fn(() => domRect({ left: 0, top: 100, width: 100, height: 20 }));
        Object.defineProperty(first, "getBoundingClientRect", { configurable: true, value: firstRect });
        Object.defineProperty(second, "getBoundingClientRect", { configurable: true, value: secondRect });
        setDocumentMethod("elementsFromPoint", vi.fn(() => [document.body]));
        const view = { getCFI: vi.fn(() => "cfi-block") };
        const cache = createInkAnchorCache();

        expect(createInkPointAnchor(document, view, 0, { x: 10, y: 105 }, box, cache)).toEqual({
            kind: "block",
            locator: "cfi-block",
            dx: 10,
            dy: 5,
        });
        expect(createInkPointAnchor(document, view, 0, { x: 20, y: 10 }, box, cache)).toEqual({
            kind: "block",
            locator: "cfi-block",
            dx: 20,
            dy: 10,
        });
        expect(firstRect).toHaveBeenCalledTimes(1);
        expect(secondRect).toHaveBeenCalledTimes(1);
    });

    it("falls back to the section when text and block anchors both fail", () => {
        const view = { getCFI: vi.fn(() => "cfi") };
        setDocumentMethod("caretPositionFromPoint", vi.fn(() => {
            throw new Error("caret failed");
        }));
        setDocumentMethod("caretRangeFromPoint", vi.fn(() => {
            throw new Error("caret failed");
        }));
        setDocumentMethod("elementsFromPoint", vi.fn(() => {
            throw new Error("hit testing failed");
        }));
        setDocumentMethod("elementFromPoint", vi.fn(() => {
            throw new Error("hit testing failed");
        }));

        expect(createInkPointAnchor(document, view, 0, { x: 50, y: 100 }, box)).toEqual({
            kind: "section",
            fx: 0.25,
            fy: 0.25,
        });
    });

    it("never throws when DOM or view inputs are missing or malformed", () => {
        const box = { left: 0, top: 0, width: 100, height: 100 };
        expect(makeReflowAnchor(null as unknown as Document, null, 0, { x: 25, y: 75 }, box)).toEqual({
            kind: "section",
            fx: 0.25,
            fy: 0.75,
        });
        expect(createInkPointAnchor(
            { caretPositionFromPoint: "not-a-function", elementsFromPoint: 42 } as unknown as Document,
            { getCFI: "not-a-function" } as unknown as ReflowAnchorView,
            0,
            { x: 25, y: 75 },
            box,
        )).toEqual({ kind: "section", fx: 0.25, fy: 0.75 });
        expect(makeReflowAnchor(
            document,
            { getCFI: vi.fn(() => "cfi") },
            0,
            { x: Number.NaN, y: 75 },
            box,
        )).toEqual({ kind: "section", fx: 0, fy: 0.75 });
    });

    it("derives the section box from the document when no box is supplied", () => {
        mockElementRect(document.documentElement, { left: 0, top: 0, width: 200, height: 100 });
        setDocumentMethod("elementsFromPoint", vi.fn(() => []));
        expect(createInkPointAnchor(document, { getCFI: vi.fn(() => "") }, 0, { x: 100, y: 50 })).toEqual({
            kind: "section",
            fx: 0.5,
            fy: 0.5,
        });
    });
});

describe("resolveStoredAnchor / resolveInkPointAnchor", () => {
    const sectionBox = { left: 0, top: 0, width: 400, height: 800 };

    it("resolves a text anchor via a CFI anchor function to its single-character glyph box", () => {
        const { textNode } = makeTextFixture("Hello");
        rangeRectResolver = (range) => (
            range.startContainer === textNode && range.startOffset === 2 && range.endOffset === 3
                ? { left: 100, top: 50, width: 8, height: 16 }
                : null
        );
        const receivedDocs: Document[] = [];
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn((cfi: string) => {
                expect(cfi).toBe("cfi-text");
                return {
                    index: 1,
                    anchor: (doc: Document) => {
                        receivedDocs.push(doc);
                        return makeRange(textNode, 2, 3);
                    },
                };
            }),
        };
        const anchor: InkPointAnchor = { kind: "text", cfi: "cfi-text", dx: 2, dy: -1 };

        expect(resolveStoredAnchor(anchor, { view, doc: document, sectionIndex: 1, sectionBox }))
            .toEqual({ x: 102, y: 49 });
        expect(view.resolveNavigation).toHaveBeenCalledWith("cfi-text");
        expect(receivedDocs).toEqual([document]);
    });

    it("expands collapsed CFIs to a single character range before measuring", () => {
        const { textNode } = makeTextFixture("Hello");
        const measured: Array<[number, number]> = [];
        rangeRectResolver = (range) => {
            if (range.startContainer !== textNode) return null;
            measured.push([range.startOffset, range.endOffset]);
            return { left: 100, top: 50, width: 8, height: 16 };
        };
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({
                index: 0,
                anchor: () => makeRange(textNode, 2, 2),
            })),
        };
        const anchor: InkPointAnchor = { kind: "text", cfi: "cfi-collapsed", dx: 1, dy: 2 };

        expect(resolveStoredAnchor(anchor, { view, doc: document, sectionIndex: 0, sectionBox }))
            .toEqual({ x: 101, y: 52 });
        expect(measured).toEqual([[2, 3]]);
    });

    it("handles a collapsed CFI at the end of a text node and normalizes multi-character ranges", () => {
        const { textNode } = makeTextFixture("Hello");
        const measured: Array<[number, number]> = [];
        rangeRectResolver = (range) => {
            if (range.startContainer !== textNode) return null;
            measured.push([range.startOffset, range.endOffset]);
            return { left: 100, top: 50, width: 8, height: 16 };
        };
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({
                index: 0,
                anchor: () => makeRange(textNode, 5, 5),
            })),
        };

        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-end", dx: 0, dy: 0 },
            { view, doc: document, sectionIndex: 0, sectionBox },
        )).toEqual({ x: 100, y: 50 });
        expect(measured).toEqual([[4, 5]]);

        measured.length = 0;
        view.resolveNavigation = vi.fn(() => ({
            index: 0,
            anchor: () => makeRange(textNode, 0, 5),
        }));
        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-wide", dx: 0, dy: 0 },
            { view, doc: document, sectionIndex: 0, sectionBox },
        )).toEqual({ x: 100, y: 50 });
        expect(measured).toEqual([[0, 1]]);
    });

    it("supports resolved ranges returned directly instead of anchor functions", () => {
        rangeRectResolver = () => ({ left: 100, top: 50, width: 8, height: 16 });
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({
                index: 0,
                anchor: fakeRange({ left: 100, top: 50, width: 8, height: 16 }),
            })),
        };
        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-direct", dx: 2, dy: -1 },
            { view, doc: document, sectionIndex: 0, sectionBox },
        )).toEqual({ x: 102, y: 49 });
    });

    it("resolves text anchors using only the section document (including loaded section lookup)", () => {
        const otherDoc = document.implementation.createHTMLDocument("other");
        const fake = fakeRange({ left: 40, top: 60, width: 10, height: 12 });
        const anchor: InkPointAnchor = { kind: "text", cfi: "cfi-other", dx: 1, dy: 2 };

        const mismatchView: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({
                index: 4,
                anchor: vi.fn(() => fake),
            })),
        };
        expect(resolveStoredAnchor(anchor, {
            view: mismatchView,
            doc: document,
            sectionIndex: 0,
            sectionBox,
        })).toBeNull();
        expect((mismatchView.resolveNavigation as ReturnType<typeof vi.fn>).mock.results[0].value.anchor)
            .not.toHaveBeenCalled();

        const getDocument = vi.fn((index: number) => (index === 4 ? otherDoc : null));
        const anchorFn = vi.fn((doc: Document) => {
            expect(doc).toBe(otherDoc);
            return fake;
        });
        const viewWithLookup: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({ index: 4, anchor: anchorFn })),
        };
        expect(resolveStoredAnchor(anchor, {
            view: viewWithLookup,
            doc: document,
            sectionIndex: 0,
            getDocument,
            sectionBox,
        })).toEqual({ x: 41, y: 62 });
        expect(getDocument).toHaveBeenCalledWith(4);
        expect(anchorFn).toHaveBeenCalledWith(otherDoc);

        const rendererView: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({ index: 2, anchor: () => fake })),
            renderer: { getContents: () => [{ index: 2, doc: otherDoc }] },
        };
        expect(resolveStoredAnchor(anchor, { view: rendererView, sectionBox }))
            .toEqual({ x: 41, y: 62 });
    });

    it("rejects an indexed CFI when sectionIndex is omitted and the context document is unproven", () => {
        const otherDoc = document.implementation.createHTMLDocument("other");
        const fake = fakeRange({ left: 40, top: 60, width: 10, height: 12 });
        const anchor: InkPointAnchor = { kind: "text", cfi: "cfi-cross", dx: 1, dy: 2 };

        const anchorFn = vi.fn(() => fake);
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({ index: 1, anchor: anchorFn })),
        };
        expect(resolveStoredAnchor(anchor, { view, doc: document, sectionBox })).toBeNull();
        expect(anchorFn).not.toHaveBeenCalled();

        expect(resolveStoredAnchor(anchor, {
            view,
            doc: document,
            sectionIndex: 1,
            sectionBox,
        })).toEqual({ x: 41, y: 62 });
        expect(anchorFn).toHaveBeenCalledWith(document);

        anchorFn.mockClear();
        const getDocument = vi.fn((index: number) => (index === 1 ? otherDoc : null));
        expect(resolveStoredAnchor(anchor, {
            view,
            doc: document,
            getDocument,
            sectionBox,
        })).toEqual({ x: 41, y: 62 });
        expect(getDocument).toHaveBeenCalledWith(1);
        expect(anchorFn).toHaveBeenCalledWith(otherDoc);
    });

    it("round-trips character and collapsed CFIs through real epubcfi fromRange/toRange", () => {
        const { textNode } = makeTextFixture("Hello");
        setCaretPosition(textNode, 2);
        const glyphRect = { left: 100, top: 50, width: 8, height: 16 };
        rangeRectResolver = (range) => (
            range.startContainer === textNode
            && range.startOffset === 2
            && range.endOffset === 3
                ? glyphRect
                : null
        );
        const view: ReflowAnchorView = {
            getCFI: vi.fn((index: number, range: Range) => (
                CFI.joinIndir(CFI.fake.fromIndex(index), CFI.fromRange(range))
            )),
            resolveNavigation: vi.fn((target: string) => {
                const parts = CFI.parse(target) as {
                    parent?: unknown[];
                    shift?: () => unknown;
                };
                // Emulate book.resolveCFI stripping the package indirection
                // before handing the section-local CFI parts to toRange.
                if (parts.parent) parts.parent.shift();
                else parts.shift?.();
                return {
                    index: 0,
                    anchor: (doc: Document) => CFI.toRange(doc, parts),
                };
            }),
        };
        const point = { x: 103, y: 55 };
        const anchor = makeTextAnchor(document, view, 0, point);

        expect(anchor?.kind).toBe("text");
        expect((anchor as { cfi: string }).cfi).toMatch(/^epubcfi\(/);
        expect(resolveStoredAnchor(anchor!, {
            view,
            doc: document,
            sectionIndex: 0,
            sectionBox,
        })).toEqual(point);

        const collapsedCfi = CFI.joinIndir(
            CFI.fake.fromIndex(0),
            CFI.fromRange(makeRange(textNode, 2, 2)),
        );
        expect(resolveStoredAnchor(
            { kind: "text", cfi: collapsedCfi, dx: 3, dy: 5 },
            { view, doc: document, sectionIndex: 0, sectionBox },
        )).toEqual(point);
    });

    it("resolves a block anchor from a locator range rect", () => {
        const p = document.createElement("p");
        const textNode = document.createTextNode("block");
        p.appendChild(textNode);
        document.body.appendChild(p);
        rangeRectResolver = (range) => (
            range.commonAncestorContainer === p && range.startContainer === p
                ? { left: 20, top: 30, width: 200, height: 40 }
                : null
        );
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn((locator: string) => {
                expect(locator).toBe("cfi-block");
                return {
                    index: 0,
                    anchor: () => {
                        const range = document.createRange();
                        range.selectNodeContents(p);
                        return range;
                    },
                };
            }),
        };
        const anchor: InkPointAnchor = { kind: "block", locator: "cfi-block", dx: 30, dy: 40 };

        expect(resolveStoredAnchor(anchor, { view, doc: document, sectionIndex: 0, sectionBox }))
            .toEqual({ x: 50, y: 70 });
    });

    it("prefers the block element rect over a differing range rect to preserve round-trips", () => {
        const p = document.createElement("p");
        const textNode = document.createTextNode("padded block");
        p.appendChild(textNode);
        document.body.appendChild(p);
        mockElementRect(p, { left: 20, top: 30, width: 200, height: 40 });
        // Simulate a content range rect that differs from the padded block box.
        rangeRectResolver = (range) => (
            range.commonAncestorContainer === p
                ? { left: 30, top: 36, width: 160, height: 24 }
                : null
        );
        const view: ReflowAnchorView = {
            getCFI: vi.fn(() => "cfi-padded-block"),
            resolveNavigation: vi.fn(() => ({
                index: 0,
                anchor: () => {
                    const range = document.createRange();
                    range.selectNodeContents(p);
                    return range;
                },
            })),
        };
        const point = { x: 57, y: 63 };
        const anchor = blockAnchorForPoint(document, view, 0, point);

        expect(anchor).toEqual({
            kind: "block",
            locator: "cfi-padded-block",
            dx: 37,
            dy: 33,
        });
        expect(resolveStoredAnchor(anchor!, {
            view,
            doc: document,
            sectionIndex: 0,
            sectionBox,
        })).toEqual(point);
    });

    it("resolves block anchors returned as elements or ranges with unmeasurable element fallback", () => {
        const p = document.createElement("p");
        p.textContent = "block";
        document.body.appendChild(p);
        mockElementRect(p, { left: 20, top: 30, width: 200, height: 40 });
        const anchor: InkPointAnchor = { kind: "block", locator: "cfi-block", dx: 30, dy: 40 };

        const elementView: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({ index: 0, anchor: p })),
        };
        expect(resolveStoredAnchor(anchor, { view: elementView, doc: document, sectionIndex: 0, sectionBox }))
            .toEqual({ x: 50, y: 70 });

        rangeRectResolver = () => ({ left: 20, top: 30, width: 10, height: 10 });
        const rangeView: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({
                index: 0,
                anchor: () => fakeRange({ left: 20, top: 30, width: 10, height: 10 }),
            })),
        };
        expect(resolveStoredAnchor(anchor, { view: rangeView, doc: document, sectionIndex: 0, sectionBox }))
            .toEqual({ x: 50, y: 70 });

        rangeRectResolver = () => null;
        const fallbackRange = document.createRange();
        fallbackRange.selectNodeContents(p);
        const fallbackView: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({ index: 0, anchor: () => fallbackRange })),
        };
        expect(resolveStoredAnchor(anchor, { view: fallbackView, doc: document, sectionIndex: 0, sectionBox }))
            .toEqual({ x: 50, y: 70 });
    });

    it("resolves section anchors relative to the supplied box, document box, or section getter", () => {
        expect(resolveStoredAnchor(
            { kind: "section", fx: 0.5, fy: 0.25 },
            { sectionBox: { left: 100, top: 200, width: 400, height: 800 } },
        )).toEqual({ x: 300, y: 400 });

        expect(resolveStoredAnchor(
            { kind: "section", fx: 1.5, fy: -0.5 },
            { sectionBox: { left: 100, top: 200, width: 400, height: 800 } },
        )).toEqual({ x: 500, y: 200 });

        mockElementRect(document.documentElement, { left: 10, top: 20, width: 200, height: 100 });
        expect(resolveStoredAnchor(
            { kind: "section", fx: 0.5, fy: 0.5 },
            { doc: document, sectionIndex: 0 },
        )).toEqual({ x: 110, y: 70 });

        expect(resolveStoredAnchor(
            { kind: "section", fx: 0.5, fy: 0.5 },
            {
                doc: document,
                getSectionBox: () => ({ left: 1, top: 2, width: 10, height: 20 }),
            },
        )).toEqual({ x: 6, y: 12 });
    });

    it("handles RTL and vertical mocked rects when resolving stored anchors", () => {
        rangeRectResolver = () => ({ left: 280, top: 50, width: 8, height: 16 });
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({
                index: 0,
                anchor: () => fakeRange({ left: 280, top: 50, width: 8, height: 16 }),
            })),
        };
        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-rtl", dx: 3, dy: 4 },
            { view, doc: document, sectionIndex: 0, sectionBox },
        )).toEqual({ x: 283, y: 54 });

        view.resolveNavigation = vi.fn(() => ({
            index: 0,
            anchor: () => fakeRange({ left: 40, top: 120, width: 16, height: 8 }),
        }));
        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-vertical", dx: -4, dy: 4 },
            { view, doc: document, sectionIndex: 0, sectionBox },
        )).toEqual({ x: 36, y: 124 });
    });

    it("returns null and never throws for malformed anchors, invalid CFIs, or invalid rects", () => {
        rangeRectResolver = () => ({ left: 100, top: 50, width: 8, height: 16 });
        const resolveNavigation = vi.fn(() => ({
            index: 0,
            anchor: () => fakeRange({ left: 100, top: 50, width: 8, height: 16 }),
        }));
        const view: ReflowAnchorView = { resolveNavigation };
        const context = { view, doc: document, sectionIndex: 0, sectionBox };

        expect(resolveStoredAnchor(null as unknown as InkPointAnchor, context)).toBeNull();
        expect(resolveStoredAnchor({ kind: "bogus" } as unknown as InkPointAnchor, context)).toBeNull();
        expect(resolveStoredAnchor({ kind: "text", cfi: "", dx: 0, dy: 0 }, context)).toBeNull();
        expect(resolveStoredAnchor({ kind: "text", cfi: "   ", dx: 0, dy: 0 }, context)).toBeNull();
        expect(resolveStoredAnchor({ kind: "text", cfi: "cfi", dx: Number.NaN, dy: 0 }, context)).toBeNull();
        expect(resolveStoredAnchor({ kind: "block", locator: "cfi", dx: 0, dy: Number.POSITIVE_INFINITY }, context)).toBeNull();
        expect(resolveStoredAnchor({ kind: "section", fx: Number.NaN, fy: 0 }, context)).toBeNull();
        expect(resolveStoredAnchor(
            { kind: "section", fx: 0.5, fy: 0.5 },
            { sectionBox: { left: Number.NaN, top: 0, width: 10, height: 10 } },
        )).toBeNull();
        expect(resolveStoredAnchor({ kind: "section", fx: 0.5, fy: 0.5 }, {})).toBeNull();
        expect(resolveNavigation).not.toHaveBeenCalled();

        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-missing-view", dx: 0, dy: 0 },
            { doc: document, sectionIndex: 0, sectionBox },
        )).toBeNull();

        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-throw", dx: 0, dy: 0 },
            {
                view: {
                    resolveNavigation: vi.fn(() => {
                        throw new Error("bad cfi");
                    }),
                },
                doc: document,
                sectionIndex: 0,
                sectionBox,
            },
        )).toBeNull();

        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-none", dx: 0, dy: 0 },
            {
                view: { resolveNavigation: vi.fn(() => null) },
                doc: document,
                sectionIndex: 0,
                sectionBox,
            },
        )).toBeNull();

        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-anchor-throws", dx: 0, dy: 0 },
            {
                view: {
                    resolveNavigation: vi.fn(() => ({
                        index: 0,
                        anchor: () => {
                            throw new Error("anchor failed");
                        },
                    })),
                },
                doc: document,
                sectionIndex: 0,
                sectionBox,
            },
        )).toBeNull();

        expect(resolveStoredAnchor(
            { kind: "text", cfi: "cfi-anchor-null", dx: 0, dy: 0 },
            {
                view: { resolveNavigation: vi.fn(() => ({ index: 0, anchor: () => null })) },
                doc: document,
                sectionIndex: 0,
                sectionBox,
            },
        )).toBeNull();

        expect(resolveStoredAnchor(
            { kind: "block", locator: "cfi-block-missing", dx: 0, dy: 0 },
            {
                view: { resolveNavigation: vi.fn(() => ({ index: 0, anchor: () => null })) },
                doc: document,
                sectionIndex: 0,
                sectionBox,
            },
        )).toBeNull();
    });

    it("rejects zero-sized or throwing rect results and non-finite resolved coordinates", () => {
        const makeView = (anchor: () => Range | null): ReflowAnchorView => ({
            resolveNavigation: vi.fn(() => ({ index: 0, anchor })),
        });
        const context = (view: ReflowAnchorView) => ({
            view,
            doc: document,
            sectionIndex: 0,
            sectionBox,
        });
        const textAnchor: InkPointAnchor = { kind: "text", cfi: "cfi", dx: 0, dy: 0 };
        const blockAnchor: InkPointAnchor = { kind: "block", locator: "cfi", dx: 0, dy: 0 };

        expect(resolveStoredAnchor(textAnchor, context(makeView(() => fakeRange({ left: 0, top: 0, width: 0, height: 16 }))))).toBeNull();
        expect(resolveStoredAnchor(textAnchor, context(makeView(() => fakeRange({ left: 0, top: 0, width: 8, height: 0 }))))).toBeNull();
        expect(resolveStoredAnchor(textAnchor, context(makeView(() => fakeRange({ left: Number.NaN, top: 0, width: 8, height: 16 }))))).toBeNull();
        expect(resolveStoredAnchor(textAnchor, context(makeView(() => ({
            getBoundingClientRect: () => {
                throw new Error("layout failure");
            },
            collapsed: false,
        } as unknown as Range))))).toBeNull();
        expect(resolveStoredAnchor(blockAnchor, context(makeView(() => fakeRange({ left: 0, top: 0, width: 0, height: 16 }))))).toBeNull();
        expect(resolveStoredAnchor(textAnchor, context(makeView(() => ({
            getBoundingClientRect: () => domRect({ left: 0, top: 0, width: 8, height: 16 }),
            collapsed: true,
        } as unknown as Range))))).toBeNull();
    });

    it("treats malformed resolved targets as unresolvable and supports resolveInkPointAnchor alias", () => {
        rangeRectResolver = () => ({ left: 100, top: 50, width: 8, height: 16 });
        const view: ReflowAnchorView = {
            resolveNavigation: vi.fn(() => ({
                index: 0,
                anchor: () => fakeRange({ left: 100, top: 50, width: 8, height: 16 }),
            })),
        };
        const anchor: InkPointAnchor = { kind: "text", cfi: "cfi", dx: 2, dy: -1 };
        const context = { view, doc: document, sectionIndex: 0, sectionBox };
        expect(resolveInkPointAnchor(anchor, context)).toEqual(resolveStoredAnchor(anchor, context));
        expect(resolveInkPointAnchor(anchor, context)).toEqual({ x: 102, y: 49 });

        for (const anchorValue of [{ not: "a range" }, 42, "not-a-range", true]) {
            expect(resolveStoredAnchor(
                anchor,
                {
                    view: {
                        resolveNavigation: vi.fn(() => ({ index: 0, anchor: anchorValue })),
                    },
                    doc: document,
                    sectionIndex: 0,
                    sectionBox,
                },
            )).toBeNull();
        }
    });
});

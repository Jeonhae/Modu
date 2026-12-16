// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    buildInkPathD,
    buildReflowInkAnnotation,
    buildReflowInkPayload,
    computeInkOverlayOffset,
    convertInkPointsToOverlay,
    eraserHitsStroke,
    filterValidInkAnchors,
    formatInkColor,
    formatInkWidth,
    getInkAnnotationSectionIndex,
    getInkStrokeStyle,
    getRenderableReflowInk,
    inkRenderScale,
    normalizeInkColor,
    normalizeInkWidthLevel,
    normalizeInkPoints,
    overlayPointToSectionPoint,
    pointsForStroke,
    pointToPolylineDistance,
    pointToSegmentDistance,
    quantizeInkAnchor,
    resolveReflowStrokePoints,
    sectionPointToOverlayPoint,
    segmentsIntersect,
} from "../src/features/reader/engines/foliate-ink-core";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import { FoliateInkRenderer } from "../src/features/reader/engines/foliate-ink-render-cache";
import { applyReaderStyles, getCurrentReaderSettings, getHighlightSolidColor } from "../src/core/lib/design-tokens";
import { INK_PLACEHOLDER_TEXT, isSupportedInkPayload } from "../src/core/lib/ink-annotation";
import type { Annotation, InkPointAnchor, InkReflowPayload, InkReflowPayloadV2, ReaderSettings } from "../src/core/types";

interface RectInit {
    left: number;
    top: number;
    width: number;
    height: number;
}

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

function makeSectionDoc(rect: RectInit = { left: 0, top: 0, width: 400, height: 800 }, html = "<p>Hello</p>"): Document {
    const doc = document.implementation.createHTMLDocument("section");
    Object.defineProperty(doc, "defaultView", { configurable: true, value: window });
    doc.body.innerHTML = html;
    mockElementRect(doc.documentElement, rect);
    return doc;
}

function sectionInk(
    id: string,
    sectionIndex: number,
    points: InkPointAnchor[],
    overrides: Partial<Annotation> = {},
): Annotation {
    const ink: InkReflowPayload = {
        version: 1,
        kind: "reflow",
        color: "blue",
        widthLevel: 2,
        sectionIndex,
        points,
    };
    return {
        id,
        bookId: "book-1",
        type: "note",
        location: "section:" + sectionIndex,
        selectedText: INK_PLACEHOLDER_TEXT,
        color: "blue",
        createdAt: new Date(2026, 11, 15, 12, 0, 0),
        ink,
        ...overrides,
    };
}

function makeOverlayerMock() {
    const strokes = new Map<string, { points: Array<{ x: number; y: number }>; color: string; width: number }>();
    const addInk = vi.fn((key: string, points: Array<{ x: number; y: number }>, color: string, width: number) => {
        strokes.set(key, { points: points.map((point) => ({ ...point })), color, width });
    });
    const removeInk = vi.fn((key: string) => {
        strokes.delete(key);
    });
    const clearInk = vi.fn(() => strokes.clear());
    const redraw = vi.fn();
    const hitTest = vi.fn(() => []);
    const element = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const overlayer = {
        element,
        addInk,
        removeInk,
        clearInk,
        redraw,
        hitTest,
        strokes,
    };
    return { overlayer, addInk, removeInk, clearInk, redraw, hitTest, strokes };
}

function makeHarness(options: {
    sections?: Array<{ index: number; doc: Document; overlayer: ReturnType<typeof makeOverlayerMock>["overlayer"] }>;
    resolveNavigation?: (target: string) => unknown;
}) {
    const engine = new FoliateEngine({});
    const contents = (options.sections ?? []).map((section) => ({
        index: section.index,
        doc: section.doc,
        overlayer: section.overlayer,
    }));
    const resolveNavigation = vi.fn((target: string) => {
        if (options.resolveNavigation) return options.resolveNavigation(target);
        return undefined;
    });
    const view = Object.assign(new EventTarget(), {
        style: { setProperty: vi.fn(), removeProperty: vi.fn() },
        renderer: {
            getContents: () => contents,
            render: vi.fn(),
            setStyles: vi.fn(),
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
        },
        resolveNavigation,
        resolveCFI: vi.fn(),
        goTo: vi.fn(async () => undefined),
        addAnnotation: vi.fn(async () => undefined),
        deleteAnnotation: vi.fn(async () => undefined),
        getCFI: vi.fn(() => "cfi"),
        search: vi.fn(() => {
            throw new Error("placeholder text search must not run for ink");
        }),
    });
    Object.assign(engine as object, { view, book: {} });
    return { engine, view, contents, resolveNavigation };
}

const nextFrame = () => new Promise<void>((resolve) => {
    const raf = typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0) as unknown as number;
    raf(() => resolve());
});

const baseSettings: ReaderSettings = {
    theme: "dark",
    fontFamily: "original",
    fontSize: 18,
    lineHeight: 1.6,
    letterSpacing: 0,
    paragraphSpacing: 1,
    textAlign: "left",
    hyphenation: false,
    margins: 10,
    flow: "paged",
    layout: "auto",
    brightness: 100,
    fullscreen: false,
    pageAnimation: "slide",
    toolbarAutoHide: false,
    autoHideDelay: 5,
    zoom: 100,
    wordSpacing: 0,
    forcePublisherStyles: false,
    prefetchDistance: 1,
    enableAnimations: false,
    virtualScrolling: false,
    inkColor: "blue",
    inkWidth: 2,
};

const rangeRectDescriptor = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");

beforeEach(() => {
    document.body.innerHTML = "";
});

afterEach(() => {
    vi.restoreAllMocks();
    if (rangeRectDescriptor) Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeRectDescriptor);
    else delete (Range.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
});

describe("foliate ink rendering core", () => {
    it("builds stable SVG path data from resolved points", () => {
        expect(buildInkPathD([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toBe("M 1 2 L 3 4");
        expect(buildInkPathD([{ x: 1, y: 2 }, { x: 3, y: 4 }, { x: 5, y: 6 }])).toBe("M 1 2 L 3 4 L 5 6");
        expect(buildInkPathD([])).toBe("");
        expect(buildInkPathD([{ x: 1, y: 2 }])).toBe("");
        expect(buildInkPathD(null)).toBe("");
        expect(buildInkPathD([{ x: 1, y: 2 }, { x: Number.NaN, y: 3 }, { x: 4, y: 5 }])).toBe("M 1 2 L 4 5");
    });

    it("normalizes finite points and filters malformed anchors", () => {
        expect(normalizeInkPoints([
            { x: 1, y: 2 },
            null,
            { x: Number.NaN, y: 0 },
            { x: 3, y: 4 },
        ])).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
        expect(normalizeInkPoints("bad")).toEqual([]);

        expect(filterValidInkAnchors([
            { kind: "text", cfi: "cfi", dx: 1, dy: 2 },
            { kind: "text", cfi: "", dx: 1, dy: 2 },
            { kind: "block", locator: "loc", dx: 3, dy: 4 },
            { kind: "block", locator: "   ", dx: 3, dy: 4 },
            { kind: "section", fx: 0.5, fy: 0.25 },
            { kind: "section", fx: Number.NaN, fy: 0.25 },
            { kind: "bogus" },
            null,
        ])).toEqual([
            { kind: "text", cfi: "cfi", dx: 1, dy: 2 },
            { kind: "block", locator: "loc", dx: 3, dy: 4 },
            { kind: "section", fx: 0.5, fy: 0.25 },
        ]);

        // Payload validation and anchor validation agree on empty locators.
        const basePayload = {
            version: 1 as const,
            kind: "reflow" as const,
            color: "blue" as const,
            widthLevel: 2 as const,
            sectionIndex: 0,
        };
        expect(isSupportedInkPayload({
            ...basePayload,
            points: [
                { kind: "text", cfi: "", dx: 0, dy: 0 },
                { kind: "text", cfi: "cfi", dx: 0, dy: 0 },
            ],
        })).toBe(false);
        expect(isSupportedInkPayload({
            ...basePayload,
            points: [
                { kind: "block", locator: "   ", dx: 0, dy: 0 },
                { kind: "section", fx: 0.5, fy: 0.5 },
            ],
        })).toBe(false);
    });

    it("quantizes text/block offsets and preserves section flow coordinates", () => {
        expect(quantizeInkAnchor({ kind: "text", cfi: "c", dx: 1.234, dy: -0.004 }))
            .toEqual({ kind: "text", cfi: "c", dx: 1.23, dy: 0 });
        expect(quantizeInkAnchor({ kind: "block", locator: "l", dx: 2.005, dy: Number.NaN }))
            .toEqual({ kind: "block", locator: "l", dx: 2.01, dy: 0 });
        expect(quantizeInkAnchor({ kind: "section", fx: 0.33333, fy: 0.5 }))
            .toEqual({ kind: "section", fx: 0.33333, fy: 0.5 });
    });

    it("formats colors, widths and scale consistently", () => {
        expect(normalizeInkColor("red")).toBe("red");
        expect(normalizeInkColor("nope")).toBe("blue");
        expect(normalizeInkWidthLevel(3)).toBe(3);
        expect(normalizeInkWidthLevel(99)).toBe(2);
        expect(formatInkColor("green")).toBe(getHighlightSolidColor("green"));
        expect(inkRenderScale(18)).toBe(1);
        expect(inkRenderScale(27)).toBe(1.5);
        expect(inkRenderScale(36)).toBe(2);
        expect(inkRenderScale(Number.NaN)).toBe(1);
        expect(formatInkWidth(2, 1)).toBe(3);
        expect(formatInkWidth(1, 2)).toBe(3);
        expect(formatInkWidth(3, 0)).toBe(0);

        const annotation = sectionInk("ink-1", 0, [
            { kind: "section", fx: 0.1, fy: 0.1 },
            { kind: "section", fx: 0.2, fy: 0.2 },
        ], {
            color: "purple",
            ink: {
                version: 1,
                kind: "reflow",
                color: "purple",
                widthLevel: 3,
                sectionIndex: 0,
                points: [
                    { kind: "section", fx: 0.1, fy: 0.1 },
                    { kind: "section", fx: 0.2, fy: 0.2 },
                ],
            },
        });
        expect(getInkStrokeStyle(annotation, 2)).toEqual({
            color: getHighlightSolidColor("purple"),
            width: 10,
            colorKey: "purple",
            widthLevel: 3,
        });
    });

    it("recognizes renderable reflow ink and skips unsupported/malformed/page strokes", () => {
        const valid = sectionInk("ok", 2, [
            { kind: "section", fx: 0.1, fy: 0.2 },
            { kind: "section", fx: 0.3, fy: 0.4 },
        ]);
        expect(getRenderableReflowInk(valid)).toEqual(valid.ink);
        expect(getInkAnnotationSectionIndex(valid)).toBe(2);

        const single = sectionInk("single", 2, [{ kind: "section", fx: 0.1, fy: 0.2 }]);
        expect(getRenderableReflowInk(single)).toBeNull();
        expect(getInkAnnotationSectionIndex(single)).toBeNull();

        const future = {
            ...valid,
            id: "future",
            ink: { version: 99, kind: "reflow", points: [] },
        } as unknown as Annotation;
        expect(getRenderableReflowInk(future)).toBeNull();

        const page = sectionInk("page", 0, [
            { kind: "section", fx: 0.1, fy: 0.2 },
            { kind: "section", fx: 0.3, fy: 0.4 },
        ], {
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 2,
                pageNumber: 1,
                points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
            },
        });
        expect(getRenderableReflowInk(page)).toBeNull();

        const legacy = {
            id: "legacy",
            bookId: "b",
            type: "note",
            location: "pdf:page:1",
            createdAt: new Date(),
            pdfAnnotationType: "drawing",
            drawingData: "[]",
        } as Annotation;
        expect(getRenderableReflowInk(legacy)).toBeNull();
        expect(getRenderableReflowInk(null)).toBeNull();
    });

    it("builds validated reflow payloads and annotations with compatibility fields", () => {
        const points: InkPointAnchor[] = [
            { kind: "block", locator: "block-cfi", dx: 1, dy: 2 },
            { kind: "section", fx: 0.5, fy: 0.5 },
        ];
        expect(buildReflowInkPayload({ sectionIndex: -1, points })).toBeNull();
        expect(buildReflowInkPayload({
            sectionIndex: 0,
            points: [points[0], { kind: "text", cfi: "", dx: 0, dy: 0 } as InkPointAnchor],
        })).toBeNull();

        const payload = buildReflowInkPayload({
            sectionIndex: 3,
            color: "orange" as never,
            widthLevel: 1,
            points: [points[0], { kind: "text", cfi: "bad", dx: Number.NaN, dy: 0 }, points[1]],
        });
        expect(payload).toEqual({
            version: 1,
            kind: "reflow",
            color: "orange",
            widthLevel: 1,
            sectionIndex: 3,
            points,
        });

        const createdAt = new Date(2026, 0, 2, 3, 4, 5);
        const fromBlock = buildReflowInkAnnotation({
            bookId: "rss:article-1",
            sectionIndex: 3,
            color: "red",
            widthLevel: 3,
            points,
            id: "ink-fixed",
            createdAt,
        });
        expect(fromBlock).toEqual({
            id: "ink-fixed",
            bookId: "rss:article-1",
            type: "note",
            location: "block-cfi",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "red",
            createdAt,
            ink: {
                version: 1,
                kind: "reflow",
                color: "red",
                widthLevel: 3,
                sectionIndex: 3,
                points,
            },
        });

        const fromText = buildReflowInkAnnotation({
            bookId: "b",
            sectionIndex: 0,
            color: "blue",
            widthLevel: 2,
            points: [
                { kind: "text", cfi: "text-cfi", dx: 1, dy: 2 },
                { kind: "section", fx: 0.1, fy: 0.2 },
            ],
        });
        expect(fromText?.location).toBe("text-cfi");
        expect(fromText?.id).toBeTruthy();
        expect(fromText?.createdAt).toBeInstanceOf(Date);

        const fromSection = buildReflowInkAnnotation({
            bookId: "b",
            sectionIndex: 4,
            color: "blue",
            widthLevel: 2,
            points: [
                { kind: "section", fx: 0.1, fy: 0.2 },
                { kind: "section", fx: 0.3, fy: 0.4 },
            ],
        });
        expect(fromSection?.location).toBe("section:4");

        expect(buildReflowInkAnnotation({
            bookId: "b",
            sectionIndex: 0,
            color: "blue",
            widthLevel: 2,
            points: [{ kind: "section", fx: 0.1, fy: 0.2 }],
        })).toBeNull();
        expect(buildReflowInkPayload({
            sectionIndex: 0,
            color: "not-a-color" as never,
            widthLevel: 99,
            points,
        })).toMatchObject({ color: "blue", widthLevel: 2 });
    });

    it("builds v2 reflow payloads and box locators while keeping v1 legacy builders", async () => {
        const { buildReflowInkPayloadV2, buildReflowInkAnnotationV2 } = await import("../src/features/reader/engines/foliate-ink-core");
        const points = [
            { kind: "text" as const, cfi: "cfi-text", dxEm: 0.5, dyEm: -0.25 },
            { kind: "box" as const, locator: "media-1", fx: 1.2, fy: 0.5 },
        ];
        const payload = buildReflowInkPayloadV2({ sectionIndex: 2, color: "red", widthLevel: 3, points });
        expect(payload).toMatchObject({ version: 2, kind: "reflow", sectionIndex: 2, color: "red", widthLevel: 3 });
        const annotation = buildReflowInkAnnotationV2({ bookId: "b", sectionIndex: 2, points });
        expect(annotation?.location).toBe("cfi-text");
        const boxOnly = buildReflowInkAnnotationV2({
            bookId: "b", sectionIndex: 2,
            points: [{ kind: "box", locator: "media-1", fx: 0.5, fy: 0.5 }, { kind: "section", fx: 0.2, fy: 0.3 }],
        });
        expect(boxOnly?.location).toBe("media-1");
        expect(getRenderableReflowInk(boxOnly!)).toMatchObject({ version: 2 });
        const legacy = buildReflowInkPayload({
            sectionIndex: 0,
            points: [
                { kind: "text", cfi: "c", dx: 1, dy: 2 },
                { kind: "section", fx: 0.5, fy: 0.5 },
            ],
        });
        expect(legacy?.version).toBe(1);
    });

    it("validates, normalizes and quantizes v2 reflow builders", async () => {
        const { buildReflowInkPayloadV2, buildReflowInkAnnotationV2 } = await import("../src/features/reader/engines/foliate-ink-core");
        const points = [
            { kind: "text" as const, cfi: "cfi-text", dxEm: 0.5, dyEm: -0.25 },
            { kind: "section" as const, fx: 0.2, fy: 0.3 },
        ];

        const mixed = buildReflowInkPayloadV2({
            sectionIndex: 1,
            points: [
                { kind: "text", cfi: "cfi-q", dxEm: 0.123456, dyEm: -0.000004 },
                { kind: "text", cfi: "missing-dy", dxEm: 0.5 },
                { kind: "block", locator: "non-finite", dxEm: Number.POSITIVE_INFINITY, dyEm: 0 },
                { kind: "box", locator: "media-q", fx: 0.333333, fy: 0.5 },
            ],
        });
        expect(mixed?.points).toEqual([
            { kind: "text", cfi: "cfi-q", dxEm: 0.12346, dyEm: 0 },
            { kind: "box", locator: "media-q", fx: 0.33333, fy: 0.5 },
        ]);

        expect(buildReflowInkPayloadV2({
            sectionIndex: 0,
            points: [
                { kind: "text", cfi: "t", dxEm: 0.5, dyEm: 0 },
                { kind: "block", locator: "b", dxEm: Number.NaN, dyEm: 0 },
            ],
        })).toBeNull();
        expect(buildReflowInkPayloadV2({ sectionIndex: -1, points })).toBeNull();
        expect(buildReflowInkPayloadV2({ sectionIndex: 1.5, points })).toBeNull();
        expect(buildReflowInkPayloadV2({ sectionIndex: Number.NaN, points })).toBeNull();
        expect(buildReflowInkPayloadV2({ sectionIndex: 0, points })).toMatchObject({
            color: "blue",
            widthLevel: 2,
        });
        expect(buildReflowInkPayloadV2({
            sectionIndex: 0,
            color: "not-a-color",
            widthLevel: 99,
            points,
        })).toMatchObject({
            version: 2,
            color: "blue",
            widthLevel: 2,
        });

        const sectionOnly = buildReflowInkAnnotationV2({
            bookId: "b",
            sectionIndex: 2,
            points: [
                { kind: "section", fx: 0.2, fy: 0.3 },
                { kind: "section", fx: 0.4, fy: 0.5 },
            ],
        });
        expect(sectionOnly?.location).toBe("section:2");

        const createdAt = new Date(2026, 0, 2, 3, 4, 5);
        const explicit = buildReflowInkAnnotationV2({
            bookId: "b",
            sectionIndex: 2,
            points,
            id: "ink-v2-fixed",
            createdAt,
        });
        expect(explicit?.id).toBe("ink-v2-fixed");
        expect(explicit?.createdAt).toEqual(createdAt);
        expect(explicit?.ink).toMatchObject({ version: 2, kind: "reflow", sectionIndex: 2 });

        const annotationWithInk = (id: string, ink: unknown): Annotation => ({
            id,
            bookId: "b",
            type: "note",
            location: "section:0",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "blue",
            createdAt: new Date(2026, 0, 1),
            ink: ink as never,
        });
        const validV2 = buildReflowInkAnnotationV2({ bookId: "b", sectionIndex: 2, points })!;
        expect(getRenderableReflowInk(validV2)).toMatchObject({ version: 2, kind: "reflow" });
        expect(getRenderableReflowInk(annotationWithInk("malformed-v2", {
            version: 2,
            kind: "reflow",
            color: "blue",
            widthLevel: 2,
            sectionIndex: 0,
            points: [{ kind: "text", cfi: "t", dxEm: 0.5 }],
        }))).toBeNull();
        expect(getRenderableReflowInk(annotationWithInk("single-v2", {
            version: 2,
            kind: "reflow",
            color: "blue",
            widthLevel: 2,
            sectionIndex: 0,
            points: [{ kind: "section", fx: 0.5, fy: 0.5 }],
        }))).toBeNull();
        expect(getRenderableReflowInk(annotationWithInk("v3", {
            version: 3,
            kind: "reflow",
            color: "blue",
            widthLevel: 2,
            sectionIndex: 0,
            points,
        }))).toBeNull();
        expect(getRenderableReflowInk(annotationWithInk("page", {
            version: 1,
            kind: "page",
            color: "blue",
            widthLevel: 2,
            pageNumber: 1,
            points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
        }))).toBeNull();
    });

    it("resolves reflow stroke points with per-point skipping, guards and conversion", () => {
        const doc = makeSectionDoc({ left: 0, top: 0, width: 200, height: 400 });
        const p = doc.createElement("p");
        p.textContent = "block";
        doc.body.appendChild(p);
        mockElementRect(p, { left: 20, top: 30, width: 100, height: 40 });
        const view = {
            resolveNavigation: vi.fn((target: string) => {
                if (target === "block-ok") return { index: 1, anchor: () => p };
                if (target === "block-other") return { index: 2, anchor: () => p };
                return null;
            }),
        };
        const payload: InkReflowPayload = {
            version: 1,
            kind: "reflow",
            color: "blue",
            widthLevel: 2,
            sectionIndex: 1,
            points: [
                { kind: "block", locator: "block-ok", dx: 5, dy: 6 },
                { kind: "block", locator: "block-other", dx: 7, dy: 8 },
                { kind: "block", locator: "missing", dx: 1, dy: 2 },
                { kind: "section", fx: 0.5, fy: 0.25 },
            ],
        };

        expect(resolveReflowStrokePoints(payload, {
            view,
            doc,
            sectionIndex: 1,
            sectionBox: { left: 0, top: 0, width: 200, height: 400 },
        }, {
            allowAnchor: (anchor) => !(anchor.kind === "block" && anchor.locator === "block-other"),
            convert: (point) => ({ x: point.x + 10, y: point.y + 20 }),
        })).toEqual([
            { x: 35, y: 56 },
            { x: 110, y: 120 },
        ]);

        // Without a guard the anchored block resolves through its own document;
        // malformed anchors are skipped without failing the stroke.
        expect(resolveReflowStrokePoints(
            [
                { kind: "section", fx: 0.5, fy: 0.5 },
                { kind: "text", cfi: "missing", dx: 0, dy: 0 },
            ],
            { view, doc, sectionIndex: 1, sectionBox: { left: 10, top: 20, width: 200, height: 400 } },
        )).toEqual([{ x: 110, y: 220 }]);
        expect(resolveReflowStrokePoints(null as unknown as InkReflowPayload, { doc })).toEqual([]);
    });

    it("supports pointsForStroke with resolved anchors or raw points", () => {
        const anchors: InkPointAnchor[] = [
            { kind: "section", fx: 0.25, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ];
        expect(pointsForStroke([{ x: 1, y: 2 }, { x: 3, y: 4 }])).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
        expect(pointsForStroke(anchors)).toEqual([]);
        expect(pointsForStroke(anchors, (anchor) => {
            if (anchor.kind !== "section") return null;
            return { x: anchor.fx * 100, y: anchor.fy * 100 };
        })).toEqual([{ x: 25, y: 50 }, { x: 75, y: 50 }]);
        expect(pointsForStroke(anchors, (anchor) => {
            if (anchor.kind !== "section") return null;
            return { kind: "section", fx: anchor.fx, fy: anchor.fy, sectionBox: { left: 0, top: 0, width: 100, height: 100 } };
        })).toEqual([{ x: 25, y: 50 }, { x: 75, y: 50 }]);
        expect(pointsForStroke(anchors, () => null)).toEqual([]);
        expect(pointsForStroke({ points: anchors }, () => {
            throw new Error("boom");
        })).toEqual([]);
    });

    it("converts section-local points into overlay coordinates and back", () => {
        expect(computeInkOverlayOffset({
            frameRect: { left: 100, top: 50 },
            overlayRect: { left: 40, top: 10 },
        })).toEqual({ dx: 60, dy: 40 });

        const frame = document.createElement("iframe");
        const overlay = document.createElement("svg");
        mockElementRect(frame, { left: 200, top: 100, width: 400, height: 600 });
        mockElementRect(overlay, { left: 200, top: 100, width: 400, height: 600 });
        const offset = computeInkOverlayOffset({ frameElement: frame, overlayElement: overlay });
        expect(offset).toEqual({ dx: 0, dy: 0 });
        expect(sectionPointToOverlayPoint({ x: 10, y: 20 }, offset)).toEqual({ x: 10, y: 20 });
        expect(sectionPointToOverlayPoint({ x: 10, y: 20 }, { dx: 5, dy: -5 })).toEqual({ x: 15, y: 15 });
        expect(overlayPointToSectionPoint({ x: 15, y: 15 }, { dx: 5, dy: -5 })).toEqual({ x: 10, y: 20 });
        expect(convertInkPointsToOverlay(
            [{ x: 1, y: 2 }, { x: Number.NaN, y: 2 }, { x: 3, y: 4 }],
            { dx: 10, dy: 20 },
        )).toEqual([{ x: 11, y: 22 }, { x: 13, y: 24 }]);

        // Missing frame/overlay sides fall back to the zero origin on that side.
        expect(computeInkOverlayOffset({ overlayRect: { left: 30, top: 40 } })).toEqual({ dx: -30, dy: -40 });
        expect(computeInkOverlayOffset({ frameRect: { left: 30, top: 40 } })).toEqual({ dx: 30, dy: 40 });
        expect(computeInkOverlayOffset(null)).toEqual({ dx: 0, dy: 0 });
    });

    it("hit-tests eraser polylines with stroke width and tolerance", () => {
        expect(pointToSegmentDistance({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
        expect(pointToSegmentDistance({ x: -5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
        expect(pointToPolylineDistance({ x: 5, y: 2 }, [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])).toBe(2);
        expect(segmentsIntersect(
            { x: 0, y: 0 }, { x: 10, y: 10 },
            { x: 0, y: 10 }, { x: 10, y: 0 },
        )).toBe(true);
        expect(segmentsIntersect(
            { x: 0, y: 0 }, { x: 10, y: 0 },
            { x: 0, y: 10 }, { x: 10, y: 10 },
        )).toBe(false);

        const stroke = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
        expect(eraserHitsStroke(stroke, [{ x: 50, y: 2 }], { strokeWidth: 4 })).toBe(true);
        expect(eraserHitsStroke(stroke, [{ x: 50, y: 2 }], { strokeWidth: 2 })).toBe(false);
        expect(eraserHitsStroke(stroke, [{ x: 50, y: 5 }], { strokeWidth: 2, tolerance: 4 })).toBe(true);
        expect(eraserHitsStroke(stroke, [{ x: 50, y: 50 }], { strokeWidth: 10, tolerance: 4 })).toBe(false);

        // A fast eraser drag crossing the stroke mid-segment hits even when its
        // endpoints are far away.
        expect(eraserHitsStroke(
            [{ x: 0, y: 0 }, { x: 100, y: 0 }],
            [{ x: 50, y: -50 }, { x: 50, y: 50 }],
            { strokeWidth: 2, tolerance: 0 },
        )).toBe(true);
        expect(eraserHitsStroke(
            [{ x: 0, y: 0 }, { x: 100, y: 0 }],
            [{ x: 0, y: -50 }, { x: 100, y: -50 }],
            { strokeWidth: 2, tolerance: 0 },
        )).toBe(false);
        expect(eraserHitsStroke([], [{ x: 0, y: 0 }])).toBe(false);
        expect(eraserHitsStroke(stroke, [])).toBe(false);
        expect(eraserHitsStroke(
            [{ x: 10, y: 10 }],
            [{ x: 12, y: 10 }],
            { strokeWidth: 2, tolerance: 2 },
        )).toBe(true);
    });
});

describe("FoliateEngine ink rendering", () => {
    it("resolves v2 reflow payloads through the v2 section resolver", async () => {
        const doc = makeSectionDoc();
        const mock = makeOverlayerMock();
        const view = { renderer: { getContents: () => [{ index: 0, doc, overlayer: mock.overlayer }] } };
        const renderer = new FoliateInkRenderer({
            getView: () => view,
            getBook: () => ({}),
            getRenderScale: () => 1,
        });
        const ink: InkReflowPayloadV2 = {
            version: 2,
            kind: "reflow",
            color: "blue",
            widthLevel: 2,
            sectionIndex: 0,
            points: [
                { kind: "section", fx: 0.5, fy: 0.5 },
                { kind: "section", fx: 0.75, fy: 0.5 },
            ],
        };
        const annotation: Annotation = {
            id: "v2-sections",
            bookId: "book-1",
            type: "note",
            location: "section:0",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "blue",
            createdAt: new Date(2026, 0, 1),
            ink,
        };
        expect(renderer.resolvePointsForAnnotation(annotation, ink, 0, doc))
            .toEqual([{ x: 200, y: 400 }, { x: 300, y: 400 }]);

        const { engine } = makeHarness({
            sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        });
        await engine.addInkAnnotation(annotation);
        expect(mock.addInk).toHaveBeenCalledWith(
            "v2-sections",
            [{ x: 200, y: 400 }, { x: 300, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("returns no points for unknown reflow payload versions", async () => {
        const doc = makeSectionDoc();
        const mock = makeOverlayerMock();
        const view = { renderer: { getContents: () => [{ index: 0, doc, overlayer: mock.overlayer }] } };
        const renderer = new FoliateInkRenderer({
            getView: () => view,
            getBook: () => ({}),
            getRenderScale: () => 1,
        });
        const ink = {
            version: 3,
            kind: "reflow",
            color: "blue",
            widthLevel: 2,
            sectionIndex: 0,
            points: [
                { kind: "section", fx: 0.5, fy: 0.5 },
                { kind: "section", fx: 0.75, fy: 0.5 },
            ],
        } as unknown as InkReflowPayloadV2;
        const annotation: Annotation = {
            id: "v3-sections",
            bookId: "book-1",
            type: "note",
            location: "section:0",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "blue",
            createdAt: new Date(2026, 0, 1),
            ink,
        };
        expect(renderer.resolvePointsForAnnotation(annotation, ink, 0, doc)).toEqual([]);
        const { engine } = makeHarness({
            sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        });
        await engine.addInkAnnotation(annotation);
        expect(mock.addInk).not.toHaveBeenCalled();
    });

    it("resolves v2 section anchors against the unclamped content-flow box", async () => {
        const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
        vi.spyOn(doc, "createRange").mockReturnValue({
            selectNodeContents: vi.fn(),
            getBoundingClientRect: () => domRect({ left: 10, top: 20, width: 200, height: 400 }),
        } as unknown as Range);
        const mock = makeOverlayerMock();
        const { engine } = makeHarness({
            sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        });
        await engine.addInkAnnotation(sectionInk("v2-flow", 0, [], {
            ink: {
                version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
                points: [
                    { kind: "section", fx: 1.25, fy: 0.5 },
                    { kind: "section", fx: 0.5, fy: 0.5 },
                ],
            },
        }));
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "v2-flow",
            [{ x: 260, y: 220 }, { x: 110, y: 220 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("skips cross-section v2 anchors while allowing section anchors", async () => {
        const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 }, "<p>Hello</p><img id='pic'>");
        const p = doc.querySelector("p")!;
        const img = doc.querySelector("img")!;
        const text = p.firstChild as Text;
        mockElementRect(p, { left: 10, top: 20, width: 100, height: 30 });
        mockElementRect(img, { left: 20, top: 80, width: 200, height: 100 });
        Object.defineProperty(doc, "caretPositionFromPoint", { configurable: true, value: () => ({ offsetNode: text, offset: 0 }) });
        const mock = makeOverlayerMock();
        const resolveNavigation = vi.fn((target: string) => {
            if (target === "cross-text") return { index: 2, anchor: () => p };
            if (target === "cross-block") return { index: 2, anchor: () => p };
            if (target === "cross-box") return { index: 2, anchor: () => img };
            return null;
        });
        vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration);
        const { engine } = makeHarness({
            sections: [{ index: 1, doc, overlayer: mock.overlayer }],
            resolveNavigation,
        });
        await engine.addInkAnnotation(sectionInk("cross-only", 1, [], {
            ink: {
                version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 1,
                points: [
                    { kind: "text", cfi: "cross-text", dxEm: 0.5, dyEm: 0.5 },
                    { kind: "block", locator: "cross-block", dxEm: 0.5, dyEm: 0.5 },
                    { kind: "box", locator: "cross-box", fx: 0.5, fy: 0.5 },
                ],
            },
        }));
        expect(mock.addInk).not.toHaveBeenCalled();

        await engine.addInkAnnotation(sectionInk("cross-mixed", 1, [], {
            ink: {
                version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 1,
                points: [
                    { kind: "text", cfi: "cross-text", dxEm: 0.5, dyEm: 0.5 },
                    { kind: "block", locator: "cross-block", dxEm: 0.5, dyEm: 0.5 },
                    { kind: "box", locator: "cross-box", fx: 0.5, fy: 0.5 },
                    { kind: "section", fx: 0.25, fy: 0.25 },
                    { kind: "section", fx: 0.5, fy: 0.5 },
                ],
            },
        }));
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "cross-mixed",
            [{ x: 100, y: 200 }, { x: 200, y: 400 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("renders reflow ink through the dedicated overlayer API and never as text highlights", async () => {
        const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
        const mock = makeOverlayerMock();
        const { engine, view } = makeHarness({
            sections: [{ index: 1, doc, overlayer: mock.overlayer }],
        });
        const ink = sectionInk("ink-1", 1, [
            { kind: "section", fx: 0.5, fy: 0.25 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ], {
            color: "red",
            ink: {
                version: 1,
                kind: "reflow",
                color: "red",
                widthLevel: 2,
                sectionIndex: 1,
                points: [
                    { kind: "section", fx: 0.5, fy: 0.25 },
                    { kind: "section", fx: 0.75, fy: 0.5 },
                ],
            },
        });
        const text: Annotation = {
            id: "text-1",
            bookId: "book-1",
            type: "highlight",
            location: "epubcfi(/6/4!/4/2,/1:0,/1:4)",
            selectedText: "Hello",
            color: "yellow",
            createdAt: new Date(2026, 0, 1),
        };

        await engine.loadAnnotations([ink, text]);

        expect(view.addAnnotation).toHaveBeenCalledTimes(1);
        expect(view.addAnnotation).toHaveBeenCalledWith(expect.objectContaining({
            value: text.location,
            selectedText: "Hello",
        }));
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenCalledWith(
            "ink-1",
            [{ x: 200, y: 200 }, { x: 300, y: 400 }],
            getHighlightSolidColor("red"),
            3,
        );
        expect(mock.strokes.get("ink-1")).toEqual({
            points: [{ x: 200, y: 200 }, { x: 300, y: 400 }],
            color: getHighlightSolidColor("red"),
            width: 3,
        });
        // Text highlights are still handled by view.addAnnotation; ink never is.
        expect(view.addAnnotation.mock.calls.some(([arg]: [{ value: string }]) => arg.value === ink.location)).toBe(false);
    });

    it("skips malformed/unknown/page/legacy ink while rendering other annotations", async () => {
        const doc = makeSectionDoc();
        const mock = makeOverlayerMock();
        const { engine, view } = makeHarness({
            sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        });
        const valid = sectionInk("valid", 0, [
            { kind: "section", fx: 0.1, fy: 0.1 },
            { kind: "section", fx: 0.2, fy: 0.2 },
        ]);
        const future = {
            id: "future",
            bookId: "book-1",
            type: "note",
            location: "section:0",
            selectedText: INK_PLACEHOLDER_TEXT,
            createdAt: new Date(),
            ink: { version: 99, kind: "reflow", points: [] },
        } as unknown as Annotation;
        const malformed = {
            ...valid,
            id: "malformed",
            ink: {
                version: 1,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 0,
                points: [{ kind: "text", cfi: "", dx: 0, dy: 0 }, { kind: "section", fx: 0.3, fy: 0.3 }],
            },
        } as unknown as Annotation;
        const page = sectionInk("page", 0, [
            { kind: "section", fx: 0.1, fy: 0.1 },
            { kind: "section", fx: 0.2, fy: 0.2 },
        ], {
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 2,
                pageNumber: 1,
                points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
            },
        });
        const legacy = {
            id: "legacy",
            bookId: "book-1",
            type: "note",
            location: "epubcfi(/6/2)",
            createdAt: new Date(),
            pdfAnnotationType: "drawing",
            drawingData: "[]",
        } as Annotation;
        const badPoints = sectionInk("bad-points", 0, [
            { kind: "section", fx: 0.1, fy: 0.1 },
            { kind: "text", cfi: "missing-cfi", dx: 0, dy: 0 },
        ]);

        await engine.loadAnnotations([valid, future, malformed, page, legacy, badPoints]);

        expect(view.addAnnotation).not.toHaveBeenCalled();
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.strokes.has("valid")).toBe(true);
        expect(mock.strokes.has("future")).toBe(false);
        expect(mock.strokes.has("malformed")).toBe(false);
        expect(mock.strokes.has("page")).toBe(false);
        expect(mock.strokes.has("legacy")).toBe(false);
        expect(mock.strokes.has("bad-points")).toBe(false);
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toContain("future");
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toContain("legacy");
    });

    it("does not throw on malformed ink updates and preserves the raw record while skipping render", async () => {
        const doc = makeSectionDoc();
        const mock = makeOverlayerMock();
        const { engine, view } = makeHarness({
            sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        });
        const malformedCases = [
            { id: "null-ink", ink: null },
            { id: "non-array-points", ink: { version: 1, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0, points: 7 } },
            { id: "null-point", ink: { version: 1, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0, points: [null] } },
        ] as const;
        for (const testCase of malformedCases) {
            const record = {
                id: testCase.id,
                bookId: "book-1",
                type: "note",
                location: "section:0",
                selectedText: INK_PLACEHOLDER_TEXT,
                color: "blue",
                createdAt: new Date(2026, 0, 1),
                ink: testCase.ink,
            } as unknown as Annotation;
            await expect(engine.addInkAnnotation(record)).resolves.toBeUndefined();
            expect(engine.getInkAnnotations().find((entry) => entry.id === testCase.id)).toEqual(record);
            const updated = { ...record, chapterTitle: "Chapter 2" } as Annotation;
            await expect(engine.updateInkAnnotation(updated)).resolves.toBeUndefined();
            expect(engine.getInkAnnotations().find((entry) => entry.id === testCase.id)).toBe(updated);
            expect(mock.addInk.mock.calls.some(([key]) => key === testCase.id)).toBe(false);
        }
        const loadedMalformed = malformedCases.map((testCase) => ({
            id: `${testCase.id}-loaded`,
            bookId: "book-1",
            type: "note",
            location: "section:0",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "blue",
            createdAt: new Date(2026, 0, 1),
            ink: testCase.ink,
        } as unknown as Annotation));
        await expect(engine.loadAnnotations(loadedMalformed)).resolves.toBeUndefined();
        expect(engine.getInkAnnotations().map((entry) => entry.id)).toEqual(
            loadedMalformed.map((entry) => entry.id),
        );
        expect(mock.addInk.mock.calls.some(([key]) => String(key).endsWith("-loaded"))).toBe(false);
        expect(view.addAnnotation).not.toHaveBeenCalled();
    });

    it("adds, updates, moves and removes ink incrementally with stale-key cleanup", async () => {
        const doc1 = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
        const doc2 = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
        const mock1 = makeOverlayerMock();
        const mock2 = makeOverlayerMock();
        const harness = makeHarness({
            sections: [{ index: 1, doc: doc1, overlayer: mock1.overlayer }],
        });
        const { engine, contents } = harness;
        mockElementRect(doc1.documentElement, { left: 0, top: 0, width: 200, height: 400 });
        mockElementRect(doc2.documentElement, { left: 0, top: 0, width: 200, height: 400 });

        const ink = sectionInk("ink-1", 1, [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        await engine.addInkAnnotation(ink);
        expect(mock1.addInk).toHaveBeenCalledTimes(1);
        expect(mock1.addInk).toHaveBeenLastCalledWith("ink-1", [{ x: 100, y: 200 }, { x: 150, y: 200 }], getHighlightSolidColor("blue"), 3);

        const updated = sectionInk("ink-1", 1, [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ], {
            color: "green",
            ink: {
                version: 1,
                kind: "reflow",
                color: "green",
                widthLevel: 1,
                sectionIndex: 1,
                points: [
                    { kind: "section", fx: 0.5, fy: 0.5 },
                    { kind: "section", fx: 0.75, fy: 0.5 },
                ],
            },
        });
        await engine.updateInkAnnotation(updated);
        expect(mock1.addInk).toHaveBeenLastCalledWith("ink-1", [{ x: 100, y: 200 }, { x: 150, y: 200 }], getHighlightSolidColor("green"), 1.5);
        expect(mock1.strokes.size).toBe(1);

        // Moving to another section removes the old key and renders only on the new section.
        const moved = sectionInk("ink-1", 2, [
            { kind: "section", fx: 0.25, fy: 0.5 },
            { kind: "section", fx: 0.5, fy: 0.5 },
        ]);
        await engine.updateInkAnnotation(moved);
        expect(mock1.removeInk).toHaveBeenCalledWith("ink-1");
        expect(mock1.strokes.size).toBe(0);
        expect(mock2.addInk).not.toHaveBeenCalled();

        contents.push({ index: 2, doc: doc2, overlayer: mock2.overlayer });
        await engine.renderAnnotationsForSection(2, true);
        expect(mock2.addInk).toHaveBeenCalledWith("ink-1", [{ x: 50, y: 200 }, { x: 100, y: 200 }], getHighlightSolidColor("blue"), 3);

        await engine.removeInkAnnotation("ink-1");
        expect(mock2.removeInk).toHaveBeenCalledWith("ink-1");
        expect(mock2.strokes.size).toBe(0);
        expect(engine.getInkAnnotations()).toEqual([]);
    });

    it("does not resolve or redraw the same section on repeated render events until layout changes", async () => {
        const doc = makeSectionDoc();
        const p = doc.createElement("p");
        p.textContent = "alpha";
        doc.body.appendChild(p);
        mockElementRect(p, { left: 10, top: 20, width: 100, height: 40 });
        const mock = makeOverlayerMock();
        const resolveNavigation = vi.fn((target: string) => {
            if (target === "block-locator") return { index: 1, anchor: () => p };
            return null;
        });
        const { engine } = makeHarness({
            sections: [{ index: 1, doc, overlayer: mock.overlayer }],
            resolveNavigation,
        });
        const ink = sectionInk("ink-1", 1, [
            { kind: "block", locator: "block-locator", dx: 5, dy: 5 },
            { kind: "block", locator: "block-locator", dx: 25, dy: 15 },
        ]);
        await engine.addInkAnnotation(ink);
        expect(mock.addInk).toHaveBeenLastCalledWith("ink-1", [{ x: 15, y: 25 }, { x: 35, y: 35 }], getHighlightSolidColor("blue"), 3);
        const resolutionsAfterFirstRender = resolveNavigation.mock.calls.length;
        const addCallsAfterFirstRender = mock.addInk.mock.calls.length;
        expect(resolutionsAfterFirstRender).toBeGreaterThan(0);

        // Repeated section load/render events in the same layout re-use the cache.
        await engine.renderAnnotationsForSection(1, true);
        await engine.renderAnnotationsForSection(1);
        expect(resolveNavigation.mock.calls.length).toBe(resolutionsAfterFirstRender);

        // A layout change invalidates the generation and re-resolves anchors
        // from the current DOM geometry.
        mockElementRect(p, { left: 100, top: 200, width: 100, height: 40 });
        const generationBefore = engine.getInkLayoutGeneration();
        engine.refreshInkLayout();
        expect(engine.getInkLayoutGeneration()).toBe(generationBefore + 1);
        expect(resolveNavigation.mock.calls.length).toBeGreaterThan(resolutionsAfterFirstRender);
        expect(mock.addInk.mock.calls.length).toBeGreaterThan(addCallsAfterFirstRender);
        expect(mock.addInk).toHaveBeenLastCalledWith("ink-1", [{ x: 105, y: 205 }, { x: 125, y: 215 }], getHighlightSolidColor("blue"), 3);
    });

    it("keeps ink width and anchors on zoom and re-resolves on layout changes", async () => {
        const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
        const mock = makeOverlayerMock();
        const { engine } = makeHarness({
            sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        });
        await engine.addInkAnnotation(sectionInk("ink-1", 0, [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]));
        expect(mock.addInk).toHaveBeenLastCalledWith("ink-1", [{ x: 200, y: 400 }, { x: 300, y: 400 }], getHighlightSolidColor("blue"), 3);

        mockElementRect(doc.documentElement, { left: 10, top: 20, width: 400, height: 800 });
        engine.setZoomLevel(2);
        expect(mock.addInk).toHaveBeenCalledTimes(1);
        expect(mock.addInk).toHaveBeenLastCalledWith("ink-1", [{ x: 200, y: 400 }, { x: 300, y: 400 }], getHighlightSolidColor("blue"), 3);

        engine.refreshInkLayout();
        expect(mock.addInk).toHaveBeenLastCalledWith("ink-1", [{ x: 210, y: 420 }, { x: 310, y: 420 }], getHighlightSolidColor("blue"), 3);
    });

    it("guards cross-section anchors and skips unresolvable points", async () => {
        const doc1 = makeSectionDoc();
        const doc2 = makeSectionDoc();
        const p = doc1.createElement("p");
        p.textContent = "wrong section";
        doc1.body.appendChild(p);
        mockElementRect(p, { left: 0, top: 0, width: 100, height: 40 });
        const mock = makeOverlayerMock();
        const resolveNavigation = vi.fn((target: string) => {
            if (target === "cross") return { index: 2, anchor: () => p };
            return null;
        });
        const { engine } = makeHarness({
            sections: [{ index: 1, doc: doc1, overlayer: mock.overlayer }],
            resolveNavigation,
        });
        await engine.addInkAnnotation(sectionInk("ink-cross", 1, [
            { kind: "block", locator: "cross", dx: 1, dy: 1 },
            { kind: "block", locator: "cross", dx: 2, dy: 2 },
        ]));
        expect(mock.addInk).not.toHaveBeenCalled();

        // One bad point is skipped; two resolvable points still draw.
        await engine.addInkAnnotation(sectionInk("ink-mixed", 1, [
            { kind: "section", fx: 0.1, fy: 0.1 },
            { kind: "block", locator: "missing", dx: 0, dy: 0 },
            { kind: "section", fx: 0.3, fy: 0.3 },
        ]));
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-mixed",
            [{ x: 40, y: 80 }, { x: 120, y: 240 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("converts resolved points into the overlay coordinate space", async () => {
        const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
        const mock = makeOverlayerMock();
        mockElementRect(mock.overlayer.element, { left: 100, top: 50, width: 400, height: 800 });
        const { engine } = makeHarness({
            sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        });
        await engine.addInkAnnotation(sectionInk("ink-1", 0, [
            { kind: "section", fx: 0.5, fy: 0.25 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]));
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 100, y: 150 }, { x: 200, y: 350 }],
            getHighlightSolidColor("blue"),
            3,
        );
    });

    it("keeps goToInkAnnotation direct and refreshes loaded ink for the target section", async () => {
        const doc = makeSectionDoc();
        const mock = makeOverlayerMock();
        const { engine, view, contents } = makeHarness({
            sections: [{ index: 1, doc, overlayer: mock.overlayer }],
        });
        const ink = sectionInk("ink-1", 1, [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        await engine.goToInkAnnotation(ink);
        expect(view.goTo).toHaveBeenCalledWith(1);
        expect(view.search).not.toHaveBeenCalled();
        expect(mock.addInk).toHaveBeenCalledWith("ink-1", [{ x: 200, y: 400 }, { x: 300, y: 400 }], getHighlightSolidColor("blue"), 3);

        // CFI target still navigates directly and renders when that section is loaded.
        const doc0 = makeSectionDoc();
        const mock0 = makeOverlayerMock();
        contents.push({ index: 0, doc: doc0, overlayer: mock0.overlayer });
        const cfiInk = sectionInk("ink-cfi", 0, [
            { kind: "section", fx: 0.25, fy: 0.25 },
            { kind: "section", fx: 0.5, fy: 0.5 },
        ], {
            location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
            ink: {
                version: 1,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 0,
                points: [
                    { kind: "text", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dx: 0, dy: 0 },
                    { kind: "section", fx: 0.5, fy: 0.5 },
                ],
            },
        });
        const viewWithCfiResolve = engine as unknown as {
            view: { resolveNavigation: ReturnType<typeof vi.fn> };
        };
        viewWithCfiResolve.view.resolveNavigation.mockImplementation((target: string) => {
            if (target.startsWith("epubcfi(")) return { index: 0, anchor: () => null };
            return undefined;
        });
        await engine.goToInkAnnotation(cfiInk);
        expect(view.goTo).toHaveBeenLastCalledWith("epubcfi(/6/2!/4/2,/1:0,/1:1)");
        expect(view.search).not.toHaveBeenCalled();
    });

    it("re-resolves and redraws ink when relocate reports a pagination change, but not on page turns or scroll steps", async () => {
        const doc = makeSectionDoc();
        const p = doc.createElement("p");
        p.textContent = "alpha beta gamma";
        doc.body.appendChild(p);
        mockElementRect(p, { left: 10, top: 20, width: 100, height: 40 });
        const mock = makeOverlayerMock();
        const resolveNavigation = vi.fn((target: string) => {
            if (target === "block-locator") return { index: 1, anchor: () => p };
            return null;
        });
        const { engine, view } = makeHarness({
            sections: [{ index: 1, doc, overlayer: mock.overlayer }],
            resolveNavigation,
        });
        const renderer = view.renderer as unknown as Record<string, unknown>;
        renderer.page = 1;
        renderer.pages = 5;
        renderer.size = 400;
        renderer.viewSize = 2000;
        renderer.scrolled = false;
        (engine as unknown as { setupEventListeners: () => void }).setupEventListeners();

        const ink = sectionInk("ink-1", 1, [
            { kind: "block", locator: "block-locator", dx: 5, dy: 5 },
            { kind: "block", locator: "block-locator", dx: 25, dy: 15 },
        ]);
        await engine.addInkAnnotation(ink);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 15, y: 25 }, { x: 35, y: 35 }],
            getHighlightSolidColor("blue"),
            3,
        );
        const generationBefore = engine.getInkLayoutGeneration();
        const resolutionsBefore = resolveNavigation.mock.calls.length;
        const addCallsBefore = mock.addInk.mock.calls.length;

        // Ordinary page turns change only the page position; the layout
        // signature is unchanged and cached anchors must not be recomputed.
        // The real foliate paginator sends detail.size = 1/(pages - 2) on
        // every paged relocate, so page turns include it too.
        renderer.page = 2;
        view.dispatchEvent(new CustomEvent("relocate", {
            detail: {
                index: 1,
                reason: "page",
                section: { current: 1, total: 3 },
                size: 1 / (5 - 2),
            },
        }));
        expect(engine.getInkLayoutGeneration()).toBe(generationBefore);
        expect(resolveNavigation.mock.calls.length).toBe(resolutionsBefore);
        expect(mock.addInk.mock.calls.length).toBe(addCallsBefore);

        renderer.page = 3;
        view.dispatchEvent(new CustomEvent("relocate", {
            detail: {
                index: 1,
                reason: "page",
                section: { current: 1, total: 3 },
                size: 1 / (5 - 2),
            },
        }));
        expect(engine.getInkLayoutGeneration()).toBe(generationBefore);
        expect(resolveNavigation.mock.calls.length).toBe(resolutionsBefore);
        expect(mock.addInk.mock.calls.length).toBe(addCallsBefore);

        // Async reflow (fonts/images) repaginates the same section: the page
        // count changes and relocate is emitted without an outer resize/setter.
        mockElementRect(p, { left: 100, top: 200, width: 100, height: 40 });
        renderer.pages = 9;
        renderer.page = 2;
        view.dispatchEvent(new CustomEvent("relocate", {
            detail: {
                index: 1,
                reason: "anchor",
                section: { current: 1, total: 3 },
                size: 1 / (9 - 2),
            },
        }));
        expect(engine.getInkLayoutGeneration()).toBe(generationBefore + 1);
        expect(resolveNavigation.mock.calls.length).toBeGreaterThan(resolutionsBefore);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 105, y: 205 }, { x: 125, y: 215 }],
            getHighlightSolidColor("blue"),
            3,
        );
        const addCallsAfterReflow = mock.addInk.mock.calls.length;
        expect(addCallsAfterReflow).toBe(addCallsBefore + 1);

        // Let the scheduled rAF refresh run; the unchanged signature/points
        // must not thrash another redraw.
        await nextFrame();
        expect(mock.addInk.mock.calls.length).toBe(addCallsAfterReflow);

        // Same new pagination followed by another page turn stays cached even
        // with the new detail.size present.
        renderer.page = 4;
        view.dispatchEvent(new CustomEvent("relocate", {
            detail: {
                index: 1,
                reason: "page",
                section: { current: 1, total: 3 },
                size: 1 / (9 - 2),
            },
        }));
        expect(engine.getInkLayoutGeneration()).toBe(generationBefore + 1);
        expect(mock.addInk.mock.calls.length).toBe(addCallsAfterReflow);

        // Scrolled mode: ordinary scroll steps change only position; a changed
        // content/viewport size signature invalidates and redraws.
        renderer.scrolled = true;
        renderer.viewSize = 2400;
        renderer.size = 600;
        view.dispatchEvent(new CustomEvent("relocate", {
            detail: { index: 1, reason: "scroll", section: { current: 1, total: 3 } },
        }));
        const generationAfterScrollSetup = engine.getInkLayoutGeneration();
        // First scrolled relocate sees a changed mode signature (paged -> scrolled).
        expect(generationAfterScrollSetup).toBe(generationBefore + 2);
        const addCallsAfterScrollSetup = mock.addInk.mock.calls.length;
        // Reflow in scrolled mode changes content height but not scroll offset.
        mockElementRect(p, { left: 50, top: 100, width: 100, height: 40 });
        renderer.viewSize = 3600;
        view.dispatchEvent(new CustomEvent("relocate", {
            detail: { index: 1, reason: "scroll", section: { current: 1, total: 3 } },
        }));
        expect(engine.getInkLayoutGeneration()).toBe(generationAfterScrollSetup + 1);
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "ink-1",
            [{ x: 55, y: 105 }, { x: 75, y: 115 }],
            getHighlightSolidColor("blue"),
            3,
        );
        const addCallsAfterScrollReflow = mock.addInk.mock.calls.length;
        expect(addCallsAfterScrollReflow).toBe(addCallsAfterScrollSetup + 1);

        renderer.start = 400;
        view.dispatchEvent(new CustomEvent("relocate", {
            detail: {
                index: 1,
                reason: "scroll",
                section: { current: 1, total: 3 },
                size: 0.0001,
            },
        }));
        expect(engine.getInkLayoutGeneration()).toBe(generationAfterScrollSetup + 1);
        expect(mock.addInk.mock.calls.length).toBe(addCallsAfterScrollReflow);
        await nextFrame();
        expect(mock.addInk.mock.calls.length).toBe(addCallsAfterScrollReflow);
    });

    it("does not render ink on overlayers without ink methods", async () => {
        const doc = makeSectionDoc();
        const textOnlyOverlayer = { redraw: vi.fn() };
        const { engine, view } = makeHarness({
            sections: [{ index: 0, doc, overlayer: textOnlyOverlayer as never }],
        });
        await expect(engine.loadAnnotations([sectionInk("ink-1", 0, [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ])])).resolves.toBeUndefined();
        expect(textOnlyOverlayer.redraw).toHaveBeenCalled();
        expect(view.addAnnotation).not.toHaveBeenCalled();
    });

    it("scales v2 text, block, and media box ink when base font size changes", async () => {
        const previousSettings = getCurrentReaderSettings();
        try {
            const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 }, "<p>Hello</p><img id='pic'>");
            const p = doc.querySelector("p")!;
            const img = doc.querySelector("img")!;
            const text = p.firstChild as Text;
            mockElementRect(p, { left: 10, top: 20, width: 100, height: 30 });
            mockElementRect(img, { left: 20, top: 80, width: 200, height: 100 });
            Object.defineProperty(doc, "caretPositionFromPoint", { configurable: true, value: () => ({ offsetNode: text, offset: 0 }) });
            let currentRangeRect = { left: 100, top: 50, width: 13, height: 20 };
            Object.defineProperty(Range.prototype, "getBoundingClientRect", {
                configurable: true,
                writable: true,
                value: () => domRect(currentRangeRect),
            });
            const mock = makeOverlayerMock();
            const resolveNavigation = vi.fn((target: string) => {
                if (target === "text-cfi") return { index: 0, anchor: (d: Document) => { const r = d.createRange(); r.setStart(text, 0); r.setEnd(text, 1); return r; } };
                if (target === "block-cfi") return { index: 0, anchor: () => p };
                if (target === "img-cfi") return { index: 0, anchor: () => img };
                return null;
            });
            const { engine, view } = makeHarness({
                sections: [{ index: 0, doc, overlayer: mock.overlayer }],
                resolveNavigation,
            });
            vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration);
            await engine.addInkAnnotation(sectionInk("v2", 0, [], {
                ink: {
                    version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
                    points: [
                        { kind: "text", cfi: "text-cfi", dxEm: 0.5, dyEm: -0.25 },
                        { kind: "box", locator: "img-cfi", fx: 0.25, fy: 0.5 },
                        { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 0.5 },
                    ],
                },
            }));
            expect(mock.addInk).toHaveBeenLastCalledWith("v2", [
                { x: 109, y: 45.5 }, { x: 70, y: 130 }, { x: 28, y: 29 },
            ], getHighlightSolidColor("blue"), 3);

            mockElementRect(p, { left: 10, top: 20, width: 200, height: 60 });
            currentRangeRect = { left: 100, top: 80, width: 26, height: 40 };
            vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "36px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration);
            applyReaderStyles({ ...baseSettings, fontSize: 36, zoom: 100 });
            engine.refreshInkLayout();
            expect(mock.addInk).toHaveBeenLastCalledWith("v2", [
                { x: 118, y: 71 }, { x: 70, y: 130 }, { x: 46, y: 38 },
            ], getHighlightSolidColor("blue"), 6);
            expect(view.search).not.toHaveBeenCalled();
        } finally {
            applyReaderStyles(previousSettings ?? baseSettings);
        }
    });

    it("keeps fixed-pixel publisher text geometry while width follows global content scale", async () => {
        const previousSettings = getCurrentReaderSettings();
        try {
            const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 }, "<p>Hello</p>");
            const p = doc.querySelector("p")!;
            const text = p.firstChild as Text;
            mockElementRect(p, { left: 10, top: 20, width: 100, height: 30 });
            Object.defineProperty(doc, "caretPositionFromPoint", { configurable: true, value: () => ({ offsetNode: text, offset: 0 }) });
            const mock = makeOverlayerMock();
            const { engine } = makeHarness({
                sections: [{ index: 0, doc, overlayer: mock.overlayer }],
                resolveNavigation: () => ({ index: 0, anchor: (d: Document) => {
                    const r = d.createRange(); r.setStart(text, 0); r.setEnd(text, 1); return r;
                } }),
            });
            Object.defineProperty(Range.prototype, "getBoundingClientRect", {
                configurable: true,
                writable: true,
                value: () => domRect({ left: 100, top: 50, width: 8, height: 16 }),
            });
            vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px", getPropertyValue: () => "" } as unknown as CSSStyleDeclaration);
            await engine.addInkAnnotation(sectionInk("fixed-px", 0, [], {
                ink: { version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
                    points: [{ kind: "text", cfi: "fixed", dxEm: 0.5, dyEm: 0.5 }, { kind: "text", cfi: "fixed", dxEm: 1, dyEm: 1 }] },
            }));
            applyReaderStyles({ ...baseSettings, fontSize: 36, zoom: 100 });
            engine.refreshInkLayout();
            expect(mock.addInk).toHaveBeenLastCalledWith("fixed-px",
                [{ x: 109, y: 59 }, { x: 118, y: 68 }], getHighlightSolidColor("blue"), 6);
        } finally {
            applyReaderStyles(previousSettings ?? baseSettings);
        }
    });

    it("redraws v2 block ink with fresh scaled geometry when returning to a section without text search", async () => {
        const doc0 = makeSectionDoc(
            { left: 0, top: 0, width: 400, height: 800 },
            "<p id='p0' style='font-size:18px'>First</p>",
        );
        const p0 = doc0.getElementById("p0")!;
        mockElementRect(p0, { left: 10, top: 20, width: 300, height: 120 });
        const doc1 = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 }, "<p>Second</p>");
        const mock0 = makeOverlayerMock();
        const mock1 = makeOverlayerMock();
        const resolveNavigation = vi.fn((target: string) => {
            if (target === "block-0") return { index: 0, anchor: () => p0 };
            return undefined;
        });
        const { engine, view, contents } = makeHarness({
            sections: [{ index: 0, doc: doc0, overlayer: mock0.overlayer }],
            resolveNavigation,
        });
        (engine as unknown as { setupEventListeners: () => void }).setupEventListeners();
        vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => ({
            fontSize: (element as HTMLElement).style?.fontSize || "18px",
            getPropertyValue: () => "",
        } as unknown as CSSStyleDeclaration));

        const annotation = sectionInk("v2-return", 0, [], {
            location: "block-0",
            ink: {
                version: 2,
                kind: "reflow",
                color: "blue",
                widthLevel: 2,
                sectionIndex: 0,
                points: [
                    { kind: "block", locator: "block-0", dxEm: 1, dyEm: 1 },
                    { kind: "block", locator: "block-0", dxEm: 2, dyEm: 1 },
                ],
            },
        });
        await engine.addInkAnnotation(annotation);
        expect(mock0.addInk).toHaveBeenLastCalledWith(
            "v2-return",
            [{ x: 28, y: 38 }, { x: 46, y: 38 }],
            getHighlightSolidColor("blue"),
            3,
        );

        // Leave section 0 for section 1; its document is no longer loaded.
        contents.splice(0, contents.length, { index: 1, doc: doc1, overlayer: mock1.overlayer });
        view.dispatchEvent(new CustomEvent("load", { detail: { doc: doc1, index: 1 } }));
        await nextFrame();

        // Section 0's layout and font change while it is away, then it returns.
        mockElementRect(p0, { left: 50, top: 60, width: 300, height: 120 });
        p0.style.fontSize = "36px";
        mock0.addInk.mockClear();
        contents.splice(0, contents.length, { index: 0, doc: doc0, overlayer: mock0.overlayer });
        view.dispatchEvent(new CustomEvent("load", { detail: { doc: doc0, index: 0 } }));
        await nextFrame();
        await nextFrame();

        expect(mock0.addInk).toHaveBeenLastCalledWith(
            "v2-return",
            [{ x: 86, y: 96 }, { x: 122, y: 96 }],
            getHighlightSolidColor("blue"),
            3,
        );
        expect(mock1.addInk).not.toHaveBeenCalled();
        expect(view.search).not.toHaveBeenCalled();
    });

    it("keeps v1 section placement unchanged after a layout refresh", async () => {
        const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
        const mock = makeOverlayerMock();
        const { engine } = makeHarness({ sections: [{ index: 0, doc, overlayer: mock.overlayer }] });
        const v1 = sectionInk("legacy", 0, [
            { kind: "section", fx: 0.5, fy: 0.5 },
            { kind: "section", fx: 0.75, fy: 0.5 },
        ]);
        await engine.addInkAnnotation(v1);
        expect(mock.addInk).toHaveBeenLastCalledWith("legacy", [{ x: 200, y: 400 }, { x: 300, y: 400 }], getHighlightSolidColor("blue"), 3);
        engine.refreshInkLayout();
        expect(mock.addInk).toHaveBeenLastCalledWith("legacy", [{ x: 200, y: 400 }, { x: 300, y: 400 }], getHighlightSolidColor("blue"), 3);
    });

    it("keeps mixed v2 ink geometry and width on base font size while Zoom stays view-only", async () => {
        const originalSettings = getCurrentReaderSettings();
        const expectedPoints27 = [
            { x: 113.5, y: 73.25 },
            { x: 47, y: 53.5 },
            { x: 130, y: 250 },
            { x: 110, y: 95 },
        ];
        const expectedPoints18 = [
            { x: 109, y: 75.5 },
            { x: 38, y: 49 },
            { x: 130, y: 250 },
            { x: 110, y: 95 },
        ];
        vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => {
            const fontSize = element?.ownerDocument?.documentElement?.style.getPropertyValue("font-size") || "18px";
            return { fontSize, getPropertyValue: () => "" } as unknown as CSSStyleDeclaration;
        });
        Object.defineProperty(Range.prototype, "getBoundingClientRect", {
            configurable: true,
            writable: true,
            value: () => domRect({ left: 100, top: 80, width: 20, height: 30 }),
        });
        const renderConfig = async (fontSize: number, zoomPercent: number, flow: ReaderSettings["flow"]) => {
            const doc = makeSectionDoc(
                { left: 0, top: 0, width: 400, height: 800 },
                "<p>Hello</p><img id='pic'>",
            );
            const p = doc.querySelector("p")!;
            const img = doc.querySelector("img")!;
            const text = p.firstChild as Text;
            mockElementRect(p, { left: 20, top: 40, width: 300, height: 120 });
            mockElementRect(img, { left: 30, top: 200, width: 200, height: 100 });
            const mock = makeOverlayerMock();
            const resolveNavigation = vi.fn((target: string) => {
                if (target === "text-cfi") {
                    return {
                        index: 0,
                        anchor: (targetDoc: Document) => {
                            const range = targetDoc.createRange();
                            range.setStart(text, 0);
                            range.setEnd(text, 1);
                            return range;
                        },
                    };
                }
                if (target === "block-cfi") return { index: 0, anchor: () => p };
                if (target === "img-cfi") return { index: 0, anchor: () => img };
                return null;
            });
            const { engine } = makeHarness({
                sections: [{ index: 0, doc, overlayer: mock.overlayer }],
                resolveNavigation,
            });
            try {
                await engine.init(document.createElement("div"));
                applyReaderStyles({ ...baseSettings, fontSize, zoom: zoomPercent, flow });
                expect(doc.documentElement.style.getPropertyValue("font-size")).toBe(`${fontSize}px`);
                await engine.addInkAnnotation(sectionInk("v2-mixed", 0, [], {
                    ink: {
                        version: 2,
                        kind: "reflow",
                        color: "blue",
                        widthLevel: 2,
                        sectionIndex: 0,
                        points: [
                            { kind: "text", cfi: "text-cfi", dxEm: 0.5, dyEm: -0.25 },
                            { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 0.5 },
                            { kind: "box", locator: "img-cfi", fx: 0.5, fy: 0.5 },
                            { kind: "section", fx: 0.5, fy: 0.5 },
                        ],
                    },
                }));
                expect(mock.addInk).toHaveBeenCalledTimes(1);
                return mock.addInk.mock.calls.at(-1);
            } finally {
                engine.destroy();
            }
        };
        try {
            for (const flow of ["paged", "scroll"] as const) {
                const at27 = await renderConfig(27, 100, flow);
                const at18Zoomed = await renderConfig(18, 150, flow);
                expect(at27).toEqual([
                    "v2-mixed",
                    expectedPoints27,
                    getHighlightSolidColor("blue"),
                    4.5,
                ]);
                expect(at18Zoomed).toEqual([
                    "v2-mixed",
                    expectedPoints18,
                    getHighlightSolidColor("blue"),
                    3,
                ]);
            }
        } finally {
            applyReaderStyles(originalSettings ?? baseSettings);
        }
    });
});

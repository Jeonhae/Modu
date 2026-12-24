// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import { comicBookForFlow } from "../src/features/reader/engines/comic-flow";
import {
    buildComicInkAnnotation,
    buildComicPageInkPayload,
    getRenderablePageInk,
} from "../src/features/reader/engines/foliate-ink-core";
import { INK_PLACEHOLDER_TEXT } from "../src/core/lib/ink-annotation";
import type { Annotation, InkPagePayload } from "../src/core/types";
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";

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

function mockRect(element: Element, rect: RectInit): void {
    Object.defineProperty(element, "getBoundingClientRect", {
        configurable: true,
        writable: true,
        value: () => domRect(rect),
    });
}

function makePageInk(
    id: string,
    pageNumber: number,
    points: Array<{ x: number; y: number }> = [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }],
    overrides: Partial<Annotation> = {},
): Annotation {
    const ink: InkPagePayload = {
        version: 1,
        kind: "page",
        color: "blue",
        widthLevel: 2,
        pageNumber,
        points,
    };
    return {
        id,
        bookId: "book-1",
        type: "note",
        location: `ink:comic:${pageNumber}`,
        selectedText: INK_PLACEHOLDER_TEXT,
        color: "blue",
        createdAt: new Date(2026, 11, 15, 12, 0, 0),
        pageNumber,
        ink,
        ...overrides,
    };
}

function dispatchPointer(
    target: EventTarget,
    type: string,
    init: {
        clientX?: number;
        clientY?: number;
        button?: number;
        pointerId?: number;
        isPrimary?: boolean;
    } = {},
): Event {
    const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperties(event, {
        clientX: { value: init.clientX ?? 0 },
        clientY: { value: init.clientY ?? 0 },
        button: { value: init.button ?? 0 },
        pointerId: { value: init.pointerId ?? 1 },
        isPrimary: { value: init.isPrimary ?? true },
        pointerType: { value: "pen" },
    });
    target.dispatchEvent(event);
    return event;
}

function drawOn(
    target: EventTarget,
    points: Array<{ x: number; y: number }>,
    pointerId = 1,
): void {
    const first = points[0];
    dispatchPointer(target, "pointerdown", {
        clientX: first.x,
        clientY: first.y,
        pointerId,
        button: 0,
    });
    for (const point of points.slice(1)) {
        dispatchPointer(target, "pointermove", {
            clientX: point.x,
            clientY: point.y,
            pointerId,
            button: 0,
        });
    }
    const last = points[points.length - 1];
    dispatchPointer(target, "pointerup", {
        clientX: last.x,
        clientY: last.y,
        pointerId,
        button: 0,
    });
}

function makePagedComic(options: {
    docs?: Array<{ index: number; doc: Document; imgRect: RectInit }>;
    withOverlayer?: boolean;
} = {}) {
    const engine = new FoliateEngine({});
    const sections = options.docs ?? [{
        index: 0,
        doc: document.implementation.createHTMLDocument("comic-page-0"),
        imgRect: { left: 10, top: 20, width: 200, height: 300 },
    }];
    const contents = sections.map((section) => {
        section.doc.body.innerHTML = `<img src="blob:comic-${section.index}">`;
        const image = section.doc.querySelector("img") as HTMLImageElement;
        mockRect(image, section.imgRect);
        mockRect(section.doc.documentElement, { left: 0, top: 0, width: 400, height: 800 });
        const overlayer = options.withOverlayer ? makeOverlayerMock() : undefined;
        return {
            index: section.index,
            doc: section.doc,
            image,
            content: overlayer
                ? { index: section.index, doc: section.doc, overlayer: overlayer.overlayer }
                : { index: section.index, doc: section.doc },
        };
    });
    const view = Object.assign(new EventTarget(), {
        renderer: {
            getContents: () => contents.map((entry) => entry.content),
            setStyles: vi.fn(),
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
        },
        resolveNavigation: vi.fn((target: unknown) => typeof target === "number" ? { index: target } : undefined),
        goTo: vi.fn(async () => undefined),
        search: vi.fn(() => {
            throw new Error("comic ink navigation must not run text search");
        }),
        addAnnotation: vi.fn(async () => undefined),
        deleteAnnotation: vi.fn(async () => undefined),
        style: { setProperty: vi.fn(), removeProperty: vi.fn() },
    });
    Object.assign(engine as object, {
        view,
        book: { sections: sections.map(() => ({ id: "page" })) },
        format: "cbz",
        isFixedLayoutFormat: true,
        flow: "paged",
    });
    return { engine, view, contents };
}

function makeOverlayerMock() {
    const strokes = new Map<string, Array<{ x: number; y: number }>>();
    const addInk = vi.fn((key: string, points: Array<{ x: number; y: number }>) => {
        strokes.set(key, points.map((point) => ({ ...point })));
    });
    const removeInk = vi.fn((key: string) => {
        strokes.delete(key);
    });
    const element = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    return {
        overlayer: { element, addInk, removeInk, clearInk: vi.fn(), redraw: vi.fn(), hitTest: vi.fn(() => []) },
        addInk,
        removeInk,
        strokes,
    };
}

const nextFrame = () => new Promise<void>((resolve) => {
    const raf = typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0) as unknown as number;
    raf(() => resolve());
});

const tick = async () => {
    for (let index = 0; index < 12; index += 1) await Promise.resolve();
};

beforeEach(() => {
    document.body.innerHTML = "";
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("comic ink payload helpers", () => {
    it("builds validated page payloads and legacy-visible comic annotations", () => {
        expect(buildComicPageInkPayload({
            pageNumber: 0,
            points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
        })).toBeNull();
        expect(buildComicPageInkPayload({
            pageNumber: 1,
            points: [{ x: 0.1, y: 0.2 }],
        })).toBeNull();
        expect(buildComicPageInkPayload({
            pageNumber: 1.5,
            points: [{ x: 0.1, y: 0.2 }, { x: 0.3, y: 0.4 }],
        })).toBeNull();

        const payload = buildComicPageInkPayload({
            pageNumber: 3,
            color: "purple",
            widthLevel: 3,
            points: [
                { x: -0.5, y: 0.25 },
                { x: 0.5, y: 1.5 },
                { x: Number.NaN, y: 0.5 },
            ],
        });
        expect(payload).toEqual({
            version: 1,
            kind: "page",
            color: "purple",
            widthLevel: 3,
            pageNumber: 3,
            points: [{ x: 0, y: 0.25 }, { x: 0.5, y: 1 }],
        });

        const createdAt = new Date(2026, 0, 2, 3, 4, 5);
        const annotation = buildComicInkAnnotation({
            bookId: "book-1",
            pageNumber: 3,
            color: "green",
            widthLevel: 1,
            points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }],
            id: "ink-comic-3",
            createdAt,
        });
        expect(annotation).toEqual({
            id: "ink-comic-3",
            bookId: "book-1",
            type: "note",
            location: "ink:comic:3",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "green",
            createdAt,
            pageNumber: 3,
            ink: {
                version: 1,
                kind: "page",
                color: "green",
                widthLevel: 1,
                pageNumber: 3,
                points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 0.5 }],
            },
        });
        expect(getRenderablePageInk(annotation)).toEqual(annotation?.ink);
        expect(getRenderablePageInk(null)).toBeNull();
        expect(getRenderablePageInk({
            ...annotation!,
            ink: { ...(annotation!.ink as InkPagePayload), points: [{ x: 0.5, y: 0.5 }] },
        })).toBeNull();
        expect(getRenderablePageInk({
            ...annotation!,
            ink: { version: 99, kind: "page" },
        } as unknown as Annotation)).toBeNull();
        expect(buildComicInkAnnotation({
            bookId: "book-1",
            pageNumber: 1,
            points: [{ x: 0.1, y: 0.1 }],
        })).toBeNull();
    });
});

describe("comic fixed-layout page ink rendering", () => {
    it("adds, updates, removes, and moves page ink incrementally with stale-key cleanup", async () => {
        const { engine, contents } = makePagedComic();
        const doc = contents[0].doc;
        await engine.addInkAnnotation(makePageInk("incremental", 1));
        expect(doc.querySelector('[data-ink-id="incremental"]')?.getAttribute("d"))
            .toBe("M 60 170 L 160 170");

        const updated = makePageInk("incremental", 1, [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.3 }], {
            color: "green",
            ink: {
                version: 1,
                kind: "page",
                color: "green",
                widthLevel: 1,
                pageNumber: 1,
                points: [{ x: 0.1, y: 0.2 }, { x: 0.2, y: 0.3 }],
            },
        });
        await engine.updateInkAnnotation(updated);
        expect(doc.querySelector('[data-ink-id="incremental"]')?.getAttribute("d"))
            .toBe("M 30 80 L 50 110");
        expect(doc.querySelector('[data-ink-id="incremental"]')?.getAttribute("stroke-width")).toBe("1.5");

        // Moving the page identity removes the old page render and draws on page 2.
        const second = {
            index: 1,
            doc: document.implementation.createHTMLDocument("page-1"),
            imgRect: { left: 0, top: 0, width: 300, height: 400 },
        };
        second.doc.body.innerHTML = "<img src=\"blob:page-1\">";
        mockRect(second.doc.querySelector("img")!, second.imgRect);
        mockRect(second.doc.documentElement, { left: 0, top: 0, width: 300, height: 400 });
        const renderer = (engine as unknown as {
            view: { renderer: { getContents: () => unknown[] } };
        }).view.renderer;
        renderer.getContents = () => [
            { index: 0, doc: contents[0].doc },
            { index: 1, doc: second.doc },
        ];
        await engine.updateInkAnnotation(makePageInk("incremental", 2, [{ x: 0.5, y: 0.5 }, { x: 1, y: 1 }]));
        expect(doc.querySelector('[data-ink-id="incremental"]')).toBeNull();
        expect(second.doc.querySelector('[data-ink-id="incremental"]')?.getAttribute("d"))
            .toBe("M 150 200 L 300 400");

        await engine.removeInkAnnotation("incremental");
        expect(second.doc.querySelector('[data-ink-id="incremental"]')).toBeNull();
        expect(engine.getInkAnnotations()).toEqual([]);
    });

    it("renders normalized page ink relative to the page image, isolates pages, and redraws on resize/zoom", async () => {
        const first = {
            index: 0,
            doc: document.implementation.createHTMLDocument("page-0"),
            imgRect: { left: 10, top: 20, width: 200, height: 300 },
        };
        const second = {
            index: 1,
            doc: document.implementation.createHTMLDocument("page-1"),
            imgRect: { left: 0, top: 0, width: 300, height: 400 },
        };
        const { engine, contents } = makePagedComic({ docs: [first, second] });
        const malformed = {
            ...makePageInk("malformed", 1),
            ink: {
                version: 1,
                kind: "page",
                color: "blue",
                widthLevel: 2,
                pageNumber: 1,
                points: [{ x: 0.1, y: 0.1 }],
            },
        } as Annotation;
        const future = {
            ...makePageInk("future", 1),
            ink: { version: 99, kind: "page" },
        } as unknown as Annotation;
        const page1 = makePageInk("page-1-ink", 1);
        const page2 = makePageInk("page-2-ink", 2, [{ x: 0.5, y: 0.25 }, { x: 0.5, y: 0.75 }]);
        await engine.loadAnnotations([page1, page2, malformed, future]);

        const doc0 = contents[0].doc;
        const doc1 = contents[1].doc;
        const path0 = doc0.querySelector<SVGPathElement>('[data-ink-id="page-1-ink"]');
        expect(path0).not.toBeNull();
        expect(path0?.getAttribute("d")).toBe("M 60 170 L 160 170");
        expect(doc0.querySelector('[data-ink-id="page-2-ink"]')).toBeNull();
        const path1 = doc1.querySelector<SVGPathElement>('[data-ink-id="page-2-ink"]');
        expect(path1).not.toBeNull();
        expect(path1?.getAttribute("d")).toBe("M 150 100 L 150 300");
        expect(doc1.querySelector('[data-ink-id="page-1-ink"]')).toBeNull();
        expect(doc0.querySelector('[data-ink-id="malformed"]')).toBeNull();
        expect(doc0.querySelector('[data-ink-id="future"]')).toBeNull();
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toContain("future");
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toContain("malformed");
        // Page ink is rendered in its own ink group, outside any text highlight map.
        expect(path0?.closest("[data-ink-layer]")).not.toBeNull();
        expect(engine).toBeTruthy();

        // Resizing/reflowing the image rect redraws the same normalized stroke.
        mockRect(contents[0].image, { left: 0, top: 0, width: 400, height: 600 });
        engine.refreshInkLayout();
        expect(doc0.querySelector('[data-ink-id="page-1-ink"]')?.getAttribute("d"))
            .toBe("M 100 300 L 300 300");
        // Zoom scales stroke width without changing page identity/placement.
        engine.setZoomLevel(2);
        const zoomed = doc0.querySelector<SVGPathElement>('[data-ink-id="page-1-ink"]');
        expect(zoomed?.getAttribute("d")).toBe("M 100 300 L 300 300");
        expect(zoomed?.getAttribute("stroke-width")).toBe("6");
        expect(doc0.querySelector('[data-ink-id="page-2-ink"]')).toBeNull();
    });

    it("uses a provided content overlayer with the existing overlay offset conversion", async () => {
        const { engine, contents } = makePagedComic({ withOverlayer: true });
        const mock = mockOverlayer(contents[0].content);
        const overlayerElement = (contents[0].content.overlayer as { element: Element }).element;
        mockRect(overlayerElement, { left: 100, top: 50, width: 400, height: 800 });
        const frame = document.createElement("iframe");
        mockRect(frame, { left: 20, top: 30, width: 400, height: 800 });
        Object.defineProperty(contents[0].doc, "defaultView", {
            configurable: true,
            value: { frameElement: frame, innerWidth: 400, innerHeight: 800 },
        });
        await engine.loadAnnotations([makePageInk("offset-ink", 1)]);
        // page point (60, 170) in the iframe plus (frameLeft - overlayLeft,
        // frameTop - overlayTop) = (-80, -20).
        expect(mock.addInk).toHaveBeenLastCalledWith(
            "offset-ink",
            [{ x: -20, y: 150 }, { x: 80, y: 150 }],
            expect.any(String),
            3,
        );
    });

    it("normalizes paged stroke width by the fixed-layout iframe display scale", async () => {
        const { engine, contents } = makePagedComic();
        const doc = contents[0].doc;
        // Inner page is 1000x1500 CSS px, displayed at 500x750 (fit-page scale 0.5).
        mockRect(doc.documentElement, { left: 0, top: 0, width: 1000, height: 1500 });
        mockRect(contents[0].image, { left: 0, top: 0, width: 1000, height: 1500 });
        const frame = document.createElement("iframe");
        mockRect(frame, { left: 0, top: 0, width: 500, height: 750 });
        Object.defineProperty(doc, "defaultView", {
            configurable: true,
            value: { frameElement: frame, innerWidth: 1000, innerHeight: 1500 },
        });
        await engine.loadAnnotations([makePageInk("scale-ink", 1)]);
        const path = doc.querySelector<SVGPathElement>('[data-ink-id="scale-ink"]')!;
        const attrWidth = Number(path.getAttribute("stroke-width"));
        // Overlay lives in inner iframe pixels, so its attribute is divided by
        // the 0.5 frame scale; the on-screen thickness stays the 3 px base width.
        expect(attrWidth).toBe(6);
        expect(attrWidth * 0.5).toBe(3);

        // Numeric zoom scales the iframe; its thicker on-screen stroke is still
        // driven by the engine render scale rather than double-scaled.
        engine.setZoomLevel(2);
        mockRect(frame, { left: 0, top: 0, width: 2000, height: 3000 });
        engine.refreshInkLayout();
        const zoomed = doc.querySelector<SVGPathElement>('[data-ink-id="scale-ink"]')!;
        const zoomedWidth = Number(zoomed.getAttribute("stroke-width"));
        expect(zoomedWidth).toBe(3);
        expect(zoomedWidth * 2).toBe(6);
    });

    it("draws, previews, cancels, and whole-stroke erases paged comic ink without touching other pages", async () => {
        const first = {
            index: 0,
            doc: document.implementation.createHTMLDocument("page-0"),
            imgRect: { left: 10, top: 20, width: 200, height: 300 },
        };
        const second = {
            index: 1,
            doc: document.implementation.createHTMLDocument("page-1"),
            imgRect: { left: 10, top: 20, width: 200, height: 300 },
        };
        const { engine, contents, view } = makePagedComic({ docs: [first, second] });
        const onAdd = vi.fn();
        const onRemove = vi.fn();
        engine.setInkDrawing({
            tool: "pen",
            color: "red",
            widthLevel: 2,
            bookId: "book-1",
            onAdd,
            onRemove,
        });

        // Draw from normalized (0.25, 0.5) to (0.75, 0.5) on page 1.
        const doc0 = contents[0].doc;
        dispatchPointer(doc0, "pointerdown", { clientX: 60, clientY: 170, pointerId: 1, button: 0 });
        dispatchPointer(doc0, "pointermove", { clientX: 110, clientY: 170, pointerId: 1, button: 0 });
        expect(doc0.querySelector('[data-ink-id="__modu_ink_preview__"]')).not.toBeNull();
        dispatchPointer(doc0, "pointermove", { clientX: 160, clientY: 170, pointerId: 1, button: 0 });
        dispatchPointer(doc0, "pointerup", { clientX: 160, clientY: 170, pointerId: 1, button: 0 });

        expect(onAdd).toHaveBeenCalledTimes(1);
        const created = onAdd.mock.calls[0][0] as Annotation;
        expect(created).toMatchObject({
            bookId: "book-1",
            type: "note",
            location: "ink:comic:1",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "red",
            pageNumber: 1,
        });
        expect(created.ink).toMatchObject({
            version: 1,
            kind: "page",
            color: "red",
            widthLevel: 2,
            pageNumber: 1,
        });
        const ink = created.ink as InkPagePayload;
        expect(ink.points).toHaveLength(2);
        expect(ink.points[0].x).toBeCloseTo(0.25, 5);
        expect(ink.points[0].y).toBeCloseTo(0.5, 5);
        expect(ink.points[1].x).toBeCloseTo(0.75, 5);
        expect(ink.points[1].y).toBeCloseTo(0.5, 5);
        expect(doc0.querySelector('[data-ink-id="__modu_ink_preview__"]')).toBeNull();
        expect(doc0.querySelector('[data-ink-id]')).not.toBeNull();

        // Cancelled pen strokes never commit and clear their preview.
        const beforeCancel = onAdd.mock.calls.length;
        dispatchPointer(doc0, "pointerdown", { clientX: 60, clientY: 170, pointerId: 2, button: 0 });
        dispatchPointer(doc0, "pointermove", { clientX: 120, clientY: 220, pointerId: 2, button: 0 });
        expect(doc0.querySelector('[data-ink-id="__modu_ink_preview__"]')).not.toBeNull();
        dispatchPointer(doc0, "pointercancel", { clientX: 120, clientY: 220, pointerId: 2, button: 0 });
        expect(onAdd).toHaveBeenCalledTimes(beforeCancel);
        expect(doc0.querySelector('[data-ink-id="__modu_ink_preview__"]')).toBeNull();

        // Page 2 has its own stroke; erasing page 1 removes only the page 1 stroke.
        const page2 = makePageInk("page-2-ink", 2);
        await engine.loadAnnotations([created, page2]);
        const doc1 = contents[1].doc;
        expect(doc1.querySelector('[data-ink-id="page-2-ink"]')).not.toBeNull();
        engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onAdd, onRemove });
        dispatchPointer(doc0, "pointerdown", { clientX: 100, clientY: 170, pointerId: 3, button: 0 });
        dispatchPointer(doc0, "pointerup", { clientX: 100, clientY: 170, pointerId: 3, button: 0 });
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove.mock.calls[0][0].id).toBe(created.id);
        expect(engine.getInkAnnotations().map((annotation) => annotation.id)).toEqual(["page-2-ink"]);
        expect(doc1.querySelector('[data-ink-id="page-2-ink"]')).not.toBeNull();
        expect(doc0.querySelector(`[data-ink-id="${created.id}"]`)).toBeNull();
        expect(view.search).not.toHaveBeenCalled();

        // Navigation jumps to the 1-based pageNumber's zero-based section.
        await engine.goToInkAnnotation(page2);
        expect(view.goTo).toHaveBeenLastCalledWith(1);
        expect(view.search).not.toHaveBeenCalled();
    });

    it("applies comic cursors to paged page roots, updates on tool switch, and restores originals", () => {
        const { engine, contents } = makePagedComic();
        const doc = contents[0].doc;
        doc.body.style.setProperty("cursor", "grab", "important");
        const pen = annotationToolCursorCss("pen");
        const eraser = annotationToolCursorCss("eraser");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(doc.documentElement.style.getPropertyValue("cursor")).toBe(pen);
            expect(doc.documentElement.style.getPropertyPriority("cursor")).toBe("important");
            expect(doc.body.style.getPropertyValue("cursor")).toBe(pen);
            expect(doc.body.style.getPropertyPriority("cursor")).toBe("important");

            engine.setInkDrawing({ tool: "eraser", bookId: "book-1" });
            expect(doc.documentElement.style.getPropertyValue("cursor")).toBe(eraser);
            expect(doc.body.style.getPropertyValue("cursor")).toBe(eraser);

            engine.setInkDrawing({ tool: "none" });
            expect(doc.documentElement.style.getPropertyValue("cursor")).toBe("");
            expect(doc.body.style.getPropertyValue("cursor")).toBe("grab");
            expect(doc.body.style.getPropertyPriority("cursor")).toBe("important");

            // Re-enter Pen, then tear the engine down: destroy must restore the originals.
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(doc.body.style.getPropertyValue("cursor")).toBe(pen);
        } finally {
            engine.destroy();
        }
        expect(doc.documentElement.style.getPropertyValue("cursor")).toBe("");
        expect(doc.body.style.getPropertyValue("cursor")).toBe("grab");
        expect(doc.body.style.getPropertyPriority("cursor")).toBe("important");
    });

    it("applies the active cursor to a newly loaded paged comic document and restores on teardown", () => {
        const { engine, contents } = makePagedComic();
        const pen = annotationToolCursorCss("pen");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(contents[0].doc.documentElement.style.getPropertyValue("cursor")).toBe(pen);
            const nextDoc = document.implementation.createHTMLDocument("comic-page-1-new");
            nextDoc.body.innerHTML = '<img src="blob:comic-new">';
            const nextImage = nextDoc.querySelector("img") as HTMLImageElement;
            mockRect(nextImage, { left: 10, top: 20, width: 200, height: 300 });
            mockRect(nextDoc.documentElement, { left: 0, top: 0, width: 400, height: 800 });
            contents.push({
                index: 1,
                doc: nextDoc,
                image: nextImage,
                content: { index: 1, doc: nextDoc },
            });
            (engine as unknown as { handleComicSurfaceChange(index?: number): void }).handleComicSurfaceChange(1);
            expect(nextDoc.documentElement.style.getPropertyValue("cursor")).toBe(pen);
            expect(nextDoc.body.style.getPropertyValue("cursor")).toBe(pen);
            engine.setInkDrawing({ tool: "none" });
            expect(nextDoc.documentElement.style.getPropertyValue("cursor")).toBe("");
            expect(nextDoc.body.style.getPropertyValue("cursor")).toBe("");
        } finally {
            engine.destroy();
        }
    });
});

function mockOverlayer(content: { overlayer?: any }) {
    return content.overlayer as {
        addInk: ReturnType<typeof vi.fn>;
        removeInk: ReturnType<typeof vi.fn>;
    };
}

describe("comic continuous scroll page ink", () => {
    let strip: HTMLElement & {
        shadowRoot: ShadowRoot;
        open: (book: unknown) => void;
        goTo: (target: { index: number }) => Promise<void>;
        destroy: () => void;
    };
    let book: {
        sections: Array<{ load: () => Promise<string>; unload: () => void }>;
    };

    beforeEach(() => {
        vi.stubGlobal("ResizeObserver", class {
            observe() {}
            disconnect() {}
        });
        vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
            let offset = 0;
            for (let previous = this.previousElementSibling; previous; previous = previous.previousElementSibling) {
                offset += 500;
            }
            return offset;
        });
        vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(500);
        vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(600);
        vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(1000);
        vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
            ok: true,
            text: async () => `<img src="blob:image-${url.split("-").at(-1)}">`,
        })));
        vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (this: HTMLImageElement, src: string) {
            this.setAttribute("src", src);
            Object.defineProperties(this, {
                naturalWidth: { value: 300, configurable: true },
                naturalHeight: { value: 400, configurable: true },
            });
            queueMicrotask(() => this.dispatchEvent(new Event("load")));
        });
        book = {
            sections: [0, 1].map((index) => ({
                load: vi.fn(async () => `blob:page-${index}`),
                unload: vi.fn(),
            })),
        };
        // Importing the engine module registers the custom element.
        strip = document.createElement("modu-comic-strip") as typeof strip;
        document.body.append(strip);
    });

    afterEach(() => {
        strip.destroy?.();
        strip.remove();
    });

    async function openStripWithTwoPages() {
        strip.open({ ...book, rendition: { layout: "reflowable", comicFlow: "scroll" } });
        await strip.goTo({ index: 0 });
        await tick();
        const pages = Array.from(strip.shadowRoot.querySelectorAll<HTMLElement>(".page"));
        expect(pages.length).toBe(2);
        const images = pages.map((page) => page.querySelector("img") as HTMLImageElement);
        expect(images[0]).not.toBeNull();
        expect(images[1]).not.toBeNull();
        // Keep page geometry in one continuous vertical strip.
        mockRect(pages[0], { left: 0, top: 10, width: 300, height: 400 });
        mockRect(images[0], { left: 0, top: 10, width: 300, height: 400 });
        mockRect(pages[1], { left: 0, top: 410, width: 300, height: 400 });
        mockRect(images[1], { left: 0, top: 410, width: 300, height: 400 });
        return { pages, images };
    }

    function makeScrollEngine(options: { pages: HTMLElement[]; images: HTMLImageElement[] }) {
        const engine = new FoliateEngine({});
        const view = Object.assign(new EventTarget(), {
            renderer: strip,
            resolveNavigation: vi.fn((target: unknown) => typeof target === "number" ? { index: target } : undefined),
            goTo: vi.fn(async () => undefined),
            search: vi.fn(() => {
                throw new Error("comic ink navigation must not run text search");
            }),
            addAnnotation: vi.fn(async () => undefined),
            deleteAnnotation: vi.fn(async () => undefined),
            style: { setProperty: vi.fn(), removeProperty: vi.fn() },
        });
        Object.assign(engine as object, {
            view,
            book,
            format: "cbz",
            isFixedLayoutFormat: true,
            flow: "scroll",
        });
        return { engine, view };
    }

    it("renders page ink against each scroll page image rect, redraws on resize, and stays page-isolated across modes", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const { engine } = makeScrollEngine({ pages, images });
        const page1Ink = makePageInk("scroll-1", 1);
        const page2Ink = makePageInk("scroll-2", 2, [{ x: 0.5, y: 0.25 }, { x: 0.5, y: 0.75 }]);
        await engine.loadAnnotations([page1Ink, page2Ink]);

        const path0 = pages[0].querySelector<SVGPathElement>('[data-ink-id="scroll-1"]');
        const path1 = pages[1].querySelector<SVGPathElement>('[data-ink-id="scroll-2"]');
        expect(path0).not.toBeNull();
        expect(path1).not.toBeNull();
        // Scroll overlays are local to each page box, which coincides with its image box.
        expect(path0?.getAttribute("d")).toBe("M 75 200 L 225 200");
        expect(path1?.getAttribute("d")).toBe("M 150 100 L 150 300");
        // Scroll ink stays at the un-transformed base 3 px width.
        expect(path0?.getAttribute("stroke-width")).toBe("3");
        expect(pages[0].querySelector('[data-ink-id="scroll-2"]')).toBeNull();
        expect(pages[1].querySelector('[data-ink-id="scroll-1"]')).toBeNull();

        // The same normalized stroke remains page-relative after resize.
        mockRect(pages[0], { left: 0, top: 10, width: 600, height: 800 });
        mockRect(images[0], { left: 0, top: 10, width: 600, height: 800 });
        engine.refreshInkLayout();
        expect(pages[0].querySelector('[data-ink-id="scroll-1"]')?.getAttribute("d"))
            .toBe("M 150 400 L 450 400");

        // Paged mode with the same annotation uses the paged image rect instead.
        const paged = makePagedComic();
        await paged.engine.loadAnnotations([page1Ink]);
        const pagedPath = paged.contents[0].doc.querySelector<SVGPathElement>('[data-ink-id="scroll-1"]');
        expect(pagedPath?.getAttribute("d")).toBe("M 60 170 L 160 170");
        // Paged and scroll both map the rendered path back to the same normalized page coords.
        const pagedDisplay = { x: 60, y: 170 };
        expect((pagedDisplay.x - 10) / 200).toBeCloseTo(0.25, 5);
        expect((pagedDisplay.y - 20) / 300).toBeCloseTo(0.5, 5);
        expect(comicBookForFlow({ rendition: { layout: "pre-paginated" } }, "scroll").rendition)
            .toMatchObject({ layout: "reflowable", comicFlow: "scroll" });
    });

    it("draws and cancels on the scroll page image, restores styles, and erases whole strokes", async () => {
        const { pages, images } = await openStripWithTwoPages();
        images[0].style.setProperty("touch-action", "pan-y");
        pages[0].style.setProperty("user-select", "text");
        const { engine, view } = makeScrollEngine({ pages, images });
        const onAdd = vi.fn();
        const onRemove = vi.fn();
        engine.setInkDrawing({
            tool: "pen",
            color: "green",
            widthLevel: 1,
            bookId: "book-1",
            onAdd,
            onRemove,
        });
        expect(images[0].style.getPropertyValue("touch-action")).toBe("none");
        expect(pages[0].style.getPropertyValue("user-select")).toBe("none");

        // Draw on page 2's image in window client coordinates.
        drawOn(images[1], [
            { x: 225, y: 510 }, // normalized (0.75, 0.25) on img rect (0,410,300,400)
            { x: 225, y: 610 }, // normalized (0.75, 0.5)
            { x: 225, y: 710 }, // normalized (0.75, 0.75)
        ], 1);
        expect(onAdd).toHaveBeenCalledTimes(1);
        const created = onAdd.mock.calls[0][0] as Annotation;
        expect(created).toMatchObject({
            type: "note",
            location: "ink:comic:2",
            selectedText: INK_PLACEHOLDER_TEXT,
            color: "green",
            pageNumber: 2,
        });
        const ink = created.ink as InkPagePayload;
        expect(ink.kind).toBe("page");
        expect(ink.pageNumber).toBe(2);
        expect(ink.widthLevel).toBe(1);
        expect(ink.points[0].x).toBeCloseTo(0.75, 5);
        expect(ink.points[0].y).toBeCloseTo(0.25, 5);
        expect(ink.points[ink.points.length - 1].y).toBeCloseTo(0.75, 5);
        expect(pages[1].querySelector(`[data-ink-id="${created.id}"]`)).not.toBeNull();
        expect(pages[0].querySelector(`[data-ink-id="${created.id}"]`)).toBeNull();

        // Cancel discards an unfinished stroke and removes the preview.
        dispatchPointer(images[0], "pointerdown", { clientX: 75, clientY: 210, pointerId: 2, button: 0 });
        dispatchPointer(images[0], "pointermove", { clientX: 220, clientY: 210, pointerId: 2, button: 0 });
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).not.toBeNull();
        dispatchPointer(images[0], "pointercancel", { clientX: 220, clientY: 210, pointerId: 2, button: 0 });
        expect(onAdd).toHaveBeenCalledTimes(1);
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).toBeNull();

        // Eraser drags hit-test the display polyline and remove the whole stroke.
        engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onAdd, onRemove });
        dispatchPointer(images[1], "pointerdown", { clientX: 225, clientY: 600, pointerId: 3, button: 0 });
        dispatchPointer(images[1], "pointermove", { clientX: 225, clientY: 640, pointerId: 3, button: 0 });
        dispatchPointer(images[1], "pointerup", { clientX: 225, clientY: 640, pointerId: 3, button: 0 });
        expect(onRemove).toHaveBeenCalledTimes(1);
        expect(onRemove.mock.calls[0][0].id).toBe(created.id);
        expect(engine.getInkAnnotations()).toEqual([]);
        expect(pages[1].querySelector(`[data-ink-id="${created.id}"]`)).toBeNull();
        expect(onAdd).toHaveBeenCalledTimes(1);

        // Navigation resolves the persisted 1-based page to its zero-based section.
        await engine.goToInkAnnotation(makePageInk("nav", 2));
        expect(view.goTo).toHaveBeenLastCalledWith(1);
        expect(view.search).not.toHaveBeenCalled();

        // Leaving drawing mode restores the original inline styles.
        engine.setInkDrawing({ tool: "none" });
        expect(images[0].style.getPropertyValue("touch-action")).toBe("pan-y");
        expect(pages[0].style.getPropertyValue("user-select")).toBe("text");
    });

    it("keeps the previous page ink visible when the scroll renderer swaps a page image in place", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const { engine } = makeScrollEngine({ pages, images });
        await engine.loadAnnotations([makePageInk("swap-1", 1)]);
        expect(pages[0].querySelector('[data-ink-id="swap-1"]')).not.toBeNull();
        // Simulate ComicStrip.loadPage replacing page children (removing the overlay).
        pages[0].replaceChildren(images[0]);
        expect(pages[0].querySelector('[data-ink-id="swap-1"]')).toBeNull();
        // The renderer's load event refreshes surfaces and re-attaches/redraws ink.
        strip.dispatchEvent(new CustomEvent("load", { detail: { index: 0, image: images[0] } }));
        expect(pages[0].querySelector('[data-ink-id="swap-1"]')).not.toBeNull();
        await nextFrame();
    });

    it("prunes detached page images, styles, and overlays on eviction and recreates them on reload", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const { engine } = makeScrollEngine({ pages, images });
        const oldImage = images[0];
        oldImage.style.setProperty("touch-action", "pan-y");
        await engine.loadAnnotations([
            makePageInk("evict-1", 1),
            makePageInk("evict-keep", 1, [{ x: 0.4, y: 0.5 }, { x: 0.6, y: 0.5 }]),
            makePageInk("evict-2", 2),
        ]);
        engine.setInkDrawing({
            tool: "pen",
            color: "blue",
            widthLevel: 2,
            bookId: "book-1",
            onAdd: vi.fn(),
            onRemove: vi.fn(),
        });
        expect(oldImage.style.getPropertyValue("touch-action")).toBe("none");
        const oldOverlay = pages[0].querySelector("[data-ink-layer]")?.closest("svg") as SVGSVGElement;
        expect(oldOverlay).not.toBeNull();
        const overlays = (engine as unknown as { pageComicOverlays: Map<HTMLElement, unknown> }).pageComicOverlays;
        expect(overlays.size).toBe(2);

        // Evict page 1: ComicStrip removes the image and clears page children.
        oldImage.remove();
        pages[0].replaceChildren();
        strip.dispatchEvent(new CustomEvent("unload", { detail: { index: 0 } }));
        expect(oldImage.style.getPropertyValue("touch-action")).toBe("pan-y");
        expect(oldOverlay.parentNode).toBeNull();
        expect(pages[0].querySelector("[data-ink-layer]")).toBeNull();
        expect(overlays.size).toBe(1);
        expect(overlays.has(pages[0])).toBe(false);

        // Removing an annotation while the page is unloaded leaves no stale path.
        await engine.removeInkAnnotation("evict-1");

        // Reload a fresh image and announce it; a fresh overlay renders only
        // the remaining page annotation and re-applies drawing styles.
        const newImage = document.createElement("img");
        newImage.alt = "Comic page 1";
        mockRect(newImage, { left: 0, top: 10, width: 300, height: 400 });
        pages[0].appendChild(newImage);
        strip.dispatchEvent(new CustomEvent("load", { detail: { index: 0, image: newImage } }));
        expect(newImage.style.getPropertyValue("touch-action")).toBe("none");
        expect(pages[0].querySelector('[data-ink-id="evict-1"]')).toBeNull();
        expect(pages[0].querySelector('[data-ink-id="evict-keep"]')).not.toBeNull();
        expect(pages[1].querySelector('[data-ink-id="evict-2"]')).not.toBeNull();
        expect(overlays.size).toBe(2);
        expect(pages[0].querySelectorAll("[data-ink-layer]").length).toBe(1);
        // The previous detached image is not retained in the style snapshot map.
        const interaction = (engine as unknown as {
            inkInteraction: { comicScopeSessions: Map<EventTarget, { styles: Map<Element, unknown> }> };
        }).inkInteraction;
        const shadowRoot = strip.shadowRoot;
        const styleKeys = Array.from(interaction.comicScopeSessions.get(shadowRoot)!.styles.keys());
        expect(styleKeys.includes(oldImage)).toBe(false);
        expect(styleKeys.includes(newImage)).toBe(true);
    });

    it("redraws page ink across an actual ComicFlowController paged to scroll and back switch", async () => {
        const { pages } = await openStripWithTwoPages();
        const pagedDoc = document.implementation.createHTMLDocument("paged-mode");
        pagedDoc.body.innerHTML = '<img src="blob:paged">';
        const pagedImage = pagedDoc.querySelector("img")!;
        mockRect(pagedImage, { left: 10, top: 20, width: 200, height: 300 });
        mockRect(pagedDoc.documentElement, { left: 0, top: 0, width: 400, height: 800 });
        const pagedRenderer = Object.assign(new EventTarget(), {
            getContents: () => [{ index: 0, doc: pagedDoc }],
            setStyles: vi.fn(),
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
            render: vi.fn(),
        });
        const stripView = strip as unknown as {
            isFixedLayout?: boolean;
            goTo: (target: { index: number }) => Promise<void>;
        };
        let currentRenderer: any = pagedRenderer;
        const view = Object.assign(new EventTarget(), {
            isFixedLayout: true,
            style: { setProperty: vi.fn(), removeProperty: vi.fn() },
            resolveNavigation: vi.fn((target: unknown) => typeof target === "number" ? { index: target } : undefined),
            search: vi.fn(() => {
                throw new Error("mode switch ink must not run text search");
            }),
            addAnnotation: vi.fn(async () => undefined),
            deleteAnnotation: vi.fn(async () => undefined),
            goTo: vi.fn(async (target: any) => {
                const index = typeof target === "number"
                    ? target
                    : typeof target?.index === "number" ? target.index : 0;
                if (currentRenderer === strip) {
                    await (currentRenderer as typeof stripView).goTo({ index });
                }
                return { index };
            }),
            close: vi.fn(() => undefined),
            open: vi.fn(async (nextBook: any) => {
                const reflowable = nextBook?.rendition?.layout === "reflowable";
                currentRenderer = reflowable ? strip : pagedRenderer;
                view.isFixedLayout = !reflowable;
            }),
        });
        Object.defineProperty(view, "renderer", { get: () => currentRenderer });
        const engine = new FoliateEngine({});
        const book = {
            rendition: { layout: "pre-paginated", spread: "none" },
            sections: [{ id: "p0" }, { id: "p1" }],
        };
        Object.assign(engine as object, {
            view,
            book,
            format: "cbz",
            isFixedLayoutFormat: true,
            flow: "paged",
            zoom_level: 1,
        });
        await engine.loadAnnotations([makePageInk("mode-ink", 1)]);
        expect(pagedDoc.querySelector('[data-ink-id="mode-ink"]')?.getAttribute("d"))
            .toBe("M 60 170 L 160 170");

        const settle = async () => {
            for (let index = 0; index < 4; index += 1) {
                await nextFrame();
                await tick();
            }
        };
        engine.setFlow("scroll");
        await settle();
        expect(view.isFixedLayout).toBe(false);
        expect(pages[0].querySelector('[data-ink-id="mode-ink"]')?.getAttribute("d"))
            .toBe("M 75 200 L 225 200");
        expect(pagedDoc.querySelector('[data-ink-id="mode-ink"]')?.getAttribute("d"))
            .toBe("M 60 170 L 160 170");

        engine.setFlow("paged");
        await settle();
        expect(view.isFixedLayout).toBe(true);
        expect(pagedDoc.querySelector('[data-ink-id="mode-ink"]')?.getAttribute("d"))
            .toBe("M 60 170 L 160 170");
        // The previous scroll overlays are disposed when paged mode replaces
        // the scroll renderer.
        expect(pages[0].querySelector('[data-ink-id="mode-ink"]')).toBeNull();
    });

    it("ignores pointer-down outside the loaded image, cancels active strokes on palm/secondary pointers, cancels on lost capture, and keeps the eraser on its page", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const { engine } = makeScrollEngine({ pages, images });
        await engine.loadAnnotations([
            makePageInk("page-1-stroke", 1),
            makePageInk("page-2-stroke", 2),
        ]);
        const onAdd = vi.fn();
        const onRemove = vi.fn();
        engine.setInkDrawing({
            tool: "pen",
            color: "blue",
            widthLevel: 2,
            bookId: "book-1",
            onAdd,
            onRemove,
        });

        // Outside the sole image rect (page 1 spans y 10..410) must not start.
        dispatchPointer(images[0], "pointerdown", { clientX: 75, clientY: 500, pointerId: 1, button: 0 });
        dispatchPointer(images[0], "pointermove", { clientX: 225, clientY: 500, pointerId: 1, button: 0 });
        dispatchPointer(images[0], "pointerup", { clientX: 225, clientY: 500, pointerId: 1, button: 0 });
        expect(onAdd).not.toHaveBeenCalled();
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).toBeNull();

        // Losing pointer capture discards the unfinished stroke.
        dispatchPointer(images[0], "pointerdown", { clientX: 75, clientY: 210, pointerId: 2, button: 0 });
        dispatchPointer(images[0], "pointermove", { clientX: 200, clientY: 210, pointerId: 2, button: 0 });
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).not.toBeNull();
        const lost = new Event("lostpointercapture", { bubbles: true, composed: true });
        Object.defineProperty(lost, "pointerId", { value: 2 });
        images[0].dispatchEvent(lost);
        expect(onAdd).not.toHaveBeenCalled();
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).toBeNull();

        // A non-primary (palm) pointer cancels the active primary pen stroke
        // and is not stopped so the paginator can own the following gesture.
        dispatchPointer(images[0], "pointerdown", { clientX: 75, clientY: 210, pointerId: 3, button: 0 });
        dispatchPointer(images[0], "pointermove", { clientX: 180, clientY: 210, pointerId: 3, button: 0 });
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).not.toBeNull();
        const palm = dispatchPointer(images[0], "pointerdown", {
            clientX: 280,
            clientY: 300,
            pointerId: 4,
            button: 0,
            isPrimary: false,
        });
        expect(palm.defaultPrevented).toBe(false);
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).toBeNull();
        expect(onAdd).not.toHaveBeenCalled();
        dispatchPointer(images[0], "pointermove", { clientX: 220, clientY: 210, pointerId: 3, button: 0 });
        dispatchPointer(images[0], "pointerup", { clientX: 220, clientY: 210, pointerId: 3, button: 0 });
        expect(onAdd).not.toHaveBeenCalled();
        expect(engine.getInkAnnotations().map((annotation) => annotation.id).sort())
            .toEqual(["page-1-stroke", "page-2-stroke"]);

        // A fresh single-pointer stroke still commits normally.
        dispatchPointer(images[0], "pointerdown", { clientX: 75, clientY: 210, pointerId: 5, button: 0 });
        dispatchPointer(images[0], "pointermove", { clientX: 220, clientY: 210, pointerId: 5, button: 0 });
        dispatchPointer(images[0], "pointerup", { clientX: 220, clientY: 210, pointerId: 5, button: 0 });
        expect(onAdd).toHaveBeenCalledTimes(1);
        const freshStroke = onAdd.mock.calls[0][0] as Annotation;
        expect((freshStroke.ink as InkPagePayload).points[0].x).toBeCloseTo(0.25, 5);
        expect((freshStroke.ink as InkPagePayload).points.at(-1)!.x).toBeCloseTo(220 / 300, 5);
        expect(pages[0].querySelector('[data-ink-id="__modu_ink_preview__"]')).toBeNull();
        expect(pages[0].querySelector(`[data-ink-id="${freshStroke.id}"]`)).not.toBeNull();

        // Eraser drag beginning on page 1 cannot remove page 2's stroke even if
        // the pointer coordinates travel across page 2's geometry.
        engine.setInkDrawing({ tool: "eraser", bookId: "book-1", onAdd, onRemove });
        dispatchPointer(images[0], "pointerdown", { clientX: 290, clientY: 395, pointerId: 6, button: 0 });
        dispatchPointer(images[0], "pointermove", { clientX: 225, clientY: 610, pointerId: 6, button: 0 });
        dispatchPointer(images[0], "pointerup", { clientX: 225, clientY: 610, pointerId: 6, button: 0 });
        expect(onRemove).not.toHaveBeenCalled();
        expect(engine.getInkAnnotations().map((annotation) => annotation.id).sort())
            .toEqual(["page-1-stroke", "page-2-stroke", freshStroke.id].sort());
        expect(pages[1].querySelector('[data-ink-id="page-2-stroke"]')).not.toBeNull();
    });

    it("applies scroll comic cursors only to page/image surfaces and keeps the strip scroller clean", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const scroller = strip.shadowRoot.querySelector<HTMLElement>(".strip")!;
        images[0].style.setProperty("cursor", "zoom-in", "important");
        pages[0].style.setProperty("cursor", "default");
        const { engine } = makeScrollEngine({ pages, images });
        const pen = annotationToolCursorCss("pen");
        const eraser = annotationToolCursorCss("eraser");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(pages[0].style.getPropertyValue("cursor")).toBe(pen);
            expect(images[0].style.getPropertyValue("cursor")).toBe(pen);
            expect(pages[1].style.getPropertyValue("cursor")).toBe(pen);
            expect(images[1].style.getPropertyValue("cursor")).toBe(pen);
            expect(scroller.style.getPropertyValue("cursor")).toBe("");

            engine.setInkDrawing({ tool: "eraser", bookId: "book-1" });
            expect(pages[0].style.getPropertyValue("cursor")).toBe(eraser);
            expect(images[0].style.getPropertyValue("cursor")).toBe(eraser);
            expect(scroller.style.getPropertyValue("cursor")).toBe("");

            engine.setInkDrawing({ tool: "none" });
            expect(images[0].style.getPropertyValue("cursor")).toBe("zoom-in");
            expect(images[0].style.getPropertyPriority("cursor")).toBe("important");
            expect(pages[0].style.getPropertyValue("cursor")).toBe("default");
            expect(pages[1].style.getPropertyValue("cursor")).toBe("");
            expect(images[1].style.getPropertyValue("cursor")).toBe("");
            expect(scroller.style.getPropertyValue("cursor")).toBe("");
            const shadowStyle = strip.shadowRoot.querySelector("style")?.textContent ?? "";
            expect(shadowStyle).toMatch(/\.page button\s*\{[^}]*cursor:\s*pointer/);
        } finally {
            engine.destroy();
        }
    });

    it("prunes evicted scroll cursors, reapplies on reload, and restores on destroy", async () => {
        const { pages, images } = await openStripWithTwoPages();
        const { engine } = makeScrollEngine({ pages, images });
        const oldImage = images[0];
        const pen = annotationToolCursorCss("pen");
        try {
            engine.setInkDrawing({ tool: "pen", bookId: "book-1" });
            expect(oldImage.style.getPropertyValue("cursor")).toBe(pen);
            expect(pages[0].style.getPropertyValue("cursor")).toBe(pen);

            oldImage.remove();
            pages[0].replaceChildren();
            strip.dispatchEvent(new CustomEvent("unload", { detail: { index: 0 } }));
            expect(oldImage.style.getPropertyValue("cursor")).toBe("");
            expect(pages[0].style.getPropertyValue("cursor")).toBe("");
            const interaction = (engine as unknown as {
                inkInteraction: { comicScopeSessions: Map<EventTarget, { cursors: Map<Element, unknown> }> };
            }).inkInteraction;
            const cursorKeys = Array.from(interaction.comicScopeSessions.get(strip.shadowRoot)!.cursors.keys());
            expect(cursorKeys.includes(oldImage)).toBe(false);

            const newImage = document.createElement("img");
            newImage.alt = "Comic page 1 reloaded";
            mockRect(newImage, { left: 0, top: 10, width: 300, height: 400 });
            pages[0].appendChild(newImage);
            strip.dispatchEvent(new CustomEvent("load", { detail: { index: 0, image: newImage } }));
            expect(newImage.style.getPropertyValue("cursor")).toBe(pen);
            expect(pages[0].style.getPropertyValue("cursor")).toBe(pen);
            expect(cursorKeys.includes(newImage)).toBe(false); // cursorKeys was captured before reload
            const reloadedKeys = Array.from(interaction.comicScopeSessions.get(strip.shadowRoot)!.cursors.keys());
            expect(reloadedKeys.includes(newImage)).toBe(true);
        } finally {
            engine.destroy();
        }
        expect(pages[0].style.getPropertyValue("cursor")).toBe("");
    });
});

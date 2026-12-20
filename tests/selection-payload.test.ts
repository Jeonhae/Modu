// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
    MAX_SELECTION_BUBBLE_CHARS,
    createReaderTextSelection,
    isSelectionWithinBubbleLimit,
} from "../src/features/reader/lib/selection-payload";

const rect = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;

function iframeRange(rects: DOMRect[], bounds = rects[0] ?? rect(0, 0, 0, 0)): Range {
    const doc = document.implementation.createHTMLDocument("section");
    const frame = { getBoundingClientRect: () => new DOMRect(100, 50, 400, 600) };
    Object.defineProperty(doc, "defaultView", {
        configurable: true,
        value: { frameElement: frame },
    });
    return {
        startContainer: { ownerDocument: doc },
        getClientRects: () => rects,
        getBoundingClientRect: () => bounds,
    } as unknown as Range;
}

function withWindowSize(width: number, height: number): () => void {
    const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const heightDescriptor = Object.getOwnPropertyDescriptor(window, "innerHeight");
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: height });
    return () => {
        if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
        else delete (window as unknown as Record<string, unknown>).innerWidth;
        if (heightDescriptor) Object.defineProperty(window, "innerHeight", heightDescriptor);
        else delete (window as unknown as Record<string, unknown>).innerHeight;
    };
}

describe("selection payload", () => {
    it("snapshots iframe range coordinates with frame origin and view scale", () => {
        const range = iframeRange([rect(10, 20, 30, 10), rect(0, 0, 0, 0)]);

        const payload = createReaderTextSelection({ sectionIndex: 0,
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "  hello  ",
            anchor: range,
            viewScale: 2,
            viewport: { width: 800, height: 600 },
        });

        expect(payload).toMatchObject({
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "hello",
            position: { x: 150, y: 90, height: 24 },
            frameOrigin: { left: 100, top: 50 },
            viewScale: 2,
        });
    });

    it("normalizes invalid view scales to 1 while preserving the frame origin", () => {
        const range = iframeRange([rect(10, 20, 30, 10)]);
        const scales: Array<number | undefined> = [0, -2, Number.NaN, Number.POSITIVE_INFINITY, undefined];

        for (const viewScale of scales) {
            const payload = createReaderTextSelection({ sectionIndex: 0,
                cfi: "cfi",
                text: "hello",
                anchor: range,
                viewScale,
                viewport: { width: 800, height: 600 },
            });

            expect(payload?.viewScale).toBe(1);
            expect(payload?.frameOrigin).toEqual({ left: 100, top: 50 });
            expect(payload?.position).toEqual({ x: 125, y: 70, height: 24 });
        }
    });

    it("uses event coordinates for a mouse anchor and rejects empty selections", () => {
        const payload = createReaderTextSelection({ sectionIndex: 0,
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "hello",
            anchor: new MouseEvent("click", { clientX: 12, clientY: 34 }),
            viewScale: 1.5,
            viewport: { width: 800, height: 600 },
        });
        expect(payload?.position).toEqual({ x: 12, y: 34 });
        expect(payload?.frameOrigin).toEqual({ left: 0, top: 0 });
        expect(payload?.viewScale).toBe(1.5);

        expect(createReaderTextSelection({ sectionIndex: 0, cfi: "cfi", text: "   ", anchor: undefined })).toBeNull();
        expect(createReaderTextSelection({ sectionIndex: 0, cfi: "", text: "hello", anchor: undefined })).toBeNull();
    });

    it("allows empty text only when activating an annotation by id", () => {
        const activation = createReaderTextSelection({ sectionIndex: 0,
            cfi: "epubcfi(/6/2!/4/2)",
            text: "   ",
            annotationId: "a1",
            viewport: { width: 800, height: 600 },
        });
        expect(activation).toMatchObject({
            cfi: "epubcfi(/6/2!/4/2)",
            text: "",
            annotationId: "a1",
        });
        expect(createReaderTextSelection({ sectionIndex: 0,
            cfi: "epubcfi(/6/2!/4/2)",
            text: "",
            annotationId: undefined,
            viewport: { width: 800, height: 600 },
        })).toBeNull();
        expect(createReaderTextSelection({ sectionIndex: 0,
            cfi: "",
            text: "",
            annotationId: "a1",
        })).toBeNull();
    });

    it("falls back to the viewport center without an anchor", () => {
        const payload = createReaderTextSelection({ sectionIndex: 0,
            cfi: "cfi",
            text: "hello",
            viewport: { width: 800, height: 600 },
        });
        expect(payload?.position).toEqual({ x: 400, y: 200 });
    });

    it("clamps a range entirely outside the viewport into view", () => {
        const range = {
            startContainer: { ownerDocument: document },
            getClientRects: () => [rect(900, 700, 20, 10)],
            getBoundingClientRect: () => rect(900, 700, 20, 10),
        } as unknown as Range;

        const payload = createReaderTextSelection({ sectionIndex: 0,
            cfi: "cfi",
            text: "hello",
            anchor: range,
            viewport: { width: 800, height: 600 },
        });

        expect(payload?.position).toEqual({ x: 799.5, y: 599, height: 24 });
    });

    it("falls back to the center when every range rect has zero size", () => {
        const range = {
            startContainer: { ownerDocument: document },
            getClientRects: () => [rect(0, 0, 0, 0), rect(0, 0, 0, 0)],
            getBoundingClientRect: () => rect(0, 0, 0, 0),
        } as unknown as Range;

        const payload = createReaderTextSelection({ sectionIndex: 0,
            cfi: "cfi",
            text: "hello",
            anchor: range,
            viewport: { width: 800, height: 600 },
        });

        expect(payload?.position).toEqual({ x: 400, y: 200 });
    });

    it("uses the bounding rect when the range has no getClientRects", () => {
        const range = {
            startContainer: { ownerDocument: document },
            getBoundingClientRect: () => rect(20, 30, 40, 10),
        } as unknown as Range;

        const payload = createReaderTextSelection({ sectionIndex: 0,
            cfi: "cfi",
            text: "hello",
            anchor: range,
            viewport: { width: 800, height: 600 },
        });

        expect(payload?.position).toEqual({ x: 40, y: 30, height: 24 });
    });

    it("uses the live window viewport when no viewport is supplied", () => {
        const restore = withWindowSize(1000, 700);
        try {
            const payload = createReaderTextSelection({ sectionIndex: 0,
                cfi: "cfi",
                text: "hello",
            });
            expect(payload?.position).toEqual({ x: 500, y: 700 / 3 });
        } finally {
            restore();
        }
    });

    it("sanitizes non-finite viewports and mouse coordinates to the window center", () => {
        const restore = withWindowSize(1000, 700);
        try {
            for (const viewport of [
                { width: Number.NaN, height: Number.NaN },
                { width: Number.POSITIVE_INFINITY, height: Number.POSITIVE_INFINITY },
                { width: 0, height: -10 },
            ]) {
                const payload = createReaderTextSelection({ sectionIndex: 0,
                    cfi: "cfi",
                    text: "hello",
                    viewport,
                });
                expect(payload?.position).toEqual({ x: 500, y: 700 / 3 });
            }

            for (const anchor of [
                { clientX: Number.NaN, clientY: 10 },
                { clientX: 10, clientY: Number.POSITIVE_INFINITY },
                { clientX: Number.NEGATIVE_INFINITY, clientY: Number.NaN },
            ]) {
                const payload = createReaderTextSelection({ sectionIndex: 0,
                    cfi: "cfi",
                    text: "hello",
                    anchor: anchor as unknown as MouseEvent,
                    viewport: { width: 800, height: 600 },
                });
                expect(payload?.position).toEqual({ x: 400, y: 200 });
            }
        } finally {
            restore();
        }
    });

    it("applies the 2000-character cap only to the ordinary selection bubble", () => {
        expect(isSelectionWithinBubbleLimit("x".repeat(MAX_SELECTION_BUBBLE_CHARS))).toBe(true);
        expect(isSelectionWithinBubbleLimit(" " + "x".repeat(MAX_SELECTION_BUBBLE_CHARS) + " ")).toBe(true);
        expect(isSelectionWithinBubbleLimit("x".repeat(MAX_SELECTION_BUBBLE_CHARS + 1))).toBe(false);
        expect(isSelectionWithinBubbleLimit("")).toBe(true);
        expect(isSelectionWithinBubbleLimit("   \n\t ")).toBe(true);
    });
});

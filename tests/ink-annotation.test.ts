import { describe, expect, it } from "vitest";
import {
  INK_DEFAULT_COLOR,
  INK_DEFAULT_WIDTH,
  getInkColor,
  getInkWidthLevel,
  isInkAnnotation,
  isSupportedInkPayload,
  isTextAnnotation,
} from "../src/core/lib/ink-annotation";
import { AnnotationSchema, validateSyncDomain } from "../src/core/lib/sync-schemas";

const reflowInk = {
  version: 1 as const,
  kind: "reflow" as const,
  color: "blue" as const,
  widthLevel: 2 as const,
  sectionIndex: 3,
  points: [{ kind: "text" as const, cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dx: 1.5, dy: -0.5 }],
};

const pageInk = {
  version: 1 as const,
  kind: "page" as const,
  color: "red" as const,
  widthLevel: 1 as const,
  pageNumber: 4,
  points: [{ x: 1, y: 2 }],
};

const reflow = (overrides: Record<string, unknown> = {}) => ({
  ...reflowInk,
  ...overrides,
});

describe("ink annotation model", () => {
  it("defaults to blue/medium and recognizes new and legacy PDF ink", () => {
    expect(INK_DEFAULT_COLOR).toBe("blue");
    expect(INK_DEFAULT_WIDTH).toBe(2);
    expect(isInkAnnotation({ ink: reflowInk })).toBe(true);
    expect(isInkAnnotation({ pdfAnnotationType: "drawing", drawingData: "[{\"x\":1,\"y\":2}]" })).toBe(true);
    expect(isInkAnnotation({ type: "note", selectedText: "text" })).toBe(false);
  });

  it("classifies legacy PDF drawings without drawingData as ink", () => {
    const missingData = { type: "note" as const, pdfAnnotationType: "drawing" as const };
    expect(isInkAnnotation(missingData)).toBe(true);
    expect(isTextAnnotation({ ...missingData, location: "1" })).toBe(false);
    expect(getInkColor(missingData)).toBe("blue");
    expect(getInkWidthLevel(missingData)).toBe(2);

    const malformedData = { type: "note" as const, pdfAnnotationType: "drawing" as const, drawingData: "not-json" };
    expect(isInkAnnotation(malformedData)).toBe(true);
    expect(isTextAnnotation({ ...malformedData, location: "1" })).toBe(false);
  });

  it("distinguishes text annotations from ink", () => {
    expect(isTextAnnotation({ type: "highlight", location: "cfi" })).toBe(true);
    expect(isTextAnnotation({ type: "note", location: "cfi", ink: reflowInk })).toBe(false);
    expect(isTextAnnotation({ type: "bookmark", location: "cfi" })).toBe(false);
  });

  it("preserves unknown ink payload versions through Zod validation", () => {
    const record = {
      id: "a1", bookId: "b1", type: "note", location: "epubcfi(/6/2)",
      createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z",
      baseUpdatedAt: "2026-12-15T00:00:00.000Z",
      ink: { version: 99, futureField: true },
    };
    expect(AnnotationSchema.parse(record).ink).toEqual({ version: 99, futureField: true });
    const validated = validateSyncDomain("annotations", JSON.stringify([record])) as Array<Record<string, unknown>>;
    expect(validated[0].ink).toEqual({ version: 99, futureField: true });
    expect(isSupportedInkPayload({ version: 99 })).toBe(false);
    expect(isSupportedInkPayload(reflowInk)).toBe(true);
    expect(isSupportedInkPayload(pageInk)).toBe(true);
  });

  it("rejects malformed reflow points and indices", () => {
    expect(isSupportedInkPayload(reflow({ points: [null] }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ points: [{}] }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ points: [{ kind: "text", dx: 1, dy: 2 }] }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ points: [{ kind: "unknown", dx: 1, dy: 2 }] }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ points: [{ kind: "block", locator: "p1", dx: NaN, dy: 0 }] }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ points: [{ kind: "section", fx: Infinity, fy: 0 }] }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ points: [{ kind: "block", locator: "p1", dx: 0, dy: 0 }] }))).toBe(true);
    expect(isSupportedInkPayload(reflow({ points: [{ kind: "section", fx: 0.5, fy: 0.5 }] }))).toBe(true);
    expect(isSupportedInkPayload(reflow({ sectionIndex: -1 }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ sectionIndex: 1.5 }))).toBe(false);
    expect(isSupportedInkPayload(reflow({ sectionIndex: NaN }))).toBe(false);
  });

  it("rejects malformed page payloads", () => {
    expect(isSupportedInkPayload({ ...pageInk, pageNumber: NaN })).toBe(false);
    expect(isSupportedInkPayload({ ...pageInk, pageNumber: Infinity })).toBe(false);
    expect(isSupportedInkPayload({ ...pageInk, pageNumber: 0 })).toBe(false);
    expect(isSupportedInkPayload({ ...pageInk, pageNumber: 1.5 })).toBe(false);
    expect(isSupportedInkPayload({ ...pageInk, points: [{ x: NaN, y: 0 }] })).toBe(false);
    expect(isSupportedInkPayload({ ...pageInk, points: [{ x: 0, y: Infinity }] })).toBe(false);
    expect(isSupportedInkPayload({ ...pageInk, points: [null] })).toBe(false);
    expect(isSupportedInkPayload({ ...pageInk, points: [{}] })).toBe(false);
  });

  it("reads ink style and excludes malformed legacy data gracefully", () => {
    expect(getInkColor({ ink: reflowInk })).toBe("blue");
    expect(getInkWidthLevel({ ink: reflowInk })).toBe(2);
    expect(getInkColor({ ink: { version: 1, kind: "reflow" } } as never)).toBe("blue");
    expect(getInkColor({ pdfAnnotationType: "drawing", color: "red" })).toBe("red");
    expect(getInkWidthLevel({ pdfAnnotationType: "drawing", strokeWidth: 4 })).toBe(3);
  });

  it("accepts v2 reflow anchors and keeps v1/unknown behavior", async () => {
    const { isSupportedInkPayload: supported } = await import("../src/core/lib/ink-annotation");
    const v2 = {
      version: 2 as const,
      kind: "reflow" as const,
      color: "blue" as const,
      widthLevel: 2 as const,
      sectionIndex: 1,
      points: [
        { kind: "text" as const, cfi: "cfi-t", dxEm: 0.5, dyEm: -0.25 },
        { kind: "block" as const, locator: "block-1", dxEm: 1.25, dyEm: 0.5 },
        { kind: "box" as const, locator: "media-1", fx: -0.1, fy: 1.2 },
        { kind: "section" as const, fx: 1.3, fy: -0.2 },
      ],
    };
    expect(supported(v2)).toBe(true);
    expect(supported({ ...v2, points: [{ kind: "text", cfi: "c", dxEm: 1 }] })).toBe(false);
    expect(supported({ ...v2, kind: "page", pageNumber: 1 })).toBe(false);
    expect(supported({ ...v2, version: 3 })).toBe(false);
    expect(supported({ ...reflowInk, points: [{ kind: "box", locator: "m", fx: Infinity, fy: 0 }] })).toBe(false);
    expect(supported({ ...reflowInk, points: [{ kind: "section", fx: 1.3, fy: 0.2 }] })).toBe(true);
  });
});

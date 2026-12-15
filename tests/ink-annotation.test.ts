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

describe("ink annotation model", () => {
  it("defaults to blue/medium and recognizes new and legacy PDF ink", () => {
    expect(INK_DEFAULT_COLOR).toBe("blue");
    expect(INK_DEFAULT_WIDTH).toBe(2);
    expect(isInkAnnotation({ ink: reflowInk })).toBe(true);
    expect(isInkAnnotation({ pdfAnnotationType: "drawing", drawingData: "[{\"x\":1,\"y\":2}]" })).toBe(true);
    expect(isInkAnnotation({ type: "note", selectedText: "text" } as never)).toBe(false);
  });

  it("distinguishes text annotations from ink", () => {
    expect(isTextAnnotation({ type: "highlight", location: "cfi" } as never)).toBe(true);
    expect(isTextAnnotation({ type: "note", location: "cfi", ink: reflowInk } as never)).toBe(false);
    expect(isTextAnnotation({ type: "bookmark", location: "cfi" } as never)).toBe(false);
  });

  it("preserves unknown/malformed ink payloads through Zod validation", () => {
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
  });

  it("reads ink style and excludes malformed legacy data gracefully", () => {
    expect(getInkColor({ ink: reflowInk } as never)).toBe("blue");
    expect(getInkWidthLevel({ ink: reflowInk } as never)).toBe(2);
    expect(getInkColor({ pdfAnnotationType: "drawing", color: "red" } as never)).toBe("red");
    expect(getInkWidthLevel({ pdfAnnotationType: "drawing", strokeWidth: 4 } as never)).toBe(3);
  });
});

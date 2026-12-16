import { describe, expect, it } from "vitest";
import { getInkLocationTarget } from "../src/core/lib/ink-navigation";

const base = {
  id: "i1",
  bookId: "b1",
  type: "note",
  location: "pdf:page:3",
  createdAt: new Date(),
  updatedAt: new Date(),
} as const;

const pageInk = {
  version: 1 as const,
  kind: "page" as const,
  color: "blue" as const,
  widthLevel: 2 as const,
  pageNumber: 3,
  points: [{ x: 1, y: 2 }],
};

const reflowInk = {
  version: 1 as const,
  kind: "reflow" as const,
  color: "blue" as const,
  widthLevel: 2 as const,
  sectionIndex: 0,
  points: [{ kind: "text" as const, cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dx: 0, dy: 0 }],
};

describe("dedicated ink navigation", () => {
  it("uses PDF pageNumber for page ink", () => {
    const ann = { ...base, ink: pageInk };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "page", pageNumber: 3 });
  });

  it("uses PDF pageNumber for comic page ink", () => {
    const ann = { ...base, location: "comic:page:7", ink: { ...pageInk, pageNumber: 7 } };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "page", pageNumber: 7 });
  });

  it("uses first text anchor CFI for reflow ink", () => {
    const ann = {
      ...base,
      location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
      ink: reflowInk,
    };
    expect(getInkLocationTarget(ann as never)).toEqual({
      kind: "cfi",
      cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
    });
  });

  it("uses the first reflow point even when later points differ", () => {
    const ann = {
      ...base,
      location: "epubcfi(/6/2)",
      ink: {
        ...reflowInk,
        points: [
          { kind: "text", cfi: "epubcfi(/6/4!/4/2,/1:0,/1:2)", dx: 0, dy: 0 },
          { kind: "text", cfi: "epubcfi(/6/6!/4/2,/1:0,/1:2)", dx: 1, dy: 1 },
        ],
      },
    };
    expect(getInkLocationTarget(ann as never)).toEqual({
      kind: "cfi",
      cfi: "epubcfi(/6/4!/4/2,/1:0,/1:2)",
    });
  });

  it("uses first block anchor locator for reflow ink", () => {
    const ann = {
      ...base,
      ink: {
        ...reflowInk,
        points: [{ kind: "block", locator: "block-4", dx: 0, dy: 0 }],
      },
    };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "cfi", cfi: "block-4" });
  });

  it("falls back to the reflow section when the first point is a section", () => {
    const ann = {
      ...base,
      ink: {
        ...reflowInk,
        sectionIndex: 5,
        points: [
          { kind: "section", fx: 0.5, fy: 0.5 },
          { kind: "text", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dx: 0, dy: 0 },
        ],
      },
    };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "section", sectionIndex: 5 });
  });

  it("falls back to the reflow section when points are empty", () => {
    const ann = {
      ...base,
      ink: { ...reflowInk, sectionIndex: 2, points: [] },
    };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "section", sectionIndex: 2 });
  });

  it("maps legacy PDF drawings with pageNumber to page", () => {
    const ann = { ...base, pdfAnnotationType: "drawing", pageNumber: 4, drawingData: "[]" };
    expect(getInkLocationTarget(ann as never)).toEqual({ kind: "page", pageNumber: 4 });
  });

  it("returns unknown for legacy PDF drawings without a usable pageNumber", () => {
    expect(
      getInkLocationTarget({ ...base, location: "1", pdfAnnotationType: "drawing" } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({ ...base, location: "1", pdfAnnotationType: "drawing", pageNumber: 0 } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({ ...base, location: "1", pdfAnnotationType: "drawing", pageNumber: NaN } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({ ...base, location: "1", pdfAnnotationType: "drawing", pageNumber: -1 } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({ ...base, location: "1", pdfAnnotationType: "drawing", pageNumber: 1.5 } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({ ...base, location: "1", pdfAnnotationType: "drawing", pageNumber: Infinity } as never),
    ).toEqual({ kind: "unknown" });
  });

  it("never falls back to CFI for legacy PDF drawings without a usable pageNumber", () => {
    expect(
      getInkLocationTarget({ ...base, location: "epubcfi(/6/2)", pdfAnnotationType: "drawing" } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({
        ...base,
        location: "epubcfi(/6/2)",
        pdfAnnotationType: "drawing",
        pageNumber: 0,
      } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({
        ...base,
        location: "epubcfi(/6/2)",
        pdfAnnotationType: "drawing",
        pageNumber: NaN,
      } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({
        ...base,
        location: "epubcfi(/6/2)",
        pdfAnnotationType: "drawing",
        pageNumber: 1.5,
      } as never),
    ).toEqual({ kind: "unknown" });
  });

  it("keeps legacies for non-ink annotations", () => {
    expect(
      getInkLocationTarget({
        ...base,
        type: "highlight",
        location: "epubcfi(/6/2!/4/2,/1:0,/1:4)",
      } as never),
    ).toEqual({ kind: "cfi", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:4)" });
    expect(
      getInkLocationTarget({ ...base, type: "highlight", location: "pdf:page:3", pageNumber: 3 } as never),
    ).toEqual({ kind: "unknown" });
  });

  it("never returns a placeholder text search target for malformed ink", () => {
    const malformed = { ...base, ink: { version: 99 } };
    expect(getInkLocationTarget(malformed as never)).toEqual({ kind: "unknown" });
  });

  it("does not fall back to the location for malformed or unsupported ink", () => {
    // Existing ink records with an epubcfi location still must not navigate as text:
    // an unknown future payload cannot prove its points are text anchors.
    expect(
      getInkLocationTarget({
        ...base,
        location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
        ink: { version: 99 },
      } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({
        ...base,
        location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
        ink: { ...reflowInk, points: [null] },
      } as never),
    ).toEqual({ kind: "unknown" });
    expect(
      getInkLocationTarget({
        ...base,
        location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
        ink: null,
      } as never),
    ).toEqual({ kind: "unknown" });
  });

  it("navigates v2 box/text/block/section anchors without degrading box to section", async () => {
    const { getInkLocationTarget: target } = await import("../src/core/lib/ink-navigation");
    const v2Base = {
      version: 2 as const, kind: "reflow" as const, color: "blue" as const,
      widthLevel: 2 as const, sectionIndex: 4,
    };
    expect(target({ ...base, ink: { ...v2Base, points: [{ kind: "box", locator: "media-cfi", fx: 0.5, fy: 0.5 }] } } as never))
      .toEqual({ kind: "cfi", cfi: "media-cfi" });
    expect(target({ ...base, ink: { ...v2Base, points: [{ kind: "text", cfi: "text-cfi", dxEm: 0, dyEm: 0 }] } } as never))
      .toEqual({ kind: "cfi", cfi: "text-cfi" });
    expect(target({ ...base, ink: { ...v2Base, points: [{ kind: "section", fx: 1.2, fy: 0.4 }] } } as never))
      .toEqual({ kind: "section", sectionIndex: 4 });
  });
});

import { describe, expect, it } from "vitest";
import {
  getAnnotationPageNumber,
  getInkColor,
  getInkWidthLevel,
  isInkAnnotation,
  isSupportedInkPayload,
  isTextAnnotation,
} from "../src/core/lib/ink-annotation";
import { getInkLocationTarget } from "../src/core/lib/ink-navigation";
import { validateSyncDomain } from "../src/core/lib/sync-schemas";
import type { Annotation, InkPagePayload, InkReflowPayload, InkWidthLevel } from "../src/core/types";
import {
  clampComicPagePoint,
  comicPointToPage,
  pagePointToComic,
} from "../src/features/reader/lib/comic-ink-coordinates";
import { resolveInkReaderNavigation } from "../src/features/reader/lib/ink-reader";
import {
  MAX_POINTS,
  quantize,
  simplifyStroke,
  strokeWidthForLevel,
  type StrokePoint,
} from "../src/features/reader/lib/ink-stroke";
import {
  canonicalPointToDisplay,
  clampCanonicalPoint,
  displayPointToCanonical,
  normalizePageRotation,
  rotatedViewportSize,
} from "../src/features/reader/lib/pdf-ink-coordinates";

const NOW = new Date("2026-12-15T00:00:00.000Z");

function annotation(overrides: Partial<Annotation> & Pick<Annotation, "id">): Annotation {
  return {
    bookId: "book-1",
    type: "note",
    location: "pdf:page:1",
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

const reflowInk: InkReflowPayload = {
  version: 1,
  kind: "reflow",
  color: "blue",
  widthLevel: 2,
  sectionIndex: 3,
  points: [
    { kind: "text", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dx: 1.25, dy: -0.5 },
    { kind: "section", fx: 0.5, fy: 0.25 },
  ],
};

const comicInk: InkPagePayload = {
  version: 1,
  kind: "page",
  color: "green",
  widthLevel: 1,
  pageNumber: 2,
  points: [{ x: 0.1, y: 0.2 }, { x: 0.4, y: 0.6 }],
};

const pdfInk: InkPagePayload = {
  version: 1,
  kind: "page",
  color: "red",
  widthLevel: 3,
  pageNumber: 5,
  points: [{ x: 0.2, y: 0.3 }, { x: 0.6, y: 0.7 }],
};

describe("integrated reader ink contracts", () => {
  it("classifies and navigates reflow, comic, PDF, legacy and text records consistently", () => {
    const reflow = annotation({
      id: "reflow",
      location: reflowInk.points[0]!.kind === "text" ? "epubcfi(/6/2!/4/2,/1:0,/1:1)" : "section:3",
      selectedText: "Freehand annotation",
      ink: reflowInk,
    });
    expect(isInkAnnotation(reflow)).toBe(true);
    expect(isTextAnnotation(reflow)).toBe(false);
    expect(getInkColor(reflow)).toBe("blue");
    expect(getInkWidthLevel(reflow)).toBe(2);
    expect(getInkLocationTarget(reflow)).toEqual({
      kind: "cfi",
      cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
    });
    expect(resolveInkReaderNavigation(reflow, false)).toEqual({
      kind: "viewport-ink",
      annotation: reflow,
    });

    const comic = annotation({
      id: "comic",
      location: "ink:comic:2",
      type: "note",
      selectedText: "Freehand annotation",
      pageNumber: 2,
      ink: comicInk,
    });
    expect(isInkAnnotation(comic)).toBe(true);
    expect(isTextAnnotation(comic)).toBe(false);
    expect(getInkLocationTarget(comic)).toEqual({ kind: "page", pageNumber: 2 });
    expect(resolveInkReaderNavigation(comic, false)).toEqual({
      kind: "viewport-ink",
      annotation: comic,
    });

    const dualWrittenPdf = annotation({
      id: "pdf",
      location: "pdf:page:4",
      pageNumber: 4,
      pdfAnnotationType: "drawing",
      drawingData: JSON.stringify([{ x: 1, y: 2 }, { x: 3, y: 4 }]),
      strokeWidth: 1,
      color: "yellow",
      ink: pdfInk,
    });
    // A supported page ink payload is the authoritative page identity and style.
    expect(isInkAnnotation(dualWrittenPdf)).toBe(true);
    expect(isTextAnnotation(dualWrittenPdf)).toBe(false);
    expect(getAnnotationPageNumber(dualWrittenPdf)).toBe(5);
    expect(getInkLocationTarget(dualWrittenPdf)).toEqual({ kind: "page", pageNumber: 5 });
    expect(getInkColor(dualWrittenPdf)).toBe("red");
    expect(getInkWidthLevel(dualWrittenPdf)).toBe(3);
    expect(resolveInkReaderNavigation(dualWrittenPdf, true)).toEqual({
      kind: "pdf-page",
      pageNumber: 5,
    });

    const legacyPdf = annotation({
      id: "legacy",
      location: "1",
      pageNumber: 7,
      pdfAnnotationType: "drawing",
      drawingData: "not-json",
      color: "orange",
      strokeWidth: 4,
    });
    expect(isInkAnnotation(legacyPdf)).toBe(true);
    expect(isTextAnnotation(legacyPdf)).toBe(false);
    expect(isSupportedInkPayload(legacyPdf.ink)).toBe(false);
    expect(getInkLocationTarget(legacyPdf)).toEqual({ kind: "page", pageNumber: 7 });
    expect(getInkColor(legacyPdf)).toBe("orange");
    expect(getInkWidthLevel(legacyPdf)).toBe(3);

    for (const unknown of [
      annotation({ id: "future", ink: { version: 99 } as unknown as InkPagePayload }),
      annotation({
        id: "malformed",
        ink: { version: 1, kind: "page", pageNumber: 1, points: "broken" } as unknown as InkPagePayload,
      }),
    ]) {
      expect(isInkAnnotation(unknown)).toBe(true);
      expect(isTextAnnotation(unknown)).toBe(false);
      expect(getInkLocationTarget(unknown)).toEqual({ kind: "unknown" });
      expect(resolveInkReaderNavigation(unknown, true)).toEqual({ kind: "none" });
    }

    const highlight = annotation({
      id: "highlight",
      type: "highlight",
      location: "epubcfi(/6/2!/4/2,/1:0,/1:4)",
      selectedText: "Text",
    });
    expect(isInkAnnotation(highlight)).toBe(false);
    expect(isTextAnnotation(highlight)).toBe(true);
    expect(getInkLocationTarget(highlight)).toEqual({
      kind: "cfi",
      cfi: "epubcfi(/6/2!/4/2,/1:0,/1:4)",
    });
    const bookmark = annotation({ id: "bookmark", type: "bookmark", location: "epubcfi(/6/2)" });
    expect(isInkAnnotation(bookmark)).toBe(false);
    expect(isTextAnnotation(bookmark)).toBe(false);
  });

  it("round-trips simplified, quantized PDF strokes through every rotation", () => {
    const page = { width: 612, height: 792 };
    const rawStroke: StrokePoint[] = [
      { x: 100, y: 120 },
      { x: 140, y: 123 },
      { x: 180, y: 135 },
      { x: 230, y: 210 },
      { x: 260, y: 300 },
    ];
    const simplified = simplifyStroke(rawStroke);
    expect(simplified.length).toBeGreaterThanOrEqual(2);
    expect(simplified.length).toBeLessThanOrEqual(MAX_POINTS);
    expect(simplified[0]).toEqual(rawStroke[0]);
    expect(simplified.at(-1)).toEqual(rawStroke.at(-1));

    const unrotatedViewport = rotatedViewportSize(page, 0);
    const canonical = simplified.map((point) =>
      clampCanonicalPoint(displayPointToCanonical(point, unrotatedViewport, 0)),
    );

    for (const rotation of [0, 90, 180, 270] as const) {
      expect(normalizePageRotation(rotation)).toBe(rotation);
      const viewport = rotatedViewportSize(page, rotation);
      if (rotation === 90 || rotation === 270) {
        expect(viewport).toEqual({ scaledWidth: page.height, scaledHeight: page.width });
      } else {
        expect(viewport).toEqual({ scaledWidth: page.width, scaledHeight: page.height });
      }

      // The same canonical stroke drawn at any rotation is rotated identically
      // and converts back to the same canonical points.
      const display = canonical.map((point) => canonicalPointToDisplay(point, viewport, rotation));
      const back = display.map((point) => displayPointToCanonical(point, viewport, rotation));
      for (let index = 0; index < canonical.length; index += 1) {
        expect(back[index]!.x).toBeCloseTo(canonical[index]!.x, 9);
        expect(back[index]!.y).toBeCloseTo(canonical[index]!.y, 9);
      }

      // Persist-style quantized points stay normalized and display within
      // quantization tolerance of the original stroke.
      const stored = canonical.map((point) => ({ x: quantize(point.x), y: quantize(point.y) }));
      for (const point of stored) {
        expect(point.x).toBeGreaterThanOrEqual(0);
        expect(point.x).toBeLessThanOrEqual(1);
        expect(point.y).toBeGreaterThanOrEqual(0);
        expect(point.y).toBeLessThanOrEqual(1);
      }
      const redisplayed = stored.map((point) =>
        canonicalPointToDisplay(point, viewport, rotation),
      );
      const expected = canonical.map((point) =>
        canonicalPointToDisplay(point, viewport, rotation),
      );
      for (let index = 0; index < expected.length; index += 1) {
        expect(Math.abs(redisplayed[index]!.x - expected[index]!.x))
          .toBeLessThanOrEqual(viewport.scaledWidth * 0.005 + 1e-9);
        expect(Math.abs(redisplayed[index]!.y - expected[index]!.y))
          .toBeLessThanOrEqual(viewport.scaledHeight * 0.005 + 1e-9);
      }
    }

    const scale = 1.75;
    for (const level of [1, 2, 3] as InkWidthLevel[]) {
      expect(strokeWidthForLevel(level, scale)).toBeCloseTo(strokeWidthForLevel(level, 1) * scale, 9);
    }
    expect([1, 2, 3].map((level) => strokeWidthForLevel(level as InkWidthLevel, 1)))
      .toEqual([1.5, 3, 5]);
    expect(strokeWidthForLevel(2, -1)).toBe(0);
  });

  it("normalizes comic strokes to page images and re-projects them across display changes", () => {
    const rectA = { left: 10, top: 20, width: 400, height: 600 };
    const rectB = { left: -30, top: 5, width: 900, height: 1350 };
    const localStroke = simplifyStroke([
      { x: 50, y: 80 },
      { x: 170, y: 140 },
      { x: 330, y: 500 },
    ]);
    expect(localStroke.length).toBeGreaterThanOrEqual(2);

    const normalized = localStroke.map((point) =>
      clampComicPagePoint(comicPointToPage(point, rectA)),
    );
    for (const point of normalized) {
      expect(point.x).toBeGreaterThanOrEqual(0);
      expect(point.x).toBeLessThanOrEqual(1);
      expect(point.y).toBeGreaterThanOrEqual(0);
      expect(point.y).toBeLessThanOrEqual(1);
    }

    const redisplayed = normalized.map((point) => pagePointToComic(point, rectB));
    for (let index = 0; index < normalized.length; index += 1) {
      const back = comicPointToPage(redisplayed[index]!, rectB);
      expect(back.x).toBeCloseTo(normalized[index]!.x, 9);
      expect(back.y).toBeCloseTo(normalized[index]!.y, 9);
      expect(redisplayed[index]!.x).toBeGreaterThanOrEqual(rectB.left);
      expect(redisplayed[index]!.x).toBeLessThanOrEqual(rectB.left + rectB.width);
      expect(redisplayed[index]!.y).toBeGreaterThanOrEqual(rectB.top);
      expect(redisplayed[index]!.y).toBeLessThanOrEqual(rectB.top + rectB.height);
    }

    // Out-of-bounds pointer coordinates keep their ratio for clipping but are
    // clamped before persistence.
    const raw = comicPointToPage({ x: rectA.left - rectA.width * 0.25, y: rectA.top + rectA.height * 2 }, rectA);
    expect(raw).toEqual({ x: -0.25, y: 2 });
    expect(clampComicPagePoint(raw)).toEqual({ x: 0, y: 1 });
  });

  it("preserves mixed-format ink through sync schema validation and keeps navigation intact", () => {
    const stamp = NOW.toISOString();
    const base = {
      bookId: "book-1",
      createdAt: stamp,
      updatedAt: stamp,
      baseUpdatedAt: stamp,
    };
    const records = [
      { ...base, id: "text", type: "highlight", location: "epubcfi(/6/2!/4/2,/1:0,/1:4)" },
      {
        ...base,
        id: "reflow",
        type: "note",
        location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
        selectedText: "Freehand annotation",
        ink: reflowInk,
      },
      {
        ...base,
        id: "comic",
        type: "note",
        location: "ink:comic:2",
        selectedText: "Freehand annotation",
        pageNumber: 2,
        ink: comicInk,
      },
      {
        ...base,
        id: "pdf",
        type: "note",
        location: "pdf:page:4",
        selectedText: "Freehand annotation",
        pageNumber: 4,
        pdfAnnotationType: "drawing",
        drawingData: "[{\"x\":1,\"y\":2}]",
        ink: pdfInk,
      },
      {
        ...base,
        id: "legacy",
        type: "note",
        location: "1",
        pageNumber: 7,
        pdfAnnotationType: "drawing",
        drawingData: "[{\"x\":1,\"y\":2}]",
        strokeWidth: 4,
      },
      {
        ...base,
        id: "future",
        type: "note",
        location: "pdf:page:3",
        ink: { version: 99, kind: "page", futureField: true },
      },
      {
        ...base,
        id: "malformed",
        type: "note",
        location: "pdf:page:4",
        ink: { version: 1, kind: "page", points: "broken" },
      },
    ];
    const stored = JSON.stringify(records);
    const restored = validateSyncDomain("annotations", stored) as Array<Record<string, unknown>>;
    expect(restored).toHaveLength(records.length);
    expect(restored[0]).not.toHaveProperty("ink");
    expect(restored[1]!.ink).toEqual(reflowInk);
    expect(restored[2]!.ink).toEqual(comicInk);
    expect(restored[3]!.ink).toEqual(pdfInk);
    expect(restored[4]).toMatchObject({ pdfAnnotationType: "drawing", pageNumber: 7, strokeWidth: 4 });
    expect(restored[5]!.ink).toEqual({ version: 99, kind: "page", futureField: true });
    expect(restored[6]!.ink).toEqual({ version: 1, kind: "page", points: "broken" });

    const asAnnotation = (record: Record<string, unknown>) => record as unknown as Annotation;
    expect(getInkLocationTarget(asAnnotation(restored[1]!))).toEqual({
      kind: "cfi",
      cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
    });
    expect(getInkLocationTarget(asAnnotation(restored[2]!))).toEqual({ kind: "page", pageNumber: 2 });
    expect(getInkLocationTarget(asAnnotation(restored[3]!))).toEqual({ kind: "page", pageNumber: 5 });
    expect(getInkLocationTarget(asAnnotation(restored[4]!))).toEqual({ kind: "page", pageNumber: 7 });
    expect(getInkLocationTarget(asAnnotation(restored[5]!))).toEqual({ kind: "unknown" });
    expect(getInkLocationTarget(asAnnotation(restored[6]!))).toEqual({ kind: "unknown" });
  });
});

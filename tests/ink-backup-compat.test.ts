import { describe, expect, it } from "vitest";
import {
  AnnotationsArraySchema,
  AnnotationSchema,
  validateSyncDomain,
} from "../src/core/lib/sync-schemas";

const now = "2026-12-15T00:00:00.000Z";

const base = {
  id: "old",
  bookId: "b",
  type: "highlight",
  location: "cfi",
  createdAt: now,
  updatedAt: now,
  baseUpdatedAt: now,
};

describe("ink backup compatibility", () => {
  it("keeps versioned ink through schema parse and rejects neither old nor new records", () => {
    const old = { ...base };
    const newInk = {
      ...old,
      id: "new",
      type: "note",
      selectedText: "Freehand annotation",
      ink: {
        version: 1,
        kind: "page",
        color: "blue",
        widthLevel: 2,
        pageNumber: 1,
        points: [{ x: 0.1, y: 0.2 }],
      },
    };
    expect(AnnotationSchema.parse(old).id).toBe("old");
    expect((AnnotationSchema.parse(newInk) as { ink?: unknown }).ink).toEqual(newInk.ink);
  });

  it("preserves legacy PDF drawing and unknown or malformed ink payloads verbatim", () => {
    const legacyPdf = {
      ...base,
      id: "legacy",
      type: "note",
      location: "pdf:page:2",
      pdfAnnotationType: "drawing",
      drawingData: '[{"x":1,"y":2}]',
      strokeWidth: 4,
      color: "red",
    };
    const futureInk = {
      ...base,
      id: "future",
      type: "note",
      location: "pdf:page:3",
      ink: { version: 99, kind: "future", futureField: true },
    };
    const malformedInk = {
      ...base,
      id: "bad",
      type: "note",
      location: "pdf:page:4",
      ink: { version: 1, kind: "page", points: "broken" },
    };
    // The backup carries raw annotation JSON from SQLite; the JS validation
    // boundary must not strip ink payloads it cannot render.
    const stored = JSON.stringify([legacyPdf, futureInk, malformedInk]);
    const restored = validateSyncDomain("annotations", stored) as Array<Record<string, unknown>>;

    expect(restored).toHaveLength(3);
    expect(restored[0]).toMatchObject({
      id: "legacy",
      pdfAnnotationType: "drawing",
      drawingData: legacyPdf.drawingData,
      strokeWidth: 4,
    });
    expect(restored[1].ink).toEqual(futureInk.ink);
    expect(restored[2].ink).toEqual(malformedInk.ink);
    expect(AnnotationsArraySchema.parse([legacyPdf, futureInk, malformedInk])).toEqual([
      legacyPdf,
      futureInk,
      malformedInk,
    ]);
  });

  it("round-trips old records without ink and newer records with extra fields", () => {
    const old = { ...base };
    const newInk = {
      ...base,
      id: "new",
      type: "note",
      selectedText: "Freehand annotation",
      ink: {
        version: 1,
        kind: "page",
        color: "blue",
        widthLevel: 2,
        pageNumber: 1,
        points: [{ x: 0.1, y: 0.2 }],
      },
      futureAnnotationField: { kept: true },
    };
    const stored = JSON.stringify([old, newInk]);
    const restored = validateSyncDomain("annotations", stored) as Array<Record<string, unknown>>;

    expect(restored).toHaveLength(2);
    expect(restored[0].id).toBe("old");
    expect(restored[0]).not.toHaveProperty("ink");
    expect(restored[1].ink).toEqual(newInk.ink);
    expect(restored[1].futureAnnotationField).toEqual({ kept: true });
  });
});

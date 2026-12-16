import { describe, expect, it } from "vitest";
import {
  AnnotationsArraySchema,
  AnnotationSchema,
  validateSyncDomain,
} from "../src/core/lib/sync-schemas";

const now = "2026-12-15T00:00:00.000Z";

const base = {
  bookId: "b",
  location: "cfi",
  createdAt: now,
  updatedAt: now,
  baseUpdatedAt: now,
};

const oldRecord = { ...base, id: "old", type: "highlight" };

const pageInk = {
  version: 1,
  kind: "page",
  color: "blue",
  widthLevel: 2,
  pageNumber: 1,
  points: [{ x: 0.1, y: 0.2 }],
};

const newInkRecord = {
  ...oldRecord,
  id: "new",
  type: "note",
  selectedText: "Freehand annotation",
  ink: pageInk,
};

// The Rust db_backup test covers the raw SQLite archive round-trip. This
// covers the JS sync/schema validation boundary: it must accept old records
// and preserve ink payloads it cannot render.
describe("ink sync and backup compatibility", () => {
  it("keeps versioned ink through schema parse and rejects neither old nor new records", () => {
    expect(AnnotationSchema.parse(oldRecord).id).toBe("old");
    expect((AnnotationSchema.parse(newInkRecord) as { ink?: unknown }).ink).toEqual(pageInk);
  });

  it("preserves legacy PDF drawing and unknown or malformed ink payloads verbatim", () => {
    const legacyPdf = {
      ...oldRecord,
      id: "legacy",
      type: "note",
      location: "pdf:page:2",
      pdfAnnotationType: "drawing",
      drawingData: '[{"x":1,"y":2}]',
      strokeWidth: 4,
      color: "red",
    };
    const futureInk = {
      ...oldRecord,
      id: "future",
      type: "note",
      location: "pdf:page:3",
      ink: { version: 99, kind: "future", futureField: true },
    };
    const malformedInk = {
      ...oldRecord,
      id: "bad",
      type: "note",
      location: "pdf:page:4",
      ink: { version: 1, kind: "page", points: "broken" },
    };
    const records = [legacyPdf, futureInk, malformedInk];
    const stored = JSON.stringify(records);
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
    expect(AnnotationsArraySchema.parse(records)).toEqual(records);
  });

  it("round-trips old records without ink and newer records with extra fields", () => {
    const withFutureField = {
      ...newInkRecord,
      futureAnnotationField: { kept: true },
    };
    const stored = JSON.stringify([oldRecord, withFutureField]);
    const restored = validateSyncDomain("annotations", stored) as Array<Record<string, unknown>>;

    expect(restored).toHaveLength(2);
    expect(restored[0].id).toBe("old");
    expect(restored[0]).not.toHaveProperty("ink");
    expect(restored[1].ink).toEqual(pageInk);
    expect(restored[1].futureAnnotationField).toEqual({ kept: true });
  });

  it("round-trips v2 reflow ink verbatim with v1 and unknown payloads", async () => {
    const v2 = {
      ...oldRecord,
      id: "v2",
      type: "note",
      location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
      ink: {
        version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
        points: [
          { kind: "text", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dxEm: 0.44, dyEm: -0.33 },
          { kind: "box", locator: "epubcfi(/6/2!/4/4)", fx: 1.2, fy: 0.5 },
        ],
      },
    };
    const stored = JSON.stringify([oldRecord, newInkRecord, v2, { ...oldRecord, id: "v3", ink: { version: 3, kind: "reflow" } }]);
    const restored = validateSyncDomain("annotations", stored) as Array<Record<string, unknown>>;
    expect(restored[2].ink).toEqual(v2.ink);
    expect(restored[3].ink).toEqual({ version: 3, kind: "reflow" });
    expect(AnnotationSchema.parse(v2).ink).toEqual(v2.ink);
  });
});

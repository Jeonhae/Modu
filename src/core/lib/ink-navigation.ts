import type { Annotation } from "../types";
import { isSupportedInkPayload } from "./ink-annotation";

export type InkNavigationTarget =
  | { kind: "page"; pageNumber: number }
  | { kind: "cfi"; cfi: string }
  | { kind: "section"; sectionIndex: number }
  | { kind: "unknown" };

function isLegacyPageNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function getInkLocationTarget(annotation: Annotation): InkNavigationTarget {
  const ink = annotation.ink;
  // Presence of `ink` marks the record as ink even when the payload is malformed or
  // a newer version: never fall back to its location as a text target, because a
  // placeholder or synthetic location cannot prove the ink belongs to that text.
  if (ink !== undefined) {
    if (!isSupportedInkPayload(ink)) return { kind: "unknown" };
    if (ink.kind === "page") return { kind: "page", pageNumber: ink.pageNumber };
    const first = ink.points[0];
    if (first?.kind === "text") return { kind: "cfi", cfi: first.cfi };
    if (first?.kind === "block" || first?.kind === "box") {
      return { kind: "cfi", cfi: first.locator };
    }
    return { kind: "section", sectionIndex: ink.sectionIndex };
  }
  if (annotation.pdfAnnotationType === "drawing") {
    // Legacy drawings are ink too: only a usable page number can navigate them.
    if (isLegacyPageNumber(annotation.pageNumber)) {
      return { kind: "page", pageNumber: annotation.pageNumber };
    }
    return { kind: "unknown" };
  }
  if (annotation.location?.startsWith("epubcfi(")) {
    return { kind: "cfi", cfi: annotation.location };
  }
  return { kind: "unknown" };
}

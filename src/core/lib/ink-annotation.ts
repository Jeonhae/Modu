import type {
  Annotation,
  HighlightColor,
  InkPayload,
  InkWidthLevel,
} from "../types";

export const INK_PLACEHOLDER_TEXT = "Freehand annotation";
export const INK_DEFAULT_COLOR: HighlightColor = "blue";
export const INK_DEFAULT_WIDTH: InkWidthLevel = 2;
export const INK_WIDTH_VALUES: Record<InkWidthLevel, number> = { 1: 1.5, 2: 3, 3: 5 };

export function isLegacyPdfDrawing(
  annotation: Pick<Annotation, "pdfAnnotationType" | "drawingData"> | null | undefined,
): boolean {
  // Classify by type alone so malformed/missing drawingData still skips text-note rendering.
  return annotation?.pdfAnnotationType === "drawing";
}

export function isInkAnnotation(
  annotation: Pick<Annotation, "ink" | "pdfAnnotationType" | "drawingData"> | null | undefined,
): boolean {
  return Boolean(annotation && (annotation.ink !== undefined || isLegacyPdfDrawing(annotation)));
}

export function isTextAnnotation(
  annotation: Pick<Annotation, "type" | "ink" | "pdfAnnotationType" | "drawingData"> | null | undefined,
): boolean {
  if (!annotation || isInkAnnotation(annotation)) return false;
  return annotation.type === "highlight" || annotation.type === "note";
}

/**
 * The page an annotation belongs to. A supported page-ink payload is the
 * authoritative identity for ink records (which may omit the legacy top-level
 * pageNumber or disagree with it); everything else uses the top-level field.
 */
export function getAnnotationPageNumber(
  annotation: Pick<Annotation, "pageNumber" | "ink"> | null | undefined,
): number | undefined {
  if (!annotation) return undefined;
  const ink = annotation.ink;
  if (ink !== undefined && isSupportedInkPayload(ink) && ink.kind === "page") {
    return ink.pageNumber;
  }
  return annotation.pageNumber;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value > 0;
}

function isReflowPointV1(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const point = value as Record<string, unknown>;
  if (point.kind === "text") {
    return typeof point.cfi === "string" && point.cfi.trim().length > 0
      && isFiniteNumber(point.dx) && isFiniteNumber(point.dy);
  }
  if (point.kind === "block") {
    return typeof point.locator === "string" && point.locator.trim().length > 0
      && isFiniteNumber(point.dx) && isFiniteNumber(point.dy);
  }
  if (point.kind === "section") {
    return isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
  }
  return false;
}

function isReflowPointV2(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const point = value as Record<string, unknown>;
  if (point.kind === "text") {
    return typeof point.cfi === "string" && point.cfi.trim().length > 0
      && isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm);
  }
  if (point.kind === "block" || point.kind === "box") {
    return typeof point.locator === "string" && point.locator.trim().length > 0
      && (point.kind === "box"
        ? isFiniteNumber(point.fx) && isFiniteNumber(point.fy)
        : isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm));
  }
  if (point.kind === "section") {
    return isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
  }
  return false;
}

function isInkPalette(value: unknown): boolean {
  return value === "yellow" || value === "green" || value === "blue"
    || value === "red" || value === "orange" || value === "purple";
}

function isPagePoint(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const point = value as Record<string, unknown>;
  return isFiniteNumber(point.x) && isFiniteNumber(point.y);
}

export function isSupportedInkPayload(value: unknown): value is InkPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  if (payload.version !== 1 && payload.version !== 2) return false;
  if (payload.kind !== "reflow" && payload.kind !== "page") return false;
  if (!isInkPalette(payload.color)) return false;
  if (payload.widthLevel !== 1 && payload.widthLevel !== 2 && payload.widthLevel !== 3) return false;
  if (!Array.isArray(payload.points)) return false;
  if (payload.kind === "page") {
    return payload.version === 1 && isPositiveInteger(payload.pageNumber)
      && payload.points.every(isPagePoint);
  }
  if (!isNonNegativeInteger(payload.sectionIndex)) return false;
  return payload.version === 2
    ? payload.points.every(isReflowPointV2)
    : payload.points.every(isReflowPointV1);
}

export function getInkColor(
  annotation: Pick<Annotation, "ink" | "color" | "pdfAnnotationType" | "drawingData">,
): HighlightColor {
  if (annotation.ink && isSupportedInkPayload(annotation.ink)) return annotation.ink.color;
  return annotation.color ?? INK_DEFAULT_COLOR;
}

export function getInkWidthLevel(
  annotation: Pick<Annotation, "ink" | "strokeWidth" | "pdfAnnotationType" | "drawingData">,
): InkWidthLevel {
  if (annotation.ink && isSupportedInkPayload(annotation.ink)) return annotation.ink.widthLevel;
  const width = annotation.strokeWidth ?? INK_WIDTH_VALUES[INK_DEFAULT_WIDTH];
  // Legacy PDF stroke widths map to the three ink width levels: <=2 thin, <=3.5 medium, thicker heavy.
  if (width <= 2) return 1;
  if (width <= 3.5) return 2;
  return 3;
}

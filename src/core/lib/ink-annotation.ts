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
  return annotation?.pdfAnnotationType === "drawing" && typeof annotation.drawingData === "string";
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

export function isSupportedInkPayload(value: unknown): value is InkPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  if (payload.version !== 1) return false;
  if (payload.kind !== "reflow" && payload.kind !== "page") return false;
  if (payload.color !== "yellow" && payload.color !== "green" && payload.color !== "blue"
    && payload.color !== "red" && payload.color !== "orange" && payload.color !== "purple") return false;
  if (payload.widthLevel !== 1 && payload.widthLevel !== 2 && payload.widthLevel !== 3) return false;
  if (!Array.isArray(payload.points)) return false;
  if (payload.kind === "page") {
    return typeof payload.pageNumber === "number" && payload.pageNumber > 0
      && payload.points.every((p) => {
        const point = p as { x?: unknown; y?: unknown };
        return typeof point?.x === "number" && typeof point?.y === "number";
      });
  }
  return typeof payload.sectionIndex === "number" && payload.sectionIndex >= 0;
}

export function getInkColor(
  annotation: Pick<Annotation, "ink" | "color" | "pdfAnnotationType" | "drawingData">,
): HighlightColor {
  if (annotation.ink && isSupportedInkPayload(annotation.ink)) return annotation.ink.color;
  return annotation.color ?? "blue";
}

export function getInkWidthLevel(
  annotation: Pick<Annotation, "ink" | "strokeWidth" | "pdfAnnotationType" | "drawingData">,
): InkWidthLevel {
  if (annotation.ink && isSupportedInkPayload(annotation.ink)) return annotation.ink.widthLevel;
  const width = annotation.strokeWidth ?? 2;
  if (width <= 2) return 1;
  if (width <= 3.5) return 2;
  return 3;
}

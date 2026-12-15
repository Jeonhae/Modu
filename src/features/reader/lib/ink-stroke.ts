import { INK_WIDTH_VALUES } from "../../../core/lib/ink-annotation";
import type { InkWidthLevel } from "../../../core/types";

/**
 * Pure freehand stroke processing for reflow and general ink points.
 *
 * Coordinates are CSS pixels in the caller's drawing space. `simplifyStroke`
 * applies Ramer-Douglas-Peucker simplification at `SIMPLIFY_TOLERANCE` and
 * returns unrounded originals (quantize anchor offsets separately with
 * `quantize` when persisting). Non-finite points are dropped before measuring;
 * a stroke whose polyline length is below `MIN_STROKE_LENGTH` is discarded.
 * Strokes with more than `MAX_POINTS` remainders are re-simplified with an
 * increasing tolerance so the first and last endpoints are always preserved.
 */

export const MIN_STROKE_LENGTH = 2;
export const SIMPLIFY_TOLERANCE = 0.75;
export const MAX_POINTS = 1024;

export interface StrokePoint {
    x: number;
    y: number;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function readFinitePoints(points: readonly StrokePoint[]): StrokePoint[] {
    if (!Array.isArray(points)) return [];
    const result: StrokePoint[] = [];
    for (const item of points) {
        if (!item || typeof item !== "object") continue;
        const candidate = item as Record<string, unknown>;
        if (!isFiniteNumber(candidate.x) || !isFiniteNumber(candidate.y)) continue;
        // Copy so callers' point objects are never aliased or mutated.
        result.push({ x: candidate.x, y: candidate.y });
    }
    return result;
}

function pathLength(points: readonly StrokePoint[]): number {
    let length = 0;
    for (let index = 1; index < points.length; index += 1) {
        const dx = points[index].x - points[index - 1].x;
        const dy = points[index].y - points[index - 1].y;
        length += Math.hypot(dx, dy);
    }
    return length;
}

function pointToSegmentDistanceSquared(
    point: StrokePoint,
    start: StrokePoint,
    end: StrokePoint,
): number {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    if (lengthSquared === 0) {
        const px = point.x - start.x;
        const py = point.y - start.y;
        return px * px + py * py;
    }
    const projection = ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared;
    const t = projection < 0 ? 0 : projection > 1 ? 1 : projection;
    const nearestX = start.x + t * dx;
    const nearestY = start.y + t * dy;
    const cx = point.x - nearestX;
    const cy = point.y - nearestY;
    return cx * cx + cy * cy;
}

/**
 * Iterative Ramer-Douglas-Peucker. Keeps both endpoints and every point whose
 * distance from the span between kept neighbors exceeds `tolerance`.
 */
function simplifyRdp(points: readonly StrokePoint[], tolerance: number): StrokePoint[] {
    const count = points.length;
    if (count <= 2) return points.slice();

    const keep = new Uint8Array(count);
    keep[0] = 1;
    keep[count - 1] = 1;
    const toleranceSquared = tolerance * tolerance;
    const stack: Array<[number, number]> = [[0, count - 1]];

    while (stack.length > 0) {
        const span = stack.pop();
        if (!span) break;
        const [startIndex, endIndex] = span;
        let maxDistanceSquared = -1;
        let farthestIndex = -1;
        const start = points[startIndex];
        const end = points[endIndex];
        for (let index = startIndex + 1; index < endIndex; index += 1) {
            const distanceSquared = pointToSegmentDistanceSquared(points[index], start, end);
            if (distanceSquared > maxDistanceSquared) {
                maxDistanceSquared = distanceSquared;
                farthestIndex = index;
            }
        }
        if (farthestIndex !== -1 && maxDistanceSquared > toleranceSquared) {
            keep[farthestIndex] = 1;
            stack.push([startIndex, farthestIndex], [farthestIndex, endIndex]);
        }
    }

    const simplified: StrokePoint[] = [];
    for (let index = 0; index < count; index += 1) {
        if (keep[index]) simplified.push({ x: points[index].x, y: points[index].y });
    }
    return simplified;
}

export function simplifyStroke(points: readonly StrokePoint[]): StrokePoint[] {
    const valid = readFinitePoints(points);
    if (valid.length < 2) return [];
    if (pathLength(valid) < MIN_STROKE_LENGTH) return [];

    let tolerance = SIMPLIFY_TOLERANCE;
    let simplified = simplifyRdp(valid, tolerance);

    while (simplified.length > MAX_POINTS) {
        tolerance *= 2;
        if (!Number.isFinite(tolerance)) {
            return [
                { x: valid[0].x, y: valid[0].y },
                { x: valid[valid.length - 1].x, y: valid[valid.length - 1].y },
            ];
        }
        simplified = simplifyRdp(valid, tolerance);
    }

    return simplified;
}

/**
 * Convert a width level into CSS pixels at the given scale. Unknown levels
 * and non-finite or negative scales yield 0 (a zero scale is a 0 px stroke).
 */
export function strokeWidthForLevel(level: InkWidthLevel, scale: number): number {
    const base = INK_WIDTH_VALUES[level];
    if (!isFiniteNumber(base) || base <= 0) return 0;
    if (!isFiniteNumber(scale) || scale < 0) return 0;
    return base * scale;
}

/**
 * Round an anchor offset to two decimals. Non-finite values map to 0 and
 * negative zero is normalized to 0.
 */
export function quantize(value: number): number {
    if (!Number.isFinite(value)) return 0;
    const rounded = Math.round(value * 100) / 100;
    return rounded === 0 ? 0 : rounded;
}

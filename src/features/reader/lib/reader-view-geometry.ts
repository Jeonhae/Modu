import { normalizeViewScale } from "./reader-view-scale";

export interface Point {
    x: number;
    y: number;
}

export interface Rect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface Origin {
    left: number;
    top: number;
}

function finiteNumber(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function finiteSize(value: unknown): number {
    const number = finiteNumber(value, 0);
    return number > 0 ? number : 0;
}

function originOf(origin: Partial<Origin> | null | undefined): Origin {
    return {
        left: finiteNumber(origin?.left, 0),
        top: finiteNumber(origin?.top, 0),
    };
}

export function baseRectToVisualRect(
    baseRect: Partial<Rect> | null | undefined,
    frameOrigin: Partial<Origin> | null | undefined,
    scale: number | null | undefined,
): Rect {
    const normalized = normalizeViewScale(scale);
    const origin = originOf(frameOrigin);
    const left = finiteNumber(baseRect?.left, 0);
    const top = finiteNumber(baseRect?.top, 0);
    return {
        left: origin.left + left * normalized,
        top: origin.top + top * normalized,
        width: finiteSize(baseRect?.width) * normalized,
        height: finiteSize(baseRect?.height) * normalized,
    };
}

export function basePointToVisualPoint(
    point: Partial<Point> | null | undefined,
    frameOrigin: Partial<Origin> | null | undefined,
    scale: number | null | undefined,
): Point {
    const normalized = normalizeViewScale(scale);
    const origin = originOf(frameOrigin);
    return {
        x: origin.left + finiteNumber(point?.x, 0) * normalized,
        y: origin.top + finiteNumber(point?.y, 0) * normalized,
    };
}

export function visualPointToBasePoint(
    point: Partial<Point> | null | undefined,
    frameOrigin: Partial<Origin> | null | undefined,
    scale: number | null | undefined,
): Point {
    const normalized = normalizeViewScale(scale);
    const origin = originOf(frameOrigin);
    return {
        x: (finiteNumber(point?.x, 0) - origin.left) / normalized,
        y: (finiteNumber(point?.y, 0) - origin.top) / normalized,
    };
}

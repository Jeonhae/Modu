export const DEFAULT_VIEW_SCALE = 1;
const VIEW_SCALE_PRECISION = 4;
const KEYBOARD_PAN_STEP_RATIO = 0.1;
const MIN_KEYBOARD_PAN_STEP_PX = 24;
const DEFAULT_ERASER_TOLERANCE_PX = 12;

function isFinitePositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function finiteNumber(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function finiteNonNegative(value: unknown, fallback = 0): number {
    const number = finiteNumber(value, fallback);
    return number >= 0 ? number : fallback;
}

function roundToPrecision(value: number, digits: number): number {
    const factor = 10 ** digits;
    const product = value * factor;
    if (!Number.isFinite(product)) return product;
    const shifted = Number(`${value}e${digits}`);
    const scaled = Number.isFinite(shifted) ? shifted : product;
    const rounded = Math.round(scaled) / factor;
    return rounded === 0 ? 0 : rounded;
}

export function normalizeViewScale(scale: number | null | undefined): number {
    if (!isFinitePositive(scale)) return DEFAULT_VIEW_SCALE;
    const rounded = roundToPrecision(scale, VIEW_SCALE_PRECISION);
    return isFinitePositive(rounded) ? rounded : DEFAULT_VIEW_SCALE;
}

export function resolveViewScale(zoomPercent: number | null | undefined): number {
    const percent = isFinitePositive(zoomPercent) ? zoomPercent : 100;
    return normalizeViewScale(percent / 100);
}

export function formatStageTransform(scale: number | null | undefined): string {
    const normalized = normalizeViewScale(scale);
    return normalized === 1 ? "none" : `scale(${normalized})`;
}

export function resolveSafeDimension(value: number | null | undefined, fallback = 1): number {
    return isFinitePositive(value) ? value : fallback;
}

export interface ScaledFootprint {
    width: number;
    height: number;
}

function scaledFiniteNonNegative(base: number, scale: number): number {
    const scaled = base * scale;
    return Number.isFinite(scaled) ? scaled : Number.MAX_VALUE;
}

export function resolveScaledFootprint(
    baseWidth: number | null | undefined,
    baseHeight: number | null | undefined,
    scale: number | null | undefined,
): ScaledFootprint {
    const normalized = normalizeViewScale(scale);
    return {
        width: scaledFiniteNonNegative(finiteNonNegative(baseWidth, 0), normalized),
        height: scaledFiniteNonNegative(finiteNonNegative(baseHeight, 0), normalized),
    };
}

export function computePanBounds(
    baseWidth: number | null | undefined,
    baseHeight: number | null | undefined,
    viewportWidth: number | null | undefined,
    viewportHeight: number | null | undefined,
    scale: number | null | undefined,
): { maxX: number; maxY: number } {
    const footprint = resolveScaledFootprint(baseWidth, baseHeight, scale);
    const maxX = footprint.width - finiteNonNegative(viewportWidth, 0);
    const maxY = footprint.height - finiteNonNegative(viewportHeight, 0);
    return {
        maxX: Number.isFinite(maxX) ? Math.max(0, maxX) : Number.MAX_VALUE,
        maxY: Number.isFinite(maxY) ? Math.max(0, maxY) : Number.MAX_VALUE,
    };
}

export function clampPanOffset(value: number | null | undefined, maxOffset: number | null | undefined): number {
    const max = finiteNonNegative(maxOffset, 0);
    return Math.min(max, Math.max(0, finiteNumber(value, 0)));
}

export interface PreserveFocalPanInput {
    focalX: number;
    focalY: number;
    oldScale: number;
    newScale: number;
    oldPanX: number;
    oldPanY: number;
    baseWidth: number;
    baseHeight: number;
    viewportWidth: number;
    viewportHeight: number;
}

export function preserveFocalPan(input: PreserveFocalPanInput): { panX: number; panY: number } {
    const oldScale = normalizeViewScale(input.oldScale);
    const newScale = normalizeViewScale(input.newScale);
    const focalX = finiteNumber(input.focalX, 0);
    const focalY = finiteNumber(input.focalY, 0);
    const baseX = (focalX + finiteNumber(input.oldPanX, 0)) / oldScale;
    const baseY = (focalY + finiteNumber(input.oldPanY, 0)) / oldScale;
    const bounds = computePanBounds(
        input.baseWidth,
        input.baseHeight,
        input.viewportWidth,
        input.viewportHeight,
        newScale,
    );
    return {
        panX: clampPanOffset(baseX * newScale - focalX, bounds.maxX),
        panY: clampPanOffset(baseY * newScale - focalY, bounds.maxY),
    };
}

export function resolveKeyboardPanStep(viewportExtent: number | null | undefined): number {
    const extent = finiteNonNegative(viewportExtent, 0);
    return Math.max(MIN_KEYBOARD_PAN_STEP_PX, Math.round(extent * KEYBOARD_PAN_STEP_RATIO));
}

export function resolveEraserTolerance(
    baseTolerance: number | null | undefined,
    scale: number | null | undefined,
): number {
    const base = isFinitePositive(baseTolerance) ? baseTolerance : DEFAULT_ERASER_TOLERANCE_PX;
    return base / normalizeViewScale(scale);
}

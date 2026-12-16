export const DEFAULT_READER_FONT_SIZE = 18;
export const READER_MEASURE_EM = 40;
export const MIN_READER_MEASURE_PX = 480;
const READER_FONT_PRECISION = 4;

function isFinitePositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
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

function roundPositive(value: unknown, fallback: number): number {
    if (!isFinitePositive(value)) return fallback;
    const rounded = roundToPrecision(value, READER_FONT_PRECISION);
    return isFinitePositive(rounded) ? rounded : fallback;
}

export function resolveReaderFontSize(fontSize: number | null | undefined): number {
    return roundPositive(fontSize, DEFAULT_READER_FONT_SIZE);
}

export function formatReaderFontSizePx(fontSize: number | null | undefined): string {
    return `${resolveReaderFontSize(fontSize)}px`;
}

export function resolveReaderMeasureCap(fontSize: number | null | undefined): number {
    const size = resolveReaderFontSize(fontSize);
    const cap = roundPositive(size * READER_MEASURE_EM, DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
    return Math.max(MIN_READER_MEASURE_PX, cap);
}

export function resolveInkBaseScale(fontSize: number | null | undefined): number {
    return roundPositive(resolveReaderFontSize(fontSize) / DEFAULT_READER_FONT_SIZE, 1);
}

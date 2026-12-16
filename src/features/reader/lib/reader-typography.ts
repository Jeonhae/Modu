export const DEFAULT_READER_FONT_SIZE = 18;
export const READER_MEASURE_EM = 40;
export const MIN_READER_MEASURE_PX = 480;
const EFFECTIVE_FONT_PRECISION = 4;

function isFinitePositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function roundToPrecision(value: number, digits: number): number {
    const factor = 10 ** digits;
    const rounded = Math.round(value * factor) / factor;
    return rounded === 0 ? 0 : rounded;
}

function roundPositive(value: unknown, fallback: number): number {
    if (!isFinitePositive(value)) return fallback;
    const rounded = roundToPrecision(value, EFFECTIVE_FONT_PRECISION);
    return isFinitePositive(rounded) ? rounded : fallback;
}

export function resolveEffectiveReaderFontSize(
    fontSize: number | null | undefined,
    zoomMultiplier: number | null | undefined,
): number {
    const base = isFinitePositive(fontSize) ? fontSize : DEFAULT_READER_FONT_SIZE;
    const zoom = isFinitePositive(zoomMultiplier) ? zoomMultiplier : 1;
    const product = base * zoom;
    return roundPositive(product, DEFAULT_READER_FONT_SIZE);
}

export function formatEffectiveFontSizePx(effectiveFontSize: number | null | undefined): string {
    const size = roundPositive(effectiveFontSize, DEFAULT_READER_FONT_SIZE);
    return `${size}px`;
}

export function resolveReaderMeasureCap(effectiveFontSize: number | null | undefined): number {
    const size = roundPositive(effectiveFontSize, DEFAULT_READER_FONT_SIZE);
    const cap = roundPositive(size * READER_MEASURE_EM, DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
    return Math.max(MIN_READER_MEASURE_PX, cap);
}

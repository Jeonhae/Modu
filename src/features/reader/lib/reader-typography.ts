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

export function resolveEffectiveReaderFontSize(
    fontSize: number | null | undefined,
    zoomMultiplier: number | null | undefined,
): number {
    const base = isFinitePositive(fontSize) ? fontSize : DEFAULT_READER_FONT_SIZE;
    const zoom = isFinitePositive(zoomMultiplier) ? zoomMultiplier : 1;
    const product = base * zoom;
    return Number.isFinite(product)
        ? roundToPrecision(product, EFFECTIVE_FONT_PRECISION)
        : DEFAULT_READER_FONT_SIZE;
}

export function formatEffectiveFontSizePx(effectiveFontSize: number | null | undefined): string {
    const size = isFinitePositive(effectiveFontSize)
        ? roundToPrecision(effectiveFontSize, EFFECTIVE_FONT_PRECISION)
        : DEFAULT_READER_FONT_SIZE;
    return `${size}px`;
}

export function resolveReaderMeasureCap(effectiveFontSize: number | null | undefined): number {
    const size = isFinitePositive(effectiveFontSize)
        ? roundToPrecision(effectiveFontSize, EFFECTIVE_FONT_PRECISION)
        : DEFAULT_READER_FONT_SIZE;
    return Math.max(
        MIN_READER_MEASURE_PX,
        roundToPrecision(size * READER_MEASURE_EM, EFFECTIVE_FONT_PRECISION),
    );
}

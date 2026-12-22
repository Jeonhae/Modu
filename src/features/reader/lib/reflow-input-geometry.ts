export interface ReflowClientRect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface ReflowContentGeometryInput {
    clientRect: ReflowClientRect;
    sectionWidth: number;
    sectionHeight: number;
    fallbackScale?: number;
}

export interface ReflowContentGeometry extends ReflowClientRect {
    sectionWidth: number;
    sectionHeight: number;
    scale: number;
}

export interface ReflowPoint {
    x: number;
    y: number;
}

function isFiniteNumber(value: number): boolean {
    return typeof value === "number" && Number.isFinite(value);
}

function isFinitePositive(value: number): boolean {
    return isFiniteNumber(value) && value > 0;
}

export function createReflowContentGeometry(
    input: ReflowContentGeometryInput,
): ReflowContentGeometry | null {
    const rect = input?.clientRect;
    if (!rect
        || !isFiniteNumber(rect.left)
        || !isFiniteNumber(rect.top)
        || !isFinitePositive(rect.width)
        || !isFinitePositive(rect.height)) {
        return null;
    }
    if (!isFinitePositive(input.sectionWidth) || !isFinitePositive(input.sectionHeight)) {
        return null;
    }
    const measuredScale = rect.width / input.sectionWidth;
    const fallbackScale = input.fallbackScale;
    const scale = isFinitePositive(measuredScale)
        ? measuredScale
        : typeof fallbackScale === "number" && isFinitePositive(fallbackScale)
            ? fallbackScale
            : 1;
    return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        sectionWidth: input.sectionWidth,
        sectionHeight: input.sectionHeight,
        scale,
    };
}

export function mapClientPointToSection(
    geometry: ReflowContentGeometry | null,
    clientX: number,
    clientY: number,
): ReflowPoint | null {
    if (!geometry || !isFiniteNumber(clientX) || !isFiniteNumber(clientY)) return null;
    if (!isFinitePositive(geometry.scale)) return null;
    const x = (clientX - geometry.left) / geometry.scale;
    const y = (clientY - geometry.top) / geometry.scale;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
}

export function isClientPointInsideGeometry(
    geometry: ReflowContentGeometry | null,
    clientX: number,
    clientY: number,
): boolean {
    if (!geometry || !isFiniteNumber(clientX) || !isFiniteNumber(clientY)) return false;
    return clientX >= geometry.left
        && clientX < geometry.left + geometry.width
        && clientY >= geometry.top
        && clientY < geometry.top + geometry.height;
}

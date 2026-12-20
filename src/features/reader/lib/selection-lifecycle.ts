export const SELECTION_TAP_MAX_DISTANCE = 10;
export const SELECTION_TAP_MAX_DURATION = 400;
export const SELECTION_CAPTURE_DELAY = 12;
export const SELECTION_TOUCH_SETTLE_DELAY = 260;
export const SELECTION_KEYBOARD_SETTLE_DELAY = 180;
export const SELECTION_COMPAT_MOUSE_WINDOW_MS = 1000;

export interface SelectionIdentity {
    sectionIndex: number;
    cfi: string;
    text: string;
}

export function isValidSectionIndex(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function selectionIdentityKey(identity: SelectionIdentity): string {
    return `${identity.sectionIndex}::${identity.cfi}::${identity.text.trim()}`;
}

export function matchesSelectionIdentity(
    live: SelectionIdentity | null | undefined,
    submitted: SelectionIdentity,
): boolean {
    if (!live || !isValidSectionIndex(live.sectionIndex)) return false;
    return selectionIdentityKey(live) === selectionIdentityKey(submitted);
}

export function selectionDistance(dx: number, dy: number): number {
    return Math.hypot(dx, dy);
}

export function isDragDistance(distance: number): boolean {
    return Number.isFinite(distance) && distance > SELECTION_TAP_MAX_DISTANCE;
}

export function isTapGesture(input: {
    distance: number;
    elapsed: number;
    moved: boolean;
}): boolean {
    return !input.moved
        && Number.isFinite(input.distance)
        && Number.isFinite(input.elapsed)
        && input.elapsed <= SELECTION_TAP_MAX_DURATION
        && input.distance <= SELECTION_TAP_MAX_DISTANCE;
}

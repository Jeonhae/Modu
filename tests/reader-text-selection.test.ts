// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
    SELECTION_KEYBOARD_SETTLE_DELAY,
    SELECTION_TAP_MAX_DISTANCE,
    SELECTION_TAP_MAX_DURATION,
    SELECTION_TOUCH_SETTLE_DELAY,
    isDragDistance,
    isTapGesture,
    isValidSectionIndex,
    matchesSelectionIdentity,
    selectionIdentityKey,
} from "../src/features/reader/lib/selection-lifecycle";
import { createReaderTextSelection } from "../src/features/reader/lib/selection-payload";

describe("selection lifecycle rules", () => {
    it("uses the view.js tap thresholds", () => {
        expect(SELECTION_TAP_MAX_DISTANCE).toBe(10);
        expect(SELECTION_TAP_MAX_DURATION).toBe(400);
        expect(SELECTION_TOUCH_SETTLE_DELAY).toBe(260);
        expect(SELECTION_KEYBOARD_SETTLE_DELAY).toBeGreaterThanOrEqual(150);
        expect(SELECTION_KEYBOARD_SETTLE_DELAY).toBeLessThanOrEqual(250);
        expect(isDragDistance(9)).toBe(false);
        expect(isDragDistance(10)).toBe(false);
        expect(isDragDistance(11)).toBe(true);
        expect(isTapGesture({ distance: 10, elapsed: 400, moved: false })).toBe(true);
        expect(isTapGesture({ distance: 9, elapsed: 399, moved: false })).toBe(true);
        expect(isTapGesture({ distance: 10, elapsed: 401, moved: false })).toBe(false);
        expect(isTapGesture({ distance: 10, elapsed: 400, moved: true })).toBe(false);
    });

    it("builds explicit section/cfi/text identity keys", () => {
        const a = selectionIdentityKey({ sectionIndex: 0, cfi: "cfi-a", text: "  hello  " });
        const b = selectionIdentityKey({ sectionIndex: 0, cfi: "cfi-a", text: "hello" });
        const otherSection = selectionIdentityKey({ sectionIndex: 1, cfi: "cfi-a", text: "hello" });
        expect(a).toBe(b);
        expect(a).toBe("0::cfi-a::hello");
        expect(otherSection).not.toBe(a);
    });

    it("validates required non-negative integer section indexes", () => {
        expect(isValidSectionIndex(0)).toBe(true);
        expect(isValidSectionIndex(12)).toBe(true);
        expect(isValidSectionIndex(-1)).toBe(false);
        expect(isValidSectionIndex(1.5)).toBe(false);
        expect(isValidSectionIndex(Number.NaN)).toBe(false);
        expect(isValidSectionIndex("0")).toBe(false);
    });

    it("requires a live selection to match section, cfi, and text", () => {
        const submitted = { sectionIndex: 0, cfi: "cfi-a", text: "hello" };
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-a", text: " hello " }, submitted)).toBe(true);
        expect(matchesSelectionIdentity({ sectionIndex: 1, cfi: "cfi-a", text: "hello" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-b", text: "hello" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity({ sectionIndex: 0, cfi: "cfi-a", text: "hell" }, submitted)).toBe(false);
        expect(matchesSelectionIdentity(null, submitted)).toBe(false);
    });

    it("rejects payload creation without a valid sectionIndex", () => {
        const anchor = new MouseEvent("mouseup", { clientX: 10, clientY: 20 });
        expect(createReaderTextSelection({ sectionIndex: 0, cfi: "cfi", text: "hello", anchor })).toMatchObject({
            sectionIndex: 0,
            cfi: "cfi",
            text: "hello",
        });
        for (const sectionIndex of [undefined, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(createReaderTextSelection({
                sectionIndex: sectionIndex as never,
                cfi: "cfi",
                text: "hello",
                anchor,
            })).toBeNull();
        }
    });
});

import { describe, expect, it } from "vitest";
import {
    isDoubleTapZoomAllowed,
    shouldAutoPanSelectionEdge,
    shouldPanWithKeyboard,
} from "../src/features/reader/lib/reflow-gesture-rules";

describe("reflow gesture rules", () => {
    it("suppresses double-tap zoom only while Pen/Eraser is active", () => {
        expect(isDoubleTapZoomAllowed("none")).toBe(true);
        expect(isDoubleTapZoomAllowed("pen")).toBe(false);
        expect(isDoubleTapZoomAllowed("eraser")).toBe(false);
    });

    it("lets native editing and Shift-selection beat keyboard pan", () => {
        expect(shouldPanWithKeyboard({ editable: false, selectionExtending: false })).toBe(true);
        expect(shouldPanWithKeyboard({ editable: true, selectionExtending: false })).toBe(false);
        expect(shouldPanWithKeyboard({ editable: false, selectionExtending: true })).toBe(false);
    });

    it("auto-pans selection edges before page turns and never auto-turns touch handles", () => {
        expect(shouldAutoPanSelectionEdge({ pointerType: "mouse", panRoom: 20 })).toBe("pan");
        expect(shouldAutoPanSelectionEdge({ pointerType: "pen", panRoom: 20 })).toBe("pan");
        expect(shouldAutoPanSelectionEdge({ pointerType: "mouse", panRoom: 0 })).toBe("page-turn");
        expect(shouldAutoPanSelectionEdge({ pointerType: "touch", panRoom: 20 })).toBe("pan");
        expect(shouldAutoPanSelectionEdge({ pointerType: "touch", panRoom: 0 })).toBe("none");
    });
});

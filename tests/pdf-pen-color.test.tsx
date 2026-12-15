// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ReaderAnnotationPanel } from "../src/features/reader/components/ReaderAnnotationPanel";
import { resolveAnnotationColorTarget } from "../src/features/reader/lib/annotation-panel";
import type { HighlightColor } from "../src/core/types";

// @ts-expect-error React 19 act environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Root[] = [];

function render(ui: React.ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push(root);
    act(() => { root.render(ui); });
    return container;
}

function swatches(container: HTMLElement): HTMLButtonElement[] {
    return Array.from(container.querySelectorAll<HTMLButtonElement>(
        'button[aria-label$="colour"]',
    ));
}

describe("ReaderAnnotationPanel colour swatches", () => {
    afterEach(() => {
        while (mounted.length) {
            const root = mounted.pop()!;
            act(() => { root.unmount(); });
        }
        document.body.innerHTML = "";
    });

    function setup(mode: "highlight" | "pen") {
        const onColorChange = vi.fn();
        const container = render(
            <ReaderAnnotationPanel
                open
                format="pdf"
                activeTool={mode}
                inkColor="blue"
                inkWidth={2}
                highlightColor="yellow"
                annotationMode={mode}
                pageNumber={1}
                totalPages={10}
                onToolChange={() => { }}
                onColorChange={onColorChange}
                onWidthChange={() => { }}
                onUndo={() => { }}
                onRedo={() => { }}
                onClose={() => { }}
                onPrevPage={() => { }}
                onNextPage={() => { }}
            />,
        );
        return { container, onColorChange };
    }

    it("renders the six colour swatches in both modes", () => {
        expect(swatches(setup("highlight").container)).toHaveLength(6);
        expect(swatches(setup("pen").container)).toHaveLength(6);
    });

    it("routes pen swatches to the pen/ink colour, not the highlight colour", () => {
        // The bug: every swatch called onHighlightColorChange, so the pen colour
        // never changed and the pen stayed on its default blue.
        const { container, onColorChange } = setup("pen");
        const red = swatches(container).find(b => b.getAttribute("aria-label") === "Red colour")!;
        act(() => { red.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

        expect(onColorChange).toHaveBeenCalledWith("red");
        expect(resolveAnnotationColorTarget("pen", true)).toBe("ink");
        expect(resolveAnnotationColorTarget("text", true)).toBe("ink");
        expect(resolveAnnotationColorTarget("highlight", true)).toBe("highlight");
    });

    it("routes highlight swatches to the highlight colour", () => {
        const { container, onColorChange } = setup("highlight");
        const green = swatches(container).find(b => b.getAttribute("aria-label") === "Green colour")!;
        act(() => { green.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

        expect(onColorChange).toHaveBeenCalledWith("green");
        expect(resolveAnnotationColorTarget("highlight", true)).toBe("highlight");
    });

    it("marks a newly chosen pen colour as selected", () => {
        // The swatch must re-render as selected, otherwise the pick looks ignored
        // even though the stroke colour did change.
        function PenPanel() {
            const [inkColor, setInkColor] = React.useState<HighlightColor>("blue");
            return (
                <ReaderAnnotationPanel
                    open
                    format="pdf"
                    activeTool="pen"
                    inkColor={inkColor}
                    inkWidth={2}
                    highlightColor="yellow"
                    annotationMode="pen"
                    pageNumber={1}
                    totalPages={10}
                    onToolChange={() => { }}
                    onColorChange={(color) => setInkColor(color)}
                    onWidthChange={() => { }}
                    onUndo={() => { }}
                    onRedo={() => { }}
                    onClose={() => { }}
                    onPrevPage={() => { }}
                    onNextPage={() => { }}
                />
            );
        }

        const container = render(<PenPanel />);
        const redBefore = swatches(container).find(b => b.getAttribute("aria-label") === "Red colour")!;
        expect(redBefore.getAttribute("aria-pressed")).toBe("false");

        act(() => { redBefore.dispatchEvent(new MouseEvent("click", { bubbles: true })); });

        const redAfter = swatches(container).find(b => b.getAttribute("aria-label") === "Red colour")!;
        expect(redAfter.getAttribute("aria-pressed")).toBe("true");
        const blueAfter = swatches(container).find(b => b.getAttribute("aria-label") === "Blue colour")!;
        expect(blueAfter.getAttribute("aria-pressed")).toBe("false");
    });

    it("marks the pen's own colour as selected while in pen mode", () => {
        const { container } = setup("pen");
        const blue = swatches(container).find(b => b.getAttribute("aria-label") === "Blue colour")!;
        const yellow = swatches(container).find(b => b.getAttribute("aria-label") === "Yellow colour")!;
        expect(blue.getAttribute("aria-pressed")).toBe("true");
        expect(yellow.getAttribute("aria-pressed")).toBe("false");
    });

    it("marks the highlight's own colour as selected while highlighting", () => {
        const { container } = setup("highlight");
        const yellow = swatches(container).find(b => b.getAttribute("aria-label") === "Yellow colour")!;
        const blue = swatches(container).find(b => b.getAttribute("aria-label") === "Blue colour")!;
        expect(yellow.getAttribute("aria-pressed")).toBe("true");
        expect(blue.getAttribute("aria-pressed")).toBe("false");
    });

    it("does not leak the pen colour into the highlight selection", () => {
        // Regression guard: a shared `activeColor` would make this fail.
        const { container } = setup("pen");
        const pressed = swatches(container)
            .filter(b => b.getAttribute("aria-pressed") === "true")
            .map(b => b.getAttribute("aria-label"));
        expect(pressed).toEqual(["Blue colour"]);
    });

    it("disables swatches for the eraser without changing colours", () => {
        const onColorChange = vi.fn();
        const container = render(
            <ReaderAnnotationPanel
                open
                format="pdf"
                activeTool="eraser"
                inkColor="blue"
                inkWidth={2}
                highlightColor="yellow"
                annotationMode="erase"
                pageNumber={1}
                totalPages={10}
                onToolChange={() => { }}
                onColorChange={onColorChange}
                onWidthChange={() => { }}
                onUndo={() => { }}
                onRedo={() => { }}
                onClose={() => { }}
                onPrevPage={() => { }}
                onNextPage={() => { }}
            />,
        );
        const buttons = swatches(container);
        expect(buttons).toHaveLength(6);
        expect(buttons.every((button) => button.disabled)).toBe(true);
        act(() => { buttons[0].dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        expect(onColorChange).not.toHaveBeenCalled();
    });
});

describe("pen colour reaches the annotation layer", () => {
    it("Reader routes highlight swatches separately and persists ink preferences", () => {
        const src = require("fs").readFileSync(
            require("path").resolve("src/features/reader/Reader.tsx"), "utf-8",
        ) as string;
        expect(src).toContain("setPdfHighlightColor(color)");
        expect(src).toContain("annotationController.setInkColor(color)");
        expect(src).toContain("updateReaderSettings({ inkColor: color })");
        expect(src).toContain("updateReaderSettings({ inkWidth: width })");
        expect(src).toContain("resolveAnnotationColorTarget(annotationController.activeTool, isPdfFormat)");
        expect(src).toContain("penColor={annotationController.inkColor}");
        expect(src).toContain("highlightColor={pdfHighlightColor}");
        expect(src).not.toContain("PDFFloatingToolbar");
    });
});

describe("freehand strokes use the selected colour", () => {
    it("strokes and persists the annotation with the pen colour", () => {
        const src = require("fs").readFileSync(
            require("path").resolve("src/features/reader/components/PDFAnnotationLayer.tsx"), "utf-8",
        ) as string;
        // Live stroke colour.
        expect(src).toMatch(/context\.strokeStyle = getHighlightSolidColor\(penColor\);/);
        // Persisted colour, so the stroke survives a reload in the right colour.
        expect(src).toMatch(/color: penColor,/);
        // Re-render of stored drawings falls back to the pen colour.
        expect(src).toContain("getHighlightSolidColor(annotation.color || penColor)");
    });
});

export type { HighlightColor };

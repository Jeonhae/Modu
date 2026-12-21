// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ReaderAnnotationPanel } from "../src/features/reader/components/ReaderAnnotationPanel";
import {
    applyAnnotationColorChange,
    mapAnnotationToolToPdfMode,
    resolveAnnotationColorTarget,
} from "../src/features/reader/lib/annotation-panel";
import type { HighlightColor } from "../src/core/types";
import type { ReaderAnnotationTool } from "../src/features/reader/hooks/useReaderAnnotationController";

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

    it("disables colour choices when no tool is active", () => {
        const container = render(
            <ReaderAnnotationPanel
                open
                format="epub"
                activeTool="none"
                inkColor="blue"
                inkWidth={2}
                highlightColor="yellow"
                annotationMode="none"
                pageNumber={1}
                totalPages={10}
                onToolChange={() => { }}
                onColorChange={() => { }}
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
        for (const button of buttons) {
            expect(button.disabled).toBe(true);
            expect(button.getAttribute("aria-pressed")).toBe("false");
        }
    });
});

describe("PDF colour routing", () => {
    afterEach(() => {
        while (mounted.length) {
            const root = mounted.pop()!;
            act(() => { root.unmount(); });
        }
        document.body.innerHTML = "";
    });

    it("routes highlight colours separately from ink tools and ignores the eraser", () => {
        const onHighlightColorChange = vi.fn();
        const onHighlightPreferencePersist = vi.fn();
        const onInkColorChange = vi.fn();
        const onInkPreferencePersist = vi.fn();
        const handlers = {
            onHighlightColorChange,
            onHighlightPreferencePersist,
            onInkColorChange,
            onInkPreferencePersist,
        };

        applyAnnotationColorChange("highlight", true, "green", handlers);
        expect(onHighlightColorChange).toHaveBeenCalledWith("green");
        expect(onHighlightPreferencePersist).toHaveBeenCalledWith("green");
        expect(onInkColorChange).not.toHaveBeenCalled();
        expect(onInkPreferencePersist).not.toHaveBeenCalled();

        applyAnnotationColorChange("pen", true, "red", handlers);
        expect(onInkColorChange).toHaveBeenLastCalledWith("red");
        expect(onInkPreferencePersist).toHaveBeenLastCalledWith("red");
        expect(onHighlightColorChange).toHaveBeenCalledTimes(1);
        expect(onHighlightPreferencePersist).toHaveBeenCalledTimes(1);

        applyAnnotationColorChange("text", true, "purple", handlers);
        expect(onInkColorChange).toHaveBeenLastCalledWith("purple");
        expect(onInkPreferencePersist).toHaveBeenLastCalledWith("purple");

        applyAnnotationColorChange("eraser", true, "red", handlers);
        expect(onInkColorChange).toHaveBeenCalledTimes(2);
        expect(onInkPreferencePersist).toHaveBeenCalledTimes(2);
        expect(onHighlightColorChange).toHaveBeenCalledTimes(1);
        expect(onHighlightPreferencePersist).toHaveBeenCalledTimes(1);
    });

    it("keeps highlight and ink colour selections separate in a wired panel", () => {
        const onInkPreferencePersist = vi.fn();

        function PdfPanelHarness() {
            const [activeTool, setActiveTool] = React.useState<ReaderAnnotationTool>("pen");
            const [inkColor, setInkColor] = React.useState<HighlightColor>("blue");
            const [highlightColor, setHighlightColor] = React.useState<HighlightColor>("yellow");
            return (
                <ReaderAnnotationPanel
                    open
                    format="pdf"
                    activeTool={activeTool}
                    inkColor={inkColor}
                    inkWidth={2}
                    highlightColor={highlightColor}
                    annotationMode={mapAnnotationToolToPdfMode(activeTool, true)}
                    pageNumber={1}
                    totalPages={10}
                    onToolChange={setActiveTool}
                    onColorChange={(color) => applyAnnotationColorChange(activeTool, true, color, {
                        onHighlightColorChange: setHighlightColor,
                        onHighlightPreferencePersist: vi.fn(),
                        onInkColorChange: setInkColor,
                        onInkPreferencePersist,
                    })}
                    onWidthChange={() => { }}
                    onUndo={() => { }}
                    onRedo={() => { }}
                    onClose={() => { }}
                    onPrevPage={() => { }}
                    onNextPage={() => { }}
                />
            );
        }

        const container = render(<PdfPanelHarness />);
        const pressed = () => swatches(container)
            .filter((button) => button.getAttribute("aria-pressed") === "true")
            .map((button) => button.getAttribute("aria-label"));
        const clickSwatch = (label: string) => {
            const button = swatches(container).find((swatch) => swatch.getAttribute("aria-label") === label);
            expect(button, `missing ${label}`).toBeTruthy();
            act(() => { button!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        };
        const clickButton = (label: string) => {
            const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
            expect(button, `missing ${label}`).toBeTruthy();
            act(() => { button!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        };

        expect(pressed()).toEqual(["Blue colour"]);
        clickSwatch("Red colour");
        expect(pressed()).toEqual(["Red colour"]);
        expect(onInkPreferencePersist).toHaveBeenLastCalledWith("red");

        clickButton("Highlight");
        expect(pressed()).toEqual(["Yellow colour"]);
        clickSwatch("Green colour");
        expect(pressed()).toEqual(["Green colour"]);
        expect(onInkPreferencePersist).toHaveBeenCalledTimes(1);

        clickButton("Text");
        expect(pressed()).toEqual(["Red colour"]);
        clickSwatch("Purple colour");
        expect(pressed()).toEqual(["Purple colour"]);
        expect(onInkPreferencePersist).toHaveBeenLastCalledWith("purple");
        expect(onInkPreferencePersist).toHaveBeenCalledTimes(2);
    });

    it("keeps reflow highlight and ink colors independent and persists highlight color", () => {
        const onHighlightPreferencePersist = vi.fn();
        const onInkPreferencePersist = vi.fn();

        function ReflowPanelHarness() {
            const [activeTool, setActiveTool] = React.useState<ReaderAnnotationTool>("highlight");
            const [inkColor, setInkColor] = React.useState<HighlightColor>("blue");
            const [highlightColor, setHighlightColor] = React.useState<HighlightColor>("yellow");
            return (
                <ReaderAnnotationPanel
                    open
                    format="epub"
                    activeTool={activeTool}
                    inkColor={inkColor}
                    inkWidth={2}
                    highlightColor={highlightColor}
                    annotationMode="none"
                    pageNumber={1}
                    totalPages={10}
                    onToolChange={setActiveTool}
                    onColorChange={(color) => applyAnnotationColorChange(activeTool, false, color, {
                        onHighlightColorChange: setHighlightColor,
                        onHighlightPreferencePersist,
                        onInkColorChange: setInkColor,
                        onInkPreferencePersist,
                    })}
                    onWidthChange={() => { }}
                    onUndo={() => { }}
                    onRedo={() => { }}
                    onClose={() => { }}
                    onPrevPage={() => { }}
                    onNextPage={() => { }}
                />
            );
        }

        const container = render(<ReflowPanelHarness />);
        const pressed = () => swatches(container)
            .filter((button) => button.getAttribute("aria-pressed") === "true")
            .map((button) => button.getAttribute("aria-label"));
        const clickSwatch = (label: string) => {
            const button = swatches(container).find((swatch) => swatch.getAttribute("aria-label") === label)!;
            act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        };
        const clickButton = (label: string) => {
            const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
            act(() => { button.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
        };

        expect(pressed()).toEqual(["Yellow colour"]);
        clickSwatch("Purple colour");
        expect(pressed()).toEqual(["Purple colour"]);
        expect(onHighlightPreferencePersist).toHaveBeenLastCalledWith("purple");
        expect(onInkPreferencePersist).not.toHaveBeenCalled();
        expect(container.querySelector<HTMLButtonElement>('button[aria-label="Thin"]')?.disabled).toBe(true);

        clickButton("Pen");
        expect(pressed()).toEqual(["Blue colour"]);
        clickSwatch("Red colour");
        expect(pressed()).toEqual(["Red colour"]);
        expect(onInkPreferencePersist).toHaveBeenLastCalledWith("red");
        expect(onHighlightPreferencePersist).toHaveBeenCalledTimes(1);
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

// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";
import { PageCanvas } from "../src/features/reader/engines/pdf/PdfPageCanvas";
import { annotationToolCursorCss } from "../src/features/reader/lib/annotation-tool-cursors";
import type { Annotation } from "../src/core/types";

// @ts-expect-error React 19 act environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];

function makePage(pageNumber = 99): PDFPageProxy {
    return {
        pageNumber,
        rotate: 0,
        getViewport: ({ scale }: { scale: number }) => ({
            width: 600 * scale,
            height: 800 * scale,
            scale,
        }),
        cleanup: vi.fn(),
    } as unknown as PDFPageProxy;
}

function renderCanvas(mode: "none" | "highlight" | "pen" | "text" | "erase", pageNumber = 99) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    const render = (nextMode: typeof mode, nextPageNumber = pageNumber) => {
        act(() => {
            root.render(
                <PageCanvas
                    page={makePage(nextPageNumber)}
                    scale={1}
                    rotation={0}
                    isRenderActive={false}
                    getRenderPriority={() => 1}
                    annotations={[] as Annotation[]}
                    annotationMode={nextMode}
                    highlightColor="yellow"
                    penColor="blue"
                    penWidth={3}
                    enableTextLayer={false}
                    preferSharpCanvas={false}
                    reduceRenderQuality={false}
                    snapCssToPixels={false}
                    useStreamTextLayer={false}
                    calibrateTextLayerWidths={false}
                />,
            );
        });
    };
    render(mode);
    return {
        root,
        container,
        rerender(modeNext: typeof mode, nextPageNumber = pageNumber) {
            render(modeNext, nextPageNumber);
        },
    };
}

beforeEach(() => {
    vi.stubGlobal("IntersectionObserver", class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
    });
});

afterEach(() => {
    while (roots.length) act(() => roots.pop()!.unmount());
    document.body.innerHTML = "";
    document.head.querySelectorAll("style[data-pdf-cursor-test]").forEach((style) => style.remove());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("PDF highlight page cursor", () => {
    it("marks only highlight-mode page containers and clears the attribute and custom property on switch", () => {
        const highlightCss = annotationToolCursorCss("highlight");
        const harness = renderCanvas("highlight");
        const page = harness.container.querySelector<HTMLElement>(".pdf-page-container")!;
        expect(page.dataset.annotationCursor).toBe("highlight");
        expect(page.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe(highlightCss);

        harness.rerender("text");
        expect(page.hasAttribute("data-annotation-cursor")).toBe(false);
        expect(page.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe("");

        harness.rerender("highlight");
        expect(page.dataset.annotationCursor).toBe("highlight");
        expect(page.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe(highlightCss);

        const next = renderCanvas("highlight", 100);
        const nextPage = next.container.querySelector<HTMLElement>(".pdf-page-container")!;
        expect(nextPage.dataset.annotationCursor).toBe("highlight");
        expect(nextPage.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe(highlightCss);
        next.rerender("none");
        expect(nextPage.hasAttribute("data-annotation-cursor")).toBe(false);
        expect(nextPage.style.getPropertyValue("--pdf-annotation-tool-cursor")).toBe("");
    });

    it("inherits the highlight cursor through text/link layer CSS and restores native cursors after exit", () => {
        const css = readFileSync(resolve("src/features/reader/engines/pdfjs-engine.css"), "utf-8");
        const style = document.createElement("style");
        style.dataset.pdfCursorTest = "true";
        style.textContent = css;
        document.head.appendChild(style);
        const page = document.createElement("div");
        page.className = "pdf-page-container";
        page.dataset.annotationCursor = "highlight";
        page.style.setProperty("--pdf-annotation-tool-cursor", annotationToolCursorCss("highlight"));
        const textLayer = document.createElement("div");
        textLayer.className = "textLayer";
        const span = document.createElement("span");
        span.textContent = "Selectable";
        const br = document.createElement("br");
        const endOfContent = document.createElement("div");
        endOfContent.className = "endOfContent";
        textLayer.append(span, br, endOfContent);
        const link = document.createElement("a");
        link.className = "pdf-link";
        const outside = document.createElement("div");
        outside.className = "reader-chrome cursor-auto";
        page.append(textLayer, link);
        document.body.append(page, outside);

        expect(getComputedStyle(page).cursor).toBe("var(--pdf-annotation-tool-cursor)");
        expect(getComputedStyle(textLayer).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(span).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(br).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(endOfContent).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(link).cursor).toBe(getComputedStyle(page).cursor);
        expect(getComputedStyle(outside).cursor).toBe("auto");

        page.removeAttribute("data-annotation-cursor");
        page.style.removeProperty("--pdf-annotation-tool-cursor");
        expect(getComputedStyle(span).cursor).toBe("text");
        expect(getComputedStyle(link).cursor).toBe("pointer");
    });
});

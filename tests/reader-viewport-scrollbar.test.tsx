// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReaderSettings, ReadingFlow } from "../src/core/types";

const hookMocks = vi.hoisted(() => ({
    useDocumentReader: vi.fn(),
}));

vi.mock("../src/features/reader/hooks/useDocumentReader", () => ({
    useDocumentReader: hookMocks.useDocumentReader,
    default: hookMocks.useDocumentReader,
}));

import { ReaderViewport } from "../src/features/reader/components/ReaderViewport";
import { useSettingsStore } from "../src/core/store";

function makeHookResult() {
    const engine = {
        setInkDrawing: vi.fn(),
        setLayout: vi.fn(),
        setFlow: vi.fn(),
        getSectionFractions: vi.fn(() => []),
        getMediaOverlay: vi.fn(() => null),
        startMediaOverlay: vi.fn(async () => undefined),
    };

    return {
        containerRef: { current: null as HTMLDivElement | null },
        isLoading: false,
        isInitialized: false,
        error: null,
        open: vi.fn(async () => undefined),
        close: vi.fn(),
        next: vi.fn(async () => undefined),
        prev: vi.fn(async () => undefined),
        goTo: vi.fn(async () => undefined),
        goToAnnotation: vi.fn(async () => undefined),
        goToInkAnnotation: vi.fn(async () => undefined),
        goToFraction: vi.fn(),
        goBack: vi.fn(),
        goForward: vi.fn(),
        panBy: vi.fn(),
        canGoBack: false,
        canGoForward: false,
        search: vi.fn(),
        clearSearch: vi.fn(),
        getEngine: () => engine,
        addHighlight: vi.fn(),
        addAnnotation: vi.fn(),
        removeHighlight: vi.fn(),
        addInkAnnotation: vi.fn(async () => undefined),
        removeInkAnnotation: vi.fn(async () => undefined),
        updateInkAnnotation: vi.fn(async () => undefined),
        loadAnnotations: vi.fn(async () => undefined),
        clearSelection: vi.fn(),
        getSelection: vi.fn(() => null),
        getVisibleTextForTts: vi.fn(() => null),
        getAllSectionsForAudio: vi.fn(async () => []),
        getNextPageTextForTts: vi.fn(() => null),
    };
}

describe("ReaderViewport outer scroll ownership", () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;
    let hookResult: ReturnType<typeof makeHookResult>;
    let baseSettings: ReaderSettings;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
        hookResult = makeHookResult();
        hookMocks.useDocumentReader.mockReset();
        hookMocks.useDocumentReader.mockImplementation(() => hookResult);
        baseSettings = useSettingsStore.getState().settings.readerSettings;
    });

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        document.body.innerHTML = "";
        root = null;
        host = null;
        vi.clearAllMocks();
    });

    function renderViewport(flow: ReadingFlow): HTMLElement {
        act(() => {
            root?.render(
                <ReaderViewport
                    file={null}
                    settings={{ ...baseSettings, flow }}
                />,
            );
        });
        const outer = host?.querySelector<HTMLElement>(".reader-viewport");
        if (!outer) throw new Error("reader viewport shell was not rendered");
        return outer;
    }

    it("leaves the outer reader viewport non-scrolling without solid scrollbar classes in Scroll mode", () => {
        const outer = renderViewport("scroll");

        expect(outer.classList.contains("reader-viewport")).toBe(true);
        expect(outer.classList.contains("scrollbar-solid")).toBe(false);
        expect(outer.classList.contains("custom-scrollbar")).toBe(false);
        expect(outer.style.overflow).toBe("hidden");
    });

    it("keeps Paged mode custom-scrollbar and restores the Scroll contract when switching modes", () => {
        let outer = renderViewport("paged");

        expect(outer.classList.contains("custom-scrollbar")).toBe(true);
        expect(outer.classList.contains("scrollbar-solid")).toBe(false);
        expect(outer.style.overflow).toBe("hidden");

        outer = renderViewport("scroll");
        expect(outer.classList.contains("custom-scrollbar")).toBe(false);
        expect(outer.classList.contains("scrollbar-solid")).toBe(false);
        expect(outer.style.overflow).toBe("hidden");
    });
});

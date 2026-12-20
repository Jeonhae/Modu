// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engineMock = vi.hoisted(() => {
    interface CapturedOptions {
        onTextSelected?: (selection: unknown) => void;
        onHighlightActivated?: (selection: unknown) => void;
        onTextSelectionCleared?: () => void;
        onViewportTap?: () => void;
        [key: string]: unknown;
    }
    const instances: Array<{ options: CapturedOptions }> = [];
    class MockFoliateEngine {
        options: CapturedOptions;
        constructor(options: CapturedOptions) {
            this.options = options;
            instances.push(this);
        }
        init() {
            return Promise.resolve();
        }
        destroy() {}
        getAnnotations() {
            return [];
        }
        getSectionFractions() {
            return [];
        }
        canGoBack() {
            return false;
        }
        canGoForward() {
            return false;
        }
    }
    return { instances, MockFoliateEngine };
});

vi.mock("../src/features/reader/engines", () => ({
    FoliateEngine: engineMock.MockFoliateEngine,
}));

import { useDocumentReader } from "../src/features/reader/hooks/useDocumentReader";
import type { ReaderTextSelection } from "../src/features/reader/lib/selection-payload";

interface HarnessCallbacks {
    onTextSelected?: (selection: ReaderTextSelection) => void;
    onHighlightActivated?: (selection: ReaderTextSelection) => void;
    onTextSelectionCleared?: () => void;
}

describe("useDocumentReader callback freshness", () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        engineMock.instances.length = 0;
        host = document.createElement("div");
        document.body.appendChild(host);
        root = createRoot(host);
    });

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        root = null;
        host = null;
        document.body.innerHTML = "";
        vi.restoreAllMocks();
    });

    function Harness(callbacks: HarnessCallbacks) {
        const { containerRef } = useDocumentReader(callbacks);
        return <div ref={containerRef} />;
    }

    it("routes constructor-captured engine callbacks to the latest options after rerender", async () => {
        const initial = {
            onTextSelected: vi.fn(),
            onHighlightActivated: vi.fn(),
            onTextSelectionCleared: vi.fn(),
        };
        const latest = {
            onTextSelected: vi.fn(),
            onHighlightActivated: vi.fn(),
            onTextSelectionCleared: vi.fn(),
        };

        act(() => root?.render(<Harness {...initial} />));
        await act(async () => {
            await Promise.resolve();
        });
        expect(engineMock.instances).toHaveLength(1);
        const captured = engineMock.instances[0].options;
        expect(typeof captured.onTextSelected).toBe("function");
        expect(typeof captured.onHighlightActivated).toBe("function");
        expect(typeof captured.onTextSelectionCleared).toBe("function");

        act(() => root?.render(<Harness {...latest} />));

        const selection = {
            cfi: "epubcfi(/6/2!/4/2)",
            text: "hello",
            position: { x: 10, y: 20, height: 24 },
            frameOrigin: { left: 0, top: 0 },
            viewScale: 1,
        };
        captured.onTextSelected?.(selection);
        captured.onHighlightActivated?.(selection);
        captured.onTextSelectionCleared?.();

        expect(initial.onTextSelected).not.toHaveBeenCalled();
        expect(initial.onHighlightActivated).not.toHaveBeenCalled();
        expect(initial.onTextSelectionCleared).not.toHaveBeenCalled();
        expect(latest.onTextSelected).toHaveBeenCalledWith(selection);
        expect(latest.onHighlightActivated).toHaveBeenCalledWith(selection);
        expect(latest.onTextSelectionCleared).toHaveBeenCalledTimes(1);
    });
});

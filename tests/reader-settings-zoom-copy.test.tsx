// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReaderSettings } from "../src/features/reader/components/ReaderSettings";
import type { ReaderSettings as ReaderSettingsState } from "../src/core/types";

const settings: ReaderSettingsState = {
    theme: "light",
    fontFamily: "original",
    fontSize: 18,
    lineHeight: 1.6,
    letterSpacing: 0,
    paragraphSpacing: 1,
    textAlign: "left",
    hyphenation: false,
    margins: 10,
    flow: "paged",
    layout: "auto",
    brightness: 100,
    fullscreen: false,
    pageAnimation: "slide",
    toolbarAutoHide: false,
    autoHideDelay: 5,
    zoom: 100,
    wordSpacing: 0,
    forcePublisherStyles: false,
    prefetchDistance: 1,
    enableAnimations: false,
    virtualScrolling: false,
    inkColor: "blue",
    inkWidth: 2,
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    host?.remove();
    host = null;
    document.body.innerHTML = "";
});

const buttonByText = (name: RegExp | string) =>
    Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find((button) =>
        typeof name === "string"
            ? button.textContent?.trim() === name
            : name.test(button.textContent?.trim() ?? ""),
    );

const renderSettings = (format: "epub" | "pdf" = "epub") => {
    act(() => {
        root?.render(
            <ReaderSettings
                settings={settings}
                visible
                format={format}
                onClose={vi.fn()}
                onUpdate={vi.fn()}
            />,
        );
    });
};

describe("ReaderSettings Zoom semantics copy", () => {
    it("explains geometric Zoom in the reflow Layout tab", () => {
        renderSettings("epub");
        act(() => buttonByText("Layout")?.click());
        const helper = document.getElementById("reflow-zoom-help");
        expect(helper?.textContent).toBe("Magnifies the page without changing line breaks or pagination.");
        const slider = document.body.querySelector<HTMLInputElement>('input[type="range"][aria-label="Zoom"]');
        expect(slider).not.toBeNull();
        expect(slider?.getAttribute("aria-describedby")).toBe("reflow-zoom-help");
        expect(slider?.min).toBe("100");
        expect(slider?.max).toBe("200");
        expect(slider?.step).toBe("10");
        expect(document.body.querySelector('button[aria-label="Decrease zoom"]')).not.toBeNull();
        expect(document.body.querySelector('button[aria-label="Increase zoom"]')).not.toBeNull();
    });

    it("keeps the fixed-layout Zoom explanation unchanged", () => {
        renderSettings("pdf");
        act(() => buttonByText("Zoom")?.click());
        expect(document.body.textContent).toContain(
            "This document has a fixed layout. Zoom controls replace text-size options.",
        );
        const slider = document.body.querySelector<HTMLInputElement>('input[type="range"][aria-label="Zoom"]');
        expect(slider?.getAttribute("aria-describedby")).toBeNull();
        expect(document.getElementById("reflow-zoom-help")).toBeNull();
        expect(slider?.min).toBe("50");
        expect(slider?.max).toBe("200");
        expect(slider?.step).toBe("10");
        for (const preset of ["100%", "125%", "150%", "200%"]) {
            expect(buttonByText(preset)).toBeDefined();
        }
    });
});

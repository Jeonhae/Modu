// @vitest-environment jsdom
/**
 * Settings on a phone shows every tab at once (a sideways-scrolling row of
 * 10rem tabs hid four of six with no sign they were there), tabs report which
 * one is open, and About shows the Modu lockup, credits the maker correctly,
 * and leaves out upstream support links and developer detail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SettingsPage } from "../src/features/settings/Settings";
import "./test-utils/render-hook";

let container: HTMLDivElement;
let root: Root;

function renderSettings(tab?: string) {
    if (tab) window.sessionStorage.setItem("theorem-settings:active-tab", tab);
    act(() => root.render(createElement(SettingsPage)));
}

beforeEach(() => {
    vi.stubGlobal("__APP_VERSION__", "1.6.2");
    window.sessionStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe("settings tabs", () => {
    it("wrap into a grid on phones instead of scrolling sideways", () => {
        renderSettings();
        const phoneGrid = container.querySelector("div.grid.grid-cols-3.gap-1");
        expect(phoneGrid).not.toBeNull();
        const labels = Array.from(phoneGrid!.querySelectorAll("button")).map((button) => button.textContent?.trim());
        expect(labels).toEqual(["General", "Dictionary", "Devices", "Data & Storage", "Shortcuts", "About", "Help"]);
        expect(container.querySelector(".overflow-x-auto")).toBeNull();
        expect(container.querySelector('[class*="min-w-[10rem]"]')).toBeNull();
    });

    it("mark the open tab as pressed on phones and desktop", () => {
        renderSettings("about");
        const buttonsNamed = (name: string) => Array.from(container.querySelectorAll("button"))
            .filter((button) => button.textContent?.trim() === name);
        const aboutButtons = buttonsNamed("About");
        expect(aboutButtons).toHaveLength(2);
        for (const button of aboutButtons) {
            expect(button.getAttribute("aria-pressed")).toBe("true");
        }
        for (const button of buttonsNamed("General")) {
            expect(button.getAttribute("aria-pressed")).toBe("false");
        }
    });
});

describe("about", () => {
    it("shows the Modu lockup and logo, credits the maker, and leaves out support links and the tech stack", () => {
        renderSettings("about");
        const headings = Array.from(container.querySelectorAll("h2")).map((heading) => heading.textContent);
        expect(headings).toContain("Modu · 墨读");
        expect(headings).not.toContain("Modu");
        const aboutHeading = Array.from(container.querySelectorAll("h2"))
            .find((heading) => heading.textContent === "Modu · 墨读");
        const logo = aboutHeading?.parentElement?.querySelector("img");
        expect(logo).not.toBeNull();
        expect(logo?.getAttribute("width")).toBe("20");

        expect(container.textContent).toContain("Jeonhae · Based on Theorem by Fundamentals");
        expect(container.textContent).not.toContain("Support Theorem");
        expect(container.textContent).not.toMatch(/Buy Me Momo/i);
        expect(container.textContent).not.toContain("React 19 + Tauri 2 + Rust");
        const links = Array.from(container.querySelectorAll("a")).map((link) => link.getAttribute("href"));
        expect(links).toEqual(["https://github.com/Jeonhae/Modu"]);
    });
});

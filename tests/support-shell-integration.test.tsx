// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Sidebar } from "../src/shell/layout/Sidebar";
import { AppTitlebar } from "../src/shell/AppTitlebar";

// @ts-expect-error React 19 act environment flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { mockIsMobile } = vi.hoisted(() => ({
    mockIsMobile: vi.fn(() => false),
}));

vi.mock("../src/core/lib/env", () => ({
    isMobile: () => mockIsMobile(),
    isTauri: () => false,
    isTauriMobile: () => false,
    isTauriDesktop: () => false,
}));

const mounted: Root[] = [];
function render(ui: React.ReactElement) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push(root);
    act(() => root.render(ui));
    return container;
}

afterEach(() => {
    while (mounted.length) act(() => mounted.pop()!.unmount());
    document.body.innerHTML = "";
    mockIsMobile.mockReturnValue(false);
    mockIsMobile.mockClear();
});

describe("Modu shell has no upstream support prompt", () => {
    it("does not render a Buy Me Momo support button in the sidebar", () => {
        const container = render(<Sidebar />);
        expect(container.querySelector('[aria-label*="Buy Me Momo"]')).toBeNull();
        expect(container.textContent).not.toContain("Support Theorem");
    });

    it("does not render a Buy Me Momo support button in the titlebar on mobile", () => {
        mockIsMobile.mockReturnValue(true);
        const container = render(<AppTitlebar title="Modu" />);
        expect(mockIsMobile).toHaveBeenCalled();
        expect(container.querySelector("input")).not.toBeNull();
        expect(container.querySelector('[aria-label*="Buy Me Momo"]')).toBeNull();
        expect(container.querySelector('button[aria-label*="Support"]')).toBeNull();
    });

    it("does not render a Buy Me Momo support button in the titlebar on desktop", () => {
        mockIsMobile.mockReturnValue(false);
        const container = render(<AppTitlebar title="Modu" />);
        expect(mockIsMobile).toHaveBeenCalled();
        expect(container.querySelector("input")).not.toBeNull();
        expect(container.querySelector('[aria-label*="Buy Me Momo"]')).toBeNull();
    });
});

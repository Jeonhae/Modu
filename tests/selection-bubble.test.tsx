// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SelectionBubble } from "../src/features/reader/components/SelectionBubble";

describe("SelectionBubble", () => {
    let root: Root | null = null;
    let host: HTMLDivElement | null = null;

    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        host = document.createElement("div");
        document.body.append(host);
        root = createRoot(host);
    });

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        root = null;
        host = null;
        document.body.innerHTML = "";
    });

    it("offers Copy and Define without highlight colors or Add Note", () => {
        const onCopy = vi.fn();
        const onDefine = vi.fn();
        act(() => {
            root?.render(
                <SelectionBubble
                    selection={{ text: "hello", position: { x: 200, y: 300, height: 20 } }}
                    onCopy={onCopy}
                    onDefine={onDefine}
                />,
            );
        });
        const toolbar = document.body.querySelector('[role="toolbar"][aria-label="Selection actions"]');
        expect(toolbar).toBeTruthy();
        const buttons = Array.from(toolbar!.querySelectorAll("button")).map((button) => button.textContent?.trim());
        expect(buttons).toEqual(["Copy", "Define"]);
        expect(document.body.textContent).not.toContain("Add Note");
        expect(document.body.querySelectorAll('button[aria-label$="colour"]')).toHaveLength(0);

        const buttonsByName = Array.from(toolbar!.querySelectorAll("button"));
        act(() => buttonsByName[0].click());
        act(() => buttonsByName[1].click());
        expect(onCopy).toHaveBeenCalledTimes(1);
        expect(onDefine).toHaveBeenCalledTimes(1);
    });

    it("places the bubble below the selection with a default height when no height is supplied", () => {
        act(() => {
            root?.render(
                <SelectionBubble
                    selection={{ text: "hello", position: { x: 200, y: 20 } }}
                    onCopy={vi.fn()}
                    onDefine={vi.fn()}
                />,
            );
        });
        const toolbar = document.body.querySelector<HTMLElement>('[role="toolbar"]')!;
        expect(toolbar.style.top).toBe("52px");
    });

    it("places the bubble above the selection when y is above the threshold, with the default height", () => {
        act(() => {
            root?.render(
                <SelectionBubble
                    selection={{ text: "hello", position: { x: 200, y: 200 } }}
                    onCopy={vi.fn()}
                    onDefine={vi.fn()}
                />,
            );
        });
        const toolbar = document.body.querySelector<HTMLElement>('[role="toolbar"]')!;
        expect(toolbar.style.top).toBe("192px");
        expect(toolbar.style.transform).toBe("translate(-50%, -100%)");
    });

    it("clamps the bubble horizontally near the viewport edges", () => {
        const widthDescriptor = Object.getOwnPropertyDescriptor(window, "innerWidth");
        Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 600 });
        try {
            const renderAt = (x: number) => {
                act(() => {
                    root?.render(
                        <SelectionBubble
                            selection={{ text: "hello", position: { x, y: 20 } }}
                            onCopy={vi.fn()}
                            onDefine={vi.fn()}
                        />,
                    );
                });
                return document.body.querySelector<HTMLElement>('[role="toolbar"]')!;
            };

            expect(renderAt(5).style.left).toBe("110px");
            expect(renderAt(595).style.left).toBe("490px");
            expect(renderAt(300).style.left).toBe("300px");
        } finally {
            if (widthDescriptor) Object.defineProperty(window, "innerWidth", widthDescriptor);
            else delete (window as unknown as Record<string, unknown>).innerWidth;
        }
    });
});

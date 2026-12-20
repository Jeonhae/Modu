// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { FoliateSelectionController } from "../src/features/reader/engines/foliate-selection";

describe("reflow selection intents", () => {
    afterEach(() => {
        document.body.innerHTML = "";
        vi.restoreAllMocks();
    });

    it("reports an explicit payload for a settled selection and clears on collapse message", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const win = Object.assign(new EventTarget(), {
            matchMedia: () => ({ matches: false }),
            frameElement: { getBoundingClientRect: () => new DOMRect(100, 50, 400, 600) },
        });
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        const range = {
            startContainer: { ownerDocument: doc },
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const view = { renderer: { getContents: () => [{ index: 0, doc }] } };
        const onSelectionCleared = vi.fn();
        const controller = new FoliateSelectionController({
            getView: () => view,
            getBook: () => ({}),
            getViewScale: () => 2,
            getCFIFromRange: () => "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
            onSelectionCleared,
        });
        const callback = vi.fn();
        controller.setupIframeSelectionListener(callback);

        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: {
                type: "foliate-selection",
                sectionIndex: 0,
                text: "hello",
                clientX: 20,
                clientY: 30,
                rect: { left: 10, top: 15, width: 40, height: 18 },
            },
        }));

        expect(callback).toHaveBeenCalledTimes(1);
        const payload = callback.mock.calls[0][0];
        expect(payload).toMatchObject({
            cfi: "epubcfi(/6/2!/4/2,/1:0,/1:5)",
            text: "hello",
            frameOrigin: { left: 100, top: 50 },
            viewScale: 2,
            position: { x: 150, y: 90, height: 24 },
        });

        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection-cleared", sectionIndex: 0 },
        }));
        expect(onSelectionCleared).toHaveBeenCalledTimes(1);
        controller.destroy();
    });

    it("keeps iframe context-menu suppression in the attached selection listener", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const win = Object.assign(new EventTarget(), {
            matchMedia: () => ({ matches: false }),
        });
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        const iframe = {
            contentDocument: doc,
            contentWindow: win,
            getBoundingClientRect: () => new DOMRect(0, 0, 400, 600),
        } as unknown as HTMLIFrameElement;
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: () => "cfi",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        (controller as any).attachSelectionListenersToIframe(iframe, 0, vi.fn());
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        doc.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        controller.destroy();
    });
});

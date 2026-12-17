// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/features/reader/foliate-js-runtime/paginator.js";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";

const iframeSrcDescriptor = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src");

beforeEach(() => {
    // jsdom cannot navigate iframes and fires an automatic about:blank load;
    // suppress navigation so tests control document state before the load event.
    Object.defineProperty(HTMLIFrameElement.prototype, "src", {
        configurable: true,
        get() {
            return iframeSrcDescriptor?.get?.call(this) ?? "";
        },
        set() {},
    });
});

afterEach(() => {
    if (iframeSrcDescriptor) {
        Object.defineProperty(HTMLIFrameElement.prototype, "src", iframeSrcDescriptor);
    }
});

function createPaginator() {
    const paginator = document.createElement("foliate-paginator") as any;
    paginator.open({ dir: "ltr", sections: [], transformTarget: new EventTarget() });
    document.body.appendChild(paginator);
    return paginator;
}

function createOpenPaginator(sections: any[] = []) {
    const paginator = document.createElement("foliate-paginator") as any;
    paginator.open({ dir: "ltr", sections, transformTarget: new EventTarget() });
    document.body.appendChild(paginator);
    return paginator;
}

type ContainerGeometry = {
    width: number;
    height: number;
    clientWidth?: number;
    clientHeight?: number;
    offsetWidth?: number;
    offsetHeight?: number;
};

function mockContainerGeometry(container: HTMLElement, initial: ContainerGeometry) {
    const state = { ...initial };
    Object.defineProperties(container, {
        getBoundingClientRect: {
            configurable: true,
            value: () => new DOMRect(0, 0, state.width, state.height),
        },
        offsetWidth: {
            configurable: true,
            get: () => state.offsetWidth ?? state.width,
        },
        offsetHeight: {
            configurable: true,
            get: () => state.offsetHeight ?? state.height,
        },
        clientWidth: {
            configurable: true,
            get: () => state.clientWidth ?? state.width,
        },
        clientHeight: {
            configurable: true,
            get: () => state.clientHeight ?? state.height,
        },
    });
    return {
        set(patch: Partial<ContainerGeometry>) {
            Object.assign(state, patch);
        },
    };
}

function mockViewGeometry(viewElement: HTMLElement, width: number, height: number) {
    Object.defineProperty(viewElement, "getBoundingClientRect", {
        configurable: true,
        value: () => new DOMRect(0, 0, width, height),
    });
}

function mockScaledViewGeometry(
    paginator: any,
    viewElement: HTMLElement,
    logicalWidth: number,
    logicalHeight: number,
) {
    Object.defineProperty(viewElement, "getBoundingClientRect", {
        configurable: true,
        value: () => {
            const scale = paginator.viewScale;
            return new DOMRect(0, 0, logicalWidth * scale, logicalHeight * scale);
        },
    });
}

function mockScaledScrollExtents(
    container: HTMLElement,
    paginator: any,
    contentWidth: number,
    contentHeight: number,
    viewportWidth = 400,
    viewportHeight = 600,
) {
    Object.defineProperties(container, {
        scrollWidth: {
            configurable: true,
            get: () => Math.max(viewportWidth, contentWidth * paginator.viewScale),
        },
        scrollHeight: {
            configurable: true,
            get: () => Math.max(viewportHeight, contentHeight * paginator.viewScale),
        },
    });
}

function stageElements(frame: HTMLIFrameElement) {
    const viewElement = frame.parentElement as HTMLElement;
    const panStage = viewElement?.parentElement as HTMLElement;
    const scaleStage = panStage?.parentElement as HTMLElement;
    const container = scaleStage?.parentElement as HTMLElement;
    return { viewElement, panStage, scaleStage, container };
}

async function loadSection(
    paginator: any,
    index: number,
    options: {
        previousFrame?: HTMLIFrameElement;
        beforeLoad?: (doc: Document, frame: HTMLIFrameElement) => void;
    } = {},
) {
    const go = paginator.goTo({ index });
    let frame: HTMLIFrameElement | undefined;
    let doc: Document | undefined;
    for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        const currentDoc = paginator.getContents()[0]?.doc as Document | undefined;
        const candidate = currentDoc?.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
        if (candidate && candidate !== options.previousFrame && candidate.tagName === "IFRAME") {
            frame = candidate;
            doc = currentDoc;
            break;
        }
    }
    if (!frame || !doc) throw new Error("section view frame was not created");
    options.beforeLoad?.(doc, frame);
    frame.dispatchEvent(new Event("load"));
    await go;
    return { frame, doc };
}

async function finishSectionNavigation(
    paginator: any,
    go: Promise<void> | undefined,
    previousFrame?: HTMLIFrameElement,
) {
    if (!go) throw new Error("section navigation was not started");
    let frame: HTMLIFrameElement | undefined;
    let doc: Document | undefined;
    for (let attempt = 0; attempt < 20; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        const currentDoc = paginator.getContents()[0]?.doc as Document | undefined;
        const candidate = currentDoc?.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
        if (candidate && candidate !== previousFrame && candidate.tagName === "IFRAME") {
            frame = candidate;
            doc = currentDoc;
            break;
        }
    }
    if (!frame || !doc) throw new Error("section view frame was not created");
    frame.dispatchEvent(new Event("load"));
    await go;
    return { frame, doc };
}

function destroyPaginator(paginator: any) {
    try {
        paginator.destroy?.();
    } finally {
        paginator.remove();
    }
}

function expectFiniteMetrics(paginator: any) {
    for (const key of ["width", "height", "scale", "maxPanX", "maxPanY", "panX", "panY"]) {
        expect(Number.isFinite(paginator.stageMetrics[key])).toBe(true);
    }
    for (const value of [
        paginator.size,
        paginator.viewSize,
        paginator.start,
        paginator.end,
        paginator.page,
        paginator.pages,
    ]) {
        expect(Number.isFinite(value)).toBe(true);
    }
}

describe("Foliate paginator geometric view scale", () => {
    it("uses the identity path at 1 and applies only scale at non-1 values", () => {
        const paginator = createPaginator();
        try {
            expect(paginator.viewScale).toBe(1);
            expect(paginator.viewScaleTransform).toBe("none");
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.viewScale).toBe(1.5);
            expect(paginator.viewScaleTransform).toBe("scale(1.5)");
            paginator.setAttribute("view-scale", "1");
            expect(paginator.viewScale).toBe(1);
            expect(paginator.viewScaleTransform).toBe("none");
        } finally {
            paginator.destroy?.();
        }
    });

    it("sanitizes invalid/zero scale attributes to identity", () => {
        const paginator = createPaginator();
        try {
            for (const value of ["0", "-2", "NaN", "Infinity", "not-a-number"]) {
                paginator.setAttribute("view-scale", value);
                expect(paginator.viewScale).toBe(1);
                expect(paginator.viewScaleTransform).toBe("none");
            }
        } finally {
            paginator.destroy?.();
        }
    });

    it("keeps stage metrics finite when container/section dimensions are zero", () => {
        const paginator = createPaginator();
        try {
            paginator.setAttribute("view-scale", "2");
            const metrics = paginator.stageMetrics;
            for (const key of ["width", "height", "scale", "maxPanX", "maxPanY", "panX", "panY"]) {
                expect(Number.isFinite(metrics[key])).toBe(true);
            }
            expect(metrics).toMatchObject({
                width: 0,
                height: 0,
                scale: 2,
                maxPanX: 0,
                maxPanY: 0,
                panX: 0,
                panY: 0,
            });
        } finally {
            paginator.destroy?.();
        }
    });

    it("uses per-axis scrollbar gutters for scrolled logical viewport and stage bounds", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, scaleStage } = stageElements(frame);
            expect(container.id).toBe("container");
            expect(scaleStage.id).toBe("scale-stage");
            const geometry = mockContainerGeometry(container, {
                width: 400,
                height: 600,
                offsetWidth: 400,
                offsetHeight: 600,
                clientWidth: 390,
                clientHeight: 600,
            });
            paginator.setAttribute("flow", "scrolled");

            // 400x600 border box with only a vertical gutter is 390x600 content.
            expect(paginator.stageMetrics).toMatchObject({ width: 390, height: 600 });
            expect(paginator.size).toBe(600);
            expect(scaleStage.style.width).toBe("390px");
            expect(scaleStage.style.height).toBe("auto");
            expect(scaleStage.style.minHeight).toBe("600px");

            // Adding a horizontal gutter reduces height independently.
            geometry.set({ clientWidth: 390, clientHeight: 590 });
            paginator.render();
            expect(paginator.stageMetrics).toMatchObject({ width: 390, height: 590 });
            expect(paginator.size).toBe(590);
            expect(scaleStage.style.width).toBe("390px");
            expect(scaleStage.style.minHeight).toBe("590px");

            // Fractional border-box sizes stay fractional after subtracting gutters.
            geometry.set({
                width: 1333.8125,
                height: 657,
                offsetWidth: 1334,
                offsetHeight: 657,
                clientWidth: 1324,
                clientHeight: 657,
            });
            paginator.render();
            expect(paginator.stageMetrics.width).toBe(1323.8125);
            expect(paginator.stageMetrics.height).toBe(657);
            expect(scaleStage.style.width).toBe("1323.8125px");
            expect(scaleStage.style.minHeight).toBe("657px");
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("keeps fractional paged viewport dimensions instead of rounding to client sizes", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, scaleStage } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 1333.8125,
                height: 657,
                clientWidth: 1334,
                clientHeight: 657,
            });
            paginator.render();
            expect(paginator.stageMetrics).toMatchObject({
                width: 1333.8125,
                height: 657,
                scale: 1,
            });
            expect(paginator.size).toBe(1333.8125);
            expect(scaleStage.style.width).toBe("1333.8125px");
            expect(scaleStage.style.height).toBe("657px");
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("gives vertical scrolled content a definite height chain while horizontal height grows", async () => {
        const vertical = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        const horizontal = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            vertical.setAttribute("flow", "scrolled");
            const verticalLoaded = await loadSection(vertical, 0, {
                beforeLoad: (doc) => {
                    doc.body.style.writingMode = "vertical-rl";
                },
            });
            const verticalRefs = stageElements(verticalLoaded.frame);
            mockContainerGeometry(verticalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            vertical.render();
            expect(vertical.scrollProp).toBe("scrollLeft");
            expect(vertical.sideProp).toBe("width");
            expect(verticalRefs.scaleStage.style.height).toBe("600px");
            expect(verticalRefs.scaleStage.style.minHeight).toBe("");
            expect(verticalRefs.viewElement.style.height).toBe("100%");
            expect(verticalLoaded.frame.style.height).toBe("100%");

            horizontal.setAttribute("flow", "scrolled");
            const horizontalLoaded = await loadSection(horizontal, 0);
            const horizontalRefs = stageElements(horizontalLoaded.frame);
            mockContainerGeometry(horizontalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            Object.defineProperty(horizontalLoaded.doc.documentElement, "getBoundingClientRect", {
                configurable: true,
                value: () => new DOMRect(0, 0, 400, 1200),
            });
            horizontal.render();
            expect(horizontalRefs.scaleStage.style.height).toBe("auto");
            expect(horizontalRefs.scaleStage.style.minHeight).toBe("600px");
            expect(horizontalRefs.viewElement.style.height).toBe("1200px");
            expect(horizontalLoaded.frame.style.height).toBe("1200px");
        } finally {
            destroyPaginator(vertical);
            destroyPaginator(horizontal);
        }
    });

    it("does not apply finite viewport image caps to 100% scrolled content", async () => {
        const horizontal = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        const vertical = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            horizontal.setAttribute("flow", "scrolled");
            const horizontalLoaded = await loadSection(horizontal, 0, {
                beforeLoad: (doc) => {
                    const img = doc.createElement("img");
                    img.style.maxWidth = "80%";
                    doc.body.appendChild(img);
                },
            });
            const horizontalRefs = stageElements(horizontalLoaded.frame);
            mockContainerGeometry(horizontalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            horizontal.render();
            const horizontalImg = horizontalLoaded.doc.querySelector("img") as HTMLImageElement;
            expect(horizontalImg.style.getPropertyValue("max-height")).toBe("");
            expect(horizontalImg.style.getPropertyValue("max-width")).toBe("80%");

            vertical.setAttribute("flow", "scrolled");
            const verticalLoaded = await loadSection(vertical, 0, {
                beforeLoad: (doc) => {
                    doc.body.style.writingMode = "vertical-rl";
                    const img = doc.createElement("img");
                    img.style.maxHeight = "70%";
                    doc.body.appendChild(img);
                },
            });
            const verticalRefs = stageElements(verticalLoaded.frame);
            mockContainerGeometry(verticalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            vertical.render();
            const verticalImg = verticalLoaded.doc.querySelector("img") as HTMLImageElement;
            expect(verticalImg.style.getPropertyValue("max-height")).toBe("70%");
            expect(verticalImg.style.getPropertyValue("max-width")).toBe("");
        } finally {
            destroyPaginator(horizontal);
            destroyPaginator(vertical);
        }
    });

    it("keeps viewSize logical by dividing transformed element size by viewScale once", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement } = stageElements(frame);
            mockViewGeometry(viewElement, 750, 900);
            expect(paginator.sideProp).toBe("width");
            expect(paginator.viewSize).toBe(750);

            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.viewSize).toBe(500);

            paginator.setAttribute("flow", "scrolled");
            expect(paginator.sideProp).toBe("height");
            expect(paginator.viewSize).toBe(600);

            paginator.setAttribute("view-scale", "2");
            expect(paginator.viewSize).toBe(450);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("keeps paged and scrolled extents logical across 50/100/150/200 percent scales", async () => {
        const paged = createOpenPaginator([{ load: async () => "about:blank" }]);
        const scrolled = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            scrolled.setAttribute("flow", "scrolled");
            const pagedLoaded = await loadSection(paged, 0);
            const scrolledLoaded = await loadSection(scrolled, 0);
            const pagedRefs = stageElements(pagedLoaded.frame);
            const scrolledRefs = stageElements(scrolledLoaded.frame);
            for (const container of [pagedRefs.container, scrolledRefs.container]) {
                mockContainerGeometry(container, {
                    width: 400,
                    height: 600,
                    clientWidth: 400,
                    clientHeight: 600,
                    offsetWidth: 400,
                    offsetHeight: 600,
                });
            }
            mockViewGeometry(pagedRefs.viewElement, 3000, 900);
            mockViewGeometry(scrolledRefs.viewElement, 400, 1800);
            await paged.scrollToAnchor(0);
            await scrolled.scrollToAnchor(0);
            const cases = [
                { value: "0.5", scale: 0.5, pagedPages: 15 },
                { value: "1", scale: 1, pagedPages: 8 },
                { value: "1.5", scale: 1.5, pagedPages: 5 },
                { value: "2", scale: 2, pagedPages: 4 },
            ];
            for (const { value, scale, pagedPages } of cases) {
                paged.setAttribute("view-scale", value);
                expect(paged.viewScale).toBe(scale);
                expect(paged.viewScaleTransform).toBe(scale === 1 ? "none" : `scale(${scale})`);
                expect(paged.stageMetrics).toMatchObject({
                    width: 400,
                    height: 600,
                    scale,
                    maxPanX: Math.max(0, 400 * scale - 400),
                    maxPanY: Math.max(0, 600 * scale - 600),
                });
                expect(paged.size).toBe(400);
                expect(paged.viewSize).toBeCloseTo(3000 / scale, 6);
                expect(paged.pages).toBe(pagedPages);
                expect(paged.start).toBe(400);
                expect(paged.end).toBe(800);

                scrolled.setAttribute("view-scale", value);
                await scrolled.scrollToAnchor(0);
                expect(scrolled.viewScale).toBe(scale);
                expect(scrolled.viewScaleTransform).toBe(
                    scale === 1
                        ? "none"
                        : scale < 1
                            ? `translate(${(400 * (1 - scale)) / 2}px, 0px) scale(${scale})`
                            : `scale(${scale})`,
                );
                expect(scrolled.stageMetrics).toMatchObject({
                    width: 400,
                    height: 600,
                    scale,
                    maxPanX: Math.max(0, 400 * scale - 400),
                    maxPanY: Math.max(0, 600 * scale - 600),
                });
                expect(scrolled.size).toBeCloseTo(600 / scale, 6);
                expect(scrolled.viewSize).toBeCloseTo(1800 / scale, 6);
                expect(scrolled.start).toBe(0);
                expect(scrolled.end).toBeCloseTo(600 / scale, 6);
            }
        } finally {
            destroyPaginator(paged);
            destroyPaginator(scrolled);
        }
    });

    it("applies a pre-set view-scale to the stage before the first section loads", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            paginator.setAttribute("view-scale", "1.5");
            const go = paginator.goTo({ index: 0 });
            let frame: HTMLIFrameElement | undefined;
            for (let attempt = 0; attempt < 20; attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 0));
                const currentDoc = paginator.getContents()[0]?.doc as Document | undefined;
                const candidate = currentDoc?.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
                if (candidate && candidate.tagName === "IFRAME") {
                    frame = candidate;
                    break;
                }
            }
            if (!frame) throw new Error("section view frame was not created");
            const refs = stageElements(frame);
            expect(refs.scaleStage.style.transform).toBe("scale(1.5)");
            expect(refs.scaleStage.style.willChange).toBe("transform");
            expect(refs.viewElement.parentElement).toBe(refs.panStage);
            frame.dispatchEvent(new Event("load"));
            await go;
            expect(stageElements(frame).scaleStage.style.transform).toBe("scale(1.5)");
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("resets paged pan for initial scrolled open when view-scale precedes flow before section load", async () => {
        const originalAttachShadow = Element.prototype.attachShadow;
        for (const [value, scale, expectedStage] of [
            ["0.5", 0.5, "translate(100px, 0px) scale(0.5)"],
            ["1.5", 1.5, "scale(1.5)"],
            ["2", 2, "scale(2)"],
        ] as const) {
            let root: ShadowRoot | undefined;
            const shadowSpy = vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (
                this: Element,
                init: ShadowRootInit,
            ) {
                const created = originalAttachShadow.call(this, init);
                root = created;
                return created;
            });
            let paginator: any;
            try {
                paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
            } finally {
                shadowSpy.mockRestore();
            }
            try {
                const container = root!.getElementById("container") as HTMLElement;
                const panStage = root!.getElementById("pan-stage") as HTMLElement;
                mockContainerGeometry(container, {
                    width: 400,
                    height: 600,
                    clientWidth: 400,
                    clientHeight: 600,
                    offsetWidth: 400,
                    offsetHeight: 600,
                });
                // Engine open ordering risk: view-scale is applied while the
                // paginator is still paged, creating a center pan.
                paginator.setAttribute("view-scale", value);
                if (scale > 1) {
                    expect(paginator.getStagePan()).not.toEqual({ x: 0, y: 0 });
                }
                paginator.setAttribute("flow", "scrolled");
                // Flow switch resets paged pan even before any view exists.
                expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
                expect(panStage.style.transform).toBe("");

                const { frame } = await loadSection(paginator, 0, {
                    beforeLoad: (_doc, loadedFrame) => {
                        mockScaledViewGeometry(
                            paginator,
                            loadedFrame.parentElement as HTMLElement,
                            400,
                            2400,
                        );
                    },
                });
                const refs = stageElements(frame);
                mockScaledScrollExtents(container, paginator, 400, 2400);
                expect(paginator.viewScale).toBe(scale);
                expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
                expect(refs.panStage.style.transform).toBe("");
                expect(refs.viewElement.style.transform).toBe("");
                expect(refs.scaleStage.style.transform).toBe(expectedStage);
                expect(container.scrollTop).toBe(0);
            } finally {
                destroyPaginator(paginator!);
            }
        }
    });

    it("applies flow before view-scale in engine sync settings", () => {
        const engine = new FoliateEngine({});
        try {
            const calls: Array<[string, string]> = [];
            const renderer = {
                setAttribute: vi.fn((name: string, value: string) => {
                    calls.push([name, value]);
                }),
                removeAttribute: vi.fn(),
                getContents: () => [],
                render: vi.fn(),
                size: 1,
            };
            const view = Object.assign(new EventTarget(), { renderer }) as any;
            Object.assign(engine as any, {
                view,
                flow: "scroll",
                layout: "auto",
                zoom_level: 1.5,
                format: "epub",
                isFixedLayoutFormat: false,
            });
            (engine as any).applySettingsSync(true);
            const flowIndex = calls.findIndex(([name, value]) =>
                name === "flow" && value === "scrolled");
            const scaleIndex = calls.findIndex(([name, value]) =>
                name === "view-scale" && value === "1.5");
            expect(flowIndex).toBeGreaterThanOrEqual(0);
            expect(scaleIndex).toBeGreaterThan(flowIndex);
        } finally {
            engine.destroy();
        }
    });

    it("keeps stage metrics finite for huge finite view scales", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1e308");
            expect(paginator.viewScale).toBe(1e308);
            expectFiniteMetrics(paginator);
            expect(paginator.stageMetrics.maxPanX).toBeGreaterThan(0);
            expect(paginator.stageMetrics.maxPanX).toBeLessThanOrEqual(Number.MAX_VALUE);
            expect(paginator.stageMetrics.maxPanY).toBeLessThanOrEqual(Number.MAX_VALUE);
            expect(Number.isFinite(paginator.panScrollbarState.overflowX)).toBe(true);
            expect(Number.isFinite(paginator.panScrollbarState.overflowY)).toBe(true);

            paginator.setAttribute("flow", "scrolled");
            expectFiniteMetrics(paginator);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("converts scrolled logical offsets to scaled visual scroll positions", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 500, 1000);
            paginator.setAttribute("view-scale", "2");
            paginator.setAttribute("flow", "scrolled");
            expect(paginator.scrollProp).toBe("scrollTop");
            expect(paginator.sideProp).toBe("height");
            expect(paginator.viewSize).toBe(500);

            const events: any[] = [];
            paginator.addEventListener("relocate", (e: CustomEvent) => events.push(e.detail));
            await paginator.scrollToAnchor(0.5);
            expect(container.scrollTop).toBe(500);
            expect(paginator.start).toBe(250);
            expect(events.at(-1).fraction).toBeCloseTo(0.5, 6);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("preserves vertical scrolled sign and axis properties at non-1 scale", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0, {
                beforeLoad: (doc) => {
                    doc.body.style.writingMode = "vertical-rl";
                },
            });
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 1000, 500);
            paginator.setAttribute("view-scale", "2");
            paginator.setAttribute("flow", "scrolled");
            expect(paginator.scrollProp).toBe("scrollLeft");
            expect(paginator.sideProp).toBe("width");
            expect(paginator.viewSize).toBe(500);

            const events: any[] = [];
            paginator.addEventListener("relocate", (e: CustomEvent) => events.push(e.detail));
            await paginator.scrollToAnchor(0.5);
            expect(container.scrollLeft).toBe(-500);
            expect(paginator.start).toBe(250);
            expect(events.at(-1).fraction).toBeCloseTo(0.5, 6);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("preserves RTL paged logical page translation and axis properties", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0, {
                beforeLoad: (doc) => {
                    doc.body.dir = "rtl";
                },
            });
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.scrollProp).toBe("scrollLeft");
            expect(paginator.sideProp).toBe("width");
            expect(paginator.viewSize).toBe(2000);
            expect(paginator.pages).toBe(5);

            await paginator.scrollToAnchor(0.5);
            expect(paginator.start).toBe(800);
            expect(paginator.page).toBe(2);
            expect(viewElement.style.transform).toBe("translate3d(800px, 0, 0)");

            paginator.setAttribute("flow", "scrolled");
            expect(paginator.scrollProp).toBe("scrollTop");
            expect(paginator.sideProp).toBe("height");
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("clamps pan and updates the pan transform when viewport bounds shrink", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container, scaleStage, panStage } = stageElements(frame);
            expect(panStage.id).toBe("pan-stage");
            const geometry = mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            paginator.setAttribute("view-scale", "1.5");
            expect(scaleStage.style.transform).toBe("scale(1.5)");
            expect(scaleStage.style.willChange).toBe("transform");
            expect(paginator.stageMetrics).toMatchObject({
                width: 400,
                height: 600,
                scale: 1.5,
                maxPanX: 200,
                maxPanY: 300,
            });

            paginator.setStagePan(99999, 99999);
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });
            expect(panStage.style.transform).toBe(
                `translate3d(${-200 / 1.5}px, ${-300 / 1.5}px, 0)`,
            );
            expect(paginator.stageMetrics.panX).toBe(200);
            expect(paginator.stageMetrics.panY).toBe(300);

            geometry.set({
                width: 200,
                height: 300,
                clientWidth: 200,
                clientHeight: 300,
                offsetWidth: 200,
                offsetHeight: 300,
            });
            paginator.render();
            expect(paginator.stageMetrics).toMatchObject({ maxPanX: 100, maxPanY: 150 });
            // A viewport resize reflows the base layout, so stale paged pan
            // resets to the anchored page origin and clamps.
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(panStage.style.transform).toBe("");
            paginator.setStagePan(99999, 99999);
            expect(paginator.getStagePan()).toEqual({ x: 100, y: 150 });
            expect(panStage.style.transform).toBe(
                `translate3d(${-100 / 1.5}px, ${-150 / 1.5}px, 0)`,
            );

            paginator.scrollStageBy(Infinity, Number.NaN);
            expect(paginator.getStagePan()).toEqual({ x: 100, y: 150 });
            paginator.resetStagePan();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(panStage.style.transform).toBe("");
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("keeps the static stage across section replacement without reparenting loaded iframes", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const first = await loadSection(paginator, 0);
            const firstRefs = stageElements(first.frame);
            expect(firstRefs.viewElement.parentElement).toBe(firstRefs.panStage);
            expect(firstRefs.panStage.parentElement).toBe(firstRefs.scaleStage);
            expect(firstRefs.scaleStage.parentElement).toBe(firstRefs.container);
            mockContainerGeometry(firstRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            paginator.setAttribute("view-scale", "1.5");
            paginator.setStagePan(20, 30);
            expect(paginator.getStagePan()).toEqual({ x: 20, y: 30 });

            const go = paginator.goTo({ index: 1 });
            let secondFrame: HTMLIFrameElement | undefined;
            let secondDoc: Document | undefined;
            for (let attempt = 0; attempt < 20; attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 0));
                const currentDoc = paginator.getContents()[0]?.doc as Document | undefined;
                const candidate = currentDoc?.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
                if (candidate && candidate !== first.frame && candidate.tagName === "IFRAME") {
                    secondFrame = candidate;
                    secondDoc = currentDoc;
                    break;
                }
            }
            expect(secondFrame).toBeDefined();
            expect(secondDoc).toBeDefined();
            // The new view mounts inside the persistent pan stage before load.
            expect(secondFrame!.parentElement?.parentElement).toBe(firstRefs.panStage);
            expect(firstRefs.scaleStage.style.transform).toBe("scale(1.5)");
            expect(paginator.getStagePan()).toEqual({ x: 20, y: 30 });
            expect(first.frame.parentElement).toBe(firstRefs.viewElement);

            secondFrame!.dispatchEvent(new Event("load"));
            await go;
            const secondViewElement = secondFrame!.parentElement as HTMLElement;
            expect(secondViewElement).not.toBe(firstRefs.viewElement);
            expect(secondViewElement.parentElement).toBe(firstRefs.panStage);
            expect(firstRefs.panStage.parentElement).toBe(firstRefs.scaleStage);
            expect(firstRefs.scaleStage.parentElement).toBe(firstRefs.container);
            expect(first.frame.parentElement).toBe(firstRefs.viewElement);
            expect(firstRefs.viewElement.isConnected).toBe(false);
            expect(firstRefs.scaleStage.style.transform).toBe("scale(1.5)");
            // Explicit numeric section navigation resets paged pan; only the
            // persistent stage and scale lifecycle carry across replacement.
            expect(paginator.getContents()[0].index).toBe(1);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("resets paged pan on explicit section methods and numeric goTo navigation", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const first = await loadSection(paginator, 0);
            const { container } = stageElements(first.frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            paginator.setAttribute("view-scale", "1.5");

            paginator.setStagePan(100, 150);
            const next = await finishSectionNavigation(paginator, paginator.nextSection(), first.frame);
            expect(paginator.getContents()[0].index).toBe(1);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(stageElements(next.frame).scaleStage.style.transform).toBe("scale(1.5)");

            paginator.setStagePan(80, 90);
            const prev = await finishSectionNavigation(paginator, paginator.prevSection(), next.frame);
            expect(paginator.getContents()[0].index).toBe(0);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            paginator.setStagePan(70, 80);
            const last = await finishSectionNavigation(paginator, paginator.lastSection(), prev.frame);
            expect(paginator.getContents()[0].index).toBe(3);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            paginator.setStagePan(60, 70);
            const firstSection = await finishSectionNavigation(paginator, paginator.firstSection(), last.frame);
            expect(paginator.getContents()[0].index).toBe(0);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            paginator.setStagePan(50, 60);
            const numeric = await finishSectionNavigation(
                paginator,
                paginator.goTo({ index: 2 }),
                firstSection.frame,
            );
            expect(paginator.getContents()[0].index).toBe(2);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(stageElements(numeric.frame).viewElement.isConnected).toBe(true);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("keeps getters finite and relocate safe for failed and zero-size sections", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const failed = createOpenPaginator([
            { load: async () => { throw new Error("boom"); } },
        ]);
        const degenerate = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            await expect(failed.goTo({ index: 0 })).resolves.toBeUndefined();
            expect(failed.getContents()).toEqual([]);
            expectFiniteMetrics(failed);
            const failedEvents: any[] = [];
            failed.addEventListener("relocate", (e: CustomEvent) => failedEvents.push(e.detail));
            await expect(failed.scrollToAnchor(0.5)).resolves.toBeUndefined();
            expect(failedEvents.at(-1)).toMatchObject({ range: null, fraction: 0 });
            expectFiniteMetrics(failed);

            const loaded = await loadSection(degenerate, 0);
            const { frame, doc } = loaded;
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 0,
                height: 0,
                clientWidth: 0,
                clientHeight: 0,
                offsetWidth: 0,
                offsetHeight: 0,
            });
            mockViewGeometry(viewElement, 0, 0);
            degenerate.setAttribute("flow", "scrolled");
            const degradeEvents: any[] = [];
            degenerate.addEventListener("relocate", (e: CustomEvent) => degradeEvents.push(e.detail));
            doc.documentElement.removeChild(doc.body);
            await expect(degenerate.scrollToAnchor(0.5)).resolves.toBeUndefined();
            expect(degradeEvents.at(-1)).toMatchObject({ range: null, fraction: 0 });
            expectFiniteMetrics(degenerate);
        } finally {
            warn.mockRestore();
            destroyPaginator(failed);
            destroyPaginator(degenerate);
        }
    });

    it("shows paged pan scrollbars only while zoomed and wheel deltas pan the stage", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container } = stageElements(frame);
            const barX = container.querySelector("#pan-scrollbar-x") as HTMLElement;
            const barY = container.querySelector("#pan-scrollbar-y") as HTMLElement;
            expect(barX).not.toBeNull();
            expect(barY).not.toBeNull();
            expect(barX.hidden).toBe(true);
            expect(barY.hidden).toBe(true);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });

            paginator.setAttribute("view-scale", "1.5");
            expect(barX.hidden).toBe(false);
            expect(barY.hidden).toBe(false);
            expect(paginator.panScrollbarState).toEqual({ overflowX: 200, overflowY: 300 });
            paginator.resetStagePan();

            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => starts.push(e));
            const event = new WheelEvent("wheel", {
                deltaX: 10,
                deltaY: 30,
                bubbles: true,
                cancelable: true,
            });
            container.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 10, y: 30 });
            expect(starts).toHaveLength(1);
            expect(starts[0].bubbles).toBe(true);
            expect(starts[0].composed).toBe(true);

            paginator.setAttribute("flow", "scrolled");
            expect(barX.hidden).toBe(true);
            expect(barY.hidden).toBe(true);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("routes wheel panning from the loaded iframe document and detaches it on replace and destroy", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
            { load: async () => "about:blank" },
        ]);
        try {
            const first = await loadSection(paginator, 0);
            const firstRefs = stageElements(first.frame);
            mockContainerGeometry(firstRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();
            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => starts.push(e));

            const docWheel = new WheelEvent("wheel", {
                deltaX: 11,
                deltaY: 22,
                bubbles: true,
                cancelable: true,
            });
            first.doc.body.dispatchEvent(docWheel);
            expect(docWheel.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 11, y: 22 });
            expect(starts).toHaveLength(1);

            paginator.resetStagePan();
            const go = paginator.goTo({ index: 1 });
            let secondFrame: HTMLIFrameElement | undefined;
            let secondDoc: Document | undefined;
            for (let attempt = 0; attempt < 20; attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 0));
                const currentDoc = paginator.getContents()[0]?.doc as Document | undefined;
                const candidate = currentDoc?.defaultView?.frameElement as HTMLIFrameElement | null | undefined;
                if (candidate && candidate !== first.frame && candidate.tagName === "IFRAME") {
                    secondFrame = candidate;
                    secondDoc = currentDoc;
                    break;
                }
            }
            expect(secondFrame).toBeDefined();
            expect(secondDoc).toBeDefined();
            secondFrame!.dispatchEvent(new Event("load"));
            await go;
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            const staleWheel = new WheelEvent("wheel", {
                deltaX: 7,
                deltaY: 8,
                bubbles: true,
                cancelable: true,
            });
            first.doc.body.dispatchEvent(staleWheel);
            expect(staleWheel.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(starts).toHaveLength(1);

            const newWheel = new WheelEvent("wheel", {
                deltaX: 5,
                deltaY: 7,
                bubbles: true,
                cancelable: true,
            });
            secondDoc!.body.dispatchEvent(newWheel);
            expect(newWheel.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 5, y: 7 });
            expect(starts).toHaveLength(2);

            paginator.destroy();
            const afterDestroy = new WheelEvent("wheel", {
                deltaX: 3,
                deltaY: 4,
                bubbles: true,
                cancelable: true,
            });
            secondDoc!.body.dispatchEvent(afterDestroy);
            expect(afterDestroy.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 5, y: 7 });
            expect(starts).toHaveLength(2);

            const afterDestroyContainer = new WheelEvent("wheel", {
                deltaX: 3,
                deltaY: 4,
                bubbles: true,
                cancelable: true,
            });
            firstRefs.container.dispatchEvent(afterDestroyContainer);
            expect(afterDestroyContainer.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 5, y: 7 });
            expect(starts).toHaveLength(2);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("anchors pan scrollbars inside the clipped paged container and matches thumb and track geometry", async () => {
        const originalAttachShadow = Element.prototype.attachShadow;
        let root: ShadowRoot | undefined;
        const shadowSpy = vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (
            this: Element,
            init: ShadowRootInit,
        ) {
            const created = originalAttachShadow.call(this, init);
            root = created;
            return created;
        });
        let paginator: any;
        try {
            paginator = createOpenPaginator([
                { load: async () => "about:blank" },
            ]);
        } finally {
            shadowSpy.mockRestore();
        }
        try {
            expect(root).toBeDefined();
            const style = root!.querySelector("style") as HTMLStyleElement;
            const rules = Array.from(style.sheet?.cssRules ?? []) as CSSStyleRule[];
            const ruleFor = (selector: string) =>
                rules.find((rule) =>
                    rule.selectorText?.split(",").map((part) => part.trim()).includes(selector));
            expect(ruleFor("#container")?.style.position).toBe("relative");
            expect(ruleFor("#pan-scrollbar-x")?.style.position).toBe("absolute");
            expect(ruleFor("#pan-scrollbar-y")?.style.position).toBe("absolute");

            const { frame } = await loadSection(paginator, 0);
            const { container } = stageElements(frame);
            const barX = container.querySelector("#pan-scrollbar-x") as HTMLElement;
            const barY = container.querySelector("#pan-scrollbar-y") as HTMLElement;
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            Object.defineProperty(barX, "clientWidth", { configurable: true, value: 400 });
            Object.defineProperty(barY, "clientHeight", { configurable: true, value: 600 });
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();

            const thumbX = barX.firstElementChild as HTMLElement;
            const thumbY = barY.firstElementChild as HTMLElement;
            const thumbWidth = 400 * (400 / (400 + 200));
            const thumbHeight = 600 * (600 / (600 + 300));
            expect(Number.parseFloat(thumbX.style.width)).toBeCloseTo(thumbWidth, 6);
            expect(Number.parseFloat(thumbY.style.height)).toBeCloseTo(thumbHeight, 6);

            paginator.setStagePan(100, 150);
            const trackX = 400 - thumbWidth;
            const trackY = 600 - thumbHeight;
            expect(thumbX.style.transform).toBe(`translateX(${0.5 * trackX}px)`);
            expect(thumbY.style.transform).toBe(`translateY(${0.5 * trackY}px)`);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("drags pan scrollbar thumbs from client coordinates with pointer capture cleanup", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container } = stageElements(frame);
            const barX = container.querySelector("#pan-scrollbar-x") as HTMLElement;
            const barY = container.querySelector("#pan-scrollbar-y") as HTMLElement;
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            Object.defineProperty(barX, "clientWidth", { configurable: true, value: 400 });
            Object.defineProperty(barY, "clientHeight", { configurable: true, value: 600 });
            const setCaptureX = vi.fn();
            const releaseCaptureX = vi.fn();
            const setCaptureY = vi.fn();
            const releaseCaptureY = vi.fn();
            (barX as any).setPointerCapture = setCaptureX;
            (barX as any).releasePointerCapture = releaseCaptureX;
            (barY as any).setPointerCapture = setCaptureY;
            (barY as any).releasePointerCapture = releaseCaptureY;
            paginator.setAttribute("view-scale", "1.5");
            paginator.resetStagePan();

            const dispatchPointer = (
                target: EventTarget,
                type: string,
                props: Record<string, unknown> = {},
            ) => {
                const event = new Event(type, { bubbles: true, cancelable: true });
                for (const [key, value] of Object.entries(props)) {
                    Object.defineProperty(event, key, { configurable: true, value });
                }
                target.dispatchEvent(event);
                return event;
            };

            const down = dispatchPointer(barX, "pointerdown", {
                pointerId: 3,
                clientX: 100,
                clientY: 10,
            });
            expect(down.defaultPrevented).toBe(true);
            expect(setCaptureX).toHaveBeenCalledWith(3);

            const trackX = 400 - 400 * (400 / 600);
            dispatchPointer(barX, "pointermove", {
                pointerId: 99,
                clientX: 500,
                clientY: 10,
                movementX: 999,
            });
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            dispatchPointer(barX, "pointermove", {
                pointerId: 3,
                clientX: 140,
                clientY: 10,
                movementX: undefined,
            });
            const expectedX = (40 / trackX) * 200;
            expect(paginator.getStagePan().x).toBeCloseTo(expectedX, 6);
            expect(paginator.getStagePan().y).toBe(0);

            dispatchPointer(barX, "pointerup", {
                pointerId: 3,
                clientX: 140,
                clientY: 10,
            });
            expect(releaseCaptureX).toHaveBeenCalledWith(3);
            dispatchPointer(barX, "pointermove", {
                pointerId: 3,
                clientX: 200,
                clientY: 10,
            });
            expect(paginator.getStagePan().x).toBeCloseTo(expectedX, 6);

            dispatchPointer(barY, "pointerdown", {
                pointerId: 5,
                clientX: 10,
                clientY: 100,
            });
            expect(setCaptureY).toHaveBeenCalledWith(5);
            dispatchPointer(barY, "lostpointercapture", { pointerId: 5 });
            dispatchPointer(barY, "pointermove", {
                pointerId: 5,
                clientX: 10,
                clientY: 250,
            });
            expect(paginator.getStagePan().y).toBe(0);

            dispatchPointer(barY, "pointerdown", {
                pointerId: 6,
                clientX: 10,
                clientY: 100,
            });
            const trackY = 600 - 600 * (600 / 900);
            dispatchPointer(barY, "pointermove", {
                pointerId: 6,
                clientX: 10,
                clientY: 150,
                movementY: undefined,
            });
            const expectedY = (50 / trackY) * 300;
            expect(paginator.getStagePan().y).toBeCloseTo(expectedY, 6);
            dispatchPointer(barY, "pointercancel", {
                pointerId: 6,
                clientX: 10,
                clientY: 150,
            });
            expect(releaseCaptureY).toHaveBeenCalledWith(6);
            dispatchPointer(barY, "pointermove", {
                pointerId: 6,
                clientX: 10,
                clientY: 300,
            });
            expect(paginator.getStagePan().y).toBeCloseTo(expectedY, 6);

            paginator.setAttribute("view-scale", "1.5");
            expect(barX.hidden).toBe(false);
            paginator.setStagePan(20, 30);
            dispatchPointer(barX, "pointerdown", {
                pointerId: 7,
                clientX: 100,
                clientY: 10,
            });
            paginator.setAttribute("view-scale", "1");
            expect(barX.hidden).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            dispatchPointer(barX, "pointermove", {
                pointerId: 7,
                clientX: 200,
                clientY: 10,
            });
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("clamps pan scrollbar thumbs to 24px and honors line and page wheel delta units", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            const barX = container.querySelector("#pan-scrollbar-x") as HTMLElement;
            const barY = container.querySelector("#pan-scrollbar-y") as HTMLElement;
            Object.defineProperty(barX, "clientWidth", { configurable: true, value: 400 });
            Object.defineProperty(barY, "clientHeight", { configurable: true, value: 600 });
            const thumbX = barX.firstElementChild as HTMLElement;
            const thumbY = barY.firstElementChild as HTMLElement;

            paginator.setAttribute("view-scale", "50");
            expect(thumbX.style.width).toBe("24px");
            expect(thumbY.style.height).toBe("24px");

            paginator.setAttribute("view-scale", "3");
            expect(paginator.stageMetrics).toMatchObject({ maxPanX: 800, maxPanY: 1200 });
            paginator.resetStagePan();

            const lineWheel = new WheelEvent("wheel", {
                deltaX: 2,
                deltaY: 3,
                deltaMode: 1,
                bubbles: true,
                cancelable: true,
            });
            container.dispatchEvent(lineWheel);
            expect(lineWheel.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 32, y: 48 });

            paginator.resetStagePan();
            const pageWheel = new WheelEvent("wheel", {
                deltaX: 1,
                deltaY: 1,
                deltaMode: 2,
                bubbles: true,
                cancelable: true,
            });
            container.dispatchEvent(pageWheel);
            expect(pageWheel.defaultPrevented).toBe(true);
            expect(paginator.getStagePan()).toEqual({ x: 800, y: 800 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("ignores ctrl-wheel, fit-scale wheel, and scrolled wheel events", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => starts.push(e));

            const fitWheel = new WheelEvent("wheel", {
                deltaX: 10,
                deltaY: 20,
                bubbles: true,
                cancelable: true,
            });
            container.dispatchEvent(fitWheel);
            expect(fitWheel.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(starts).toHaveLength(0);

            paginator.setAttribute("view-scale", "1.5");
            expect(starts).toHaveLength(1);
            paginator.resetStagePan();
            starts.length = 0;
            const ctrlWheel = new WheelEvent("wheel", {
                deltaX: 10,
                deltaY: 20,
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
            });
            container.dispatchEvent(ctrlWheel);
            expect(ctrlWheel.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(starts).toHaveLength(0);

            const metaWheel = new WheelEvent("wheel", {
                deltaX: 10,
                deltaY: 20,
                metaKey: true,
                bubbles: true,
                cancelable: true,
            });
            container.dispatchEvent(metaWheel);
            expect(metaWheel.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(starts).toHaveLength(0);

            paginator.setAttribute("flow", "scrolled");
            const scrolledWheel = new WheelEvent("wheel", {
                deltaX: 10,
                deltaY: 20,
                bubbles: true,
                cancelable: true,
            });
            container.dispatchEvent(scrolledWheel);
            expect(scrolledWheel.defaultPrevented).toBe(false);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(starts).toHaveLength(0);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("resets stale paged pan for anchor navigation and reveals element targets", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.pages).toBe(5);

            paginator.setStagePan(120, 180);
            expect(paginator.getStagePan()).toEqual({ x: 120, y: 180 });
            await paginator.goTo({ index: 0, anchor: 0.5 });
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(paginator.page).toBe(2);

            paginator.setStagePan(50, 60);
            await paginator.scrollToAnchor(0.5);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(paginator.page).toBe(2);

            paginator.setStagePan(80, 90);
            const anchor = doc.createElement("span");
            anchor.textContent = "target";
            doc.body.appendChild(anchor);
            Object.defineProperty(anchor, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(1200, 0, 10, 10)],
            });
            await paginator.scrollToAnchor(anchor);
            // The target page is centered/clamped into view instead of
            // keeping the stale pan from the previous page.
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 0 });
            expect(paginator.page).toBe(3);

            paginator.setStagePan(40, 50);
            await paginator.goTo({ index: 0, anchor: () => 0.5 });
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("brings rect navigation targets into view with clamped page pan at non-1 scale", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            paginator.setStagePan(20, 30);

            const ltrAnchor = doc.createElement("span");
            ltrAnchor.textContent = "target";
            doc.body.appendChild(ltrAnchor);
            Object.defineProperty(ltrAnchor, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(700, 500, 20, 20)],
            });
            await paginator.scrollToAnchor(ltrAnchor);
            // Page 2 starts at 400; x offset 300*1.5 - 200 = 250 clamps
            // to maxPanX 200, y offset 500*1.5 - 300 = 450 clamps to 300.
            expect(paginator.page).toBe(2);
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("maps RTL and vertical rect navigation targets onto the correct pan axes", async () => {
        const rtl = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        const vertical = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const rtlLoaded = await loadSection(rtl, 0, {
                beforeLoad: (doc) => {
                    doc.body.dir = "rtl";
                },
            });
            const rtlRefs = stageElements(rtlLoaded.frame);
            mockContainerGeometry(rtlRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(rtlRefs.viewElement, 3000, 900);
            rtl.setAttribute("view-scale", "1.5");
            const rtlAnchor = rtlLoaded.doc.createElement("span");
            rtlAnchor.textContent = "rtl target";
            rtlLoaded.doc.body.appendChild(rtlAnchor);
            Object.defineProperty(rtlAnchor, "getClientRects", {
                configurable: true,
                // mapped.left = pxSize - right = 2000 - 700 = 1300
                value: () => [new DOMRect(680, 500, 20, 20)],
            });
            await rtl.scrollToAnchor(rtlAnchor);
            expect(rtl.page).toBe(2);
            expect(rtl.getStagePan()).toEqual({ x: 200, y: 300 });

            const verticalLoaded = await loadSection(vertical, 0, {
                beforeLoad: (doc) => {
                    doc.body.style.writingMode = "vertical-rl";
                },
            });
            const verticalRefs = stageElements(verticalLoaded.frame);
            mockContainerGeometry(verticalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(verticalRefs.viewElement, 1200, 4500);
            vertical.setAttribute("view-scale", "1.5");
            const verticalAnchor = verticalLoaded.doc.createElement("span");
            verticalAnchor.textContent = "vertical target";
            verticalLoaded.doc.body.appendChild(verticalAnchor);
            Object.defineProperty(verticalAnchor, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(100, 900, 20, 20)],
            });
            await vertical.scrollToAnchor(verticalAnchor);
            expect(vertical.page).toBe(2);
            expect(vertical.getStagePan()).toEqual({ x: 0, y: 150 });
        } finally {
            destroyPaginator(rtl);
            destroyPaginator(vertical);
        }
    });

    it("preserves user pan only for pure same-layout re-anchors and recenters explicit navigation", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            const anchor = doc.createElement("span");
            anchor.textContent = "target";
            doc.body.appendChild(anchor);
            Object.defineProperty(anchor, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(700, 500, 20, 20)],
            });
            // Settle the layout signature after mocking the viewport/content
            // geometry, then verify the same-layout internal re-anchor path.
            paginator.render();
            await new Promise((resolve) => setTimeout(resolve, 0));

            await paginator.scrollToAnchor(anchor);
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });
            paginator.setStagePan(20, 30);

            // Pure same-layout render re-anchors without discarding user pan.
            paginator.render();
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(paginator.getStagePan()).toEqual({ x: 20, y: 30 });

            await paginator.scrollToAnchor(anchor);
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("announces stage transform start on zoom changes, keyboard pan, and scrollbar drag start", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            const barX = container.querySelector("#pan-scrollbar-x") as HTMLElement;
            Object.defineProperty(barX, "clientWidth", { configurable: true, value: 400 });
            const starts: Event[] = [];
            paginator.addEventListener("stage-transform-start", (e: Event) => starts.push(e));

            paginator.setAttribute("view-scale", "1.5");
            expect(starts).toHaveLength(1);
            expect(starts[0].bubbles).toBe(true);
            expect(starts[0].composed).toBe(true);
            paginator.resetStagePan();
            starts.length = 0;

            // Engine keyboard panning calls scrollStageBy; each pan action
            // announces once before moving.
            paginator.scrollStageBy(12, 18);
            expect(paginator.getStagePan()).toEqual({ x: 12, y: 18 });
            expect(starts).toHaveLength(1);
            starts.length = 0;

            const dispatchPointer = (
                type: string,
                props: Record<string, unknown>,
            ) => {
                const event = new Event(type, { bubbles: true, cancelable: true });
                for (const [key, value] of Object.entries(props)) {
                    Object.defineProperty(event, key, { configurable: true, value });
                }
                barX.dispatchEvent(event);
                return event;
            };
            dispatchPointer("pointerdown", { pointerId: 4, clientX: 100, clientY: 10 });
            expect(starts).toHaveLength(1);
            dispatchPointer("pointermove", { pointerId: 4, clientX: 150, clientY: 10 });
            dispatchPointer("pointermove", { pointerId: 4, clientX: 200, clientY: 10 });
            expect(starts).toHaveLength(1);
            expect(paginator.getStagePan().x).toBeGreaterThan(12);
            dispatchPointer("pointerup", { pointerId: 4, clientX: 200, clientY: 10 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("keeps RTL target pan unclamped inside bounds and leaves scale-1 navigation unchanged", async () => {
        const rtl = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        const base = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const rtlLoaded = await loadSection(rtl, 0, {
                beforeLoad: (doc) => {
                    doc.body.dir = "rtl";
                },
            });
            const rtlRefs = stageElements(rtlLoaded.frame);
            mockContainerGeometry(rtlRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(rtlRefs.viewElement, 3000, 900);
            rtl.setAttribute("view-scale", "1.5");
            const rtlAnchor = rtlLoaded.doc.createElement("span");
            rtlAnchor.textContent = "unclamped rtl target";
            rtlLoaded.doc.body.appendChild(rtlAnchor);
            Object.defineProperty(rtlAnchor, "getClientRects", {
                configurable: true,
                // mapped.left = 2000 - 600 = 1400; page 2 starts at 1200.
                value: () => [new DOMRect(580, 300, 20, 20)],
            });
            await rtl.scrollToAnchor(rtlAnchor);
            expect(rtl.page).toBe(2);
            expect(rtl.getStagePan()).toEqual({ x: 100, y: 150 });

            const baseLoaded = await loadSection(base, 0);
            const baseRefs = stageElements(baseLoaded.frame);
            mockContainerGeometry(baseRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(baseRefs.viewElement, 2000, 600);
            const baseAnchor = baseLoaded.doc.createElement("span");
            baseAnchor.textContent = "scale one target";
            baseLoaded.doc.body.appendChild(baseAnchor);
            Object.defineProperty(baseAnchor, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(700, 100, 20, 20)],
            });
            await base.scrollToAnchor(baseAnchor);
            expect(base.page).toBe(2);
            expect(base.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(baseRefs.viewElement.style.transform).toBe("translate3d(-800px, 0, 0)");
        } finally {
            destroyPaginator(rtl);
            destroyPaginator(base);
        }
    });

    it("keeps paged pan corners reachable on physical axes for RTL and vertical writing", async () => {
        const rtl = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        const vertical = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const rtlLoaded = await loadSection(rtl, 0, {
                beforeLoad: (doc) => {
                    doc.body.dir = "rtl";
                },
            });
            const rtlRefs = stageElements(rtlLoaded.frame);
            mockContainerGeometry(rtlRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(rtlRefs.viewElement, 3000, 900);
            rtl.setAttribute("view-scale", "1.5");
            rtl.resetStagePan();
            expect(rtl.scrollProp).toBe("scrollLeft");
            expect(rtl.sideProp).toBe("width");
            expect(rtl.stageMetrics).toMatchObject({
                width: 400,
                height: 600,
                maxPanX: 200,
                maxPanY: 300,
            });

            const rtlWheel = new WheelEvent("wheel", {
                deltaX: 24,
                deltaY: 36,
                bubbles: true,
                cancelable: true,
            });
            rtlRefs.container.dispatchEvent(rtlWheel);
            expect(rtlWheel.defaultPrevented).toBe(true);
            expect(rtl.getStagePan()).toEqual({ x: 24, y: 36 });

            const corners: [number, number][] = [[0, 0], [200, 0], [0, 300], [200, 300]];
            for (const [x, y] of corners) {
                const pan = rtl.getStagePan();
                rtl.scrollStageBy(x - pan.x, y - pan.y);
                expect(rtl.getStagePan()).toEqual({ x, y });
                expect(rtl.stageMetrics.panX).toBe(x);
                expect(rtl.stageMetrics.panY).toBe(y);
            }
            expect(rtlRefs.panStage.style.transform).toBe(
                `translate3d(${-200 / 1.5}px, ${-300 / 1.5}px, 0)`,
            );
            rtl.scrollStageBy(-99999, -99999);
            const rtlHugeWheel = new WheelEvent("wheel", {
                deltaX: 99999,
                deltaY: 99999,
                bubbles: true,
                cancelable: true,
            });
            rtlRefs.container.dispatchEvent(rtlHugeWheel);
            expect(rtl.getStagePan()).toEqual({ x: 200, y: 300 });

            rtl.setStagePan(100, 150);
            await rtl.scrollToAnchor(0.5);
            expect(rtl.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(rtl.page).toBe(2);
            expect(rtlRefs.viewElement.style.transform).toBe("translate3d(800px, 0, 0)");

            const verticalLoaded = await loadSection(vertical, 0, {
                beforeLoad: (doc) => {
                    doc.body.style.writingMode = "vertical-rl";
                },
            });
            const verticalRefs = stageElements(verticalLoaded.frame);
            mockContainerGeometry(verticalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(verticalRefs.viewElement, 1200, 4500);
            vertical.setAttribute("view-scale", "1.5");
            vertical.resetStagePan();
            expect(vertical.sideProp).toBe("height");
            expect(vertical.stageMetrics).toMatchObject({
                width: 400,
                height: 600,
                maxPanX: 200,
                maxPanY: 300,
            });

            const verticalWheel = new WheelEvent("wheel", {
                deltaX: 18,
                deltaY: 42,
                bubbles: true,
                cancelable: true,
            });
            verticalRefs.container.dispatchEvent(verticalWheel);
            expect(verticalWheel.defaultPrevented).toBe(true);
            expect(vertical.getStagePan()).toEqual({ x: 18, y: 42 });
            for (const [x, y] of corners) {
                const pan = vertical.getStagePan();
                vertical.scrollStageBy(x - pan.x, y - pan.y);
                expect(vertical.getStagePan()).toEqual({ x, y });
            }
            expect(verticalRefs.panStage.style.transform).toBe(
                `translate3d(${-200 / 1.5}px, ${-300 / 1.5}px, 0)`,
            );

            vertical.setStagePan(60, 120);
            await vertical.scrollToAnchor(0.5);
            expect(vertical.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(vertical.page).toBe(2);
            expect(verticalRefs.viewElement.style.transform).toBe("translate3d(0, -1200px, 0)");
        } finally {
            destroyPaginator(rtl);
            destroyPaginator(vertical);
        }
    });

    it("clamps/resets pan and exposes finite paged scrollbar overflow state", () => {
        const paginator = createPaginator();
        try {
            paginator.setAttribute("view-scale", "1.5");
            paginator.setStagePan(99999, 99999);
            expect(paginator.stageMetrics.panX).toBeLessThanOrEqual(paginator.stageMetrics.maxPanX);
            expect(paginator.stageMetrics.panY).toBeLessThanOrEqual(paginator.stageMetrics.maxPanY);
            paginator.resetStagePan();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(typeof paginator.panScrollbarState).toBe("object");
            expect(Number.isFinite(paginator.panScrollbarState.overflowX)).toBe(true);
            expect(Number.isFinite(paginator.panScrollbarState.overflowY)).toBe(true);
        } finally {
            paginator.destroy?.();
        }
    });

    it("dispatches safe relocate for element and range anchors with zero scrolled viewSize", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(viewElement, 0, 0);
            paginator.setAttribute("flow", "scrolled");
            const events: any[] = [];
            paginator.addEventListener("relocate", (e: CustomEvent) => events.push(e.detail));

            const element = doc.createElement("span");
            element.textContent = "anchor";
            doc.body.appendChild(element);
            Object.defineProperty(element, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(0, 0, 10, 10)],
            });
            await expect(paginator.scrollToAnchor(element)).resolves.toBeUndefined();
            expect(events).toHaveLength(1);
            expect(events.at(-1)).toMatchObject({ range: null, fraction: 0 });

            const range = doc.createRange();
            range.selectNodeContents(element);
            Object.defineProperty(range, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(0, 0, 10, 10)],
            });
            await expect(paginator.scrollToAnchor(range)).resolves.toBeUndefined();
            expect(events).toHaveLength(2);
            expect(events.at(-1)).toMatchObject({ range: null, fraction: 0 });
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("keeps scrolled size/start/end/page/pages/atStart/atEnd in logical units across scales", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockScaledViewGeometry(paginator, viewElement, 400, 2400);
            mockScaledScrollExtents(container, paginator, 400, 2400);
            paginator.setAttribute("flow", "scrolled");
            for (const [value, scale] of [["0.5", 0.5], ["1", 1], ["1.5", 1.5], ["2", 2]] as const) {
                paginator.setAttribute("view-scale", value);
                await paginator.scrollToAnchor(0);
                const visible = 600 / scale;
                expect(paginator.size).toBeCloseTo(visible, 6);
                expect(paginator.viewSize).toBeCloseTo(2400, 6);
                expect(paginator.start).toBeCloseTo(0, 6);
                expect(paginator.end).toBeCloseTo(visible, 6);
                expect(paginator.page).toBe(0);
                expect(paginator.pages).toBe(Math.round(2400 / visible));
                expect(paginator.atStart).toBe(true);
                expect(paginator.atEnd).toBe(false);

                const maxScrollTop = (2400 - visible) * scale;
                container.scrollTop = maxScrollTop;
                expect(paginator.start).toBeCloseTo(2400 - visible, 6);
                expect(paginator.end).toBeCloseTo(2400, 6);
                expect(paginator.page).toBe(paginator.pages - 1);
                expect(paginator.atStart).toBe(false);
                expect(paginator.atEnd).toBe(true);
            }
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("scrolls next/prev by one logical viewport without distance at 50/100/150/200", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockScaledViewGeometry(paginator, viewElement, 400, 2400);
            mockScaledScrollExtents(container, paginator, 400, 2400);
            paginator.setAttribute("flow", "scrolled");
            for (const [value, scale] of [["0.5", 0.5], ["1", 1], ["1.5", 1.5], ["2", 2]] as const) {
                paginator.setAttribute("view-scale", value);
                await paginator.scrollToAnchor(0);
                expect(container.scrollTop).toBeCloseTo(0, 6);
                await paginator.next();
                // One raw viewport (600 visual px), neither 1.5x nor ending early.
                expect(container.scrollTop).toBeCloseTo(600, 6);
                expect(paginator.start).toBeCloseTo(600 / scale, 6);
                await paginator.prev();
                expect(container.scrollTop).toBeCloseTo(0, 6);
            }

            paginator.setAttribute("view-scale", "1.5");
            await paginator.scrollToAnchor(0);
            // Six logical pages at 150%: five next steps reach the end exactly.
            for (let step = 1; step <= 5; step++) {
                await paginator.next();
                expect(container.scrollTop).toBeCloseTo(step * 600, 6);
            }
            expect(paginator.start).toBeCloseTo(2000, 6);
            expect(paginator.atEnd).toBe(true);
            await paginator.next();
            expect(container.scrollTop).toBeCloseTo(3000, 6);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("reports visible range and progress from base geometry at 150% and 50%", async () => {
        for (const [value, scale] of [["1.5", 1.5], ["0.5", 0.5]] as const) {
            const paginator = createOpenPaginator([
                { load: async () => "about:blank" },
            ]);
            try {
                const { frame } = await loadSection(paginator, 0, {
                    beforeLoad: (sectionDoc) => {
                        sectionDoc.body.innerHTML = [
                            "<p>First paragraph text</p>",
                            "<p>Second paragraph text</p>",
                            "<p>Third paragraph text</p>",
                            "<p>Fourth paragraph text</p>",
                        ].join("");
                        const paragraphs = Array.from(sectionDoc.querySelectorAll("p"));
                        paragraphs.forEach((p, index) => {
                            const rect = new DOMRect(0, index * 1200, 300, 1100);
                            (p as any).__rect = rect;
                            Object.defineProperty(p, "getBoundingClientRect", {
                                configurable: true,
                                value: () => rect,
                            });
                        });
                        const originalCreateRange = sectionDoc.createRange.bind(sectionDoc);
                        const mockRangeRect = function (this: Range) {
                            const containerNode = this.startContainer;
                            const owner = containerNode?.nodeType === 1
                                ? containerNode as HTMLElement
                                : (containerNode as Text | null)?.parentElement;
                            return (owner as any)?.__rect ?? new DOMRect(0, 0, 0, 0);
                        };
                        Object.defineProperty(sectionDoc, "createRange", {
                            configurable: true,
                            value: () => {
                                const range = originalCreateRange();
                                (range as any).getBoundingClientRect = mockRangeRect;
                                (range as any).getClientRects = () => [mockRangeRect.call(range)];
                                return range;
                            },
                        });
                    },
                });
                const { viewElement, container } = stageElements(frame);
                mockContainerGeometry(container, {
                    width: 400,
                    height: 600,
                    clientWidth: 400,
                    clientHeight: 600,
                });
                mockScaledViewGeometry(paginator, viewElement, 400, 4800);
                mockScaledScrollExtents(container, paginator, 400, 4800);
                paginator.setAttribute("flow", "scrolled");
                paginator.setAttribute("view-scale", value);
                const events: any[] = [];
                paginator.addEventListener("relocate", (e: CustomEvent) => events.push(e.detail));
                await paginator.scrollToAnchor(0.5);

                expect(container.scrollTop).toBeCloseTo(2400 * scale, 6);
                expect(paginator.start).toBeCloseTo(2400, 6);
                expect(paginator.size).toBeCloseTo(600 / scale, 6);
                expect(events.at(-1).fraction).toBeCloseTo(0.5, 6);
                expect(events.at(-1).range).not.toBeNull();
                const rangeNode = events.at(-1).range.startContainer?.nodeType === 1
                    ? events.at(-1).range.startContainer
                    : events.at(-1).range.startContainer?.parentElement;
                expect(rangeNode?.textContent).toContain("Third paragraph text");
            } finally {
                destroyPaginator(paginator);
            }
        }
    });

    it("handles short chapter atEnd and last-page behavior in scrolled flow", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockScaledViewGeometry(paginator, viewElement, 400, 300);
            mockScaledScrollExtents(container, paginator, 400, 300);
            paginator.setAttribute("flow", "scrolled");
            for (const [value, scale] of [["0.5", 0.5], ["1", 1], ["1.5", 1.5], ["2", 2]] as const) {
                paginator.setAttribute("view-scale", value);
                await paginator.scrollToAnchor(0);
                expect(paginator.size).toBeCloseTo(600 / scale, 6);
                expect(paginator.viewSize).toBeCloseTo(300, 6);
                expect(paginator.atStart).toBe(true);
                expect(paginator.atEnd).toBe(true);
                const before = container.scrollTop;
                await paginator.next();
                expect(container.scrollTop).toBeCloseTo(before, 6);
                expect(paginator.atEnd).toBe(true);
            }

            // A chapter taller than the viewport is not atEnd until the last
            // logical page is reached.
            paginator.setAttribute("view-scale", "1.5");
            mockScaledViewGeometry(paginator, viewElement, 400, 1500);
            mockScaledScrollExtents(container, paginator, 400, 1500);
            paginator.render();
            await paginator.scrollToAnchor(0);
            expect(paginator.size).toBeCloseTo(400, 6);
            expect(paginator.viewSize).toBeCloseTo(1500, 6);
            expect(paginator.atEnd).toBe(false);
            container.scrollTop = (1500 - 400) * 1.5;
            expect(paginator.end).toBeCloseTo(1500, 6);
            expect(paginator.atEnd).toBe(true);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("anchors settings/preset paged zoom at the viewport center and clamps", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            await paginator.scrollToAnchor(0);
            paginator.resetStagePan();

            // 100% -> 150% keeps the base point at viewport center (200, 300).
            expect(paginator.viewScale).toBe(1);
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.getStagePan()).toEqual({ x: 100, y: 150 });
            expect((200 + paginator.getStagePan().x) / 1.5).toBeCloseTo(200, 6);
            expect((300 + paginator.getStagePan().y) / 1.5).toBeCloseTo(300, 6);

            // 150% -> 100% clamps the center-preserving pan to the fit bounds.
            paginator.setAttribute("view-scale", "1");
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            // 200% -> 150% preserves a panned viewport center.
            paginator.setAttribute("view-scale", "2");
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });
            paginator.setStagePan(150, 220);
            const baseX = (200 + 150) / 2;
            const baseY = (300 + 220) / 2;
            paginator.setAttribute("view-scale", "1.5");
            expect(paginator.getStagePan().x).toBeCloseTo(baseX * 1.5 - 200, 5);
            expect(paginator.getStagePan().y).toBeCloseTo(baseY * 1.5 - 300, 5);
            expect((200 + paginator.getStagePan().x) / 1.5).toBeCloseTo(baseX, 5);
            expect((300 + paginator.getStagePan().y) / 1.5).toBeCloseTo(baseY, 5);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("anchors settings/preset scrolled zoom at the viewport center across 100->150, 150->100, and 50->150", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockScaledViewGeometry(paginator, viewElement, 400, 2400);
            mockScaledScrollExtents(container, paginator, 400, 2400);
            paginator.setAttribute("flow", "scrolled");
            await paginator.scrollToAnchor(0);

            // 100% -> 150%: scrollTop 300 becomes 600, cross-axis centers at 100.
            container.scrollTop = 300;
            container.scrollLeft = 0;
            paginator.setAttribute("view-scale", "1.5");
            expect(container.scrollTop).toBeCloseTo(600, 5);
            expect(container.scrollLeft).toBeCloseTo(100, 5);
            expect(600 * 1.5 - container.scrollTop).toBeCloseTo(300, 5);
            expect(200 * 1.5 - container.scrollLeft).toBeCloseTo(200, 5);

            // 150% -> 100%: the same base center clamps cross-axis to zero.
            paginator.setAttribute("view-scale", "1");
            expect(container.scrollTop).toBeCloseTo(300, 5);
            expect(container.scrollLeft).toBeCloseTo(0, 5);
            expect(600 * 1 - container.scrollTop).toBeCloseTo(300, 5);

            // Move to 50%, then 50% -> 150% accounts for the centered stage
            // offset (offsetX 100) when computing the base center.
            paginator.setAttribute("view-scale", "0.5");
            await paginator.scrollToAnchor(0);
            container.scrollTop = 200;
            container.scrollLeft = 0;
            paginator.setAttribute("view-scale", "1.5");
            expect(container.scrollLeft).toBeCloseTo(100, 5);
            expect(container.scrollTop).toBeCloseTo(1200, 5);
            expect(200 * 1.5 - container.scrollLeft).toBeCloseTo(200, 5);
            expect(1000 * 1.5 - container.scrollTop).toBeCloseTo(300, 5);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("centers scaled-down scrolled content without clipping and sizes its scroll footprint", async () => {
        const tall = createOpenPaginator([{ load: async () => "about:blank" }]);
        const short = createOpenPaginator([{ load: async () => "about:blank" }]);
        const vertical = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            // Tall content at 50%: centered horizontally, top-aligned with a
            // scroll extent matching the scaled visual height (1800 * 0.5).
            const tallLoaded = await loadSection(tall, 0);
            const tallRefs = stageElements(tallLoaded.frame);
            mockContainerGeometry(tallRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(tall, tallRefs.viewElement, 400, 1800);
            tall.setAttribute("flow", "scrolled");
            tall.setAttribute("view-scale", "0.5");
            await tall.scrollToAnchor(0);
            expect(tallRefs.scaleStage.style.transform).toBe("translate(100px, 0px) scale(0.5)");
            expect(tallRefs.scaleStage.style.width).toBe("400px");
            expect(tallRefs.scaleStage.style.height).toBe("900px");
            expect(tallRefs.scaleStage.style.minHeight).toBe("600px");
            expect(tall.size).toBeCloseTo(1200, 6);
            expect(tall.viewSize).toBeCloseTo(1800, 6);
            const tallRect = tallRefs.viewElement.getBoundingClientRect();
            expect(tallRect.width).toBeCloseTo(200, 6);
            expect(tallRect.height).toBeCloseTo(900, 6);

            // Short content at 50%: centered in both axes and no vertical
            // scroll extent beyond the viewport.
            const shortLoaded = await loadSection(short, 0);
            const shortRefs = stageElements(shortLoaded.frame);
            mockContainerGeometry(shortRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(short, shortRefs.viewElement, 400, 800);
            short.setAttribute("flow", "scrolled");
            short.setAttribute("view-scale", "0.5");
            await short.scrollToAnchor(0);
            expect(shortRefs.scaleStage.style.transform).toBe("translate(100px, 100px) scale(0.5)");
            expect(shortRefs.scaleStage.style.width).toBe("400px");
            expect(shortRefs.scaleStage.style.height).toBe("600px");
            expect(shortRefs.scaleStage.style.minHeight).toBe("600px");
            const shortRect = shortRefs.viewElement.getBoundingClientRect();
            expect(shortRect.width).toBeCloseTo(200, 6);
            expect(shortRect.height).toBeCloseTo(400, 6);
            expect(100 + shortRect.height).toBeLessThanOrEqual(600);

            // Vertical writing at 50%: narrow content centers horizontally and
            // the fixed viewport height centers vertically too.
            const verticalLoaded = await loadSection(vertical, 0, {
                beforeLoad: (doc) => {
                    doc.body.style.writingMode = "vertical-rl";
                },
            });
            const verticalRefs = stageElements(verticalLoaded.frame);
            mockContainerGeometry(verticalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(vertical, verticalRefs.viewElement, 600, 600);
            vertical.setAttribute("flow", "scrolled");
            vertical.setAttribute("view-scale", "0.5");
            await vertical.scrollToAnchor(0);
            expect(verticalRefs.scaleStage.style.transform).toBe("translate(50px, 150px) scale(0.5)");
            expect(verticalRefs.scaleStage.style.height).toBe("600px");
        } finally {
            destroyPaginator(tall);
            destroyPaginator(short);
            destroyPaginator(vertical);
        }
    });

    it("resets paged pan to the anchored page origin when base layout changes", async () => {
        const paginator = createOpenPaginator([
            { load: async () => "about:blank" },
        ]);
        try {
            const { frame, doc } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            const geometry = mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockViewGeometry(viewElement, 3000, 900);
            paginator.setAttribute("view-scale", "1.5");
            const anchor = doc.createElement("span");
            anchor.textContent = "target";
            doc.body.appendChild(anchor);
            Object.defineProperty(anchor, "getClientRects", {
                configurable: true,
                value: () => [new DOMRect(700, 500, 20, 20)],
            });
            await paginator.scrollToAnchor(anchor);
            expect(paginator.getStagePan()).toEqual({ x: 200, y: 300 });

            const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

            // Font-size reflow.
            paginator.setStagePan(40, 50);
            doc.documentElement.style.setProperty("font-size", "27px", "important");
            paginator.render();
            await settle();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            // Generated style sheet change.
            paginator.setStagePan(35, 45);
            paginator.setStyles(["", "html { font-size: 21px !important; }"]);
            paginator.render();
            await settle();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            // max-inline-size attribute reflow.
            paginator.setStagePan(30, 40);
            paginator.setAttribute("max-inline-size", "960px");
            await settle();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            // max-column-count layout change.
            paginator.setStagePan(25, 35);
            paginator.setAttribute("max-column-count", "1");
            await settle();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            // View content-size change (page count / repagination).
            paginator.setStagePan(20, 30);
            mockViewGeometry(viewElement, 4500, 900);
            paginator.render();
            await settle();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });

            // Window resize.
            paginator.setStagePan(15, 25);
            geometry.set({
                width: 300,
                height: 500,
                clientWidth: 300,
                clientHeight: 500,
                offsetWidth: 300,
                offsetHeight: 500,
            });
            paginator.render();
            await settle();
            expect(paginator.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(paginator.stageMetrics.panX).toBeLessThanOrEqual(paginator.stageMetrics.maxPanX);
            expect(paginator.stageMetrics.panY).toBeLessThanOrEqual(paginator.stageMetrics.maxPanY);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("suppresses scrolled relocate for cross-axis pan and emits on reading-axis scroll", async () => {
        const horizontal = createOpenPaginator([{ load: async () => "about:blank" }]);
        const vertical = createOpenPaginator([{ load: async () => "about:blank" }]);
        const waitDebounce = () => new Promise((resolve) => setTimeout(resolve, 300));
        try {
            const loaded = await loadSection(horizontal, 0);
            const refs = stageElements(loaded.frame);
            mockContainerGeometry(refs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(horizontal, refs.viewElement, 400, 1800);
            mockScaledScrollExtents(refs.container, horizontal, 400, 1800);
            horizontal.setAttribute("flow", "scrolled");
            horizontal.setAttribute("view-scale", "1.5");
            await horizontal.scrollToAnchor(0);
            const events: any[] = [];
            horizontal.addEventListener("relocate", (e: CustomEvent) => events.push(e.detail));

            // Horizontal writing: scrollLeft is cross-axis, scrollTop is reading axis.
            refs.container.scrollLeft = 100;
            refs.container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(events).toEqual([]);

            refs.container.scrollTop = 300;
            refs.container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(events).toHaveLength(1);
            expect(events[0].reason).toBe("scroll");
            expect(events[0].fraction).toBeCloseTo(200 / 1800, 5);

            refs.container.scrollLeft = 0;
            refs.container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(events).toHaveLength(1);

            const verticalLoaded = await loadSection(vertical, 0, {
                beforeLoad: (doc) => {
                    doc.body.style.writingMode = "vertical-rl";
                },
            });
            const verticalRefs = stageElements(verticalLoaded.frame);
            mockContainerGeometry(verticalRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(vertical, verticalRefs.viewElement, 2400, 600);
            mockScaledScrollExtents(verticalRefs.container, vertical, 2400, 600);
            vertical.setAttribute("flow", "scrolled");
            vertical.setAttribute("view-scale", "1.5");
            await vertical.scrollToAnchor(0);
            const verticalEvents: any[] = [];
            vertical.addEventListener("relocate", (e: CustomEvent) => verticalEvents.push(e.detail));

            // Vertical writing: scrollTop is cross-axis, scrollLeft is reading axis.
            verticalRefs.container.scrollTop = 120;
            verticalRefs.container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(verticalEvents).toEqual([]);

            verticalRefs.container.scrollLeft = -300;
            verticalRefs.container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(verticalEvents).toHaveLength(1);
            expect(verticalEvents[0].reason).toBe("scroll");
            expect(verticalEvents[0].fraction).toBeCloseTo(200 / 2400, 5);
        } finally {
            destroyPaginator(horizontal);
            destroyPaginator(vertical);
        }
    });

    it("flushes pending reading-axis scroll relocation before zoom focal scroll correction", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(paginator, viewElement, 400, 2400);
            mockScaledScrollExtents(container, paginator, 400, 2400);
            paginator.setAttribute("flow", "scrolled");
            await paginator.scrollToAnchor(0);
            const events: any[] = [];
            paginator.addEventListener("relocate", (e: CustomEvent) => events.push(e.detail));

            vi.useFakeTimers();
            try {
                container.scrollTop = 300;
                container.dispatchEvent(new Event("scroll"));
                expect(events).toEqual([]);

                // Zoom focal correction arrives inside the 250ms debounce.
                paginator.setZoomFocalPoint(150, 100);
                paginator.setAttribute("view-scale", "1.5");

                expect(container.scrollTop).toBeCloseTo(500, 5);
                expect(events).toHaveLength(1);
                expect(events[0].reason).toBe("scroll");
                expect(events[0].fraction).toBeCloseTo(300 / 2400, 5);

                vi.advanceTimersByTime(300);
                expect(events).toHaveLength(1);
            } finally {
                vi.useRealTimers();
            }
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("suppresses scrolled relocate for zoom-induced focal scroll adjustments", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        const waitDebounce = () => new Promise((resolve) => setTimeout(resolve, 300));
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(paginator, viewElement, 400, 2400);
            mockScaledScrollExtents(container, paginator, 400, 2400);
            paginator.setAttribute("flow", "scrolled");
            await paginator.scrollToAnchor(0);
            const events: any[] = [];
            paginator.addEventListener("relocate", (e: CustomEvent) => events.push(e.detail));

            // Settings/preset zoom center anchoring moves both scroll axes.
            container.scrollTop = 300;
            container.scrollLeft = 0;
            paginator.setAttribute("view-scale", "1.5");
            expect(container.scrollTop).toBeCloseTo(600, 5);
            expect(container.scrollLeft).toBeCloseTo(100, 5);
            container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(events).toEqual([]);

            // Gesture focal zoom correction must not relocate either.
            container.scrollTop = 300;
            container.scrollLeft = 0;
            paginator.setZoomFocalPoint(150, 100);
            paginator.setAttribute("view-scale", "2");
            container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(events).toEqual([]);
        } finally {
            destroyPaginator(paginator);
        }
    });

    it("anchors engine settings/preset zoom changes through the runtime at viewport center", async () => {
        const paged = createOpenPaginator([{ load: async () => "about:blank" }]);
        const scrolled = createOpenPaginator([{ load: async () => "about:blank" }]);
        try {
            const pagedLoaded = await loadSection(paged, 0);
            const pagedRefs = stageElements(pagedLoaded.frame);
            mockContainerGeometry(pagedRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockViewGeometry(pagedRefs.viewElement, 3000, 900);
            await paged.scrollToAnchor(0);
            paged.resetStagePan();
            const pagedChanges: any[] = [];
            const pagedEngine = new FoliateEngine({
                onLocationChange: (location) => pagedChanges.push(location),
            });
            const pagedView = Object.assign(new EventTarget(), {
                renderer: paged,
                getCFI: vi.fn(() => "epubcfi(/6/2!/4/2)"),
            }) as any;
            Object.assign(pagedEngine as any, {
                view: pagedView,
                book: { sections: [{ linear: "yes", size: 100 }] },
                flow: "paged",
                layout: "auto",
                zoom_level: 1,
                format: "epub",
                isFixedLayoutFormat: false,
            });
            (pagedEngine as any).setupEventListeners();

            pagedEngine.setZoomLevel(1.5);
            expect(paged.viewScale).toBe(1.5);
            expect(paged.getStagePan()).toEqual({ x: 100, y: 150 });
            pagedEngine.setZoomLevel(1);
            expect(paged.getStagePan()).toEqual({ x: 0, y: 0 });
            pagedEngine.applyTheme({ zoom: 200 });
            expect(paged.viewScale).toBe(2);
            expect(paged.getStagePan()).toEqual({ x: 200, y: 300 });
            pagedEngine.applyTheme({ zoom: 100 });
            expect(paged.getStagePan()).toEqual({ x: 0, y: 0 });
            expect(pagedChanges).toEqual([]);
            pagedEngine.destroy();

            const scrolledLoaded = await loadSection(scrolled, 0);
            const scrolledRefs = stageElements(scrolledLoaded.frame);
            mockContainerGeometry(scrolledRefs.container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
                offsetWidth: 400,
                offsetHeight: 600,
            });
            mockScaledViewGeometry(scrolled, scrolledRefs.viewElement, 400, 2400);
            mockScaledScrollExtents(scrolledRefs.container, scrolled, 400, 2400);
            scrolled.setAttribute("flow", "scrolled");
            scrolled.setAttribute("view-scale", "0.5");
            await scrolled.scrollToAnchor(0);
            scrolledRefs.container.scrollTop = 200;
            scrolledRefs.container.scrollLeft = 0;
            const scrolledEngine = new FoliateEngine({});
            const scrolledView = Object.assign(new EventTarget(), {
                renderer: scrolled,
                getCFI: vi.fn(() => "epubcfi(/6/2!/4/2)"),
            }) as any;
            Object.assign(scrolledEngine as any, {
                view: scrolledView,
                book: { sections: [{ linear: "yes", size: 100 }] },
                flow: "scroll",
                layout: "auto",
                zoom_level: 0.5,
                format: "epub",
                isFixedLayoutFormat: false,
            });
            (scrolledEngine as any).setupEventListeners();

            scrolledEngine.setZoomLevel(1.5);
            expect(scrolled.viewScale).toBe(1.5);
            expect(scrolledRefs.container.scrollLeft).toBeCloseTo(100, 5);
            expect(scrolledRefs.container.scrollTop).toBeCloseTo(1200, 5);
            scrolledEngine.destroy();
        } finally {
            destroyPaginator(paged);
            destroyPaginator(scrolled);
        }
    });

    it("keeps engine currentLocation and progress unchanged for cross-axis and zoom-only scrolled movement", async () => {
        const paginator = createOpenPaginator([{ load: async () => "about:blank" }]);
        const waitDebounce = () => new Promise((resolve) => setTimeout(resolve, 300));
        try {
            const { frame } = await loadSection(paginator, 0);
            const { viewElement, container } = stageElements(frame);
            mockContainerGeometry(container, {
                width: 400,
                height: 600,
                clientWidth: 400,
                clientHeight: 600,
            });
            mockScaledViewGeometry(paginator, viewElement, 400, 2400);
            mockScaledScrollExtents(container, paginator, 400, 2400);
            paginator.setAttribute("flow", "scrolled");
            paginator.setAttribute("view-scale", "1.5");
            await paginator.scrollToAnchor(0);

            const onLocationChange = vi.fn();
            const engine = new FoliateEngine({ onLocationChange });
            const view = Object.assign(new EventTarget(), {
                renderer: paginator,
                getCFI: vi.fn(() => "epubcfi(/6/2!/4/2)"),
            }) as any;
            paginator.addEventListener("relocate", (event: Event) => {
                view.dispatchEvent(new CustomEvent("relocate", {
                    detail: (event as CustomEvent).detail,
                }));
            });
            Object.assign(engine as any, {
                view,
                book: { sections: [{ linear: "yes", size: 100 }] },
                flow: "scroll",
                layout: "auto",
                zoom_level: 1.5,
                format: "epub",
                isFixedLayoutFormat: false,
            });
            (engine as any).setupEventListeners();

            // Establish a reading location with a reading-axis scroll.
            container.scrollTop = 300;
            container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            // Let the engine's coalesced post-relocate settings frames finish
            // before capturing the settled location baseline.
            const waitFrames = (count: number) => new Promise<void>((resolve) => {
                let remaining = count;
                const step = () => requestAnimationFrame(() => {
                    remaining -= 1;
                    if (remaining <= 0) resolve();
                    else step();
                });
                step();
            });
            await waitFrames(3);
            const settledCount = onLocationChange.mock.calls.length;
            const settledLocation = (engine as any).currentLocation;
            expect(settledCount).toBeGreaterThan(0);
            expect(settledLocation).not.toBeNull();

            // Cross-axis pan is view-only.
            container.scrollLeft = 100;
            container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(onLocationChange.mock.calls.length).toBe(settledCount);
            expect((engine as any).currentLocation).toBe(settledLocation);

            // Settings zoom focal correction is also view-only.
            paginator.setAttribute("view-scale", "2");
            container.dispatchEvent(new Event("scroll"));
            await waitDebounce();
            expect(onLocationChange.mock.calls.length).toBe(settledCount);
            expect((engine as any).currentLocation).toBe(settledLocation);
            engine.destroy();
        } finally {
            destroyPaginator(paginator);
        }
    });
});

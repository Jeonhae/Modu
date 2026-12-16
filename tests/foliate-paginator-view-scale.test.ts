// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../src/features/reader/foliate-js-runtime/paginator.js";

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
            expect(paginator.getStagePan()).toEqual({ x: 20, y: 30 });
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
});

import {
    createReflowContentGeometry,
    isClientPointInsideGeometry,
    mapClientPointToSection,
    type ReflowContentGeometry,
    type ReflowPoint,
} from "../lib/reflow-input-geometry";

export type { ReflowPoint } from "../lib/reflow-input-geometry";

export interface ReflowOverlayerLike {
    element?: Element | null;
    hitTest?: (point: ReflowPoint) => [string, Range] | [];
}

export interface ReflowContentLayer {
    mount: HTMLElement;
    frame: HTMLIFrameElement | null;
    doc: Document | null;
    index: number | null;
    overlayer?: ReflowOverlayerLike | null;
}

export interface ReflowInputBridgeHost {
    getRenderer: () => any;
    getViewScale: () => number;
}

export interface ReflowPointTarget {
    kind: "interactive" | "highlight" | "text" | "blank";
    element?: Element | null;
    highlight?: [string, Range];
}

const INTERACTIVE_SELECTOR =
    "a[href],button,input,textarea,select,summary,label,[role='button'],[contenteditable='true']";
const TEXT_BLOCK_SELECTOR = "p,li,blockquote,h1,h2,h3,h4,h5,h6,span,div";

function isRange(value: unknown): value is Range {
    if (typeof Range !== "undefined" && value instanceof Range) return true;
    if (!value || typeof value !== "object") return false;
    const candidate = value as Partial<Range>;
    return typeof candidate.cloneRange === "function"
        && candidate.startContainer !== undefined
        && candidate.endContainer !== undefined;
}

export class ReflowInputBridge {
    private layer: ReflowContentLayer | null = null;
    private geometry: ReflowContentGeometry | null = null;
    private layerVersion = 0;

    constructor(private readonly host: ReflowInputBridgeHost) {}

    sync(): boolean {
        const renderer = this.getRenderer();
        let nextLayer: ReflowContentLayer | null = null;
        if (renderer && typeof renderer.getContentLayer === "function") {
            try {
                const layer = renderer.getContentLayer();
                nextLayer = layer && typeof layer === "object" ? layer as ReflowContentLayer : null;
            } catch {
                nextLayer = null;
            }
        }
        if (nextLayer === this.layer) {
            if (!nextLayer) this.geometry = null;
            return false;
        }
        this.layer = nextLayer;
        this.layerVersion += 1;
        this.geometry = this.computeGeometry(nextLayer);
        return true;
    }

    getLayer(): ReflowContentLayer | null {
        return this.layer;
    }

    getGeometry(): ReflowContentGeometry | null {
        return this.geometry;
    }

    getLayerVersion(): number {
        return this.layerVersion;
    }

    mapClientPoint(clientX: number, clientY: number): { layer: ReflowContentLayer; point: ReflowPoint } | null {
        if (!this.layer || !this.geometry) return null;
        if (!isClientPointInsideGeometry(this.geometry, clientX, clientY)) return null;
        const point = mapClientPointToSection(this.geometry, clientX, clientY);
        if (!point) return null;
        return { layer: this.layer, point };
    }

    resolvePointTarget(point: ReflowPoint): ReflowPointTarget {
        const layer = this.layer;
        if (!layer) return { kind: "blank" };
        try {
            const hit = layer.overlayer?.hitTest?.(point);
            if (Array.isArray(hit)
                && hit.length >= 2
                && typeof hit[0] === "string"
                && isRange(hit[1])) {
                return { kind: "highlight", highlight: [hit[0], hit[1]] };
            }
        } catch {
            // Fall through to DOM target resolution when the overlayer is unavailable.
        }
        const doc = layer.doc;
        if (!doc || typeof doc.elementFromPoint !== "function") return { kind: "blank" };
        let element: Element | null = null;
        try {
            element = doc.elementFromPoint(point.x, point.y);
        } catch {
            return { kind: "blank" };
        }
        if (!element) return { kind: "blank" };
        const interactive = this.closest(element, INTERACTIVE_SELECTOR);
        if (interactive) return { kind: "interactive", element: interactive };
        const textBlock = this.closest(element, TEXT_BLOCK_SELECTOR);
        return textBlock ? { kind: "text", element: textBlock } : { kind: "blank" };
    }

    getCursorForTarget(
        target: ReflowPointTarget,
        activeTool: "none" | "pen" | "eraser" | "highlighter" = "none",
    ): string {
        if (activeTool === "pen" || activeTool === "eraser") return "crosshair";
        if (activeTool === "highlighter") return "text";
        if (target.kind === "interactive" || target.kind === "highlight") return "pointer";
        if (target.kind === "text") return "text";
        return "default";
    }

    activateTarget(
        target: ReflowPointTarget,
        point: ReflowPoint,
        viewport?: { clientX: number; clientY: number },
    ): boolean {
        if (target.kind === "interactive" && target.element) {
            const element = target.element as HTMLElement;
            if (typeof element.click === "function") {
                try {
                    element.click();
                    return true;
                } catch {
                    return false;
                }
            }
            const doc = element.ownerDocument;
            if (!doc) return false;
            try {
                element.dispatchEvent(new MouseEvent("click", {
                    bubbles: true,
                    cancelable: true,
                    clientX: viewport?.clientX ?? point.x,
                    clientY: viewport?.clientY ?? point.y,
                }));
                return true;
            } catch {
                return false;
            }
        }
        return false;
    }

    getScrollHost(): HTMLElement | null {
        const renderer = this.getRenderer();
        if (!renderer || typeof renderer.getScrollHost !== "function") return null;
        try {
            return renderer.getScrollHost();
        } catch {
            return null;
        }
    }

    scrollBy(dx: number, dy: number): boolean {
        const renderer = this.getRenderer();
        if (!renderer || typeof renderer.scrollBy !== "function") return false;
        try {
            renderer.scrollBy(dx, dy);
            return true;
        } catch {
            return false;
        }
    }

    private getRenderer(): any {
        try {
            return this.host.getRenderer?.() ?? null;
        } catch {
            return null;
        }
    }

    private closest(element: Element, selector: string): Element | null {
        try {
            return typeof element.closest === "function" ? element.closest(selector) : null;
        } catch {
            return null;
        }
    }

    private computeGeometry(layer: ReflowContentLayer | null): ReflowContentGeometry | null {
        if (!layer?.frame || !layer.mount) return null;
        try {
            const rect = layer.frame.getBoundingClientRect();
            if (!rect) return null;
            const sectionWidth = layer.frame.clientWidth || layer.mount.clientWidth;
            const sectionHeight = layer.frame.clientHeight || layer.mount.clientHeight;
            let fallbackScale: number | undefined;
            try {
                fallbackScale = this.host.getViewScale();
            } catch {
                fallbackScale = undefined;
            }
            return createReflowContentGeometry({
                clientRect: {
                    left: rect.left,
                    top: rect.top,
                    width: rect.width,
                    height: rect.height,
                },
                sectionWidth,
                sectionHeight,
                fallbackScale,
            });
        } catch {
            return null;
        }
    }

    destroy(): void {
        this.layer = null;
        this.geometry = null;
        this.layerVersion += 1;
    }
}

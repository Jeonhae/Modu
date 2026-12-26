import {
    createReflowContentGeometry,
    isClientPointInsideGeometry,
    mapClientPointToSection,
    type ReflowContentGeometry,
    type ReflowPoint,
} from "../lib/reflow-input-geometry";
import type { ReflowInputCursor } from "./reflow-input-surface";
import {
    annotationCursorToolForReflowTool,
    annotationToolCursorCss,
} from "../lib/annotation-tool-cursors";

export type { ReflowPoint } from "../lib/reflow-input-geometry";

export interface ReflowOverlayerLike {
    element?: Element | null;
    hitTest?: (point: ReflowPoint) => [string, Range] | [];
    hitTestPath?: (points: ReflowPoint[], padding: number) => string[];
    remove?: (key: string) => void;
}

export interface ReflowContentLayer {
    mount: HTMLElement;
    frame: HTMLIFrameElement | null;
    doc: Document | null;
    index: number | null;
    overlayer?: ReflowOverlayerLike | null;
}

export interface ReflowRendererLike {
    getContentLayer?: () => ReflowContentLayer | null;
    getScrollHost?: () => HTMLElement | null;
    scrollBy?: (dx: number, dy: number) => void;
}

export interface ReflowInputBridgeHost {
    getRenderer: () => ReflowRendererLike | null | undefined;
    getViewScale: () => number;
}

export interface ReflowPointTarget {
    kind: "interactive" | "highlight" | "text" | "blank";
    element?: Element | null;
    highlight?: [string, Range];
}

export type ReflowActiveTool = "none" | "pen" | "eraser" | "highlighter";

const INTERACTIVE_SELECTOR =
    "a[href],button,input,textarea,select,summary,label,[role='button'],[contenteditable='true']";
const TEXT_BLOCK_SELECTOR = "p,li,blockquote,h1,h2,h3,h4,h5,h6,span,div";
const SEARCH_HIGHLIGHT_PREFIX = "foliate-search:";

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function isReflowContentLayer(value: unknown): value is ReflowContentLayer {
    if (!isRecord(value)) return false;
    return isRecord(value.mount)
        && (value.frame === null || isRecord(value.frame));
}

function isFinitePoint(point: unknown): point is ReflowPoint {
    if (!isRecord(point)) return false;
    return typeof point.x === "number"
        && Number.isFinite(point.x)
        && typeof point.y === "number"
        && Number.isFinite(point.y);
}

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
        let rawLayer: unknown = null;
        if (renderer && typeof renderer.getContentLayer === "function") {
            try {
                rawLayer = renderer.getContentLayer();
            } catch {
                rawLayer = null;
            }
        }
        const nextLayer = isReflowContentLayer(rawLayer) ? rawLayer : null;
        if (nextLayer === this.layer) {
            this.geometry = this.computeGeometry(nextLayer);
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
        if (!isFinitePoint(point)) return { kind: "blank" };
        const layer = this.layer;
        if (!layer) return { kind: "blank" };
        try {
            const hit = layer.overlayer?.hitTest?.(point);
            if (Array.isArray(hit)
                && hit.length >= 2
                && typeof hit[0] === "string"
                && !hit[0].startsWith(SEARCH_HIGHLIGHT_PREFIX)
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
        activeTool: ReflowActiveTool = "none",
    ): ReflowInputCursor {
        const toolCursor = annotationCursorToolForReflowTool(activeTool);
        if (toolCursor) return annotationToolCursorCss(toolCursor);
        if (target.kind === "interactive" || target.kind === "highlight") return "pointer";
        if (target.kind === "text") return "text";
        return "default";
    }

    activateTarget(
        target: ReflowPointTarget,
        point: ReflowPoint,
        viewport?: { clientX: number; clientY: number },
    ): boolean {
        if (target.kind !== "interactive" || !target.element) return false;
        const element = target.element;
        const clickable = element as Element & { click?: () => void };
        if (typeof clickable.click === "function") {
            try {
                clickable.click();
                return true;
            } catch {
                return false;
            }
        }
        const doc = element.ownerDocument;
        if (!doc) return false;
        const coordinates = viewport ?? this.sectionPointToClient(point);
        const clientX = coordinates?.clientX ?? 0;
        const clientY = coordinates?.clientY ?? 0;
        try {
            const MouseEventCtor = doc.defaultView?.MouseEvent ?? MouseEvent;
            element.dispatchEvent(new MouseEventCtor("click", {
                bubbles: true,
                cancelable: true,
                clientX,
                clientY,
            }));
            return true;
        } catch {
            return false;
        }
    }

    getScrollHost(): HTMLElement | null {
        const renderer = this.getRenderer();
        if (!renderer || typeof renderer.getScrollHost !== "function") return null;
        try {
            const host = renderer.getScrollHost();
            return host && typeof host === "object" ? host : null;
        } catch {
            return null;
        }
    }

    scrollBy(dx: number, dy: number): boolean {
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
        const renderer = this.getRenderer();
        if (!renderer || typeof renderer.scrollBy !== "function") return false;
        try {
            renderer.scrollBy(dx, dy);
            return true;
        } catch {
            return false;
        }
    }

    private getRenderer(): ReflowRendererLike | null {
        try {
            const renderer = this.host.getRenderer?.();
            return renderer && typeof renderer === "object" ? renderer : null;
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

    private sectionPointToClient(point: ReflowPoint): { clientX: number; clientY: number } | null {
        if (!this.geometry || !isFinitePoint(point)) return null;
        const clientX = this.geometry.left + point.x * this.geometry.scale;
        const clientY = this.geometry.top + point.y * this.geometry.scale;
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
        return { clientX, clientY };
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

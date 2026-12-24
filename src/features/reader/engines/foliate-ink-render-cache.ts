import type { Annotation, InkPointAnchor, InkPointAnchorV2, InkReflowPayloadAny } from "../../../core/types";
import { isInkAnnotation } from "../../../core/lib/ink-annotation";
import {
    createInkAnchorCache,
    sectionBoxForDocument,
    type InkAnchorCache,
    type InkAnchorPoint,
} from "../lib/ink-anchors";
import { ReflowV2MeasurementCache, resolveReflowV2StrokePoints } from "../lib/reflow-ink-v2";
import {
    comicPointToPage,
    pagePointToComic,
    type Point as ComicPoint,
    type Rect as ComicRect,
} from "../lib/comic-ink-coordinates";
import {
    DEFAULT_INK_FONT_SIZE,
    computeInkOverlayOffset,
    convertInkPointsToOverlay,
    getComicDisplayScale,
    getInkAnnotationRenderSectionIndex,
    getInkStrokeStyle,
    getRenderablePageInk,
    getRenderableReflowInk,
    inkOverlayContextFor,
    resolveReflowStrokePoints,
    type ComicPageSurface,
} from "./foliate-ink-core";

export interface FoliateInkRenderHost {
    getView(): any;
    getBook(): any;
    getRenderScale(): number;
    getViewScale?(): number;
    /** Whether the active format is a CBZ/CBR comic with page ink surfaces. */
    isComic?(): boolean;
    /** Currently mounted comic page surfaces (paged fixed layout + scroll strip). */
    getComicSurfaces?(): ComicPageSurface[];
}

export interface FoliateInkRenderInvalidateOptions {
    refreshNow?: boolean;
    schedule?: boolean;
}

export interface FoliateInkLocalStrokeSeed {
    sectionIndex: number;
    doc: Document | null;
    points: InkAnchorPoint[];
}

interface ResolvedInkPointsEntry {
    generation: number;
    sectionIndex: number;
    doc: Document | null;
    points: InkAnchorPoint[];
}

interface RenderedInkOverlayerState {
    generation: number;
    revision: number;
}

/**
 * Owns reflowable ink records and their overlayer render state for
 * FoliateEngine: anchor-resolution caches keyed by layout generation,
 * per-overlayer key/signature tracking, incremental add/update/remove, and
 * layout invalidation (including relocation pagination changes).
 */
export class FoliateInkRenderer {
    private readonly annotations: Map<string, Annotation> = new Map();
    private layoutGeneration = 0;
    private revision = 0;
    private readonly anchorCache: InkAnchorCache = createInkAnchorCache(0);
    private readonly v2MeasurementCache = new ReflowV2MeasurementCache();
    private resolvedPointsCache: Map<string, ResolvedInkPointsEntry> = new Map();
    /** Ink keys last drawn on each overlayer so stale strokes can be removed. */
    private overlayerKeys: WeakMap<object, Set<string>> = new WeakMap();
    private overlayerSignatures: WeakMap<object, Map<string, string>> = new WeakMap();
    private renderedOverlayers: WeakMap<object, RenderedInkOverlayerState> = new WeakMap();
    /** Last observed pagination/layout signature per loaded section. */
    private paginationSignatures: Map<number, string> = new Map();
    private refreshFrame: number | null = null;
    private refreshGeneration: number | null = null;

    constructor(private readonly host: FoliateInkRenderHost) {}

    getAnnotations(): Annotation[] {
        return Array.from(this.annotations.values());
    }

    getAnnotation(id: string): Annotation | undefined {
        return this.annotations.get(id);
    }

    getLayoutGeneration(): number {
        return this.layoutGeneration;
    }

    getAnchorCache(): InkAnchorCache {
        return this.anchorCache;
    }

    getV2MeasurementCache(): ReflowV2MeasurementCache {
        return this.v2MeasurementCache;
    }

    getContents(): any[] {
        try {
            const contents = this.host.getView()?.renderer?.getContents?.() || [];
            return Array.isArray(contents) ? contents : [];
        } catch {
            return [];
        }
    }

    findContent(sectionIndex: number, doc?: Document | null): any | null {
        const contents = this.getContents();
        if (doc) {
            const byDoc = contents.find((content) => content?.doc === doc && content?.index === sectionIndex)
                ?? contents.find((content) => content?.doc === doc);
            if (byDoc) return byDoc;
        }
        return contents.find((content) => content?.index === sectionIndex) ?? null;
    }

    /**
     * True when two annotation snapshots produce the same rendered ink. Used to
     * ignore the store -> useInkEngineSync echo after a locally drawn stroke
     * without dropping its seeded layout points.
     */
    isSameAnnotation(existing: Annotation | undefined, next: Annotation): boolean {
        if (!existing) return false;
        if (existing === next) return true;
        try {
            const existingSignature = this.annotationSignature(existing);
            const nextSignature = this.annotationSignature(next);
            return existingSignature.comparable
                && nextSignature.comparable
                && existingSignature.key === nextSignature.key;
        } catch {
            return false;
        }
    }

    private safeSerialize(value: unknown): { value: string; serializable: boolean } {
        try {
            const json = JSON.stringify(value);
            if (typeof json === "string") return { value: json, serializable: true };
        } catch {
            // Fall through to a string fallback for cyclic/bigint values.
        }
        try {
            return { value: String(value), serializable: false };
        } catch {
            return { value: "[unserializable]", serializable: false };
        }
    }

    private scalarKey(value: unknown): string {
        if (typeof value === "string") return value;
        if (typeof value === "number") return Number.isFinite(value) ? String(value) : `number:${String(value)}`;
        if (typeof value === "boolean") return String(value);
        if (value === undefined) return "undefined";
        if (value === null) return "null";
        return this.safeSerialize(value).value;
    }

    private reflowPointSignature(point: unknown, version: unknown): { key: string; valid: boolean } {
        if (!point || typeof point !== "object") {
            return { key: `invalid:${this.safeSerialize(point).value}`, valid: false };
        }
        const candidate = point as Record<string, unknown>;
        if (candidate.kind === "text") {
            const isV2 = version === 2;
            const dx = isV2 ? candidate.dxEm : candidate.dx;
            const dy = isV2 ? candidate.dyEm : candidate.dy;
            const valid = typeof candidate.cfi === "string" && candidate.cfi.trim().length > 0
                && typeof dx === "number" && Number.isFinite(dx)
                && typeof dy === "number" && Number.isFinite(dy);
            return {
                key: `${isV2 ? "t2" : "t"}:${this.scalarKey(candidate.cfi)}:${this.scalarKey(dx)}:${this.scalarKey(dy)}`,
                valid,
            };
        }
        if (candidate.kind === "block" || candidate.kind === "box") {
            const isV2 = version === 2;
            if (candidate.kind === "box") {
                const valid = isV2 && typeof candidate.locator === "string" && candidate.locator.trim().length > 0
                    && typeof candidate.fx === "number" && Number.isFinite(candidate.fx)
                    && typeof candidate.fy === "number" && Number.isFinite(candidate.fy);
                return {
                    key: `x:${this.scalarKey(candidate.locator)}:${this.scalarKey(candidate.fx)}:${this.scalarKey(candidate.fy)}`,
                    valid,
                };
            }
            const dx = isV2 ? candidate.dxEm : candidate.dx;
            const dy = isV2 ? candidate.dyEm : candidate.dy;
            const valid = typeof candidate.locator === "string" && candidate.locator.trim().length > 0
                && typeof dx === "number" && Number.isFinite(dx)
                && typeof dy === "number" && Number.isFinite(dy);
            return {
                key: `${isV2 ? "b2" : "b"}:${this.scalarKey(candidate.locator)}:${this.scalarKey(dx)}:${this.scalarKey(dy)}`,
                valid,
            };
        }
        if (candidate.kind === "section") {
            const valid = typeof candidate.fx === "number" && Number.isFinite(candidate.fx)
                && typeof candidate.fy === "number" && Number.isFinite(candidate.fy);
            return {
                key: `s:${this.scalarKey(candidate.fx)}:${this.scalarKey(candidate.fy)}`,
                valid,
            };
        }
        return {
            key: `invalid:${this.safeSerialize(point).value}`,
            valid: false,
        };
    }

    private pagePointSignature(point: unknown): { key: string; valid: boolean } {
        if (!point || typeof point !== "object") {
            return { key: `invalid:${this.safeSerialize(point).value}`, valid: false };
        }
        const candidate = point as Record<string, unknown>;
        const valid = typeof candidate.x === "number"
            && Number.isFinite(candidate.x)
            && typeof candidate.y === "number"
            && Number.isFinite(candidate.y);
        return {
            key: `${this.scalarKey(candidate.x)},${this.scalarKey(candidate.y)}`,
            valid,
        };
    }

    private annotationSignature(annotation: Annotation): { key: string; comparable: boolean } {
        if (!annotation || typeof annotation !== "object") {
            return { key: "malformed:annotation", comparable: false };
        }
        let inkKey = "none";
        let comparable = true;
        try {
            const ink = annotation.ink as unknown;
            if (ink === undefined) {
                inkKey = "none";
            } else if (ink === null || typeof ink !== "object") {
                inkKey = `malformed:ink:${this.safeSerialize(ink).value}`;
                comparable = false;
            } else {
                const record = ink as Record<string, unknown>;
                if (record.kind === "reflow") {
                    if (!Array.isArray(record.points)) {
                        inkKey = `reflow:${this.scalarKey(record.version)}:${this.scalarKey(record.color)}:${this.scalarKey(record.widthLevel)}:${this.scalarKey(record.sectionIndex)}:malformed-points:${this.safeSerialize(record.points).value}`;
                        comparable = false;
                    } else {
                        const points: string[] = [];
                        for (const point of record.points) {
                            const signature = this.reflowPointSignature(point, record.version);
                            points.push(signature.key);
                            if (!signature.valid) comparable = false;
                        }
                        inkKey = `reflow:${this.scalarKey(record.version)}:${this.scalarKey(record.color)}:${this.scalarKey(record.widthLevel)}:${this.scalarKey(record.sectionIndex)}:${points.join(";")}`;
                    }
                } else if (record.kind === "page") {
                    if (!Array.isArray(record.points)) {
                        inkKey = `page:${this.scalarKey(record.version)}:${this.scalarKey(record.color)}:${this.scalarKey(record.widthLevel)}:${this.scalarKey(record.pageNumber)}:malformed-points:${this.safeSerialize(record.points).value}`;
                        comparable = false;
                    } else {
                        const points: string[] = [];
                        for (const point of record.points) {
                            const signature = this.pagePointSignature(point);
                            points.push(signature.key);
                            if (!signature.valid) comparable = false;
                        }
                        inkKey = `page:${this.scalarKey(record.version)}:${this.scalarKey(record.color)}:${this.scalarKey(record.widthLevel)}:${this.scalarKey(record.pageNumber)}:${points.join(";")}`;
                    }
                } else {
                    const serialized = this.safeSerialize(ink);
                    inkKey = `raw:${serialized.value}`;
                    if (!serialized.serializable) comparable = false;
                }
            }
        } catch {
            inkKey = "malformed:unreadable";
            comparable = false;
        }
        const key = [
            annotation.id,
            annotation.bookId,
            annotation.type,
            annotation.location,
            annotation.selectedText ?? "",
            annotation.color ?? "",
            annotation.strokeWidth ?? "",
            inkKey,
        ].join("|");
        return { key, comparable };
    }

    /** Replace the stored ink set (text annotations are filtered by the caller). */
    loadInkAnnotations(annotations: readonly Annotation[]): void {
        this.annotations.clear();
        for (const annotation of annotations) {
            if (isInkAnnotation(annotation)) {
                this.annotations.set(annotation.id, annotation);
            }
        }
        this.cancelScheduledRefresh();
        this.layoutGeneration += 1;
        this.revision += 1;
        this.anchorCache.generation = this.layoutGeneration;
        this.anchorCache.clear();
        this.resolvedPointsCache.clear();
        this.v2MeasurementCache.clear();
        this.renderedOverlayers = new WeakMap();
    }

    add(annotation: Annotation): void {
        if (!isInkAnnotation(annotation)) return;
        const previous = this.annotations.get(annotation.id);
        if (this.isSameAnnotation(previous, annotation)) return;
        this.applyAnnotationChange(annotation, previous);
    }

    update(annotation: Annotation): void {
        if (!isInkAnnotation(annotation)) return;
        const previous = this.annotations.get(annotation.id);
        if (this.isSameAnnotation(previous, annotation)) return;
        this.applyAnnotationChange(annotation, previous);
    }

    private applyAnnotationChange(
        annotation: Annotation,
        previous: Annotation | undefined,
    ): void {
        this.annotations.set(annotation.id, annotation);
        this.resolvedPointsCache.delete(annotation.id);
        this.revision += 1;
        const sections = new Set<number>();
        const previousSection = previous ? getInkAnnotationRenderSectionIndex(previous) : null;
        const nextSection = getInkAnnotationRenderSectionIndex(annotation);
        if (previousSection !== null) sections.add(previousSection);
        if (nextSection !== null) sections.add(nextSection);
        if (sections.size === 0) {
            if (previous) this.removeInkKeyFromOverlayers(annotation.id);
            return;
        }
        for (const sectionIndex of sections) {
            this.renderForSection(sectionIndex, false);
        }
    }

    remove(id: string): void {
        const existing = this.annotations.get(id);
        this.annotations.delete(id);
        this.resolvedPointsCache.delete(id);
        this.revision += 1;
        const sectionIndex = existing ? getInkAnnotationRenderSectionIndex(existing) : null;
        if (sectionIndex !== null) {
            this.renderForSection(sectionIndex, false);
        }
        // Always make sure the key is gone from any loaded overlayer too
        // (covers malformed records and an already-erased map entry).
        this.removeInkKeyFromOverlayers(id);
    }

    /**
     * Store a freshly drawn stroke with its current-layout points already
     * resolved. Later store roundtrips of the same annotation are a no-op, so
     * this seed survives until an actual layout invalidation.
     */
    addLocalStroke(annotation: Annotation, seed: FoliateInkLocalStrokeSeed): void {
        this.annotations.set(annotation.id, annotation);
        this.resolvedPointsCache.set(annotation.id, {
            generation: this.layoutGeneration,
            sectionIndex: seed.sectionIndex,
            doc: seed.doc,
            points: seed.points.map((point) => ({ x: point.x, y: point.y })),
        });
        this.revision += 1;
        this.renderForSection(seed.sectionIndex, true);
    }

    /** Store a freshly drawn page stroke and render it on its page surface. */
    addLocalPageStroke(annotation: Annotation): void {
        if (!isInkAnnotation(annotation)) return;
        this.annotations.set(annotation.id, annotation);
        this.revision += 1;
        const sectionIndex = getInkAnnotationRenderSectionIndex(annotation);
        if (sectionIndex === null) {
            this.removeInkKeyFromOverlayers(annotation.id);
            return;
        }
        this.renderForSection(sectionIndex, true);
    }

    /** Remove a locally erased stroke from the map/overlay immediately. */
    removeLocalStroke(id: string): Annotation | undefined {
        const existing = this.annotations.get(id);
        if (!existing) return undefined;
        this.annotations.delete(id);
        this.resolvedPointsCache.delete(id);
        this.removeInkKeyFromOverlayers(id);
        this.revision += 1;
        return existing;
    }

    /** Resolve (and cache) a reflow stroke's section-local points. */
    resolvePointsForAnnotation(
        annotation: Annotation,
        payload: InkReflowPayloadAny,
        sectionIndex: number,
        doc: Document | null,
    ): InkAnchorPoint[] {
        const cached = this.resolvedPointsCache.get(annotation.id);
        if (
            cached
            && cached.generation === this.layoutGeneration
            && cached.sectionIndex === sectionIndex
            && cached.doc === doc
        ) {
            return cached.points;
        }
        let points: InkAnchorPoint[];
        if (payload.version === 2) {
            points = resolveReflowV2StrokePoints(
                payload,
                {
                    view: this.host.getView(),
                    doc,
                    sectionIndex,
                    fallbackFontSize: this.host.getRenderScale() * DEFAULT_INK_FONT_SIZE,
                    cache: this.v2MeasurementCache,
                },
                { allowAnchor: this.createAnchorSectionGuard(sectionIndex) as (anchor: InkPointAnchorV2, index: number) => boolean },
            );
        } else if (payload.version === 1) {
            const sectionBox = sectionBoxForDocument(doc);
            points = resolveReflowStrokePoints(
                payload,
                { view: this.host.getView(), doc, sectionIndex, sectionBox },
                { allowAnchor: this.createAnchorSectionGuard(sectionIndex) as (anchor: InkPointAnchor, index: number) => boolean },
            );
        } else {
            points = [];
        }
        this.resolvedPointsCache.set(annotation.id, {
            generation: this.layoutGeneration,
            sectionIndex,
            doc,
            points,
        });
        return points;
    }

    private createAnchorSectionGuard(sectionIndex: number): (anchor: InkPointAnchor | InkPointAnchorV2) => boolean {
        const view = this.host.getView();
        if (!view) return () => false;
        return (anchor: InkPointAnchor | InkPointAnchorV2) => {
            if (anchor.kind === "section") return true;
            const locator = anchor.kind === "text" ? anchor.cfi : anchor.locator;
            let resolved: unknown;
            try {
                if (typeof view.resolveNavigation === "function") {
                    resolved = view.resolveNavigation(locator);
                } else if (typeof view.resolveCFI === "function") {
                    resolved = view.resolveCFI(locator);
                } else {
                    return false;
                }
            } catch {
                return false;
            }
            if (!resolved) return false;
            if (typeof resolved === "object") {
                const index = (resolved as { index?: unknown }).index;
                if (typeof index === "number" && Number.isFinite(index)) {
                    return index === sectionIndex;
                }
            }
            return true;
        };
    }

    private getComicSurfaces(): ComicPageSurface[] {
        try {
            const surfaces = this.host.getComicSurfaces?.();
            return Array.isArray(surfaces) ? surfaces : [];
        } catch {
            return [];
        }
    }

    private findComicSurface(
        sectionIndex: number,
        doc?: Document | null,
        content?: any,
    ): ComicPageSurface | null {
        const surfaces = this.getComicSurfaces();
        if (doc) {
            const byDoc = surfaces.find((surface) =>
                surface.sectionIndex === sectionIndex && surface.doc === doc);
            if (byDoc) return byDoc;
        }
        const byIndex = surfaces.find((surface) => surface.sectionIndex === sectionIndex);
        if (byIndex) return byIndex;
        return this.createFallbackComicSurface(sectionIndex, doc, content);
    }

    /**
     * Direct renderer hosts (outside the engine's comic surface adapter) may
     * still provide a content overlayer on a comic-like section containing a
     * page image. Derive the page surface from that document so page ink works
     * with the same offset conversion.
     */
    private createFallbackComicSurface(
        sectionIndex: number,
        doc: Document | null | undefined,
        content: any,
    ): ComicPageSurface | null {
        if (!doc || this.host.isComic?.() !== true) return null;
        const overlayer = content?.overlayer;
        if (!overlayer || typeof overlayer.addInk !== "function") return null;
        let image: Element | null = null;
        try {
            image = doc.querySelector?.("img") ?? null;
        } catch {
            image = null;
        }
        if (!image) return null;
        const measure = (element: Element | null | undefined): ComicRect | null => {
            if (!element || typeof element.getBoundingClientRect !== "function") return null;
            try {
                const rect = element.getBoundingClientRect();
                if (!rect) return null;
                const { left, top, width, height } = rect;
                if (![left, top, width, height].every((value) => Number.isFinite(value))) return null;
                if (width <= 0 || height <= 0) return null;
                return { left, top, width, height };
            } catch {
                return null;
            }
        };
        const getImageRect = () => measure(image)
            ?? measure(doc.documentElement)
            ?? measure(doc.body);
        const styleElements: Element[] = [];
        if (doc.documentElement) styleElements.push(doc.documentElement);
        if (doc.body) styleElements.push(doc.body);
        const cursorElements: Element[] = [];
        if (doc.documentElement) cursorElements.push(doc.documentElement);
        if (doc.body) cursorElements.push(doc.body);
        return {
            sectionIndex,
            pageNumber: sectionIndex + 1,
            doc,
            image,
            overlayer,
            eventRoot: doc,
            styleElements,
            cursorElements,
            getImageRect,
            getDisplayScale: () => getComicDisplayScale(doc),
            normalizedToOverlay: (normalized: ComicPoint) => {
                const rect = getImageRect();
                if (!rect) return null;
                const point = pagePointToComic(normalized, rect);
                const offset = computeInkOverlayOffset(inkOverlayContextFor(
                    doc,
                    overlayer,
                    this.host.getViewScale?.() ?? 1,
                ));
                return { x: point.x + offset.dx, y: point.y + offset.dy };
            },
            normalizedToDisplay: (normalized: ComicPoint) => {
                const rect = getImageRect();
                if (!rect) return null;
                return pagePointToComic(normalized, rect);
            },
            pointerToNormalized: (point: ComicPoint) => {
                const rect = getImageRect();
                if (!rect) return null;
                return comicPointToPage(point, rect);
            },
        };
    }

    renderForSection(sectionIndex: number, force = false): void {
        const view = this.host.getView();
        const book = this.host.getBook();
        if (!view || !book || !Number.isInteger(sectionIndex) || sectionIndex < 0) return;
        const content = this.findContent(sectionIndex);
        const doc = content?.doc ?? null;
        const contentOverlayer = content?.overlayer;
        const comicSurface = this.findComicSurface(sectionIndex, doc, content);
        const comicOverlayer = comicSurface?.overlayer;

        const overlayers: Array<{ overlayer: any; includeReflow: boolean; surface: ComicPageSurface | null }> = [];
        if (contentOverlayer && typeof contentOverlayer.addInk === "function") {
            const sameAsComic = Boolean(comicOverlayer && comicOverlayer === contentOverlayer);
            overlayers.push({
                overlayer: contentOverlayer,
                // Keep reflow annotations enabled even when a comic surface
                // shares the same overlayer; page ink is rendered in the same
                // loop below.
                includeReflow: true,
                surface: sameAsComic ? comicSurface : null,
            });
        }
        if (comicOverlayer && typeof comicOverlayer.addInk === "function"
            && comicOverlayer !== contentOverlayer) {
            overlayers.push({ overlayer: comicOverlayer, includeReflow: false, surface: comicSurface });
        }
        if (overlayers.length === 0) return;
        this.rememberPaginationSignature(sectionIndex);

        for (const target of overlayers) {
            this.renderIntoOverlayer(
                target.overlayer,
                sectionIndex,
                doc,
                target.includeReflow,
                target.surface,
                force,
            );
        }
    }

    private renderIntoOverlayer(
        overlayer: any,
        sectionIndex: number,
        doc: Document | null,
        includeReflow: boolean,
        comicSurface: ComicPageSurface | null,
        force: boolean,
    ): void {
        const rendered = this.renderedOverlayers.get(overlayer);
        if (
            !force
            && rendered
            && rendered.generation === this.layoutGeneration
            && rendered.revision === this.revision
        ) {
            return;
        }

        const offset = includeReflow
            ? computeInkOverlayOffset(inkOverlayContextFor(
                doc,
                overlayer,
                this.host.getViewScale?.() ?? 1,
            ))
            : { dx: 0, dy: 0 };
        const keys = new Set<string>();
        const signatures = new Map<string, string>();
        const previousKeys = this.overlayerKeys.get(overlayer);
        const previousSignatures = this.overlayerSignatures.get(overlayer);
        const renderScale = this.host.getRenderScale();

        for (const annotation of this.annotations.values()) {
            const reflowPayload = includeReflow ? getRenderableReflowInk(annotation) : null;
            if (reflowPayload && reflowPayload.sectionIndex === sectionIndex) {
                const sectionPoints = this.resolvePointsForAnnotation(
                    annotation,
                    reflowPayload,
                    sectionIndex,
                    doc,
                );
                if (sectionPoints.length < 2) continue;
                const overlayPoints = convertInkPointsToOverlay(sectionPoints, offset);
                if (overlayPoints.length < 2) continue;
                this.drawInkStroke(
                    overlayer,
                    annotation,
                    overlayPoints,
                    getInkStrokeStyle(annotation, renderScale),
                    previousKeys,
                    previousSignatures,
                    keys,
                    signatures,
                );
                continue;
            }

            if (!comicSurface) continue;
            const pagePayload = getRenderablePageInk(annotation);
            if (!pagePayload || pagePayload.pageNumber !== sectionIndex + 1) continue;
            if (pagePayload.pageNumber !== comicSurface.pageNumber) continue;
            const overlayPoints: InkAnchorPoint[] = [];
            for (const normalized of pagePayload.points) {
                let mapped: InkAnchorPoint | null = null;
                try {
                    mapped = comicSurface.normalizedToOverlay(normalized);
                } catch {
                    mapped = null;
                }
                if (!mapped || !Number.isFinite(mapped.x) || !Number.isFinite(mapped.y)) continue;
                overlayPoints.push({ x: mapped.x, y: mapped.y });
            }
            if (overlayPoints.length < 2) continue;
            const style = getInkStrokeStyle(annotation, renderScale);
            const displayScale = comicSurface.getDisplayScale
                ? comicSurface.getDisplayScale()
                : getComicDisplayScale(comicSurface.doc);
            const safeDisplayScale = Number.isFinite(displayScale) && displayScale > 0 ? displayScale : 1;
            this.drawInkStroke(
                overlayer,
                annotation,
                overlayPoints,
                {
                    color: style.color,
                    // Overlay paths live in inner CSS pixels for paged
                    // iframes; divide by the frame display ratio so the
                    // on-screen stroke thickness stays consistent with scroll
                    // mode and numeric/fit-page zoom changes.
                    width: style.width / safeDisplayScale,
                },
                previousKeys,
                previousSignatures,
                keys,
                signatures,
            );
        }

        if (previousKeys) {
            for (const key of previousKeys) {
                if (keys.has(key)) continue;
                if (typeof overlayer.removeInk === "function") {
                    try {
                        overlayer.removeInk(key);
                    } catch {
                        // Stale-key cleanup must not break other overlays.
                    }
                }
            }
        }
        this.overlayerKeys.set(overlayer, keys);
        this.overlayerSignatures.set(overlayer, signatures);
        this.renderedOverlayers.set(overlayer, {
            generation: this.layoutGeneration,
            revision: this.revision,
        });
    }

    private drawInkStroke(
        overlayer: any,
        annotation: Annotation,
        overlayPoints: InkAnchorPoint[],
        style: { color: string; width: number },
        previousKeys: Set<string> | undefined,
        previousSignatures: Map<string, string> | undefined,
        keys: Set<string>,
        signatures: Map<string, string>,
    ): void {
        const signature = this.strokeSignature(overlayPoints, style.color, style.width);
        const alreadyDrawn = previousKeys?.has(annotation.id)
            && previousSignatures?.get(annotation.id) === signature;
        if (alreadyDrawn) {
            keys.add(annotation.id);
            signatures.set(annotation.id, signature);
            return;
        }
        try {
            overlayer.addInk(annotation.id, overlayPoints, style.color, style.width);
            keys.add(annotation.id);
            signatures.set(annotation.id, signature);
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[foliate] failed to render ink stroke', error);
        }
    }

    private strokeSignature(
        points: readonly InkAnchorPoint[],
        color: string,
        width: number,
    ): string {
        let data = `${color}|${width}`;
        for (const point of points) data += `|${point.x},${point.y}`;
        return data;
    }

    /**
     * Layout metrics exposed by the foliate paginator for the active section.
     * Both rendering and relocation read this single renderer-only signature,
     * so the same layout always produces the same value regardless of which
     * event observed it. `detail.size` is intentionally not included: the
     * paginator derives it from the page count (`1 / (pages - 2)`) on every
     * paged relocate, which would falsely invalidate on ordinary page turns.
     * Page position (`page`, `fraction`, `start`) and CFI ranges are excluded
     * for the same reason; a changed page count or viewport/content size means
     * anchors must be re-resolved.
     */
    private readPaginationSignature(): string | null {
        const renderer = this.host.getView()?.renderer as any;
        if (!renderer || typeof renderer !== "object") return null;
        const parts: string[] = [];
        let hasMetric = false;
        const pushRounded = (key: string, value: unknown, digits = 2): void => {
            if (typeof value !== "number" || !Number.isFinite(value)) return;
            const factor = 10 ** digits;
            parts.push(`${key}:${Math.round(value * factor) / factor}`);
            hasMetric = true;
        };
        try {
            parts.push(`scrolled:${renderer.scrolled ? 1 : 0}`);
            if (typeof renderer.pages === "number" && Number.isFinite(renderer.pages)) {
                parts.push(`pages:${Math.round(renderer.pages)}`);
                hasMetric = true;
            }
            pushRounded("size", renderer.size);
            pushRounded("viewSize", renderer.viewSize);
        } catch {
            // A renderer without a mounted view can throw from its getters.
            return null;
        }
        return hasMetric ? parts.join("|") : null;
    }

    private rememberPaginationSignature(sectionIndex: number): void {
        if (!Number.isInteger(sectionIndex) || sectionIndex < 0) return;
        const signature = this.readPaginationSignature();
        if (signature !== null) {
            this.paginationSignatures.set(sectionIndex, signature);
        }
    }

    shouldInvalidateForPagination(sectionIndex: number): boolean {
        if (!Number.isInteger(sectionIndex) || sectionIndex < 0) return false;
        const signature = this.readPaginationSignature();
        if (signature === null) return false;
        const previous = this.paginationSignatures.get(sectionIndex);
        if (previous === undefined) {
            this.paginationSignatures.set(sectionIndex, signature);
            return false;
        }
        if (previous === signature) return false;
        this.paginationSignatures.set(sectionIndex, signature);
        return true;
    }

    refreshLoadedSections(force = false): void {
        const view = this.host.getView();
        const book = this.host.getBook();
        if (!view || !book) return;
        const indices = new Set<number>();
        for (const content of this.getContents()) {
            const index = content?.index;
            if (typeof index === "number" && Number.isInteger(index) && index >= 0) {
                indices.add(index);
            }
        }
        for (const surface of this.getComicSurfaces()) {
            if (Number.isInteger(surface.sectionIndex) && surface.sectionIndex >= 0) {
                indices.add(surface.sectionIndex);
            }
        }
        for (const index of indices) {
            this.renderForSection(index, force);
        }
    }

    private cancelScheduledRefresh(): void {
        if (this.refreshFrame !== null && typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(this.refreshFrame);
        }
        this.refreshFrame = null;
        this.refreshGeneration = null;
    }

    private scheduleRefresh(): void {
        if (this.refreshFrame !== null) {
            this.refreshGeneration = this.layoutGeneration;
            return;
        }
        this.refreshGeneration = this.layoutGeneration;
        const runRefresh = (): void => {
            const expectedGeneration = this.refreshGeneration;
            this.refreshFrame = null;
            this.refreshGeneration = null;
            if (expectedGeneration !== this.layoutGeneration) return;
            this.resolvedPointsCache.clear();
            this.v2MeasurementCache.clear();
            this.refreshLoadedSections(true);
        };
        if (typeof requestAnimationFrame !== "function") {
            runRefresh();
            return;
        }
        this.refreshFrame = requestAnimationFrame(runRefresh);
    }

    invalidateLayout(options: FoliateInkRenderInvalidateOptions = {}): void {
        this.layoutGeneration += 1;
        this.revision += 1;
        this.anchorCache.generation = this.layoutGeneration;
        this.anchorCache.clear();
        this.resolvedPointsCache.clear();
        this.v2MeasurementCache.clear();
        const refreshNow = options.refreshNow !== false;
        const schedule = options.schedule === true || (options.refreshNow === false && options.schedule !== false);
        if (refreshNow) {
            this.cancelScheduledRefresh();
            this.refreshLoadedSections(false);
        }
        if (schedule) this.scheduleRefresh();
    }

    resetForNewBook(): void {
        this.cancelScheduledRefresh();
        this.annotations.clear();
        this.layoutGeneration += 1;
        this.revision += 1;
        this.anchorCache.generation = this.layoutGeneration;
        this.anchorCache.clear();
        this.resolvedPointsCache.clear();
        this.v2MeasurementCache.clear();
        this.overlayerKeys = new WeakMap();
        this.overlayerSignatures = new WeakMap();
        this.renderedOverlayers = new WeakMap();
        this.paginationSignatures.clear();
    }

    destroy(): void {
        this.cancelScheduledRefresh();
        this.annotations.clear();
        this.resolvedPointsCache.clear();
        this.v2MeasurementCache.clear();
        this.overlayerKeys = new WeakMap();
        this.overlayerSignatures = new WeakMap();
        this.renderedOverlayers = new WeakMap();
        this.paginationSignatures.clear();
    }

    private removeInkKeyFromOverlayers(id: string): void {
        const overlayers = new Set<any>();
        for (const content of this.getContents()) {
            if (content?.overlayer) overlayers.add(content.overlayer);
        }
        for (const surface of this.getComicSurfaces()) {
            if (surface?.overlayer) overlayers.add(surface.overlayer);
        }
        for (const overlayer of overlayers) {
            if (!overlayer) continue;
            const keys = this.overlayerKeys.get(overlayer);
            if (keys && keys.has(id) && typeof overlayer.removeInk === "function") {
                try {
                    overlayer.removeInk(id);
                } catch {
                    // Keep cleaning the other loaded sections.
                }
                keys.delete(id);
            }
            this.overlayerSignatures.get(overlayer)?.delete(id);
        }
    }
}

# Reflow Geometric Zoom Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make reflow Layout Zoom one geometric view transform shared by text and ink overlays without changing typography, line breaks, pagination, anchor geometry, or fixed-layout behavior.

**Architecture:** Keep `fontSize` as the only reflow typography scale and add a dedicated geometric stage layer inside the paginator runtime. Preserve the existing `#view.element` translate/page-transition layer, add explicit Paged pan and scrollbar controls, route all input through one iframe-aware gesture controller, and keep every coordinate/anchor in base content space. Sync these changes through `scripts/patches/paginator-js-runtime.patch`, tests, E2E, and documentation.

**Tech Stack:** TypeScript, React 19, Zustand, Foliate paginator runtime, Vitest + jsdom, Node E2E spec harness.

> Commit every step with `git commit -s` and the repository AI trailer `Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>`.

---

### Task 0: Real-WebView spike and post-warm-up baseline

**Files:**
- Modify: `docs/reader.md` (record coordinate contract findings)
- Modify: `docs/testing-e2e.md` (record platform baseline method/values)

- [ ] **Step 1: Run the spike before locking runtime patches**

Start the dev app on WebView2 (`pnpm dev:tauri`) and on a Linux WebKitGTK host (`pnpm dev`/E2E harness). Open a reflow EPUB at 100%, 150%, and 200% and record:
- iframe-local pointer coordinates vs transformed viewport coordinates, `Range.getClientRects()` under scale, and selection/dictionary popover alignment;
- 100% identity clarity/geometry, fractional-scale crispness, scroll extents, Paged edge behavior, RTL/vertical/double-spread behavior;
- empty/zero-size/failed-section behavior and iframe touch/pointer cancellation with Pen/Eraser;
- after warm-up (fonts/layers/caches settled), p95 frame time, memory, DOM/listener/layer counts over repeated stable-interval cycles of 150%-200% zoom/pan and flow switches.

Record the measured method/values and any platform difference in `docs/reader.md`/`docs/testing-e2e.md`. Expected: concrete finite thresholds/observations recorded; if any assumption (coordinates, touch-action, scrollbars, transform layering) differs, adjust the implementation snippets below before committing runtime patches.

- [ ] **Step 2: Commit the spike record**

```bash
git add docs/reader.md docs/testing-e2e.md
git commit -s -m "docs(reader): record geometric zoom webview spike"
```

---

### Task 1: Base typography, view-scale, and coordinate helpers

**Files:**
- Modify: `src/features/reader/lib/reader-typography.ts`
- Create: `src/features/reader/lib/reader-view-scale.ts`
- Create: `src/features/reader/lib/reader-view-geometry.ts`
- Modify: `tests/reader-typography.test.ts`
- Create: `tests/reader-view-scale.test.ts`
- Create: `tests/reader-view-geometry.test.ts`

- [ ] **Step 1: Rewrite typography tests for base font size only and add failing scale/geometry tests**

Replace `tests/reader-typography.test.ts` with:

```ts
import { describe, expect, it } from "vitest";
import {
    DEFAULT_READER_FONT_SIZE,
    MIN_READER_MEASURE_PX,
    READER_MEASURE_EM,
    formatReaderFontSizePx,
    resolveInkBaseScale,
    resolveReaderFontSize,
    resolveReaderMeasureCap,
} from "../src/features/reader/lib/reader-typography";

describe("reader typography", () => {
    it("sanitizes the base font size without applying Layout Zoom", () => {
        expect(resolveReaderFontSize(18)).toBe(18);
        expect(resolveReaderFontSize(27)).toBe(27);
        expect(resolveReaderFontSize(17.12345)).toBe(17.1235);
        expect(resolveReaderFontSize(undefined)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(null)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(0)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(-4)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.NaN)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.POSITIVE_INFINITY)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.MAX_VALUE)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize(Number.MIN_VALUE)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveReaderFontSize("24" as unknown as number)).toBe(DEFAULT_READER_FONT_SIZE);
    });

    it("formats base font size in CSS pixels", () => {
        expect(formatReaderFontSizePx(18)).toBe("18px");
        expect(formatReaderFontSizePx(19.8)).toBe("19.8px");
        expect(formatReaderFontSizePx(Number.NaN)).toBe("18px");
        expect(formatReaderFontSizePx(0)).toBe("18px");
        expect(formatReaderFontSizePx(-4)).toBe("18px");
        expect(formatReaderFontSizePx(Number.MAX_VALUE)).toBe("18px");
    });

    it("computes measure cap from base font size with the 480px floor", () => {
        expect(resolveReaderMeasureCap(18)).toBe(18 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(27)).toBe(27 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(11)).toBe(MIN_READER_MEASURE_PX);
        expect(resolveReaderMeasureCap(0)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.NaN)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.MAX_VALUE)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
    });

    it("computes ink base scale from base font size only", () => {
        expect(resolveInkBaseScale(18)).toBe(1);
        expect(resolveInkBaseScale(27)).toBe(1.5);
        expect(resolveInkBaseScale(36)).toBe(2);
        expect(resolveInkBaseScale(0)).toBe(1);
        expect(resolveInkBaseScale(Number.NaN)).toBe(1);
        expect(resolveInkBaseScale(undefined)).toBe(1);
    });
});
```

Create `tests/reader-view-scale.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
    DEFAULT_VIEW_SCALE,
    clampPanOffset,
    computePanBounds,
    formatStageTransform,
    normalizeViewScale,
    preserveFocalPan,
    resolveEraserTolerance,
    resolveKeyboardPanStep,
    resolveSafeDimension,
    resolveScaledFootprint,
    resolveViewScale,
} from "../src/features/reader/lib/reader-view-scale";

describe("reader view scale", () => {
    it("resolves and sanitizes persisted zoom percent", () => {
        expect(resolveViewScale(150)).toBe(1.5);
        expect(resolveViewScale(50)).toBe(0.5);
        expect(resolveViewScale(33.33333)).toBe(0.3333);
        expect(resolveViewScale(undefined)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(null)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(0)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(-50)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(Number.NaN)).toBe(DEFAULT_VIEW_SCALE);
        expect(resolveViewScale(Number.POSITIVE_INFINITY)).toBe(DEFAULT_VIEW_SCALE);
    });

    it("normalizes already-multiplied engine zoom levels", () => {
        expect(normalizeViewScale(1.5)).toBe(1.5);
        expect(normalizeViewScale(0.5)).toBe(0.5);
        expect(normalizeViewScale(Number.NaN)).toBe(DEFAULT_VIEW_SCALE);
        expect(normalizeViewScale(-1)).toBe(DEFAULT_VIEW_SCALE);
    });

    it("formats identity versus scaled stage transforms", () => {
        expect(formatStageTransform(1)).toBe("none");
        expect(formatStageTransform(1.5)).toBe("scale(1.5)");
        expect(formatStageTransform(0.5)).toBe("scale(0.5)");
        expect(formatStageTransform(0)).toBe("none");
        expect(formatStageTransform(Number.NaN)).toBe("none");
    });

    it("computes finite scaled footprints and pan bounds", () => {
        expect(resolveScaledFootprint(1000, 500, 1.5)).toEqual({ width: 1500, height: 750 });
        expect(resolveScaledFootprint(0, 0, 1.5)).toEqual({ width: 0, height: 0 });
        expect(resolveScaledFootprint(Number.NaN, -1, 2)).toEqual({ width: 0, height: 0 });
        expect(computePanBounds(1000, 1000, 500, 400, 1.5)).toEqual({ maxX: 1000, maxY: 1100 });
        expect(computePanBounds(400, 300, 500, 400, 1.5)).toEqual({ maxX: 100, maxY: 50 });
        expect(computePanBounds(200, 100, 500, 400, 1)).toEqual({ maxX: 0, maxY: 0 });
        expect(computePanBounds(100, 100, Number.NaN, Number.NaN, 1)).toEqual({ maxX: 100, maxY: 100 });
    });

    it("clamps pan offsets to valid finite bounds", () => {
        expect(clampPanOffset(-10, 100)).toBe(0);
        expect(clampPanOffset(50, 100)).toBe(50);
        expect(clampPanOffset(150, 100)).toBe(100);
        expect(clampPanOffset(Number.NaN, 100)).toBe(0);
        expect(clampPanOffset(10, Number.NaN)).toBe(0);
    });

    it("preserves the content under a focal point after scale changes", () => {
        expect(preserveFocalPan({
            focalX: 250,
            focalY: 200,
            oldScale: 1,
            newScale: 2,
            oldPanX: 0,
            oldPanY: 0,
            baseWidth: 1000,
            baseHeight: 1000,
            viewportWidth: 500,
            viewportHeight: 400,
        })).toEqual({ panX: 250, panY: 200 });

        expect(preserveFocalPan({
            focalX: 0,
            focalY: 0,
            oldScale: 2,
            newScale: 1,
            oldPanX: 1500,
            oldPanY: 1600,
            baseWidth: 1000,
            baseHeight: 1000,
            viewportWidth: 500,
            viewportHeight: 400,
        })).toEqual({ panX: 0, panY: 0 });

        expect(preserveFocalPan({
            focalX: 0,
            focalY: 0,
            oldScale: 1,
            newScale: 2,
            oldPanX: 999999,
            oldPanY: -999999,
            baseWidth: 1000,
            baseHeight: 1000,
            viewportWidth: 500,
            viewportHeight: 400,
        })).toEqual({ panX: 1500, panY: 0 });
    });

    it("computes bounded keyboard pan steps and screen-constant eraser tolerance", () => {
        expect(resolveKeyboardPanStep(800)).toBe(80);
        expect(resolveKeyboardPanStep(120)).toBe(24);
        expect(resolveKeyboardPanStep(0)).toBe(24);
        expect(resolveKeyboardPanStep(Number.NaN)).toBe(24);
        expect(resolveEraserTolerance(12, 1)).toBe(12);
        expect(resolveEraserTolerance(12, 1.5)).toBe(8);
        expect(resolveEraserTolerance(12, 2)).toBe(6);
        expect(resolveEraserTolerance(12, 0)).toBe(12);
        expect(resolveEraserTolerance(Number.NaN, 1.5)).toBe(8);
    });

    it("keeps zero or invalid dimensions safe for empty/failed sections", () => {
        expect(resolveSafeDimension(360, 1)).toBe(360);
        expect(resolveSafeDimension(0, 1)).toBe(1);
        expect(resolveSafeDimension(-5, 1)).toBe(1);
        expect(resolveSafeDimension(Number.NaN, 1)).toBe(1);
        expect(resolveSafeDimension(Number.POSITIVE_INFINITY, 1)).toBe(1);
    });
});
```

Create `tests/reader-view-geometry.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
    basePointToVisualPoint,
    baseRectToVisualRect,
    visualPointToBasePoint,
} from "../src/features/reader/lib/reader-view-geometry";

describe("reader view geometry", () => {
    it("converts iframe-local rects to visual viewport coordinates once", () => {
        expect(baseRectToVisualRect(
            { left: 10, top: 20, width: 100, height: 50 },
            { left: 100, top: 50 },
            1.5,
        )).toEqual({ left: 115, top: 80, width: 150, height: 75 });
        expect(baseRectToVisualRect(
            { left: 10, top: 20, width: 100, height: 50 },
            { left: 100, top: 50 },
            1,
        )).toEqual({ left: 110, top: 70, width: 100, height: 50 });
    });

    it("round-trips base and visual points at fractional scale", () => {
        const origin = { left: 120, top: 40 };
        const visual = basePointToVisualPoint({ x: 30, y: 20 }, origin, 1.25);
        expect(visual).toEqual({ x: 157.5, y: 65 });
        expect(visualPointToBasePoint(visual, origin, 1.25)).toEqual({ x: 30, y: 20 });
    });

    it("sanitizes invalid geometry and scales", () => {
        expect(baseRectToVisualRect(
            { left: Number.NaN, top: 10, width: -4, height: Number.POSITIVE_INFINITY },
            { left: Number.NaN, top: 5 },
            0,
        )).toEqual({ left: 0, top: 15, width: 0, height: 0 });
        expect(basePointToVisualPoint({ x: 5, y: 6 }, { left: 10, top: 20 }, 0)).toEqual({ x: 15, y: 26 });
        expect(visualPointToBasePoint({ x: 15, y: 26 }, { left: 10, top: 20 }, 0)).toEqual({ x: 5, y: 6 });
    });
});
```

- [ ] **Step 2: Run the failing helper tests**

Run: `pnpm test tests/reader-typography.test.ts tests/reader-view-scale.test.ts tests/reader-view-geometry.test.ts`
Expected: FAIL because the new helper modules/functions do not exist.

- [ ] **Step 3: Implement the pure helpers**

Replace `src/features/reader/lib/reader-typography.ts` with:

```ts
export const DEFAULT_READER_FONT_SIZE = 18;
export const READER_MEASURE_EM = 40;
export const MIN_READER_MEASURE_PX = 480;
const READER_FONT_PRECISION = 4;

function isFinitePositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function roundToPrecision(value: number, digits: number): number {
    const factor = 10 ** digits;
    const rounded = Math.round(value * factor) / factor;
    return rounded === 0 ? 0 : rounded;
}

function roundPositive(value: unknown, fallback: number): number {
    if (!isFinitePositive(value)) return fallback;
    const rounded = roundToPrecision(value, READER_FONT_PRECISION);
    return isFinitePositive(rounded) ? rounded : fallback;
}

export function resolveReaderFontSize(fontSize: number | null | undefined): number {
    return roundPositive(fontSize, DEFAULT_READER_FONT_SIZE);
}

export function formatReaderFontSizePx(fontSize: number | null | undefined): string {
    return `${resolveReaderFontSize(fontSize)}px`;
}

export function resolveReaderMeasureCap(fontSize: number | null | undefined): number {
    const size = resolveReaderFontSize(fontSize);
    const cap = roundPositive(size * READER_MEASURE_EM, DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
    return Math.max(MIN_READER_MEASURE_PX, cap);
}

export function resolveInkBaseScale(fontSize: number | null | undefined): number {
    return roundPositive(resolveReaderFontSize(fontSize) / DEFAULT_READER_FONT_SIZE, 1);
}
```

Create `src/features/reader/lib/reader-view-scale.ts`:

```ts
export const DEFAULT_VIEW_SCALE = 1;
const VIEW_SCALE_PRECISION = 4;
const KEYBOARD_PAN_STEP_RATIO = 0.1;
const MIN_KEYBOARD_PAN_STEP_PX = 24;
const DEFAULT_ERASER_TOLERANCE_PX = 12;

function isFinitePositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function finiteNumber(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function finiteNonNegative(value: unknown, fallback = 0): number {
    const number = finiteNumber(value, fallback);
    return number >= 0 ? number : fallback;
}

function roundToPrecision(value: number, digits: number): number {
    const factor = 10 ** digits;
    const rounded = Math.round(value * factor) / factor;
    return rounded === 0 ? 0 : rounded;
}

export function normalizeViewScale(scale: number | null | undefined): number {
    if (!isFinitePositive(scale)) return DEFAULT_VIEW_SCALE;
    const rounded = roundToPrecision(scale, VIEW_SCALE_PRECISION);
    return isFinitePositive(rounded) ? rounded : DEFAULT_VIEW_SCALE;
}

export function resolveViewScale(zoomPercent: number | null | undefined): number {
    const percent = isFinitePositive(zoomPercent) ? zoomPercent : 100;
    return normalizeViewScale(percent / 100);
}

export function formatStageTransform(scale: number | null | undefined): string {
    const normalized = normalizeViewScale(scale);
    return normalized === 1 ? "none" : `scale(${normalized})`;
}

export function resolveSafeDimension(value: number | null | undefined, fallback = 1): number {
    return isFinitePositive(value) ? value : fallback;
}

export interface ScaledFootprint {
    width: number;
    height: number;
}

export function resolveScaledFootprint(
    baseWidth: number | null | undefined,
    baseHeight: number | null | undefined,
    scale: number | null | undefined,
): ScaledFootprint {
    const normalized = normalizeViewScale(scale);
    return {
        width: finiteNonNegative(baseWidth, 0) * normalized,
        height: finiteNonNegative(baseHeight, 0) * normalized,
    };
}

export function computePanBounds(
    baseWidth: number | null | undefined,
    baseHeight: number | null | undefined,
    viewportWidth: number | null | undefined,
    viewportHeight: number | null | undefined,
    scale: number | null | undefined,
): { maxX: number; maxY: number } {
    const footprint = resolveScaledFootprint(baseWidth, baseHeight, scale);
    return {
        maxX: Math.max(0, footprint.width - finiteNonNegative(viewportWidth, 0)),
        maxY: Math.max(0, footprint.height - finiteNonNegative(viewportHeight, 0)),
    };
}

export function clampPanOffset(value: number | null | undefined, maxOffset: number | null | undefined): number {
    const max = finiteNonNegative(maxOffset, 0);
    return Math.min(max, Math.max(0, finiteNumber(value, 0)));
}

export interface PreserveFocalPanInput {
    focalX: number;
    focalY: number;
    oldScale: number;
    newScale: number;
    oldPanX: number;
    oldPanY: number;
    baseWidth: number;
    baseHeight: number;
    viewportWidth: number;
    viewportHeight: number;
}

export function preserveFocalPan(input: PreserveFocalPanInput): { panX: number; panY: number } {
    const oldScale = normalizeViewScale(input.oldScale);
    const newScale = normalizeViewScale(input.newScale);
    const focalX = finiteNumber(input.focalX, 0);
    const focalY = finiteNumber(input.focalY, 0);
    const baseX = (focalX + finiteNumber(input.oldPanX, 0)) / oldScale;
    const baseY = (focalY + finiteNumber(input.oldPanY, 0)) / oldScale;
    const bounds = computePanBounds(
        input.baseWidth,
        input.baseHeight,
        input.viewportWidth,
        input.viewportHeight,
        newScale,
    );
    return {
        panX: clampPanOffset(baseX * newScale - focalX, bounds.maxX),
        panY: clampPanOffset(baseY * newScale - focalY, bounds.maxY),
    };
}

export function resolveKeyboardPanStep(viewportExtent: number | null | undefined): number {
    const extent = finiteNonNegative(viewportExtent, 0);
    return Math.max(MIN_KEYBOARD_PAN_STEP_PX, Math.round(extent * KEYBOARD_PAN_STEP_RATIO));
}

export function resolveEraserTolerance(
    baseTolerance: number | null | undefined,
    scale: number | null | undefined,
): number {
    const base = isFinitePositive(baseTolerance) ? baseTolerance : DEFAULT_ERASER_TOLERANCE_PX;
    return base / normalizeViewScale(scale);
}
```

Create `src/features/reader/lib/reader-view-geometry.ts`:

```ts
import { normalizeViewScale } from "./reader-view-scale";

export interface Point {
    x: number;
    y: number;
}

export interface Rect {
    left: number;
    top: number;
    width: number;
    height: number;
}

export interface Origin {
    left: number;
    top: number;
}

function finiteNumber(value: unknown, fallback = 0): number {
    return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function finiteSize(value: unknown): number {
    const number = finiteNumber(value, 0);
    return number > 0 ? number : 0;
}

function originOf(origin: Partial<Origin> | null | undefined): Origin {
    return {
        left: finiteNumber(origin?.left, 0),
        top: finiteNumber(origin?.top, 0),
    };
}

export function baseRectToVisualRect(
    baseRect: Partial<Rect> | null | undefined,
    frameOrigin: Partial<Origin> | null | undefined,
    scale: number | null | undefined,
): Rect {
    const normalized = normalizeViewScale(scale);
    const origin = originOf(frameOrigin);
    const left = finiteNumber(baseRect?.left, 0);
    const top = finiteNumber(baseRect?.top, 0);
    return {
        left: origin.left + left * normalized,
        top: origin.top + top * normalized,
        width: finiteSize(baseRect?.width) * normalized,
        height: finiteSize(baseRect?.height) * normalized,
    };
}

export function basePointToVisualPoint(
    point: Partial<Point> | null | undefined,
    frameOrigin: Partial<Origin> | null | undefined,
    scale: number | null | undefined,
): Point {
    const normalized = normalizeViewScale(scale);
    const origin = originOf(frameOrigin);
    return {
        x: origin.left + finiteNumber(point?.x, 0) * normalized,
        y: origin.top + finiteNumber(point?.y, 0) * normalized,
    };
}

export function visualPointToBasePoint(
    point: Partial<Point> | null | undefined,
    frameOrigin: Partial<Origin> | null | undefined,
    scale: number | null | undefined,
): Point {
    const normalized = normalizeViewScale(scale);
    const origin = originOf(frameOrigin);
    return {
        x: (finiteNumber(point?.x, 0) - origin.left) / normalized,
        y: (finiteNumber(point?.y, 0) - origin.top) / normalized,
    };
}
```

- [ ] **Step 4: Run the helper tests and verify they pass**

Run: `pnpm test tests/reader-typography.test.ts tests/reader-view-scale.test.ts tests/reader-view-geometry.test.ts`
Expected: PASS for all three files.

- [ ] **Step 5: Commit the helpers**

```bash
git add src/features/reader/lib/reader-typography.ts src/features/reader/lib/reader-view-scale.ts src/features/reader/lib/reader-view-geometry.ts tests/reader-typography.test.ts tests/reader-view-scale.test.ts tests/reader-view-geometry.test.ts
git commit -s -m "feat(reader): add base typography and view-scale helpers"
```

---

### Task 2: Separate engine typography/ink scale from Zoom and remove Zoom side effects

**Files:**
- Modify: `src/features/reader/engines/foliate-styles.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/engines/foliate-ink-core.ts`
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`
- Modify: `tests/reader-effective-typography.test.ts`
- Modify: `tests/foliate-styles-reapply.test.ts`
- Modify: `tests/foliate-ink-render.test.ts`

- [ ] **Step 1: Add failing engine/style/ink tests for base typography, Zoom-only side effects, and base ink widths**

Add these tests to `tests/reader-effective-typography.test.ts` (replacing the old Zoom-equivalence describes/imports; remove `resolveEffectiveReaderFontSize` import):

```ts
it("keeps reflow font size and measure cap unchanged by Layout Zoom", async () => {
    const engine = new FoliateEngine({});
    const doc = document.implementation.createHTMLDocument("section");
    const renderer = {
        getContents: () => [{ index: 0, doc, overlayer: null }],
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        setStyles: vi.fn(),
        render: vi.fn(),
        size: 100,
        pages: 1,
        viewSize: 100,
    };
    const view = Object.assign(new EventTarget(), {
        renderer,
        style: { setProperty: vi.fn() },
    });
    Object.assign(engine as object, { view, book: {} });
    await engine.init(document.createElement("div"));
    try {
        applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 100 });
        expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
        expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
        expect(renderer.setAttribute).toHaveBeenCalledWith("view-scale", "1");

        applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
        expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
        expect(renderer.setAttribute).toHaveBeenLastCalledWith("view-scale", "1.5");
        expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
    } finally {
        engine.destroy();
    }
});

it("switches font-size and ink width to base font scale while Zoom stays view-only", async () => {
    const engine = new FoliateEngine({});
    const doc = document.implementation.createHTMLDocument("section");
    const renderer = {
        getContents: () => [{ index: 0, doc, overlayer: null }],
        setAttribute: vi.fn(),
        removeAttribute: vi.fn(),
        setStyles: vi.fn(),
        render: vi.fn(),
        size: 100,
        pages: 1,
        viewSize: 100,
    };
    const view = Object.assign(new EventTarget(), {
        renderer,
        style: { setProperty: vi.fn() },
    });
    Object.assign(engine as object, { view, book: {} });
    await engine.init(document.createElement("div"));
    try {
        applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
        const generation = engine.getInkLayoutGeneration();
        engine.setZoomLevel(2);
        expect(engine.getInkLayoutGeneration()).toBe(generation);
        expect((engine as unknown as { getInkRenderScale(): number }).getInkRenderScale()).toBe(1);
        expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");

        applyReaderStyles({ ...baseSettings, fontSize: 36, zoom: 150 });
        expect((engine as unknown as { getInkRenderScale(): number }).getInkRenderScale()).toBe(2);
        expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("36px");
        expect(engine.getInkLayoutGeneration()).toBeGreaterThan(generation);
    } finally {
        engine.destroy();
    }
});
```

Remove obsolete assertions in `tests/reader-effective-typography.test.ts` that assert `effectiveFontSize = fontSize * zoom`, Zoom-scaled measure cap/ink width, or Zoom-triggered ink generation; keep the settings/ordering/fixed-layout tests with base-typography expectations. In `tests/reader-initial-typography.test.ts` (updated in Task 7), old zoom-multiplied font-size/ink-width expectations are replaced by base font-size plus `view-scale` expectations.

Add to `tests/foliate-ink-render.test.ts` (replace old `inkRenderScale` assertions):

```ts
expect(inkRenderScale(18)).toBe(1);
expect(inkRenderScale(27)).toBe(1.5);
expect(inkRenderScale(36)).toBe(2);
expect(inkRenderScale(Number.NaN)).toBe(1);
```

Add to `tests/foliate-styles-reapply.test.ts`:
- In `uses effective typography...`, expect `max-inline-size` stays `"720px"` when `zoomLevel` changes on reflow; expect `"1080px"` only when `fontSize: 27`.
- Check the generated CSS font-size is `18px` for font 18 with zoom 1.5 and `27px` for font 27 at zoom 1.

- [ ] **Step 2: Run the failing engine/style/ink tests**

Run: `pnpm test tests/reader-effective-typography.test.ts tests/foliate-styles-reapply.test.ts tests/foliate-ink-render.test.ts`
Expected: FAIL on missing `view-scale`, old effective-zoom font-size assertions, and old ink width scale.

- [ ] **Step 3: Update styles and engine to base typography and view-scale attribute**

Modify `src/features/reader/engines/foliate-styles.ts`:
- Import `formatReaderFontSizePx`, `resolveReaderMeasureCap` (remove effective helpers).
- In `applyRendererLayoutAttributes`, compute:

```ts
const maxInlineSize = `${resolveReaderMeasureCap(currentSettings?.fontSize)}px`;
renderer.setAttribute("max-inline-size", maxInlineSize);
```

- In `buildFoliateStyles`:

```ts
const htmlFontSize = isFixedLayoutFormat
    ? `calc(${currentSettings.fontSize}px * var(--reader-zoom, 1))`
    : formatReaderFontSizePx(currentSettings.fontSize);
```

- Change `computeFoliateCssKey` to:

```ts
export function computeFoliateCssKey(
    currentSettings: EffectiveReaderSettings,
    theme: ReaderTheme,
    zoomLevel: number,
    flow: ReadingFlow,
    isFixedLayoutFormat = false,
): string {
    return [
        currentSettings.fontSize,
        currentSettings.lineHeight,
        currentSettings.fontFamily,
        currentSettings.letterSpacing,
        currentSettings.wordSpacing,
        currentSettings.textAlign,
        currentSettings.hyphenation,
        currentSettings.forcePublisherStyles ?? false,
        theme,
        flow,
        isFixedLayoutFormat ? zoomLevel : 1,
    ].join("|");
}
```

Modify `src/features/reader/engines/foliate-engine.ts`:
- Imports: replace effective typography helpers with `formatReaderFontSizePx`, `resolveReaderFontSize`; import `normalizeViewScale` from `../lib/reader-view-scale`.
- Add helper at module scope:

```ts
function baseStyleKey(
    settings: NonNullable<ReturnType<typeof getCurrentReaderSettings>>,
    flow: ReadingFlow,
    layout: PageLayout,
    theme: ReaderTheme,
): string {
    return [
        settings.fontSize,
        settings.lineHeight,
        settings.fontFamily,
        settings.letterSpacing,
        settings.wordSpacing,
        settings.textAlign,
        settings.hyphenation,
        settings.forcePublisherStyles ?? false,
        flow,
        layout,
        theme,
    ].join("|");
}
```

- Add field `private _lastBaseStyleKey = '';`.
- Add methods:

```ts
public getViewScale(): number {
    return this.isFixedLayoutFormat ? 1 : normalizeViewScale(this.zoom_level);
}

private applyRendererViewScale(): void {
    if (this.isFixedLayoutFormat || !this.view?.renderer) return;
    const renderer = this.view.renderer;
    if (typeof renderer.setAttribute === "function") {
        renderer.setAttribute("view-scale", String(this.getViewScale()));
    }
}
```

- In `applyZoomToDocument` reflow branch, replace effective font-size setup with:

```ts
root.style.removeProperty('transform');
root.style.removeProperty('transform-origin');
root.style.removeProperty('width');
root.style.removeProperty('zoom');
root.style.removeProperty('--reader-zoom');
const currentSettings = getCurrentReaderSettings();
root.style.setProperty('font-size', formatReaderFontSizePx(currentSettings?.fontSize), 'important');
```

Keep the fixed-layout branch unchanged.

- In `applyZoomSync`, replace the reflow comparison block with:

```ts
const expectedFontSizeStr = formatReaderFontSizePx(getCurrentReaderSettings()?.fontSize);
const currentFontSize = root.style.getPropertyValue('font-size');
if (currentFontSize !== expectedFontSizeStr) this.applyZoomToDocument(doc);
```

- In `applySettingsSync`, apply view scale before sync typography/layout:

```ts
this.applyRendererViewScale();
this.applyZoomSync();
applyRendererLayoutAttributes({ ... });
```

- In `handleExternalStyleChange`:

```ts
const currentSettings = getCurrentReaderSettings();
if (!currentSettings) return;
const previousZoom = this.zoom_level;
this.theme = currentSettings.theme;
if (currentSettings.flow && currentSettings.flow !== this.flow) this.flow = currentSettings.flow;
if (currentSettings.layout) this.layout = currentSettings.layout;
this.zoom_level = this.clampZoomLevel(currentSettings.zoom / 100, this.flow);
const nextBaseKey = baseStyleKey(currentSettings, this.flow, this.layout, this.theme);
const baseChanged = nextBaseKey !== this._lastBaseStyleKey;
const zoomChanged = this.zoom_level !== previousZoom;
this._lastBaseStyleKey = nextBaseKey;
if (baseChanged) {
    this._lastCssSettingsKey = '';
    this.applySettingsSync();
    void this.applySettingsAsync();
    this.invalidateInkLayout({ refreshNow: false, schedule: true });
} else if (zoomChanged) {
    this.applyRendererViewScale();
    this.applyZoomSync();
}
```

- In `open()` after `this.zoom_level = ...` and before `this.applySettingsSync()`, call `this.applyRendererViewScale();` and set `this._lastBaseStyleKey = baseStyleKey(initialSettings, this.flow, this.layout, this.theme)` when initial settings exist.

- In `setZoomLevel`:

```ts
setZoomLevel(level: number): void {
    const newLevel = this.clampZoomLevel(level);
    if (this.zoom_level === newLevel) return;
    this.zoom_level = newLevel;
    if (this.isFixedLayoutFormat) {
        this._lastCssSettingsKey = '';
        this.applySettingsSync();
        void this.applySettingsAsync();
        this.invalidateInkLayout();
        return;
    }
    this.applyRendererViewScale();
    this.applyZoomSync();
}
```

- In `setFlow`, after clamping zoom and before fixed-layout branch, call `this.applyRendererViewScale();` when not fixed.
- In `applyTheme`, replace the body so Zoom-only changes call `applyRendererViewScale`/`applyZoomSync` without `scheduleSettingsUpdate()`/`invalidateInkLayout()`; base flow/layout changes keep scheduling/invalidation:

```ts
applyTheme(settings: ThemeSettings): void {
    const previousZoom = this.zoom_level;
    let baseLayoutChanged = false;
    if (settings.flow && settings.flow !== this.flow) {
        this.flow = settings.flow;
        baseLayoutChanged = true;
    }
    if (settings.layout && settings.layout !== this.layout) {
        this.layout = settings.layout;
        baseLayoutChanged = true;
    }
    if (settings.zoom) this.zoom_level = this.clampZoomLevel(settings.zoom / 100, this.flow);
    const zoomChanged = this.zoom_level !== previousZoom;
    if (!this.isFixedLayoutFormat && zoomChanged) this.applyRendererViewScale();
    if (baseLayoutChanged) {
        this._lastBaseStyleKey = '';
        this.scheduleSettingsUpdate();
        this.invalidateInkLayout({ refreshNow: false });
    } else if (zoomChanged) {
        this.applyZoomSync();
    }
    if (this.isFixedLayoutFormat && this.view?.renderer && settings.zoom) {
        if (this.flow !== 'scroll') {
            this.view.renderer.setAttribute('zoom', String(this.zoom_level === 1.0 ? 'fit-page' : this.zoom_level));
        } else {
            this.view.renderer.removeAttribute('zoom');
        }
    }
}
```

- In `getScrollDistance` use `resolveReaderFontSize(currentSettings.fontSize) * currentSettings.lineHeight * 3`.
- In `applySettingsAsync`, update `computeFoliateCssKey` call to pass `this.isFixedLayoutFormat`.
- In `getInkRenderScale` use `resolveInkBaseScale(currentSettings?.fontSize)` (import from reader-typography) and remove zoom.
- In constructor host configs pass `getViewScale: () => this.getViewScale()` to `FoliateInkInteractionController` (only if host interface adds optional getter below).

Modify `src/features/reader/engines/foliate-ink-core.ts`:
- Import `resolveInkBaseScale` from `../lib/reader-typography`.
- Replace `inkRenderScale` with:

```ts
export function inkRenderScale(fontSize?: number | null): number {
    return resolveInkBaseScale(fontSize);
}
```

Modify `src/features/reader/engines/foliate-ink-interaction.ts`:
- Add `getViewScale?(): number;` to `FoliateInkInteractionHost`.
- Import `resolveEraserTolerance` from `../lib/reader-view-scale`.
- In `eraseAlongSegment`, set:

```ts
const style = getInkStrokeStyle(annotation, this.host.getRenderScale());
if (eraserHitsStroke(points, eraserPoints, {
    strokeWidth: style.width,
    tolerance: resolveEraserTolerance(DEFAULT_ERASER_TOLERANCE, this.host.getViewScale?.() ?? 1),
})) {
    targets.push(annotation);
}
```

- [ ] **Step 4: Run the engine/style/ink tests**

Run: `pnpm test tests/reader-effective-typography.test.ts tests/foliate-styles-reapply.test.ts tests/foliate-ink-render.test.ts tests/reader-typography.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit the typography/engine/ink separation**

```bash
git add src/features/reader/engines/foliate-styles.ts src/features/reader/engines/foliate-engine.ts src/features/reader/engines/foliate-ink-core.ts src/features/reader/engines/foliate-ink-interaction.ts tests/reader-effective-typography.test.ts tests/foliate-styles-reapply.test.ts tests/foliate-ink-render.test.ts
git commit -s -m "refactor(reader): separate reflow typography from geometric zoom"
```

---

### Task 3: Runtime scale stage, logical measurement, section lifecycle, and outlier guards

**Files:**
- Modify: `src/features/reader/foliate-js-runtime/paginator.js`
- Refresh: `scripts/patches/paginator-js-runtime.patch`
- Create: `tests/foliate-paginator-view-scale.test.ts`

- [ ] **Step 1: Write failing paginator scale-stage tests**

Create `tests/foliate-paginator-view-scale.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import "../src/features/reader/foliate-js-runtime/paginator.js";

function createPaginator() {
    const paginator = document.createElement("foliate-paginator") as any;
    paginator.open({ dir: "ltr", sections: [], transformTarget: new EventTarget() });
    document.body.appendChild(paginator);
    return paginator;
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
            expect(metrics.scale).toBe(2);
        } finally {
            paginator.destroy?.();
        }
    });
});
```

- [ ] **Step 2: Run the failing paginator tests**

Run: `pnpm test tests/foliate-paginator-view-scale.test.ts`
Expected: FAIL because `view-scale` and the public getters do not exist.

- [ ] **Step 3: Implement the scale stage, logical measurement, section lifecycle, and finite guards**

Modify `src/features/reader/foliate-js-runtime/paginator.js`:

Add finite helpers near `setStylesImportant`:

```js
const finitePositive = (value, fallback = 0) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
const finiteNumber = (value, fallback = 0) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback
const clampPan = (value, max) => {
    const safeMax = Math.max(0, finiteNumber(max, 0))
    return Math.min(safeMax, Math.max(0, finiteNumber(value, 0)))
}
```

Add `'view-scale'` to `observedAttributes`. Add fields:

```js
#scaleStage
#panStage
#viewScale = 1
#panX = 0
#panY = 0
```

Add CSS before `#header`:

```css
#scale-stage {
    position: relative;
    width: 100%;
    height: 100%;
    transform-origin: 0 0;
    box-sizing: border-box;
}
#pan-stage {
    position: relative;
    width: 100%;
    height: 100%;
    transform-origin: 0 0;
}
:host([flow="scrolled"]) #container {
    scrollbar-gutter: stable;
}
:host([flow="scrolled"]) #scale-stage {
    height: auto;
    min-height: 100%;
}
```

Replace the `#container` markup with:

```html
<div id="container"><div id="scale-stage"><div id="pan-stage"></div></div></div>
```

In the constructor, after `#container` lookup:

```js
this.#scaleStage = this.#root.getElementById('scale-stage')
this.#panStage = this.#root.getElementById('pan-stage')
this.#applyViewScale()
```

Add methods/getters:

```js
get viewScale() { return this.#viewScale }
get viewScaleTransform() { return this.#scaleStage?.style.transform || 'none' }
get stageMetrics() {
    const { width, height } = this.#readLogicalViewport()
    const safeWidth = finitePositive(width, 1)
    const safeHeight = finitePositive(height, 1)
    const scale = this.#viewScale
    const maxPanX = Math.max(0, safeWidth * scale - safeWidth)
    const maxPanY = Math.max(0, safeHeight * scale - safeHeight)
    return {
        width: safeWidth, height: safeHeight, scale,
        maxPanX, maxPanY,
        panX: clampPan(this.#panX, maxPanX),
        panY: clampPan(this.#panY, maxPanY),
    }
}
#readLogicalViewport() {
    try {
        const rect = this.#container?.getBoundingClientRect?.()
        return {
            width: finitePositive(rect?.width, 0),
            height: finitePositive(rect?.height, 0),
        }
    } catch {
        return { width: 0, height: 0 }
    }
}
#refreshStageBounds() {
    if (!this.#scaleStage) return
    const { width, height } = this.#readLogicalViewport()
    if (width > 0) this.#scaleStage.style.width = `${width}px`
    if (this.scrolled) {
        this.#scaleStage.style.height = 'auto'
        this.#scaleStage.style.minHeight = height > 0 ? `${height}px` : '100%'
    } else {
        this.#scaleStage.style.height = height > 0 ? `${height}px` : '100%'
    }
}
#applyViewScale() {
    const scale = finitePositive(parseFloat(this.getAttribute('view-scale')), 1)
    this.#viewScale = scale
    if (!this.#scaleStage) return
    if (scale === 1) {
        this.#scaleStage.style.transform = ''
        this.#scaleStage.style.willChange = ''
    } else {
        this.#scaleStage.style.transform = `scale(${scale})`
        this.#scaleStage.style.willChange = 'transform'
    }
    this.#clampStagePan()
    this.#refreshStageBounds()
}
#clampStagePan() {
    const { maxPanX, maxPanY } = this.stageMetrics
    this.#panX = clampPan(this.#panX, maxPanX)
    this.#panY = clampPan(this.#panY, maxPanY)
    if (this.#panStage) {
        const scale = this.#viewScale || 1
        this.#panStage.style.transform = this.#panX || this.#panY
            ? `translate3d(${-this.#panX / scale}px, ${-this.#panY / scale}px, 0)`
            : ''
    }
}
setStagePan(panX, panY) {
    this.#panX = finiteNumber(panX, 0)
    this.#panY = finiteNumber(panY, 0)
    this.#clampStagePan()
}
resetStagePan() { this.setStagePan(0, 0) }
scrollStageBy(dx, dy) { this.setStagePan(this.#panX + finiteNumber(dx, 0), this.#panY + finiteNumber(dy, 0)) }
getStagePan() { return { x: this.#panX, y: this.#panY } }
```

In `attributeChangedCallback`, add:

```js
case 'view-scale':
    this.#applyViewScale()
    break
```

Update `#createView()` to mount into the persistent pan stage:

```js
#createView() {
    if (this.#view) {
        this.#view.destroy()
        this.#panStage.removeChild(this.#view.element)
    }
    this.#view = new View({
        container: this,
        onExpand: () => this.#scrollToAnchor(this.#anchor),
    })
    this.#panStage.append(this.#view.element)
    this.#applyViewScale()
    return this.#view
}
```

Update `#beforeRender` to read finite logical dimensions:

```js
this.#refreshStageBounds()
const { width, height } = this.#readLogicalViewport()
const safeWidth = finitePositive(width, 1)
const safeHeight = finitePositive(height, 1)
const size = vertical ? safeHeight : safeWidth
```

Use `safeWidth`/`safeHeight` in the returned scroll/paged layout values and in `marginalDivisor` calculations.

Replace size getters:

```js
get size() {
    return finitePositive(this.#container.getBoundingClientRect()[this.sideProp], 1)
}
get viewSize() {
    const raw = this.#view?.element?.getBoundingClientRect?.()[this.sideProp]
    return Math.max(0, finiteNumber(raw, 0) / (this.#viewScale || 1))
}
get start() {
    return this.scrolled
        ? Math.abs(finiteNumber(this.#container[this.scrollProp], 0)) / (this.#viewScale || 1)
        : Math.abs(finiteNumber(this.#pageOffset, 0))
}
get page() {
    return Math.floor(((this.start + this.end) / 2) / (this.size || 1))
}
get pages() {
    return Math.max(0, Math.round(this.viewSize / (this.size || 1)))
}
```

Update `#setViewPosition` to sanitize the offset and keep existing translate/transition logic with `safeOffset`; call `this.#updatePanScrollbars?.()`.

In `render()`, reset pan and page offset in scroll mode before rendering:

```js
if (this.getAttribute('flow') === 'scrolled') {
    this.#pageOffset = 0
    this.resetStagePan()
    const el = this.#view?.element
    if (el) {
        el.style.transform = ''
        el.style.transition = ''
    }
}
this.#refreshStageBounds()
```

In `#scrollTo(offset, reason, smooth)`:

```js
let target = finiteNumber(offset, 0)
const { size } = this
const scrolled = this.scrolled
const scale = this.#viewScale || 1
const cur = () => scrolled
    ? finiteNumber(this.#container[this.scrollProp], 0)
    : this.#pageOffset
const apply = (x, animate = true) => {
    const safeX = finiteNumber(x, 0)
    if (scrolled) this.#container[this.scrollProp] = safeX * scale
    else this.#setViewPosition(safeX, animate)
}
if (cur() === target * (scrolled ? scale : 1)) {
    this.#scrollBounds = [target, this.atStart ? 0 : size, this.atEnd ? 0 : size]
    this.#afterScroll(reason)
    if (!scrolled) apply(target, false)
    return
}
if (scrolled && this.#vertical) target = -target
if ((reason === 'snap' || smooth) && this.hasAttribute('animated')) return animate(
    cur(), target * (scrolled ? scale : 1), 300, easeOutQuad,
    x => apply(x, false),
).then(() => {
    this.#scrollBounds = [target, this.atStart ? 0 : size, this.atEnd ? 0 : size]
    this.#afterScroll(reason)
})
apply(target, reason === 'snap' || reason === 'page' || Boolean(smooth))
this.#scrollBounds = [target, this.atStart ? 0 : size, this.atEnd ? 0 : size]
this.#afterScroll(reason)
```

Guard `#afterScroll` scroll fraction with `this.viewSize || 1`, and `#getVisibleRange`/`#scrollToRect` with finite fallbacks. If the document/body is missing or size is zero, skip geometry arithmetic and dispatch a safe relocate event with `range: null`, `fraction: 0` instead of throwing.

Scale-aware touch displacement in `#onTouchMove`/`#onTouchEnd` (before Task 5 replaces the handler):

```js
const scale = this.#viewScale || 1
const logicalDx = state.totalDx / scale
const displaced = Math.abs(logicalDx) > size * 0.2
const logicalVelocity = velocity / scale
const flicked = Math.abs(logicalVelocity) > 0.15
```

Use logical values for snap/page decision while keeping visual finger tracking 1:1.

- [ ] **Step 4: Refresh runtime patches and run tests**

Run: `bash scripts/sync-foliate-js.sh --refresh-patches`
Run: `pnpm foliate:check`
Run: `pnpm test tests/foliate-paginator-view-scale.test.ts tests/foliate-css-data-resilience.test.ts tests/foliate-paginator-pages.test.ts`
Expected: patch refreshed, `foliate:check` passes, all three tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/foliate-js-runtime/paginator.js scripts/patches/paginator-js-runtime.patch tests/foliate-paginator-view-scale.test.ts
git commit -s -m "feat(reader): add geometric scale stage to reflow paginator"
```

---

### Task 4: Paged pan controls, writing-direction navigation, and scrollbar state

**Files:**
- Modify: `src/features/reader/foliate-js-runtime/paginator.js`
- Modify: `scripts/patches/paginator-js-runtime.patch`
- Create: `tests/reader-view-pan.test.ts`
- Extend: `tests/foliate-paginator-view-scale.test.ts`

- [ ] **Step 1: Write failing pan/scrollbar tests**

Create `tests/reader-view-pan.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
    clampPanOffset,
    computePanBounds,
    preserveFocalPan,
    resolveKeyboardPanStep,
} from "../src/features/reader/lib/reader-view-scale";

describe("reflow Paged panning math", () => {
    it("bounds pan offsets by scaled logical footprint", () => {
        expect(computePanBounds(800, 600, 800, 600, 1.5)).toEqual({ maxX: 400, maxY: 300 });
        expect(clampPanOffset(500, 400)).toBe(400);
        expect(clampPanOffset(-1, 400)).toBe(0);
    });

    it("keeps focal content stable across scale transitions", () => {
        expect(preserveFocalPan({
            focalX: 400, focalY: 300,
            oldScale: 1, newScale: 1.5,
            oldPanX: 0, oldPanY: 0,
            baseWidth: 800, baseHeight: 600,
            viewportWidth: 800, viewportHeight: 600,
        })).toEqual({ panX: 200, panY: 150 });
        expect(resolveKeyboardPanStep(800)).toBe(80);
    });
});
```

Add to `tests/foliate-paginator-view-scale.test.ts`:

```ts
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
```

- [ ] **Step 2: Run failing pan tests**

Run: `pnpm test tests/reader-view-pan.test.ts tests/foliate-paginator-view-scale.test.ts`
Expected: FAIL because scrollbar state and pan assertions are not yet implemented.

- [ ] **Step 3: Implement pan scrollbars, wheel pan, RTL/vertical-aware page reset, and public pan API**

In `paginator.js`:

1. Add scrollbars inside `#container` after `#scale-stage`:

```html
<div id="pan-scrollbar-x" hidden><div class="pan-thumb"></div></div>
<div id="pan-scrollbar-y" hidden><div class="pan-thumb"></div></div>
```

2. Add CSS:

```css
#pan-scrollbar-x, #pan-scrollbar-y {
    position: absolute;
    z-index: 4;
    pointer-events: auto;
    touch-action: none;
}
#pan-scrollbar-x { left: 0; right: 0; bottom: 0; height: 5px; }
#pan-scrollbar-y { top: 0; bottom: 0; right: 0; width: 5px; }
#pan-scrollbar-x[hidden], #pan-scrollbar-y[hidden] { display: none; }
#pan-scrollbar-x .pan-thumb, #pan-scrollbar-y .pan-thumb {
    background: color-mix(in srgb, currentColor 30%, transparent);
    border-radius: 9999px;
}
#pan-scrollbar-x .pan-thumb { height: 100%; }
#pan-scrollbar-y .pan-thumb { width: 100%; }
```

3. Add fields `#panBarX`, `#panBarY`; look them up in constructor; append `this.#updatePanScrollbars()` at the end of `#clampStagePan` and `#applyViewScale`; add getter:

```js
get panScrollbarState() {
    const { maxPanX, maxPanY } = this.stageMetrics
    return { overflowX: maxPanX, overflowY: maxPanY }
}
```

4. Add `#updatePanScrollbars()` and call it from `#clampStagePan()`, `render()`, and flow changes:

```js
#updatePanScrollbars() {
    if (!this.#panBarX || !this.#panBarY) return
    const metrics = this.stageMetrics
    const showX = !this.scrolled && metrics.scale > 1 && metrics.maxPanX > 0
    const showY = !this.scrolled && metrics.scale > 1 && metrics.maxPanY > 0
    this.#panBarX.hidden = !showX
    this.#panBarY.hidden = !showY
    if (showX) {
        const client = Math.max(1, this.#container.clientWidth)
        const thumb = Math.max(24, client * (client / (client + metrics.maxPanX)))
        const track = Math.max(1, client - thumb)
        const ratio = metrics.maxPanX > 0 ? metrics.panX / metrics.maxPanX : 0
        this.#panBarX.firstElementChild.style.width = `${thumb}px`
        this.#panBarX.firstElementChild.style.transform = `translateX(${ratio * track}px)`
    }
    if (showY) {
        const client = Math.max(1, this.#container.clientHeight)
        const thumb = Math.max(24, client * (client / (client + metrics.maxPanY)))
        const track = Math.max(1, client - thumb)
        const ratio = metrics.maxPanY > 0 ? metrics.panY / metrics.maxPanY : 0
        this.#panBarY.firstElementChild.style.height = `${thumb}px`
        this.#panBarY.firstElementChild.style.transform = `translateY(${ratio * track}px)`
    }
}
#bindPanScrollbar(bar, axis) {
    if (!bar) return
    let drag = null
    bar.addEventListener('pointerdown', e => {
        const metrics = this.stageMetrics
        const max = axis === 'x' ? metrics.maxPanX : metrics.maxPanY
        const span = axis === 'x' ? bar.clientWidth : bar.clientHeight
        const thumb = axis === 'x' ? bar.firstElementChild.offsetWidth : bar.firstElementChild.offsetHeight
        drag = { pointerId: e.pointerId, start: axis === 'x' ? metrics.panX : metrics.panY, max, track: Math.max(1, span - thumb) }
        bar.setPointerCapture?.(e.pointerId)
        e.preventDefault()
        e.stopPropagation()
    })
    bar.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.pointerId || drag.max <= 0) return
        const delta = axis === 'x' ? e.movementX : e.movementY
        const next = drag.start + (delta / drag.track) * drag.max
        if (axis === 'x') this.setStagePan(next, this.#panY)
        else this.setStagePan(this.#panX, next)
    })
    const end = e => {
        if (drag && (e?.pointerId == null || e.pointerId === drag.pointerId)) drag = null
    }
    bar.addEventListener('pointerup', end)
    bar.addEventListener('pointercancel', end)
}
```

5. Bind in constructor:

```js
this.#panBarX = this.#root.getElementById('pan-scrollbar-x')
this.#panBarY = this.#root.getElementById('pan-scrollbar-y')
this.#bindPanScrollbar(this.#panBarX, 'x')
this.#bindPanScrollbar(this.#panBarY, 'y')
```

6. Add wheel pan for paged zoom:

```js
#onWheel(e) {
    if (this.scrolled || this.#viewScale <= 1) return
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 800 : 1
    const dx = finiteNumber(e.deltaX, 0) * unit
    const dy = finiteNumber(e.deltaY, 0) * unit
    if (!dx && !dy) return
    if (this.stageMetrics.maxPanX <= 0 && this.stageMetrics.maxPanY <= 0) return
    e.preventDefault()
    this.dispatchEvent(new CustomEvent('stage-transform-start', {
        bubbles: true,
        composed: true,
    }))
    this.scrollStageBy(dx, dy)
}
```

Bind with `this.#container.addEventListener('wheel', this.#onWheel.bind(this), { passive: false })`.

7. Reset stage pan on every page scroll: in `#scrollToPage(page, reason, smooth)` call `this.resetStagePan()` before `#scrollTo`. Preserve existing RTL/vertical page offset math (`this.size * (this.#rtl ? -page : page)`).

- [ ] **Step 4: Run pan tests and refresh patch**

Run: `pnpm test tests/reader-view-pan.test.ts tests/foliate-paginator-view-scale.test.ts`
Run: `bash scripts/sync-foliate-js.sh --refresh-patches && pnpm foliate:check`
Expected: tests PASS; patch check PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/foliate-js-runtime/paginator.js scripts/patches/paginator-js-runtime.patch tests/reader-view-pan.test.ts tests/foliate-paginator-view-scale.test.ts
git commit -s -m "feat(reader): add paged pan and scrollbar controls"
```

---

### Task 5: Shared iframe gesture handling, keyboard panning, Pen/Eraser rules, and selection edges

**Files:**
- Create: `src/features/reader/lib/reflow-gesture-rules.ts`
- Modify: `src/features/reader/foliate-js-runtime/paginator.js`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`
- Create: `tests/reflow-gesture-controller.test.ts`

- [ ] **Step 1: Write failing gesture rule tests**

Create `tests/reflow-gesture-controller.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
    isDoubleTapZoomAllowed,
    shouldAutoPanSelectionEdge,
    shouldPanWithKeyboard,
} from "../src/features/reader/lib/reflow-gesture-rules";

describe("reflow gesture rules", () => {
    it("suppresses double-tap zoom only while Pen/Eraser is active", () => {
        expect(isDoubleTapZoomAllowed("none")).toBe(true);
        expect(isDoubleTapZoomAllowed("pen")).toBe(false);
        expect(isDoubleTapZoomAllowed("eraser")).toBe(false);
    });

    it("lets native editing and Shift-selection beat keyboard pan", () => {
        expect(shouldPanWithKeyboard({ editable: false, selectionExtending: false })).toBe(true);
        expect(shouldPanWithKeyboard({ editable: true, selectionExtending: false })).toBe(false);
        expect(shouldPanWithKeyboard({ editable: false, selectionExtending: true })).toBe(false);
    });

    it("auto-pans selection edges before page turns and never auto-turns touch handles", () => {
        expect(shouldAutoPanSelectionEdge({ pointerType: "mouse", panRoom: 20 })).toBe("pan");
        expect(shouldAutoPanSelectionEdge({ pointerType: "pen", panRoom: 20 })).toBe("pan");
        expect(shouldAutoPanSelectionEdge({ pointerType: "mouse", panRoom: 0 })).toBe("page-turn");
        expect(shouldAutoPanSelectionEdge({ pointerType: "touch", panRoom: 20 })).toBe("pan");
        expect(shouldAutoPanSelectionEdge({ pointerType: "touch", panRoom: 0 })).toBe("none");
    });
});
```

- [ ] **Step 2: Run the failing test**

Run: `pnpm test tests/reflow-gesture-controller.test.ts`
Expected: FAIL because the gesture-rules module does not exist.

- [ ] **Step 3: Implement rules and shared iframe gesture ownership**

Create `src/features/reader/lib/reflow-gesture-rules.ts`:

```ts
export type ReflowInkTool = "none" | "pen" | "eraser";

export function isDoubleTapZoomAllowed(tool: ReflowInkTool): boolean {
    return tool === "none";
}

export function shouldPanWithKeyboard(input: {
    editable: boolean;
    selectionExtending: boolean;
}): boolean {
    return !input.editable && !input.selectionExtending;
}

export function shouldAutoPanSelectionEdge(input: {
    pointerType: "mouse" | "pen" | "touch";
    panRoom: number;
}): "pan" | "page-turn" | "none" {
    if (input.panRoom > 0) return "pan";
    return input.pointerType === "touch" ? "none" : "page-turn";
}
```

Preserve the existing 100% Paged rubberband/live drag/snap behavior: the controller below should call the existing snap helpers at `scale === 1` instead of replacing that path, and branch to views/gesture rules only when zoomed or Pen/Eraser is active. Dispatch `stage-transform-start` at the start of every wheel/touch pan/pinch gesture so transient popovers close.

In `paginator.js`:

1. Add fields `#lastTap = null`, `#inkTool = 'none'`, `#gesture = null`. Add `'ink-tool'` to `observedAttributes` and handle it in `attributeChangedCallback`:

```js
case 'ink-tool':
    this.#inkTool = ['pen', 'eraser'].includes(value) ? value : 'none'
    break
```

2. Replace existing `#onTouchStart/#onTouchMove/#onTouchEnd` bodies with the shared gesture controller:

```js
#gestureDistance(a, b) {
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
}
#emitZoomRequest(zoomPercent) {
    if (!Number.isFinite(zoomPercent)) return
    this.dispatchEvent(new CustomEvent('view-zoom-request', {
        detail: { zoomPercent },
        bubbles: true,
        composed: true,
    }))
}
#notifyStageTransformStart() {
    this.dispatchEvent(new CustomEvent('stage-transform-start', {
        bubbles: true,
        composed: true,
    }))
}
#handleTap(x, y) {
    const now = performance.now()
    const last = this.#lastTap
    if (last && now - last.t <= 280 && Math.hypot(x - last.x, y - last.y) <= 28) {
        this.#lastTap = null
        if (this.#inkTool === 'none') {
            const next = Math.abs(this.#viewScale - 1) < 0.001 ? 1.3 : 1
            this.#emitZoomRequest(Math.round(next * 100))
        }
        return
    }
    this.#lastTap = { t: now, x, y }
}
#onTouchStart = e => {
    if (e.touches.length >= 2) {
        this.#gesture = {
            kind: 'pinch',
            distance: this.#gestureDistance(e.touches[0], e.touches[1]),
            startScale: this.#viewScale,
        }
        this.#notifyStageTransformStart()
        return
    }
    if (e.touches.length === 1) {
        this.#gesture = {
            kind: 'drag',
            startX: e.touches[0].clientX,
            startY: e.touches[0].clientY,
            x: e.touches[0].clientX,
            y: e.touches[0].clientY,
            moved: false,
            selection: Boolean(this.#view?.document?.getSelection?.()?.toString?.().trim()),
        }
    }
}
#onTouchMove = e => {
    if (!this.#gesture) return
    if (this.#gesture.kind === 'pinch') {
        if (e.touches.length < 2 || !(this.#gesture.distance > 0)) return
        const distance = this.#gestureDistance(e.touches[0], e.touches[1])
        this.#emitZoomRequest(Math.round(this.#gesture.startScale * (distance / this.#gesture.distance) * 100))
        e.preventDefault()
        return
    }
    if (e.touches.length !== 1) return
    const t = e.touches[0]
    const dx = t.clientX - this.#gesture.x
    const dy = t.clientY - this.#gesture.y
    this.#gesture.x = t.clientX
    this.#gesture.y = t.clientY
    if (Math.hypot(t.clientX - this.#gesture.startX, t.clientY - this.#gesture.startY) > 8) {
        this.#gesture.moved = true
    }
    if (this.scrolled) {
        this.#container.scrollBy(-dx, -dy)
        e.preventDefault()
        return
    }
    if (this.#viewScale > 1) {
        this.#notifyStageTransformStart()
        this.scrollStageBy(-dx, -dy)
        e.preventDefault()
    }
}
#onTouchEnd = e => {
    if (!this.#gesture) return
    if (this.#gesture.kind === 'pinch') {
        if (e.touches.length < 2) this.#gesture = null
        return
    }
    const g = this.#gesture
    this.#gesture = null
    const t = e.changedTouches?.[0]
    if (!t) return
    const totalDx = t.clientX - g.startX
    const totalDy = t.clientY - g.startY
    if (!g.moved && Math.hypot(totalDx, totalDy) < 12) {
        this.#handleTap(t.clientX, t.clientY)
        return
    }
    if (this.scrolled || this.#viewScale <= 1) {
        if (!this.scrolled && Math.abs(totalDx) > Math.abs(totalDy) && Math.abs(totalDx) > 50) {
            if (totalDx > 0) this.prev(); else this.next()
        }
        return
    }
    const metrics = this.stageMetrics
    const atX = (totalDx > 0 && metrics.panX >= metrics.maxPanX - 1)
        || (totalDx < 0 && metrics.panX <= 1)
    if (atX && Math.abs(totalDx) > Math.max(50, metrics.width * 0.2)) {
        if (totalDx > 0) this.prev(); else this.next()
    }
}
```

3. Update doc `selectionchange` handler to use edge auto-pan:

```js
const panRoom = this.scrolled ? 0 : Math.max(this.stageMetrics.maxPanX, this.stageMetrics.maxPanY)
const edgeAction = panRoom > 0 ? 'pan' : (isPointerSelecting ? 'page-turn' : 'none')
if (isPointerSelecting && sel.type === 'Range') {
    const range = this.#lastVisibleRange
    if (!range) return
    if (edgeAction === 'pan') {
        const selRange = sel.getRangeAt(0)
        const backward = selectionIsBackward(sel)
        const rect = selRange.getBoundingClientRect()
        const direction = backward ? 1 : -1
        this.scrollStageBy(direction * 24, 0)
    } else if (edgeAction === 'page-turn') {
        checkPointerSelection(range, sel)
    }
}
```

4. Emit `#notifyStageTransformStart` from wheel/pan functions (Task 4 `#onWheel` already calls it); ensure `setStagePan`/`scrollStageBy` can be called internally without spamming; call in input handlers only.

In `src/features/reader/hooks/useDocumentReader.ts`:
- Add `panBy: (dx: number, dy: number) => void` to `UseDocumentReaderReturn`, implement `const panBy = useCallback((dx: number, dy: number) => { engineRef.current?.panBy(dx, dy); }, []);`, and return it in the hook result.

In `ReaderViewport.tsx`:
- Import `shouldPanWithKeyboard` from `../lib/reflow-gesture-rules` and `resolveKeyboardPanStep` from `../lib/reader-view-scale`.
- Destructure `panBy` from `useDocumentReader`.
- Listen on `containerRef.current` for `view-zoom-request` and `stage-transform-start`:
```tsx
useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onZoomRequest = (event: Event) => {
        const detail = (event as CustomEvent<{ zoomPercent: number }>).detail;
        if (!Number.isFinite(detail?.zoomPercent)) return;
        onZoomGestureChange?.(detail.zoomPercent);
    };
    const onTransformStart = () => {
        setFootnote(null);
        window.dispatchEvent(new CustomEvent("theorem-reader-stage-transform"));
    };
    container.addEventListener("view-zoom-request", onZoomRequest);
    container.addEventListener("stage-transform-start", onTransformStart);
    return () => {
        container.removeEventListener("view-zoom-request", onZoomRequest);
        container.removeEventListener("stage-transform-start", onTransformStart);
    };
}, [containerRef, onZoomGestureChange]);
```
- Replace the old touch-swipe/pinch effect on `container` so it only handles gestures outside the iframe (e.g. on outer parent/chrome) and never duplicates paginator's iframe controller; keep container `touchAction`:
```tsx
touchAction: settings.flow === 'scroll' ? 'pan-x pan-y pinch-zoom' : 'none',
```
- Keyboard handler: handle `Shift+Arrow` before existing switch:
```tsx
const target = e.target as HTMLElement | null;
const editable = Boolean(target && (
    target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target.isContentEditable
));
const currentSelection = getSelection();
const selectionExtending = Boolean(e.shiftKey && currentSelection?.text?.trim());
if (e.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
    && shouldPanWithKeyboard({ editable, selectionExtending })) {
    e.preventDefault();
    const step = resolveKeyboardPanStep(window.innerWidth);
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    panBy(dx, dy);
    return;
}
```
  Keep the existing Arrow/PageUp/PageDown/Space/Home/End branches after this check unchanged; include `getSelection` and `panBy` in the keyboard effect dependency array.

In `foliate-engine.ts`:
- Add public `panBy`:
```ts
public panBy(dx: number, dy: number): void {
    if (this.isFixedLayoutFormat) return;
    const renderer = this.view?.renderer as any;
    if (typeof renderer?.scrollStageBy === 'function') {
        renderer.scrollStageBy(dx, dy);
        return;
    }
    if (this.flow === 'scroll') this.container?.scrollBy?.(dx, dy);
}
```
- Add Shift+Arrow handling inside iframe `keydown` listener before existing switch, guarded by non-editable and no selection:
```ts
if (!this.isFixedLayoutFormat && ev.shiftKey
    && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(ev.key)) {
    const target = ev.target as HTMLElement | null;
    const editable = Boolean(target?.isContentEditable
        || target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA');
    const selection = doc.getSelection?.();
    const selectionExtending = Boolean(selection && !selection.isCollapsed
        && selection.toString().trim().length > 0);
    if (!editable && !selectionExtending) {
        ev.preventDefault();
        const step = resolveKeyboardPanStep(doc.defaultView?.innerWidth ?? 800);
        const dx = ev.key === 'ArrowLeft' ? -step : ev.key === 'ArrowRight' ? step : 0;
        const dy = ev.key === 'ArrowUp' ? -step : ev.key === 'ArrowDown' ? step : 0;
        this.panBy(dx, dy);
    }
    return;
}
```
Import `resolveKeyboardPanStep` from `../lib/reader-view-scale`.

In `foliate-ink-interaction.ts`:
- In `setInkDrawing` / configure method, set paginator attribute `ink-tool` on config change; locate `this.host.getView()?.renderer` and call `setAttribute('ink-tool', tool)`.
- In `handleTouchEvent`, cancel active gesture and return when `(event as TouchEvent).touches?.length >= 2`; ensure the second finger is not stopped from reaching paginator:
```ts
private handleTouchEvent(session: InkDocSession, event: Event): void {
    if (!this.isDrawingSupported() || !this.isActiveSession(session)) return;
    const touchEvent = event as TouchEvent;
    if (touchEvent.touches && touchEvent.touches.length >= 2) {
        this.cancelActiveGesture();
        return;
    }
    this.stopEvent(event);
}
```

- [ ] **Step 4: Run gesture/engine tests**

Run: `pnpm test tests/reflow-gesture-controller.test.ts tests/reader-effective-typography.test.ts tests/ink-integration.test.tsx`
Expected: PASS.

- [ ] **Step 5: Refresh patch and commit**

```bash
bash scripts/sync-foliate-js.sh --refresh-patches
pnpm foliate:check
git add src/features/reader/lib/reflow-gesture-rules.ts src/features/reader/foliate-js-runtime/paginator.js src/features/reader/components/ReaderViewport.tsx src/features/reader/engines/foliate-engine.ts src/features/reader/engines/foliate-ink-interaction.ts scripts/patches/paginator-js-runtime.patch tests/reflow-gesture-controller.test.ts
git commit -s -m "feat(reader): share iframe gestures and keyboard panning"
```

---

### Task 6: Coordinates, navigation consumers, transient overlays, and Zoom settings copy

**Files:**
- Modify: `src/features/reader/engines/foliate-ink-core.ts`
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`
- Modify: `src/features/reader/engines/foliate-ink-render-cache.ts`
- Modify: `src/features/reader/engines/foliate-selection.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`
- Modify: `src/features/reader/hooks/useDocumentReader.ts`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Modify: `src/features/reader/components/ReaderSettings.tsx`
- Create: `tests/reflow-coordinate-conversion.test.ts`
- Create: `tests/reader-settings-zoom-copy.test.tsx`

- [ ] **Step 1: Write failing coordinate and UI-copy tests**

Create `tests/reflow-coordinate-conversion.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { computeInkOverlayOffset } from "../src/features/reader/engines/foliate-ink-core";

describe("scaled reflow overlay coordinates", () => {
    it("normalizes transformed frame/overlay rects into overlay-local base coordinates", () => {
        expect(computeInkOverlayOffset({
            frameRect: { left: 150, top: 75 },
            overlayRect: { left: 100, top: 50 },
            viewScale: 1.5,
        })).toEqual({ dx: 33.333333333333336, dy: 16.666666666666668 });
    });

    it("keeps scale-one offsets identical to legacy behavior", () => {
        expect(computeInkOverlayOffset({
            frameRect: { left: 30, top: 40 },
            overlayRect: { left: 10, top: 5 },
        })).toEqual({ dx: 20, dy: 35 });
    });
});
```

Create `tests/reader-settings-zoom-copy.test.tsx`:

```tsx
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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

describe("ReaderSettings Zoom semantics copy", () => {
    it("explains geometric Zoom in the reflow Layout tab", () => {
        render(<ReaderSettings settings={settings} visible format="epub" onClose={vi.fn()} onUpdate={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: /layout/i }));
        expect(screen.getByText(/magnifies the page without changing line breaks or pagination/i)).toBeTruthy();
    });

    it("keeps the fixed-layout Zoom explanation unchanged", () => {
        render(<ReaderSettings settings={settings} visible format="pdf" onClose={vi.fn()} onUpdate={vi.fn()} />);
        expect(screen.getByText(/this document has a fixed layout/i)).toBeTruthy();
    });
});
```

- [ ] **Step 2: Run failing tests**

Run: `pnpm test tests/reflow-coordinate-conversion.test.ts tests/reader-settings-zoom-copy.test.tsx`
Expected: FAIL for missing `viewScale` handling and missing reflow Zoom helper copy.

- [ ] **Step 3: Implement coordinate normalization, navigation, overlay dismissal, and settings copy**

1. In `src/features/reader/engines/foliate-ink-core.ts`:
- Import `normalizeViewScale` from `../lib/reader-view-scale`.
- Add `viewScale?: number;` to `InkOverlayContext`.
- In `computeInkOverlayOffset`, divide the rect delta by normalized scale:

```ts
export function computeInkOverlayOffset(context: InkOverlayContext | null | undefined): InkOverlayOffset {
    if (!context || typeof context !== "object") return { dx: 0, dy: 0 };
    const scale = normalizeViewScale(context.viewScale);
    const frame = readOrigin(context.frameRect) ?? measureElementOrigin(context.frameElement);
    const overlay = readOrigin(context.overlayRect) ?? measureElementOrigin(context.overlayElement);
    const dx = ((frame ? frame.left : 0) - (overlay ? overlay.left : 0)) / scale;
    const dy = ((frame ? frame.top : 0) - (overlay ? overlay.top : 0)) / scale;
    return {
        dx: Number.isFinite(dx) ? dx : 0,
        dy: Number.isFinite(dy) ? dy : 0,
    };
}
```

- Change `inkOverlayContextFor` signature:

```ts
export function inkOverlayContextFor(
    doc: Document | null | undefined,
    overlayer: { element?: Element | null } | null | undefined,
    viewScale: number | null | undefined = 1,
): InkOverlayContext {
    // existing frameElement / overlayElement resolution
    return { frameElement, overlayElement, viewScale: normalizeViewScale(viewScale) };
}
```

2. In `src/features/reader/engines/foliate-ink-interaction.ts` and `foliate-ink-render-cache.ts`:
- Pass `this.host.getViewScale?.() ?? 1` to every `inkOverlayContextFor(...)` call.
- In `foliate-ink-render-cache.ts`, add `getViewScale?(): number;` to its host interface.
- In engine constructor, pass `getViewScale: () => this.getViewScale()` to `FoliateInkRenderer` and `FoliateInkInteractionController`.
- In `foliate-engine.ts` line where comic/reflow overlay offset is computed, pass `this.getViewScale()` to `inkOverlayContextFor(doc, overlayer, this.getViewScale())`.

3. In `src/features/reader/engines/foliate-selection.ts`:
- Add `getViewScale?(): number;` to its host interface; pass `getViewScale: () => this.getViewScale()` in engine constructor.
- In the synthetic-event fallback inside `attachSelectionListenersToIframe`:

```ts
const scale = this.host.getViewScale?.() ?? 1;
const iframeRect = iframe.getBoundingClientRect();
const syntheticEvent = new MouseEvent("mouseup", {
    clientX: iframeRect.left + point.x * scale,
    clientY: iframeRect.top + point.y * scale,
    bubbles: true,
});
```

- In the `foliate-selection` message handler, scale the local point before adding the frame origin:

```ts
const scale = this.host.getViewScale?.() ?? 1;
const localX = clientX || (rect?.left + rect?.width / 2) || 0;
const localY = clientY || rect?.top || 0;
const syntheticEvent = new MouseEvent("mouseup", {
    clientX: frameRect ? frameRect.left + localX * scale : localX,
    clientY: frameRect ? frameRect.top + localY * scale : localY,
    bubbles: true,
});
```

4. In `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`:
- Import `baseRectToVisualRect` from `../lib/reader-view-geometry`.
- At the start of `resolvePickerPosition`:

```ts
const viewScale = readerRef.current?.getViewScale?.() ?? 1;
if (anchor && "getBoundingClientRect" in anchor) {
    const rangeDocument = anchor.startContainer?.ownerDocument;
    const frameElement = rangeDocument?.defaultView?.frameElement;
    const frameRect = frameElement instanceof HTMLElement
        ? frameElement.getBoundingClientRect()
        : null;
    const origin = { left: frameRect?.left ?? 0, top: frameRect?.top ?? 0 };
    const rects = Array.from(anchor.getClientRects()).map((r) =>
        baseRectToVisualRect(r, origin, viewScale));
    const fallback = baseRectToVisualRect(anchor.getBoundingClientRect(), origin, viewScale);
    const targetRect = pickVisibleAnchorRect(
        rects.length > 0 ? rects : [fallback],
        { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight },
    );
    if (targetRect) {
        return {
            x: targetRect.left + targetRect.width / 2,
            y: targetRect.top,
            height: Math.max(targetRect.height, 24),
        };
    }
}
```
- Add transient overlay dismissal effect:

```ts
useEffect(() => {
    const closeTransient = () => {
        setShowColorPicker(false);
        setShowNoteEditor(false);
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setPendingHighlightColor(null);
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
    };
    window.addEventListener("theorem-reader-stage-transform", closeTransient);
    return () => window.removeEventListener("theorem-reader-stage-transform", closeTransient);
}, []);
```

Wait `window.dispatchEvent` in ReaderViewport was proposed; keep event name consistent.

5. In `src/features/reader/components/ReaderViewport.tsx`:
- Add `getViewScale` to `ReaderViewportHandle` and `useImperativeHandle`:

```ts
getViewScale: () => getEngine()?.getViewScale() ?? 1,
```
- Confirm `panBy` added in Task 5 is returned from `useDocumentReader` and used by the Shift+Arrow handler.

6. In `src/features/reader/engines/foliate-engine.ts` navigation target visibility:
- In `src/features/reader/foliate-js-runtime/paginator.js` `#scrollToRect` paged branch, after `#scrollToPage` and when `viewScale > 1`, adjust current page pan to bring the target rect into view:

```js
const targetPage = ...
await this.#scrollToPage(targetPage, reason)
if (this.#viewScale > 1) {
    const metrics = this.stageMetrics
    const mapped = this.#getRectMapper()(rect)
    const pageStart = (targetPage - 1) * this.size
    const targetX = Math.max(0, (mapped.left - pageStart) * this.#viewScale)
    const targetY = Math.max(0, finiteNumber(mapped.top, 0) * this.#viewScale)
    this.setStagePan(targetX - metrics.width / 2, targetY - metrics.height / 2)
}
return
```
- Keep scroll-mode `#scrollToRect` using base `#scrollTo` (already scale-converted).

7. In `src/features/reader/components/ReaderSettings.tsx`:
- In the reflow Layout tab zoom section, after the zoom control row and before closing the zoom group, add:

```tsx
{!isFixed && (
    <p
        id="reflow-zoom-help"
        className="mt-2 text-[10px] leading-relaxed text-[color:var(--color-text-secondary)]"
    >
        Magnifies the page without changing line breaks or pagination.
    </p>
)}
```
- Add `aria-describedby={!isFixed ? "reflow-zoom-help" : undefined}` to the reflow Zoom slider input. Keep the fixed-layout Zoom tab message unchanged.

- [ ] **Step 4: Run coordinate/UI tests and refresh patch**

Run: `pnpm test tests/reflow-coordinate-conversion.test.ts tests/reader-settings-zoom-copy.test.tsx tests/foliate-ink-render.test.ts tests/ink-integration.test.tsx`
Expected: PASS.

Run: `bash scripts/sync-foliate-js.sh --refresh-patches && pnpm foliate:check`
Expected: patch check PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/engines/foliate-ink-core.ts src/features/reader/engines/foliate-ink-interaction.ts src/features/reader/engines/foliate-ink-render-cache.ts src/features/reader/engines/foliate-selection.ts src/features/reader/engines/foliate-engine.ts src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts src/features/reader/hooks/useDocumentReader.ts src/features/reader/components/ReaderViewport.tsx src/features/reader/components/ReaderSettings.tsx src/features/reader/foliate-js-runtime/paginator.js scripts/patches/paginator-js-runtime.patch tests/reflow-coordinate-conversion.test.ts tests/reader-settings-zoom-copy.test.tsx
git commit -s -m "feat(reader): normalize zoomed coordinates and navigation targets"
```

---

### Task 7: Compatibility, synthetic RSS, outlier, and side-effect regression coverage

**Files:**
- Create: `tests/reflow-geometric-zoom-compat.test.ts`
- Modify: `tests/reader-effective-typography.test.ts`
- Modify: `tests/reader-initial-typography.test.ts`
- Modify: `tests/foliate-paginator-view-scale.test.ts`

- [ ] **Step 1: Write compatibility/outlier tests**

Create `tests/reflow-geometric-zoom-compat.test.ts`:

```ts
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { applyReaderStyles, getCurrentReaderSettings } from "../src/core/lib/design-tokens";
import type { ReaderSettings } from "../src/core/types";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import {
    applyRendererLayoutAttributes,
    buildFoliateStyles,
} from "../src/features/reader/engines/foliate-styles";
import { resolveEffectiveReaderSettings } from "../src/features/reader/lib/reader-effective-settings";

const baseSettings: ReaderSettings = {
    theme: "dark", fontFamily: "original", fontSize: 18, lineHeight: 1.6,
    letterSpacing: 0, paragraphSpacing: 1, textAlign: "left", hyphenation: false,
    margins: 10, flow: "paged", layout: "auto", brightness: 100, fullscreen: false,
    pageAnimation: "slide", toolbarAutoHide: false, autoHideDelay: 5, zoom: 100,
    wordSpacing: 0, forcePublisherStyles: false, prefetchDistance: 1,
    enableAnimations: false, virtualScrolling: false, inkColor: "blue", inkWidth: 2,
};

describe("geometric zoom compatibility boundaries", () => {
    it("keeps fixed-layout PDF/CBZ/CBR zoom attributes and CSS independent", () => {
        const renderer = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
        applyRendererLayoutAttributes({
            renderer, flow: "paged", layout: "auto", zoomLevel: 1.5,
            isFixedLayoutFormat: true, currentSettings: baseSettings,
        });
        expect(renderer.setAttribute).toHaveBeenCalledWith("zoom", "1.5");
        expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
        const fixedCss = buildFoliateStyles({
            currentSettings: { ...baseSettings, zoom: 150 }, themeName: "dark",
            format: "pdf", flow: "paged", zoomLevel: 1.5, isFixedLayoutFormat: true,
        });
        const css = Array.isArray(fixedCss) ? fixedCss[1] : fixedCss;
        expect(css).toContain("var(--reader-zoom");
    });

    it("keeps synthetic RSS articles forced to scroll flow with persisted Zoom", () => {
        const raw = { ...baseSettings, flow: "paged" as const, zoom: 150 };
        expect(resolveEffectiveReaderSettings(raw, {
            isPdfFormat: false, isArticle: true, isMobileViewport: false,
        })).toMatchObject({ flow: "scroll", zoom: 150 });
    });

    it("keeps empty/failed sections finite without throwing during zoom sync", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute: vi.fn(), removeAttribute: vi.fn(), setStyles: vi.fn(),
            render: vi.fn(), size: 0, pages: 0, viewSize: 0,
        };
        const view = Object.assign(new EventTarget(), {
            renderer, style: { setProperty: vi.fn() }, mediaOverlay: undefined,
        });
        Object.assign(engine as object, { view, book: {} });
        applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
        try {
            expect(() => (engine as unknown as { applyZoomSync(): void }).applyZoomSync()).not.toThrow();
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(Number.isFinite(engine.getViewScale())).toBe(true);
        } finally {
            engine.destroy();
            applyReaderStyles(baseSettings);
        }
    });
});
```

- [ ] **Step 2: Run new tests**

Run: `pnpm test tests/reflow-geometric-zoom-compat.test.ts`
Expected: PASS if Task 2/3/6 are correct; fix any failing compatibility assertions in implementation code, not in tests.

- [ ] **Step 3: Extend initial-open/ink/side-effect tests**

In `tests/reader-initial-typography.test.ts`, update the parameterized expectations:
- Paged `fontSize: 24`, `zoom: 150` opens with base root `font-size: "24px"`, `max-inline-size: "960px"`, `view-scale: "1.5"`, and stored ink width `3 * (24 / 18)` (not `3 * 2`).
- Scroll `fontSize: 18`, `zoom: 150` opens with root `"18px"`, max-inline-size `"720px"`, `view-scale: "1.5"`, ink width `3`.
- Add a missing/invalid `savedLocation` case opening at `zoom: 150` that resolves to the start and still records `view-scale: "1.5"`.

In `tests/reader-effective-typography.test.ts` add side-effect assertions:
```ts
const generation = engine.getInkLayoutGeneration();
engine.setZoomLevel(2);
expect(engine.getInkLayoutGeneration()).toBe(generation);
expect(engine.getViewScale()).toBe(2);
```
and verify `engine.getViewScale()` stays finite for `zoom: 0`, `NaN`, and fixed-layout formats.

- [ ] **Step 4: Run the compatibility and engine test set**

Run: `pnpm test tests/reflow-geometric-zoom-compat.test.ts tests/reader-initial-typography.test.ts tests/reader-effective-typography.test.ts tests/foliate-paginator-view-scale.test.ts tests/reader-typography.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tests/reflow-geometric-zoom-compat.test.ts tests/reader-initial-typography.test.ts tests/reader-effective-typography.test.ts tests/foliate-paginator-view-scale.test.ts
git commit -s -m "test(reader): cover geometric zoom compatibility and recovery"
```

---

### Task 8: Real-app E2E updates and documentation

**Files:**
- Modify: `e2e/specs/reflow-ink-scaling.test.mjs`
- Modify: `docs/reader.md`
- Modify: `docs/annotations.md`
- Modify: `docs/user/reading.md`
- Modify: `docs/user/highlights-and-notes.md`
- Modify: `docs/keyboard-shortcuts.md`
- Modify: `docs/modules.md`
- Modify: `docs/testing-e2e.md`
- Modify: `CHANGELOG.md`
- Modify: `openspec/specs/reader-typography/spec.md`
- Modify: `openspec/specs/reflow-ink-anchoring/spec.md`
- Modify: `openspec/changes/reflow-geometric-zoom/specs/reflow-geometric-zoom/spec.md` (correct Zoom control location wording)

- [ ] **Step 1: Replace obsolete Zoom-equals-font-size E2E assertions**

In `e2e/specs/reflow-ink-scaling.test.mjs`:
- Remove the `zoomEquivTitle`/`fontEquivTitle` fixtures and `scrolled EPUB Zoom 150% matches font size 27 at Zoom 100%` test (or rewrite it into independent font/zoom checks). Keep font-size and zoom growth tests in first three tests but adjust expectations: zoom no longer changes line breaks or stored ink; only stroke visual width/position scales.
- Add the 140% -> 150% regression near the existing page/scroll tests:

```js
test("paged EPUB Zoom 140% -> 150% does not reflow or deform ink", async () => {
    await backToLibrary(app);
    await openBook(app, title);
    await resetReaderSettings();
    const original = await drawStroke({ description: "140-150 regression ink", line: PAGED_MARKER_LINE });
    const storedBefore = await waitForStoredReflowInk(title, 1, "140-150 baseline stored ink");
    assertReflowV2(storedBefore[0]);

    await increaseZoomSteps(4); // 100% -> 140%
    const at140 = await waitForAnalysis((state) => (
        state.ink && state.ink.width > original.width * 1.3 ? state.ink : null
    ), "ink at 140%");
    const pageAt140 = await readerPage(app);

    await increaseZoomSteps(1); // 140% -> 150%
    const at150 = await waitForAnalysis((state) => (
        state.ink && state.ink.width > at140.width * 1.05 ? state.ink : null
    ), "ink at 150%");
    const pageAt150 = await readerPage(app);

    assert.ok(closeTo(at150.width / at140.width, 1.5 / 1.4, 0.12),
        `150/140 ink width ratio should track zoom: ${JSON.stringify({ at140, at150 })}`);
    assert.ok(Math.abs(at150.left - at140.left) <= 20,
        `ink should stay anchored while scaling: ${JSON.stringify({ at140, at150 })}`);
    assert.equal(pageAt150.total, pageAt140.total, "pagination must not change between 140% and 150%");
    const storedAfter = await waitForStoredReflowInk(title, 1, "140-150 stored ink after zoom");
    assert.deepEqual(storedAfter[0].ink, storedBefore[0].ink, "Zoom-only must not re-anchor ink");

    await resetReaderSettings();
});
```
- Add E2E steps for initial open at saved 150%/50% Zoom with visible restored location, chapter/section transition at saved Zoom, `Shift+Arrow` pan with no page/location change via `app.keys(Keys.Shift, Keys.ArrowRight)` after zooming, internal hyperlink/footnote/search target navigation at non-100% Zoom, transient popover dismissal via selection popup + zoom, selection-edge/touch/Android verification only where harness supports; record exact unverified platform items in `docs/testing-e2e.md`.

- [ ] **Step 2: Update active documentation**

Update each active doc with the concrete semantic statements:
- `docs/reader.md`: replace the Zoom/typography paragraph with:

```md
**Zoom and typography:** Reflow font size (`readerSettings.fontSize`) alone drives section
font-size, generated CSS, `measureCap = max(480, fontSize * 40)` and ink base width
(`fontSize / 18`). Layout Zoom (`readerSettings.zoom`, percent) applies one geometric stage
transform to text and overlays; it does not change typography, line breaks, pagination, or v2
anchor geometry. The stage scales `scale(zoom / 100)` with 100% as an identity/no-extra-layer path.
Paged page pan is view-only for reading location/progress/TTS; Zoom-only and page-pan updates do
not invalidate resolved ink or `lastLocation` caches. Fixed-layout PDF/CBZ/CBR keep their own zoom
paths; pre-paginated EPUB keeps its existing limitation; synthetic RSS EPUBs follow the reflow
contract.
```
- `docs/annotations.md`: remove the old `effectiveFontSize = fontSize * zoom` sentence and replace with the stage-transform/base-anchor statement; state Zoom-only does not invalidate caches and panning is view-only; eraser tolerance divides base tolerance by view scale.
- `docs/user/reading.md`: replace the Zoom bullet with the geometric magnification/no-rewrap wording and visible Layout-tab helper text.
- `docs/user/highlights-and-notes.md`: replace the â€œshare one effective typography scaleâ€?sentence with geometric Zoom scaling text/ink together without reflowing.
- `docs/keyboard-shortcuts.md`: add `Shift+Arrow` row under Reader: â€œPan current page / scroll viewport (does not change page; ignored while editing/selecting text)â€?
- `docs/modules.md`: document reflow stage layering, shared iframe gesture controller, and patch maintenance.
- `docs/testing-e2e.md`: record Linux E2E coverage/limitations, WebView2/WebKitGTK post-warm-up baseline methodology, and Android device/emulator verification checklist/record.
- `CHANGELOG.md`: replace the old â€œReflow Zoom typographyâ€?unreleased note with the geometric Zoom/ink behavior entry (keep the prior freehand ink entry).
- `openspec/specs/reader-typography/spec.md`: update Purpose directly to:
  â€œDefines how reflowable reader font size drives reflow typography independently from geometric
  Layout Zoom, which magnifies the reading stage without changing line breaks or pagination.â€?- `openspec/specs/reflow-ink-anchoring/spec.md`: ensure Purpose mentions geometric stage Zoom and base-coordinate anchors.
- `openspec/changes/reflow-geometric-zoom/specs/reflow-geometric-zoom/spec.md`: replace the scenario wording â€œZoom tab of settings for a reflowable bookâ€?with â€œLayout tab Zoom controls for a reflowable bookâ€?and keep fixed-layout Zoom tab wording.

Do not edit `docs/superpowers/specs|plans/2026-12-16-reflow-zoom-effective-font-scale*` historical records.

- [ ] **Step 3: Run E2E syntax/selection checks and doc checks**

Run: `node --test e2e/lib/webdriver.test.mjs e2e/lib/specs.test.mjs`
Run: `pnpm e2e --list`
Run: `rg -n "effectiveFontSize = fontSize \\* zoom|Zoom scales measure cap|Zoom matches equivalent font-size" docs/reader.md docs/annotations.md docs/user docs/keyboard-shortcuts.md openspec/specs/reader-typography/spec.md openspec/specs/reflow-ink-anchoring/spec.md`
Expected: Node helper tests PASS; `pnpm e2e --list` exits 0; stale-semantics search returns no active-doc matches (historical `docs/superpowers` untouched).

- [ ] **Step 4: Commit docs/E2E**

```bash
git add e2e/specs/reflow-ink-scaling.test.mjs docs/reader.md docs/annotations.md docs/user/reading.md docs/user/highlights-and-notes.md docs/keyboard-shortcuts.md docs/modules.md docs/testing-e2e.md CHANGELOG.md openspec/specs/reader-typography/spec.md openspec/specs/reflow-ink-anchoring/spec.md openspec/changes/reflow-geometric-zoom/specs/reflow-geometric-zoom/spec.md
git commit -s -m "docs(reader): document geometric zoom and update e2e"
```

---

### Task 9: Full verification gates, Linux E2E, and Android release record

**Files:**
- Modify: `docs/testing-e2e.md` (verification notes only)
- No production code unless a gate finds a bug; fix the implementation and add a regression test, never weaken tests.

- [ ] **Step 1: Run static and unit gates**

Run in `src-tauri`: `cargo fmt --check`
Run in `src-tauri`: `cargo clippy --all-features --all-targets -- -D warnings`
Run in `src-tauri`: `cargo test --workspace --lib --tests`
Run at root: `pnpm install --frozen-lockfile`
Run at root: `pnpm typecheck`
Run at root: `pnpm check:design`
Run at root: `pnpm test`
Run at root: `pnpm build`
Run at root: `pnpm foliate:check`
Run at root: `openspec validate "reflow-geometric-zoom" --strict`

Expected: every command exits 0. If any test or check fails, fix the implementation (never weaken/delete assertions) and rerun the exact command.

- [ ] **Step 2: Run Linux real-app E2E**

Run: `pnpm e2e reflow-ink-scaling` (and any new zoomed gesture/popover spec added in Task 8)
Expected: all selected E2E specs pass. If running on Windows, record exact skipped Linux E2E cases in `docs/testing-e2e.md` and keep release blocked until Linux execution.

- [ ] **Step 3: Record Android device/emulator smoke and performance verification**

Use the project Android dev/build path per `docs/android-build.md` to install the debug build on an Android emulator/device and execute the smoke checklist: 100% text clarity, 150%-200% touch pan/pinch, Pen/Eraser two-finger cancellation, selection handles/popovers, Paged pan scrollbars/edge gestures, initial open/resume at saved Zoom, invalid/empty section fallback, and a long-chapter scroll baseline. Record device/emulator model, OS/WebView version, measured post-warm-up multi-cycle memory/DOM/layer/p95 frame trends, and any platform limitation in `docs/testing-e2e.md`. If no Android hardware/emulator is available, explicitly mark Android verification as an unverified release blocker in `docs/testing-e2e.md` and do not claim release readiness.

- [ ] **Step 4: Commit final verification notes**

```bash
git add docs/testing-e2e.md
git commit -s -m "docs(testing): record geometric zoom verification"
```

---

## Self-Review Notes

- Spec coverage: Task 1 covers base typography/view-scale math and coordinate conversions; Task 2 covers font-size-only styles, ink base scale, Zoom-only no-reflow/no-cache/no-relocate behavior, and fixed-layout isolation; Task 3 covers the runtime scale stage, identity path, logical measurement, section lifecycle, and empty/failed-section finite guards; Task 4 covers Paged pan/scrollbars, RTL/vertical navigation, and page reset; Task 5 covers shared iframe gesture ownership, keyboard panning focus rules, Pen/Eraser double-tap suppression and second-finger cancellation, and selection-edge behavior; Task 6 covers scaled coordinate conversion, navigation/target visibility, transient overlay dismissal, and settings helper/ARIA copy; Task 7 covers compatibility, synthetic RSS, outlier, initial-open, and side-effect regressions; Task 8 covers E2E/doc updates and main spec Purpose updates; Task 9 covers full gates, Linux E2E, and Android release verification.
- Placeholder scan: no `TBD`, `TODO`, or generic â€œhandle edge casesâ€?implementation steps; every code-changing step includes concrete code or exact commands and expected results.
- Type/name consistency: `resolveReaderFontSize`, `formatReaderFontSizePx`, `resolveReaderMeasureCap`, `resolveInkBaseScale`, `resolveViewScale`, `normalizeViewScale`, `formatStageTransform`, `resolveScaledFootprint`, `computePanBounds`, `clampPanOffset`, `preserveFocalPan`, `resolveKeyboardPanStep`, `resolveEraserTolerance`, `resolveSafeDimension`, `baseRectToVisualRect`, `basePointToVisualPoint`, `visualPointToBasePoint`, `view-scale`, `ink-tool`, `panBy`, `getViewScale`, and `stageMetrics` are used consistently across tasks.



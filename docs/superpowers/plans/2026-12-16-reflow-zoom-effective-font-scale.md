# Reflow Zoom Effective Font Scale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make reflow Layout Zoom and Type → Size share one effective typography scale so text, measure cap, ink width, and scroll navigation stay consistent, without changing fixed-layout or persisted formats.

**Architecture:** Add a pure `reader-typography` helper for `effectiveFontSize` and `measureCap`, wire it through reflow styles, engine document typography, ink width, and scroll distance, then make `handleExternalStyleChange` the authoritative runtime settings path. Fixed-layout formats stay isolated; v1/v2 ink and settings schemas remain unchanged.

**Tech Stack:** TypeScript, React 19, Zustand, Foliate paginator runtime, Vitest + jsdom, Node E2E spec harness.

---

### Task 1: Effective typography pure helper

**Files:**
- Create: `src/features/reader/lib/reader-typography.ts`
- Test: `tests/reader-typography.test.ts`

- [ ] **Step 1: Write the failing helper tests**

Create `tests/reader-typography.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
    DEFAULT_READER_FONT_SIZE,
    MIN_READER_MEASURE_PX,
    READER_MEASURE_EM,
    formatEffectiveFontSizePx,
    resolveEffectiveReaderFontSize,
    resolveReaderMeasureCap,
} from "../src/features/reader/lib/reader-typography";

describe("reader typography", () => {
    it("combines font size and zoom multiplier into effective font size", () => {
        expect(resolveEffectiveReaderFontSize(18, 1)).toBe(18);
        expect(resolveEffectiveReaderFontSize(18, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(27, 1)).toBe(
            resolveEffectiveReaderFontSize(18, 1.5),
        );
        expect(resolveEffectiveReaderFontSize(18, 1.1)).toBe(19.8);
        expect(resolveEffectiveReaderFontSize(17, 1.1)).toBe(18.7);
    });

    it("falls back for missing, non-positive, or non-finite inputs", () => {
        expect(resolveEffectiveReaderFontSize(undefined, undefined)).toBe(DEFAULT_READER_FONT_SIZE);
        expect(resolveEffectiveReaderFontSize(null, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(0, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(-4, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(Number.NaN, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(Number.POSITIVE_INFINITY, 1.5)).toBe(27);
        expect(resolveEffectiveReaderFontSize(24, 0)).toBe(24);
        expect(resolveEffectiveReaderFontSize(24, -1)).toBe(24);
        expect(resolveEffectiveReaderFontSize(24, Number.NaN)).toBe(24);
        expect(resolveEffectiveReaderFontSize(24, Number.POSITIVE_INFINITY)).toBe(24);
    });

    it("does not add an upper-bound clamp", () => {
        expect(resolveEffectiveReaderFontSize(32, 4)).toBe(128);
    });

    it("computes measure cap from effective font size with the 480px floor", () => {
        expect(resolveReaderMeasureCap(18)).toBe(18 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(27)).toBe(27 * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(11)).toBe(MIN_READER_MEASURE_PX);
        expect(resolveReaderMeasureCap(12)).toBe(Math.max(MIN_READER_MEASURE_PX, 12 * READER_MEASURE_EM));
        expect(resolveReaderMeasureCap(0)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
        expect(resolveReaderMeasureCap(Number.NaN)).toBe(DEFAULT_READER_FONT_SIZE * READER_MEASURE_EM);
    });

    it("formats effective font sizes consistently", () => {
        expect(formatEffectiveFontSizePx(18)).toBe("18px");
        expect(formatEffectiveFontSizePx(19.8)).toBe("19.8px");
        expect(formatEffectiveFontSizePx(18 * 1.1)).toBe("19.8px");
        expect(formatEffectiveFontSizePx(17 * 1.1)).toBe("18.7px");
        expect(formatEffectiveFontSizePx(Number.NaN)).toBe("18px");
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/reader-typography.test.ts`
Expected: FAIL because `reader-typography` module does not exist.

- [ ] **Step 3: Implement the helper**

Create `src/features/reader/lib/reader-typography.ts`:

```ts
export const DEFAULT_READER_FONT_SIZE = 18;
export const READER_MEASURE_EM = 40;
export const MIN_READER_MEASURE_PX = 480;
const EFFECTIVE_FONT_PRECISION = 4;

function isFinitePositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function roundToPrecision(value: number, digits: number): number {
    const factor = 10 ** digits;
    const rounded = Math.round(value * factor) / factor;
    return rounded === 0 ? 0 : rounded;
}

export function resolveEffectiveReaderFontSize(
    fontSize: number | null | undefined,
    zoomMultiplier: number | null | undefined,
): number {
    const base = isFinitePositive(fontSize) ? fontSize : DEFAULT_READER_FONT_SIZE;
    const zoom = isFinitePositive(zoomMultiplier) ? zoomMultiplier : 1;
    return roundToPrecision(base * zoom, EFFECTIVE_FONT_PRECISION);
}

export function formatEffectiveFontSizePx(effectiveFontSize: number | null | undefined): string {
    const size = isFinitePositive(effectiveFontSize)
        ? roundToPrecision(effectiveFontSize, EFFECTIVE_FONT_PRECISION)
        : DEFAULT_READER_FONT_SIZE;
    return `${size}px`;
}

export function resolveReaderMeasureCap(effectiveFontSize: number | null | undefined): number {
    const size = isFinitePositive(effectiveFontSize)
        ? effectiveFontSize
        : DEFAULT_READER_FONT_SIZE;
    return Math.max(
        MIN_READER_MEASURE_PX,
        roundToPrecision(size * READER_MEASURE_EM, EFFECTIVE_FONT_PRECISION),
    );
}
```

- [ ] **Step 4: Run tests and typecheck to verify they pass**

Run: `pnpm test tests/reader-typography.test.ts && pnpm typecheck`
Expected: PASS, 5 tests pass and typecheck exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/lib/reader-typography.ts tests/reader-typography.test.ts
git commit -s -m "feat(reader): add reflow effective typography helpers" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 2: Reflow measure cap and fixed-layout CSS isolation

**Files:**
- Modify: `src/features/reader/engines/foliate-styles.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts` (`buildFoliateStyles` call in `applySettingsAsync`)
- Test: `tests/foliate-styles-reapply.test.ts`

- [ ] **Step 1: Write the failing style tests**

Replace `tests/foliate-styles-reapply.test.ts` with:

```ts
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { ReaderSettings } from "../src/core/types";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import {
    applyRendererLayoutAttributes,
    buildFoliateStyles,
} from "../src/features/reader/engines/foliate-styles";

const baseSettings: ReaderSettings = {
    theme: "dark",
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

function makeRenderer() {
    const attributes = new Map<string, string>();
    const renderer = {
        setAttribute: vi.fn((name: string, value: string) => {
            attributes.set(name, value);
        }),
        removeAttribute: vi.fn((name: string) => {
            attributes.delete(name);
        }),
    };
    return { renderer, attributes };
}

function cssOf(result: ReturnType<typeof buildFoliateStyles>): string {
    return Array.isArray(result) ? result[1] : result;
}

describe("FoliateEngine style re-application", () => {
    it("re-applies the same pair of sheets, base sheet included", async () => {
        const engine = new FoliateEngine({});
        const setStyles = vi.fn();
        const view = { renderer: { setStyles, setAttribute: vi.fn(), removeAttribute: vi.fn() }, style: { setProperty: vi.fn() } };
        Object.assign(engine as object, { view, book: {} });
        const apply = () => (engine as unknown as { applySettingsAsync(): Promise<void> }).applySettingsAsync();

        await apply();
        await apply();
        await apply();

        expect(setStyles).toHaveBeenCalledTimes(3);
        const [first, second, third] = setStyles.mock.calls.map(([styles]) => styles);
        expect(Array.isArray(first)).toBe(true);
        expect(first[0]).toMatch(/orphans/);
        expect(second).toEqual(first);
        expect(third).toEqual(first);
    });

    it("uses effective typography for reflow max-inline-size and preserves fixed-layout attributes", () => {
        const { renderer, attributes } = makeRenderer();

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1,
            isFixedLayoutFormat: false,
            currentSettings: baseSettings,
        });
        expect(attributes.get("max-inline-size")).toBe("720px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1.5,
            isFixedLayoutFormat: false,
            currentSettings: baseSettings,
        });
        expect(attributes.get("max-inline-size")).toBe("1080px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 1,
            isFixedLayoutFormat: false,
            currentSettings: { ...baseSettings, fontSize: 24 },
        });
        expect(attributes.get("max-inline-size")).toBe("960px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "scroll",
            layout: "auto",
            zoomLevel: 0.5,
            isFixedLayoutFormat: false,
            currentSettings: { ...baseSettings, fontSize: 12 },
        });
        expect(attributes.get("max-inline-size")).toBe("480px");

        applyRendererLayoutAttributes({
            renderer,
            flow: "paged",
            layout: "auto",
            zoomLevel: 2,
            isFixedLayoutFormat: true,
            currentSettings: baseSettings,
        });
        expect(attributes.get("max-inline-size")).toBe("720px");
        expect(attributes.get("zoom")).toBe("2");
    });

    it("writes reflow effective font size into generated CSS without double zoom", () => {
        const reflowCss = cssOf(buildFoliateStyles({
            currentSettings: baseSettings,
            themeName: "dark",
            format: "epub",
            flow: "paged",
            zoomLevel: 1.5,
            isFixedLayoutFormat: false,
        }));
        expect(reflowCss).toMatch(/html\s*\{[\s\S]*font-size:\s*27px\s*!important/);
        expect(reflowCss).not.toContain("calc(18px * var(--reader-zoom");

        const fixedCss = cssOf(buildFoliateStyles({
            currentSettings: baseSettings,
            themeName: "dark",
            format: "cbz",
            flow: "paged",
            zoomLevel: 1.5,
            isFixedLayoutFormat: true,
        }));
        expect(fixedCss).toMatch(/font-size:\s*calc\(18px \* var\(--reader-zoom, 1\)\)\s*!important/);
        expect(fixedCss).not.toMatch(/font-size:\s*27px\s*!important/);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/foliate-styles-reapply.test.ts`
Expected: FAIL: reflow `max-inline-size` stays `720px` at zoom 1.5 and generated CSS still contains `calc(18px * var(--reader-zoom, 1))`.

- [ ] **Step 3: Implement styles and update the engine CSS caller**

In `src/features/reader/engines/foliate-styles.ts`, add the helper import:

```ts
import {
    DEFAULT_READER_FONT_SIZE,
    formatEffectiveFontSizePx,
    resolveEffectiveReaderFontSize,
    resolveReaderMeasureCap,
} from "../lib/reader-typography";
```

In `applyRendererLayoutAttributes`, replace the `max-inline-size` block with:

```ts
    const effectiveFontSize = currentSettings?.fontSize
        ? (isFixedLayoutFormat
            ? currentSettings.fontSize
            : resolveEffectiveReaderFontSize(currentSettings.fontSize, zoomLevel))
        : DEFAULT_READER_FONT_SIZE;
    renderer.setAttribute(
        "max-inline-size",
        `${resolveReaderMeasureCap(effectiveFontSize)}px`,
    );
```

Extend `buildFoliateStyles` parameters and destructuring:

```ts
export function buildFoliateStyles(params: {
    currentSettings: EffectiveReaderSettings;
    themeName: ReaderTheme;
    format: BookFormat;
    flow: ReadingFlow;
    zoomLevel?: number;
    isFixedLayoutFormat?: boolean;
    mediaActiveClass?: string;
    viewStyle?: CSSStyleDeclaration;
}): string | [string, string] {
    const {
        currentSettings,
        themeName,
        format,
        flow,
        zoomLevel = 1,
        isFixedLayoutFormat = false,
        mediaActiveClass,
        viewStyle,
    } = params;
    const effectiveFontSize = resolveEffectiveReaderFontSize(currentSettings.fontSize, zoomLevel);
    const htmlFontSize = isFixedLayoutFormat
        ? `calc(${currentSettings.fontSize}px * var(--reader-zoom, 1))`
        : formatEffectiveFontSizePx(effectiveFontSize);
```

Replace the CSS declaration inside `customCSS`:

```css
            html {
                font-size: ${htmlFontSize} !important;
```

In `src/features/reader/engines/foliate-engine.ts` inside `applySettingsAsync`, update the `buildFoliateStyles` call:

```ts
            const styles = buildFoliateStyles({
                currentSettings,
                themeName: this.theme,
                format: this.format,
                flow: this.flow,
                zoomLevel: this.zoom_level,
                isFixedLayoutFormat: this.isFixedLayoutFormat,
                mediaActiveClass: this.book?.media?.activeClass,
                viewStyle: this.view?.style,
            });
```

- [ ] **Step 4: Run tests and typecheck to verify they pass**

Run: `pnpm test tests/foliate-styles-reapply.test.ts && pnpm typecheck`
Expected: PASS, all style tests pass and typecheck exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/engines/foliate-styles.ts src/features/reader/engines/foliate-engine.ts tests/foliate-styles-reapply.test.ts
git commit -s -m "feat(reader): scale reflow measure cap with effective typography" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 3: Engine effective typography, ink scale, and scroll distance

**Files:**
- Modify: `src/features/reader/engines/foliate-ink-core.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Test: `tests/reader-effective-typography.test.ts`

- [ ] **Step 1: Write failing engine/typography tests**

Create `tests/reader-effective-typography.test.ts`:

```ts
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReaderSettings } from "../src/core/types";
import { applyReaderStyles } from "../src/core/lib/design-tokens";
import { inkRenderScale } from "../src/features/reader/engines/foliate-ink-core";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";

const baseSettings: ReaderSettings = {
    theme: "dark",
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

function makeEngine(settings: ReaderSettings) {
    applyReaderStyles(settings);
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
    return { engine, doc, renderer, view };
}

afterEach(() => {
    applyReaderStyles(baseSettings);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("effective reader typography engine integration", () => {
    it("applies rounded effective font size and keeps sync idempotent", () => {
        const { engine, doc } = makeEngine({ ...baseSettings, fontSize: 17, zoom: 110 });
        engine.setZoomLevel(1.1);
        expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18.7px");

        const setProperty = vi.spyOn(doc.documentElement.style, "setProperty");
        (engine as unknown as { applyZoomSync(): void }).applyZoomSync();
        expect(setProperty).not.toHaveBeenCalled();
    });

    it("scales scroll navigation distance with effective font size", () => {
        const { engine } = makeEngine(baseSettings);
        engine.setZoomLevel(1.5);
        const distance = (engine as unknown as { getScrollDistance(): number }).getScrollDistance();
        expect(distance).toBeCloseTo(27 * 1.6 * 3, 5);
    });

    it("keeps inkRenderScale equivalent to effective font size over 18", () => {
        expect(inkRenderScale(1, 18)).toBe(1);
        expect(inkRenderScale(1.5, 18)).toBe(1.5);
        expect(inkRenderScale(1, 27)).toBe(1.5);
        expect(inkRenderScale(1.1, 18)).toBeCloseTo(1.1, 5);
    });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/reader-effective-typography.test.ts`
Expected: FAIL: `applyZoomSync` writes `18.700000000000003px` instead of `18.7px`, and `getScrollDistance` stays `86.4` instead of `129.6`.

- [ ] **Step 3: Implement engine and ink scale changes**

In `src/features/reader/engines/foliate-ink-core.ts`, import the helper and replace `inkRenderScale`:

```ts
import { DEFAULT_READER_FONT_SIZE, resolveEffectiveReaderFontSize } from "../lib/reader-typography";
```

```ts
export const DEFAULT_INK_FONT_SIZE = DEFAULT_READER_FONT_SIZE;
```

```ts
export function inkRenderScale(zoomLevel: number | null | undefined, fontSize?: number | null): number {
    return resolveEffectiveReaderFontSize(fontSize, zoomLevel) / DEFAULT_INK_FONT_SIZE;
}
```

In `src/features/reader/engines/foliate-engine.ts`:

1. Replace the ink-core imports for `DEFAULT_INK_FONT_SIZE`/`inkRenderScale` with typography helper imports:

```ts
import {
    DEFAULT_READER_FONT_SIZE,
    formatEffectiveFontSizePx,
    resolveEffectiveReaderFontSize,
} from '../lib/reader-typography';
```

Remove `DEFAULT_INK_FONT_SIZE` and `inkRenderScale` from the `./foliate-ink-core` import block (keep the other imports used there).

2. Replace the non-fixed branch of `applyZoomToDocument`:

```ts
            const currentSettings = getCurrentReaderSettings();
            const effectiveFontSize = resolveEffectiveReaderFontSize(
                currentSettings?.fontSize,
                this.zoom_level,
            );

            root.style.setProperty('--reader-zoom', String(this.zoom_level));
            root.style.setProperty('font-size', formatEffectiveFontSizePx(effectiveFontSize), 'important');
```

3. Replace `applyZoomSync`'s non-fixed expected font-size comparison:

```ts
                    const currentZoom = root.style.getPropertyValue('--reader-zoom');
                    const currentSettings = getCurrentReaderSettings();
                    const expectedFontSizeStr = formatEffectiveFontSizePx(
                        resolveEffectiveReaderFontSize(currentSettings?.fontSize, this.zoom_level),
                    );
                    const currentFontSize = root.style.getPropertyValue('font-size');

                    if (currentZoom !== String(this.zoom_level) || currentFontSize !== expectedFontSizeStr) {
                        this.applyZoomToDocument(doc);
                    }
```

4. Replace `getScrollDistance`:

```ts
    private getScrollDistance(): number {
        const currentSettings = getCurrentReaderSettings();
        if (!currentSettings) return 48;

        const effectiveFontSize = resolveEffectiveReaderFontSize(
            currentSettings.fontSize,
            this.zoom_level,
        );
        return effectiveFontSize * currentSettings.lineHeight * 3;
    }
```

5. Replace `getInkRenderScale`:

```ts
    private getInkRenderScale(): number {
        const currentSettings = getCurrentReaderSettings();
        const effectiveFontSize = resolveEffectiveReaderFontSize(
            currentSettings?.fontSize,
            this.zoom_level,
        );
        return effectiveFontSize / DEFAULT_READER_FONT_SIZE;
    }
```

- [ ] **Step 4: Run tests and typecheck to verify they pass**

Run: `pnpm test tests/reader-effective-typography.test.ts tests/foliate-ink-render.test.ts tests/foliate-styles-reapply.test.ts && pnpm typecheck`
Expected: PASS, existing v2 ink scaling/fixed-pixel tests remain green.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/engines/foliate-ink-core.ts src/features/reader/engines/foliate-engine.ts tests/reader-effective-typography.test.ts
git commit -s -m "feat(reader): apply effective typography in engine and ink scale" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 4: Authoritative settings application and ReaderViewport narrowing

**Files:**
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Test: `tests/reader-effective-typography.test.ts`

- [ ] **Step 1: Add failing settings-path tests**

Append to `tests/reader-effective-typography.test.ts`:

```ts
import { clampReaderZoomByFlow } from "../src/features/reader/lib/reader-page-helpers";
```

Add inside the `describe` block:

```ts
    it("applies settings through handleExternalStyleChange before layout attributes and syncs layout", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        const calls: string[] = [];
        const originalSetProperty = doc.documentElement.style.setProperty.bind(doc.documentElement.style);
        doc.documentElement.style.setProperty = ((property: string, value: string | null, priority?: string) => {
            calls.push(`style:${property}=${value}`);
            originalSetProperty(property, value, priority);
        }) as CSSStyleDeclaration["setProperty"];
        const setAttribute = vi.fn((name: string, value: string) => {
            calls.push(`attr:${name}=${value}`);
        });
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer: null }],
            setAttribute,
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
        Object.assign(engine as object, { view, book: {}, layout: "double" });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({
                ...baseSettings,
                layout: "single",
                flow: "paged",
                zoom: 150,
                fontSize: 18,
            });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("27px");
            expect(setAttribute).toHaveBeenCalledWith("max-inline-size", "1080px");
            expect(setAttribute).toHaveBeenCalledWith("max-column-count", "1");
            const styleIndex = calls.indexOf("style:font-size=27px");
            const attrIndex = calls.indexOf("attr:max-inline-size=1080px");
            expect(styleIndex).toBeGreaterThanOrEqual(0);
            expect(attrIndex).toBeGreaterThan(styleIndex);
        } finally {
            engine.destroy();
        }
    });

    it("applies flow-clamped Zoom before computing effective typography", async () => {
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
            applyReaderStyles({ ...baseSettings, flow: "scroll", zoom: 50, fontSize: 18 });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("9px");
            const clamped = clampReaderZoomByFlow(50, "paged");
            expect(clamped).toBe(100);
            applyReaderStyles({ ...baseSettings, flow: "paged", zoom: clamped, fontSize: 18 });
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("18px");
            expect(renderer.setAttribute).toHaveBeenCalledWith("max-inline-size", "720px");
        } finally {
            engine.destroy();
        }
    });

    it("coalesces rapid settings Zoom changes to the final effective typography", async () => {
        const frame = vi.fn(() => 1);
        vi.stubGlobal("requestAnimationFrame", frame);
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
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 110 });
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150 });
            expect(frame).toHaveBeenCalledTimes(1);
            expect(doc.documentElement.style.getPropertyValue("font-size")).toBe("27px");
            expect(renderer.setAttribute).toHaveBeenLastCalledWith("max-inline-size", "1080px");
        } finally {
            engine.destroy();
        }
    });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test tests/reader-effective-typography.test.ts`
Expected: FAIL: layout sync test sees `max-column-count: 2` (old `this.layout`), and typography order has `attr:max-inline-size` before `style:font-size` or stale font.

- [ ] **Step 3: Reorder settings sync, sync layout, and narrow ReaderViewport**

In `src/features/reader/engines/foliate-engine.ts`:

Update `handleExternalStyleChange`:

```ts
    private handleExternalStyleChange(): void {
        const currentSettings = getCurrentReaderSettings();
        if (!currentSettings) return;

        this.theme = currentSettings.theme;
        if (currentSettings.flow && currentSettings.flow !== this.flow) {
            this.flow = currentSettings.flow;
        }
        if (currentSettings.layout) {
            this.layout = currentSettings.layout;
        }
        this.zoom_level = this.clampZoomLevel(currentSettings.zoom / 100, this.flow);

        this._lastCssSettingsKey = '';
        this.applySettingsSync();
        this.applySettingsAsync().catch(() => undefined);
        this.invalidateInkLayout({ refreshNow: false, schedule: true });
    }
```

Update `applySettingsSync` so document typography is applied before attribute-triggered paginator render:

```ts
    private applySettingsSync(): void {
        if (!this.view?.renderer || typeof this.view.renderer.setAttribute !== 'function') return;
        this.applyZoomSync();
        applyRendererLayoutAttributes({
            renderer: this.view.renderer,
            flow: this.flow,
            layout: this.layout,
            zoomLevel: this.zoom_level,
            isFixedLayoutFormat: this.isFixedLayoutFormat,
            currentSettings: getCurrentReaderSettings(),
        });
    }
```

In `src/features/reader/components/ReaderViewport.tsx`:

1. Remove the unused import:

```ts
import { getSettingsChanges } from "../../../core/lib/design-tokens";
```

2. Remove the two settings-tracking refs:

```ts
    const pendingEngineUpdateRef = useRef<number | null>(null);
    const lastAppliedSettingsRef = useRef<ReaderSettings | null>(null);
```

3. Remove `setLayout`, `setFlow`, `setZoom`, `setMargins`, and `applyTheme` from the `useDocumentReader` destructuring (keep the other destructured methods).

4. Remove the cleanup block for `pendingEngineUpdateRef` from the unmount effect:

```ts
            if (pendingEngineUpdateRef.current) {
                cancelAnimationFrame(pendingEngineUpdateRef.current);
            }
```

5. In the `openFile` effect, remove the post-open tracking assignment:

```ts
                if (!cancelled) {
                    lastAppliedSettingsRef.current = { ...settings };
                }
```

6. Delete the entire runtime settings `useEffect` that starts with `const engine = getEngine(); if (!engine || !lastAppliedSettingsRef.current)` and ends with its cleanup; no replacement effect is added because `handleExternalStyleChange` now owns runtime settings application.

- [ ] **Step 4: Run tests and typecheck to verify they pass**

Run: `pnpm test tests/reader-effective-typography.test.ts tests/reader-ink-wiring.test.tsx tests/foliate-styles-reapply.test.ts && pnpm typecheck`
Expected: PASS; existing ReaderViewport ink wiring tests remain green.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/engines/foliate-engine.ts src/features/reader/components/ReaderViewport.tsx tests/reader-effective-typography.test.ts
git commit -s -m "fix(reader): make engine style callback authoritative for settings" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 5: V2 ink equivalence regressions

**Files:**
- Test: `tests/foliate-ink-render.test.ts`
- Test: `tests/reader-effective-typography.test.ts`

- [ ] **Step 1: Add failing v2 equivalence test**

Append to `tests/foliate-ink-render.test.ts` inside the existing `describe` block (before the final closing `});`):

```ts
    it("produces identical v2 ink geometry and width for effective font size 27", async () => {
        const baseSettings = {
            theme: "dark" as const,
            fontFamily: "original" as const,
            fontSize: 18,
            lineHeight: 1.6,
            letterSpacing: 0,
            paragraphSpacing: 1,
            textAlign: "left" as const,
            hyphenation: false,
            margins: 10,
            flow: "paged" as const,
            layout: "auto" as const,
            brightness: 100,
            fullscreen: false,
            pageAnimation: "slide" as const,
            toolbarAutoHide: false,
            autoHideDelay: 5,
            zoom: 100,
            wordSpacing: 0,
            forcePublisherStyles: false,
            prefetchDistance: 1,
            enableAnimations: false,
            virtualScrolling: false,
            inkColor: "blue" as const,
            inkWidth: 2 as const,
        };
        const originalSettings = getCurrentReaderSettings();
        const renderConfig = async (fontSize: number, zoomPercent: number) => {
            applyReaderStyles({ ...baseSettings, fontSize, zoom: zoomPercent });
            const doc = makeSectionDoc(
                { left: 0, top: 0, width: 400, height: 800 },
                "<p>Hello</p><img id='pic'>",
            );
            const p = doc.querySelector("p")!;
            const img = doc.querySelector("img")!;
            mockElementRect(p, { left: 20, top: 40, width: 300, height: 120 });
            mockElementRect(img, { left: 30, top: 200, width: 200, height: 100 });
            vi.spyOn(window, "getComputedStyle").mockReturnValue({
                fontSize: "27px",
                getPropertyValue: () => "",
            } as unknown as CSSStyleDeclaration);
            Object.defineProperty(Range.prototype, "getBoundingClientRect", {
                configurable: true,
                writable: true,
                value: () => domRect({ left: 100, top: 80, width: 20, height: 30 }),
            });
            const mock = makeOverlayerMock();
            const resolveNavigation = vi.fn((target: string) => {
                if (target === "block-cfi") return { index: 0, anchor: () => p };
                if (target === "img-cfi") return { index: 0, anchor: () => img };
                return null;
            });
            const { engine } = makeHarness({
                sections: [{ index: 0, doc, overlayer: mock.overlayer }],
                resolveNavigation,
            });
            if (zoomPercent !== 100) engine.setZoomLevel(zoomPercent / 100);
            await engine.addInkAnnotation(sectionInk("v2-equiv", 0, [], {
                ink: {
                    version: 2,
                    kind: "reflow",
                    color: "blue",
                    widthLevel: 2,
                    sectionIndex: 0,
                    points: [
                        { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 0.5 },
                        { kind: "box", locator: "img-cfi", fx: 0.5, fy: 0.5 },
                    ],
                },
            }));
            return mock.addInk.mock.calls.at(-1);
        };
        try {
            const byZoom = await renderConfig(18, 150);
            const byFontSize = await renderConfig(27, 100);
            expect(byZoom).toBeDefined();
            expect(byFontSize).toEqual(byZoom);
            expect(byZoom?.[3]).toBeCloseTo(4.5, 5);
        } finally {
            applyReaderStyles(originalSettings ?? baseSettings);
        }
    });
```

Add the imports at the top of `tests/foliate-ink-render.test.ts`:

```ts
import { applyReaderStyles, getCurrentReaderSettings, getHighlightSolidColor } from "../src/core/lib/design-tokens";
```

(Replace the existing `getHighlightSolidColor` import line with this combined import.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test tests/foliate-ink-render.test.ts -t "produces identical v2 ink geometry"`
Expected: Confirm the test exercises the new effective typography path. After Tasks 1–4 it should pass; if run before Task 3, it fails because `inkRenderScale`/engine width differs. Keep the passing regression and commit with Task 5 changes.

- [ ] **Step 3: Add settings-driven constrained paged/scroll equivalence test**

Append to `tests/reader-effective-typography.test.ts`:

```ts
    it("keeps settings-driven Zoom equivalent to font size for v2 ink in constrained and scroll flows", async () => {
        const engine = new FoliateEngine({});
        const doc = document.implementation.createHTMLDocument("section");
        doc.body.innerHTML = "<p style='font-size:27px'>Hello</p>";
        const p = doc.querySelector("p") as HTMLElement;
        Object.defineProperty(p, "getBoundingClientRect", {
            configurable: true,
            value: () => ({
                left: 20,
                top: 40,
                width: 300,
                height: 120,
                right: 320,
                bottom: 160,
                x: 20,
                y: 40,
                toJSON: () => ({}),
            } as DOMRect),
        });
        const strokes = new Map<string, { points: Array<{ x: number; y: number }>; width: number }>();
        const addInk = vi.fn((key: string, points: Array<{ x: number; y: number }>, _color: string, width: number) => {
            strokes.set(key, { points: points.map((point) => ({ ...point })), width });
        });
        const overlayer = { addInk, removeInk: vi.fn(), clearInk: vi.fn(), redraw: vi.fn(), hitTest: vi.fn(() => []) };
        const renderer = {
            getContents: () => [{ index: 0, doc, overlayer }],
            setAttribute: vi.fn(),
            removeAttribute: vi.fn(),
            setStyles: vi.fn(),
            render: vi.fn(),
            size: 400,
            pages: 2,
            viewSize: 800,
            scrolled: true,
        };
        const view = Object.assign(new EventTarget(), {
            renderer,
            style: { setProperty: vi.fn() },
            resolveNavigation: () => ({ index: 0, anchor: () => p }),
            resolveCFI: vi.fn(),
            search: vi.fn(() => { throw new Error("search must not run"); }),
        });
        Object.assign(engine as object, { view, book: {} });
        await engine.init(document.createElement("div"));
        try {
            applyReaderStyles({ ...baseSettings, fontSize: 27, zoom: 100, flow: "paged" });
            await engine.addInkAnnotation({
                id: "v2-z",
                bookId: "book-1",
                type: "note",
                location: "block-cfi",
                selectedText: " ",
                color: "blue",
                createdAt: new Date(),
                ink: {
                    version: 2,
                    kind: "reflow",
                    color: "blue",
                    widthLevel: 2,
                    sectionIndex: 0,
                    points: [
                        { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 0.5 },
                        { kind: "block", locator: "block-cfi", dxEm: 2, dyEm: 0.5 },
                    ],
                },
            });
            const fontEquivalent = strokes.get("v2-z");
            expect(fontEquivalent?.points).toEqual([{ x: 47, y: 53.5 }, { x: 74, y: 53.5 }]);
            expect(fontEquivalent?.width).toBeCloseTo(4.5, 5);
            applyReaderStyles({ ...baseSettings, fontSize: 18, zoom: 150, flow: "scroll" });
            await new Promise<void>((resolve) => {
                const raf = typeof requestAnimationFrame === "function"
                    ? requestAnimationFrame
                    : (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0) as unknown as number;
                raf(() => resolve());
            });
            const zoomed = strokes.get("v2-z");
            expect(zoomed?.points).toEqual([
                { x: 20 + 1 * 27, y: 40 + 0.5 * 27 },
                { x: 20 + 2 * 27, y: 40 + 0.5 * 27 },
            ]);
            expect(zoomed?.width).toBeCloseTo(fontEquivalent!.width, 5);
            expect(view.search).not.toHaveBeenCalled();
        } finally {
            engine.destroy();
        }
    });
```

- [ ] **Step 4: Run v2 regression tests and typecheck**

Run: `pnpm test tests/reader-effective-typography.test.ts tests/foliate-ink-render.test.ts tests/foliate-ink-engine-modules.test.ts tests/reflow-ink-v2.test.ts && pnpm typecheck`
Expected: PASS; existing fixed-pixel publisher test and v2 cache tests remain green.

- [ ] **Step 5: Commit**

```bash
git add tests/foliate-ink-render.test.ts tests/reader-effective-typography.test.ts
git commit -s -m "test(reader): cover v2 ink equivalence under effective typography" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 6: Documentation and E2E equivalence coverage

**Files:**
- Modify: `docs/reader.md`, `docs/annotations.md`, `docs/modules.md`, `docs/user/reading.md`, `docs/user/highlights-and-notes.md`, `CHANGELOG.md`
- Modify: `e2e/specs/reflow-ink-scaling.test.mjs`

- [ ] **Step 1: Update docs and changelog**

In `docs/reader.md`:

Replace the Zoom paragraph with:

```md
**Zoom and typography:** Reflow font size (`readerSettings.fontSize`) and Layout Zoom
(`readerSettings.zoom`, percent) combine into one `effectiveFontSize = fontSize * zoomMultiplier`.
That effective value drives section root `font-size`, generated CSS, scroll distance, ink width
(`effectiveFontSize / 18`), and the reflow `measureCap` attribute
(`max-inline-size = max(480, effectiveFontSize * 40)`). Zoom is applied before column calculation;
`applyZoomSync()` re-applies the same effective value as a safety net. `measureCap` is a cap/divisor
input, not necessarily the paginator's actual `columnWidth`; in viewport-constrained paged or scroll
layouts Zoom behaves like an equivalent font-size change and may rewrap text. Fixed-layout formats
(PDF, CBZ/CBR) keep their independent CSS/zoom behavior. `handleExternalStyleChange()` is the
authoritative runtime settings application path; generated reflow CSS and inline section typography
must not multiply `--reader-zoom` twice.
```

Replace the width sentence in the reflow anchors section:

```md
Stroke colour comes from `getInkColor`/the ink payload via the same solid design-token colour as
PDF ink; width is `INK_WIDTH_VALUES[widthLevel] * inkRenderScale(zoom, fontSize)`, where
`inkRenderScale = effectiveFontSize / 18` and `effectiveFontSize = fontSize * zoomMultiplier`.
Geometry scales with the actually anchored element/box size: when actual column width can scale
with `measureCap`, inherited reader text geometry and width scale by the same factor; viewport-
constrained paged/scroll layouts may rewrap, matching equivalent font-size behavior, while
`forcePublisherStyles` keeps a fixed-pixel publisher element's geometry while width still follows
the global effective typography scale (an explicit documented boundary). Resolved points are in
overlay CSS pixels and the overlayer only writes the SVG path, so there is no double scaling.
```

In `docs/annotations.md`, replace the width phrase `stroke width remains INK_WIDTH_VALUES[widthLevel] * inkRenderScale(zoom, fontSize)` (`zoom * fontSize / 18`) with:

```md
stroke width remains `INK_WIDTH_VALUES[widthLevel] * inkRenderScale(zoom, fontSize)` where effective typography is `fontSize * zoom` (`effectiveFontSize / 18`); reflow Layout Zoom and font size share the same effective typography scale and measure cap, while fixed-layout page/zoom contracts remain unchanged
```

In `docs/modules.md`, add `src/features/reader/lib/reader-typography.ts` to the reader helpers list and note it owns effective reflow typography/measure calculations.

In `docs/user/reading.md`, replace the Layout Zoom bullet with:

```md
- **Zoom:** 100 to 200 percent in paged mode, and 50 to 200 percent in scroll mode. Zoom combines with Type → Size into one effective text scale, so reflow text and the reading measure scale together; in a window that constrains the column width, increasing Zoom can still rewrap text just like increasing Size. Existing Zoom/Size controls and saved values are unchanged.
```

In `docs/user/highlights-and-notes.md`, replace `Larger content zoom and font size scale strokes with the text.` with:

```md
Larger content Zoom and font size share one effective typography scale, so new reflow strokes scale and stay attached to the text through either control; viewport-constrained reflow may wrap text the same way for an equivalent font-size change.
```

In `CHANGELOG.md`, add under `## [Unreleased]` → `### Fixed` after the existing Reflow ink scaling bullet:

```md
- **Reflow Zoom typography** — Layout Zoom now combines with Type → Size as one effective reflow typography scale and scales the measure cap with text, fixing strokes that deformed under Zoom changes while preserving existing settings, v2 anchors, legacy v1 ink, and fixed-layout zoom behavior.
```

- [ ] **Step 2: Add scroll equivalence E2E scenario**

In `e2e/specs/reflow-ink-scaling.test.mjs`:

1. Add two fixture titles/files after `imageTitle`:

```js
const zoomEquivTitle = "Reflow ink zoom equivalence book";
const fontEquivTitle = "Reflow ink font equivalence book";
```

Add to `files`:

```js
    makeEpub(join(box.files, "ink-scaling-zoom-equiv.epub"), {
        title: zoomEquivTitle, author: "Ink Author", marker: "Marker sentence for ink scaling.",
    }),
    makeEpub(join(box.files, "ink-scaling-font-equiv.epub"), {
        title: fontEquivTitle, author: "Ink Author", marker: "Marker sentence for ink scaling.",
    }),
```

Update `importBooks(..., { expectTitles: [title, scrollTitle, imageTitle, zoomEquivTitle, fontEquivTitle] })`.

2. Add helper after `increaseZoom`:

```js
async function increaseZoomSteps(steps) {
    await openReaderSettings();
    await app.click({ role: "button", name: "Layout" });
    const slider = { role: "slider", name: "Zoom" };
    const start = Number(await app.value(slider));
    for (let i = 0; i < steps; i++) {
        await app.click({ role: "button", name: "Increase zoom" });
    }
    await app.waitFor(async () => Number(await app.value(slider)) === start + steps * 10,
        { what: `zoom slider to reach ${start + steps * 10}` });
    await closeReaderSettings();
}
```

3. Append test at the end of the file:

```js
test("scrolled EPUB Zoom 150% matches font size 27 at Zoom 100%", async () => {
    await backToLibrary(app);
    await openBook(app, zoomEquivTitle);
    await resetReaderSettings();
    await setFlow("Scroll");
    await drawStroke({ description: "zoom equivalence marker", line: SCROLL_TEXT_LINE });
    const originalStored = await waitForStoredReflowInk(zoomEquivTitle, 1, "stored original equivalence ink");
    assertReflowV2(originalStored[0]);
    const originalInk = JSON.parse(JSON.stringify(originalStored[0].ink));
    await increaseZoomSteps(5); // 100% -> 150%
    await waitForStablePage("Zoom 150% scroll layout");
    const zoomStored = await waitForStoredReflowInk(zoomEquivTitle, 1, "stored zoom equivalence ink");
    assertReflowV2(zoomStored[0]);
    assert.deepEqual(zoomStored[0].ink, originalInk);
    const zoomBounds = (await analyzePage()).ink;
    assert.ok(zoomBounds && zoomBounds.width > 40, `expected zoomed ink: ${summarizeAnalysis(await analyzePage())}`);

    await backToLibrary(app);
    await openBook(app, fontEquivTitle);
    await resetReaderSettings();
    await setFlow("Scroll");
    await increaseFontSize(9); // 18px -> 27px
    await drawStroke({ description: "font equivalence marker", line: SCROLL_TEXT_LINE });
    await waitForStablePage("font size 27 scroll layout");
    const fontStored = await waitForStoredReflowInk(fontEquivTitle, 1, "stored font equivalence ink");
    assertReflowV2(fontStored[0]);
    const fontBounds = (await analyzePage()).ink;
    assert.ok(fontBounds && fontBounds.width > 40, `expected font-equivalent ink: ${summarizeAnalysis(await analyzePage())}`);
    assert.ok(closeTo(fontBounds.width, zoomBounds.width, 0.08),
        `font size 27 width should match Zoom 150%: ${JSON.stringify({ zoomBounds, fontBounds })}`);
    assert.ok(Math.abs(fontBounds.left - zoomBounds.left) <= 14,
        `font size 27 left should match Zoom 150%: ${JSON.stringify({ zoomBounds, fontBounds })}`);
    assert.ok(Math.abs(fontBounds.top - zoomBounds.top) <= 14,
        `font size 27 top should match Zoom 150%: ${JSON.stringify({ zoomBounds, fontBounds })}`);

    await resetReaderSettings();
});
```

- [ ] **Step 3: Verify docs and E2E harness syntax/selection**

Run:

```bash
node --check e2e/specs/reflow-ink-scaling.test.mjs
node --test e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs
pnpm e2e reflow-ink-scaling --list
openspec validate reflow-zoom-effective-font-scale --strict
```

Expected: syntax clean; helper tests pass; spec listing selects `reflow-ink-scaling.test.mjs`; OpenSpec valid. Record native Windows limitation: `pnpm e2e reflow-ink-scaling` cannot run on this host; run on Linux WebKitGTK/tauri-driver before release.

- [ ] **Step 4: Commit**

```bash
git add docs/reader.md docs/annotations.md docs/modules.md docs/user/reading.md docs/user/highlights-and-notes.md CHANGELOG.md e2e/specs/reflow-ink-scaling.test.mjs
git commit -s -m "docs: document effective reflow zoom typography and E2E equivalence" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

### Task 7: Full verification and OpenSpec task completion

**Files:**
- Modify: `openspec/changes/reflow-zoom-effective-font-scale/tasks.md`

- [ ] **Step 1: Run focused and full verification**

Run:

```bash
pnpm typecheck
pnpm test tests/reader-typography.test.ts tests/reader-effective-typography.test.ts tests/foliate-styles-reapply.test.ts tests/foliate-ink-render.test.ts tests/foliate-ink-engine-modules.test.ts tests/reflow-ink-v2.test.ts
pnpm check:design
pnpm test
pnpm build
```

Expected: all pass; startup JS remains within the 700 kB budget.

- [ ] **Step 2: Check E2E harness and note host limitations**

Run:

```bash
node --check e2e/specs/reflow-ink-scaling.test.mjs
node --test e2e/lib/specs.test.mjs e2e/lib/webdriver.test.mjs
pnpm e2e reflow-ink-scaling --list
openspec validate reflow-zoom-effective-font-scale --strict
```

Expected: syntax/helper/list/OpenSpec checks pass. Do not claim `pnpm e2e reflow-ink-scaling` passed on Windows; record that native E2E requires Linux WebKitGTK/WebDriver/tauri-driver. `pnpm foliate:check` may be unavailable on this host if `bash` has no WSL distribution; confirm no `foliate-js-runtime` files changed and record limitation.

- [ ] **Step 3: Update OpenSpec tasks checkboxes**

After all available verification passes, mark completed `- [ ]` items in `openspec/changes/reflow-zoom-effective-font-scale/tasks.md` as `- [x]` and add a concise verification note for any environment-only limitation (native E2E and `foliate:check` if applicable). Do not check an item whose verification failed.

- [ ] **Step 4: Commit**

```bash
git add openspec/changes/reflow-zoom-effective-font-scale/tasks.md
git commit -s -m "docs(openspec): mark reflow zoom typography tasks complete" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Self-Review Notes

- Spec coverage: Tasks 1–3 cover effective typography, measure cap, single CSS/inline source, fixed-layout isolation, ink width, scroll distance; Task 4 covers authoritative settings application, ordering, layout sync, initial/clamp behavior; Task 5 covers v2 ink equivalence; Task 6 covers docs and E2E scroll equivalence; Task 7 covers full gates and OpenSpec tracking.
- Verified no placeholders; all code steps include concrete file paths and complete snippets.
- Naming consistency: `resolveEffectiveReaderFontSize`, `resolveReaderMeasureCap`, `formatEffectiveFontSizePx`, `effectiveFontSize`, `measureCap`, `columnWidth` are used consistently across helper, styles, engine, tests, and docs.
- Out of scope per design: no geometric transform zoom, no UI control rename/merge, no settings/ink schema changes, no v1 migration.

# Reflow Highlight Eraser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the existing reflowable/RSS Eraser erase touched text highlights and attached notes immediately through the Foliate engine, remove every duplicate at the exact location, survivor-clean pending writes and payloads, and make highlight targeting UI, note editing, selection clearing, and deletion ownership robust against stale callbacks, supersession, and document switches. PDF Eraser and comic behavior keep their existing ownership and deletion semantics.

**Architecture:** Add multi-hit cached-rect path testing and synchronous in-place payload updates to the vendored `Overlayer`; route all engine text-overlay writes through token-guarded synchronous draws; centralize synchronous annotation-map/index/overlay removal in the engine and wire the existing reflow eraser gesture to that engine owner; make the hook's targeting state explicit and session/token/target-keyed; delegate panel deletion to the Reader owner; make PDF selection identity document-owned; refresh docs and add a dedicated real-app E2E spec. No annotation schema, sync protocol, SQLite schema, backup format, or PDF/comic deletion UX changes.

**Tech Stack:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Zustand 5, Vitest + jsdom, Tauri 2, Foliate reader runtime, Node test runner E2E harness, Rust quality gates.

---

## Execution Prerequisites

Read before starting:

- `docs/superpowers/specs/2026-12-25-reflow-highlight-eraser-design.md`
- `openspec/changes/reflow-highlight-eraser/tasks.md`
- `openspec/changes/reflow-highlight-eraser/specs/reader-highlighting/spec.md`
- `openspec/changes/reflow-highlight-eraser/specs/reader-ink/spec.md`
- `docs/superpowers/plans/2026-12-20-reflow-highlight-tool.md` (style and prior contracts)

The OpenSpec change and self-contained design are already committed in this worktree. Work only in this branch (`reflow-highlight-eraser`). Do not modify the dirty files in the main checkout. Do not weaken tests. Every commit is conventional, signed off (`git commit -s`), and ends with exactly:

```text
Co-Authored-By: deepseek-v4.1-flash-1214 <noreply@opencode.ai>
```

Use one isolated worktree/target directory per agent. Never run overlapping gate scripts in one worktree.

- [ ] **Step 0.1: Confirm clean baseline**

Run:

```powershell
git status --short
pnpm test tests/foliate-ink-overlay.test.ts tests/reflow-input-engine.test.tsx
```

Expected: only the planned docs commits exist; working tree clean; both test files pass.

---

## Task 1: Reflow overlay path hit testing and cached-range updates (tasks 1.1–1.2)

**Files:**
- Modify: `src/features/reader/foliate-js-runtime/overlayer.js`
- Modify: `tests/foliate-ink-overlay.test.ts`
- Modify (generated): `scripts/patches/overlayer-js-runtime.patch`

- [ ] **Step 1.1: Add failing Overlayer tests for path hits, update, same-key add, detached remove/redraw**

Append this block to `tests/foliate-ink-overlay.test.ts` (it uses the existing `rectRange`, `makeOverlayer`, and vitest imports in that file):

```ts
describe("Overlayer range path hit testing and in-place updates", () => {
    const fakeRange = (rects: Array<{ left: number; top: number; right: number; bottom: number }>) => ({
        getClientRects: () => rects,
    }) as unknown as Range;

    const keys = (overlayer: InkOverlayer, points: Array<{ x: number; y: number }>, padding?: number) =>
        overlayer.hitTestPath(points, padding);

    it("returns no hits for empty and invalid-only paths", () => {
        const overlayer = makeOverlayer();
        overlayer.add("a", fakeRange([{ left: 0, top: 0, right: 20, bottom: 20 }]), Overlayer.highlight, {});
        expect(keys(overlayer, [])).toEqual([]);
        expect(keys(overlayer, [{ x: Number.NaN, y: 1 }, { x: 1, y: Infinity }])).toEqual([]);
        expect(keys(overlayer, [{ x: null as unknown as number, y: 1 }])).toEqual([]);
    });

    it("hit-tests a single point at the closed padding boundary and just beyond it", () => {
        const overlayer = makeOverlayer();
        overlayer.add("a", fakeRange([{ left: 10, top: 10, right: 20, bottom: 20 }]), Overlayer.highlight, {});
        expect(keys(overlayer, [{ x: 14, y: 14 }], 4)).toEqual(["a"]);
        expect(keys(overlayer, [{ x: 6, y: 6 }], 4)).toEqual(["a"]);
        expect(keys(overlayer, [{ x: 26, y: 26 }], 4)).toEqual(["a"]);
        expect(keys(overlayer, [{ x: 5.999, y: 14 }], 4)).toEqual([]);
        expect(keys(overlayer, [{ x: 14, y: 26.001 }], 4)).toEqual([]);
        expect(keys(overlayer, [{ x: 14, y: 14 }], -3)).toEqual(["a"]);
        expect(keys(overlayer, [{ x: 14, y: 14 }], Number.POSITIVE_INFINITY)).toEqual(["a"]);
    });

    it("hits a fast drag whose sampled segment crosses the rect without a sampled point inside", () => {
        const overlayer = makeOverlayer();
        overlayer.add("a", fakeRange([{ left: 40, top: 40, right: 50, bottom: 50 }]), Overlayer.highlight, {});
        expect(keys(overlayer, [{ x: 0, y: 45 }, { x: 100, y: 45 }], 0)).toEqual(["a"]);
    });

    it("splits invalid points into runs and never bridges across an invalid point", () => {
        const overlayer = makeOverlayer();
        overlayer.add("a", fakeRange([{ left: 40, top: 40, right: 50, bottom: 50 }]), Overlayer.highlight, {});
        expect(keys(overlayer, [{ x: 0, y: 45 }, { x: Number.NaN, y: 45 }, { x: 100, y: 45 }], 0)).toEqual([]);
        expect(keys(overlayer, [{ x: 0, y: 45 }, { x: 45, y: 45 }, { x: Number.NaN, y: 45 }, { x: 100, y: 45 }], 0)).toEqual(["a"]);
    });

    it("dedupes every key across overlapping rects, excludes search overlays, and refreshes rects after redraw", () => {
        const overlayer = makeOverlayer();
        let next = [{ left: 0, top: 0, right: 20, bottom: 20 }];
        const range = { getClientRects: () => next } as unknown as Range;
        overlayer.add("a", range, Overlayer.highlight, { color: "yellow" });
        overlayer.add("b", fakeRange([{ left: 10, top: 10, right: 30, bottom: 30 }, { left: 15, top: 15, right: 25, bottom: 25 }]), Overlayer.highlight, {});
        overlayer.add("foliate-search:/1/1", fakeRange([{ left: 0, top: 0, right: 100, bottom: 100 }]), Overlayer.outline, {});
        expect(keys(overlayer, [{ x: 16, y: 16 }], 0).sort()).toEqual(["a", "b"]);
        next = [{ left: 80, top: 80, right: 90, bottom: 90 }];
        overlayer.redraw();
        expect(keys(overlayer, [{ x: 16, y: 16 }], 0)).toEqual(["b"]);
        expect(keys(overlayer, [{ x: 85, y: 85 }], 0)).toEqual(["a"]);
    });

    it("update replaces one payload element in place without re-reading rects or redrawing siblings", () => {
        const overlayer = makeOverlayer();
        const rectsA = [{ left: 0, top: 0, right: 20, bottom: 20 }];
        const rectsB = [{ left: 10, top: 0, right: 30, bottom: 20 }];
        let readsA = 0;
        const rangeA = { getClientRects: () => { readsA += 1; return rectsA; } } as unknown as Range;
        overlayer.add("a", rangeA, Overlayer.highlight, { color: "yellow" });
        overlayer.add("b", fakeRange(rectsB), Overlayer.highlight, { color: "green" });
        const drawCalls: string[] = [];
        const draw = (_rects: unknown, options: { color: string }) => {
            drawCalls.push(options.color);
            const el = document.createElementNS("http://www.w3.org/2000/svg", "g");
            el.setAttribute("fill", options.color);
            return el;
        };
        const before = Array.from(overlayer.element.children).findIndex((el) => el.getAttribute("fill") === "yellow");
        overlayer.update("a", draw, { color: "red" });
        expect(drawCalls).toEqual(["red"]);
        expect(readsA).toBe(1);
        expect(Array.from(overlayer.element.children).findIndex((el) => el.getAttribute("fill") === "red")).toBe(before);
        expect(keys(overlayer, [{ x: 15, y: 10 }], 0).length).toBeGreaterThan(0);
        overlayer.redraw();
        expect(Array.from(overlayer.element.children).filter((el) => el.getAttribute("fill") === "red")).toHaveLength(1);
        expect(Array.from(overlayer.element.children).some((el) => el.getAttribute("fill") === "yellow")).toBe(false);
    });

    it("same-key add replaces in place while a new key still appends, and missing/search update is a no-op", () => {
        const overlayer = makeOverlayer();
        const drawWith = (color: string) => () => {
            const el = document.createElementNS("http://www.w3.org/2000/svg", "g");
            el.setAttribute("fill", color);
            return el;
        };
        overlayer.add("a", fakeRange([{ left: 0, top: 0, right: 10, bottom: 10 }]), drawWith("yellow"), {});
        overlayer.add("b", fakeRange([{ left: 0, top: 0, right: 10, bottom: 10 }]), drawWith("green"), {});
        overlayer.add("a", fakeRange([{ left: 0, top: 0, right: 10, bottom: 10 }]), drawWith("red"), {});
        const order = Array.from(overlayer.element.children)
            .filter((el) => el.tagName.toLowerCase() === "g" && el.getAttribute("data-highlight") === null)
            .map((el) => el.getAttribute("fill"));
        expect(order).toEqual(["red", "green"]);
        const count = overlayer.element.children.length;
        overlayer.update("missing", drawWith("blue"), {});
        overlayer.add("foliate-search:/1/1", fakeRange([{ left: 0, top: 0, right: 100, bottom: 100 }]), Overlayer.outline, {});
        overlayer.update("foliate-search:/1/1", drawWith("blue"), {});
        expect(overlayer.element.children.length).toBe(count + 1);
    });

    it("remove drops only its key and tolerates detached elements; update and redraw fall back safely", () => {
        const overlayer = makeOverlayer();
        const drawWith = (color: string) => () => {
            const el = document.createElementNS("http://www.w3.org/2000/svg", "g");
            el.setAttribute("fill", color);
            return el;
        };
        overlayer.add("a", fakeRange([{ left: 0, top: 0, right: 10, bottom: 10 }]), drawWith("yellow"), {});
        overlayer.add("b", fakeRange([{ left: 0, top: 0, right: 10, bottom: 10 }]), drawWith("green"), {});
        const a = overlayer.element.querySelector('[fill="yellow"]')!;
        a.remove();
        expect(() => overlayer.update("a", drawWith("red"), {})).not.toThrow();
        expect(overlayer.element.querySelector('[fill="red"]')).not.toBeNull();
        overwriteDetached("b", overlayer);
        expect(() => overlayer.remove("b")).not.toThrow();
        expect(keys(overlayer, [{ x: 5, y: 5 }, { x: 0, y: 0 }], 0)).toEqual(["a"]);
        overlayer.redraw();
        expect(keys(overlayer, [{ x: 5, y: 5 }], 0)).toEqual(["a"]);
    });

    function overwriteDetached(key: string, overlayer: InkOverlayer) {
        const element = overlayer.element.querySelector(`[fill="green"]`);
        element?.remove();
        const drawWith = (color: string) => () => {
            const el = document.createElementNS("http://www.w3.org/2000/svg", "g");
            el.setAttribute("fill", color);
            return el;
        };
        // A detached entry is still in the map; redraw must reinsert it without throwing.
        expect(key).toBe("b");
        expect(() => overlayer.redraw()).not.toThrow();
        expect(overlayer.element.querySelector('[fill="green"]')).not.toBeNull();
        overlayer.update(key, drawWith("purple"), {});
        expect(overlayer.element.querySelector('[fill="purple"]')).not.toBeNull();
    }
});
```

`tests/foliate-ink-overlay.test.ts` needs the new methods on its `InkOverlayer` type guard. Add `hitTestPath?: (points: Array<{ x: number; y: number }>, padding?: number) => string[]; update?: (key: string, draw: (...args: any[]) => Element, options?: any) => void;` to the local `InkOverlayer` type in that file.

Run:

```powershell
pnpm test tests/foliate-ink-overlay.test.ts
```

Expected: fail because `hitTestPath`/`update` are missing.

- [ ] **Step 1.2: Implement `Overlayer.hitTestPath`, `update`, detached-safe `remove`/`redraw`, and in-place same-key `add`**

At the top of `src/features/reader/foliate-js-runtime/overlayer.js`, immediately after `SEARCH_PREFIX`, add these module helpers:

```js
const isSearchKey = key => typeof key === 'string' && key.startsWith(SEARCH_PREFIX)

const isValidPoint = point =>
    point !== null
    && typeof point === 'object'
    && typeof point.x === 'number'
    && Number.isFinite(point.x)
    && typeof point.y === 'number'
    && Number.isFinite(point.y)

const isValidRect = rect =>
    rect !== null
    && typeof rect === 'object'
    && Number.isFinite(rect.left)
    && Number.isFinite(rect.top)
    && Number.isFinite(rect.right)
    && Number.isFinite(rect.bottom)
    && rect.right > rect.left
    && rect.bottom > rect.top

const segmentHitsClosedRect = (a, b, left, top, right, bottom) => {
    const dx = b.x - a.x
    const dy = b.y - a.y
    let t0 = 0
    let t1 = 1
    const clip = (origin, delta, min, max) => {
        if (delta === 0) return origin >= min && origin <= max
        let near = (min - origin) / delta
        let far = (max - origin) / delta
        if (near > far) [near, far] = [far, near]
        t0 = Math.max(t0, near)
        t1 = Math.min(t1, far)
        return t0 <= t1
    }
    return clip(a.x, dx, left, right) && clip(a.y, dy, top, bottom)
}

const pathHitsRect = (runs, rect, padding) => {
    const left = rect.left - padding
    const top = rect.top - padding
    const right = rect.right + padding
    const bottom = rect.bottom + padding
    for (const run of runs) {
        if (run.length === 1) {
            const { x, y } = run[0]
            if (left <= x && x <= right && top <= y && y <= bottom) return true
            continue
        }
        for (let i = 1; i < run.length; i++) {
            if (segmentHitsClosedRect(run[i - 1], run[i], left, top, right, bottom)) return true
        }
    }
    return false
}
```

Replace `add`, `remove`, and `redraw` and insert `update`/`hitTestPath`/`#replaceRangeElement`:

```js
    add(key, range, draw, options) {
        const existing = this.#map.get(key)
        if (existing && !isSearchKey(key)) {
            if (typeof range === 'function') range = range(this.#svg.getRootNode())
            const rects = range.getClientRects()
            const element = draw(rects, options)
            this.#replaceRangeElement(existing, key, element)
            this.#map.set(key, { range, draw, options, element, rects })
            return
        }
        if (existing) this.remove(key)
        if (typeof range === 'function') range = range(this.#svg.getRootNode())
        const rects = range.getClientRects()
        const element = draw(rects, options)
        this.#insertRangeElement(key, element)
        this.#map.set(key, { range, draw, options, element, rects })
    }
    #replaceRangeElement(entry, key, element) {
        if (entry.element && entry.element.parentNode === this.#svg) {
            this.#svg.replaceChild(element, entry.element)
        } else {
            this.#insertRangeElement(key, element)
        }
    }
    update(key, draw, options) {
        const entry = this.#map.get(key)
        if (!entry || isSearchKey(key)) return
        const element = draw(entry.rects, options)
        this.#replaceRangeElement(entry, key, element)
        entry.draw = draw
        entry.options = options
        entry.element = element
    }
    remove(key) {
        const entry = this.#map.get(key)
        if (!entry) return
        if (entry.element && entry.element.parentNode === this.#svg) {
            this.#svg.removeChild(entry.element)
        }
        this.#map.delete(key)
    }
```

In `redraw`, replace `this.#svg.removeChild(element)` with:

```js
            if (element && element.parentNode === this.#svg) {
                this.#svg.removeChild(element)
            }
```

Insert after `hitTest(point)`:

```js
    hitTestPath(points, padding) {
        if (!Array.isArray(points)) return []
        const pad = typeof padding === 'number' && Number.isFinite(padding) && padding > 0
            ? padding
            : 0
        const runs = []
        let run = []
        for (const point of points) {
            if (isValidPoint(point)) {
                run.push(point)
            } else if (run.length > 0) {
                runs.push(run)
                run = []
            }
        }
        if (run.length > 0) runs.push(run)
        if (runs.length === 0) return []

        const hits = []
        const seen = new Set()
        const entries = Array.from(this.#map.entries())
        for (let i = entries.length - 1; i >= 0; i--) {
            const [key, entry] = entries[i]
            if (isSearchKey(key) || seen.has(key)) continue
            const rects = Array.isArray(entry.rects)
                ? entry.rects
                : entry.rects ? Array.from(entry.rects) : []
            for (const rect of rects) {
                if (!isValidRect(rect)) continue
                if (!pathHitsRect(runs, rect, pad)) continue
                seen.add(key)
                hits.push(key)
                break
            }
        }
        return hits
    }
```

Run:

```powershell
pnpm test tests/foliate-ink-overlay.test.ts
pnpm typecheck
```

Expected: both pass.

Commit:

```powershell
git add src/features/reader/foliate-js-runtime/overlayer.js tests/foliate-ink-overlay.test.ts
git commit -s -m "feat(reader): add reflow overlay path hit testing and in-place updates" -m "Co-Authored-By: deepseek-v4.1-flash-1214 <noreply@opencode.ai>"
```

- [ ] **Step 1.3: Refresh the runtime patch and verify (task 1.2)**

Run:

```powershell
bash scripts/sync-foliate-js.sh --refresh-patches
pnpm foliate:check
Select-String -Path scripts/patches/overlayer-js-runtime.patch -Pattern "hitTestPath|update\\(key" | ForEach-Object { $_.Line }
git diff -- scripts/patches/overlayer-js-runtime.patch
```

Expected: `pnpm foliate:check` exits 0; the patch contains both `hitTestPath` and synchronous `update`; no unrelated runtime drift. If the refresh tool modifies other patch files, inspect and restore unrelated ones before committing.

Commit:

```powershell
git add scripts/patches/overlayer-js-runtime.patch
git commit -s -m "chore(reader): refresh foliate overlayer runtime patch" -m "Co-Authored-By: deepseek-v4.1-flash-1214 <noreply@opencode.ai>"
```

---

## Task 2: Engine text-annotation epochs, guarded draws, shared removal core, and Eraser wiring (tasks 2.1–2.2)

**Files:**
- Modify: `src/features/reader/engines/reflow-input-bridge.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`
- Modify: `tests/reflow-input-engine.test.tsx`
- Modify: `tests/ink-browser.test.tsx`
- Modify: `tests/foliate-annotation-sections.test.ts`
- Modify: `tests/foliate-ink-render.test.ts`
- Modify: `tests/ink-surface-filtering.test.ts`

- [ ] **Step 2.1: Extend the bridge/overlayer contract and engine host type**

In `src/features/reader/engines/reflow-input-bridge.ts`, replace `ReflowOverlayerLike` with:

```ts
export interface ReflowOverlayerLike {
    element?: Element | null;
    hitTest?: (point: ReflowPoint) => [string, Range] | [];
    hitTestPath?: (points: ReflowPoint[], padding?: number) => string[];
    remove?: (key: string) => void;
    redraw?: () => void;
    add?: (key: string, range: Range, draw: (...args: any[]) => Element, options?: any) => void;
    update?: (key: string, draw: (...args: any[]) => Element, options?: any) => void;
}
```

In `tests/reflow-input-engine.test.tsx`, extend `makeOverlayerMock()` (around line 73) with:

```ts
    hitTestPath: vi.fn((_points: Array<{ x: number; y: number }>, _padding?: number) => [] as string[]),
    remove: vi.fn((_key: string) => {}),
    redraw: vi.fn(() => {}),
    add: vi.fn((_key: string, _range: Range, _draw: (...args: any[]) => Element, _options?: any) => {}),
    update: vi.fn((_key: string, _draw: (...args: any[]) => Element, _options?: any) => {}),
```

Add `eraseReflowHighlights?: (input: { doc: Document; sectionIndex: number; points: Array<{ x: number; y: number }> }) => Annotation[];` to `FoliateInkInteractionHost` in `src/features/reader/engines/foliate-ink-interaction.ts`, add `onHighlightRemove?: (removed: Annotation[]) => void;` to `FoliateInkDrawingOptions`, and add `private onHighlightRemove: ((removed: Annotation[]) => void) | null = null;` to `FoliateInkInteractionController`. In `configure`, after the `onRemove` assignment, add:

```ts
        if (options.onHighlightRemove !== undefined) {
            this.onHighlightRemove = options.onHighlightRemove;
        }
```

In `FoliateEngine`'s constructor, add `eraseReflowHighlights: (input) => this.eraseReflowHighlights(input),` to the `FoliateInkInteractionController` host object. In `setInkDrawing(options)`, pass `options.onHighlightRemove` through naturally because `configure(options)` reads it.

Run:

```powershell
pnpm typecheck
pnpm test tests/reflow-input-engine.test.tsx
```

Expected: typecheck/test compile after the engine method is added in Step 2.2; do not commit yet.

- [ ] **Step 2.2: Add engine fields, epoch/token helpers, and guarded draw helpers**

Add these fields next to the existing `annotations`, `annotationLocations`, and `annotationSectionCache` fields near line 236 of `src/features/reader/engines/foliate-engine.ts`:

```ts
    private textAnnotationEpoch = 0;
    private textAnnotationErasedIds = new Set<string>();
    private textAnnotationNextToken = 1;
    private textAnnotationWriteTokens = new Map<string, number>();
    private textAnnotationNavigateTokens = new Map<string, number>();
    private textAnnotationSectionTokens = new Map<number, number>();
    private textAnnotationPayloadOwners = new Map<string, string>();
```

Add these helper methods immediately before `private setupEventListeners()` (or next to the existing annotation methods):

```ts
    private nextTextAnnotationToken(): number {
        const token = this.textAnnotationNextToken;
        this.textAnnotationNextToken += 1;
        return token;
    }

    private bumpTextAnnotationWriteToken(id: string): number {
        const token = this.nextTextAnnotationToken();
        this.textAnnotationWriteTokens.set(id, token);
        return token;
    }

    private bumpTextAnnotationNavigationToken(id: string): number {
        const token = this.nextTextAnnotationToken();
        this.textAnnotationNavigateTokens.set(id, token);
        return token;
    }

    private liveTextAnnotationsAtLocation(location: string): Annotation[] {
        const matches: Annotation[] = [];
        for (const annotation of this.annotations.values()) {
            if (annotation.location === location && isTextAnnotation(annotation)) {
                matches.push(annotation);
            }
        }
        return matches;
    }

    private deterministicLastTextAnnotationAt(location: string): Annotation | null {
        const matches = this.liveTextAnnotationsAtLocation(location);
        return matches.length > 0 ? matches[matches.length - 1] : null;
    }

    private isLiveTextAnnotationId(id: string): boolean {
        if (this.textAnnotationErasedIds.has(id)) return false;
        const annotation = this.annotations.get(id);
        return Boolean(annotation && isTextAnnotation(annotation));
    }

    private isCurrentTextWrite(id: string, generation: number, writeToken: number): boolean {
        if (generation !== this.textAnnotationEpoch) return false;
        if (this.textAnnotationErasedIds.has(id)) return false;
        if (this.textAnnotationWriteTokens.get(id) !== writeToken) return false;
        const annotation = this.annotations.get(id);
        return Boolean(annotation && isTextAnnotation(annotation));
    }

    private textAnnotationDrawOptions(annotation: Annotation): { color: string; selectedText?: string } {
        return {
            color: this.getHighlightColor(annotation.color || 'yellow'),
            selectedText: annotation.selectedText,
        };
    }

    private removeTextAnnotationOverlayKeyEverywhere(key: string, keep?: { doc?: Document | null; index?: number | null }): void {
        if (!key || key.startsWith('foliate-search:')) return;
        const contents = this.view?.renderer?.getContents?.() || [];
        for (const content of contents) {
            if (keep && content.doc === keep.doc && content.index === keep.index) continue;
            const overlayer = content?.overlayer;
            if (overlayer && typeof overlayer.remove === 'function') {
                try { overlayer.remove(key); } catch { /* detached overlayer */ }
            }
        }
        const bridgeLayer = this.reflowInputBridge.getLayer();
        if (bridgeLayer && (!keep || bridgeLayer.doc !== keep.doc || bridgeLayer.index !== keep.index)) {
            const overlayer = bridgeLayer.overlayer;
            if (overlayer && typeof overlayer.remove === 'function') {
                try { overlayer.remove(key); } catch { /* detached layer */ }
            }
        }
    }

    private restoreTextAnnotationPayload(location: string, sibling: Annotation): void {
        const draw = (_rects: any, options: any) => Overlayer.highlight(_rects, options);
        const options = this.textAnnotationDrawOptions(sibling);
        const contents = this.view?.renderer?.getContents?.() || [];
        const targets = [...contents.map((content: any) => content?.overlayer)];
        const bridgeLayer = this.reflowInputBridge.getLayer();
        if (bridgeLayer?.overlayer) targets.push(bridgeLayer.overlayer);
        for (const overlayer of targets) {
            if (!overlayer || typeof overlayer.update !== 'function') continue;
            try { overlayer.update(location, draw, options); } catch { /* detached/absent key */ }
        }
        this.textAnnotationPayloadOwners.set(location, sibling.id);
        this.annotationLocations.set(location, sibling);
    }

    private repairTextAnnotationLocationIndex(location: string, removedId: string | null): void {
        if (!location) return;
        const sibling = this.deterministicLastTextAnnotationAt(location);
        if (!sibling) {
            this.annotationLocations.delete(location);
            this.annotationSectionCache.delete(location);
            this.textAnnotationPayloadOwners.delete(location);
            this.removeTextAnnotationOverlayKeyEverywhere(location);
            return;
        }
        const indexed = this.annotationLocations.get(location);
        const indexedLive = indexed && indexed.id !== removedId
            && indexed.location === location && isTextAnnotation(indexed)
            && this.annotations.get(indexed.id) === indexed;
        if (!indexedLive) this.annotationLocations.set(location, sibling);
        if (this.textAnnotationPayloadOwners.get(location) === removedId) {
            this.restoreTextAnnotationPayload(location, sibling);
        }
    }

    private attachTextAnnotationToLocation(id: string, location: string): void {
        const annotation = this.annotations.get(id);
        if (!annotation || !isTextAnnotation(annotation) || annotation.location !== location) return;
        const sibling = this.deterministicLastTextAnnotationAt(location);
        this.annotationLocations.set(location, sibling ?? annotation);
    }

    private removeTextAnnotationCore(id: string): Annotation | null {
        const target = this.annotations.get(id) ?? null;
        this.textAnnotationErasedIds.add(id);
        this.textAnnotationWriteTokens.delete(id);
        this.textAnnotationNavigateTokens.delete(id);
        if (!target || !isTextAnnotation(target)) {
            for (const [location, indexed] of Array.from(this.annotationLocations.entries())) {
                if (indexed.id === id) this.repairTextAnnotationLocationIndex(location, id);
            }
            return null;
        }
        const location = target.location;
        this.annotations.delete(id);
        if (location) this.repairTextAnnotationLocationIndex(location, id);
        return target;
    }

    private resetTextAnnotationEpoch(): number {
        const keys = new Set<string>();
        for (const annotation of this.annotations.values()) {
            if (annotation.location) keys.add(annotation.location);
        }
        for (const location of this.annotationLocations.keys()) keys.add(location);
        const contents = this.view?.renderer?.getContents?.() || [];
        if (contents.length > 0) {
            for (const key of keys) this.removeTextAnnotationOverlayKeyEverywhere(key);
        }
        const generation = this.textAnnotationEpoch + 1;
        this.textAnnotationEpoch = generation;
        this.textAnnotationErasedIds.clear();
        this.textAnnotationWriteTokens.clear();
        this.textAnnotationNavigateTokens.clear();
        this.textAnnotationSectionTokens.clear();
        this.annotations.clear();
        this.annotationLocations.clear();
        this.annotationSectionCache.clear();
        this.textAnnotationPayloadOwners.clear();
        this.populatedOverlayers = new WeakSet();
        return generation;
    }
```

Add `isValidTextAnnotationAnchor` and `resolveTextAnnotationRange` helpers plus `drawTextAnnotationGuarded`:

```ts
    private isValidTextAnnotationAnchor(value: unknown): value is Range {
        if (!value || typeof value !== 'object') return false;
        const candidate = value as { getClientRects?: unknown; collapsed?: unknown };
        return typeof candidate.getClientRects === 'function' && candidate.collapsed !== true;
    }

    private async resolveTextAnnotationRange(
        doc: Document,
        annotation: Annotation,
        anchor: unknown,
    ): Promise<Range | null> {
        if (typeof anchor === 'function') {
            try {
                const candidate = await (anchor as (document: Document) => unknown)(doc);
                if (this.isValidTextAnnotationAnchor(candidate)) return candidate;
            } catch { /* fall through to text fallback */ }
        } else if (this.isValidTextAnnotationAnchor(anchor)) {
            return anchor;
        }
        if (annotation.selectedText) {
            try {
                const fallback = this.findRangeByText(doc, annotation.selectedText);
                if (this.isValidTextAnnotationAnchor(fallback)) return fallback;
            } catch { /* quiet skip */ }
        }
        return null;
    }

    private async drawTextAnnotationGuarded(
        id: string,
        generation: number,
        writeToken: number,
    ): Promise<boolean> {
        if (!this.isCurrentTextWrite(id, generation, writeToken)) return false;
        let resolved: any;
        try {
            const current = this.annotations.get(id);
            if (!current || !isTextAnnotation(current) || !current.location) return false;
            resolved = await this.view?.resolveNavigation?.(current.location);
        } catch {
            return false;
        }
        if (!this.isCurrentTextWrite(id, generation, writeToken)) return false;
        if (!resolved || typeof resolved.index !== 'number' || !Number.isInteger(resolved.index) || resolved.index < 0) {
            return false;
        }
        const content = (this.view?.renderer?.getContents?.() || []).find((entry: any) => entry?.index === resolved.index);
        const doc = content?.doc as Document | undefined;
        const overlayer = content?.overlayer;
        if (!doc || !overlayer || typeof overlayer.add !== 'function') return false;
        const live = this.annotations.get(id);
        if (!live || !isTextAnnotation(live) || !live.location) return false;
        const range = await this.resolveTextAnnotationRange(doc, live, resolved.anchor);
        if (!range) return false;
        if (!this.isCurrentTextWrite(id, generation, writeToken)) return false;
        if (live.location !== this.annotations.get(id)?.location) return false;
        try {
            overlayer.add(live.location, range, Overlayer.highlight, this.textAnnotationDrawOptions(live));
            this.textAnnotationPayloadOwners.set(live.location, live.id);
            return true;
        } catch {
            return false;
        }
    }
```

Run typecheck once the remaining methods are replaced in Step 2.3.

- [ ] **Step 2.3: Wire epoch resets at open/load/destroy and replace guarded draw/write/remove/navigation methods**

In `open()`, insert `this.resetTextAnnotationEpoch();` as the first statement before any `await`. In `destroy()`, insert `this.resetTextAnnotationEpoch();` immediately after the two initial `clearReflowCursorIdleTimer()/cancelReflowHoverFrame()` calls, before any pointer/router/view/overlay teardown and before `this.view = null`. Do not touch ink state in the reset.

In `setupEventListeners`, remove the entire `draw-annotation` listener block (the `this.view.addEventListener('draw-annotation', ...)` block), leaving `show-annotation` wired.

Replace `handleShowAnnotation` candidate lookup with live-only validation before exact-location scan and preserve `startsWith` only as final fallback:

```ts
    private handleShowAnnotation(detail: { value: string; range: Range; index?: number }): void {
        const { value, range, index } = detail ?? ({} as { value: string; range: Range; index?: number });
        const sectionIndex = typeof index === "number" && index >= 0 ? index : 0;

        const indexed = value ? this.annotationLocations.get(value) : undefined;
        let annotation = indexed
            && indexed.location === value
            && isTextAnnotation(indexed)
            && this.annotations.get(indexed.id) === indexed
            ? indexed
            : undefined;
        if (!annotation && value) {
            annotation = this.liveTextAnnotationsAtLocation(value)
                .slice()
                .pop() ?? undefined;
            if (annotation) this.annotationLocations.set(value, annotation);
        }
        if (!annotation && value) {
            annotation = Array.from(this.annotations.values())
                .find(a => isTextAnnotation(a) && a.location && value.startsWith(a.location));
        }
        if (!annotation || !this.options.onHighlightActivated) return;
        const points = range && typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
        const target = annotation;
        this.options.onHighlightActivated({
            cfi: target.location,
            sectionIndex,
            text: target.selectedText || '',
            position: points ? {
                x: points.left + points.width / 2,
                y: points.top,
                height: Math.max(points.height, 24),
            } : { x: 0, y: 0 },
            annotationId: target.id,
            anchor: range,
            frameOrigin: { left: 0, top: 0 },
            viewScale: this.getViewScale(),
        });
    }
```

Replace `addHighlight`, `addAnnotation`, `removeHighlight`, and `removeAnnotation` with:

```ts
    async addHighlight(cfi: string, text: string, color: HighlightColor, bookId?: string): Promise<Annotation | null> {
        const annotation: Annotation = {
            id: crypto.randomUUID(),
            bookId: bookId || '',
            type: 'highlight',
            location: cfi,
            selectedText: text,
            color,
            createdAt: new Date(),
        };
        const generation = this.textAnnotationEpoch;
        this.annotations.set(annotation.id, annotation);
        if (cfi) this.attachTextAnnotationToLocation(annotation.id, cfi);
        const writeToken = this.bumpTextAnnotationWriteToken(annotation.id);
        await this.drawTextAnnotationGuarded(annotation.id, generation, writeToken);
        if (!this.isCurrentTextWrite(annotation.id, generation, writeToken)) {
            return this.textAnnotationErasedIds.has(annotation.id)
                || generation !== this.textAnnotationEpoch
                ? null
                : this.annotations.get(annotation.id) ?? null;
        }
        return this.annotations.get(annotation.id) ?? annotation;
    }

    async addAnnotation(annotation: Annotation): Promise<void> {
        if (!annotation || !isTextAnnotation(annotation)) return;
        const generation = this.textAnnotationEpoch;
        const id = annotation.id;
        const previous = this.annotations.get(id);
        const previousLocation = previous && isTextAnnotation(previous) ? previous.location : '';
        const nextLocation = annotation.location || '';
        if (previous && previousLocation && previousLocation !== nextLocation) {
            this.annotations.delete(id);
            this.repairTextAnnotationLocationIndex(previousLocation, id);
        }
        this.annotations.set(id, annotation);
        if (nextLocation) this.attachTextAnnotationToLocation(id, nextLocation);
        const writeToken = this.bumpTextAnnotationWriteToken(id);
        await this.drawTextAnnotationGuarded(id, generation, writeToken);
    }

    async removeHighlight(id: string): Promise<void> {
        this.removeTextAnnotationCore(id);
    }

    async removeAnnotation(id: string): Promise<void> {
        this.removeTextAnnotationCore(id);
    }
```

Replace `renderAnnotationsForSection`, `selfHealAnnotation`, `loadAnnotations`, and `goToAnnotation` with guarded versions. Keep all existing section-resolution and fallback behavior, but add the exact guards:

```ts
    async renderAnnotationsForSection(sectionIndex: number, force = false, generation = this.textAnnotationEpoch): Promise<void> {
        if (generation !== this.textAnnotationEpoch) return;
        if (!this.view || !this.book || sectionIndex < 0) return;
        const contents = this.view.renderer?.getContents?.() || [];
        const content = contents.find((c: any) => c.index === sectionIndex);
        if (!content) {
            if (this.isComicInkContext()) this.renderInkForSection(sectionIndex, force);
            return;
        }
        this.renderInkForSection(sectionIndex, force);
        const overlayer = content.overlayer;
        if (!overlayer) return;
        if (generation !== this.textAnnotationEpoch) return;
        if (!force && this.populatedOverlayers.has(overlayer)) return;
        const sectionToken = this.nextTextAnnotationToken();
        this.textAnnotationSectionTokens.set(sectionIndex, sectionToken);
        this.populatedOverlayers.add(overlayer);
        const docText = content?.doc?.body?.textContent || '';
        const sectionCurrent = () => generation === this.textAnnotationEpoch
            && this.textAnnotationSectionTokens.get(sectionIndex) === sectionToken;

        for (const snapshot of Array.from(this.annotations.values())) {
            if (!sectionCurrent()) return;
            const id = snapshot.id;
            if (!this.isLiveTextAnnotationId(id)) continue;
            const writeToken = this.bumpTextAnnotationWriteToken(id);
            if (!this.isCurrentTextWrite(id, generation, writeToken)) continue;
            const annotation = this.annotations.get(id);
            if (!annotation || !isTextAnnotation(annotation) || !annotation.location) continue;
            let index = this.annotationSectionIndex(annotation.location);
            if (index !== sectionIndex && annotation.selectedText && docText && content?.doc) {
                const snippet = annotation.selectedText.trim().slice(0, 30);
                if (snippet && docText.includes(snippet)) {
                    const range = this.findRangeByText(content.doc, annotation.selectedText);
                    if (range && this.isCurrentTextWrite(id, generation, writeToken) && sectionCurrent()) {
                        let newCfi: string | null = null;
                        try { newCfi = this.view.getCFI?.(sectionIndex, range) ?? null; } catch { newCfi = null; }
                        if (newCfi && this.selfHealAnnotation(id, newCfi, generation, writeToken)) {
                            if (!this.isCurrentTextWrite(id, generation, writeToken) || !sectionCurrent()) return;
                            index = sectionIndex;
                        }
                    }
                }
            }
            if (index !== null && index !== sectionIndex) continue;
            if (!this.isCurrentTextWrite(id, generation, writeToken) || !sectionCurrent()) continue;
            await this.drawTextAnnotationGuarded(id, generation, writeToken);
            if (!sectionCurrent()) return;
        }
    }

    private selfHealAnnotation(id: string, newCfi: string, generation = this.textAnnotationEpoch, expectedWriteToken?: number): boolean {
        if (!newCfi || generation !== this.textAnnotationEpoch) return false;
        if (expectedWriteToken !== undefined) {
            if (!this.isCurrentTextWrite(id, generation, expectedWriteToken)) return false;
        } else if (!this.isLiveTextAnnotationId(id)) return false;
        const live = this.annotations.get(id);
        if (!live || !isTextAnnotation(live) || live.location === newCfi) return false;
        const oldLocation = live.location;
        const token = this.bumpTextAnnotationWriteToken(id);
        this.annotations.delete(id);
        if (oldLocation) this.repairTextAnnotationLocationIndex(oldLocation, id);
        const moved: Annotation = { ...live, location: newCfi };
        this.annotations.set(id, moved);
        this.annotationLocations.set(newCfi, moved);
        const newSecIndex = this.annotationSectionIndex(newCfi);
        if (typeof newSecIndex === 'number') this.annotationSectionCache.set(newCfi, newSecIndex);
        try {
            useLibraryStore.getState().updateAnnotation(id, { location: newCfi });
        } catch (e) {
            console.warn('[foliate] store updateAnnotation failed during self-heal', e);
        }
        if (generation === this.textAnnotationEpoch && !this.isCurrentTextWrite(id, generation, token)) return false;
        return true;
    }

    async loadAnnotations(annotations: Annotation[]): Promise<void> {
        const generation = this.resetTextAnnotationEpoch();
        if (!this.view || !this.book) return;
        this.inkRenderer.loadInkAnnotations(annotations);
        const textAnnotations = annotations.filter((a) => a.location && isTextAnnotation(a));
        for (const annotation of textAnnotations) {
            if (generation !== this.textAnnotationEpoch) return;
            this.annotations.set(annotation.id, annotation);
        }
        for (const annotation of textAnnotations) {
            if (annotation.location) this.attachTextAnnotationToLocation(annotation.id, annotation.location);
        }
        const contents = this.view.renderer?.getContents?.() || [];
        for (const content of contents) {
            if (generation !== this.textAnnotationEpoch) return;
            if (typeof content.index === 'number') {
                await this.renderAnnotationsForSection(content.index, true, generation);
                if (generation !== this.textAnnotationEpoch) return;
                content.overlayer?.redraw?.();
                if (generation !== this.textAnnotationEpoch) return;
            }
        }
        if (this.isComicInkContext()) {
            if (generation !== this.textAnnotationEpoch) return;
            this.attachComicRendererEvents();
            this.inkInteraction.syncLoadedDocuments();
            this.refreshLoadedInkSections(false);
        }
    }

    async goToAnnotation(annotation: Annotation): Promise<void> {
        if (!this.view || !annotation) return;
        const id = annotation.id;
        const generation = this.textAnnotationEpoch;
        const navToken = this.bumpTextAnnotationNavigationToken(id);
        const navigationCurrent = () => generation === this.textAnnotationEpoch
            && this.textAnnotationNavigateTokens.get(id) === navToken;
        const isText = isTextAnnotation(annotation) && Boolean(annotation.location);
        if (!isText) {
            if (!navigationCurrent()) return;
            if (annotation.location) {
                try {
                    const resolved = await this.view.resolveNavigation?.(annotation.location);
                    if (!navigationCurrent()) return;
                    if (resolved && typeof resolved.index === 'number') {
                        await this.goTo(annotation.location);
                    }
                } catch { /* non-text navigation best effort */ }
            }
            if (!navigationCurrent()) return;
            const currentLocation = annotation.location;
            if (currentLocation) {
                try {
                    const resolved = await this.view.resolveNavigation?.(currentLocation);
                    if (!navigationCurrent()) return;
                    const sectionIndex = resolved?.index;
                    if (typeof sectionIndex === 'number') {
                        await this.renderAnnotationsForSection(sectionIndex, true, generation);
                        if (!navigationCurrent()) return;
                        const content = (this.view.renderer?.getContents?.() || []).find((c: any) => c.index === sectionIndex);
                        content?.overlayer?.redraw?.();
                    }
                } catch { /* ignore */ }
            }
            return;
        }
        if (this.textAnnotationErasedIds.has(id) || !annotation.location) return;
        if (!this.annotations.has(id)) {
            this.annotations.set(id, annotation);
            const seeded = this.bumpTextAnnotationWriteToken(id);
            await this.drawTextAnnotationGuarded(id, generation, seeded);
            if (!navigationCurrent()) return;
        }
        if (!this.isLiveTextAnnotationId(id)) return;
        let navSucceeded = false;
        if (annotation.location) {
            try {
                const resolved = await this.view.resolveNavigation?.(annotation.location);
                if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
                if (resolved && typeof resolved.index === 'number') {
                    await this.goTo(annotation.location);
                    if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
                    const content = (this.view.renderer?.getContents?.() || []).find((c: any) => c.index === resolved.index);
                    const live = this.annotations.get(id);
                    if (live && live.selectedText && content?.doc) {
                        const range = this.findRangeByText(content.doc, live.selectedText);
                        if (range) {
                            navSucceeded = true;
                            const el = range.startContainer.parentElement;
                            if (el && typeof el.scrollIntoView === 'function') {
                                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }
                            const cleanCfi = this.view.getCFI?.(resolved.index, range);
                            if (cleanCfi && cleanCfi !== live.location) {
                                this.selfHealAnnotation(id, cleanCfi, generation);
                            }
                            if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
                        }
                    } else if (live && !live.selectedText) {
                        navSucceeded = true;
                    }
                }
            } catch {
                navSucceeded = false;
            }
        }
        if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
        const liveForSearch = this.annotations.get(id);
        if (!navSucceeded && liveForSearch?.selectedText && typeof this.view.search === 'function') {
            const raw = liveForSearch.selectedText.trim();
            const query = raw.length > 50 ? raw.slice(0, 50).trim() : raw;
            if (query) {
                try {
                    const searchIter = this.view.search({
                        query,
                        matchCase: false,
                        matchDiacritics: false,
                        matchWholeWords: false,
                    });
                    for await (const res of searchIter) {
                        if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
                        if (res && typeof res === 'object' && 'cfi' in res && typeof res.cfi === 'string') {
                            await this.goTo(res.cfi);
                            if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
                            this.selfHealAnnotation(id, res.cfi, generation);
                            navSucceeded = true;
                            break;
                        }
                    }
                } catch (e) {
                    console.warn('[foliate] fallback search for highlight failed', e);
                }
            }
        }
        if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
        try {
            const live = this.annotations.get(id);
            const currentCfi = live?.location;
            if (currentCfi) {
                const resolved = await this.view.resolveNavigation?.(currentCfi);
                if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
                const sectionIndex = resolved?.index;
                if (typeof sectionIndex === 'number') {
                    await this.renderAnnotationsForSection(sectionIndex, true, generation);
                    if (!navigationCurrent() || !this.isLiveTextAnnotationId(id)) return;
                    const content = (this.view.renderer?.getContents?.() || []).find((c: any) => c.index === sectionIndex);
                    content?.overlayer?.redraw?.();
                }
            }
        } catch { /* ignore */ }
    }
```

Add `eraseReflowHighlights` immediately before `addHighlight`:

```ts
    public eraseReflowHighlights(input: {
        doc: Document;
        sectionIndex: number;
        points: Array<{ x: number; y: number }>;
    }): Annotation[] {
        const doc = input?.doc;
        const sectionIndex = input?.sectionIndex;
        const points = input?.points;
        if (!doc || !Number.isInteger(sectionIndex) || !Array.isArray(points) || points.length === 0) return [];
        const contents = this.view?.renderer?.getContents?.() || [];
        const matchedContent = contents.find((content: any) => content?.doc === doc && content?.index === sectionIndex);
        const bridgeLayer = this.reflowInputBridge.getLayer();
        const matchedBridge = bridgeLayer && bridgeLayer.doc === doc && bridgeLayer.index === sectionIndex
            ? bridgeLayer
            : null;
        const overlayer = matchedContent?.overlayer ?? matchedBridge?.overlayer ?? null;
        if (!matchedContent && !matchedBridge) return [];
        if (!overlayer || typeof overlayer.hitTestPath !== 'function') return [];
        const geometry = this.reflowInputBridge.getGeometry();
        const scale = matchedBridge && geometry && Number.isFinite(geometry.scale) && geometry.scale > 0
            ? geometry.scale
            : null;
        const padding = scale !== null
            ? 4 / scale
            : 4 / normalizeViewScale(this.getViewScale());
        let hits: string[] = [];
        try {
            const raw = overlayer.hitTestPath(points, padding);
            hits = Array.isArray(raw)
                ? raw.filter((key): key is string => typeof key === 'string' && !key.startsWith('foliate-search:'))
                : [];
        } catch {
            return [];
        }
        const removed: Annotation[] = [];
        const seen = new Set<string>();
        for (const key of hits) {
            const live = this.liveTextAnnotationsAtLocation(key);
            for (const annotation of live) {
                if (!this.isLiveTextAnnotationId(annotation.id)) continue;
                const removedAnnotation = this.removeTextAnnotationCore(annotation.id);
                if (removedAnnotation && !seen.has(removedAnnotation.id)) {
                    seen.add(removedAnnotation.id);
                    removed.push(removedAnnotation);
                }
            }
        }
        return removed;
    }
```

Run focused engine tests:

```powershell
pnpm typecheck
pnpm test tests/reflow-input-engine.test.tsx tests/foliate-annotation-sections.test.ts tests/foliate-ink-render.test.ts tests/ink-surface-filtering.test.ts
```

Expected: existing tests pass; update mocks that only expose `hitTest` with the new optional bridge methods and add the new eraser-only store-presence test expectations described in Step 2.4. Do not weaken existing assertions.

- [ ] **Step 2.4: Wire the reflow Eraser gesture to the engine highlight remover (task 2.2)**

In `src/features/reader/engines/foliate-ink-interaction.ts`, replace the end of `eraseAlongSegment` so ink and text are both erased, and invoke `onHighlightRemove` once per segment with a deduplicated stably sorted batch:

```ts
        const removedInk: Annotation[] = [];
        for (const annotation of targets) {
            const removed = this.renderer.removeLocalStroke(annotation.id);
            if (!removed) continue;
            removedInk.push(removed);
            try {
                this.onRemove?.(removed);
            } catch (error) {
                if (import.meta.env.DEV) console.warn('[foliate] ink remove callback failed', error);
            }
        }
        let removedHighlights: Annotation[] = [];
        try {
            const points = eraserPoints
                .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
                .map((point) => ({ x: point.x, y: point.y }));
            if (points.length > 0 && typeof this.host.eraseReflowHighlights === 'function') {
                const raw = this.host.eraseReflowHighlights({
                    doc,
                    sectionIndex: gesture.sectionIndex,
                    points,
                });
                const byId = new Map<string, Annotation>();
                for (const annotation of Array.isArray(raw) ? raw : []) {
                    if (annotation && annotation.id) byId.set(annotation.id, annotation);
                }
                removedHighlights = Array.from(byId.values()).sort((a, b) => (
                    a.id < b.id ? -1 : a.id > b.id ? 1 : 0
                ));
            }
        } catch (error) {
            if (import.meta.env.DEV) console.warn('[foliate] highlight erase callback failed', error);
        }
        if (removedHighlights.length > 0) {
            try {
                this.onHighlightRemove?.(removedHighlights);
            } catch (error) {
                if (import.meta.env.DEV) console.warn('[foliate] highlight remove callback failed', error);
            }
        }
```

Keep `eraseComicAlongSegment` untouched (ink-only; never calls `eraseReflowHighlights` or `onHighlightRemove`). Keep pointer capture/cancellation/coalesced-sample behavior; `cancelActiveGesture` never rolls back text erasures.

Add tests to `tests/ink-browser.test.tsx` (update existing "reflowable eraser preserves text highlights" assertions to assert erasure):

1. click erase of a highlight, note, multi-line/overlapping highlights, and mixed ink+highlight drag;
2. zoom tolerance at 4 screen CSS px (`padding = 4 / scale`), and fallback `4 / normalizeViewScale(viewScale)` when geometry is unmatched;
3. coalesced moves deduplicate callback ids and sort them stably;
4. cancellation after one segment keeps the erased highlight deleted, leaves untouched highlights, and records no ink history for text;
5. comic Eraser never calls host highlight remover;
6. RSS synthetic article Eraser erases an RSS highlight and engine reload no longer contains it;
7. stale deferred writes/renders after erasure cause no map/overlay mutation and `removeHighlight` never calls `view.deleteAnnotation`, `redraw()`, `goTo()` fallback, or prefix matching.

Add engine regressions to `tests/reflow-input-engine.test.tsx`/`tests/foliate-annotation-sections.test.ts` for exact `doc`/`sectionIndex` identity, live-map exact-location duplicate sweep, stale `annotationLocations` candidate rejection, shared-key payload owner restoration via `update`, epoch reset on `open`/`loadAnnotations`/`destroy` with loaded overlayers, ink untouched by text epoch reset, early `!view` return without ink reload, and nullable `addHighlight` vs ordinary guard-failure return.

Run:

```powershell
pnpm test tests/reflow-input-engine.test.tsx tests/ink-browser.test.tsx tests/foliate-annotation-sections.test.ts tests/foliate-ink-render.test.ts tests/ink-surface-filtering.test.ts
pnpm typecheck
```

Expected: all pass.

Commit:

```powershell
git add src/features/reader/engines/reflow-input-bridge.ts src/features/reader/engines/foliate-engine.ts src/features/reader/engines/foliate-ink-interaction.ts tests/reflow-input-engine.test.tsx tests/ink-browser.test.tsx tests/foliate-annotation-sections.test.ts tests/foliate-ink-render.test.ts tests/ink-surface-filtering.test.ts
git commit -s -m "feat(reader): erase reflow highlights through the engine removal core" -m "Co-Authored-By: deepseek-v4.1-flash-1214 <noreply@opencode.ai>"
```

---

## Task 3: Reader UI ownership, session-scoped targeting, deletion routing, PDF selection, and docs (tasks 3.1–3.2)

**Files:**
- Add: `src/features/reader/lib/annotation-ui-ownership.ts`
- Modify: `src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts`
- Modify: `src/features/reader/hooks/usePdfTextSelection.ts`
- Modify: `src/features/reader/hooks/useReaderAnnotationController.ts`
- Modify: `src/features/reader/components/highlights/HighlightPopover.tsx`
- Modify: `src/features/reader/components/highlights/NoteEditor.tsx`
- Modify: `src/features/reader/components/ReaderViewport.tsx`
- Modify: `src/features/reader/Reader.tsx`
- Modify: `src/features/reader/components/ReaderAnnotationsPanel.tsx`
- Modify: `src/features/reader/lib/ink-reader.ts`
- Modify: `src/features/reader/components/PDFReader.tsx`
- Modify: `src/features/reader/components/PDFAnnotationLayer.tsx`
- Modify: `src/features/reader/engines/pdf/PdfPageCanvas.tsx`
- Modify: `src/features/reader/engines/pdfjs-engine.tsx`
- Modify: `src/features/reader/engines/foliate-engine.ts`
- Modify: `src/features/reader/hooks/useDocumentReader.ts` (`addHighlight` nullable contract, `removeHighlightCore`)
- Modify: `docs/user/highlights-and-notes.md`, `docs/user/annotate-pdfs.md`, `docs/user/supported-formats.md`
- Modify: `docs/annotations.md`, `docs/reader.md`, `docs/modules.md`, `CHANGELOG.md`
- Verify only: `GLOSSARY.md`, `specs/reader-highlighting/spec.md`
- Add/modify tests: `tests/annotation-ui-ownership.test.ts`, `tests/highlight-popover-sessions.test.tsx`, `tests/note-editor-sessions.test.tsx`, `tests/pdf-text-selection.test.ts`, `tests/reader-ink-wiring.test.tsx`, `tests/reflow-highlight-tool.test.tsx`, `tests/ink-integration.test.tsx`, `tests/reader-ink-live-sync.test.tsx`, `tests/reflow-gesture-runtime.test.tsx`, `tests/reader-viewport-scrollbar.test.tsx`, `tests/reader-annotation-controller.test.tsx`

- [ ] **Step 3.1: Add target slots, operation registrations, and selection-ownership primitives**

Create `src/features/reader/lib/annotation-ui-ownership.ts`:

```ts
import { isTextAnnotation } from "../../../core/lib/ink-annotation";
import type { Annotation, HighlightColor } from "../../../core/types";
import type { ReaderTextSelection } from "./selection-payload";
import type { SelectionIdentity } from "./selection-lifecycle";
import { selectionIdentityKey } from "./selection-lifecycle";

export interface OwnedPdfSelection {
    kind: "pdf";
    docId: string | null;
    range: Range;
    text: string;
}

export interface OwnedReflowSelection {
    kind: "reflow";
    docId: string | null;
    identity: SelectionIdentity;
}

export type OwnedSelection = OwnedPdfSelection | OwnedReflowSelection;

export function createOwnedPdfSelection(docId: string | null, range: Range, text: string): OwnedPdfSelection {
    return { kind: "pdf", docId, range: range.cloneRange(), text };
}

export function createOwnedReflowSelection(docId: string | null, selection: ReaderTextSelection): OwnedReflowSelection {
    return {
        kind: "reflow",
        docId,
        identity: { sectionIndex: selection.sectionIndex, cfi: selection.cfi, text: selection.text.trim() },
    };
}

export function currentPdfRangeMatches(owned: OwnedPdfSelection): boolean {
    if (typeof window === "undefined") return false;
    const current = window.getSelection();
    if (!current || current.isCollapsed || current.rangeCount === 0) return false;
    const range = current.getRangeAt(0);
    return range.startContainer === owned.range.startContainer
        && range.startOffset === owned.range.startOffset
        && range.endContainer === owned.range.endContainer
        && range.endOffset === owned.range.endOffset;
}

/**
 * Clear the DOM selection only while it still belongs to the captured PDF
 * range. A newer PDF selection is never erased by an older close/callback.
 */
export function clearOwnedPdfDomSelection(owned: OwnedPdfSelection): boolean {
    if (!currentPdfRangeMatches(owned)) return false;
    window.getSelection()?.removeAllRanges();
    return true;
}

export type TargetingUiKind = "popover" | "noteEditor" | "selectionBubble" | "dictionary";

export interface AnnotationTargetSlot {
    kind: "annotation";
    ui: TargetingUiKind;
    annotationId: string;
    sessionId: number;
    docId: string | null;
    selection: OwnedSelection | null;
    keepSelectionOnClose: boolean;
}

export interface SelectionRequestSlot {
    kind: "selection-request";
    ui: TargetingUiKind;
    selectionKey: string;
    sessionId: number;
    docId: string | null;
    selection: OwnedSelection | null;
}

export type TargetSlot = AnnotationTargetSlot | SelectionRequestSlot;

export interface AnnotationUiSlots {
    annotationTarget: AnnotationTargetSlot | null;
    selectionRequest: SelectionRequestSlot | null;
}

export function emptyAnnotationUiSlots(): AnnotationUiSlots {
    return { annotationTarget: null, selectionRequest: null };
}

export function setAnnotationTargetSlot(
    slots: AnnotationUiSlots,
    slot: Omit<AnnotationTargetSlot, "kind">,
): AnnotationUiSlots {
    return {
        annotationTarget: { ...slot, kind: "annotation" },
        selectionRequest: slots.selectionRequest,
    };
}

export function setSelectionRequestSlot(
    slots: AnnotationUiSlots,
    slot: Omit<SelectionRequestSlot, "kind">,
): AnnotationUiSlots {
    return {
        annotationTarget: slots.annotationTarget,
        selectionRequest: { ...slot, kind: "selection-request" },
    };
}

export function clearTargetSlot(
    slots: AnnotationUiSlots,
    ui: TargetingUiKind,
): AnnotationUiSlots {
    return {
        annotationTarget: slots.annotationTarget?.ui === ui ? null : slots.annotationTarget,
        selectionRequest: slots.selectionRequest?.ui === ui ? null : slots.selectionRequest,
    };
}

export function annotationSlotMatches(
    slots: AnnotationUiSlots,
    annotationId: string,
): AnnotationTargetSlot | null {
    const slot = slots.annotationTarget;
    if (!slot || slot.kind !== "annotation" || slot.annotationId !== annotationId) return null;
    return slot;
}

export function findTargetSlotForUi(
    slots: AnnotationUiSlots,
    ui: TargetingUiKind,
): AnnotationTargetSlot | SelectionRequestSlot | null {
    if (slots.annotationTarget?.ui === ui) return slots.annotationTarget;
    if (slots.selectionRequest?.ui === ui) return slots.selectionRequest;
    return null;
}

export interface OperationRegistration {
    token: number;
    docId: string;
    keys: Set<string>;
    parent: OperationRegistration | null;
    children: Set<OperationRegistration>;
    active: boolean;
    selectionIdentity?: SelectionIdentity;
    guardAttemptId?: number;
    reservedAnnotationId?: string;
    mergeTargetIds: Set<string>;
    isAnnotationMutation: boolean;
}

export function annotationTargetKey(docId: string, annotationId: string): string {
    return `${docId}::annotation:${annotationId}`;
}

export function selectionTargetKey(docId: string, identity: SelectionIdentity): string {
    return `${docId}::selection:${selectionIdentityKey(identity)}`;
}

export function dictionaryRequestKey(docId: string, sessionId: number): string {
    return `${docId}::dictionary:${sessionId}`;
}

/**
 * Namespaced target-key registry. A newer operation on a key supersedes the
 * previous owner of that key, except that a child merge joins its parent's
 * registrations without superseding the parent lineage. Registration currency
 * is independent from the UI-context token used to guard UI effects.
 */
export class AnnotationOperationRegistry {
    private nextToken = 1;
    private byKey = new Map<string, Set<OperationRegistration>>();
    private registrations = new Map<number, OperationRegistration>();

    register(input: {
        docId: string;
        keys: Iterable<string>;
        parent?: OperationRegistration | null;
        selectionIdentity?: SelectionIdentity;
        guardAttemptId?: number;
        reservedAnnotationId?: string;
        mergeTargetIds?: Iterable<string>;
        isAnnotationMutation?: boolean;
    }): OperationRegistration {
        const registration: OperationRegistration = {
            token: this.nextToken++,
            docId: input.docId,
            keys: new Set(input.keys),
            parent: input.parent ?? null,
            children: new Set(),
            active: true,
            selectionIdentity: input.selectionIdentity,
            guardAttemptId: input.guardAttemptId,
            reservedAnnotationId: input.reservedAnnotationId,
            mergeTargetIds: new Set(input.mergeTargetIds ?? []),
            isAnnotationMutation: input.isAnnotationMutation ?? true,
        };
        const lineage = this.lineageOf(registration);
        for (const key of registration.keys) {
            const existing = this.byKey.get(key);
            if (existing) {
                const unrelated = Array.from(existing).filter((owner) => !lineage.has(owner));
                for (const owner of unrelated) this.invalidateRegistration(owner, new Set());
            }
            let owners = this.byKey.get(key);
            if (!owners) {
                owners = new Set<OperationRegistration>();
                this.byKey.set(key, owners);
            }
            owners.add(registration);
        }
        if (registration.parent) registration.parent.children.add(registration);
        this.registrations.set(registration.token, registration);
        return registration;
    }

    private lineageOf(registration: OperationRegistration): Set<OperationRegistration> {
        const lineage = new Set<OperationRegistration>();
        let current: OperationRegistration | null = registration;
        while (current) {
            lineage.add(current);
            current = current.parent;
        }
        return lineage;
    }

    private detach(registration: OperationRegistration): void {
        for (const key of registration.keys) {
            const owners = this.byKey.get(key);
            if (!owners) continue;
            owners.delete(registration);
            if (owners.size === 0) this.byKey.delete(key);
        }
        if (registration.parent) registration.parent.children.delete(registration);
    }

    private invalidateRegistration(
        registration: OperationRegistration,
        collected: Set<OperationRegistration>,
    ): void {
        if (!registration.active || collected.has(registration)) return;
        collected.add(registration);
        registration.active = false;
        this.detach(registration);
        this.registrations.delete(registration.token);
        for (const child of Array.from(registration.children)) {
            child.parent = null;
            this.invalidateRegistration(child, collected);
        }
    }

    isCurrent(registration: OperationRegistration | null | undefined): boolean {
        if (!registration || !registration.active) return false;
        if (registration.keys.size === 0) return false;
        if (registration.parent && !this.isCurrent(registration.parent)) return false;
        for (const key of registration.keys) {
            if (!this.byKey.get(key)?.has(registration)) return false;
        }
        return true;
    }

    invalidateKeys(keys: Iterable<string>, predicate?: (registration: OperationRegistration) => boolean): OperationRegistration[] {
        const targets = new Set<OperationRegistration>();
        for (const key of keys) {
            const owners = this.byKey.get(key);
            if (!owners) continue;
            for (const owner of Array.from(owners)) {
                if (!predicate || predicate(owner)) targets.add(owner);
            }
        }
        const collected = new Set<OperationRegistration>();
        for (const registration of targets) this.invalidateRegistration(registration, collected);
        return Array.from(collected).sort((a, b) => a.token - b.token);
    }

    latestForKey(key: string): OperationRegistration | null {
        const owners = this.byKey.get(key);
        if (!owners) return null;
        let latest: OperationRegistration | null = null;
        for (const owner of owners) {
            if (!this.isCurrent(owner)) continue;
            if (!latest || owner.token > latest.token) latest = owner;
        }
        return latest;
    }

    invalidateForErasedAnnotation(
        docId: string,
        annotationId: string,
        erasedIdentity?: SelectionIdentity | null,
    ): OperationRegistration[] {
        const targetKey = annotationTargetKey(docId, annotationId);
        const keys = new Set<string>([targetKey]);
        const erasedKey = erasedIdentity ? selectionIdentityKey(erasedIdentity) : null;
        for (const registration of this.registrations.values()) {
            if (registration.docId !== docId || !registration.isAnnotationMutation) continue;
            const matchesById = registration.mergeTargetIds.has(annotationId)
                || registration.reservedAnnotationId === annotationId
                || registration.keys.has(targetKey);
            const matchesSelection = Boolean(
                erasedKey
                && registration.selectionIdentity
                && selectionIdentityKey(registration.selectionIdentity) === erasedKey,
            );
            if (!matchesById && !matchesSelection) continue;
            for (const key of registration.keys) keys.add(key);
        }
        return this.invalidateKeys(keys);
    }

    invalidateForDocument(docId: string | null): OperationRegistration[] {
        const keys: string[] = [];
        for (const registration of this.registrations.values()) {
            if (docId === null || registration.docId === docId) keys.push(...registration.keys);
        }
        return this.invalidateKeys(keys);
    }

    invalidateAll(): OperationRegistration[] {
        return this.invalidateKeys(Array.from(this.byKey.keys()));
    }
}

export function nextMonotonicSession(ref: { current: number }): number {
    ref.current += 1;
    return ref.current;
}

export type MergeOutcome =
    | { status: "merged"; annotation: Annotation }
    | { status: "none" }
    | { status: "cancelled" };

export function resolveFreshTextTarget(
    candidateIds: Array<string | null | undefined>,
    freshAnnotations: readonly Annotation[],
    byId: ReadonlyMap<string, Annotation>,
): Annotation | null {
    const freshById = new Map(freshAnnotations.map((annotation) => [annotation.id, annotation]));
    for (const id of candidateIds) {
        if (!id) continue;
        const record = freshById.get(id) ?? byId.get(id);
        if (record && isTextAnnotation(record)) return record;
    }
    return null;
}

export function currentHighlighterColor(annotation: Annotation | null): HighlightColor {
    return annotation?.color ?? "yellow";
}
```

Add `tests/annotation-ui-ownership.test.ts` covering: namespace keys; newer same-key supersession; child lineage not superseding parent; erasing a merge target invalidates parent and child; unrelated target invalidation leaves sibling registration current; invalidating a selection identity cancels an annotation create/mutate registration but never a non-mutation/selection-request dictionary registration; `invalidateForErasedAnnotation` matches target keys, reserved ids, merge target ids, and only matching selection identities for annotation mutations; `latestForKey` returns the newest current owner; annotation-target slot matches only annotation id and never selection-request; atomic slot replacement/clear; PDF range ownership matches cloned boundaries and refuses a newer range; current-PDF clear only removes the captured range. Run:

```powershell
pnpm test tests/annotation-ui-ownership.test.ts
pnpm typecheck
```

Expected: pass. Commit together with Step 3.8 after all Task 3 tests pass.

- [ ] **Step 3.2: Make `HighlightPopover` and `NoteEditor` session-scoped with synchronous activation and guarded confirmations**

In `HighlightPopover.tsx`, replace the props and state plumbing with explicit session ids on every callback:

```tsx
interface HighlightPopoverProps {
    sessionId: number;
    isOpen: boolean;
    position: { x: number; y: number; height?: number };
    currentColor?: HighlightColor | null;
    onSelectColor: (sessionId: number, color: HighlightColor) => void;
    onAddNote: (sessionId: number) => void;
    onCopy?: (sessionId: number) => void;
    onDefine?: (sessionId: number) => void;
    onBookmark: (sessionId: number) => void;
    onDelete?: (sessionId: number) => void;
    dictionary?: HighlightDictionaryViewState;
    viewportPadding?: Partial<{ top: number; right: number; bottom: number; left: number }>;
    onClose: (sessionId: number) => void;
}
```

Keep the existing popup/position layout code, but add refs `sessionIdRef`, `mountedRef`, `positionRafRef`, `colorRafRef`, `deletePendingRef`, and the render-phase session reset below. Because the reset runs during render, a new session renders fresh position/color/confirm state before its first commit even when `isOpen` stays true with the same target and color:

```tsx
    const sessionIdRef = useRef(sessionId);
    const mountedRef = useRef(true);
    const positionRafRef = useRef<number | null>(null);
    const colorRafRef = useRef<number | null>(null);
    const deletePendingRef = useRef(false);
    const [stateSessionId, setStateSessionId] = useState(sessionId);
    const [adjustedPosition, setAdjustedPosition] = useState(position);
    const [isClosing, setIsClosing] = useState(false);
    const [selectedColor, setSelectedColor] = useState<HighlightColor | null>(currentColor || null);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

    if (stateSessionId !== sessionId) {
        if (positionRafRef.current !== null) {
            cancelAnimationFrame(positionRafRef.current);
            positionRafRef.current = null;
        }
        if (colorRafRef.current !== null) {
            cancelAnimationFrame(colorRafRef.current);
            colorRafRef.current = null;
        }
        if (closeTimeoutRef.current !== null) {
            clearTimeout(closeTimeoutRef.current);
            closeTimeoutRef.current = null;
        }
        deletePendingRef.current = false;
        setStateSessionId(sessionId);
        setAdjustedPosition(position);
        setIsClosing(false);
        setSelectedColor(currentColor || null);
        setShowDeleteConfirm(false);
    }
    sessionIdRef.current = sessionId;
```

Remove the two passive reset effects (`[isOpen,currentColor]` and `[isDictionaryView]`). Add an effect keyed on `[sessionId, isOpen]` that clears `closeTimeoutRef`, sets `hasScheduledCloseRef.current = false`, and sets `deletePendingRef.current = false` when the session changes or closes. Add an unmount effect that sets `mountedRef.current = false`, clears `closeTimeoutRef`, `positionRafRef`, and `colorRafRef`. Move the position calculation into this `useCallback` (`calculatePosition` takes the captured session and skips every write unless that session is still mounted and open):

```tsx
    const calculatePosition = useCallback((capturedSession: number) => {
        const popup = popupRef.current;
        if (!popup) return;
        if (!mountedRef.current || !isOpen || sessionIdRef.current !== capturedSession) return;

        const rect = popup.getBoundingClientRect();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const isMobileViewport = viewportWidth <= 768;
        const boundaryPadding = 12;
        const leftBound = Math.max(boundaryPadding, viewportPadding?.left ?? boundaryPadding);
        const rightBound = Math.min(viewportWidth - boundaryPadding, viewportWidth - (viewportPadding?.right ?? boundaryPadding));
        const softTopBound = Math.max(boundaryPadding, viewportPadding?.top ?? boundaryPadding);
        const softBottomBound = Math.min(viewportHeight - boundaryPadding, viewportHeight - (viewportPadding?.bottom ?? boundaryPadding));
        const hardTopBound = boundaryPadding;
        const hardBottomBound = viewportHeight - boundaryPadding;

        let { x, y } = position;
        x = x - rect.width / 2;
        if (x + rect.width > rightBound) x = rightBound - rect.width;
        if (x < leftBound) x = leftBound;

        const clampY = (value: number, top: number, bottom: number) => {
            if (value < top) return top;
            if (value + rect.height > bottom) return bottom - rect.height;
            return value;
        };
        const fitsY = (value: number, top: number, bottom: number) => (
            value >= top && value + rect.height <= bottom
        );
        const overlapWithSelection = (popupTop: number, selectionTop: number, selectionBottom: number) => {
            const popupBottom = popupTop + rect.height;
            return Math.max(0, Math.min(popupBottom, selectionBottom) - Math.max(popupTop, selectionTop));
        };

        const fallbackSelectionHeight = isMobileViewport ? 32 : 24;
        const selectionHeight = Math.max(position.height ?? fallbackSelectionHeight, fallbackSelectionHeight);
        const inferredSelectionTop = position.height === undefined
            ? position.y - selectionHeight / 2
            : position.y;
        const selectionTop = Math.max(hardTopBound, Math.min(inferredSelectionTop, hardBottomBound - 1));
        const selectionBottom = Math.min(hardBottomBound, selectionTop + selectionHeight);
        const softViewportHeight = Math.max(softBottomBound - softTopBound, 1);
        const isLargeSelection = selectionHeight >= softViewportHeight * 0.55;

        if (isLargeSelection) {
            x = (viewportWidth - rect.width) / 2;
            if (x + rect.width > rightBound) x = rightBound - rect.width;
            if (x < leftBound) x = leftBound;
            y = clampY(softTopBound + (softViewportHeight - rect.height) / 2, softTopBound, softBottomBound);
            if (mountedRef.current && isOpen && sessionIdRef.current === capturedSession) {
                setAdjustedPosition({ x, y });
            }
            return;
        }

        const verticalGap = isMobileViewport ? 24 : 14;
        const viewportMidpointY = (softTopBound + softBottomBound) / 2;
        const preferBelow = selectionTop < viewportMidpointY;
        const yBelow = selectionBottom + verticalGap;
        const yAbove = selectionTop - rect.height - verticalGap;
        const canPlaceBelowSoft = fitsY(yBelow, softTopBound, softBottomBound);
        const canPlaceAboveSoft = fitsY(yAbove, softTopBound, softBottomBound);
        const canPlaceBelowHard = fitsY(yBelow, hardTopBound, hardBottomBound);
        const canPlaceAboveHard = fitsY(yAbove, hardTopBound, hardBottomBound);

        if (preferBelow && canPlaceBelowSoft) y = yBelow;
        else if (!preferBelow && canPlaceAboveSoft) y = yAbove;
        else if (canPlaceBelowSoft) y = yBelow;
        else if (canPlaceAboveSoft) y = yAbove;
        else if (preferBelow && canPlaceBelowHard) y = yBelow;
        else if (!preferBelow && canPlaceAboveHard) y = yAbove;
        else if (canPlaceBelowHard) y = yBelow;
        else if (canPlaceAboveHard) y = yAbove;
        else {
            const belowClamped = clampY(yBelow, hardTopBound, hardBottomBound);
            const aboveClamped = clampY(yAbove, hardTopBound, hardBottomBound);
            const belowOverlap = overlapWithSelection(belowClamped, selectionTop, selectionBottom);
            const aboveOverlap = overlapWithSelection(aboveClamped, selectionTop, selectionBottom);
            if (preferBelow) y = belowOverlap <= aboveOverlap ? belowClamped : aboveClamped;
            else y = aboveOverlap <= belowOverlap ? aboveClamped : belowClamped;
        }

        if (y + rect.height > hardBottomBound) y = hardBottomBound - rect.height;
        if (y < hardTopBound) y = hardTopBound;
        if (mountedRef.current && isOpen && sessionIdRef.current === capturedSession) {
            setAdjustedPosition({ x, y });
        }
    }, [dictionary, isDictionaryView, isOpen, position, viewportPadding]);
```

Schedule `calculatePosition(capturedSession)` from:

```tsx
    useEffect(() => {
        if (!isOpen) {
            if (positionRafRef.current !== null) {
                cancelAnimationFrame(positionRafRef.current);
                positionRafRef.current = null;
            }
            return;
        }
        const capturedSession = sessionId;
        const frame = requestAnimationFrame(() => {
            positionRafRef.current = null;
            if (!mountedRef.current || !isOpen || sessionIdRef.current !== capturedSession) return;
            calculatePosition(capturedSession);
        });
        positionRafRef.current = frame;
        return () => {
            if (positionRafRef.current !== null) {
                cancelAnimationFrame(positionRafRef.current);
                positionRafRef.current = null;
            }
        };
    }, [sessionId, isOpen, position, viewportPadding?.bottom, viewportPadding?.left, viewportPadding?.right, viewportPadding?.top, dictionary?.error, dictionary?.loading, dictionary?.result, dictionary?.saved, calculatePosition]);
```

`calculatePosition` takes `capturedSession: number` and checks `mountedRef.current && isOpen && sessionIdRef.current === capturedSession` after its existing `if (!popup) return;` guard. `handleClose(capturedSession: number)` is the single scheduled close path:

```tsx
    const handleClose = useCallback((capturedSession: number) => {
        if (!mountedRef.current || !isOpen || sessionIdRef.current !== capturedSession) return;
        if (hasScheduledCloseRef.current) return;
        hasScheduledCloseRef.current = true;
        setIsClosing(true);
        closeTimeoutRef.current = setTimeout(() => {
            closeTimeoutRef.current = null;
            hasScheduledCloseRef.current = false;
            if (!mountedRef.current || !isOpen || sessionIdRef.current !== capturedSession) return;
            onClose(capturedSession);
        }, 150);
    }, [isOpen, onClose]);
```

All component close callers (Escape, Close dictionary, outside/scroll, Copy, Delete confirmation) capture `sessionIdRef.current` and call `handleClose(capturedSession)`. The hook's `onCopy`/`onDelete` callbacks never call `closeHighlightPopover` themselves; the component's 150 ms scheduled close owns closing and token advancement for this session, including Copy when copy resolution is null. Color activation is synchronous and removes the old `requestAnimationFrame` in `handleColorClick`:

```tsx
    const activateColor = useCallback((color: HighlightColor) => {
        const capturedSession = sessionIdRef.current;
        if (!mountedRef.current || !isOpen) return;
        setSelectedColor(color);
        onSelectColor(capturedSession, color);
    }, [isOpen, onSelectColor]);
```

Use `activateColor` for both color-button clicks and numeric `1`–`6` shortcuts. Native and web deletion become:

```tsx
    const handleDeleteClick = useCallback(async () => {
        const capturedSession = sessionIdRef.current;
        if (!mountedRef.current || !isOpen || deletePendingRef.current) return;
        if (isTauri()) {
            deletePendingRef.current = true;
            try {
                const confirmed = await ask('Delete this highlight and any associated notes?', { title: '', kind: 'warning' });
                if (!confirmed || !mountedRef.current || !isOpen || sessionIdRef.current !== capturedSession) return;
                onDelete?.(capturedSession);
                handleClose(capturedSession);
            } finally {
                if (sessionIdRef.current === capturedSession) deletePendingRef.current = false;
            }
            return;
        }
        setShowDeleteConfirm(true);
    }, [isOpen, onDelete, handleClose]);

    const handleDeleteConfirmed = useCallback(() => {
        const capturedSession = sessionIdRef.current;
        if (!mountedRef.current || !isOpen) return;
        setShowDeleteConfirm(false);
        onDelete?.(capturedSession);
        handleClose(capturedSession);
    }, [isOpen, onDelete, handleClose]);
```

Copy's onClick captures `const capturedSession = sessionIdRef.current`, calls `onCopy?.(capturedSession)`, and then `handleClose(capturedSession)`; Add Note, Define, and Bookmark capture the same session and call their session-bound callback with it. Remove the old asynchronous `[isOpen]` reset effects and all direct `onClose()` calls.

In `NoteEditor.tsx`, change the interface and add the keyed/render-phase reset. Reader also mounts it with `key={noteEditorSessionId}`, but the component must be correct when reused with a new session:

```tsx
interface NoteEditorProps {
    sessionId: number;
    isOpen: boolean;
    position: { x: number; y: number };
    initialNote: string;
    selectedText: string;
    viewportPadding?: Partial<{ top: number; right: number; bottom: number; left: number }>;
    onSave: (sessionId: number, note: string) => void | Promise<void>;
    onClose: (sessionId: number) => void;
}
```

Replace the state/ref declarations and the old reset/focus/listener effects with the render-phase reset and current-session refs below. Every render (including the reset render) assigns `sessionIdRef`, `noteRef`, `closeRef`, and `saveRef`; `saveRef.current = onSave` is the current session's bound callback, never `handleSave` itself. The refs ensure every listener calls the current session's bound callbacks without re-registering stale closures:

```tsx
    const editorRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const sessionIdRef = useRef(sessionId);
    const mountedRef = useRef(true);
    const saveInFlightRef = useRef(false);
    const closeRef = useRef(onClose);
    const saveRef = useRef(onSave);
    const noteRef = useRef(initialNote);
    const [stateSessionId, setStateSessionId] = useState(sessionId);
    const [note, setNote] = useState(initialNote);
    const [adjustedPosition, setAdjustedPosition] = useState(position);

    if (stateSessionId !== sessionId) {
        setStateSessionId(sessionId);
        setNote(initialNote);
        setAdjustedPosition(position);
        saveInFlightRef.current = false;
    }
    sessionIdRef.current = sessionId;
    noteRef.current = note;
    closeRef.current = onClose;
    saveRef.current = onSave;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            saveInFlightRef.current = false;
        };
    }, []);

    useEffect(() => {
        const capturedSession = sessionId;
        if (!isOpen) return;
        const calculatePosition = () => {
            const editor = editorRef.current;
            if (!editor || !mountedRef.current || sessionIdRef.current !== capturedSession) return;
            const rect = editor.getBoundingClientRect();
            const viewportWidth = window.innerWidth;
            const viewportHeight = window.innerHeight;
            const padding = 16;
            const leftBound = Math.max(padding, viewportPadding?.left ?? padding);
            const rightBound = Math.min(viewportWidth - padding, viewportWidth - (viewportPadding?.right ?? padding));
            const topBound = Math.max(padding, viewportPadding?.top ?? padding);
            const bottomBound = Math.min(viewportHeight - padding, viewportHeight - (viewportPadding?.bottom ?? padding));
            let { x, y } = position;
            if (x + rect.width > rightBound) x = rightBound - rect.width;
            if (x < leftBound) x = leftBound;
            if (y + rect.height > bottomBound) y = y - rect.height - 40;
            if (y + rect.height > bottomBound) y = bottomBound - rect.height;
            if (y < topBound) y = topBound;
            if (mountedRef.current && isOpen && sessionIdRef.current === capturedSession) {
                setAdjustedPosition({ x, y });
            }
        };
        const frame = requestAnimationFrame(calculatePosition);
        return () => cancelAnimationFrame(frame);
    }, [sessionId, isOpen, position, viewportPadding]);

    useEffect(() => {
        const capturedSession = sessionId;
        if (!isOpen) return;
        const textarea = textareaRef.current;
        if (textarea && mountedRef.current && sessionIdRef.current === capturedSession) {
            textarea.focus();
            textarea.setSelectionRange(noteRef.current.length, noteRef.current.length);
        }
    }, [sessionId, isOpen]);

    const handleSave = useCallback(async () => {
        if (!mountedRef.current || !isOpen || saveInFlightRef.current) return;
        const capturedSession = sessionIdRef.current;
        const capturedNote = noteRef.current.trim();
        if (capturedSession !== sessionId) return;
        saveInFlightRef.current = true;
        try {
            await saveRef.current(capturedSession, capturedNote);
        } finally {
            if (sessionIdRef.current === capturedSession) saveInFlightRef.current = false;
        }
    }, [isOpen, sessionId]);

    useEffect(() => {
        const capturedSession = sessionId;
        if (!isOpen) return;
        const requestClose = () => {
            if (!mountedRef.current || !isOpen || sessionIdRef.current !== capturedSession) return;
            closeRef.current(capturedSession);
        };
        const handleClickOutside = (event: MouseEvent) => {
            if (editorRef.current && !editorRef.current.contains(event.target as Node)) requestClose();
        };
        const handleScroll = (event: Event) => {
            if (editorRef.current && editorRef.current.contains(event.target as Node)) return;
            requestClose();
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (!mountedRef.current || !isOpen || sessionIdRef.current !== capturedSession) return;
            if (event.key === 'Escape') {
                closeRef.current(capturedSession);
                return;
            }
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                void handleSave();
            }
        };
        document.addEventListener('pointerdown', handleClickOutside, true);
        document.addEventListener('mousedown', handleClickOutside, true);
        document.addEventListener('click', handleClickOutside, true);
        window.addEventListener('scroll', handleScroll, true);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handleClickOutside, true);
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('click', handleClickOutside, true);
            window.removeEventListener('scroll', handleScroll, true);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [sessionId, isOpen, handleSave]);
```

The Save button and Ctrl+Enter both call `handleSave()`. Escape, outside pointer/click, scroll, and the X button call `closeRef.current(capturedSession)` only after checking `mountedRef.current && isOpen && sessionIdRef.current === capturedSession`. The previous draft/focus/listeners are discarded synchronously on session replacement, and a new session can save while an older session's promise is still pending.

Add `tests/highlight-popover-sessions.test.tsx` and `tests/note-editor-sessions.test.tsx` with fake timers/RAF covering: first-commit reset with `isOpen` unchanged and same target; close timer/color/position RAF cancellation; stale delayed close/position frame no-op; duplicate native confirm click ignored; delayed `ask` resolve after close/session replacement/unmount no-ops; web confirm reset/stale no-op; synchronous color click and shortcuts bind the captured session/target; Copy/Delete component handlers call `onCopy`/`onDelete` without calling hook close while the scheduled close owns `onClose`; NoteEditor session reset across bound→bound same note, bound→new, new→bound, reopen after discard; Save/Ctrl+Enter single-flight and stale-session close/save no-ops; reopening never revives a discarded draft. Run:

```powershell
pnpm test tests/highlight-popover-sessions.test.tsx tests/note-editor-sessions.test.tsx
pnpm typecheck
```

Expected: the new component tests pass; Reader call-site type errors remain until Step 3.5 updates the callers, so do not commit yet.

- [ ] **Step 3.3: Make PDF text selection document-owned and route forced viewport taps**

In `src/features/reader/hooks/usePdfTextSelection.ts`, keep `readPdfTextSelection`'s existing return shape and add an internal range-carrying reader plus `PdfTextSelection` identity:

```ts
import { useCallback, useEffect, useRef, useState } from "react";
import {
    MAX_SELECTION_BUBBLE_CHARS,
    MIN_SELECTION_HEIGHT,
    type TextSelection,
} from "../lib/selection-payload";

const rangeNodeIds = new WeakMap<object, number>();
let nextRangeNodeId = 1;
function nodeId(node: Node): number {
    const key = node as unknown as object;
    let id = rangeNodeIds.get(key);
    if (!id) {
        id = nextRangeNodeId++;
        rangeNodeIds.set(key, id);
    }
    return id;
}
function rangeKey(range: Range, docId: string | null): string {
    return `${docId ?? ""}::${nodeId(range.startContainer)}:${range.startOffset}:${nodeId(range.endContainer)}:${range.endOffset}:${range.toString()}`;
}

export interface PdfTextSelection extends TextSelection {
    docId: string | null;
    selectionKey: string;
    range: Range;
}

interface PdfSelectionWithRange extends TextSelection {
    range: Range;
}

export function readPdfTextSelection(selection: Selection | null): TextSelection | null {
    const read = readPdfTextSelectionWithRange(selection);
    if (!read) return null;
    return { text: read.text, position: read.position };
}

function readPdfTextSelectionWithRange(selection: Selection | null): PdfSelectionWithRange | null {
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = container instanceof Element ? container : container.parentElement;
    if (!element?.closest(".textLayer")) return null;
    const text = selection.toString().replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_SELECTION_BUBBLE_CHARS) return null;
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    const rect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
    return {
        text,
        position: {
            x: rect.left + rect.width / 2,
            y: rect.top,
            height: Math.max(rect.height, MIN_SELECTION_HEIGHT),
        },
        range: range.cloneRange(),
    };
}

/**
 * Tracks text selected in the PDF text layer. Identity is document-scoped and
 * every appear/replace/collapse/clear notifies synchronously. `clear` only
 * resets UI state and never removes DOM ranges.
 */
export function usePdfTextSelection(
    enabled: boolean,
    docId: string | null,
    onSelectionChange?: (selection: PdfTextSelection | null) => void,
): [PdfTextSelection | null, () => void] {
    const [selection, setSelection] = useState<PdfTextSelection | null>(null);
    const selectionRef = useRef<PdfTextSelection | null>(null);
    const notifyRef = useRef(onSelectionChange);
    notifyRef.current = onSelectionChange;

    const commit = useCallback((next: PdfTextSelection | null) => {
        const previous = selectionRef.current;
        if (!previous && !next) return;
        if (previous && next && previous.selectionKey === next.selectionKey && previous.docId === next.docId) return;
        selectionRef.current = next;
        setSelection(next);
        notifyRef.current?.(next);
    }, []);

    useEffect(() => {
        commit(null);
        if (!enabled) return;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let pointerDown = false;
        const update = () => {
            const read = readPdfTextSelectionWithRange(window.getSelection());
            if (!read) {
                commit(null);
                return;
            }
            const key = rangeKey(read.range, docId);
            commit({ ...read, docId, selectionKey: key });
        };
        const onPointerDown = () => { pointerDown = true; };
        const onPointerUp = () => { pointerDown = false; clearTimeout(timer); timer = setTimeout(update, 0); };
        const onSelectionChange = () => {
            clearTimeout(timer);
            if (window.getSelection()?.isCollapsed) { commit(null); return; }
            if (!pointerDown) timer = setTimeout(update, 400);
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        document.addEventListener("pointerup", onPointerUp, true);
        document.addEventListener("keyup", onPointerUp, true);
        document.addEventListener("selectionchange", onSelectionChange);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("pointerdown", onPointerDown, true);
            document.removeEventListener("pointerup", onPointerUp, true);
            document.removeEventListener("keyup", onPointerUp, true);
            document.removeEventListener("selectionchange", onSelectionChange);
        };
    }, [commit, docId, enabled]);

    const clearSelection = useCallback(() => commit(null), [commit]);
    const visibleSelection = selection && selection.docId === docId ? selection : null;
    return [visibleSelection, clearSelection];
}
```

In `useReaderAnnotationsAndDictionary.ts`, call `usePdfTextSelection(isPdfFormat && pdfAnnotationMode === "none", activeDocId, notifyPdfSelectionChange)`, where `notifyPdfSelectionChange` forwards to the hook's `handlePdfSelectionChange` ref defined in Step 3.4. That callback synchronously advances the UI token and installs/clears the PDF selection-request slot for appear/replace/collapse/clear. `clearPdfSelection` is only the state-clear function returned by `usePdfTextSelection`; owned DOM clearing is the separate hook action `closePdfSelection` defined over the PDF selection-request slot in Step 3.4. Use the hook's `closePdfSelection` for PDF SelectionBubble close/Define/Copy/Back, viewport tap, Escape/back, and panel/mode/tool/document transitions. Never call `readerRef.clearSelection()` or `window.getSelection()?.removeAllRanges()` for a PDF path. The hook exposes `closePdfSelection`, `handlePdfDefine`, and `handlePdfCopy`; no raw DOM blanket clear remains.

In `Reader.tsx`, change dependencies and bodies:

```ts
    const handleViewportTap = useCallback(() => {
        if (showNoteEditor) {
            closeNoteEditorBySession(noteEditorSessionId);
            return;
        }
        if (showColorPicker) {
            closeHighlightPopover();
            return;
        }
        if (reflowSelection) {
            closeSelectionBubble();
            return;
        }
        if (pdfSelection) {
            closePdfSelection();
            return;
        }
        // Keep the annotation panel and any active annotation tool pinned;
        // explicit tool/settings/close/Escape/Android-back exits remain available.
        if (annotationController.panelOpen || annotationController.activeTool !== "none") return;
        if (activePanel) {
            setActivePanel(null);
            return;
        }
        setShowToolbar((previous) => !previous);
    }, [
        activePanel,
        annotationController.activeTool,
        annotationController.panelOpen,
        closeHighlightPopover,
        closeNoteEditorBySession,
        closePdfSelection,
        closeSelectionBubble,
        noteEditorSessionId,
        pdfSelection,
        reflowSelection,
        showColorPicker,
        showNoteEditor,
    ]);

    const shouldForceViewportTap = useCallback(() => (
        showColorPicker || showNoteEditor || Boolean(reflowSelection) || Boolean(pdfSelection)
    ), [pdfSelection, reflowSelection, showColorPicker, showNoteEditor]);
```

Pass `shouldForceViewportTap={shouldForceViewportTap}` to `PDFReader`. Add `shouldForceViewportTap?: () => boolean` to `PDFReaderProps` and forward it to `PDFJsEngine`. Add the same optional prop to `PDFJsEngineProps` and to `handleViewportClick`:

```ts
        const handleViewportClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
            if (isLoading || !!error || annotationMode !== "none") return;
            if (event.defaultPrevented || event.button !== 0) return;
            const target = event.target as Element | null;
            if (target?.closest('a,button,input,textarea,select,label,[role="button"],[contenteditable="true"],[data-no-viewport-tap]')) return;
            const force = shouldForceViewportTap?.() === true;
            const selection = window.getSelection();
            if (!force && selection && !selection.isCollapsed && selection.toString().trim().length > 0) return;

            if (!force && (presentationModeRef.current === 'paged' || presentationModeRef.current === 'two-page')) {
                const container = containerRef.current;
                if (container) {
                    const rect = container.getBoundingClientRect();
                    const clickX = event.clientX - rect.left;
                    const width = rect.width;
                    // Left 25% tap zone: Previous
                    if (clickX < width * 0.25) {
                        if (presentationModeRef.current === 'two-page') {
                            const currentSpreadStart = currentPageRef.current % 2 === 1 ? currentPageRef.current : currentPageRef.current - 1;
                            const prev = Math.max(1, currentSpreadStart - 2);
                            if (prev >= 1 && prev !== currentPageRef.current) {
                                navigateToPage(prev, "smooth");
                                return;
                            }
                        } else if (currentPageRef.current > 1) {
                            navigateToPage(currentPageRef.current - 1, "smooth");
                            return;
                        }
                    }
                    // Right 25% tap zone: Next
                    if (clickX > width * 0.75) {
                        if (presentationModeRef.current === 'two-page') {
                            const currentSpreadStart = currentPageRef.current % 2 === 1 ? currentPageRef.current : currentPageRef.current - 1;
                            const next = currentSpreadStart + 2;
                            if (next <= totalPagesRef.current) {
                                navigateToPage(next, "smooth");
                                return;
                            }
                        } else if (currentPageRef.current < totalPagesRef.current) {
                            navigateToPage(currentPageRef.current + 1, "smooth");
                            return;
                        }
                    }
                }
            }

            onViewportTap?.();
        }, [annotationMode, error, isLoading, navigateToPage, onViewportTap, shouldForceViewportTap]);
```

A forced tap (an open note editor, highlight popover, reflow SelectionBubble, or PDF SelectionBubble) skips the paged/two-page tap-zone navigation so the tap dismisses the open UI instead of turning the page. `PDFReader` receives `shouldForceViewportTap={shouldForceViewportTap}` from `Reader` and forwards it to `PDFJsEngine`; `PDFJsEngineProps` declares `shouldForceViewportTap?: () => boolean` and its `handleViewportClick` dependency list includes it. `PDFReader` also forwards `activeDocId={activeDocId}` to `PDFJsEngine` as `docId`.

In `PDFAnnotationLayer.tsx`, replace the delayed post-highlight clear with capture-and-cancel ownership:

```ts
    const selectionClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearSelectionIfOwned = useCallback((captured: Range) => {
        selectionClearTimerRef.current = null;
        const current = window.getSelection();
        if (!current || current.isCollapsed || current.rangeCount === 0) return;
        const range = current.getRangeAt(0);
        const matches = range.startContainer === captured.startContainer
            && range.startOffset === captured.startOffset
            && range.endContainer === captured.endContainer
            && range.endOffset === captured.endOffset;
        if (matches) current.removeAllRanges();
    }, []);
```

At capture time, clone `const capturedSelection = pageRange.cloneRange();` and schedule:

```ts
        if (selectionClearTimerRef.current !== null) {
            clearTimeout(selectionClearTimerRef.current);
        }
        const timer = setTimeout(() => clearSelectionIfOwned(capturedSelection), 80);
        selectionClearTimerRef.current = timer;
```

Thread the active document identity to the layer so a PDF switch at the same page number cancels a pending clear: add `docId?: string | null` to `PDFReaderProps`, `PDFJsEngineProps`, `PageCanvasProps`, and `PDFAnnotationLayerProps`; `Reader` passes `activeDocId={activeDocId}` to `PDFReader`, `PDFReader` forwards `activeDocId={activeDocId}` to `PDFJsEngine`, `PDFJsEngine` passes `docId={activeDocId}` to `PageCanvas`, and `PageCanvas` passes `docId={docId}` to `PDFAnnotationLayer`. Add the reset effect in `PDFAnnotationLayer`:

```tsx
    useEffect(() => {
        if (selectionClearTimerRef.current !== null) {
            clearTimeout(selectionClearTimerRef.current);
            selectionClearTimerRef.current = null;
        }
        return () => {
            if (selectionClearTimerRef.current !== null) {
                clearTimeout(selectionClearTimerRef.current);
                selectionClearTimerRef.current = null;
            }
        };
    }, [docId, mode, pageNumber]);
```

The callback never calls `removeAllRanges()` if a newer selection replaced the captured range. Also clear the timer in the existing unmount cleanup effect.

The returned visible selection is derived (`selection.docId === docId ? selection : null`), so a document switch never renders the previous document's PDF selection even before the reset effect commits. Add/update `tests/pdf-text-selection.test.ts`, `tests/reflow-highlight-tool.test.tsx`, and Reader/PDF tests for: document-scoped identity and synchronous notify on appear/replace/collapse/clear; `clearPdfSelection` alone leaves DOM ranges; owned clear removes only matching ranges and preserves newer selections; `handlePdfDefine`/lookup/close paths do not blanket-clear newer selections; PDF-to-PDF switch resets selection; forced viewport tap fires with an active PDF selection while normal PDF click still ignores selection; `PDFAnnotationLayer` delayed clear cancels on mode/page/document/unmount and preserves a newer selection; Escape/back/viewport tap closes PDF SelectionBubble through its owned action. Run:

```powershell
pnpm test tests/pdf-text-selection.test.ts tests/reflow-highlight-tool.test.tsx
pnpm typecheck
```

Expected: pass for these scoped tests; other Reader wiring failures remain until Steps 3.4–3.5.

- [ ] **Step 3.4: Own transient annotation UI, target slots, sessions, document boundaries, and the fresh live-target resolver in the hook**

Refactor `useReaderAnnotationsAndDictionary.ts` around one synchronous transient-state ref mirrored to React state, a monotonic UI-context token, UI/note session ids, and the target-slot/registry primitives from Step 3.1. Remove every raw setter from the returned object; Reader must never hold raw setters.

Replace the state/imports section at the top of the hook with the code below (keep the existing imports still used by later steps; remove the old `resolveEditableTextAnnotation` import; import `isTextAnnotation` from `../../../core/lib/ink-annotation`, `extractSectionIndex` from `../lib/reader-page-helpers`, `matchesSelectionIdentity, selectionIdentityKey, type SelectionIdentity` from `../lib/selection-lifecycle`, `type PdfTextSelection` and `usePdfTextSelection` from `./usePdfTextSelection`, and the ownership imports including `currentPdfRangeMatches`):

```ts
import {
    AnnotationOperationRegistry,
    annotationSlotMatches,
    annotationTargetKey,
    clearOwnedPdfDomSelection,
    clearTargetSlot,
    createOwnedPdfSelection,
    createOwnedReflowSelection,
    currentPdfRangeMatches,
    dictionaryRequestKey,
    emptyAnnotationUiSlots,
    findTargetSlotForUi,
    nextMonotonicSession,
    selectionTargetKey,
    setAnnotationTargetSlot,
    setSelectionRequestSlot,
    type AnnotationTargetSlot,
    type AnnotationUiSlots,
    type OperationRegistration,
    type OwnedPdfSelection,
    type OwnedReflowSelection,
    type OwnedSelection,
    type SelectionRequestSlot,
    type TargetingUiKind,
} from "../lib/annotation-ui-ownership";

type TransientUi = {
    showColorPicker: boolean;
    colorPickerMode: "actions" | "dictionary";
    colorPickerPosition: { x: number; y: number; height?: number };
    colorPickerSessionId: number;
    selectedText: string;
    selectedCfi: string;
    activeAnnotation: Annotation | null;
    editingHighlightId: string | null;
    showNoteEditor: boolean;
    noteEditorPosition: { x: number; y: number };
    noteEditorSessionId: number;
    editingNote: string;
    pendingHighlightColor: HighlightColor;
    dictionaryLookupTerm: string;
    dictionaryLookupResult: DictionaryLookupResult | null;
    dictionaryLookupError: string | null;
    dictionaryLookupLoading: boolean;
    dictionaryLookupSaved: boolean;
    dictionaryOrigin: DictionaryOrigin;
    reflowSelection: ReaderTextSelection | null;
};

const initialTransientUi: TransientUi = {
    showColorPicker: false,
    colorPickerMode: "actions",
    colorPickerPosition: { x: 0, y: 0, height: undefined },
    colorPickerSessionId: 0,
    selectedText: "",
    selectedCfi: "",
    activeAnnotation: null,
    editingHighlightId: null,
    showNoteEditor: false,
    noteEditorPosition: { x: 0, y: 0 },
    noteEditorSessionId: 0,
    editingNote: "",
    pendingHighlightColor: "yellow",
    dictionaryLookupTerm: "",
    dictionaryLookupResult: null,
    dictionaryLookupError: null,
    dictionaryLookupLoading: false,
    dictionaryLookupSaved: false,
    dictionaryOrigin: "existing-highlight",
    reflowSelection: null,
};

const uiRef = useRef<TransientUi>(initialTransientUi);
const [ui, setUi] = useState<TransientUi>(initialTransientUi);
const publishUi = useCallback((patch: Partial<TransientUi>) => {
    const next = { ...uiRef.current, ...patch };
    uiRef.current = next;
    setUi(next);
}, []);

const uiTokenRef = useRef(0);
const uiSessionRef = useRef(0);
const noteSessionRef = useRef(0);
const docIdRef = useRef(activeDocId);
const mountedRef = useRef(true);
const slotsRef = useRef<AnnotationUiSlots>(emptyAnnotationUiSlots());
const registryRef = useRef(new AnnotationOperationRegistry());
const saveInFlightSessionsRef = useRef<Set<number>>(new Set());
const mergeTargetsByRegistrationRef = useRef(new WeakMap<OperationRegistration, readonly Annotation[]>());
const pdfSelectionRef = useRef<PdfTextSelection | null>(null);
const pdfSelectionChangeRef = useRef<(selection: PdfTextSelection | null) => void>(() => {});
const selectionInteractionSeqRef = useRef(0);
const lastHighlightCreationRef = useRef<{
    key: string;
    docId: string;
    inFlight: boolean;
    at: number;
    attemptId: number;
    registration: OperationRegistration;
    reservedAnnotationId?: string;
    resultAnnotationId?: string;
} | null>(null);

const bumpUiToken = useCallback(() => {
    uiTokenRef.current += 1;
    return uiTokenRef.current;
}, []);
const advanceUiContext = useCallback(() => bumpUiToken(), [bumpUiToken]);
const nextUiSession = useCallback(() => nextMonotonicSession(uiSessionRef), []);
const nextNoteSession = useCallback(() => nextMonotonicSession(noteSessionRef), []);
const activeHighlightColor = highlightColor ?? "yellow";
```

Widen `lastCreatedHighlightRef` in `UseReaderAnnotationsAndDictionaryParams` and in `Reader.tsx`/tests to exactly:

```ts
lastCreatedHighlightRef: MutableRefObject<{
    annotationId: string;
    docId: string;
    text: string;
    cfi: string;
    sectionIndex: number;
    timestamp: number;
} | null>;
```

Add the PDF selection hook call and ownership-aware UI primitives before any targeting action. `usePdfTextSelection` returns a document-derived visible selection, so a stale old-document selection never renders before its reset effect runs:

```ts
const resetTargetFields = useCallback((): Partial<TransientUi> => ({
    showColorPicker: false,
    colorPickerMode: "actions",
    colorPickerPosition: { x: 0, y: 0, height: undefined },
    colorPickerSessionId: 0,
    selectedText: "",
    selectedCfi: "",
    activeAnnotation: null,
    editingHighlightId: null,
    showNoteEditor: false,
    noteEditorPosition: { x: 0, y: 0 },
    noteEditorSessionId: 0,
    editingNote: "",
    pendingHighlightColor: "yellow",
    dictionaryLookupTerm: "",
    dictionaryLookupResult: null,
    dictionaryLookupError: null,
    dictionaryLookupLoading: false,
    dictionaryLookupSaved: false,
    dictionaryOrigin: "existing-highlight",
    reflowSelection: null,
}), []);

const clearOwnedSelection = useCallback((owned: OwnedSelection | null, keepSelection: boolean) => {
    if (!owned || keepSelection) return;
    if (owned.kind === "pdf") {
        clearOwnedPdfDomSelection(owned);
        return;
    }
    if (owned.docId !== activeDocId) return;
    const live = readerRef.current?.getSelectionFromDocument?.(owned.identity.sectionIndex) ?? null;
    if (live && matchesSelectionIdentity(live, owned.identity)) {
        readerRef.current?.clearSelection?.();
    }
}, [activeDocId, readerRef]);

const applyUiTransition = useCallback((patch: Partial<TransientUi>, advance = true) => {
    if (advance) bumpUiToken();
    publishUi(patch);
}, [bumpUiToken, publishUi]);

const [pdfSelection, clearPdfSelection] = usePdfTextSelection(
    isPdfFormat && pdfAnnotationMode === "none",
    activeDocId,
    (next) => pdfSelectionChangeRef.current(next),
);
pdfSelectionRef.current = pdfSelection;
```

Add the single target-slot transition helper. It closes both old slots using each slot's ownership rule, replaces the slots atomically, clears the old PDF state only when the next UI does not own a PDF selection, and advances the token exactly once:

```ts
const transitionTargetingUi = useCallback((
    nextSlots: AnnotationUiSlots,
    patch: Partial<TransientUi>,
    options?: { keepPreviousSelection?: boolean },
) => {
    const previousAnnotation = slotsRef.current.annotationTarget;
    const previousRequest = slotsRef.current.selectionRequest;
    const keepAnnotation = options?.keepPreviousSelection
        ?? (previousAnnotation ? previousAnnotation.keepSelectionOnClose : false);
    const keepRequest = options?.keepPreviousSelection ?? false;
    if (previousAnnotation) clearOwnedSelection(previousAnnotation.selection, keepAnnotation);
    if (previousRequest) clearOwnedSelection(previousRequest.selection, keepRequest);
    const previousHadPdf = previousAnnotation?.selection?.kind === "pdf"
        || previousRequest?.selection?.kind === "pdf"
        || (previousRequest?.ui === "selectionBubble" && Boolean(pdfSelectionRef.current));
    const nextOwnsPdf = nextSlots.annotationTarget?.selection?.kind === "pdf"
        || nextSlots.selectionRequest?.selection?.kind === "pdf";
    slotsRef.current = nextSlots;
    if (previousHadPdf && !nextOwnsPdf) clearPdfSelection();
    applyUiTransition({ ...resetTargetFields(), ...patch }, true);
}, [applyUiTransition, clearOwnedSelection, clearPdfSelection, resetTargetFields]);

const closeLayer = useCallback((uiKind: TargetingUiKind, options?: {
    keepSelection?: boolean;
    advance?: boolean;
}) => {
    const slot = findTargetSlotForUi(slotsRef.current, uiKind);
    if (!slot) return false;
    const keep = options?.keepSelection
        ?? (slot.kind === "annotation" ? slot.keepSelectionOnClose : false);
    clearOwnedSelection(slot.selection, keep);
    const hadPdf = slot.selection?.kind === "pdf"
        || (uiKind === "selectionBubble" && Boolean(pdfSelectionRef.current));
    slotsRef.current = clearTargetSlot(slotsRef.current, uiKind);
    if (hadPdf) clearPdfSelection();
    applyUiTransition(resetTargetFields(), options?.advance ?? true);
    return true;
}, [applyUiTransition, clearOwnedSelection, clearPdfSelection, resetTargetFields]);
```

`resetTargetFields` clears every targeting field without touching the PDF selection state unless the closed slot owned the PDF selection. A selection-driven open closes conflicting UI first, then installs the new selection without clearing it.

Add PDF selection-request ownership and its synchronous callback:

```ts
const handlePdfSelectionChange = useCallback((next: PdfTextSelection | null) => {
    const docId = activeDocId;
    if (!docId) return;
    const existingSlot = slotsRef.current.selectionRequest;
    const existingPdfSlot = existingSlot?.ui === "selectionBubble"
        && existingSlot.selection?.kind === "pdf"
        ? existingSlot
        : null;
    if (!next) {
        if (!existingPdfSlot) return;
        slotsRef.current = clearTargetSlot(slotsRef.current, "selectionBubble");
        applyUiTransition(resetTargetFields(), true);
        return;
    }
    const owned = createOwnedPdfSelection(docId, next.range, next.text);
    if (existingPdfSlot && existingPdfSlot.selection?.kind === "pdf"
        && existingPdfSlot.selection.docId === docId
        && existingPdfSlot.selectionKey === next.selectionKey
        && currentPdfRangeMatches(owned)) {
        return;
    }
    const nextSlots: AnnotationUiSlots = {
        annotationTarget: null,
        selectionRequest: setSelectionRequestSlot(emptyAnnotationUiSlots(), {
            ui: "selectionBubble",
            selectionKey: next.selectionKey,
            sessionId: nextUiSession(),
            docId,
            selection: owned,
        }).selectionRequest,
    };
    transitionTargetingUi(nextSlots, { reflowSelection: null });
}, [activeDocId, applyUiTransition, nextUiSession, resetTargetFields, transitionTargetingUi]);

const closePdfSelection = useCallback(() => {
    const slot = slotsRef.current.selectionRequest;
    const pdf = pdfSelectionRef.current;
    const owned = slot?.selection?.kind === "pdf"
        ? slot.selection
        : pdf
            ? createOwnedPdfSelection(pdf.docId, pdf.range, pdf.text)
            : null;
    if (owned) clearOwnedPdfDomSelection(owned);
    slotsRef.current = clearTargetSlot(slotsRef.current, "selectionBubble");
    clearPdfSelection();
    applyUiTransition(resetTargetFields(), true);
}, [applyUiTransition, clearPdfSelection, resetTargetFields]);

pdfSelectionChangeRef.current = handlePdfSelectionChange;
```

For a PDF selection appear/replace event, `transitionTargetingUi` closes conflicting targeting UI with that old layer's rule, installs one PDF selection-request slot, and advances the token once. For collapse/clear it closes only a current PDF bubble; the `clearPdfSelection()` call after replacing the slot emits `null`, which the callback ignores because no PDF bubble slot remains.

Add the fresh live-target resolver before any field precheck:

```ts
const refreshUiFromRecord = useCallback((record: Annotation) => {
    publishUi({
        editingHighlightId: record.id,
        activeAnnotation: record,
        selectedCfi: record.location,
        selectedText: record.selectedText || "",
    });
}, [publishUi]);

const resolveLiveTextTarget = useCallback((
    options?: { pinnedId?: string | null; allowSelectionFallback?: boolean },
): Annotation | null => {
    if (!activeDocId) return null;
    const fresh = getBookAnnotations(activeDocId);
    const freshById = new Map(fresh.map((annotation) => [annotation.id, annotation]));
    if (options && Object.prototype.hasOwnProperty.call(options, "pinnedId")) {
        const pinned = options.pinnedId;
        if (!pinned) return null;
        const record = freshById.get(pinned);
        return record && isTextAnnotation(record) ? record : null;
    }
    const state = uiRef.current;
    const selectionMatch = options?.allowSelectionFallback === false
        ? undefined
        : findAnnotationForSelection(fresh, state.selectedCfi, state.selectedText)?.id;
    const candidates: Array<string | null | undefined> = [
        state.editingHighlightId,
        state.activeAnnotation?.id,
        selectionMatch,
    ];
    for (const id of candidates) {
        if (!id) continue;
        const record = freshById.get(id);
        if (record && isTextAnnotation(record)) return record;
    }
    return null;
}, [activeDocId, getBookAnnotations]);
```

The resolver requires only `activeDocId`, checks `editingHighlightId`, then `activeAnnotation.id`, then a fresh `findAnnotationForSelection(getBookAnnotations(activeDocId), selectedCfi, selectedText)` match, skips stale/non-text candidates, and returns `null` when none resolve. A pinned target never falls through. On success for popover/dictionary/bound-editor operations normalize `editingHighlightId` to `record.id` and refresh `activeAnnotation`/`selectedCfi`/`selectedText` from the fresh record before opening/continuing; read fresh stored fields directly. New-highlight mode sets `editingHighlightId: null`, selection fields from the request, empty note, and yellow.

Add hook-owned targeting actions with these exact definitions. Each open/close uses `transitionTargetingUi`/`closeLayer` so it replaces/clears one slot and advances the token once:

```ts
const openHighlightPopoverRecord = useCallback((
    record: Annotation,
    position: SelectionPosition,
    owned: OwnedSelection | null,
    options?: { clearSelection?: boolean },
): number | null => {
    const docId = activeDocId;
    if (!docId || !isTextAnnotation(record)) return null;
    const sessionId = nextUiSession();
    selectionInteractionSeqRef.current += 1;
    const nextSlots: AnnotationUiSlots = {
        annotationTarget: setAnnotationTargetSlot(emptyAnnotationUiSlots(), {
            ui: "popover",
            annotationId: record.id,
            sessionId,
            docId,
            selection: owned,
            keepSelectionOnClose: false,
        }).annotationTarget,
        selectionRequest: null,
    };
    transitionTargetingUi(nextSlots, {
        showColorPicker: true,
        colorPickerMode: "actions",
        colorPickerPosition: position,
        colorPickerSessionId: sessionId,
        editingHighlightId: record.id,
        activeAnnotation: record,
        selectedCfi: record.location,
        selectedText: record.selectedText || "",
        dictionaryOrigin: "existing-highlight",
    });
    if (options?.clearSelection !== false) clearOwnedSelection(owned, false);
    return sessionId;
}, [activeDocId, clearOwnedSelection, nextUiSession, transitionTargetingUi]);

const openSelectionBubble = useCallback((selection: ReaderTextSelection): number | null => {
    const docId = activeDocId;
    if (!docId) return null;
    const identity: SelectionIdentity = {
        sectionIndex: selection.sectionIndex,
        cfi: selection.cfi,
        text: selection.text.trim(),
    };
    const owned = createOwnedReflowSelection(docId, selection);
    const previous = slotsRef.current.selectionRequest;
    const sameSelection = previous?.selection?.kind === "reflow"
        && previous.docId === docId
        && matchesSelectionIdentity(previous.selection.identity, identity);
    const sessionId = nextUiSession();
    selectionInteractionSeqRef.current += 1;
    const nextSlots: AnnotationUiSlots = {
        annotationTarget: null,
        selectionRequest: setSelectionRequestSlot(emptyAnnotationUiSlots(), {
            ui: "selectionBubble",
            selectionKey: selectionIdentityKey(identity),
            sessionId,
            docId,
            selection: owned,
        }).selectionRequest,
    };
    transitionTargetingUi(nextSlots, { reflowSelection: { ...selection, text: identity.text } }, {
        keepPreviousSelection: sameSelection,
    });
    return sessionId;
}, [activeDocId, nextUiSession, transitionTargetingUi]);

const closeConflictingTargetingUi = useCallback((options?: { keepNewSelection?: boolean }) => {
    const annotationSlot = slotsRef.current.annotationTarget;
    const requestSlot = slotsRef.current.selectionRequest;
    const hadUi = Boolean(annotationSlot || requestSlot || uiRef.current.showColorPicker
        || uiRef.current.showNoteEditor || uiRef.current.reflowSelection || pdfSelectionRef.current);
    if (!hadUi) return false;
    const keepNew = options?.keepNewSelection === true;
    const keepAnnotation = keepNew || (annotationSlot ? annotationSlot.keepSelectionOnClose : false);
    if (annotationSlot) clearOwnedSelection(annotationSlot.selection, keepAnnotation);
    if (requestSlot) clearOwnedSelection(requestSlot.selection, keepNew);
    const hadPdf = annotationSlot?.selection?.kind === "pdf"
        || requestSlot?.selection?.kind === "pdf"
        || (requestSlot?.ui === "selectionBubble" && Boolean(pdfSelectionRef.current));
    slotsRef.current = emptyAnnotationUiSlots();
    if (hadPdf) clearPdfSelection();
    applyUiTransition(resetTargetFields(), true);
    return true;
}, [applyUiTransition, clearOwnedSelection, clearPdfSelection, resetTargetFields]);

const closeHighlightPopoverBySession = useCallback((sessionId: number) => {
    if (uiRef.current.colorPickerSessionId !== sessionId) return false;
    const annotationSlot = slotsRef.current.annotationTarget;
    const requestSlot = slotsRef.current.selectionRequest;
    let slot: AnnotationTargetSlot | SelectionRequestSlot | null = null;
    if (annotationSlot && (annotationSlot.ui === "popover" || annotationSlot.ui === "dictionary")
        && annotationSlot.sessionId === sessionId) {
        slot = annotationSlot;
    } else if (requestSlot && requestSlot.ui === "dictionary" && requestSlot.sessionId === sessionId) {
        slot = requestSlot;
    }
    if (!slot) return false;
    const keep = slot.kind === "annotation" ? slot.keepSelectionOnClose : false;
    clearOwnedSelection(slot.selection, keep);
    const hadPdf = slot.selection?.kind === "pdf";
    slotsRef.current = clearTargetSlot(slotsRef.current, slot.ui);
    if (hadPdf) clearPdfSelection();
    applyUiTransition(resetTargetFields(), true);
    return true;
}, [applyUiTransition, clearOwnedSelection, clearPdfSelection, resetTargetFields]);

const closeNoteEditorBySession = useCallback((sessionId: number) => {
    if (uiRef.current.noteEditorSessionId !== sessionId) return false;
    saveInFlightSessionsRef.current.delete(sessionId);
    const annotationSlot = slotsRef.current.annotationTarget;
    const requestSlot = slotsRef.current.selectionRequest;
    let slot: AnnotationTargetSlot | SelectionRequestSlot | null = null;
    if (annotationSlot?.ui === "noteEditor" && annotationSlot.sessionId === sessionId) slot = annotationSlot;
    else if (requestSlot?.ui === "noteEditor" && requestSlot.sessionId === sessionId) slot = requestSlot;
    if (slot) {
        const keep = slot.kind === "annotation" ? slot.keepSelectionOnClose : false;
        clearOwnedSelection(slot.selection, keep);
        slotsRef.current = clearTargetSlot(slotsRef.current, "noteEditor");
    }
    applyUiTransition(resetTargetFields(), true);
    return true;
}, [applyUiTransition, clearOwnedSelection, resetTargetFields]);

const closeHighlightPopover = useCallback(() => {
    const slots = slotsRef.current;
    if (slots.annotationTarget
        && (slots.annotationTarget.ui === "popover" || slots.annotationTarget.ui === "dictionary")) {
        return closeLayer(slots.annotationTarget.ui, { advance: true });
    }
    if (slots.selectionRequest?.ui === "dictionary") {
        return closeLayer("dictionary", { keepSelection: false, advance: true });
    }
    if (uiRef.current.showColorPicker) {
        applyUiTransition(resetTargetFields(), true);
        return true;
    }
    return false;
}, [applyUiTransition, closeLayer, resetTargetFields]);

const closeSelectionBubble = useCallback(() => {
    const slot = slotsRef.current.selectionRequest;
    if (!slot || slot.ui !== "selectionBubble") return false;
    return closeLayer("selectionBubble", { keepSelection: false, advance: true });
}, [closeLayer]);

const closeMenuSelectionBubble = useCallback(() => closeSelectionBubble(), [closeSelectionBubble]);

const resetTargetingUiForTransition = useCallback(() => {
    const slots = slotsRef.current;
    const openLayer: TargetingUiKind | null = slots.annotationTarget?.ui
        ?? slots.selectionRequest?.ui
        ?? (uiRef.current.showNoteEditor ? "noteEditor" : null)
        ?? (uiRef.current.showColorPicker ? "popover" : null)
        ?? (uiRef.current.reflowSelection ? "selectionBubble" : null);
    if (!openLayer) return false;
    const annotationSlot = slots.annotationTarget?.ui === openLayer ? slots.annotationTarget : null;
    const requestSlot = slots.selectionRequest?.ui === openLayer ? slots.selectionRequest : null;
    const slot = annotationSlot ?? requestSlot;
    const keepSelection = openLayer === "noteEditor" && annotationSlot?.keepSelectionOnClose === true;
    clearOwnedSelection(slot?.selection ?? null, keepSelection);
    const hadPdf = slot?.selection?.kind === "pdf"
        || (openLayer === "selectionBubble" && Boolean(pdfSelectionRef.current));
    slotsRef.current = emptyAnnotationUiSlots();
    if (hadPdf) clearPdfSelection();
    applyUiTransition(resetTargetFields(), true);
    return true;
}, [applyUiTransition, clearOwnedSelection, clearPdfSelection, resetTargetFields]);

const openNoteEditorFromPopover = useCallback((sourceSessionId: number): number | null => {
    const docId = activeDocId;
    if (!docId || uiRef.current.colorPickerSessionId !== sourceSessionId) return null;
    const annotationSource = slotsRef.current.annotationTarget;
    const requestSource = slotsRef.current.selectionRequest;
    const position = uiRef.current.colorPickerPosition;
    if (annotationSource
        && (annotationSource.ui === "popover" || annotationSource.ui === "dictionary")
        && annotationSource.sessionId === sourceSessionId) {
        const record = resolveLiveTextTarget({ pinnedId: annotationSource.annotationId });
        if (!record) return null;
        const noteSessionId = nextNoteSession();
        const nextSlots: AnnotationUiSlots = {
            annotationTarget: setAnnotationTargetSlot(emptyAnnotationUiSlots(), {
                ui: "noteEditor",
                annotationId: record.id,
                sessionId: noteSessionId,
                docId,
                selection: annotationSource.selection,
                keepSelectionOnClose: true,
            }).annotationTarget,
            selectionRequest: null,
        };
        transitionTargetingUi(nextSlots, {
            showColorPicker: false,
            showNoteEditor: true,
            noteEditorPosition: { x: position.x, y: position.y },
            noteEditorSessionId: noteSessionId,
            editingHighlightId: record.id,
            activeAnnotation: record,
            selectedCfi: record.location,
            selectedText: record.selectedText || "",
            editingNote: record.noteContent ?? "",
            pendingHighlightColor: record.color ?? "yellow",
        });
        return noteSessionId;
    }
    if (!annotationSource && requestSource
        && (requestSource.ui === "selectionBubble" || requestSource.ui === "dictionary")
        && requestSource.sessionId === sourceSessionId) {
        const selection = requestSource.selection;
        const noteSessionId = nextNoteSession();
        const nextSlots: AnnotationUiSlots = {
            annotationTarget: null,
            selectionRequest: setSelectionRequestSlot(emptyAnnotationUiSlots(), {
                ui: "noteEditor",
                selectionKey: requestSource.selectionKey,
                sessionId: noteSessionId,
                docId,
                selection,
            }).selectionRequest,
        };
        transitionTargetingUi(nextSlots, {
            showColorPicker: false,
            showNoteEditor: true,
            noteEditorPosition: { x: position.x, y: position.y },
            noteEditorSessionId: noteSessionId,
            editingHighlightId: null,
            activeAnnotation: null,
            selectedCfi: uiRef.current.selectedCfi,
            selectedText: uiRef.current.selectedText,
            editingNote: "",
            pendingHighlightColor: "yellow",
        }, { keepPreviousSelection: Boolean(selection) });
        return noteSessionId;
    }
    return null;
}, [activeDocId, nextNoteSession, resolveLiveTextTarget, transitionTargetingUi]);

const handleSelectionInteractionStart = useCallback(() => {
    selectionInteractionSeqRef.current += 1;
    closeConflictingTargetingUi({ keepNewSelection: true });
}, [closeConflictingTargetingUi]);

const handleSelectionDragConfirmed = useCallback(() => {
    closeConflictingTargetingUi({ keepNewSelection: true });
}, [closeConflictingTargetingUi]);

const handleTextSelectionCleared = useCallback(() => {
    const slot = slotsRef.current.selectionRequest;
    if (!slot || slot.ui !== "selectionBubble" || slot.docId !== activeDocId || slot.selection?.kind !== "reflow") {
        return false;
    }
    const live = readerRef.current?.getSelectionFromDocument?.(slot.selection.identity.sectionIndex) ?? null;
    if (live && matchesSelectionIdentity(live, slot.selection.identity)) {
        readerRef.current?.clearSelection?.();
    }
    slotsRef.current = clearTargetSlot(slotsRef.current, "selectionBubble");
    applyUiTransition(resetTargetFields(), true);
    return true;
}, [activeDocId, applyUiTransition, readerRef, resetTargetFields]);

const openHighlightPopover = openHighlightPopoverRecord;
```

`openHighlightPopoverRecord` allocates a fresh session id on every open and clears only its owned selection (unless `clearSelection: false`). `openSelectionBubble` installs one selection-request slot and retains that selection; only its close/discard clears it. A selection-bubble dictionary transition is handled by `handleLookupWord` (Step 3.5): origin `existing-highlight` installs/refreshes the annotation `ui: "dictionary"` slot, and origin `selection-bubble` installs a selection-request `ui: "dictionary"` slot from the closed bubble's captured selection key/owned selection. `openNoteEditorFromPopover(sourceSessionId)` is bound to the popover session; bound mode pins the live `Text annotation` and keeps selection on close, while new-highlight mode installs only a selection-request `ui: "noteEditor"` slot, clears stale popover/annotation fields, and retains the request selection until the editor closes/discards.

Add the render-phase document boundary, stage-transform listener, and mount-only unmount cleanup. The render reset runs after all helper declarations and before `return`, so a new document renders no old popover, note draft, dictionary result, selection, or PDF selection:

```ts
if (docIdRef.current !== activeDocId) {
    const previousDocId = docIdRef.current;
    const oldAnnotation = slotsRef.current.annotationTarget;
    const oldRequest = slotsRef.current.selectionRequest;
    if (oldAnnotation) clearOwnedSelection(oldAnnotation.selection, false);
    if (oldRequest) clearOwnedSelection(oldRequest.selection, false);
    registryRef.current.invalidateForDocument(previousDocId);
    slotsRef.current = emptyAnnotationUiSlots();
    mergeTargetsByRegistrationRef.current = new WeakMap();
    saveInFlightSessionsRef.current.clear();
    lastHighlightCreationRef.current = null;
    if (lastCreatedHighlightRef.current?.docId !== activeDocId) {
        lastCreatedHighlightRef.current = null;
    }
    pdfSelectionRef.current = null;
    uiTokenRef.current += 1;
    uiRef.current = initialTransientUi;
    setUi(initialTransientUi);
    docIdRef.current = activeDocId;
}
if (lastCreatedHighlightRef.current && lastCreatedHighlightRef.current.docId !== activeDocId) {
    lastCreatedHighlightRef.current = null;
}
```

Do not reset `uiSessionRef`/`noteSessionRef`, so old-document session ids can never collide with new ones. Add the listeners/cleanups as hooks before that render reset:

```ts
useEffect(() => {
    if (typeof window === "undefined") return;
    const closeStageTransient = () => {
        const slots = slotsRef.current;
        if (slots.annotationTarget?.ui === "noteEditor") {
            closeNoteEditorBySession(slots.annotationTarget.sessionId);
            return;
        }
        if (slots.annotationTarget) {
            closeHighlightPopoverBySession(slots.annotationTarget.sessionId);
            return;
        }
        if (slots.selectionRequest?.ui === "noteEditor") {
            closeNoteEditorBySession(slots.selectionRequest.sessionId);
            return;
        }
        if (slots.selectionRequest?.ui === "selectionBubble") {
            if (slots.selectionRequest.selection?.kind === "pdf") closePdfSelection();
            else closeSelectionBubble();
            return;
        }
        if (slots.selectionRequest?.ui === "dictionary") {
            closeHighlightPopoverBySession(slots.selectionRequest.sessionId);
            return;
        }
        if (uiRef.current.showColorPicker) closeHighlightPopover();
    };
    window.addEventListener("modu-reader-stage-transform", closeStageTransient);
    return () => window.removeEventListener("modu-reader-stage-transform", closeStageTransient);
}, [closeHighlightPopover, closeHighlightPopoverBySession, closeNoteEditorBySession, closePdfSelection, closeSelectionBubble]);

useEffect(() => {
    mountedRef.current = true;
    return () => {
        mountedRef.current = false;
        registryRef.current.invalidateAll();
        slotsRef.current = emptyAnnotationUiSlots();
        mergeTargetsByRegistrationRef.current = new WeakMap();
        saveInFlightSessionsRef.current.clear();
        lastHighlightCreationRef.current = null;
        pdfSelectionRef.current = null;
    };
}, []);
```

Remove the old stage-transform `closeTransient`, the passive `[activeTool]` reflow-selection reset effect, and every raw setter from the return object. The returned object exposes `showColorPicker`, `colorPickerMode`, `colorPickerPosition`, `popoverSessionId: ui.colorPickerSessionId`, `selectedText`, `activeAnnotation`, `editingHighlightId`, `showNoteEditor`, `noteEditorPosition`, `noteEditorSessionId: ui.noteEditorSessionId`, `editingNote`, `dictionaryView`, `reflowSelection`, `pdfSelection`, and the hook actions listed in Step 3.7; no `set*`, `clearPdfSelection`, or `clearReflowSelection` field remains.

In `Reader.tsx`, destructure state/actions (never raw setters): `showColorPicker`, `colorPickerMode`, `colorPickerPosition`, `popoverSessionId`, `selectedText`, `activeAnnotation`, `editingHighlightId`, `showNoteEditor`, `noteEditorPosition`, `noteEditorSessionId`, `editingNote`, `dictionaryView`, `reflowSelection`, `pdfSelection`, `closeHighlightPopoverBySession`, `closeNoteEditorBySession`, `closeHighlightPopover`, `closeSelectionBubble`, `closePdfSelection`, `handleReflowDefine`, `handleReflowCopy`, `handlePdfDefine`, `handlePdfCopy`, `handleColorSelect`, `handleDeleteFromColorPicker`, `handleCopySelectedHighlight`, `handleDefineSelection`, `handleSaveNote`, `handleAddNote`, `handleTextSelected`, `handleHighlightActivated`, `handleTextSelectionCleared`, `handleSelectionInteractionStart`, `handleSelectionDragConfirmed`, `cleanupErasedAnnotationByTarget`, `resetTargetingUiForTransition`, `closeMenuSelectionBubble`, `handleSaveDictionaryResult`, `handleBookmarkFromSelection`, `handleAddPageBookmark`. Wire `HighlightPopover` with `sessionId={popoverSessionId}` and session-bound callbacks, `NoteEditor` with `sessionId={noteEditorSessionId}` plus session-bound callbacks, and both reflow and PDF dictionary popovers with explicit `key`/`sessionId` and session-bound close/actions.

Add hook tests in `tests/reflow-highlight-tool.test.tsx` and `tests/reader-ink-wiring.test.tsx` for: mutual-exclusion slot replacement; bound dictionary sharing the popover annotation slot vs selection-bubble dictionary request-only slot; resolver priority/fresh fields/pinned no-fallback/stale candidate no-op; normalized `editingHighlightId`; fresh popover/bound-editor/dictionary rendering; selection ownership preservation/newer selection; over-limit and pen/eraser selections; UI-token advance on every hook action and not on guarded dictionary result/error/loading commits; render-phase document reset with no old draft/UI/selection render; PDF selection request-slot reset and derived visible selection; guard/save refs cleared on document switch/unmount; stage-transform closing the open layer with its selection rule and advancing the token once. Run:

```powershell
pnpm test tests/annotation-ui-ownership.test.ts tests/reflow-highlight-tool.test.tsx tests/reader-ink-wiring.test.tsx
```

Expected: ownership tests pass; hook integration assertions pass once Steps 3.5–3.7 are applied. Do not commit yet.

- [ ] **Step 3.5: Route hook saves, recolors, deletions, dictionary lookups, and merges through target registrations**

Implement target-keyed registrations in the hook with the primitives from Step 3.1. Every async UI mutation registers a unique token under every target key at start; reads of store/local state are always fresh. Add these helpers next to the resolver from Step 3.4:

```ts
const registerOperation = useCallback((input: {
    docId: string;
    keys: Iterable<string>;
    parent?: OperationRegistration | null;
    selectionIdentity?: SelectionIdentity;
    guardAttemptId?: number;
    reservedAnnotationId?: string;
    mergeTargetIds?: Iterable<string>;
    isAnnotationMutation?: boolean;
}) => registryRef.current.register(input), []);

const currentOperation = useCallback((registration: OperationRegistration | null | undefined) => (
    Boolean(registration && registryRef.current.isCurrent(registration))
), []);

const currentUiToken = useCallback((registration: OperationRegistration | null | undefined, token: number) => (
    currentOperation(registration) && uiTokenRef.current === token
        && docIdRef.current === registration?.docId
), []);

const liveTextRecord = useCallback((docId: string, id: string): Annotation | null => {
    const record = getBookAnnotations(docId).find((annotation) => annotation.id === id);
    return record && isTextAnnotation(record) ? record : null;
}, [getBookAnnotations]);

const bindMergeTargets = useCallback((registration: OperationRegistration, targets: readonly Annotation[]) => {
    mergeTargetsByRegistrationRef.current.set(
        registration,
        targets.map((target) => ({ ...target })),
    );
}, []);

const capturedMergeTargets = useCallback((registration: OperationRegistration): readonly Annotation[] => (
    mergeTargetsByRegistrationRef.current.get(registration) ?? []
), []);

const beginCreationGuard = useCallback((input: {
    docId: string;
    key: string;
    attemptId: number;
    registration: OperationRegistration;
    reservedAnnotationId?: string;
}) => {
    const now = Date.now();
    const current = lastHighlightCreationRef.current;
    if (current
        && current.docId === input.docId
        && current.key === input.key
        && (current.inFlight || now - current.at < 500)) {
        return false;
    }
    lastHighlightCreationRef.current = {
        key: input.key,
        docId: input.docId,
        inFlight: true,
        at: now,
        attemptId: input.attemptId,
        registration: input.registration,
        reservedAnnotationId: input.reservedAnnotationId,
        resultAnnotationId: undefined,
    };
    return true;
}, []);

const completeGuard = useCallback((registration: OperationRegistration, resultId: string | null) => {
    if (!currentOperation(registration) || docIdRef.current !== registration.docId) return;
    if (!resultId || !liveTextRecord(registration.docId, resultId)) return;
    const guard = lastHighlightCreationRef.current;
    if (!guard || guard.registration !== registration) return;
    lastHighlightCreationRef.current = {
        ...guard,
        inFlight: false,
        at: Date.now(),
        resultAnnotationId: resultId,
    };
}, [currentOperation, liveTextRecord]);
```

`lastHighlightCreationRef.current` has the concrete shape from Step 3.4. `reservedAnnotationId` is only a pre-generated Save result key, never the id written on a merged outcome; `resultAnnotationId` records the actual created/merged base id only when the owning registration is current, the result target is live, and the starting document is active. UI-token or selection changes do not block persistence or guard recording.

Capture one fresh `findMergeTargets` snapshot at operation start. Replace `mergeSelectionIntoHighlights` with this child-registration-aware, synchronous-commit implementation (it uses the engine's synchronous `removeHighlightCore` added in Step 3.6; typecheck is expected only once Step 3.6 lands):

```ts
const mergeSelectionIntoHighlights = useCallback(async (
    docId: string,
    selection: Pick<ReaderTextSelection, "cfi" | "text" | "sectionIndex">,
    color: HighlightColor,
    noteContent: string | undefined,
    targets: readonly Annotation[],
    parent: OperationRegistration,
    reservedAnnotationId?: string,
): Promise<MergeOutcome> => {
    if (!docId || !selection.cfi || targets.length === 0) return { status: "none" };
    const locationUri = unionCfis([selection.cfi, ...targets.map((target) => target.location)]);
    if (!locationUri) return { status: "cancelled" };
    const capturedTargets = targets.map((target) => ({ id: target.id, location: target.location }));
    const identity: SelectionIdentity = {
        sectionIndex: selection.sectionIndex,
        cfi: selection.cfi,
        text: selection.text.trim(),
    };
    const child = registerOperation({
        docId,
        parent,
        keys: [
            ...capturedTargets.map((target) => annotationTargetKey(docId, target.id)),
            selectionTargetKey(docId, identity),
        ],
        selectionIdentity: identity,
        guardAttemptId: lastHighlightCreationRef.current?.attemptId,
        reservedAnnotationId,
        mergeTargetIds: capturedTargets.map((target) => target.id),
        isAnnotationMutation: true,
    });
    bindMergeTargets(child, targets);
    const resolvedText = await readerRef.current?.resolveCfiText?.(locationUri);
    if (!currentOperation(child) || docIdRef.current !== docId) return { status: "cancelled" };
    const fresh = getBookAnnotations(docId);
    const freshById = new Map(fresh.map((annotation) => [annotation.id, annotation]));
    for (const captured of capturedTargets) {
        const current = freshById.get(captured.id);
        if (!current || !isTextAnnotation(current) || current.location !== captured.location) {
            registryRef.current.invalidateKeys(child.keys);
            return { status: "cancelled" };
        }
    }
    const orderedFresh = capturedTargets
        .map((captured) => freshById.get(captured.id)!)
        .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
    const base = orderedFresh[0];
    const rest = orderedFresh.slice(1);
    const text = resolvedText
        || [selection.text, ...orderedFresh.map((target) => target.selectedText ?? "")]
            .reduce((longest, current) => current.length > longest.length ? current : longest, "");
    const notes = [...new Set([...orderedFresh.map((target) => target.noteContent), noteContent]
        .filter((note): note is string => Boolean(note?.trim())))];
    const mergedNote = notes.length > 0 ? notes.join("\n\n") : undefined;
    const updated: Annotation = {
        ...base,
        location: locationUri,
        selectedText: text,
        color,
        type: mergedNote ? "note" : "highlight",
        noteContent: mergedNote,
        updatedAt: new Date(),
    };
    const removedIds = new Set(rest.map((annotation) => annotation.id));
    try {
        for (const other of rest) {
            readerRef.current?.removeHighlightCore?.(other.id);
            removeAnnotation(other.id);
        }
        readerRef.current?.removeHighlightCore?.(base.id);
        updateAnnotation(base.id, {
            location: locationUri,
            selectedText: text,
            color,
            type: updated.type,
            noteContent: mergedNote,
        });
        if (docIdRef.current === docId) {
            setAnnotations((previous) => previous
                .filter((annotation) => !removedIds.has(annotation.id))
                .map((annotation) => annotation.id === base.id ? updated : annotation));
        }
        void readerRef.current?.addAnnotation?.(updated);
    } catch {
        return { status: "cancelled" };
    }
    for (const removedId of removedIds) {
        if (lastCreatedHighlightRef.current?.annotationId === removedId) {
            lastCreatedHighlightRef.current = null;
        }
        const guard = lastHighlightCreationRef.current;
        if (guard && (guard.resultAnnotationId === removedId || guard.reservedAnnotationId === removedId)) {
            lastHighlightCreationRef.current = null;
        }
    }
    return { status: "merged", annotation: updated };
}, [
    bindMergeTargets, currentOperation, getBookAnnotations, lastCreatedHighlightRef,
    readerRef, registerOperation, removeAnnotation, setAnnotations, updateAnnotation,
]);
```

The merge commit block contains no `await`; all fresh-target/registration/liveness checks happen after the single `resolveCfiText` await and before the commit. If a captured target disappeared, became non-text, or moved, or the child was superseded/invalidated, return `cancelled` with no fallback, store/engine write, or UI reset. Rest removal never invokes hook erasure cleanup, UI close, selection clear, or token advance; it clears matching `lastCreatedHighlightRef`/`lastHighlightCreationRef` only. The captured target list is fixed before the await, so a late matching highlight is never merged. `readerRef.current.addAnnotation(updated)` is called synchronously (its text-map seeding happens before its internal await); do not await it inside this no-await commit.

Replace `createHighlightForSelection` with a guarded creator that takes the parent registration and uses the parent's one captured merge target snapshot:

```ts
const createHighlightForSelection = useCallback(async (
    docId: string,
    selection: Pick<ReaderTextSelection, "cfi" | "text" | "sectionIndex">,
    color: HighlightColor,
    parent: OperationRegistration,
    reservedAnnotationId?: string,
): Promise<Annotation | null> => {
    const targets = capturedMergeTargets(parent);
    const result = await mergeSelectionIntoHighlights(
        docId, selection, color, undefined, targets, parent, reservedAnnotationId,
    );
    if (result.status === "merged") return result.annotation;
    if (result.status === "cancelled") return null;
    const annotation = await readerRef.current?.addHighlight?.(selection.cfi, selection.text, color);
    if (!annotation) return null;
    if (!currentOperation(parent) || docIdRef.current !== docId) return null;
    const chapterInfo = getCurrentChapterInfo();
    const annotationWithBookId: Annotation = {
        ...annotation,
        bookId: docId,
        referenceId: annotation.referenceId || docId,
        chapterTitle: annotation.chapterTitle || chapterInfo.chapterTitle,
        chapterIndex: annotation.chapterIndex ?? chapterInfo.chapterIndex,
    };
    addAnnotation(annotationWithBookId);
    if (docIdRef.current === docId) {
        setAnnotations((previous) => [...previous, annotationWithBookId]);
        lastCreatedHighlightRef.current = {
            annotationId: annotationWithBookId.id,
            docId,
            text: selection.text,
            cfi: selection.cfi,
            sectionIndex: selection.sectionIndex,
            timestamp: Date.now(),
        };
    }
    return annotationWithBookId;
}, [
    addAnnotation, capturedMergeTargets, currentOperation, getCurrentChapterInfo,
    lastCreatedHighlightRef, mergeSelectionIntoHighlights, readerRef, setAnnotations,
]);
```

`capturedMergeTargets(registration)` reads the immutable target snapshot bound to the parent at operation start; never call `findMergeTargets` again inside a child. Parent creation registers its selection identity and captured merge target ids before calling the creator, and `registryRef.current.isCurrent(parent)` includes its lineage checks.

Replace `handleHighlightActivated` and `handleTextSelected` with these definitions:

```ts
const handleHighlightActivated = useCallback((selection: ReaderTextSelection) => {
    if (activeTool === "pen" || activeTool === "eraser") return;
    const docId = activeDocId;
    if (!docId) return;
    const fresh = getBookAnnotations(docId);
    const byId = selection.annotationId
        ? fresh.find((annotation) => annotation.id === selection.annotationId)
        : undefined;
    const existing = (byId && isTextAnnotation(byId) ? byId : undefined)
        ?? findAnnotationForSelection(fresh, selection.cfi, selection.text);
    if (!existing) return;
    openHighlightPopoverRecord(
        existing,
        selection.position,
        createOwnedReflowSelection(docId, selection),
    );
}, [activeDocId, activeTool, getBookAnnotations, openHighlightPopoverRecord]);

const handleTextSelected = useCallback(async (selection: ReaderTextSelection) => {
    const docId = activeDocId;
    const cfi = selection.cfi;
    const text = selection.text.trim();
    if (!docId || !cfi || !text) return;
    debug("[Reader] Text selected:", { cfi: cfi.substring(0, 50), text: text.substring(0, 50) });

    if (activeTool === "highlight") {
        const fresh = getBookAnnotations(docId);
        const byId = selection.annotationId
            ? fresh.find((annotation) => annotation.id === selection.annotationId)
            : undefined;
        const existing = (byId && isTextAnnotation(byId) ? byId : undefined)
            ?? findAnnotationForSelection(fresh, cfi, text);
        if (existing) {
            openHighlightPopoverRecord(
                existing,
                selection.position,
                createOwnedReflowSelection(docId, selection),
            );
            return;
        }
        const identity: SelectionIdentity = { sectionIndex: selection.sectionIndex, cfi, text };
        const key = `${docId}::${selectionIdentityKey(identity)}`;
        const targets = findMergeTargets(fresh, cfi);
        selectionInteractionSeqRef.current += 1;
        const attemptId = selectionInteractionSeqRef.current;
        const parent = registerOperation({
            docId,
            keys: [
                selectionTargetKey(docId, identity),
                ...targets.map((target) => annotationTargetKey(docId, target.id)),
            ],
            selectionIdentity: identity,
            mergeTargetIds: targets.map((target) => target.id),
            guardAttemptId: attemptId,
            isAnnotationMutation: true,
        });
        bindMergeTargets(parent, targets);
        if (!beginCreationGuard({ docId, key, attemptId, registration: parent })) return;
        const token = uiTokenRef.current;
        const ownedSelection = createOwnedReflowSelection(docId, selection);
        const created = await createHighlightForSelection(
            docId,
            { cfi, text, sectionIndex: selection.sectionIndex },
            activeHighlightColor,
            parent,
        );
        if (!created) return;
        completeGuard(parent, created.id);
        if (!currentUiToken(parent, token) || docIdRef.current !== docId) return;
        if (!liveTextRecord(docId, created.id)) return;
        const live = readerRef.current?.getSelectionFromDocument?.(selection.sectionIndex) ?? null;
        if (matchesSelectionIdentity(live, identity)) {
            clearOwnedSelection(ownedSelection, false);
        }
        return;
    }

    selectionInteractionSeqRef.current += 1;
    if (activeTool === "pen" || activeTool === "eraser") {
        closeConflictingTargetingUi({ keepNewSelection: true });
        return;
    }
    if (!isSelectionWithinBubbleLimit(text)) {
        closeConflictingTargetingUi({ keepNewSelection: true });
        return;
    }
    openSelectionBubble({ ...selection, text });
}, [
    activeDocId, activeHighlightColor, activeTool, clearOwnedSelection,
    closeConflictingTargetingUi, currentUiToken, debug, getBookAnnotations,
    liveTextRecord, openHighlightPopoverRecord, openSelectionBubble, readerRef,
    registerOperation, bindMergeTargets, createHighlightForSelection,
    completeGuard, selectionIdentityKey,
]);
```

The highlight-tool branch resolves a fresh live highlight before touching the guard and opens the popover through the token-bumping action (which clears its owned selection) without merge or guard access (including inside the 500 ms window). Only a new selection occupies the guard, registers selection identity plus current-store merge ids, and creates through nullable `addHighlight` or merge. A `cancelled` merge or `null` result aborts with no fallback/UI reset; a live result requires current registration, live target, unchanged UI token, and a still-matching current-document selection identity before clearing selection. Non-highlight selections close conflicting targeting UI while keeping the new selection; over-limit and pen/eraser selections keep the new selection and show no bubble.

Replace `handleColorSelect(sessionId, color)`:

```ts
const handleColorSelect = useCallback(async (sessionId: number, color: HighlightColor) => {
    const docId = activeDocId;
    if (!docId) return;
    const slot = slotsRef.current.annotationTarget;
    const session = uiRef.current.colorPickerSessionId;
    if (!slot || slot.kind !== "annotation" || slot.ui !== "popover"
        || slot.sessionId !== sessionId || session !== sessionId) return;
    const target = liveTextRecord(docId, slot.annotationId);
    if (!target) return;
    const registration = registerOperation({
        docId,
        keys: [annotationTargetKey(docId, target.id)],
        selectionIdentity: {
            sectionIndex: extractSectionIndex(target.location) ?? -1,
            cfi: target.location,
            text: (target.selectedText || "").trim(),
        },
        isAnnotationMutation: true,
    });
    const token = uiTokenRef.current;
    if (!currentUiToken(registration, token)) return;
    const updated: Annotation = { ...target, color, updatedAt: new Date() };
    updateAnnotation(target.id, { color, updatedAt: updated.updatedAt });
    if (docIdRef.current === docId) {
        setAnnotations((previous) => previous.map((annotation) => (
            annotation.id === target.id ? updated : annotation
        )));
    }
    try {
        await readerRef.current?.addAnnotation?.(updated);
    } catch {
    }
    const currentSlot = slotsRef.current.annotationTarget;
    if (currentUiToken(registration, token)
        && liveTextRecord(docId, target.id)
        && currentSlot?.ui === "popover"
        && currentSlot.annotationId === target.id
        && currentSlot.sessionId === sessionId
        && uiRef.current.colorPickerSessionId === sessionId) {
        closeHighlightPopoverBySession(sessionId);
    }
}, [
    activeDocId, closeHighlightPopoverBySession, currentUiToken, liveTextRecord,
    readerRef, registerOperation, setAnnotations, updateAnnotation,
]);
```

`handleColorSelect` uses the captured session's live slot and fresh record, updates store/local state, calls `addAnnotation(updated)` in place without a prior `removeHighlight`, and closes only that captured session if registration, target liveness, token, slot, and session still match. Any stale callback performs no color/store/local-state update, close/reset, selection clear, or token advance.

Replace `handleDeleteFromColorPicker(sessionId)`:

```ts
const handleDeleteFromColorPicker = useCallback(async (sessionId: number) => {
    const docId = activeDocId;
    if (!docId) return;
    const slot = slotsRef.current.annotationTarget;
    if (!slot || slot.kind !== "annotation" || slot.ui !== "popover"
        || slot.sessionId !== sessionId || uiRef.current.colorPickerSessionId !== sessionId) return;
    const initial = liveTextRecord(docId, slot.annotationId);
    if (!initial) return;
    const registration = registerOperation({
        docId,
        keys: [annotationTargetKey(docId, initial.id)],
        selectionIdentity: {
            sectionIndex: extractSectionIndex(initial.location) ?? -1,
            cfi: initial.location,
            text: (initial.selectedText || "").trim(),
        },
        isAnnotationMutation: true,
    });
    readerRef.current?.removeHighlightCore?.(initial.id);
    if (!currentOperation(registration) || docIdRef.current !== docId) return;
    const live = liveTextRecord(docId, initial.id);
    if (!live) return;
    removeAnnotation(live.id);
    if (docIdRef.current === docId) {
        setAnnotations((previous) => previous.filter((annotation) => annotation.id !== live.id));
    }
}, [activeDocId, currentOperation, liveTextRecord, readerRef, registerOperation, removeAnnotation, setAnnotations]);
```

The handler deletes the present `Text annotation` once and filters local state under the starting document even when the popover timer later closes UI or changes the token. It never calls a close action, never adds selection clear/token advance, and never deletes when erasure cleanup invalidated the registration or the target is absent/non-text. Confirm-delete still completes exactly one store deletion/local filter/tombstone.

Replace dictionary lookup, dictionary save, and dictionary back with registration/request isolation and guarded result commits:

```ts
const handleLookupWord = useCallback(async (
    word: string,
    origin: DictionaryOrigin,
    captured?: {
        sessionId?: number;
        annotationId?: string | null;
        selectionRequestKey?: string | null;
        selection?: OwnedSelection | null;
        position?: SelectionPosition;
    },
) => {
    const docId = activeDocId;
    const term = word.trim();
    if (!docId || !term) return;
    const existingDictionary = uiRef.current.showColorPicker && uiRef.current.colorPickerMode === "dictionary";
    const currentAnnotationSlot = slotsRef.current.annotationTarget;
    const currentRequestSlot = slotsRef.current.selectionRequest;
    const sessionId = captured?.sessionId
        ?? (existingDictionary ? uiRef.current.colorPickerSessionId : nextUiSession());
    const position = captured?.position ?? uiRef.current.colorPickerPosition;
    let annotationId: string | null = null;
    let targetRecord: Annotation | null = null;
    if (origin === "existing-highlight") {
        const candidateId = captured?.annotationId
            ?? (currentAnnotationSlot?.ui === "dictionary" ? currentAnnotationSlot.annotationId : null);
        if (candidateId) {
            targetRecord = liveTextRecord(docId, candidateId);
            if (!targetRecord) return;
            annotationId = targetRecord.id;
        }
    }
    let nextSlots: AnnotationUiSlots;
    if (origin === "existing-highlight" && annotationId && targetRecord) {
        const owned = captured?.selection
            ?? (currentAnnotationSlot?.ui === "popover" || currentAnnotationSlot?.ui === "dictionary"
                ? currentAnnotationSlot.selection
                : null);
        nextSlots = {
            annotationTarget: setAnnotationTargetSlot(emptyAnnotationUiSlots(), {
                ui: "dictionary",
                annotationId,
                sessionId,
                docId,
                selection: owned,
                keepSelectionOnClose: false,
            }).annotationTarget,
            selectionRequest: null,
        };
    } else if (origin === "selection-bubble") {
        const selectionKey = captured?.selectionRequestKey
            ?? (currentRequestSlot?.ui === "dictionary" ? currentRequestSlot.selectionKey : null);
        if (!selectionKey) return;
        const owned = captured?.selection
            ?? (currentRequestSlot?.ui === "dictionary" ? currentRequestSlot.selection : null);
        nextSlots = {
            annotationTarget: null,
            selectionRequest: setSelectionRequestSlot(emptyAnnotationUiSlots(), {
                ui: "dictionary",
                selectionKey,
                sessionId,
                docId,
                selection: owned ?? null,
            }).selectionRequest,
        };
    } else {
        return;
    }
    const keys: string[] = [dictionaryRequestKey(docId, sessionId)];
    if (annotationId) keys.push(annotationTargetKey(docId, annotationId));
    const nextAnnotationId = annotationId;
    transitionTargetingUi(nextSlots, {
        showColorPicker: true,
        colorPickerMode: "dictionary",
        colorPickerPosition: position,
        colorPickerSessionId: sessionId,
        editingHighlightId: nextAnnotationId,
        activeAnnotation: targetRecord,
        selectedCfi: targetRecord?.location ?? "",
        selectedText: targetRecord?.selectedText ?? "",
        dictionaryOrigin: origin,
        dictionaryLookupTerm: term,
        dictionaryLookupResult: null,
        dictionaryLookupError: null,
        dictionaryLookupLoading: true,
        dictionaryLookupSaved: false,
    }, { keepPreviousSelection: true });
    const token = uiTokenRef.current;
    const registration = registerOperation({
        docId,
        keys,
        isAnnotationMutation: origin === "existing-highlight" && Boolean(nextAnnotationId),
    });
    const targetIsLive = () => origin !== "existing-highlight"
        || !nextAnnotationId
        || Boolean(liveTextRecord(docId, nextAnnotationId));
    const stillCurrent = () => currentUiToken(registration, token) && targetIsLive();
    try {
        const result = await lookupTerm(term, "en");
        if (!stillCurrent()) return;
        publishUi({ dictionaryLookupResult: result });
        if (!result) {
            const error = installedDictionaryCount === 0
                ? "No dictionaries installed. Download one from Settings > Dictionary to look up words offline."
                : "No dictionary result found for this selection.";
            publishUi({ dictionaryLookupError: error });
        }
    } catch {
        if (stillCurrent()) {
            publishUi({ dictionaryLookupError: "Dictionary lookup failed. Install a dictionary in Settings > Dictionary." });
        }
    } finally {
        if (stillCurrent()) publishUi({ dictionaryLookupLoading: false });
    }
}, [
    activeDocId, currentUiToken, installedDictionaryCount, liveTextRecord, lookupTerm,
    nextUiSession, publishUi, registerOperation, transitionTargetingUi,
]);

const handleSaveDictionaryResult = useCallback((sessionId: number) => {
    const docId = activeDocId;
    if (!docId || !vocabularyEnabled) return;
    const state = uiRef.current;
    if (!state.showColorPicker || state.colorPickerMode !== "dictionary"
        || state.colorPickerSessionId !== sessionId || state.dictionaryLookupSaved) return;
    const result = state.dictionaryLookupResult;
    if (!result) return;
    const registration = registryRef.current.latestForKey(dictionaryRequestKey(docId, sessionId));
    if (!registration || !registryRef.current.isCurrent(registration) || docIdRef.current !== docId) return;
    const annotationSlot = slotsRef.current.annotationTarget;
    if (annotationSlot?.ui === "dictionary" && annotationSlot.sessionId === sessionId) {
        if (!liveTextRecord(docId, annotationSlot.annotationId)) return;
    } else {
        const requestSlot = slotsRef.current.selectionRequest;
        if (!requestSlot || requestSlot.ui !== "dictionary" || requestSlot.sessionId !== sessionId) return;
    }
    saveVocabularyTerm(vocabularyTermFromLookup(result));
    if (docIdRef.current !== docId || !registryRef.current.isCurrent(registration)) return;
    publishUi({ dictionaryLookupSaved: true });
}, [activeDocId, liveTextRecord, publishUi, saveVocabularyTerm, vocabularyEnabled]);

const handleDictionaryBack = useCallback((sessionId: number) => {
    const docId = activeDocId;
    if (!docId || uiRef.current.colorPickerSessionId !== sessionId
        || uiRef.current.colorPickerMode !== "dictionary") return false;
    if (uiRef.current.dictionaryOrigin === "selection-bubble") {
        return closeHighlightPopoverBySession(sessionId);
    }
    const slot = slotsRef.current.annotationTarget;
    if (!slot || slot.ui !== "dictionary" || slot.sessionId !== sessionId) return false;
    const nextSlots: AnnotationUiSlots = {
        annotationTarget: setAnnotationTargetSlot(emptyAnnotationUiSlots(), {
            ui: "popover",
            annotationId: slot.annotationId,
            sessionId,
            docId,
            selection: slot.selection,
            keepSelectionOnClose: false,
        }).annotationTarget,
        selectionRequest: null,
    };
    transitionTargetingUi(nextSlots, {
        showColorPicker: true,
        colorPickerMode: "actions",
        colorPickerPosition: uiRef.current.colorPickerPosition,
        colorPickerSessionId: sessionId,
        editingHighlightId: slot.annotationId,
        activeAnnotation: uiRef.current.activeAnnotation,
        selectedCfi: uiRef.current.selectedCfi,
        selectedText: uiRef.current.selectedText,
        dictionaryOrigin: "existing-highlight",
    }, { keepPreviousSelection: true });
    return true;
}, [activeDocId, closeHighlightPopoverBySession, transitionTargetingUi]);
```

`transitionTargetingUi` performs the single synchronous open/update transition and token bump; the lookup token is captured immediately after it. Bound existing-highlight dictionary lookup registers its resolved annotation id plus the request token; selection-bubble dictionary lookup registers only its request token (not an annotation mutation and not a selection identity), so annotation erasure never cancels it. Repeat lookup inside an open dictionary reuses the same session id, superseding the older lookup on the same request key. Result/error/loading/saved writes use `publishUi` and never advance the token; they check registration, target liveness, starting document, and current UI session/slot. `handleSaveDictionaryResult` resolves the current dictionary registration by `dictionaryRequestKey(activeDocId, sessionId)` and checks currency, target liveness, and the matching session/slot before writing `dictionaryLookupSaved: true`. `handleDictionaryBack` returns a bound dictionary to actions on the same popover session by updating the slot type, and closes a selection-bubble dictionary through its owned session close.
Replace the copy/define/bubble handlers with resolver-only or request-owned definitions:

```ts
const handleCopySelectedHighlight = useCallback((sessionId: number) => {
    const slot = slotsRef.current.annotationTarget;
    if (!slot || slot.ui !== "popover" || slot.sessionId !== sessionId
        || uiRef.current.colorPickerSessionId !== sessionId) return;
    const target = resolveLiveTextTarget({ pinnedId: slot.annotationId });
    const text = target?.selectedText?.trim();
    if (text) copySelectionText(text);
}, [copySelectionText, resolveLiveTextTarget]);

const handleDefineSelection = useCallback((sessionId: number) => {
    const slot = slotsRef.current.annotationTarget;
    if (!slot || (slot.ui !== "popover" && slot.ui !== "dictionary")
        || slot.sessionId !== sessionId || uiRef.current.colorPickerSessionId !== sessionId) return;
    const target = resolveLiveTextTarget({ pinnedId: slot.annotationId });
    const word = target?.selectedText?.trim();
    if (!target || !word) return;
    void handleLookupWord(word, "existing-highlight", {
        annotationId: target.id,
        position: uiRef.current.colorPickerPosition,
        selection: slot.selection,
    });
}, [handleLookupWord, resolveLiveTextTarget]);

const handleReflowDefine = useCallback(() => {
    const slot = slotsRef.current.selectionRequest;
    const selection = uiRef.current.reflowSelection;
    if (!slot || slot.ui !== "selectionBubble" || !selection) return;
    const captured = {
        selectionRequestKey: slot.selectionKey,
        selection: slot.selection,
        position: selection.position,
    };
    selectionInteractionSeqRef.current += 1;
    closeSelectionBubble();
    void handleLookupWord(selection.text, "selection-bubble", captured);
}, [closeSelectionBubble, handleLookupWord]);

const handleReflowCopy = useCallback(() => {
    const slot = slotsRef.current.selectionRequest;
    const selection = uiRef.current.reflowSelection;
    if (!slot || slot.ui !== "selectionBubble" || !selection) return;
    const text = selection.text;
    selectionInteractionSeqRef.current += 1;
    closeSelectionBubble();
    copySelectionText(text);
}, [closeSelectionBubble, copySelectionText]);

const handlePdfDefine = useCallback(() => {
    const slot = slotsRef.current.selectionRequest;
    const selection = pdfSelectionRef.current;
    if (!slot || slot.ui !== "selectionBubble" || !selection
        || slot.selection?.kind !== "pdf") return;
    const captured = {
        selectionRequestKey: slot.selectionKey,
        selection: slot.selection,
        position: selection.position,
    };
    closePdfSelection();
    void handleLookupWord(selection.text, "selection-bubble", captured);
}, [closePdfSelection, handleLookupWord]);

const handlePdfCopy = useCallback(() => {
    const slot = slotsRef.current.selectionRequest;
    const selection = pdfSelectionRef.current;
    if (!slot || slot.ui !== "selectionBubble" || !selection
        || slot.selection?.kind !== "pdf") return;
    const text = selection.text;
    closePdfSelection();
    copySelectionText(text);
}, [closePdfSelection, copySelectionText]);
```

Selection-bubble Define/Copy bypass the annotation resolver: Define closes the bubble through its owned close action (clearing only its owned selection), copies the captured position, and starts a dictionary request lookup; Copy copies captured text and closes through the token-bumping close action. A stale click after the slot closed no-ops.


Add `handleAddNote` and replace `handleSaveNote(sessionId, noteContent)` with the per-session single-flight handler below. The bound editor reads only the fresh pinned `editingHighlightId`; the unbound new-highlight editor captures merge targets once at Save start, merges even for an empty/whitespace note, and creates with a pre-generated id only without targets, writing store/local state synchronously, then calling engine `addAnnotation(annotation)` (not `addHighlight`) and recording the generated id as the guard result:

```ts
const handleAddNote = useCallback((sessionId: number) => {
    const opened = openNoteEditorFromPopover(sessionId);
    if (opened !== null) debug("[Reader] Opening note editor session:", opened);
}, [debug, openNoteEditorFromPopover]);

const handleSaveNote = useCallback(async (sessionId: number, noteContent: string) => {
    const docId = activeDocId;
    if (!docId || !uiRef.current.showNoteEditor
        || uiRef.current.noteEditorSessionId !== sessionId) return;
    if (saveInFlightSessionsRef.current.has(sessionId)) return;
    const annotationSlot = slotsRef.current.annotationTarget;
    const requestSlot = slotsRef.current.selectionRequest;
    const boundSlot = annotationSlot?.ui === "noteEditor" && annotationSlot.sessionId === sessionId
        ? annotationSlot
        : null;
    const newSlot = !boundSlot && requestSlot?.ui === "noteEditor" && requestSlot.sessionId === sessionId
        ? requestSlot
        : null;
    if (!boundSlot && !newSlot) return;
    saveInFlightSessionsRef.current.add(sessionId);
    const token = uiTokenRef.current;
    const trimmedNote = noteContent.trim();
    try {
        if (boundSlot) {
            const pinnedId = uiRef.current.editingHighlightId;
            if (!pinnedId || boundSlot.annotationId !== pinnedId) return;
            const pinned = liveTextRecord(docId, pinnedId);
            if (!pinned) return;
            const registration = registerOperation({
                docId,
                keys: [annotationTargetKey(docId, pinned.id)],
                selectionIdentity: {
                    sectionIndex: extractSectionIndex(pinned.location) ?? -1,
                    cfi: pinned.location,
                    text: (pinned.selectedText || "").trim(),
                },
                isAnnotationMutation: true,
            });
            if (!currentOperation(registration) || docIdRef.current !== docId) return;
            const type = trimmedNote ? "note" : "highlight";
            const updated: Annotation = {
                ...pinned,
                type,
                noteContent: trimmedNote || undefined,
                updatedAt: new Date(),
            };
            updateAnnotation(pinned.id, {
                type,
                noteContent: trimmedNote || undefined,
                updatedAt: updated.updatedAt,
            });
            if (docIdRef.current === docId) {
                setAnnotations((previous) => previous.map((annotation) => (
                    annotation.id === pinned.id ? updated : annotation
                )));
            }
            try {
                await readerRef.current?.addAnnotation?.(updated);
            } catch {
            }
            const currentSlot = slotsRef.current.annotationTarget;
            if (currentUiToken(registration, token)
                && liveTextRecord(docId, pinned.id)
                && currentSlot?.ui === "noteEditor"
                && currentSlot.annotationId === pinned.id
                && currentSlot.sessionId === sessionId
                && uiRef.current.noteEditorSessionId === sessionId) {
                closeNoteEditorBySession(sessionId);
            }
            return;
        }

        const selectedCfi = uiRef.current.selectedCfi;
        const requestIdentity = newSlot?.selection?.kind === "reflow"
            ? newSlot.selection.identity
            : null;
        const selectedText = (uiRef.current.selectedText || requestIdentity?.text || "").trim();
        if (!selectedCfi || !selectedText) return;
        const identity: SelectionIdentity = {
            sectionIndex: requestIdentity?.sectionIndex ?? extractSectionIndex(selectedCfi) ?? -1,
            cfi: selectedCfi,
            text: selectedText,
        };
        if (identity.sectionIndex < 0) return;
        const fresh = getBookAnnotations(docId);
        const targets = findMergeTargets(fresh, selectedCfi);
        const color = uiRef.current.pendingHighlightColor ?? "yellow";
        const key = `${docId}::${selectionIdentityKey(identity)}`;
        const generatedId = crypto.randomUUID();
        const attemptId = selectionInteractionSeqRef.current + 1;
        selectionInteractionSeqRef.current = attemptId;
        const parent = registerOperation({
            docId,
            keys: [
                selectionTargetKey(docId, identity),
                annotationTargetKey(docId, generatedId),
                ...targets.map((target) => annotationTargetKey(docId, target.id)),
            ],
            selectionIdentity: identity,
            guardAttemptId: attemptId,
            reservedAnnotationId: generatedId,
            mergeTargetIds: targets.map((target) => target.id),
            isAnnotationMutation: true,
        });
        bindMergeTargets(parent, targets);
        if (!currentOperation(parent) || docIdRef.current !== docId) return;
        beginCreationGuard({
            docId,
            key,
            attemptId,
            registration: parent,
            reservedAnnotationId: generatedId,
        });

        if (targets.length > 0) {
            const outcome = await mergeSelectionIntoHighlights(
                docId,
                { cfi: selectedCfi, text: selectedText, sectionIndex: identity.sectionIndex },
                color,
                trimmedNote || undefined,
                targets,
                parent,
                generatedId,
            );
            if (!currentOperation(parent) || docIdRef.current !== docId) return;
            if (outcome.status === "cancelled") return;
            if (outcome.status === "merged") {
                completeGuard(parent, outcome.annotation.id);
                const live = readerRef.current?.getSelectionFromDocument?.(identity.sectionIndex) ?? null;
                const currentRequest = slotsRef.current.selectionRequest;
                if (currentUiToken(parent, token)
                    && liveTextRecord(docId, outcome.annotation.id)
                    && currentRequest?.ui === "noteEditor"
                    && currentRequest.sessionId === sessionId
                    && uiRef.current.noteEditorSessionId === sessionId
                    && matchesSelectionIdentity(live, identity)) {
                    closeNoteEditorBySession(sessionId);
                }
                return;
            }
        }

        if (!currentOperation(parent) || docIdRef.current !== docId) return;
        const chapterInfo = getCurrentChapterInfo();
        const annotation: Annotation = {
            id: generatedId,
            bookId: docId,
            referenceId: docId,
            type: trimmedNote ? "note" : "highlight",
            location: selectedCfi,
            selectedText,
            color,
            noteContent: trimmedNote || undefined,
            chapterTitle: chapterInfo.chapterTitle,
            chapterIndex: chapterInfo.chapterIndex,
            createdAt: new Date(),
        };
        addAnnotation(annotation);
        if (docIdRef.current === docId) {
            setAnnotations((previous) => [...previous, annotation]);
            lastCreatedHighlightRef.current = {
                annotationId: annotation.id,
                docId,
                text: selectedText,
                cfi: selectedCfi,
                sectionIndex: identity.sectionIndex,
                timestamp: Date.now(),
            };
        }
        try {
            const pendingAdd = readerRef.current?.addAnnotation?.(annotation);
            completeGuard(parent, annotation.id);
            await pendingAdd;
        } catch {
        }
        const live = readerRef.current?.getSelectionFromDocument?.(identity.sectionIndex) ?? null;
        const currentRequest = slotsRef.current.selectionRequest;
        if (currentUiToken(parent, token)
            && liveTextRecord(docId, annotation.id)
            && currentRequest?.ui === "noteEditor"
            && currentRequest.sessionId === sessionId
            && uiRef.current.noteEditorSessionId === sessionId
            && matchesSelectionIdentity(live, identity)) {
            closeNoteEditorBySession(sessionId);
        }
    } finally {
        saveInFlightSessionsRef.current.delete(sessionId);
    }
}, [
    activeDocId, addAnnotation, beginCreationGuard, bindMergeTargets,
    closeNoteEditorBySession, completeGuard, currentOperation, currentUiToken,
    getBookAnnotations, getCurrentChapterInfo, lastCreatedHighlightRef, liveTextRecord,
    mergeSelectionIntoHighlights, readerRef, registerOperation, setAnnotations,
]);
```

Bound mode never falls through to the selection or recreate a deleted record; it updates in place and never calls `removeHighlight` or `findAnnotationForSelection`. True new-highlight mode ignores the annotation resolver, captures targets once before any note-content gate, merges even for empty/whitespace text, and creates a plain highlight without `noteContent` only when there are no targets. A `cancelled` merge aborts before creation; an ordinary guard failure still lets a live current save complete editor close/selection clear. Because the generated id is a registration key and `reservedAnnotationId`, erasure/supersession during the engine await invalidates the parent and prevents any late map/engine/UI mutation; an unbound editor whose save is cancelled keeps its draft. Merge `merged` base id (never `generatedId`) is recorded in the guard and used for post-await liveness.

Add `handleBookmarkFromSelection` and replace `dictionaryView`:

```ts
const handleBookmarkFromSelection = useCallback((sessionId: number) => {
    const docId = activeDocId;
    if (!docId || uiRef.current.colorPickerSessionId !== sessionId) return;
    const slot = slotsRef.current.annotationTarget;
    if (!slot || (slot.ui !== "popover" && slot.ui !== "dictionary")
        || slot.sessionId !== sessionId) return;
    const target = resolveLiveTextTarget({ pinnedId: slot.annotationId });
    if (!target || !target.location) return;
    const chapterInfo = getCurrentChapterInfo();
    const annotation: Annotation = {
        id: crypto.randomUUID(),
        bookId: docId,
        referenceId: docId,
        type: "bookmark",
        location: target.location,
        selectedText: target.selectedText,
        chapterTitle: chapterInfo.chapterTitle,
        chapterIndex: chapterInfo.chapterIndex,
        createdAt: new Date(),
    };
    addAnnotation(annotation);
    if (docIdRef.current === docId) {
        setAnnotations((previous) => [...previous, annotation]);
    }
    closeHighlightPopoverBySession(sessionId);
}, [
    activeDocId, addAnnotation, closeHighlightPopoverBySession,
    getCurrentChapterInfo, resolveLiveTextTarget, setAnnotations,
]);

const dictionaryView = useMemo(() => ({
    term: ui.dictionaryLookupTerm,
    result: ui.dictionaryLookupResult,
    loading: ui.dictionaryLookupLoading,
    error: ui.dictionaryLookupError,
    saved: ui.dictionaryLookupSaved,
    canSaveToVocabulary: vocabularyEnabled,
    saveDisabledMessage: "Enable Vocabulary Builder in Settings to save terms.",
    onSave: () => handleSaveDictionaryResult(ui.colorPickerSessionId),
    onLookupTerm: (term: string) => {
        void handleLookupWord(term, ui.dictionaryOrigin, { sessionId: ui.colorPickerSessionId });
    },
    onBack: () => { void handleDictionaryBack(ui.colorPickerSessionId); },
}), [
    ui.colorPickerSessionId, ui.dictionaryLookupError, ui.dictionaryLookupLoading,
    ui.dictionaryLookupResult, ui.dictionaryLookupSaved, ui.dictionaryLookupTerm,
    ui.dictionaryOrigin, vocabularyEnabled, handleSaveDictionaryResult,
    handleLookupWord, handleDictionaryBack,
]);
```

`dictionaryView` callbacks bind the current session id so both reflow and PDF dictionary popovers use explicit session keys and session-bound actions. `handleBookmarkFromSelection` reads the fresh pinned target and closes the captured session only after creating the bookmark.

End `useReaderAnnotationsAndDictionary` with this return object (no raw setters, no `clearPdfSelection`, no `clearReflowSelection`):

```ts
return {
    showColorPicker: ui.showColorPicker,
    colorPickerMode: ui.colorPickerMode,
    colorPickerPosition: ui.colorPickerPosition,
    popoverSessionId: ui.colorPickerSessionId,
    selectedText: ui.selectedText,
    activeAnnotation: ui.activeAnnotation,
    editingHighlightId: ui.editingHighlightId,
    showNoteEditor: ui.showNoteEditor,
    noteEditorPosition: ui.noteEditorPosition,
    noteEditorSessionId: ui.noteEditorSessionId,
    editingNote: ui.editingNote,
    dictionaryView,
    reflowSelection: ui.reflowSelection,
    pdfSelection,
    handleTextSelected,
    handleHighlightActivated,
    handleTextSelectionCleared,
    handleSelectionInteractionStart,
    handleSelectionDragConfirmed,
    handleDefineSelection,
    handlePdfDefine,
    handlePdfCopy,
    handleReflowDefine,
    handleReflowCopy,
    handleCopySelectedHighlight,
    handleColorSelect,
    handleAddNote,
    handleSaveNote,
    handleSaveDictionaryResult,
    handleBookmarkFromSelection,
    handleAddPageBookmark,
    handleDeleteFromColorPicker,
    cleanupErasedAnnotationByTarget,
    resetTargetingUiForTransition,
    closeMenuSelectionBubble,
    closeHighlightPopoverBySession,
    closeNoteEditorBySession,
    closeHighlightPopover,
    closeSelectionBubble,
    closePdfSelection,
};
```

Add tests to `tests/reflow-highlight-tool.test.tsx` and `tests/reader-ink-wiring.test.tsx` for every async case in tasks 3.1–3.2: target supersession; older-vs-newer dictionary lookup; bound dictionary id retention vs selection-bubble survival; dictionary save guarded by current registration/slot/target and no token bump; save single-flight/retry; generated-id `addAnnotation` before await and stale post-await UI no-op (persistence/guard still completes); UI-token changes completing persistence/guard with no UI reset; merge `merged`/`none`/`cancelled`; target erased/superseded during `resolveCfiText`; empty/whitespace merge-vs-create; pre-generated id absent on merged outcome; merge rest removal cleanup/guard clear with no registry invalidation/UI/token changes; erasure during color/save/merge awaits leaving no resurrected highlight; exact-location duplicate sweep and tombstone count; history untouched; document-bound local writes; guard reset on document switch/unmount; highlight-tool fresh live highlight popover inside 500 ms guard without merge; ordinary guard failure with live current target completing editor reset/selection clear; stale selection completion not closing a newer popover/clearing a newer selection. Run:

```powershell
pnpm test tests/reflow-highlight-tool.test.tsx tests/reader-ink-wiring.test.tsx
```

Expected: pass after Step 3.6 adds `removeHighlightCore` to the handle and updates mocks; do not commit until Step 3.9 verification.

- [ ] **Step 3.6: Centralize deletion ownership, batch erasure callbacks, panel delegation, and nullable `addHighlight`**

Expose the synchronous text-removal core on the engine handle. In `foliate-engine.ts` add the public method next to `removeHighlight`:

```ts
    public removeHighlightCore(id: string): void {
        this.removeTextAnnotationCore(id);
    }
```

In `useDocumentReader.ts` add `removeHighlightCore: (id: string) => void;` to the return type and change `addHighlight` to nullable (`Promise<Annotation | null>`):

```ts
    const addHighlight = useCallback(async (cfi: string, text: string, color: HighlightColor): Promise<Annotation | null> => {
        const engine = engineRef.current;
        if (!engine) throw new Error('Engine not initialized');
        const annotation = await engine.addHighlight(cfi, text, color);
        if (!annotation) return null;
        setDataState(prev => ({ ...prev, annotations: engine.getAnnotations() }));
        return annotation;
    }, []);

    const removeHighlightCore = useCallback((id: string) => {
        const engine = engineRef.current;
        if (!engine) return;
        engine.removeHighlightCore(id);
        setDataState(prev => ({ ...prev, annotations: engine.getAnnotations() }));
    }, []);
```

Include `removeHighlightCore` in the hook's returned `useMemo` object and dependency list. In `ReaderViewport.tsx`, destructure `removeHighlightCore` from `useDocumentReader`, add `removeHighlightCore: (id: string) => void;` to `ReaderViewportHandle`, change `ReaderViewportHandle.addHighlight` to `Promise<Annotation | null>`, expose `removeHighlightCore: (id: string) => removeHighlightCore(id)`, and add the dep. Add `onHighlightRemove?: (removed: Annotation[]) => void;` to `ReaderViewportProps`, keep a latest-ref next to `onInkAnnotationRemoveRef`, and pass it in `setInkDrawing`:

```ts
    const onHighlightRemoveRef = useRef(onHighlightRemove);
    onHighlightRemoveRef.current = onHighlightRemove;
    // inside setInkDrawing:
        onHighlightRemove: (removed) => {
            if (removed.length > 0) onHighlightRemoveRef.current?.(removed);
        },
```

Update typed handle mocks in `tests/reflow-gesture-runtime.test.tsx`, `tests/reader-viewport-scrollbar.test.tsx`, and other tests to include `addHighlight: Promise<Annotation | null>` and `removeHighlightCore: (id) => void`.

Replace `removeAnnotationFromPanel` in `ink-reader.ts` with the fresh-snapshot single router (no stale annotations array):

```ts
export interface RemoveAnnotationFromPanelContext {
    annotationId: string;
    activeDocId: string | null;
    isPdfFormat: boolean;
    getBookAnnotations: (bookId: string) => readonly Annotation[];
    onPdfRemove: (id: string) => void;
    onTextRemove: (record: Annotation) => void;
    onInkRemove: (record: Annotation) => void;
    onBookmarkOrOtherRemove: (record: Annotation) => void;
}

export function removeAnnotationFromPanel(
    context: RemoveAnnotationFromPanelContext,
): "absent" | "pdf" | "ink" | "text" | "other" {
    const { annotationId, activeDocId, isPdfFormat, getBookAnnotations } = context;
    const fresh = activeDocId ? getBookAnnotations(activeDocId) : [];
    const record = fresh.find((annotation) => annotation.id === annotationId);
    if (!record) return "absent";
    if (isPdfFormat) {
        context.onPdfRemove(record.id);
        return "pdf";
    }
    if (isInkAnnotation(record)) {
        context.onInkRemove(record);
        return "ink";
    }
    if (isTextAnnotation(record)) {
        context.onTextRemove(record);
        return "text";
    }
    context.onBookmarkOrOtherRemove(record);
    return "other";
}
```

Update the import to include `isTextAnnotation` from `../../../core/lib/ink-annotation`. Also guard the shared reflow/comic direct ink-removal helper with an optional fresh lookup so Reader's direct eraser callback never records history or tombstones an absent id:

```ts
export function applyReaderReflowInkRemove(
    annotation: Annotation,
    handlers: ReaderInkMutationHandlers,
    lookupFresh?: (id: string) => Annotation | null,
): void {
    const fresh = lookupFresh ? lookupFresh(annotation.id) : annotation;
    if (!fresh || !isInkAnnotation(fresh)) return;
    handlers.recordHistory({ kind: "remove", annotation: fresh });
    handlers.applyRemove(fresh.id);
}
```

In `ReaderAnnotationsPanel.tsx` replace `handleDelete` with delegation only, never pre-mutating:

```tsx
    const handleDelete = (annotation: Annotation) => {
        if (onDelete) {
            onDelete(annotation.id);
            return;
        }
        const fresh = useLibraryStore.getState().getBookAnnotations(bookId)
            .find((candidate) => candidate.id === annotation.id);
        if (!fresh) return;
        removeAnnotationAction(annotation.id);
    };
```

Panel-local fallback is used only when no callback is mounted and runs once; the fresh presence check uses the current library store, so absent ids no-op without a tombstone. No `isInkAnnotation` branch remains in `handleDelete`.

In `Reader.tsx`, implement the single Reader deletion owner and replace the existing `handleReflowInkRemove` with the fresh direct-ink guard below. Import `isTextAnnotation` alongside the existing `isInkAnnotation` import from `../../core/lib/ink-annotation`:

```ts
    const handlePdfAnnotationRemove = useCallback((annotationId: string) => {
        const docId = activeDocId;
        if (!docId) return;
        const fresh = getBookAnnotations(docId).find((annotation) => annotation.id === annotationId);
        if (!fresh) return;
        if (isInkAnnotation(fresh)) {
            recordInkHistory({ kind: "remove", annotation: fresh });
        }
        removeAnnotation(fresh.id);
        if (activeDocId === docId) {
            setAnnotations((previous) => previous.filter((annotation) => annotation.id !== fresh.id));
        }
    }, [activeDocId, getBookAnnotations, recordInkHistory, removeAnnotation]);

    const handleTextAnnotationRemove = useCallback((docId: string, id: string, engineAlreadyRemoved: boolean) => {
        const record = getBookAnnotations(docId).find((annotation) => annotation.id === id);
        if (!record || !isTextAnnotation(record)) return false;
        if (!engineAlreadyRemoved) {
            readerRef.current?.removeHighlightCore?.(id);
        }
        removeAnnotation(record.id);
        if (activeDocId === docId) {
            setAnnotations((previous) => previous.filter((annotation) => annotation.id !== record.id));
        }
        cleanupErasedAnnotationByTarget(docId, record.id, record);
        return true;
    }, [activeDocId, cleanupErasedAnnotationByTarget, getBookAnnotations, readerRef, removeAnnotation]);

    const handleAnnotationDeleteOwner = useCallback((annotationId: string) => {
        const docId = activeDocId;
        if (!docId) return;
        removeAnnotationFromPanel({
            annotationId,
            activeDocId: docId,
            isPdfFormat,
            getBookAnnotations,
            onPdfRemove: handlePdfAnnotationRemove,
            onTextRemove: (record) => { handleTextAnnotationRemove(docId, record.id, false); },
            onInkRemove: (record) => {
                if (isPdfFormat) return;
                recordInkHistory({ kind: "remove", annotation: record });
                applyInkAnnotationRemove(record.id);
            },
            onBookmarkOrOtherRemove: (record) => {
                removeAnnotation(record.id);
                if (activeDocId === docId) {
                    setAnnotations((previous) => previous.filter((annotation) => annotation.id !== record.id));
                }
            },
        });
    }, [
        activeDocId, applyInkAnnotationRemove, getBookAnnotations, handlePdfAnnotationRemove,
        handleTextAnnotationRemove, isPdfFormat, recordInkHistory, removeAnnotation,
    ]);

    const handleReflowInkRemove = useCallback((annotation: Annotation) => {
        const docId = activeDocId;
        if (!docId) return;
        applyReaderReflowInkRemove(annotation, {
            applyAdd: applyInkAnnotationAdd,
            applyRemove: applyInkAnnotationRemove,
            recordHistory: recordInkHistory,
        }, (id) => {
            const record = getBookAnnotations(docId).find((candidate) => candidate.id === id);
            return record && isInkAnnotation(record) ? record : null;
        });
    }, [
        activeDocId, applyInkAnnotationAdd, applyInkAnnotationRemove,
        getBookAnnotations, recordInkHistory,
    ]);
```

`handleAnnotationDeleteOwner` is the panel `onDelete`; no separate alias is needed. The router takes one fresh snapshot: PDF routes before any reflow text predicate; absent ids no-op with no store removal/filter/tombstone/history/cleanup; reflow text runs `handleTextAnnotationRemove` once (shared sync core + one delete/filter/tombstone + one hook cleanup); bookmark/other runs one delete/filter/tombstone; ink runs one history + mutation; PDF/ink direct callbacks skip absent records.

Add `handleReflowHighlightRemove` and its latest ref. It runs once per engine click/drag batch, merges engine-removed ids with exact-location duplicate text records from the authoritative store snapshot, dedupes, and never calls engine removal/history:

```ts
    const handleReflowHighlightRemove = useCallback((removed: Annotation[]) => {
        const docId = activeDocId;
        if (!docId || removed.length === 0) return;
        const snapshot = getBookAnnotations(docId);
        const ids = new Set<string>();
        const locations = new Set<string>();
        for (const annotation of removed) {
            if (annotation.id) ids.add(annotation.id);
            if (annotation.location) locations.add(annotation.location);
        }
        for (const annotation of snapshot) {
            if (isTextAnnotation(annotation) && annotation.location && locations.has(annotation.location)) {
                ids.add(annotation.id);
            }
        }
        for (const id of ids) {
            const record = snapshot.find((annotation) => annotation.id === id);
            if (!record || !isTextAnnotation(record)) continue;
            removeAnnotation(record.id);
            if (activeDocId === docId) {
                setAnnotations((previous) => previous.filter((annotation) => annotation.id !== record.id));
            }
            cleanupErasedAnnotationByTarget(docId, record.id, record);
        }
    }, [activeDocId, cleanupErasedAnnotationByTarget, getBookAnnotations, removeAnnotation]);

    const onHighlightRemoveRef = useRef(handleReflowHighlightRemove);
    onHighlightRemoveRef.current = handleReflowHighlightRemove;
```

Add `onHighlightRemove={(removed) => onHighlightRemoveRef.current(removed)}` to the existing `<ReaderViewport>` props. The handler sweeps exact-location text records by strict `===` (never prefix), never calls `readerRef.current.removeHighlight`, never calls `recordInkHistory`, and only deletes/filters/cleans ids present as text in the snapshot. Store-absent or non-text engine ids get no deletion/tombstone/cleanup. `applyInkAnnotationRemove`/raw Undo/Redo stay unguarded.

Add the hook cleanup callback in `useReaderAnnotationsAndDictionary.ts` and return it exactly as `cleanupErasedAnnotationByTarget(docId, id, erasedRecord?)`:

```ts
const cleanupErasedAnnotationByTarget = useCallback((
    docId: string,
    annotationId: string,
    erasedRecord?: Annotation,
) => {
    const created = lastCreatedHighlightRef.current?.annotationId === annotationId
        ? lastCreatedHighlightRef.current
        : null;
    const guardBefore = lastHighlightCreationRef.current;
    const guardRegistration = guardBefore?.registration ?? null;
    const guardIdentity = guardBefore && guardRegistration
        && (guardBefore.resultAnnotationId === annotationId
            || guardBefore.reservedAnnotationId === annotationId)
        ? guardRegistration.selectionIdentity ?? null
        : null;
    const erasedIdentity: SelectionIdentity | null = erasedRecord && isTextAnnotation(erasedRecord)
        ? {
            sectionIndex: extractSectionIndex(erasedRecord.location) ?? -1,
            cfi: erasedRecord.location,
            text: (erasedRecord.selectedText || "").trim(),
        }
        : created
            ? { sectionIndex: created.sectionIndex, cfi: created.cfi, text: created.text.trim() }
            : guardIdentity;
    const invalidated = registryRef.current.invalidateForErasedAnnotation(
        docId,
        annotationId,
        erasedIdentity,
    );
    if (lastCreatedHighlightRef.current?.annotationId === annotationId) {
        lastCreatedHighlightRef.current = null;
    }
    const guard = lastHighlightCreationRef.current;
    if (guard) {
        const registration = guard.registration;
        const invalidatedGuard = invalidated.some((entry) => (
            entry.token === registration.token
        ));
        const guardIdMatched = guard.resultAnnotationId === annotationId
            || guard.reservedAnnotationId === annotationId
            || registration.reservedAnnotationId === annotationId
            || registration.mergeTargetIds.has(annotationId);
        const guardAttemptMatched = invalidatedGuard
            && registration.guardAttemptId !== undefined
            && registration.guardAttemptId === guard.attemptId;
        if (guardIdMatched || guardAttemptMatched) {
            lastHighlightCreationRef.current = null;
        }
    }
    const annotationSlot = annotationSlotMatches(slotsRef.current, annotationId);
    const matchesEditing = uiRef.current.editingHighlightId === annotationId
        || uiRef.current.activeAnnotation?.id === annotationId;
    if (!annotationSlot && !matchesEditing) return;
    if (annotationSlot) {
        const layer: TargetingUiKind = annotationSlot.ui === "noteEditor"
            ? "noteEditor"
            : annotationSlot.ui === "dictionary"
                ? "dictionary"
                : "popover";
        const closed = closeLayer(layer, {
            keepSelection: annotationSlot.keepSelectionOnClose,
            advance: true,
        });
        if (!closed) {
            slotsRef.current = emptyAnnotationUiSlots();
            applyUiTransition(resetTargetFields(), true);
        }
        return;
    }
    slotsRef.current = emptyAnnotationUiSlots();
    applyUiTransition(resetTargetFields(), true);
}, [applyUiTransition, closeLayer, lastCreatedHighlightRef, resetTargetFields]);
```

Cleanup always invalidates target-keyed registrations for the erased id and, only for annotation create/mutate operations, registrations matching the erased selection identity; selection-bubble dictionary requests stay current. It advances the UI token only when a current annotation-target slot matches (or transient fields still name the erased annotation) and UI is actually closed/reset; unrelated cleanup leaves the token unchanged and never closes a selection-bubble dictionary. A matched bound NoteEditor keeps selection; popover/dictionary clears only its still-matching owned selection. Matching uses the annotation-target slot only (never a selection-request slot); a true new-highlight editor has `editingHighlightId: null` and no annotation slot, so it stays open. Guard reset uses recorded result/reserved id, merge target ids, or matching invalidated owning registration's attempt.

Update existing tests for nullable `addHighlight` (a `null` result aborts persistence/local state) and nullable typed mocks. Extend `tests/ink-integration.test.tsx`, `tests/reader-ink-live-sync.test.tsx`, and `tests/reader-ink-wiring.test.tsx` for all cases in tasks 3.1–3.2: one batch callback yields one tombstone/cleanup per store-present text id; store duplicates swept/deduped; absent/non-text engine ids preserved without deletion/tombstone/cleanup; prefix location preserved; panel delegates once before mutation; panel-local fallback checks fresh presence; panel reflow text runs shared core/delete/filter/tombstone/cleanup once and closes only matching bound popover/dictionary/editor; bookmark/non-text does one store delete/filter/tombstone; absent ids no-op; PDF text highlights route only to PDF owner; PDF/ink present deletion single owner/tombstone, absent skip; direct repeated PDF hits single delete/history; direct ink eraser fresh-absent no history/tombstone; popover/color-picker deletion no extra cleanup/close/token; confirm-close still one deletion/local filter/tombstone; RSS deletion/tombstone; reload leaves no resurrected/duplicate highlight. Run:

```powershell
pnpm test tests/ink-integration.test.tsx tests/reader-ink-live-sync.test.tsx tests/reader-ink-wiring.test.tsx tests/reflow-highlight-tool.test.tsx tests/pdf-text-selection.test.ts
pnpm typecheck
```

Expected: pass after Step 3.7 completes Reader tool/close wiring and typed mocks.

- [ ] **Step 3.7: Unify tool transitions, reset the annotation controller at document boundaries, remove passive cleanup, and wire session callbacks**

In `useReaderAnnotationController.ts`, accept `docId?: string | null` in `AnnotationControllerOptions`. Add `const docId = options.docId ?? null;` and `const docIdRef = useRef(docId);` next to the state refs. Immediately after all hook declarations and before any commit, reset the document-bound controller state synchronously when the document changes:

```ts
    const docId = options.docId ?? null;
    const docIdRef = useRef(docId);
    const [panelOpen, setPanelOpen] = useState(false);
    const [activeTool, setActiveTool] = useState<ReaderAnnotationTool>(options.activeTool ?? "none");
    const [inkColor, setInkColorState] = useState<HighlightColor>(options.inkColor ?? INK_DEFAULT_COLOR);
    const [inkWidth, setInkWidthState] = useState<InkWidthLevel>(options.inkWidth ?? INK_DEFAULT_WIDTH);
    const [historyCounts, setHistoryCounts] = useState({ undo: 0, redo: 0 });
    const inkColorRef = useRef<HighlightColor>(inkColor);
    const inkWidthRef = useRef<InkWidthLevel>(inkWidth);
    const undoStackRef = useRef<InkHistoryOperation[]>([]);
    const redoStackRef = useRef<InkHistoryOperation[]>([]);
    const actionsRef = useRef<InkHistoryActions | undefined>(options.actions);
    actionsRef.current = options.actions;

    if (docIdRef.current !== docId) {
        docIdRef.current = docId;
        undoStackRef.current = [];
        redoStackRef.current = [];
        setActiveTool("none");
        setPanelOpen(false);
        setHistoryCounts({ undo: 0, redo: 0 });
    }
```

Guard every document-bound callback with the captured document id so an old closure no-ops after a switch instead of mutating the new document's controller state. Keep preference setters (`setInkColor`/`setInkWidth`) and settings-sync effects for ink color/width only:

```ts
    const openPanel = useCallback(() => {
        if (docIdRef.current !== docId) return;
        setPanelOpen(true);
    }, [docId]);

    const closePanel = useCallback(() => {
        if (docIdRef.current !== docId) return;
        setPanelOpen(false);
    }, [docId]);

    const togglePanel = useCallback(() => {
        if (docIdRef.current !== docId) return;
        setPanelOpen((previous) => !previous);
    }, [docId]);

    const toggleTool = useCallback(() => {
        if (docIdRef.current !== docId) return;
        setActiveTool((current) => current === "none" ? "pen" : "none");
    }, [docId]);

    const selectTool = useCallback((tool: ReaderAnnotationTool) => {
        if (docIdRef.current !== docId) return;
        setActiveTool(tool);
    }, [docId]);

    const syncHistoryCounts = useCallback(() => {
        setHistoryCounts({
            undo: undoStackRef.current.length,
            redo: redoStackRef.current.length,
        });
    }, []);

    const pushOperation = useCallback((operation: InkHistoryOperation) => {
        if (docIdRef.current !== docId) return;
        undoStackRef.current = [...undoStackRef.current, operation];
        redoStackRef.current = [];
        syncHistoryCounts();
    }, [docId, syncHistoryCounts]);

    const clearHistory = useCallback(() => {
        if (docIdRef.current !== docId) return;
        undoStackRef.current = [];
        redoStackRef.current = [];
        syncHistoryCounts();
    }, [docId, syncHistoryCounts]);

    const runHistory = useCallback((
        direction: "undo" | "redo",
    ): InkHistoryOperation | undefined => {
        if (docIdRef.current !== docId) return undefined;
        const result = direction === "undo"
            ? applyInkHistoryUndo(undoStackRef.current, redoStackRef.current)
            : applyInkHistoryRedo(undoStackRef.current, redoStackRef.current);
        if (!result.operation) return undefined;
        undoStackRef.current = result.undoStack;
        redoStackRef.current = result.redoStack;
        syncHistoryCounts();
        const actions = actionsRef.current;
        if (actions) applyInkHistoryOperation(result.operation, actions, direction);
        return result.operation;
    }, [docId, syncHistoryCounts]);

    const undo = useCallback(() => runHistory("undo"), [runHistory]);
    const redo = useCallback(() => runHistory("redo"), [runHistory]);
```

Keep the existing keyboard listener effect (it calls the guarded `undo`/`redo`) and the ink color/width sync effects. Reader passes `docId: activeDocId` to `useReaderAnnotationController`, so the first render under a new document already has `activeTool: "none"`, panel closed, and empty history; no old tool reaches a newly mounted reflow/PDF engine.

In `Reader.tsx`, remove the old document-reset effect (`useEffect(() => { annotationController.clearHistory(); annotationController.closePanel(); annotationController.selectTool("none"); }, [activeDocId, annotationController.clearHistory, annotationController.closePanel, annotationController.selectTool])`) because the render-phase controller reset owns it. Remove the old definitions of `exitAnnotationMode`, `startPresentation`, `applyAnnotationUiState`, `togglePanel`, `handleAnnotationToolChange`, `handleToggleAnnotationTool`, and `handleToggleAnnotationPanel` from their earlier locations, then insert this consolidated block immediately after the `useReaderAnnotationsAndDictionary` destructuring (all references to these callbacks occur later in the component). Import `shouldResetAnnotationForReaderPanel` from `./lib/annotation-panel`:

```ts
    const runAnnotationToolTransition = useCallback((nextTool: ReaderAnnotationTool, options?: {
        hardClose?: boolean;
        resetPanel?: boolean;
        resetOnce?: { current: boolean };
    }) => {
        const hard = options?.hardClose === true;
        const changed = nextTool !== annotationController.activeTool;
        const resetFlag = options?.resetOnce;
        if ((changed || hard) && (!resetFlag || !resetFlag.current)) {
            if (resetFlag) resetFlag.current = true;
            resetTargetingUiForTransition();
        }
        if (options?.resetPanel) annotationController.closePanel();
        if (changed) annotationController.selectTool(nextTool);
    }, [
        annotationController.activeTool,
        annotationController.closePanel,
        annotationController.selectTool,
        resetTargetingUiForTransition,
    ]);

    const exitAnnotationMode = useCallback(() => {
        const resetOnce = { current: false };
        const hasAnyUi = annotationController.panelOpen
            || annotationController.activeTool !== "none"
            || showColorPicker
            || showNoteEditor
            || Boolean(reflowSelection)
            || Boolean(pdfSelection);
        if (hasAnyUi) {
            if (annotationController.panelOpen) annotationController.closePanel();
            runAnnotationToolTransition("none", { hardClose: true, resetOnce });
        } else {
            annotationController.closePanel();
            annotationController.selectTool("none");
        }
    }, [
        annotationController.activeTool,
        annotationController.closePanel,
        annotationController.panelOpen,
        annotationController.selectTool,
        pdfSelection,
        reflowSelection,
        runAnnotationToolTransition,
        showColorPicker,
        showNoteEditor,
    ]);

    const startPresentation = useCallback(() => {
        const engine = pdfReaderRef.current;
        if (!engine || presentationRestoreRef.current) return;
        presentationRestoreRef.current = { mode: engine.getPresentationMode(), zoom: engine.getZoom() };
        engine.setPresentationMode('paged');
        engine.zoomFitPage();
        exitAnnotationMode();
        setActivePanel(null);
        setShowToolbar(false);
        setIsPresentationFullscreen(true);
    }, [exitAnnotationMode]);

    const applyAnnotationUiState = useCallback((next: ReaderAnnotationUiState) => {
        const previousPanel = activePanel;
        const panelWasOpen = annotationController.panelOpen;
        setActivePanel((next.activePanel as ReaderPanel) ?? null);
        if (next.panelOpen !== panelWasOpen) {
            if (next.panelOpen) annotationController.openPanel();
            else annotationController.closePanel();
        }
        const toolChanged = next.activeTool !== annotationController.activeTool;
        const openingNonMenuPanel = next.activePanel !== null
            && next.activePanel !== previousPanel
            && shouldResetAnnotationForReaderPanel(next.activePanel);
        const openingMenu = next.activePanel === "menu" && next.activePanel !== previousPanel;
        const openingAnnotationPanel = next.panelOpen && !panelWasOpen
            && next.activePanel !== null
            && shouldResetAnnotationForReaderPanel(next.activePanel);
        if (toolChanged) {
            runAnnotationToolTransition(next.activeTool);
        } else if (openingNonMenuPanel || openingAnnotationPanel) {
            runAnnotationToolTransition("none", { hardClose: true });
        } else if (openingMenu) {
            closeMenuSelectionBubble();
        }
    }, [
        activePanel,
        annotationController.activeTool,
        annotationController.closePanel,
        annotationController.openPanel,
        annotationController.panelOpen,
        closeMenuSelectionBubble,
        runAnnotationToolTransition,
    ]);

    const togglePanel = useCallback((panel: ReaderPanel) => {
        const action: ReaderAnnotationUiAction = { type: "toggle-panel", panel };
        applyAnnotationUiState(applyReaderAnnotationUiAction({
            activePanel,
            panelOpen: annotationController.panelOpen,
            activeTool: annotationController.activeTool,
        }, action));
    }, [
        activePanel,
        annotationController.activeTool,
        annotationController.panelOpen,
        applyAnnotationUiState,
    ]);

    const handleAnnotationToolChange = useCallback((tool: ReaderAnnotationTool) => {
        const activeFormat = currentBook?.format ?? "epub";
        if (!isAnnotationToolAvailable(activeFormat, tool)) return;
        runAnnotationToolTransition(tool);
    }, [currentBook?.format, runAnnotationToolTransition]);

    const handleToggleAnnotationTool = useCallback(() => {
        const action: ReaderAnnotationUiAction = { type: "toggle-tool" };
        applyAnnotationUiState(applyReaderAnnotationUiAction({
            activePanel,
            panelOpen: annotationController.panelOpen,
            activeTool: annotationController.activeTool,
        }, action));
    }, [
        activePanel,
        annotationController.activeTool,
        annotationController.panelOpen,
        applyAnnotationUiState,
    ]);

    const handleToggleAnnotationPanel = useCallback(() => {
        const action: ReaderAnnotationUiAction = { type: "toggle-settings" };
        applyAnnotationUiState(applyReaderAnnotationUiAction({
            activePanel,
            panelOpen: annotationController.panelOpen,
            activeTool: annotationController.activeTool,
        }, action));
    }, [
        activePanel,
        annotationController.activeTool,
        annotationController.panelOpen,
        applyAnnotationUiState,
    ]);
```

`runAnnotationToolTransition` resets targeting UI exactly once for every effective `activeTool` change (including switching to a non-menu Reader panel that resets activeTool) and dedupes with `exitAnnotationMode`'s hard close. `applyAnnotationUiState` hard-resets targeting UI on a non-menu Reader panel open even when the tool is already `none`; opening `menu` closes only the SelectionBubble; an unchanged `toggle-settings` (panel toggled from a null panel without an active tool change) does not reset. `exitAnnotationMode` is an explicit hard exit used by presentation, speed-read, and immersion entry: it closes all targeting UI and the annotation panel even when `activeTool` is already `none`.

Replace `dismissAnnotationLayer` and remove `closeNoteEditor` and the passive `[activePanel]` effect. Use hook actions only:

```ts
    const dismissAnnotationLayer = useCallback((): boolean => {
        return dismissAnnotationLayers({
            annotationPanelOpen: annotationController.panelOpen,
            showColorPicker,
            showNoteEditor,
            showSelectionBubble: Boolean(reflowSelection || pdfSelection),
            activeTool: annotationController.activeTool,
        }, {
            closePanel: annotationController.closePanel,
            closeColorPicker: closeHighlightPopover,
            closeNoteEditor: () => {
                if (showNoteEditor) closeNoteEditorBySession(noteEditorSessionId);
            },
            clearReflowSelection: () => {
                if (reflowSelection) closeSelectionBubble();
            },
            clearPdfSelection: () => {
                if (pdfSelection) closePdfSelection();
            },
            exitTool: () => runAnnotationToolTransition("none"),
        });
    }, [
        annotationController.activeTool,
        annotationController.closePanel,
        annotationController.panelOpen,
        closeHighlightPopover,
        closeNoteEditorBySession,
        closePdfSelection,
        closeSelectionBubble,
        noteEditorSessionId,
        pdfSelection,
        reflowSelection,
        runAnnotationToolTransition,
        showColorPicker,
        showNoteEditor,
    ]);
```

Delete the Reader `useEffect(() => { if (activePanel) clearReflowSelection(); }, [activePanel, clearReflowSelection])` (stage-transform cleanup now lives in the hook per-layer action), the Reader `closeNoteEditor` callback, and every use of `setShowNoteEditor`/`setEditingNote`/`clearPdfSelection`/`clearReflowSelection`; none remain in Reader.

Replace `handleViewportTap` and `shouldForceViewportTap` with the hook-action versions:

```ts
    const handleViewportTap = useCallback(() => {
        if (showNoteEditor) {
            closeNoteEditorBySession(noteEditorSessionId);
            return;
        }
        if (showColorPicker) {
            closeHighlightPopover();
            return;
        }
        if (reflowSelection) {
            closeSelectionBubble();
            return;
        }
        if (pdfSelection) {
            closePdfSelection();
            return;
        }
        if (annotationController.panelOpen || annotationController.activeTool !== "none") return;
        if (activePanel) {
            setActivePanel(null);
            return;
        }
        setShowToolbar((previous) => !previous);
    }, [
        activePanel,
        annotationController.activeTool,
        annotationController.panelOpen,
        closeHighlightPopover,
        closeNoteEditorBySession,
        closePdfSelection,
        closeSelectionBubble,
        noteEditorSessionId,
        pdfSelection,
        reflowSelection,
        showColorPicker,
        showNoteEditor,
    ]);

    const shouldForceViewportTap = useCallback(() => (
        showColorPicker || showNoteEditor || Boolean(reflowSelection) || Boolean(pdfSelection)
    ), [pdfSelection, reflowSelection, showColorPicker, showNoteEditor]);
```

Replace the Reader hook destructuring and render wiring:

```tsx
    const {
        showColorPicker,
        colorPickerMode,
        colorPickerPosition,
        popoverSessionId,
        selectedText,
        activeAnnotation,
        editingHighlightId,
        showNoteEditor,
        noteEditorPosition,
        noteEditorSessionId,
        editingNote,
        dictionaryView,
        reflowSelection,
        pdfSelection,
        handleTextSelected,
        handleHighlightActivated,
        handleTextSelectionCleared,
        handleSelectionInteractionStart,
        handleSelectionDragConfirmed,
        handleDefineSelection,
        handlePdfDefine,
        handlePdfCopy,
        handleReflowDefine,
        handleReflowCopy,
        handleCopySelectedHighlight,
        handleColorSelect,
        handleAddNote,
        handleSaveNote,
        handleBookmarkFromSelection,
        handleAddPageBookmark,
        handleDeleteFromColorPicker,
        cleanupErasedAnnotationByTarget,
        resetTargetingUiForTransition,
        closeMenuSelectionBubble,
        closeHighlightPopoverBySession,
        closeNoteEditorBySession,
        closeHighlightPopover,
        closeSelectionBubble,
        closePdfSelection,
    } = useReaderAnnotationsAndDictionary({
        activeDocId,
        readerRef,
        annotations,
        setAnnotations,
        annotationsById,
        bookmarkByLocation,
        location,
        isPdfFormat,
        pdfAnnotationMode,
        activeTool: annotationController.activeTool,
        highlightColor,
        getCurrentChapterInfo,
        addAnnotation,
        removeAnnotation,
        getBookAnnotations,
        updateAnnotation,
        lookupTerm,
        saveVocabularyTerm,
        installedDictionaryCount,
        vocabularyEnabled: settings.vocabulary.vocabularyEnabled,
        lastCreatedHighlightRef,
        debug,
    });
```

`handleTextSelected` is passed once to `ReaderViewport`'s `onTextSelected`. The hook also returns `handleSaveDictionaryResult` for tests, though Reader consumes the session-bound callbacks through `dictionaryView`.

Wire viewport/PDF/popover/editor call sites. In the existing `<ReaderViewport>` props, change `onTextSelectionCleared={clearReflowSelection}` to `onTextSelectionCleared={handleTextSelectionCleared}` and add `onHighlightRemove={(removed) => onHighlightRemoveRef.current(removed)}`. In the existing `<PDFReader>` props, add `activeDocId={activeDocId}` and `shouldForceViewportTap={shouldForceViewportTap}`. Replace the popover/editor render block with:

```tsx
{isPdfFormat && colorPickerMode === "dictionary" && (
    <HighlightPopover
        key={`pdf-dict-${popoverSessionId}`}
        sessionId={popoverSessionId}
        isOpen={showColorPicker}
        position={colorPickerPosition}
        onSelectColor={() => {}}
        onAddNote={() => {}}
        onBookmark={() => {}}
        viewportPadding={colorPickerViewportPadding}
        dictionary={dictionaryView}
        onClose={closeHighlightPopoverBySession}
    />
)}

{!isPdfFormat && (
    <>
        <HighlightPopover
            key={`reflow-popover-${popoverSessionId}`}
            sessionId={popoverSessionId}
            isOpen={showColorPicker}
            position={colorPickerPosition}
            currentColor={activeAnnotation?.color}
            onSelectColor={handleColorSelect}
            onAddNote={handleAddNote}
            onCopy={handleCopySelectedHighlight}
            onDefine={handleDefineSelection}
            onBookmark={handleBookmarkFromSelection}
            onDelete={handleDeleteFromColorPicker}
            viewportPadding={colorPickerViewportPadding}
            dictionary={colorPickerMode === "dictionary" ? dictionaryView : undefined}
            onClose={closeHighlightPopoverBySession}
        />
        <NoteEditor
            key={`note-editor-${noteEditorSessionId}`}
            sessionId={noteEditorSessionId}
            isOpen={showNoteEditor}
            position={noteEditorPosition}
            initialNote={editingNote}
            selectedText={selectedText}
            viewportPadding={readerPopoverPadding}
            onSave={handleSaveNote}
            onClose={closeNoteEditorBySession}
        />
    </>
)}
```

`HighlightPopover` receives session-bound callbacks on every action; `onDelete` is wired for the open popover and no-ops safely when no live target resolves. `dictionaryView` already binds the current session for save, lookup, back, and close, so pass it unchanged to both reflow and PDF dictionary instances. `NoteEditor` uses explicit session key plus session-bound save/close; its component-level render reset protects reuse even without the key.

Add tests in `tests/reader-ink-wiring.test.tsx`, `tests/reflow-highlight-tool.test.tsx`, and `tests/reader-annotation-controller.test.tsx` for: every tool transition path resets targeting UI exactly once; hard close when `activeTool` is already `none` on presentation/speed-read/immersion entry and non-menu panel open; menu opening closes only SelectionBubble; unchanged `toggle-settings` does not reset; stage-transform per-layer close rules; no passive `[activeTool]`/`[activePanel]` effects; `onTextSelectionCleared` hook action; viewport tap/Escape/Android back dispatch the actual open UI close; document-keyed controller reset visible on first new-document render with new engines receiving no old tool; render-phase hook reset with no old popover/draft/dictionary/selection; old-document continuation cannot write new-document local annotations or `lastCreatedHighlightRef`; no Reader `closeNoteEditor`/raw transient setters remain; `addHighlight: null` from reflow engine aborts hook persistence/local state. Run:

```powershell
pnpm test tests/reader-ink-wiring.test.tsx tests/reflow-highlight-tool.test.tsx tests/reader-annotation-controller.test.tsx tests/reflow-gesture-runtime.test.tsx tests/reader-viewport-scrollbar.test.tsx
pnpm typecheck
```

Expected: pass.

- [ ] **Step 3.8: Update user/developer docs, glossary check, specs check, and CHANGELOG**

Update user docs:

- `docs/user/highlights-and-notes.md`: state that with the Highlighter/pen/eraser controls in reflowable books and RSS articles, selecting **Eraser** removes every text highlight or note touched by the drag immediately, with no confirmation dialog and no History entry/Undo; it also erases touched ink strokes. Add that erasing a highlight removes its attached note and every duplicate at the same location, and that PDF/comic Eraser behavior is unchanged.
- `docs/user/annotate-pdfs.md`: state PDF text selection belongs to the open PDF document; closing a selection popover/SelectionBubble clears only that selection, and tapping the page/Escape/Back dismisses the PDF SelectionBubble even while text is selected. State PDF Eraser deletes present highlights/notes/strokes as before without confirmation; PDF selection changes never affect reflow highlights.
- `docs/user/supported-formats.md`: in the reflowable/RSS format section document the Eraser immediately removing touched text highlights and attached notes without confirmation or History undo; keep PDF/comic Eraser wording unchanged there; remove any stale claim that reflow Eraser removes only ink strokes.

Update developer docs:

- `docs/annotations.md`: replace the ink-only reflow Eraser flow with the complete stack: `Overlayer.hitTestPath` cached-rect multi-hit path testing with closed 4 screen CSS px padding (`4 / geometry.scale` with valid positive scale, otherwise `4 / normalizeViewScale(viewScale)` fallback), invalid-point run splitting, deduped overlapping rects/search exclusion, runtime `Overlayer.update` in-place payload replacement; engine epoch/token guards and guarded draws re-resolving current content/overlayer/document after awaits with quiet per-annotation skip containment; `addHighlight` nullable only for erasure/supersession; authoritative live `annotations` vs derived `annotationLocations` deterministic sibling restoration (cache/index kept while a sibling remains, cleared/rebuilt only on final removal/snapshot/epoch reset); render-time resilient text precheck; synchronous live-sibling payload restoration on every loaded overlayer via `update`; exact-location duplicate sweep and shared synchronous deletion core (`removeHighlightCore`) with no async `redraw`/`deleteAnnotation`/`goTo` fallback, no key/owner leftovers, epoch reset on open/destroy/load, and `goToAnnotation` seeding text-only maps only for live `Text annotation` targets. Retain the existing ink eraser `resolveEraserTolerance`/base-coordinate paragraph unchanged.
- In `docs/annotations.md` add the full hook/UI ownership contract: target keys namespaced by doc id (`annotation:<id>`, `selection:<sectionIndex>::<cfi>::<text>`, dictionary request tokens); one annotation-target slot and a separate selection-request slot per UI; mutual exclusion and fresh sessions per open; resolver priority and fresh fields; pinned bound editor; session-bound `HighlightPopover`/`NoteEditor` close timing/RAF/confirm guards, synchronous color activation, Delete/Copy handlers not closing themselves; single-flight Save; merge target capture/join lineage/commit semantics (abort before commit on erasure/supersession, synchronous no-await commit block, rollback after an unexpected synchronous exception out of scope) and guard lifecycle/owner checks; document-bound local writes and render-phase reset; ownership-aware selection clearing and PDF range ownership; batch Eraser callback filtering to store-present `Text annotation` ids with exact-location sweep; Reader deletion owner/panel delegation; unified tool-transition/hard-exit/menu/stage-transform/dismissal rules; no raw transient setters returned. Rewrite the residual-risk paragraph that calls `mergeSelectionIntoHighlights` non-transactional: target erasure/cancellation during its await aborts before commit, the commit is one synchronous no-await block with no interleaving, and rollback after an unexpected synchronous store/engine exception remains out of scope.
- `docs/reader.md`: update the drawing/erasing paragraph to include reflow text-highlight/note erasure through the Eraser, explain History records ink only and text erasure is not History-undoable, keep CBZ/CBR ink-only wording unchanged, and document PDF SelectionBubble viewport-tap/Escape/Back and owned DOM clearing. Document the controller's document-keyed render-phase reset and the removal of passive `[activeTool]`/`[activePanel]` cleanup.
- `docs/modules.md`: update the reader module map entries for `annotation-ui-ownership.ts`, `useReaderAnnotationsAndDictionary`, `usePdfTextSelection`, `useReaderAnnotationController`, `HighlightPopover`/`NoteEditor` session contracts, `ReaderAnnotationsPanel` delegation, `ink-reader.removeAnnotationFromPanel` fresh router and guarded `applyReaderReflowInkRemove`, `ReaderViewport` `onHighlightRemove`/`removeHighlightCore`/nullable `addHighlight`, and `PDFAnnotationLayer` owned delayed clear/document-keyed reset.
- `CHANGELOG.md`: in the existing `Unreleased` section, supersede/replace the stale bullet saying reflow/comic erasers remove ink only with accurate wording that reflowable/RSS Eraser also erases touched text highlights and attached notes immediately without History undo, with duplicate/selection/UI-ownership hardening; do not rewrite released versions or historical `docs/superpowers/**` plans/specs.
- Verify `GLOSSARY.md` **Text annotation** already excludes ink records and legacy PDF drawings; keep it unchanged if consistent. Review `specs/reader-highlighting/spec.md` for any contradictory UI/highlighter/panel contract and update only if a contradiction exists.
- Search excluding historical plans/specs and released changelog sections:

```powershell
rg -n -i "eraser|erase" docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md docs/user/supported-formats.md docs/annotations.md docs/reader.md docs/modules.md specs/reader-highlighting/spec.md GLOSSARY.md
rg -n "ink only|ink strokes only|removes ink" CHANGELOG.md docs/annotations.md docs/reader.md docs/user
```

Expected: no stale ink-only reflow Eraser statement or contradictory unchanged-UI claim remains; PDF/comic ink-only scope remains explicit.

- [ ] **Step 3.9: Run the complete Task 3 test set and commit**

Run:

```powershell
pnpm test tests/annotation-ui-ownership.test.ts tests/highlight-popover-sessions.test.tsx tests/note-editor-sessions.test.tsx tests/pdf-text-selection.test.ts tests/reader-ink-wiring.test.tsx tests/reflow-highlight-tool.test.tsx tests/reader-annotation-controller.test.tsx tests/ink-integration.test.tsx tests/reader-ink-live-sync.test.tsx tests/reflow-gesture-runtime.test.tsx tests/reader-viewport-scrollbar.test.tsx
pnpm typecheck
pnpm check:design
```

Expected: all pass, zero type errors, no new design-system violations. If a test fails, fix the implementation, not the test assertion.

Commit:

```powershell
git add src/features/reader/lib/annotation-ui-ownership.ts src/features/reader/hooks/useReaderAnnotationsAndDictionary.ts src/features/reader/hooks/usePdfTextSelection.ts src/features/reader/hooks/useReaderAnnotationController.ts src/features/reader/components/highlights/HighlightPopover.tsx src/features/reader/components/highlights/NoteEditor.tsx src/features/reader/components/ReaderViewport.tsx src/features/reader/components/ReaderAnnotationsPanel.tsx src/features/reader/Reader.tsx src/features/reader/lib/ink-reader.ts src/features/reader/components/PDFReader.tsx src/features/reader/components/PDFAnnotationLayer.tsx src/features/reader/engines/pdf/PdfPageCanvas.tsx src/features/reader/engines/pdfjs-engine.tsx src/features/reader/engines/foliate-engine.ts src/features/reader/hooks/useDocumentReader.ts tests/annotation-ui-ownership.test.ts tests/highlight-popover-sessions.test.tsx tests/note-editor-sessions.test.tsx tests/pdf-text-selection.test.ts tests/reader-ink-wiring.test.tsx tests/reflow-highlight-tool.test.tsx tests/reader-annotation-controller.test.tsx tests/ink-integration.test.tsx tests/reader-ink-live-sync.test.tsx tests/reflow-gesture-runtime.test.tsx tests/reader-viewport-scrollbar.test.tsx docs/user/highlights-and-notes.md docs/user/annotate-pdfs.md docs/user/supported-formats.md docs/annotations.md docs/reader.md docs/modules.md CHANGELOG.md
git commit -s -m "fix(reader): scope annotation UI sessions and centralize deletion ownership" -m "Co-Authored-By: deepseek-v4.1-flash-1214 <noreply@opencode.ai>"
```

Confirm the commit message ends with the exact `Co-Authored-By:` line from the plan header (`git log -1 --format=%B`).

---

## Task 4: E2E helper extraction, dedicated real-app spec, and final gates (tasks 4.1–4.3)

**Files:**
- Add: `e2e/lib/reflow-ink.mjs`
- Modify: `e2e/specs/reflow-ink-scaling.test.mjs`
- Modify: `e2e/lib/flows.mjs`
- Add: `e2e/specs/reflow-highlight-eraser.test.mjs`

- [ ] **Step 4.1: Extract shared reflow ink/screenshot helpers and export annotation flow helpers**

Create `e2e/lib/reflow-ink.mjs` with no module-level `app` dependency. Every entry point takes `app` explicitly; profiles are JSON-serializable descriptors and points callbacks stay Node-side. Each profile explicitly supplies both a CSS-pixel run threshold (`minRunCss`, multiplied by `minRunScale`) and a pixel floor (`minRunFloorPx`); neither has a hidden default:

```js
import { openAnnotationSettings, closeAnnotationPanel } from "./flows.mjs";

const annotationPanel = { role: "dialog", name: "Annotation settings" };

const RULE_NAMES = [
    "ink-blue",
    "image-magenta",
    "highlight-yellow",
    "highlight-green",
    "highlight-blue",
    "highlight-red",
    "highlight-orange",
    "highlight-purple",
];

export async function rectOf(app, element) {
    return app.session.execute(`
        const r = arguments[0].getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    `, element);
}

/**
 * profiles: [{ name, rule, minRunCss, minRunFloorPx }]. Every field is
 * JSON-serializable; the browser-side analyzer resolves `rule` by name and
 * computes each run threshold as
 * Math.max(minRunFloorPx, Math.round(minRunCss * minRunScale * scaleX)).
 */
export async function analyzePage(app, { profiles = [], minRunScale = 1 } = {}) {
    const scaleMultiplier = typeof minRunScale === "number" && Number.isFinite(minRunScale) && minRunScale > 0
        ? minRunScale
        : 1;
    const screenshot = (await app.session.screenshot()).toString("base64");
    const descriptors = profiles.map((profile) => {
        if (!profile || typeof profile.name !== "string" || !RULE_NAMES.includes(profile.rule)) {
            throw new Error(`unknown reflow-ink profile: ${JSON.stringify(profile)}`);
        }
        if (
            typeof profile.minRunCss !== "number" || !Number.isFinite(profile.minRunCss) || profile.minRunCss <= 0
            || typeof profile.minRunFloorPx !== "number" || !Number.isFinite(profile.minRunFloorPx) || profile.minRunFloorPx <= 0
        ) {
            throw new Error(`reflow-ink profile needs positive finite minRunCss and minRunFloorPx: ${JSON.stringify(profile)}`);
        }
        return {
            name: profile.name,
            rule: profile.rule,
            minRunCss: profile.minRunCss,
            minRunFloorPx: profile.minRunFloorPx,
        };
    });
    const result = await app.session.executeAsync(`
        const done = arguments[arguments.length - 1];
        const imageBase64 = arguments[0];
        const profiles = JSON.parse(arguments[1]);
        const minRunScale = arguments[2];
        const img = new Image();
        img.onload = () => {
            try {
                const w = img.naturalWidth, h = img.naturalHeight;
                if (!w || !h) throw new Error('screenshot has no pixels');
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                if (canvas.width !== w || canvas.height !== h) throw new Error('canvas size mismatch');
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('no 2d canvas context');
                ctx.drawImage(img, 0, 0);
                const pixels = ctx.getImageData(0, 0, w, h).data;
                const vw = innerWidth, vh = innerHeight;
                const scaleX = w / vw, scaleY = h / vh;
                if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0) {
                    throw new Error('invalid screenshot scale ' + JSON.stringify({ w, h, vw, vh, scaleX, scaleY }));
                }
                if (Math.abs(scaleX - scaleY) > 0.02) {
                    throw new Error('non-uniform screenshot scale ' + JSON.stringify({ w, h, vw, vh, scaleX, scaleY }));
                }
                const rules = {
                    'ink-blue': (r, g, b) => b > 120 && r < 140 && g < 190 && (b - r) > 70 && (b - g) > 30,
                    'image-magenta': (r, g, b) => r > 140 && b > 140 && g < 120 && (r - g) > 70 && (b - g) > 70,
                    'highlight-yellow': (r, g, b) => r > 210 && g > 175 && b < 200 && (r - b) > 40 && (g - b) > 20,
                    'highlight-green': (r, g, b) => g > 135 && r < 190 && b < 170 && (g - r) > 25 && (g - b) > 20,
                    'highlight-blue': (r, g, b) => b > 120 && r < 150 && g < 190 && (b - r) > 50 && (b - g) > 20,
                    'highlight-red': (r, g, b) => r > 170 && g < 150 && b < 160 && (r - g) > 45 && (r - b) > 35,
                    'highlight-orange': (r, g, b) => r > 190 && g > 120 && g < 210 && b < 140 && (r - g) > 25 && (g - b) > 20,
                    'highlight-purple': (r, g, b) => r > 120 && b > 140 && g < 150 && (r - g) > 30 && (b - g) > 35,
                };
                const yStart = Math.max(0, Math.round(60 * scaleY));
                const yEnd = Math.min(h, Math.round((vh - 60) * scaleY));
                const sampleX = Math.max(1, Math.round(4 * scaleX));
                const sampleY = Math.max(1, Math.round(4 * scaleY));
                const boxes = {};
                const accumulators = profiles.map((profile) => {
                    const minRunPx = Math.max(
                        profile.minRunFloorPx,
                        Math.round(profile.minRunCss * minRunScale * scaleX),
                    );
                    return {
                        name: profile.name,
                        predicate: rules[profile.rule],
                        minRunPx,
                        box: { left: Infinity, top: Infinity, right: -1, bottom: -1, count: 0 },
                    };
                });
                let hash = 2166136261 >>> 0;
                for (let y = yStart; y < yEnd; y++) {
                    const runStarts = new Array(accumulators.length).fill(-1);
                    for (let x = 0; x <= w; x++) {
                        let r = 0, g = 0, b = 0;
                        if (x < w) {
                            const i = (y * w + x) * 4;
                            r = pixels[i]; g = pixels[i + 1]; b = pixels[i + 2];
                            if ((x % sampleX) === 0 && (y % sampleY) === 0) {
                                hash ^= r + (g << 8) + (b << 16);
                                hash = Math.imul(hash, 16777619) >>> 0;
                            }
                        }
                        for (let index = 0; index < accumulators.length; index++) {
                            const acc = accumulators[index];
                            const isMatch = x < w && acc.predicate(r, g, b);
                            if (isMatch && runStarts[index] < 0) runStarts[index] = x;
                            if (!isMatch && runStarts[index] >= 0) {
                                const start = runStarts[index];
                                if (x - start >= acc.minRunPx) {
                                    acc.box.count += x - start;
                                    acc.box.left = Math.min(acc.box.left, start);
                                    acc.box.right = Math.max(acc.box.right, x - 1);
                                    acc.box.top = Math.min(acc.box.top, y);
                                    acc.box.bottom = Math.max(acc.box.bottom, y);
                                }
                                runStarts[index] = -1;
                            }
                        }
                    }
                }
                const toBox = (box) => box.right >= box.left ? {
                    left: box.left / scaleX,
                    top: box.top / scaleY,
                    width: (box.right - box.left + 1) / scaleX,
                    height: (box.bottom - box.top + 1) / scaleY,
                    count: box.count,
                } : null;
                for (const acc of accumulators) boxes[acc.name] = toBox(acc.box);
                done({
                    viewport: { width: vw, height: vh },
                    screenshot: { width: w, height: h, scaleX, scaleY },
                    signature: w + 'x' + h + ':' + hash.toString(16),
                    boxes,
                });
            } catch (error) {
                done({ error: String(error) });
            }
        };
        img.onerror = () => done({ error: 'screenshot decode failed' });
        img.src = 'data:image/png;base64,' + imageBase64;
    `, screenshot, JSON.stringify(descriptors), scaleMultiplier);
    if (!result || result.error) throw new Error(result?.error ?? "screenshot analysis failed");
    return result;
}

export function summarizeAnalysis(state) {
    if (!state) return "none";
    return JSON.stringify({ viewport: state.viewport, screenshot: state.screenshot, boxes: state.boxes });
}

export async function waitForAnalysis(app, predicate, what, {
    profiles = [],
    timeout = 10000,
    interval,
    minRunScale = 1,
    summarize = summarizeAnalysis,
} = {}) {
    let last = null;
    let lastError = null;
    try {
        return await app.waitFor(async () => {
            try {
                last = await analyzePage(app, { profiles, minRunScale });
                lastError = null;
            } catch (error) {
                lastError = error;
                return null;
            }
            return predicate(last) || null;
        }, interval ? { timeout, interval, what } : { timeout, what });
    } catch (error) {
        throw new Error(
            `${what} timed out; last state: ${summarize(last)}; last analysis error: ${lastError?.message ?? "none"}; ${error.message}`,
            { cause: error },
        );
    }
}

export async function screenshotSignature(app) {
    return (await analyzePage(app, { profiles: [] })).signature;
}

export async function waitForStablePage(app, what) {
    let previous = null;
    try {
        return await app.waitFor(async () => {
            const signature = await screenshotSignature(app);
            if (previous !== null && signature === previous) return signature;
            previous = signature;
            return null;
        }, { timeout: 12000, interval: 200, what: `${what} to settle` });
    } catch (error) {
        throw new Error(`${what} did not settle (last signature: ${previous ?? "none"}): ${error.message}`, { cause: error });
    }
}

/**
 * Open the annotation panel idempotently, select `tool`, optionally select
 * `${color} colour`, resolve points, perform one pointer stroke, close the
 * panel, and wait for it to disappear. No ink wait or retry is built in.
 * points is an explicit array or a Node-side callback (panelRect, viewport).
 */
export async function drawStroke(app, { tool, color, points }) {
    await app.revealReaderChrome();
    await openAnnotationSettings(app);
    await app.click({ role: "button", name: tool });
    await app.find({ role: "button", name: tool, checked: true });
    if (color) {
        await app.click({ role: "button", name: `${color} colour` });
        await app.find({ role: "button", name: `${color} colour`, checked: true });
    }
    const panelElement = await app.find(annotationPanel);
    const panelRect = await rectOf(app, panelElement);
    const viewport = await app.session.execute("return { width: innerWidth, height: innerHeight }");
    const resolvedPoints = typeof points === "function" ? points(panelRect, viewport) : points;
    if (!Array.isArray(resolvedPoints) || resolvedPoints.length < 2) {
        throw new Error(`drawStroke: points must resolve to at least two points, got ${JSON.stringify(resolvedPoints)}`);
    }
    const pointer = [{ type: "move", x: resolvedPoints[0].x, y: resolvedPoints[0].y }, { type: "down" }];
    for (let index = 1; index < resolvedPoints.length; index++) {
        pointer.push({ type: "move", x: resolvedPoints[index].x, y: resolvedPoints[index].y, duration: 80 });
    }
    pointer.push({ type: "up" });
    await app.session.pointer(pointer);
    await closeAnnotationPanel(app);
    await app.waitGone(annotationPanel);
    return resolvedPoints;
}
```

Now make `e2e/specs/reflow-ink-scaling.test.mjs` use thin wrappers while keeping its 4-attempt loop, coverage check/error text, panel-coverage constants, and assertions unchanged. Replace its imports to add:

```js
import {
    analyzePage as analyzeSharedPage,
    waitForAnalysis as waitForSharedAnalysis,
    waitForStablePage as waitForSharedStablePage,
    rectOf as sharedRectOf,
    drawStroke as drawSharedStroke,
} from "../lib/reflow-ink.mjs";
```

Replace its local `analyzePage`, `summarizeAnalysis`, `waitForAnalysis`, `waitForStablePage`, `rectOf`, and `drawStroke` with wrappers that preserve the original `ink`/`image` shape and error text:

```js
const INK_PROFILES = [
    { name: "ink", rule: "ink-blue", minRunCss: 20, minRunFloorPx: 12 },
    { name: "image", rule: "image-magenta", minRunCss: 10, minRunFloorPx: 8 },
];

function adaptSharedState(state) {
    return {
        viewport: state.viewport,
        screenshot: state.screenshot,
        signature: state.signature,
        ink: state.boxes.ink,
        image: state.boxes.image,
    };
}

async function analyzePage() {
    const result = await analyzeSharedPage(app, { profiles: INK_PROFILES });
    return adaptSharedState(result);
}

function summarizeAnalysis(state) {
    if (!state) return "none";
    return JSON.stringify({
        viewport: state.viewport,
        screenshot: state.screenshot,
        ink: state.ink,
        image: state.image,
    });
}

async function waitForAnalysis(predicate, what, { timeout = 10000, interval } = {}) {
    return waitForSharedAnalysis(app, (state) => predicate(adaptSharedState(state)), what, {
        profiles: INK_PROFILES,
        timeout,
        interval,
        summarize: (state) => summarizeAnalysis(state ? adaptSharedState(state) : null),
    });
}

async function waitForStablePage(what) {
    return waitForSharedStablePage(app, what);
}

async function rectOf(element) {
    return sharedRectOf(app, element);
}

async function drawStroke({ description, line, pickLine }) {
    let lastError = null;
    for (let attempt = 0; attempt < 4; attempt++) {
        let chosen = null;
        try {
            await drawSharedStroke(app, {
                tool: "Pen",
                color: "Blue",
                points: (panelRect, viewport) => {
                    chosen = line ?? pickLine(panelRect, viewport);
                    const covered = chosen.y >= panelRect.top && chosen.y <= panelRect.bottom
                        && chosen.toX >= panelRect.left && chosen.fromX <= panelRect.right;
                    if (covered) {
                        throw new Error(`${description}: draw line ${JSON.stringify(chosen)} is covered by annotation panel ${JSON.stringify(panelRect)}`);
                    }
                    return [
                        { x: chosen.fromX, y: chosen.y },
                        { x: Math.round((chosen.fromX + chosen.toX) / 2), y: chosen.y },
                        { x: chosen.toX, y: chosen.y },
                    ];
                },
            });
            return await waitForAnalysis((state) => (
                state.ink && state.ink.width > 40 ? state.ink : null
            ), `drawn ink stroke (${description})`, { timeout: 3000 });
        } catch (error) {
            lastError = error;
        }
    }
    throw new Error(`no ink stroke appeared for ${description} after 4 attempts; ${lastError?.message ?? "no error recorded"}`, { cause: lastError });
}
```

The wrapper preserves the original `INK_PROFILES` thresholds (`Math.max(12, Math.round(20 * scaleX))` and `Math.max(8, Math.round(10 * scaleX))` via explicit `minRunCss`/`minRunFloorPx`), the 4-attempt loop, coverage error text, final error summary, and assertions. The `INK_PROFILES` values deliberately keep the original floor values; do not replace them with `Math.max(4, ...)` or an implicit default. Run Node syntax checks:

```powershell
node --check e2e/lib/reflow-ink.mjs
node --check e2e/specs/reflow-ink-scaling.test.mjs
```

In `e2e/lib/flows.mjs`, add `export` to `openAnnotationSettings`, `closeAnnotationPanel`, `resetAnnotationTool`, `dismissHighlightPopover`, `resetReaderAnnotationUi`, and `openHighlighter`; keep `openExistingHighlightPopover` and `highlightFirstWord` exports unchanged. Add:

```js
export async function addNoteToOpenHighlight(app, note) {
    await app.click(addNoteButton);
    const editor = { role: "textbox", name: "Add your note..." };
    await app.fill(editor, note);
    await app.click({ role: "button", name: "Save" });
    await app.waitGone(editor);
}
```

Do not modify `e2e/specs/reader-notes.test.mjs`; its existing Workbench note counts must remain undisturbed.

- [ ] **Step 4.2: Add and run the dedicated real-app reflow highlight eraser spec (task 4.1)**

Create `e2e/specs/reflow-highlight-eraser.test.mjs` with its own sandbox/fixture (do not extend `reader-notes.test.mjs`). It primes ink History with a Pen stroke that crosses the same line as the note-bearing highlight, selects Eraser without a color swatch, sweeps the highlight and ink together, asserts no confirmation/popover, verifies History Undo is enabled, clicks Undo, verifies ink returns while the highlight/note stay gone, and verifies persistence after reopening and restarting:

```js
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Sandbox } from "../lib/app.mjs";
import { makeEpub } from "../lib/fixtures.mjs";
import {
    addNoteToOpenHighlight,
    backToLibrary,
    closeAnnotationPanel,
    goTo,
    highlightFirstWord,
    importBooks,
    launchFresh,
    openAnnotationSettings,
    openBook,
    openExistingHighlightPopover,
} from "../lib/flows.mjs";
import { drawStroke, waitForAnalysis } from "../lib/reflow-ink.mjs";

const box = new Sandbox("reflow-highlight-eraser");
const title = "Reflow highlight eraser book";
const note = "Eraser must remove this attached note";
const files = [
    makeEpub(join(box.files, "highlight-eraser.epub"), {
        title,
        author: "Eraser Author",
        marker: "Marker sentence for the eraser test.",
    }),
];
const INK_PROFILES = [
    { name: "ink", rule: "ink-blue", minRunCss: 20, minRunFloorPx: 12 },
];
const ERASE_LINE = { fromX: 90, toX: 214, y: 141 };
let app;

async function setWindowSize(width, height) {
    await app.session.cmd("POST", "/window/rect", { width, height, x: 0, y: 0 });
    await app.waitFor(async () => (
        await app.session.execute("return innerWidth === arguments[0] && innerHeight === arguments[1]", width, height)
    ), { what: `${width}x${height} viewport` });
}

async function storedAnnotations() {
    const books = (await app.invoke("sqlite_load_all_books")).map((value) => JSON.parse(value));
    const book = books.find((entry) => entry.title === title);
    if (!book) return [];
    const rows = await app.invoke("sqlite_get_book_annotations", { bookId: book.id });
    return rows.map((row) => JSON.parse(row));
}

function eraserLinePoints(panelRect, viewport) {
    const covered = ERASE_LINE.y >= panelRect.top && ERASE_LINE.y <= panelRect.bottom
        && ERASE_LINE.toX >= panelRect.left && ERASE_LINE.fromX <= panelRect.right;
    if (covered) {
        throw new Error(`eraser sweep is covered by annotation panel ${JSON.stringify(panelRect)}`);
    }
    return [
        { x: ERASE_LINE.fromX, y: ERASE_LINE.y },
        { x: Math.round((ERASE_LINE.fromX + ERASE_LINE.toX) / 2), y: ERASE_LINE.y },
        { x: ERASE_LINE.toX, y: ERASE_LINE.y },
    ];
}

before(async () => {
    app = await launchFresh(box);
    await app.invoke("plugin:window|unmaximize", { label: "main" });
    await app.waitFor(async () => !(await app.invoke("plugin:window|is_maximized", { label: "main" })),
        { what: "window leaving maximized state" });
    await setWindowSize(1280, 800);
    await importBooks(app, files, { expectTitles: [title] });
});
after(() => box.dispose());

test("reflow Eraser removes a noted highlight immediately while History Undo restores only ink", async () => {
    await openBook(app, title);
    await highlightFirstWord(app);
    if (!(await openExistingHighlightPopover(app, { x: 90, y: 141 }, { attempts: 3 }))) {
        throw new Error("existing highlight popover did not open after clicking the highlight");
    }
    await addNoteToOpenHighlight(app, note);
    await app.waitFor(async () => {
        const stored = await storedAnnotations();
        return stored.some((annotation) => annotation.type === "note" && annotation.noteContent === note);
    }, { timeout: 10000, what: "note to be stored on the highlight" });

    await drawStroke(app, {
        tool: "Pen",
        color: "Blue",
        points: eraserLinePoints,
    });
    const primedInk = await waitForAnalysis(app, (state) => (
        state.boxes.ink && state.boxes.ink.width > 40 ? state.boxes.ink : null
    ), "primed blue ink stroke", { profiles: INK_PROFILES, timeout: 6000 });
    assert.ok(primedInk.width > 40);
    assert.ok((await storedAnnotations()).some((annotation) => annotation.ink?.kind === "reflow"));

    await drawStroke(app, {
        tool: "Eraser",
        points: eraserLinePoints,
    });
    await waitForAnalysis(app, (state) => (
        state.boxes.ink === null ? { absent: true } : null
    ), "erased ink stroke to disappear", { profiles: INK_PROFILES, timeout: 6000 });
    assert.equal(await app.exists({ role: "button", name: "Add Note" }), false);
    assert.equal(await app.exists({ role: "button", name: "Delete" }), false);
    await app.waitFor(async () => {
        const stored = await storedAnnotations();
        const hasText = stored.some((annotation) => annotation.type === "note" || annotation.type === "highlight");
        const hasInk = stored.some((annotation) => annotation.ink?.kind === "reflow");
        return !hasText && !hasInk ? true : null;
    }, { timeout: 10000, what: "erased highlight, note, and ink to leave the store" });

    await openAnnotationSettings(app);
    const undoButton = await app.find({ role: "button", name: "Undo" });
    const undoDisabled = await app.session.execute("return arguments[0].disabled", undoButton);
    assert.equal(undoDisabled, false, "History Undo must be enabled by the primed ink stroke");
    await app.click({ role: "button", name: "Undo" });
    await closeAnnotationPanel(app);
    const restoredInk = await waitForAnalysis(app, (state) => (
        state.boxes.ink && state.boxes.ink.width > 40 ? state.boxes.ink : null
    ), "ink stroke restored by History Undo", { profiles: INK_PROFILES, timeout: 6000 });
    assert.ok(restoredInk.width > 40);
    await app.waitFor(async () => {
        const stored = await storedAnnotations();
        const hasInk = stored.some((annotation) => annotation.ink?.kind === "reflow");
        const hasText = stored.some((annotation) => annotation.type === "note" || annotation.type === "highlight");
        return hasInk && !hasText ? true : null;
    }, { timeout: 10000, what: "ink restored while highlight and note remain erased" });

    await backToLibrary(app);
    await goTo(app, "Workbench");
    await app.click({ role: "tab", name: "Notes" });
    await app.waitFor(async () => !(await app.text()).includes(note), {
        timeout: 5000,
        what: "Workbench Notes to remain without the erased note",
    });
    await box.quit();
    app = await box.launch();
    await app.find({ role: "heading", name: "Library" });
    const persisted = await storedAnnotations();
    assert.ok(persisted.some((annotation) => annotation.ink?.kind === "reflow"),
        "restored ink must persist after restart");
    assert.ok(!persisted.some((annotation) => annotation.type === "note" || annotation.type === "highlight"),
        "erased highlight and note must remain gone after restart");
    await goTo(app, "Workbench");
    await app.click({ role: "tab", name: "Notes" });
    await app.waitFor(async () => !(await app.text()).includes(note), {
        timeout: 5000,
        what: "erased note to remain absent from Notes after restart",
    });
    await goTo(app, "Library");
    await openBook(app, title);
});
```

Run the Node syntax checks and the real-app spec:

```powershell
node --check e2e/lib/flows.mjs
node --check e2e/specs/reflow-highlight-eraser.test.mjs
pnpm e2e reflow-highlight-eraser
```

Expected: the spec passes on a working local E2E harness. The committed E2E spec is mandatory even when the local harness cannot run. If `pnpm e2e reflow-highlight-eraser` cannot run locally, record explicitly that E2E was not run, provide exact manual verification steps and any observed result only as supplementary evidence, and do not claim end-to-end verification. If Undo cannot be executed, report only that History remained disabled for the highlight deletion and do not claim that History non-restoration was exercised.

- [ ] **Step 4.3: Run the web quality gates (task 4.2)**

Run from the repo root on the final change:

```powershell
pnpm typecheck
pnpm check:design
pnpm test
pnpm build
pnpm foliate:check
node --test scripts/check-pdfjs-imports.test.mjs
```

Expected: every command is clean; `pnpm build` also enforces the startup bundle budget (no heavy engine introduced into startup); `pnpm check:design` reports no new design-system violations; all tests pass without weakening assertions.

- [ ] **Step 4.4: Run the Rust quality gates and commit the E2E work (task 4.3)**

After the web build, run from `src-tauri`:

```powershell
cargo fmt --check
cargo clippy --all-features --all-targets -- -D warnings
cargo test --workspace --lib --tests
```

Then verify only planned files are changed and commit the E2E work:

```powershell
git diff --name-only
git status --short
node --check e2e/lib/reflow-ink.mjs
node --check e2e/specs/reflow-ink-scaling.test.mjs
node --check e2e/specs/reflow-highlight-eraser.test.mjs
node --check e2e/lib/flows.mjs
git add e2e/lib/reflow-ink.mjs e2e/specs/reflow-ink-scaling.test.mjs e2e/lib/flows.mjs e2e/specs/reflow-highlight-eraser.test.mjs
git commit -s -m "test(e2e): cover reflow highlight eraser in the real app" -m "Co-Authored-By: deepseek-v4.1-flash-1214 <noreply@opencode.ai>"
git log -1 --format=%B
```

Expected: fmt, clippy, and Rust tests are clean; `git status` shows no unrelated/pre-existing dirty-path changes swept into this work; the E2E commit is signed off and ends with the exact `Co-Authored-By:` line from the plan header. Report explicitly what was verified, including whether the E2E spec actually ran.

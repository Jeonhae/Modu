# Reflow Ink Scale Normalization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make EPUB/reflowable ink geometry scale correctly with font size, zoom, line-height, pagination, and responsive blocks by introducing versioned v2 anchors while keeping v1 legacy ink readable and unchanged.

**Architecture:** Keep `src/features/reader/lib/ink-anchors.ts` as the frozen v1 path and add an independent `src/features/reader/lib/reflow-ink-v2.ts` module for v2 em/box/content-flow anchoring, browser-verified vertical origin, and per-pass measurement caches. Core validation/navigation are version-aware; builders and interaction write v2 only; the renderer dispatches by payload version and coalesces style-change refresh; v1 remains a read/test legacy path.

**Tech Stack:** React 19, TypeScript, Vite 8, Zustand 5, Vitest + jsdom, Tauri 2, Rust, SQLite, foliate-js runtime, WebDriver E2E.

**Design references:** `docs/superpowers/specs/2026-12-16-reflow-ink-scale-normalization-design.md`, `openspec/changes/reflow-ink-scale-normalization/specs/reflow-ink-anchoring/spec.md`, `openspec/changes/reflow-ink-scale-normalization/design.md`, `openspec/changes/reflow-ink-scale-normalization/tasks.md`.

**Environment note:** On this Windows checkout Cargo is configured with a USTC mirror and `rustc-delay.exe` wrapper in `~/.cargo/config.toml`; use `cargo` from a normal terminal (or `%USERPROFILE%\.cargo\bin\cargo.exe`). Do not commit unrelated generated plugin permission files or dev-server outputs.

---

## Task 1: Core v2 ink types, validation, navigation, and schema compatibility

**Files:**
- Modify: `src/core/types/index.ts` (ink types around `InkWidthLevel`)
- Modify: `src/core/lib/ink-annotation.ts`
- Modify: `src/core/lib/ink-navigation.ts`
- Test: `tests/ink-annotation.test.ts`, `tests/ink-navigation.test.ts`, `tests/ink-backup-compat.test.ts`

- [ ] **Step 1: Add failing v2 validation/navigation/compat tests**

Append to `tests/ink-annotation.test.ts`:

```ts
it("accepts v2 reflow anchors and keeps v1/unknown behavior", async () => {
  const { isSupportedInkPayload: supported } = await import("../src/core/lib/ink-annotation");
  const v2 = {
    version: 2 as const,
    kind: "reflow" as const,
    color: "blue" as const,
    widthLevel: 2 as const,
    sectionIndex: 1,
    points: [
      { kind: "text" as const, cfi: "cfi-t", dxEm: 0.5, dyEm: -0.25 },
      { kind: "block" as const, locator: "block-1", dxEm: 1.25, dyEm: 0.5 },
      { kind: "box" as const, locator: "media-1", fx: -0.1, fy: 1.2 },
      { kind: "section" as const, fx: 1.3, fy: -0.2 },
    ],
  };
  expect(supported(v2)).toBe(true);
  expect(supported({ ...v2, points: [{ kind: "text", cfi: "c", dxEm: 1 }] })).toBe(false);
  expect(supported({ ...v2, kind: "page", pageNumber: 1 })).toBe(false);
  expect(supported({ ...v2, version: 3 })).toBe(false);
  expect(supported({ ...reflowInk, points: [{ kind: "box", locator: "m", fx: Infinity, fy: 0 }] })).toBe(false);
  expect(supported({ ...reflowInk, points: [{ kind: "section", fx: 1.3, fy: 0.2 }] })).toBe(true);
});
```

Append to `tests/ink-navigation.test.ts`:

```ts
it("navigates v2 box/text/block/section anchors without degrading box to section", async () => {
  const { getInkLocationTarget: target } = await import("../src/core/lib/ink-navigation");
  const v2Base = {
    version: 2 as const, kind: "reflow" as const, color: "blue" as const,
    widthLevel: 2 as const, sectionIndex: 4,
  };
  expect(target({ ...base, ink: { ...v2Base, points: [{ kind: "box", locator: "media-cfi", fx: 0.5, fy: 0.5 }] } } as never))
    .toEqual({ kind: "cfi", cfi: "media-cfi" });
  expect(target({ ...base, ink: { ...v2Base, points: [{ kind: "text", cfi: "text-cfi", dxEm: 0, dyEm: 0 }] } } as never))
    .toEqual({ kind: "cfi", cfi: "text-cfi" });
  expect(target({ ...base, ink: { ...v2Base, points: [{ kind: "section", fx: 1.2, fy: 0.4 }] } } as never))
    .toEqual({ kind: "section", sectionIndex: 4 });
});
```

Append to `tests/ink-backup-compat.test.ts`:

```ts
it("round-trips v2 reflow ink verbatim with v1 and unknown payloads", async () => {
  const v2 = {
    ...oldRecord,
    id: "v2",
    type: "note",
    location: "epubcfi(/6/2!/4/2,/1:0,/1:1)",
    ink: {
      version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
      points: [
        { kind: "text", cfi: "epubcfi(/6/2!/4/2,/1:0,/1:1)", dxEm: 0.44, dyEm: -0.33 },
        { kind: "box", locator: "epubcfi(/6/2!/4/4)", fx: 1.2, fy: 0.5 },
      ],
    },
  };
  const stored = JSON.stringify([oldRecord, newInkRecord, v2, { ...oldRecord, id: "v3", ink: { version: 3, kind: "reflow" } }]);
  const restored = validateSyncDomain("annotations", stored) as Array<Record<string, unknown>>;
  expect(restored[2].ink).toEqual(v2.ink);
  expect(restored[3].ink).toEqual({ version: 3, kind: "reflow" });
  expect(AnnotationSchema.parse(v2).ink).toEqual(v2.ink);
});
```

- [ ] **Step 2: Run tests to verify failure**

Run: `pnpm test tests/ink-annotation.test.ts tests/ink-navigation.test.ts tests/ink-backup-compat.test.ts`
Expected: FAIL because v2 is rejected and box navigation returns section/unknown.

- [ ] **Step 3: Add v2 types to `src/core/types/index.ts`**

Keep existing v1 interfaces and add immediately after `InkPointAnchor`:

```ts
export interface InkTextAnchorV2 {
    kind: "text";
    cfi: string;
    dxEm: number;
    dyEm: number;
}

export interface InkBlockAnchorV2 {
    kind: "block";
    locator: string;
    dxEm: number;
    dyEm: number;
}

export interface InkBoxAnchorV2 {
    kind: "box";
    locator: string;
    fx: number;
    fy: number;
}

export interface InkSectionAnchorV2 {
    kind: "section";
    fx: number;
    fy: number;
}

export type InkPointAnchorV2 = InkTextAnchorV2 | InkBlockAnchorV2 | InkBoxAnchorV2 | InkSectionAnchorV2;

export interface InkReflowPayloadV2 {
    version: 2;
    kind: "reflow";
    color: HighlightColor;
    widthLevel: InkWidthLevel;
    sectionIndex: number;
    points: InkPointAnchorV2[];
}

export type InkReflowPayloadAny = InkReflowPayload | InkReflowPayloadV2;
```

Change `InkPayload` to:

```ts
export type InkPayload = InkReflowPayload | InkReflowPayloadV2 | InkPagePayload;
```

- [ ] **Step 4: Make validation version-aware in `src/core/lib/ink-annotation.ts`**

Replace `isReflowPoint` and `isSupportedInkPayload` with version-specific validators:

```ts
function isReflowPointV1(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const point = value as Record<string, unknown>;
  if (point.kind === "text") {
    return typeof point.cfi === "string" && point.cfi.trim().length > 0
      && isFiniteNumber(point.dx) && isFiniteNumber(point.dy);
  }
  if (point.kind === "block") {
    return typeof point.locator === "string" && point.locator.trim().length > 0
      && isFiniteNumber(point.dx) && isFiniteNumber(point.dy);
  }
  if (point.kind === "section") {
    return isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
  }
  return false;
}

function isReflowPointV2(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const point = value as Record<string, unknown>;
  if (point.kind === "text") {
    return typeof point.cfi === "string" && point.cfi.trim().length > 0
      && isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm);
  }
  if (point.kind === "block" || point.kind === "box") {
    return typeof point.locator === "string" && point.locator.trim().length > 0
      && (point.kind === "box"
        ? isFiniteNumber(point.fx) && isFiniteNumber(point.fy)
        : isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm));
  }
  if (point.kind === "section") {
    return isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
  }
  return false;
}

function isInkPalette(value: unknown): boolean {
  return value === "yellow" || value === "green" || value === "blue"
    || value === "red" || value === "orange" || value === "purple";
}

export function isSupportedInkPayload(value: unknown): value is InkPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  if (payload.version !== 1 && payload.version !== 2) return false;
  if (payload.kind !== "reflow" && payload.kind !== "page") return false;
  if (!isInkPalette(payload.color)) return false;
  if (payload.widthLevel !== 1 && payload.widthLevel !== 2 && payload.widthLevel !== 3) return false;
  if (!Array.isArray(payload.points)) return false;
  if (payload.kind === "page") {
    return payload.version === 1 && isPositiveInteger(payload.pageNumber)
      && payload.points.every(isPagePoint);
  }
  if (!isNonNegativeInteger(payload.sectionIndex)) return false;
  return payload.version === 2
    ? payload.points.every(isReflowPointV2)
    : payload.points.every(isReflowPointV1);
}
```

Keep `getInkColor`/`getInkWidthLevel` unchanged; they use `isSupportedInkPayload` and now accept v2.

- [ ] **Step 5: Update navigation in `src/core/lib/ink-navigation.ts`**

Change the first-anchor branch to:

```ts
    const first = ink.points[0];
    if (first?.kind === "text") return { kind: "cfi", cfi: first.cfi };
    if (first?.kind === "block" || first?.kind === "box") {
      return { kind: "cfi", cfi: first.locator };
    }
    return { kind: "section", sectionIndex: ink.sectionIndex };
```

- [ ] **Step 6: Run tests and typecheck**

Run: `pnpm test tests/ink-annotation.test.ts tests/ink-navigation.test.ts tests/ink-backup-compat.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/core/types/index.ts src/core/lib/ink-annotation.ts src/core/lib/ink-navigation.ts tests/ink-annotation.test.ts tests/ink-navigation.test.ts tests/ink-backup-compat.test.ts
git commit -s -m "feat(ink): add v2 reflow payload validation and navigation" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 2: Rust raw-payload preservation regression

**Files:**
- Modify: `src-tauri/src/sync_annotations.rs` (test module near existing `ink_records_of_any_version_round_trip_verbatim_through_groups`)

- [ ] **Step 1: Extend the existing Rust ink round-trip test**

In `ink_records_of_any_version_round_trip_verbatim_through_groups`, add a v2 record:

```rust
let v2_ink = r#"{"id":"v2","type":"note","location":"epubcfi(/6/2!/4/2,/1:0,/1:1)","updatedAt":13,"ink":{"version":2,"kind":"reflow","color":"blue","widthLevel":2,"sectionIndex":0,"points":[{"kind":"text","cfi":"epubcfi(/6/2!/4/2,/1:0,/1:1)","dxEm":0.44,"dyEm":-0.33},{"kind":"box","locator":"epubcfi(/6/2!/4/4)","fx":1.2,"fy":0.5}]}}"#;
let g = group(
    &[
        ("legacy", legacy_pdf),
        ("future", future_ink),
        ("bad", malformed_ink),
        ("v2", v2_ink),
    ],
    &[],
);
let back = Group::parse(&g.to_json()).unwrap();
let resolved = resolve(&[gcopy(1, back)]);
assert_eq!(resolved["v2"], Resolved::Record(v2_ink.to_string()));
```

- [ ] **Step 2: Run Rust test**

Run from `src-tauri/`: `cargo test --lib ink_records_of_any_version_round_trip_verbatim_through_groups`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/sync_annotations.rs
git commit -s -m "test(sync): preserve v2 reflow ink payloads verbatim" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 3: Expose shared v1 DOM helpers without changing behavior

**Files:**
- Modify: `src/features/reader/lib/ink-anchors.ts` (export existing private helpers only; no logic changes)
- Test: `tests/ink-anchors.test.ts`

- [ ] **Step 1: Add `export` modifiers to existing helpers**

Add `export` to these existing declarations in `ink-anchors.ts` (do not change their bodies): `interface ResolvedAnchorTarget`, `readBox`, `measureRangeRect`, `measureElementRect`, `cfiFromRange`, `readCaret`, `textLengthOf`, `elementsAtPoint`, `prepareTextRange`, and `resolveLocatorTarget`.

- [ ] **Step 2: Run v1 anchor regression tests**

Run: `pnpm test tests/ink-anchors.test.ts && pnpm typecheck`
Expected: PASS with no behavior changes.

- [ ] **Step 3: Commit**

```bash
git add src/features/reader/lib/ink-anchors.ts
git commit -s -m "refactor(ink): expose shared anchor DOM helpers for v2" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 4: Implement independent v2 reflow anchor module

**Files:**
- Create: `src/features/reader/lib/reflow-ink-v2.ts`
- Test: `tests/reflow-ink-v2.test.ts`

- [ ] **Step 1: Write failing v2 anchor tests**

Create `tests/reflow-ink-v2.test.ts`:

```ts
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InkPointAnchorV2, InkReflowPayloadV2 } from "../src/core/types";
import {
  ReflowV2MeasurementCache,
  contentFlowBoxForDocument,
  createReflowV2PointAnchor,
  isValidReflowV2Anchor,
  quantizeReflowV2Anchor,
  resolveReflowV2PointAnchor,
  resolveReflowV2StrokePoints,
} from "../src/features/reader/lib/reflow-ink-v2";

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

function mockRect(el: Element, r: DOMRect): void {
  Object.defineProperty(el, "getBoundingClientRect", { configurable: true, writable: true, value: () => r });
}

const rangeRectDescriptor = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
let rangeRect: DOMRect | null = null;

beforeEach(() => {
  document.body.innerHTML = "";
  rangeRect = null;
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    writable: true,
    value: () => rangeRect ?? rect(0, 0, 0, 0),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  if (rangeRectDescriptor) Object.defineProperty(Range.prototype, "getBoundingClientRect", rangeRectDescriptor);
  else delete (Range.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
  delete (document as unknown as Record<string, unknown>).elementsFromPoint;
});

function makeTextDoc() {
  document.body.innerHTML = "<p id='p' style='font-size:18px'>Hello</p>";
  const p = document.getElementById("p")!;
  const text = p.firstChild as Text;
  (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => ({ offsetNode: text, offset: 0 });
  const view = { getCFI: () => "cfi-text" };
  mockRect(p, rect(0, 0, 120, 28));
  return { doc: document, p, text, view };
}

describe("reflow ink v2", () => {
  it("stores text em offsets and scales with computed font size", () => {
    const { doc, p, text, view } = makeTextDoc();
    rangeRect = rect(100, 50, 13, 20.444);
    const anchor = createReflowV2PointAnchor(doc, view, 1, { x: 108, y: 44 });
    expect(anchor).toEqual({ kind: "text", cfi: "cfi-text", dxEm: 0.44444, dyEm: -0.33333 });

    mockRect(p, rect(10, 0, 240, 56));
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "36px" } as CSSStyleDeclaration);
    const resolved = resolveReflowV2PointAnchor(anchor as InkPointAnchorV2, {
      view, doc, sectionIndex: 1, fallbackFontSize: 36,
    });
    expect(resolved).toEqual({ x: 10 + 0.44444 * 36, y: 50 + -0.33333 * 36 });
    expect(text.data).toBe("Hello");
  });

  it("keeps glyph attachment when line-height moves the range rect top", () => {
    const anchor: InkPointAnchorV2 = { kind: "text", cfi: "cfi-text", dxEm: 0.5, dyEm: -0.25 };
    const doc = document;
    document.body.innerHTML = "<p style='font-size:18px'>Hello</p>";
    const p = document.querySelector("p")!;
    const t = p.firstChild as Text;
    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => ({ offsetNode: t, offset: 0 });
    const view = { resolveNavigation: () => ({ index: 0, anchor: (d: Document) => { const r = d.createRange(); r.setStart(t, 0); r.setEnd(t, 1); return r; } }) };
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px" } as CSSStyleDeclaration);
    rangeRect = rect(100, 16.444, 13, 20.444);
    expect(resolveReflowV2PointAnchor(anchor, { view, doc, sectionIndex: 0, fallbackFontSize: 18 }))
      .toEqual({ x: 109, y: 16.444 - 4.5 });
    rangeRect = rect(100, 4, 13, 20.444);
    expect(resolveReflowV2PointAnchor(anchor, { view, doc, sectionIndex: 0, fallbackFontSize: 18 }))
      .toEqual({ x: 109, y: -0.5 });
  });

  it("uses normalized box fractions for media elements and unclamped section flow box", () => {
    document.body.innerHTML = "<img id='pic'><div id='flow'>content</div>";
    const img = document.getElementById("pic")!;
    mockRect(img, rect(20, 30, 200, 100));
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [img];
    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => null;
    const view = { getCFI: () => "media-cfi" };
    const anchor = createReflowV2PointAnchor(document, view, 0, { x: 70, y: 55 });
    expect(anchor).toEqual({ kind: "box", locator: "media-cfi", fx: 0.25, fy: 0.25 });

    mockRect(img, rect(40, 60, 400, 200));
    const originalCreateRange = document.createRange.bind(document);
    vi.spyOn(document, "createRange").mockImplementation(() => {
      const r = originalCreateRange();
      r.selectNodeContents = vi.fn();
      Object.defineProperty(r, "getBoundingClientRect", { configurable: true, value: () => rect(0, 10, 850, 300) });
      return r;
    });
    expect(resolveReflowV2PointAnchor(anchor as InkPointAnchorV2, {
      view: { resolveNavigation: () => ({ index: 0, anchor: () => img }) },
      doc: document, sectionIndex: 0, fallbackFontSize: 18,
    })).toEqual({ x: 140, y: 110 });
    expect(contentFlowBoxForDocument(document)).toEqual({ left: 0, top: 10, width: 850, height: 300 });
  });

  it("caches measurements per pass and rejects malformed/zero-size anchors", () => {
    const p = document.createElement("p");
    p.textContent = "Hello";
    document.body.appendChild(p);
    mockRect(p, rect(0, 0, 100, 30));
    const getStyle = vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "20px" } as CSSStyleDeclaration);
    const cache = new ReflowV2MeasurementCache();
    const view = { resolveNavigation: () => ({ index: 0, anchor: () => p }) };
    const anchor: InkPointAnchorV2 = { kind: "block", locator: "block-cfi", dxEm: 0.5, dyEm: 1 };
    expect(resolveReflowV2PointAnchor(anchor, { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache }))
      .toEqual({ x: 10, y: 20 });
    expect(resolveReflowV2PointAnchor(anchor, { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache }))
      .toEqual({ x: 10, y: 20 });
    expect(getStyle).toHaveBeenCalledTimes(1);
    expect(isValidReflowV2Anchor({ kind: "section", fx: Infinity, fy: 0 })).toBe(false);
    expect(quantizeReflowV2Anchor({ kind: "box", locator: "m", fx: 0.123456, fy: -0.000004 }))
      .toEqual({ kind: "box", locator: "m", fx: 0.12346, fy: 0 });
    expect(resolveReflowV2StrokePoints({ points: [anchor] } as InkReflowPayloadV2, {
      view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache,
    })).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/reflow-ink-v2.test.ts`
Expected: FAIL because module does not exist.

- [ ] **Step 3: Create `src/features/reader/lib/reflow-ink-v2.ts`**

Implement the module with these exports and behavior:

```ts
import type {
    InkBlockAnchorV2,
    InkBoxAnchorV2,
    InkPointAnchorV2,
    InkReflowPayloadV2,
    InkSectionAnchorV2,
    InkTextAnchorV2,
} from "../../../core/types";
import {
    cfiFromRange,
    elementsAtPoint,
    measureElementRect,
    measureRangeRect,
    prepareTextRange,
    readBox,
    readCaret,
    resolveLocatorTarget,
    textLengthOf,
    type Box,
    type InkAnchorPoint,
    type ReflowAnchorView,
    type ResolvedAnchorTarget,
} from "./ink-anchors";

export const DEFAULT_V2_FONT_SIZE = 18;
export const MEDIA_BLOCK_TAGS = new Set(["IMG", "PICTURE", "SVG", "CANVAS", "VIDEO"]);
export const V2_BLOCK_SELECTOR = [
    "p", "li", "blockquote", "figure", "figcaption", "img", "picture",
    "div", "section", "article", "aside", "pre", "table", "td", "th",
    "h1", "h2", "h3", "h4", "h5", "h6", "svg", "canvas", "video",
].join(",");
const V2_BLOCK_TAGS = new Set(V2_BLOCK_SELECTOR.split(",").map((tag) => tag.toUpperCase()));

export interface ReflowV2Context {
    view?: ReflowAnchorView | null;
    doc?: Document | null;
    sectionIndex?: number;
    fallbackFontSize?: number | null;
    cache?: ReflowV2MeasurementCache | null;
}

interface CachedBlock {
    element: Element;
    rect: Box;
    area: number;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function round5(value: number): number {
    if (!Number.isFinite(value)) return 0;
    const rounded = Math.round(value * 100000) / 100000;
    return rounded === 0 ? 0 : rounded;
}

export function isValidReflowV2Anchor(value: unknown): value is InkPointAnchorV2 {
    if (!value || typeof value !== "object") return false;
    const point = value as Record<string, unknown>;
    if (point.kind === "text") {
        return typeof point.cfi === "string" && point.cfi.trim().length > 0
            && isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm);
    }
    if (point.kind === "block") {
        return typeof point.locator === "string" && point.locator.trim().length > 0
            && isFiniteNumber(point.dxEm) && isFiniteNumber(point.dyEm);
    }
    if (point.kind === "box") {
        return typeof point.locator === "string" && point.locator.trim().length > 0
            && isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
    }
    if (point.kind === "section") {
        return isFiniteNumber(point.fx) && isFiniteNumber(point.fy);
    }
    return false;
}

export function quantizeReflowV2Anchor(anchor: InkPointAnchorV2): InkPointAnchorV2 {
    if (anchor.kind === "text") {
        return { kind: "text", cfi: anchor.cfi, dxEm: round5(anchor.dxEm), dyEm: round5(anchor.dyEm) };
    }
    if (anchor.kind === "block") {
        return { kind: "block", locator: anchor.locator, dxEm: round5(anchor.dxEm), dyEm: round5(anchor.dyEm) };
    }
    if (anchor.kind === "box") {
        return { kind: "box", locator: anchor.locator, fx: round5(anchor.fx), fy: round5(anchor.fy) };
    }
    return { kind: "section", fx: round5(anchor.fx), fy: round5(anchor.fy) };
}

export class ReflowV2MeasurementCache {
    private fonts = new WeakMap<Element, number>();
    private rects = new WeakMap<Element, Box | null>();
    private contentBoxes = new WeakMap<Document, Box | null>();
    private blocks = new WeakMap<Document, CachedBlock[]>();

    clear(): void {
        this.fonts = new WeakMap();
        this.rects = new WeakMap();
        this.contentBoxes = new WeakMap();
        this.blocks = new WeakMap();
    }

    fontFor(element: Element, resolve: () => number): number {
        const cached = this.fonts.get(element);
        if (cached !== undefined) return cached;
        const value = resolve();
        this.fonts.set(element, value);
        return value;
    }

    rectFor(element: Element, measure: () => Box | null): Box | null {
        if (this.rects.has(element)) return this.rects.get(element) ?? null;
        const value = measure();
        this.rects.set(element, value);
        return value;
    }

    contentBoxFor(doc: Document, measure: () => Box | null): Box | null {
        if (this.contentBoxes.has(doc)) return this.contentBoxes.get(doc) ?? null;
        const value = measure();
        this.contentBoxes.set(doc, value);
        return value;
    }

    blocksFor(doc: Document): CachedBlock[] {
        const cached = this.blocks.get(doc);
        if (cached) return cached;
        const candidates: CachedBlock[] = [];
        try {
            for (const element of Array.from(doc.querySelectorAll(V2_BLOCK_SELECTOR))) {
                const rect = this.rectFor(element, () => measureElementRect(element));
                if (!rect) continue;
                candidates.push({ element, rect, area: rect.width * rect.height });
            }
        } catch {
            // Return what was measurable.
        }
        this.blocks.set(doc, candidates);
        return candidates;
    }
}

function isElement(value: unknown): value is Element {
    return Boolean(value && typeof value === "object" && (value as { nodeType?: unknown }).nodeType === 1);
}

function elementFromNode(node: Node | null | undefined): Element | null {
    if (!node) return null;
    if (node.nodeType === 1) return node as Element;
    return (node as { parentElement?: Element | null }).parentElement ?? null;
}

function elementFromTarget(target: ResolvedAnchorTarget): Element | null {
    const value = target.value as unknown;
    if (isElement(value)) return value;
    if (value && typeof value === "object") {
        const range = value as Range;
        if (isElement(range.commonAncestorContainer)) return range.commonAncestorContainer as Element;
        return elementFromNode(range.startContainer ?? null);
    }
    return null;
}

function readComputedFontSize(element: Element | null | undefined): number | null {
    if (!element) return null;
    try {
        const win = element.ownerDocument?.defaultView;
        if (!win || typeof win.getComputedStyle !== "function") return null;
        const parsed = Number.parseFloat(win.getComputedStyle(element).fontSize);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    } catch {
        return null;
    }
}

export function resolveV2FontSize(element: Element | null | undefined, context: ReflowV2Context): number {
    const fallback = isFiniteNumber(context.fallbackFontSize) && context.fallbackFontSize > 0
        ? context.fallbackFontSize
        : DEFAULT_V2_FONT_SIZE;
    const compute = () => {
        const own = readComputedFontSize(element);
        if (own) return own;
        const root = element?.ownerDocument?.documentElement ?? context.doc?.documentElement ?? null;
        const rootSize = readComputedFontSize(root);
        return rootSize ?? fallback;
    };
    if (element && context.cache) return context.cache.fontFor(element, compute);
    return compute();
}

export function computeContentFlowBox(doc: Document | null | undefined): Box | null {
    if (!doc) return null;
    const body = doc.body ?? null;
    if (body && typeof doc.createRange === "function") {
        try {
            const range = doc.createRange();
            range.selectNodeContents(body);
            const rect = readBox(range.getBoundingClientRect?.(), true);
            if (rect) return rect;
        } catch {
            // Fall through to element boxes.
        }
    }
    for (const element of [body, doc.documentElement]) {
        if (!element) continue;
        const rect = readBox(element.getBoundingClientRect?.(), true);
        if (rect) return rect;
    }
    return null;
}

export function contentFlowBoxForDocument(doc: Document | null | undefined, cache?: ReflowV2MeasurementCache | null): Box | null {
    if (!doc) return null;
    if (cache) return cache.contentBoxFor(doc, () => computeContentFlowBox(doc));
    return computeContentFlowBox(doc);
}

function isV2BlockElement(element: Element): boolean {
    try {
        if (typeof element.matches === "function" && element.matches(V2_BLOCK_SELECTOR)) return true;
    } catch {
        // Fall through to tag-name check.
    }
    const tag = (element as { tagName?: unknown; nodeName?: unknown }).tagName
        ?? (element as { nodeName?: unknown }).nodeName;
    return typeof tag === "string" && V2_BLOCK_TAGS.has(tag.toUpperCase());
}

function isMediaElement(element: Element): boolean {
    const tag = (element as { tagName?: unknown; nodeName?: unknown }).tagName
        ?? (element as { nodeName?: unknown }).nodeName;
    return typeof tag === "string" && MEDIA_BLOCK_TAGS.has(tag.toUpperCase());
}

function blockRectFor(element: Element, cache?: ReflowV2MeasurementCache | null): Box | null {
    if (cache) return cache.rectFor(element, () => measureElementRect(element));
    return measureElementRect(element);
}

function findV2BlockAtPoint(doc: Document, point: InkAnchorPoint, cache?: ReflowV2MeasurementCache | null): CachedBlock | null {
    for (const element of elementsAtPoint(doc, point.x, point.y)) {
        if (!isV2BlockElement(element)) continue;
        const rect = blockRectFor(element, cache);
        if (!rect) continue;
        return { element, rect, area: rect.width * rect.height };
    }
    const candidates = cache ? cache.blocksFor(doc) : (() => {
        const result: CachedBlock[] = [];
        try {
            for (const element of Array.from(doc.querySelectorAll(V2_BLOCK_SELECTOR))) {
                const rect = measureElementRect(element);
                if (rect) result.push({ element, rect, area: rect.width * rect.height });
            }
        } catch { /* ignore */ }
        return result;
    })();
    let best: CachedBlock | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
        const r = candidate.rect;
        const dx = point.x < r.left ? r.left - point.x : point.x > r.left + r.width ? point.x - (r.left + r.width) : 0;
        const dy = point.y < r.top ? r.top - point.y : point.y > r.top + r.height ? point.y - (r.top + r.height) : 0;
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance || (distance === bestDistance && best && candidate.area < best.area)) {
            best = candidate;
            bestDistance = distance;
        }
    }
    return best;
}

function locatorForElement(view: ReflowAnchorView | null | undefined, sectionIndex: number, doc: Document, element: Element): string | null {
    try {
        const range = doc.createRange();
        range.selectNodeContents(element);
        return cfiFromRange(view, sectionIndex, range);
    } catch {
        return null;
    }
}

export function createReflowV2PointAnchor(
    doc: Document | null | undefined,
    view: ReflowAnchorView | null | undefined,
    sectionIndex: number,
    point: InkAnchorPoint,
    options: Omit<ReflowV2Context, "doc" | "view" | "sectionIndex"> = {},
): InkPointAnchorV2 | null {
    if (!doc || !isFiniteNumber(point.x) || !isFiniteNumber(point.y)) return null;
    if (!Number.isInteger(sectionIndex) || sectionIndex < 0) return null;
    const context: ReflowV2Context = { ...options, doc, view, sectionIndex };

    const caret = readCaret(doc, point.x, point.y);
    if (caret?.node && caret.node.nodeType === 3) {
        const textNode = caret.node as Text;
        const length = textLengthOf(textNode);
        if (length > 0) {
            const start = Math.min(Math.max(caret.offset, 0), length - 1);
            const end = Math.min(start + 1, length);
            try {
                const range = doc.createRange();
                range.setStart(textNode, start);
                range.setEnd(textNode, end);
                const rect = measureRangeRect(range);
                const cfi = rect ? cfiFromRange(view, sectionIndex, range) : null;
                if (rect && cfi) {
                    const font = resolveV2FontSize(textNode.parentElement ?? null, context);
                    return quantizeReflowV2Anchor({
                        kind: "text",
                        cfi,
                        dxEm: (point.x - rect.left) / font,
                        dyEm: (point.y - rect.top) / font,
                    });
                }
            } catch { /* fall through */ }
        }
    }

    const block = findV2BlockAtPoint(doc, point, options.cache ?? null);
    if (block) {
        const locator = locatorForElement(view, sectionIndex, doc, block.element);
        if (locator) {
            const rect = block.rect;
            if (isMediaElement(block.element)) {
                return quantizeReflowV2Anchor({
                    kind: "box",
                    locator,
                    fx: (point.x - rect.left) / rect.width,
                    fy: (point.y - rect.top) / rect.height,
                });
            }
            const font = resolveV2FontSize(block.element, context);
            return quantizeReflowV2Anchor({
                kind: "block",
                locator,
                dxEm: (point.x - rect.left) / font,
                dyEm: (point.y - rect.top) / font,
            });
        }
    }

    const box = contentFlowBoxForDocument(doc, options.cache ?? null);
    if (!box) return null;
    const fx = (point.x - box.left) / box.width;
    const fy = (point.y - box.top) / box.height;
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) return null;
    return quantizeReflowV2Anchor({ kind: "section", fx, fy });
}

function textElementForRange(range: Range): Element | null {
    const start = range.startContainer;
    if (start.nodeType === 3) return start.parentElement;
    return isElement(start) ? start : null;
}

function resolveTextRect(target: ResolvedAnchorTarget): { rect: Box; element: Element | null } | null {
    const value = target.value as unknown;
    if (!value || typeof value !== "object") return null;
    const range = value as Range;
    if (typeof range.startContainer === "undefined" || typeof range.setStart !== "function") return null;
    const prepared = prepareTextRange(range, target.doc);
    if (!prepared) return null;
    const rect = measureRangeRect(prepared) ?? (prepared !== range ? measureRangeRect(range) : null);
    if (!rect) return null;
    return { rect, element: textElementForRange(prepared) ?? textElementForRange(range) };
}

function pointFromEm(rect: Box, dxEm: number, dyEm: number, font: number): InkAnchorPoint | null {
    const point = { x: rect.left + dxEm * font, y: rect.top + dyEm * font };
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

export function resolveReflowV2PointAnchor(
    anchor: InkPointAnchorV2,
    context: ReflowV2Context = {},
): InkAnchorPoint | null {
    if (!isValidReflowV2Anchor(anchor)) return null;
    const ctx: ReflowV2Context = context ?? {};

    if (anchor.kind === "section") {
        const box = contentFlowBoxForDocument(ctx.doc ?? null, ctx.cache ?? null);
        if (!box) return null;
        const point = { x: box.left + anchor.fx * box.width, y: box.top + anchor.fy * box.height };
        return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
    }

    const locator = anchor.kind === "text" ? anchor.cfi : anchor.locator;
    const target = resolveLocatorTarget(locator, {
        view: ctx.view,
        doc: ctx.doc ?? null,
        sectionIndex: ctx.sectionIndex,
    });
    if (!target) return null;

    if (anchor.kind === "text") {
        const measured = resolveTextRect(target);
        if (!measured) return null;
        const font = resolveV2FontSize(measured.element, ctx);
        return pointFromEm(measured.rect, anchor.dxEm, anchor.dyEm, font);
    }

    if (anchor.kind === "block") {
        const element = elementFromTarget(target);
        const rect = element ? blockRectFor(element, ctx.cache ?? null) : null;
        if (!rect) return null;
        const font = resolveV2FontSize(element, ctx);
        return pointFromEm(rect, anchor.dxEm, anchor.dyEm, font);
    }

    const element = elementFromTarget(target);
    const rect = element ? blockRectFor(element, ctx.cache ?? null) : null;
    if (!rect) return null;
    const point = {
        x: rect.left + anchor.fx * rect.width,
        y: rect.top + anchor.fy * rect.height,
    };
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

export interface ResolveReflowV2StrokeOptions {
    allowAnchor?: (anchor: InkPointAnchorV2, index: number) => boolean;
}

export function resolveReflowV2StrokePoints(
    payload: Pick<InkReflowPayloadV2, "points"> | readonly InkPointAnchorV2[] | null | undefined,
    context: ReflowV2Context,
    options: ResolveReflowV2StrokeOptions = {},
): InkAnchorPoint[] {
    const raw = Array.isArray(payload)
        ? payload
        : payload && typeof payload === "object" && Array.isArray(payload.points)
            ? payload.points
            : null;
    if (!raw) return [];
    const result: InkAnchorPoint[] = [];
    raw.forEach((anchor, index) => {
        if (!isValidReflowV2Anchor(anchor)) return;
        if (options.allowAnchor) {
            try {
                if (!options.allowAnchor(anchor, index)) return;
            } catch {
                return;
            }
        }
        let point: InkAnchorPoint | null = null;
        try {
            point = resolveReflowV2PointAnchor(anchor, context);
        } catch {
            point = null;
        }
        if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
            result.push(point);
        }
    });
    return result;
}
```

- [ ] **Step 4: Run tests to verify pass and fix mock/order issues**

Run: `pnpm test tests/reflow-ink-v2.test.ts && pnpm typecheck`
Expected: PASS. If test 3's mocked `createRange` is not used by `contentFlowBoxForDocument` due to range spy ordering, mock `document.createRange` before calling and restore in `afterEach`; do not weaken assertions.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/lib/reflow-ink-v2.ts tests/reflow-ink-v2.test.ts
git commit -s -m "feat(ink): add scale-independent v2 reflow anchor module" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 5: Add v2 reflow builders and version-aware renderable helpers

**Files:**
- Modify: `src/features/reader/engines/foliate-ink-core.ts`
- Test: `tests/foliate-ink-render.test.ts`

- [ ] **Step 1: Add failing core builder test**

Append to `tests/foliate-ink-render.test.ts`:

```ts
it("builds v2 reflow payloads and box locators while keeping v1 legacy builders", async () => {
  const { buildReflowInkPayloadV2, buildReflowInkAnnotationV2 } = await import("../src/features/reader/engines/foliate-ink-core");
  const points = [
    { kind: "text" as const, cfi: "cfi-text", dxEm: 0.5, dyEm: -0.25 },
    { kind: "box" as const, locator: "media-1", fx: 1.2, fy: 0.5 },
  ];
  const payload = buildReflowInkPayloadV2({ sectionIndex: 2, color: "red", widthLevel: 3, points });
  expect(payload).toMatchObject({ version: 2, kind: "reflow", sectionIndex: 2, color: "red", widthLevel: 3 });
  const annotation = buildReflowInkAnnotationV2({ bookId: "b", sectionIndex: 2, points });
  expect(annotation?.location).toBe("cfi-text");
  const boxOnly = buildReflowInkAnnotationV2({
    bookId: "b", sectionIndex: 2,
    points: [{ kind: "box", locator: "media-1", fx: 0.5, fy: 0.5 }, { kind: "section", fx: 0.2, fy: 0.3 }],
  });
  expect(boxOnly?.location).toBe("media-1");
  expect(getRenderableReflowInk(boxOnly!)).toMatchObject({ version: 2 });
  const legacy = buildReflowInkPayload({ sectionIndex: 0, points: [{ kind: "text", cfi: "c", dx: 1, dy: 2 }] });
  expect(legacy?.version).toBe(1);
});
```

- [ ] **Step 2: Run test to verify failure**

Run: `pnpm test tests/foliate-ink-render.test.ts -t "builds v2 reflow payloads"`
Expected: FAIL because v2 builders are absent.

- [ ] **Step 3: Implement v2 builders in `src/features/reader/engines/foliate-ink-core.ts`**

Update imports to include `InkPointAnchorV2`, `InkReflowPayloadAny`, `InkReflowPayloadV2` and import `isValidReflowV2Anchor`, `quantizeReflowV2Anchor` from `../lib/reflow-ink-v2` (watch for circular imports: `reflow-ink-v2.ts` imports only types/helpers from `ink-anchors.ts`, not `foliate-ink-core.ts`).

Change `getRenderableReflowInk` return type/body:

```ts
export function getRenderableReflowInk(
    annotation: Annotation | null | undefined,
): InkReflowPayloadAny | null {
    if (!annotation || typeof annotation !== "object") return null;
    if (!isInkAnnotation(annotation)) return null;
    const ink = annotation.ink;
    if (ink === undefined || !isSupportedInkPayload(ink)) return null;
    if (ink.kind !== "reflow") return null;
    if (!Array.isArray(ink.points) || ink.points.length < 2) return null;
    return ink;
}
```

Change `getReflowInkLocation`:

```ts
function getReflowInkLocation(payload: InkReflowPayloadAny): string {
    const first = payload.points[0];
    if (first?.kind === "text") return first.cfi;
    if (first?.kind === "block" || first?.kind === "box") return first.locator;
    return `section:${payload.sectionIndex}`;
}
```

Keep `buildReflowInkPayload` and `buildReflowInkAnnotation` as v1 legacy builders. Add after them:

```ts
export interface BuildReflowInkV2PayloadInput {
    sectionIndex: number;
    color?: HighlightColor | string | null;
    widthLevel?: InkWidthLevel | number | null;
    points: readonly InkPointAnchorV2[] | readonly unknown[];
}

function normalizeV2Anchors(points: readonly unknown[]): InkPointAnchorV2[] {
    const anchors: InkPointAnchorV2[] = [];
    for (const value of points) {
        if (!isValidReflowV2Anchor(value)) continue;
        anchors.push(quantizeReflowV2Anchor(value));
    }
    return anchors;
}

export function buildReflowInkPayloadV2(input: BuildReflowInkV2PayloadInput): InkReflowPayloadV2 | null {
    if (!input || typeof input !== "object") return null;
    if (!Number.isInteger(input.sectionIndex) || input.sectionIndex < 0) return null;
    const points = normalizeV2Anchors(Array.isArray(input.points) ? input.points : []);
    if (points.length < 2) return null;
    return {
        version: 2,
        kind: "reflow",
        color: normalizeInkColor(input.color),
        widthLevel: normalizeInkWidthLevel(input.widthLevel),
        sectionIndex: input.sectionIndex,
        points,
    };
}

export interface BuildReflowInkV2AnnotationInput extends BuildReflowInkV2PayloadInput {
    bookId: string;
    id?: string;
    createdAt?: Date | string | number | null;
}

export function buildReflowInkAnnotationV2(input: BuildReflowInkV2AnnotationInput): Annotation | null {
    if (!input || typeof input !== "object" || typeof input.bookId !== "string") return null;
    const payload = buildReflowInkPayloadV2(input);
    if (!payload) return null;
    const id = typeof input.id === "string" && input.id.trim().length > 0 ? input.id : createInkId();
    return {
        id,
        bookId: input.bookId,
        type: "note",
        location: getReflowInkLocation(payload),
        selectedText: INK_PLACEHOLDER_TEXT,
        color: payload.color,
        createdAt: toDate(input.createdAt),
        ink: payload,
    };
}
```

`getInkAnnotationSectionIndex`/`getInkAnnotationRenderSectionIndex` now see `InkReflowPayloadAny` via `getRenderableReflowInk`; they only use `sectionIndex`, so no body change needed.

- [ ] **Step 4: Run core tests and typecheck**

Run: `pnpm test tests/foliate-ink-render.test.ts tests/ink-annotation.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/features/reader/engines/foliate-ink-core.ts tests/foliate-ink-render.test.ts
git commit -s -m "feat(ink): add v2 reflow builders and box location support" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 6: Renderer v2 resolution, measurement cache, and coalesced style refresh

**Files:**
- Modify: `src/features/reader/engines/foliate-ink-render-cache.ts`
- Modify: `src/features/reader/engines/foliate-engine.ts` (`handleExternalStyleChange`)
- Test: `tests/foliate-ink-render.test.ts`, `tests/foliate-ink-engine-modules.test.ts`

- [ ] **Step 1: Add failing renderer scaling and coalescing tests**

Append to `tests/foliate-ink-render.test.ts`:

```ts
it("scales v2 text, block, and media box ink when font size or zoom changes", async () => {
    const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 }, "<p>Hello</p><img id='pic'>");
    const p = doc.querySelector("p")!;
    const img = doc.querySelector("img")!;
    const text = p.firstChild as Text;
    mockElementRect(p, { left: 10, top: 20, width: 100, height: 30 });
    mockElementRect(img, { left: 20, top: 80, width: 200, height: 100 });
    Object.defineProperty(doc, "caretPositionFromPoint", { configurable: true, value: () => ({ offsetNode: text, offset: 0 }) });
    let currentRangeRect = { left: 100, top: 50, width: 13, height: 20 };
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(() => domRect(currentRangeRect));
    const mock = makeOverlayerMock();
    const resolveNavigation = vi.fn((target: string) => {
        if (target === "text-cfi") return { index: 0, anchor: (d: Document) => { const r = d.createRange(); r.setStart(text, 0); r.setEnd(text, 1); return r; } };
        if (target === "block-cfi") return { index: 0, anchor: () => p };
        if (target === "img-cfi") return { index: 0, anchor: () => img };
        return null;
    });
    const { engine, view } = makeHarness({
        sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        resolveNavigation,
    });
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px" } as CSSStyleDeclaration);
    await engine.addInkAnnotation(sectionInk("v2", 0, [], {
        ink: {
            version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
            points: [
                { kind: "text", cfi: "text-cfi", dxEm: 0.5, dyEm: -0.25 },
                { kind: "box", locator: "img-cfi", fx: 0.25, fy: 0.5 },
                { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 0.5 },
            ],
        },
    }));
    expect(mock.addInk).toHaveBeenLastCalledWith("v2", [
        { x: 109, y: 45.5 }, { x: 70, y: 130 }, { x: 28, y: 29 },
    ], getHighlightSolidColor("blue"), 3);

    mockElementRect(p, { left: 10, top: 20, width: 200, height: 60 });
    currentRangeRect = { left: 100, top: 80, width: 26, height: 40 };
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "36px" } as CSSStyleDeclaration);
    engine.setZoomLevel(2);
    expect(mock.addInk).toHaveBeenLastCalledWith("v2", [
        { x: 118, y: 71 }, { x: 70, y: 130 }, { x: 46, y: 38 },
    ], getHighlightSolidColor("blue"), 6);
    expect(view.search).not.toHaveBeenCalled();
});

it("keeps fixed-pixel publisher text geometry while width follows global content scale", async () => {
    const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 }, "<p>Hello</p>");
    const p = doc.querySelector("p")!;
    const text = p.firstChild as Text;
    mockElementRect(p, { left: 10, top: 20, width: 100, height: 30 });
    Object.defineProperty(doc, "caretPositionFromPoint", { configurable: true, value: () => ({ offsetNode: text, offset: 0 }) });
    const mock = makeOverlayerMock();
    const { engine } = makeHarness({
        sections: [{ index: 0, doc, overlayer: mock.overlayer }],
        resolveNavigation: () => ({ index: 0, anchor: (d: Document) => {
            const r = d.createRange(); r.setStart(text, 0); r.setEnd(text, 1); return r;
        } }),
    });
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(domRect({ left: 100, top: 50, width: 8, height: 16 }));
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px" } as CSSStyleDeclaration);
    await engine.addInkAnnotation(sectionInk("fixed-px", 0, [], {
        ink: { version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
            points: [{ kind: "text", cfi: "fixed", dxEm: 0.5, dyEm: 0.5 }, { kind: "text", cfi: "fixed", dxEm: 1, dyEm: 1 }] },
    }));
    engine.setZoomLevel(2);
    expect(mock.addInk).toHaveBeenLastCalledWith("fixed-px",
        [{ x: 109, y: 59 }, { x: 118, y: 68 }], getHighlightSolidColor("blue"), 6);
});

it("keeps v1 section placement unchanged after a layout refresh", async () => {
    const doc = makeSectionDoc({ left: 0, top: 0, width: 400, height: 800 });
    const mock = makeOverlayerMock();
    const { engine } = makeHarness({ sections: [{ index: 0, doc, overlayer: mock.overlayer }] });
    const v1 = sectionInk("legacy", 0, [
        { kind: "section", fx: 0.5, fy: 0.5 },
        { kind: "section", fx: 0.75, fy: 0.5 },
    ]);
    await engine.addInkAnnotation(v1);
    expect(mock.addInk).toHaveBeenLastCalledWith("legacy", [{ x: 200, y: 400 }, { x: 300, y: 400 }], getHighlightSolidColor("blue"), 3);
    engine.refreshInkLayout();
    expect(mock.addInk).toHaveBeenLastCalledWith("legacy", [{ x: 200, y: 400 }, { x: 300, y: 400 }], getHighlightSolidColor("blue"), 3);
});
```

Also add imports for `ReflowV2MeasurementCache`, `resolveReflowV2StrokePoints`, and `InkReflowPayloadV2` to `tests/foliate-ink-engine-modules.test.ts`, and add a direct renderer coalescing test with a fake host proving `invalidateLayout({ refreshNow: false, schedule: true })` draws nothing synchronously and exactly once after the captured animation frame, while `invalidateLayout()` draws synchronously once without scheduling another frame.

Append to `tests/foliate-ink-engine-modules.test.ts` a direct renderer cache test:

```ts
it("reuses computed font size and box measurements within one layout generation", () => {
    const p = document.createElement("p");
    document.body.appendChild(p);
    let measureCount = 0;
    Object.defineProperty(p, "getBoundingClientRect", {
        configurable: true,
        value: () => { measureCount += 1; return { left: 10, top: 20, width: 100, height: 30, right: 110, bottom: 50, x: 10, y: 20, toJSON: () => ({}) } as DOMRect; },
    });
    const getStyle = vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "18px" } as CSSStyleDeclaration);
    const cache = new ReflowV2MeasurementCache();
    const view = { resolveNavigation: () => ({ index: 0, anchor: () => p }) };
    const payload: InkReflowPayloadV2 = {
        version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0,
        points: [
            { kind: "block", locator: "b", dxEm: 0.5, dyEm: 0.5 },
            { kind: "block", locator: "b", dxEm: 1, dyEm: 1 },
        ],
    };
    expect(resolveReflowV2StrokePoints(payload, { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache }))
        .toEqual([{ x: 19, y: 29 }, { x: 28, y: 38 }]);
    expect(getStyle).toHaveBeenCalledTimes(1);
    expect(measureCount).toBe(1);
    cache.clear();
    resolveReflowV2StrokePoints(payload, { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache });
    expect(getStyle).toHaveBeenCalledTimes(2);
    expect(measureCount).toBe(2);
});
```

- [ ] **Step 2: Run tests to verify failure**

Run: `pnpm test tests/foliate-ink-render.test.ts tests/foliate-ink-engine-modules.test.ts -t "v2|reuses computed|refreshes once"`
Expected: FAIL because renderer still uses v1 resolver and no cache.

- [ ] **Step 3: Update `foliate-ink-render-cache.ts`**

Add imports/field/method:

```ts
import { DEFAULT_INK_FONT_SIZE } from "./foliate-ink-core";
import { ReflowV2MeasurementCache, resolveReflowV2StrokePoints } from "../lib/reflow-ink-v2";
import type { InkPointAnchorV2, InkReflowPayloadAny } from "../../../core/types";
```

Add field/method to `FoliateInkRenderer`:

```ts
private readonly v2MeasurementCache = new ReflowV2MeasurementCache();

getV2MeasurementCache(): ReflowV2MeasurementCache {
    return this.v2MeasurementCache;
}
```

Change `reflowPointSignature` to accept `version` and validate both shapes:

```ts
private reflowPointSignature(point: unknown, version: unknown): { key: string; valid: boolean } {
    if (!point || typeof point !== "object") return { key: `invalid:${this.safeSerialize(point).value}`, valid: false };
    const candidate = point as Record<string, unknown>;
    if (candidate.kind === "text") {
        const isV2 = version === 2;
        const dx = isV2 ? candidate.dxEm : candidate.dx;
        const dy = isV2 ? candidate.dyEm : candidate.dy;
        const valid = typeof candidate.cfi === "string" && candidate.cfi.trim().length > 0
            && typeof dx === "number" && Number.isFinite(dx)
            && typeof dy === "number" && Number.isFinite(dy);
        return { key: `${isV2 ? "t2" : "t"}:${this.scalarKey(candidate.cfi)}:${this.scalarKey(dx)}:${this.scalarKey(dy)}`, valid };
    }
    if (candidate.kind === "block" || candidate.kind === "box") {
        const isV2 = version === 2;
        if (candidate.kind === "box") {
            const valid = isV2 && typeof candidate.locator === "string" && candidate.locator.trim().length > 0
                && typeof candidate.fx === "number" && Number.isFinite(candidate.fx)
                && typeof candidate.fy === "number" && Number.isFinite(candidate.fy);
            return { key: `x:${this.scalarKey(candidate.locator)}:${this.scalarKey(candidate.fx)}:${this.scalarKey(candidate.fy)}`, valid };
        }
        const dx = isV2 ? candidate.dxEm : candidate.dx;
        const dy = isV2 ? candidate.dyEm : candidate.dy;
        const valid = typeof candidate.locator === "string" && candidate.locator.trim().length > 0
            && typeof dx === "number" && Number.isFinite(dx)
            && typeof dy === "number" && Number.isFinite(dy);
        return { key: `${isV2 ? "b2" : "b"}:${this.scalarKey(candidate.locator)}:${this.scalarKey(dx)}:${this.scalarKey(dy)}`, valid };
    }
    if (candidate.kind === "section") {
        const valid = typeof candidate.fx === "number" && Number.isFinite(candidate.fx)
            && typeof candidate.fy === "number" && Number.isFinite(candidate.fy);
        return { key: `s:${this.scalarKey(candidate.fx)}:${this.scalarKey(candidate.fy)}`, valid };
    }
    return { key: `invalid:${this.safeSerialize(point).value}`, valid: false };
}
```

In `annotationSignature` call `this.reflowPointSignature(point, record.version)`.

Change `resolvePointsForAnnotation` signature and body:

```ts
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
    } else {
        const sectionBox = sectionBoxForDocument(doc);
        points = resolveReflowStrokePoints(
            payload,
            { view: this.host.getView(), doc, sectionIndex, sectionBox },
            { allowAnchor: this.createAnchorSectionGuard(sectionIndex) as (anchor: InkPointAnchor, index: number) => boolean },
        );
    }
    this.resolvedPointsCache.set(annotation.id, { generation: this.layoutGeneration, sectionIndex, doc, points });
    return points;
}
```

Widen `createAnchorSectionGuard` parameter to `InkPointAnchor | InkPointAnchorV2`; locator extraction already checks `kind === "text" ? cfi : locator` and `box` has locator, works.

Change `invalidateLayout`/`scheduleRefresh` to clear v2 cache and coalesce:

```ts
invalidateLayout(options: FoliateInkRenderInvalidateOptions = {}): void {
    this.layoutGeneration += 1;
    this.revision += 1;
    this.anchorCache.generation = this.layoutGeneration;
    this.anchorCache.clear();
    this.resolvedPointsCache.clear();
    this.v2MeasurementCache.clear();
    const refreshNow = options.refreshNow !== false;
    const schedule = options.schedule === true || (options.refreshNow === false && options.schedule !== false);
    if (refreshNow) this.refreshLoadedSections(false);
    if (schedule) this.scheduleRefresh();
}
```

In `scheduleRefresh` callback clear `this.v2MeasurementCache.clear()` alongside `resolvedPointsCache.clear()`. Clear v2 cache in `loadInkAnnotations`, `resetForNewBook`, and `destroy` too.

- [ ] **Step 4: Coalesce style-change invalidation in `foliate-engine.ts`**

Change `handleExternalStyleChange()` final line from `this.invalidateInkLayout();` to:

```ts
this.invalidateInkLayout({ refreshNow: false, schedule: true });
```

Keep explicit `setZoomLevel()` calls using synchronous default (`refreshNow` true, no duplicate rAF).

- [ ] **Step 5: Run renderer/engine tests and typecheck**

Run: `pnpm test tests/foliate-ink-render.test.ts tests/foliate-ink-engine-modules.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/features/reader/engines/foliate-ink-render-cache.ts src/features/reader/engines/foliate-engine.ts tests/foliate-ink-render.test.ts tests/foliate-ink-engine-modules.test.ts
git commit -s -m "feat(ink): resolve v2 anchors with cached measurements and coalesced refresh" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 7: Interaction writes v2 and peripheral behavior

**Files:**
- Modify: `src/features/reader/engines/foliate-ink-interaction.ts`
- Test: `tests/ink-integration.test.tsx`, `tests/folio-ink-engine-modules.test.ts`, `tests/ink-browser.test.tsx`, `tests/reader-ink-tab.test.tsx`

- [ ] **Step 1: Update expected drawn ink assertions to v2**

In `tests/ink-integration.test.tsx`, update the drawn-stroke expectations to use `InkReflowPayloadV2` and v2 coordinates. For the existing block-anchored drawing test (`p` is a `p` block, block font 18, points 10..50 relative to p left 0/top0 because mocked p rect in harness—verify harness rect; use actual calculated values from harness setup in test before writing):

```ts
expect((drawn[0]!.ink as InkReflowPayloadV2).version).toBe(2);
expect((drawn[0]!.ink as InkReflowPayloadV2).points).toMatchObject([
  { kind: "block", locator: "epubcfi(/6/2!/4/2)" },
  { kind: "block", locator: "epubcfi(/6/2!/4/2)" },
]);
```

Update `location` expectation to remain the block locator and add a v2 box navigation test in `tests/ink-navigation.test.ts` (already added in Task 1). Keep the v1 `externalInk` fixture in the same test as legacy coverage.

- [ ] **Step 2: Run integration test to verify current v1 drawing fails expectation**

Run: `pnpm test tests/ink-integration.test.tsx`
Expected: FAIL because interaction still emits `version: 1`.

- [ ] **Step 3: Update `finishPenStroke` in `folio-ink-interaction.ts`**

Replace imports from `../lib/ink-anchors` / core accordingly and replace `finishPenStroke`:

```ts
import {
    createReflowV2PointAnchor,
    isValidReflowV2Anchor,
    quantizeReflowV2Anchor,
} from "../lib/reflow-ink-v2";
import { DEFAULT_INK_FONT_SIZE, buildReflowInkAnnotationV2 } from "./foliate-ink-core";
import type { InkPointAnchorV2 } from "../../../core/types";

private finishPenStroke(gesture: InkPenGesture): void {
    const simplified = simplifyStroke(gesture.points);
    if (simplified.length < 2) return;
    const content = this.renderer.findContent(gesture.sectionIndex, gesture.doc);
    if (!content) return;

    const doc = gesture.doc;
    const anchors: InkPointAnchorV2[] = [];
    for (const point of simplified) {
        let anchor: InkPointAnchorV2 | null = null;
        try {
            anchor = createReflowV2PointAnchor(
                doc,
                this.host.getView(),
                gesture.sectionIndex,
                point,
                {
                    fallbackFontSize: this.host.getRenderScale() * DEFAULT_INK_FONT_SIZE,
                    cache: this.renderer.getV2MeasurementCache(),
                },
            );
        } catch {
            anchor = null;
        }
        if (!anchor) continue;
        const normalized = quantizeReflowV2Anchor(anchor);
        if (isValidReflowV2Anchor(normalized)) anchors.push(normalized);
    }
    if (anchors.length < 2) return;

    const annotation = buildReflowInkAnnotationV2({
        bookId: gesture.bookId,
        sectionIndex: gesture.sectionIndex,
        color: gesture.color,
        widthLevel: gesture.widthLevel,
        points: anchors,
    });
    if (!annotation) return;

    this.renderer.addLocalStroke(annotation, {
        sectionIndex: gesture.sectionIndex,
        doc,
        points: simplified,
    });
    try {
        this.onAdd?.(annotation);
    } catch (error) {
        if (import.meta.env.DEV) console.warn('[foliate] ink add callback failed', error);
    }
}
```

Remove unused v1 imports from this file only if no longer used by comic/preview/eraser; keep `InkAnchorPoint`, `simplifyStroke`, etc. used elsewhere.

- [ ] **Step 4: Add v2 peripheral regression test**

Add to `tests/ink-integration.test.tsx` (or a new `tests/reflow-ink-v2-integration.test.tsx` if the existing harness is simpler) a test using the existing `ReaderInkFlowHarness` mock that:
1. Draws a stroke at font 18 via real interaction.
2. Changes mocked computed font/rect for the anchored block, calls `engine.refreshInkLayout()`, checks path points scale.
3. Clicks the Ink row Jump and asserts `view.goTo` receives the box locator/location; deletes via panel, undo via history, verifies engine re-adds and overlay redraws.
4. Runs eraser hit-test (`eraseAlongSegment` path through drawing eraser gesture) over the scaled stroke and verifies removal/undo.

Use existing `drawStroke`, `tabButton`, `inkRows`, `engine`, `mock` helpers. Assert actual scaled point values and no `view.search` call.

- [ ] **Step 5: Run integration/browser/module tests**

Run: `pnpm test tests/ink-integration.test.tsx tests/folio-ink-engine-modules.test.ts tests/ink-browser.test.tsx tests/reader-ink-tab.test.tsx`
Expected: PASS after updating any v1-drawn expectations and fixtures. Keep v1 static fixtures in tests that specifically test legacy rendering.

- [ ] **Step 6: Commit**

```bash
git add src/features/reader/engines/foliate-ink-interaction.ts tests/ink-integration.test.tsx tests/folio-ink-engine-modules.test.ts tests/ink-browser.test.tsx tests/reader-ink-tab.test.tsx
git commit -s -m "feat(ink): write v2 anchors for new reflow strokes" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 8: Documentation and real-browser E2E scenario

**Files:**
- Modify: `docs/reader.md`, `docs/sync.md`, `docs/user/highlights-and-notes.md`, `CHANGELOG.md`
- Create: `e2e/specs/reflow-ink-scaling.test.mjs` (or next numbered spec if naming convention requires; follow existing `NN-name.test.mjs` style)

- [ ] **Step 1: Update docs and changelog**

Update `docs/reader.md` reflow ink section to document:
- v2 anchor kinds (`text`, `block`, `box`, `section`), em/box/content-flow rules;
- Chrome-measured Range glyph-box rule/no leading compensation;
- width contract (`zoom * fontSize / 18`, fixed-pixel `forcePublisherStyles` boundary);
- v1 legacy rendering and no automatic migration/UI;
- coalesced refresh and measurement cache.

Update `docs/sync.md` reflow ink bullet with v2 payload shape and older-client preserve/skip policy. Update `docs/user/highlights-and-notes.md` to explain v2 EPUB ink scales with font size/zoom/line-height, older builds preserve new strokes but hide them, and existing v1 strokes keep legacy behavior (redraw if needed). Add under `[Unreleased] ### Fixed` in `CHANGELOG.md`:

```md
- **Reflow ink scaling** — New EPUB/MOBI/AZW/AZW3/FB2/RSS ink stores scale-independent v2 anchors (text/flow-block em offsets, media box fractions, content-flow section fractions) so strokes stay attached through font-size, zoom, line-height, reflow, pagination, and resizing, with legacy v1 ink still readable and unknown versions preserved.
```

- [ ] **Step 2: Add E2E scenario code**

Create `e2e/specs/reflow-ink-scaling.test.mjs` with a real Tauri E2E flow using existing helpers and pointer actions. Use this concrete test skeleton and adjust only role names if the app exposes equivalent labeled controls:

```js
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Sandbox } from "../lib/app.mjs";
import { makeEpub } from "../lib/fixtures.mjs";
import { importBooks, launchFresh, openBook } from "../lib/flows.mjs";

const box = new Sandbox("reflow-ink-scaling");
const title = "Reflow ink scaling book";
const file = makeEpub(join(box.files, "ink-scaling.epub"), {
    title, author: "Ink Author", marker: "Marker sentence for ink scaling.",
});
let app;
before(async () => {
    app = await launchFresh(box);
    await importBooks(app, [file], { expectTitles: [title] });
});
after(() => { await box.dispose(); });

async function frameMetrics() {
    return app.session.execute(`
        const frame = document.querySelector('iframe');
        const rect = frame.getBoundingClientRect();
        const p = frame.contentDocument.querySelector('p');
        const pr = p.getBoundingClientRect();
        return {
            frameLeft: rect.left, frameTop: rect.top,
            pLeft: rect.left + pr.left, pTop: rect.top + pr.top,
            pHeight: pr.height,
            fontSize: parseFloat(frame.contentDocument.defaultView.getComputedStyle(frame.contentDocument.documentElement).fontSize),
            inkBox: (() => {
                const path = document.querySelector('[data-ink-id]');
                if (!path) return null;
                const b = path.getBoundingClientRect();
                return { left: b.left - rect.left, top: b.top - rect.top, width: b.width, height: b.height };
            })(),
        };
    `);
}

async function drawAcrossMarker() {
    const m = await frameMetrics();
    await app.click({ role: "button", name: "Pen" });
    await app.session.pointer([
        { type: "move", x: Math.round(m.pLeft + 4), y: Math.round(m.pTop + m.pHeight * 0.4) },
        { type: "down" },
        { type: "move", x: Math.round(m.pLeft + 50), y: Math.round(m.pTop + m.pHeight * 0.4), duration: 80 },
        { type: "move", x: Math.round(m.pLeft + 120), y: Math.round(m.pTop + m.pHeight * 0.4), duration: 80 },
        { type: "up" },
    ]);
    await app.waitFor(async () => (await frameMetrics()).inkBox !== null, { what: "drawn ink path" });
    await app.click({ role: "button", name: "Pen" }); // close panel
    return m;
}

test("EPUB ink stays attached and scales after font size and zoom changes", async () => {
    await openBook(app, title);
    const before = await drawAcrossMarker();
    assert.ok(before.inkBox && before.inkBox.width > 40);

    await app.click({ role: "button", name: "Reading Settings" });
    await app.click({ role: "button", name: "Type" });
    await app.click({ role: "button", name: "Increase font size" });
    await app.click({ role: "button", name: "Close settings" });
    await app.waitFor(async () => (await frameMetrics()).fontSize > before.fontSize, { what: "font size increase" });
    const afterFont = await frameMetrics();
    assert.ok(afterFont.inkBox && afterFont.inkBox.width > before.inkBox.width * 1.15,
        `ink width should grow with font size: ${JSON.stringify({ before, afterFont })}`);

    await app.click({ role: "button", name: "Reading Settings" });
    await app.click({ role: "button", name: "Layout" });
    await app.click({ role: "button", name: "Increase zoom" });
    await app.click({ role: "button", name: "Close settings" });
    await app.waitFor(async () => (await frameMetrics()).fontSize > afterFont.fontSize, { what: "zoom increase" });
    const afterZoom = await frameMetrics();
    assert.ok(afterZoom.inkBox && afterZoom.inkBox.width > afterFont.inkBox.width * 1.05,
        `ink width should grow with zoom: ${JSON.stringify({ afterFont, afterZoom })}`);
});
```

If the reader settings tab controls are role buttons rather than tabs (confirmed by `ReaderSettings.tsx`), keep role `"button"`; verify against the running app when executing E2E. Add a second test in the same spec switching Layout Mode to Scroll and repeating draw + font/zoom change if the scroll toggle is exposed in the same panel.

- [ ] **Step 3: Run docs/schema checks and E2E where supported**

Run: `openspec validate reflow-ink-scale-normalization --strict`
Run: `pnpm test tests/ink-annotation.test.ts tests/ink-navigation.test.ts tests/ink-backup-compat.test.ts tests/reflow-ink-v2.test.ts tests/foliate-ink-render.test.ts`
Run: `pnpm e2e reflow-ink-scaling` where the app/E2E environment is available (Linux harness or built app); if unavailable on this Windows host, record `not run on this host` in verification notes and do not claim E2E passed.

- [ ] **Step 4: Commit**

```bash
git add docs/reader.md docs/sync.md docs/user/highlights-and-notes.md CHANGELOG.md e2e/specs/reflow-ink-scaling.test.mjs
git commit -s -m "docs(ink): document v2 reflow scaling and add EPUB E2E coverage" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

---

## Task 9: Full integration verification and cleanup

**Files:**
- No production file changes unless a gate exposes a defect; fix root causes and add tests rather than weakening assertions.

- [ ] **Step 1: Run web fast gates**

Run: `pnpm typecheck && pnpm check:design && pnpm test`
Expected: all pass, including all existing v1 legacy ink tests and new v2 tests.

- [ ] **Step 2: Build and runtime check**

Run: `pnpm build`
Expected: PASS and startup budget unchanged (<= 700 kB).

- [ ] **Step 3: Run Rust gates**

Run from `src-tauri/`: `cargo fmt --check`, `cargo clippy --all-features --all-targets -- -D warnings`, `cargo test --workspace --lib --tests`
Expected: all pass (the new Rust test included). If `pnpm foliate:check` applies (no runtime edit expected), run it too.

- [ ] **Step 4: Run E2E on the supported environment**

Run: `pnpm e2e reflow-ink-scaling` (plus existing reader ink smoke if available). Report environment limitations explicitly if not runnable here.

- [ ] **Step 5: Update OpenSpec task checkboxes and final commit**

Mark completed items in `openspec/changes/reflow-ink-scale-normalization/tasks.md` only after their verification steps pass, then:

```bash
git add openspec/changes/reflow-ink-scale-normalization/tasks.md
git commit -s -m "docs(openspec): mark reflow ink scale normalization tasks complete" -m "Co-Authored-By: DeepSeek V4.1 Flash 1214 <noreply@deepseek.com>"
```

## Self-Review Notes

- Every OpenSpec requirement maps to a task: v2 payload/validation/navigation (Tasks 1, 4, 5), vertical origin/content-flow (Task 4 plus design probe), renderer/cache/coalescing (Task 6), v2-only writes + peripheral parity (Task 7), compatibility/backup/Rust (Tasks 1, 2, 7), E2E/docs/gates (Tasks 8, 9).
- The plan preserves v1 legacy pixel and section box/clamp paths untouched; only exports helpers from `ink-anchors.ts` in Task 3.
- No placeholder implementation steps are intentionally left; when a test mock in Task 4 needs adjustment for jsdom range spy ordering, preserve the stated behavioral assertions rather than reducing coverage.

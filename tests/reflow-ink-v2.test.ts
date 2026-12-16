// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InkPointAnchorV2, InkReflowPayloadV2 } from "../src/core/types";
import { isSupportedInkPayload } from "../src/core/lib/ink-annotation";
import {
  DEFAULT_V2_FONT_SIZE,
  ReflowV2MeasurementCache,
  contentFlowBoxForDocument,
  createReflowV2PointAnchor,
  isValidReflowV2Anchor,
  quantizeReflowV2Anchor,
  resolveReflowV2PointAnchor,
  resolveReflowV2StrokePoints,
  resolveV2FontSize,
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
  delete (document as unknown as Record<string, unknown>).elementFromPoint;
  delete (document as unknown as Record<string, unknown>).caretPositionFromPoint;
  delete (document.body as unknown as Record<string, unknown>).getBoundingClientRect;
  delete (document.documentElement as unknown as Record<string, unknown>).getBoundingClientRect;
});

function makeTextDoc() {
  document.body.innerHTML = "<p id='p' style='font-size:18px'>Hello</p>";
  const p = document.getElementById("p")!;
  const text = p.firstChild as Text;
  (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => ({ offsetNode: text, offset: 0 });
  const view = {
    getCFI: () => "cfi-text",
    resolveNavigation: () => ({
      index: 1,
      anchor: (d: Document) => {
        const r = d.createRange();
        r.setStart(text, 0);
        r.setEnd(text, 1);
        return r;
      },
    }),
  };
  mockRect(p, rect(0, 0, 120, 28));
  return { doc: document, p, text, view };
}

function makeDenseSectionHarness() {
  document.body.innerHTML = "<p id='dense-a'>Alpha</p><p id='dense-b'>Beta</p><img id='dense-media'>";
  const pA = document.getElementById("dense-a")!;
  const pB = document.getElementById("dense-b")!;
  const img = document.getElementById("dense-media")!;
  const rectCounts = new Map<Element, number>();
  const trackRect = (element: Element, value: DOMRect) => {
    Object.defineProperty(element, "getBoundingClientRect", {
      configurable: true,
      writable: true,
      value: () => {
        rectCounts.set(element, (rectCounts.get(element) ?? 0) + 1);
        return value;
      },
    });
  };
  trackRect(pA, rect(10, 20, 100, 30));
  trackRect(pB, rect(10, 60, 200, 40));
  trackRect(img, rect(20, 120, 200, 100));
  const styleCounts = new Map<Element, number>();
  const getStyle = vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => {
    styleCounts.set(element, (styleCounts.get(element) ?? 0) + 1);
    return { fontSize: element === pB ? "24px" : "18px" } as CSSStyleDeclaration;
  });
  const view = {
    resolveNavigation: (target: string) => {
      if (target === "block-a") return { index: 0, anchor: () => pA };
      if (target === "block-b") return { index: 0, anchor: () => pB };
      if (target === "media") return { index: 0, anchor: () => img };
      return undefined;
    },
  };
  return { doc: document, pA, pB, img, rectCounts, styleCounts, getStyle, view };
}

function makeDenseAnchors(count: number, offset = 0): InkPointAnchorV2[] {
  return Array.from({ length: count }, (_, index) => {
    const n = index + offset;
    switch (n % 3) {
      case 0:
        return { kind: "block", locator: "block-a", dxEm: (n % 17) * 0.25, dyEm: 1 + (n % 7) * 0.125 };
      case 1:
        return { kind: "block", locator: "block-b", dxEm: 1 + (n % 11) * 0.5, dyEm: (n % 5) * 0.5 };
      default:
        return { kind: "box", locator: "media", fx: (n % 9) / 8, fy: 0.5 };
    }
  });
}

describe("reflow ink v2", () => {
  it("stores text em offsets and scales with computed font size", () => {
    const { doc, p, text, view } = makeTextDoc();
    rangeRect = rect(100, 50, 13, 20.444);
    const anchor = createReflowV2PointAnchor(doc, view, 1, { x: 108, y: 44 });
    expect(anchor).toEqual({ kind: "text", cfi: "cfi-text", dxEm: 0.44444, dyEm: -0.33333 });

    mockRect(p, rect(10, 0, 240, 56));
    rangeRect = rect(10, 50, 26, 40);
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

  it("rejects zero-size range and element rects without non-finite anchors", () => {
    document.body.innerHTML = "<p id='p'>Hello</p><img id='pic'>";
    const p = document.getElementById("p")!;
    const img = document.getElementById("pic")!;
    const text = p.firstChild as Text;
    mockRect(p, rect(0, 0, 0, 0));
    mockRect(img, rect(30, 40, 0, 0));
    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => ({ offsetNode: text, offset: 0 });
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [img];
    rangeRect = null;
    const view = { getCFI: () => "zero-cfi" };
    expect(createReflowV2PointAnchor(document, view, 0, { x: 40, y: 50 })).toBeNull();

    const zeroBlockTarget = { resolveNavigation: () => ({ index: 0, anchor: () => p }) };
    expect(resolveReflowV2PointAnchor(
      { kind: "block", locator: "zero-block", dxEm: 1, dyEm: 1 },
      { view: zeroBlockTarget, doc: document, sectionIndex: 0, fallbackFontSize: 18 },
    )).toBeNull();
    const zeroBoxTarget = { resolveNavigation: () => ({ index: 0, anchor: () => img }) };
    expect(resolveReflowV2PointAnchor(
      { kind: "box", locator: "zero-box", fx: 0.5, fy: 0.5 },
      { view: zeroBoxTarget, doc: document, sectionIndex: 0, fallbackFontSize: 18 },
    )).toBeNull();
    expect(resolveReflowV2PointAnchor(
      { kind: "text", cfi: "zero-text", dxEm: 0, dyEm: 0 },
      {
        view: {
          resolveNavigation: () => ({
            index: 0,
            anchor: (d: Document) => {
              const r = d.createRange();
              r.setStart(text, 0);
              r.setEnd(text, 1);
              return r;
            },
          }),
        },
        doc: document,
        sectionIndex: 0,
        fallbackFontSize: 18,
      },
    )).toBeNull();
    expect(resolveReflowV2PointAnchor(
      { kind: "section", fx: 0.5, fy: 0.5 },
      { doc: document, sectionIndex: 0, fallbackFontSize: 18 },
    )).toBeNull();

    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => null;
    rangeRect = rect(0, 0, 200, 100);
    const sectionAnchor = createReflowV2PointAnchor(document, view, 0, { x: 10, y: 20 });
    expect(sectionAnchor).toEqual({ kind: "section", fx: 0.05, fy: 0.2 });
  });

  it("creates and resolves unclamped section anchors against the content-flow box", () => {
    document.body.innerHTML = "";
    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => null;
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [];
    rangeRect = rect(0, 10, 200, 100);
    const view = { getCFI: () => "unused-cfi" };
    const margin = createReflowV2PointAnchor(document, view, 0, { x: -20, y: -10 });
    expect(margin).toEqual({ kind: "section", fx: -0.1, fy: -0.2 });
    expect(resolveReflowV2PointAnchor(margin as InkPointAnchorV2, { doc: document, sectionIndex: 0 }))
      .toEqual({ x: -20, y: -10 });
    const outside = createReflowV2PointAnchor(document, view, 0, { x: 240, y: 160 });
    expect(outside).toEqual({ kind: "section", fx: 1.2, fy: 1.5 });
    expect(resolveReflowV2PointAnchor({ kind: "section", fx: 1.2, fy: 1.5 }, { doc: document }))
      .toEqual({ x: 240, y: 160 });
  });

  it("falls back to body then root boxes when the body range is unmeasurable", () => {
    document.body.innerHTML = "";
    rangeRect = null;
    mockRect(document.body, rect(5, 6, 300, 400));
    mockRect(document.documentElement, rect(0, 0, 500, 700));
    expect(contentFlowBoxForDocument(document)).toEqual({ left: 5, top: 6, width: 300, height: 400 });

    mockRect(document.body, rect(0, 0, 0, 0));
    expect(contentFlowBoxForDocument(document)).toEqual({ left: 0, top: 0, width: 500, height: 700 });

    mockRect(document.documentElement, rect(0, 0, 0, 0));
    expect(contentFlowBoxForDocument(document)).toBeNull();
  });

  it("resolves text em offsets with computed font over fallback font", () => {
    document.body.innerHTML = "<p style='font-size:18px'>Hello</p>";
    const p = document.querySelector("p")!;
    const t = p.firstChild as Text;
    const view = {
      resolveNavigation: () => ({
        index: 0,
        anchor: (d: Document) => {
          const r = d.createRange();
          r.setStart(t, 0);
          r.setEnd(t, 1);
          return r;
        },
      }),
    };
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "36px" } as CSSStyleDeclaration);
    rangeRect = rect(100, 50, 26, 40);
    expect(resolveReflowV2PointAnchor(
      { kind: "text", cfi: "cfi-text", dxEm: 0.5, dyEm: -0.25 },
      { view, doc: document, sectionIndex: 0, fallbackFontSize: 18 },
    )).toEqual({ x: 118, y: 41 });
  });

  it("falls back from element computed style to root style to fallback font size", () => {
    document.body.innerHTML = "<p style='font-size:18px'>Hello</p>";
    const p = document.querySelector("p")!;
    const getStyle = vi.spyOn(window, "getComputedStyle");
    getStyle.mockImplementation((element: Element) => ({
      fontSize: element === document.documentElement ? "24px" : "",
    } as CSSStyleDeclaration));
    expect(resolveV2FontSize(p, { doc: document, fallbackFontSize: 18 })).toBe(24);

    getStyle.mockImplementation(() => ({ fontSize: "bogus" } as CSSStyleDeclaration));
    expect(resolveV2FontSize(p, { doc: document, fallbackFontSize: 25 })).toBe(25);

    getStyle.mockImplementation(() => ({ fontSize: "0px" } as CSSStyleDeclaration));
    expect(resolveV2FontSize(p, { doc: document, fallbackFontSize: 0 })).toBe(DEFAULT_V2_FONT_SIZE);
  });

  it("reuses cached measurements until cleared and reads fresh values after clear", () => {
    const p = document.createElement("p");
    p.textContent = "Hello";
    document.body.appendChild(p);
    let rectValue = rect(0, 0, 100, 30);
    let rectReads = 0;
    Object.defineProperty(p, "getBoundingClientRect", {
      configurable: true,
      writable: true,
      value: () => {
        rectReads += 1;
        return rectValue;
      },
    });
    let currentFont = "20px";
    const getStyle = vi.spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ fontSize: currentFont } as CSSStyleDeclaration),
    );
    const cache = new ReflowV2MeasurementCache();
    const view = { resolveNavigation: () => ({ index: 0, anchor: () => p }) };
    const anchor: InkPointAnchorV2 = { kind: "block", locator: "block-cfi", dxEm: 0.5, dyEm: 1 };
    const context = { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache };
    expect(resolveReflowV2PointAnchor(anchor, context)).toEqual({ x: 10, y: 20 });
    expect(getStyle).toHaveBeenCalledTimes(1);
    expect(rectReads).toBe(1);

    rectValue = rect(100, 200, 100, 30);
    currentFont = "40px";
    expect(resolveReflowV2PointAnchor(anchor, context)).toEqual({ x: 10, y: 20 });
    expect(getStyle).toHaveBeenCalledTimes(1);
    expect(rectReads).toBe(1);

    cache.clear();
    expect(resolveReflowV2PointAnchor(anchor, context)).toEqual({ x: 120, y: 240 });
    expect(getStyle).toHaveBeenCalledTimes(2);
    expect(rectReads).toBe(2);
  });

  it("resolves a dense 1024-point mixed-anchor stroke with measurement calls bounded by unique elements", () => {
    const { doc, pA, pB, img, rectCounts, styleCounts, getStyle, view } = makeDenseSectionHarness();
    const cache = new ReflowV2MeasurementCache();
    const context = { view, doc, sectionIndex: 0, fallbackFontSize: 18, cache };
    const payload = { points: makeDenseAnchors(1024) };

    const resolved = resolveReflowV2StrokePoints(payload, context);
    expect(resolved).toHaveLength(1024);
    expect(resolved.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    expect(resolved.slice(0, 3)).toEqual([
      { x: 10, y: 38 },
      { x: 46, y: 72 },
      { x: 70, y: 170 },
    ]);
    expect(getStyle).toHaveBeenCalledTimes(2);
    expect(styleCounts.get(pA)).toBe(1);
    expect(styleCounts.get(pB)).toBe(1);
    expect(rectCounts.get(pA)).toBe(1);
    expect(rectCounts.get(pB)).toBe(1);
    expect(rectCounts.get(img)).toBe(1);
    expect(Array.from(rectCounts.values()).reduce((sum, value) => sum + value, 0)).toBe(3);

    // A second pass in the same layout reuses the shared measurement cache.
    const second = resolveReflowV2StrokePoints({ points: makeDenseAnchors(1024, 5) }, context);
    expect(second).toHaveLength(1024);
    expect(second.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    expect(getStyle).toHaveBeenCalledTimes(2);
    expect(rectCounts.get(pA)).toBe(1);
    expect(rectCounts.get(pB)).toBe(1);
    expect(rectCounts.get(img)).toBe(1);

    // Clearing the cache rebinds measurements to the new layout generation.
    cache.clear();
    expect(resolveReflowV2StrokePoints(payload, context)).toHaveLength(1024);
    expect(getStyle).toHaveBeenCalledTimes(4);
    expect(rectCounts.get(pA)).toBe(2);
    expect(rectCounts.get(pB)).toBe(2);
    expect(rectCounts.get(img)).toBe(2);
  });

  it("shares bounded measurements across multiple dense strokes in one resolution pass", () => {
    const { doc, pA, pB, img, rectCounts, styleCounts, getStyle, view } = makeDenseSectionHarness();
    const cache = new ReflowV2MeasurementCache();
    const context = { view, doc, sectionIndex: 0, fallbackFontSize: 18, cache };
    const strokes: InkReflowPayloadV2[] = [
      { version: 2, kind: "reflow", color: "blue", widthLevel: 2, sectionIndex: 0, points: makeDenseAnchors(1024, 0) },
      { version: 2, kind: "reflow", color: "red", widthLevel: 2, sectionIndex: 0, points: makeDenseAnchors(1024, 1) },
      { version: 2, kind: "reflow", color: "green", widthLevel: 2, sectionIndex: 0, points: makeDenseAnchors(1024, 2) },
    ];

    for (const stroke of strokes) {
      const resolved = resolveReflowV2StrokePoints(stroke, context);
      expect(resolved).toHaveLength(1024);
      expect(resolved.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    }
    expect(getStyle).toHaveBeenCalledTimes(2);
    expect(styleCounts.get(pA)).toBe(1);
    expect(styleCounts.get(pB)).toBe(1);
    expect(rectCounts.get(pA)).toBe(1);
    expect(rectCounts.get(pB)).toBe(1);
    expect(rectCounts.get(img)).toBe(1);
  });

  it("caches content-flow boxes until the cache is cleared", () => {
    document.body.innerHTML = "";
    const cache = new ReflowV2MeasurementCache();
    rangeRect = rect(0, 0, 200, 100);
    expect(contentFlowBoxForDocument(document, cache)).toEqual({ left: 0, top: 0, width: 200, height: 100 });
    rangeRect = rect(10, 20, 400, 300);
    expect(contentFlowBoxForDocument(document, cache)).toEqual({ left: 0, top: 0, width: 200, height: 100 });
    cache.clear();
    expect(contentFlowBoxForDocument(document, cache)).toEqual({ left: 10, top: 20, width: 400, height: 300 });
  });

  it("prefers the deeper nested block when nearest candidates share distance and area", () => {
    document.body.innerHTML = "<div id='outer'><div id='inner'>Hello</div></div>";
    const outer = document.getElementById("outer")!;
    const inner = document.getElementById("inner")!;
    mockRect(outer, rect(0, 0, 200, 100));
    mockRect(inner, rect(0, 0, 200, 100));
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [];
    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => null;
    vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => ({
      fontSize: element === inner ? "36px" : "18px",
    } as CSSStyleDeclaration));
    const view = {
      getCFI: (_index: number, range: Range) => `cfi-${(range.startContainer as Element).id}`,
    };
    const anchor = createReflowV2PointAnchor(document, view, 0, { x: 50, y: 30 });
    expect(anchor).toEqual({ kind: "block", locator: "cfi-inner", dxEm: 1.38889, dyEm: 0.83333 });
  });

  it("classifies other media tags as box anchors and figure as a block anchor", () => {
    document.body.innerHTML = "<video id='clip'></video>";
    const video = document.getElementById("clip")!;
    mockRect(video, rect(10, 20, 200, 100));
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [video];
    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => null;
    const boxAnchor = createReflowV2PointAnchor(document, { getCFI: () => "video-cfi" }, 0, { x: 60, y: 45 });
    expect(boxAnchor).toEqual({ kind: "box", locator: "video-cfi", fx: 0.25, fy: 0.25 });
    mockRect(video, rect(30, 60, 400, 200));
    expect(resolveReflowV2PointAnchor(boxAnchor as InkPointAnchorV2, {
      view: { resolveNavigation: () => ({ index: 0, anchor: () => video }) },
      doc: document, sectionIndex: 0, fallbackFontSize: 18,
    })).toEqual({ x: 130, y: 110 });

    document.body.innerHTML = "<figure id='fig' style='font-size:20px'>Caption</figure>";
    const figure = document.getElementById("fig")!;
    mockRect(figure, rect(100, 200, 300, 80));
    (document as unknown as { elementsFromPoint: unknown }).elementsFromPoint = () => [figure];
    (document as unknown as { caretPositionFromPoint: unknown }).caretPositionFromPoint = () => null;
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "20px" } as CSSStyleDeclaration);
    const figureAnchor = createReflowV2PointAnchor(document, { getCFI: () => "figure-cfi" }, 0, { x: 120, y: 230 });
    expect(figureAnchor).toEqual({ kind: "block", locator: "figure-cfi", dxEm: 1, dyEm: 1.5 });
    mockRect(figure, rect(50, 60, 300, 80));
    expect(resolveReflowV2PointAnchor(figureAnchor as InkPointAnchorV2, {
      view: { resolveNavigation: () => ({ index: 0, anchor: () => figure }) },
      doc: document, sectionIndex: 0, fallbackFontSize: 18,
    })).toEqual({ x: 70, y: 90 });
  });

  it("rejects malformed anchors and strips invalid points from strokes", () => {
    const invalid: unknown[] = [
      null,
      undefined,
      "section",
      42,
      [],
      { kind: "section", fx: Number.NaN, fy: 0 },
      { kind: "section", fx: 0, fy: Number.POSITIVE_INFINITY },
      { kind: "text", cfi: "c", dxEm: 0 },
      { kind: "text", cfi: "c", dyEm: 0 },
      { kind: "block", locator: "b", dxEm: Number.NaN, dyEm: 0 },
      { kind: "box", locator: "b", fx: 0 },
      { kind: "text", cfi: "   ", dxEm: 0, dyEm: 0 },
      { kind: "block", locator: "", dxEm: 0, dyEm: 0 },
      { kind: "box", locator: " \t", fx: 0, fy: 0 },
      { kind: "page", fx: 0, fy: 0 },
      { kind: "bogus" },
    ];
    for (const value of invalid) expect(isValidReflowV2Anchor(value)).toBe(false);

    const p = document.createElement("p");
    p.textContent = "Hello";
    document.body.appendChild(p);
    mockRect(p, rect(0, 0, 100, 30));
    vi.spyOn(window, "getComputedStyle").mockReturnValue({ fontSize: "20px" } as CSSStyleDeclaration);
    const cache = new ReflowV2MeasurementCache();
    const view = { resolveNavigation: () => ({ index: 0, anchor: () => p }) };
    const context = { view, doc: document, sectionIndex: 0, fallbackFontSize: 18, cache };
    const first: InkPointAnchorV2 = { kind: "block", locator: "block-cfi", dxEm: 0.5, dyEm: 0 };
    const second: InkPointAnchorV2 = { kind: "block", locator: "block-cfi", dxEm: 1, dyEm: 1 };
    const mixed = {
      points: [
        null,
        { kind: "section", fx: Number.NaN, fy: 0 },
        first,
        { kind: "text", cfi: "", dxEm: 0, dyEm: 0 },
        { kind: "bogus" },
        second,
      ],
    } as unknown as InkReflowPayloadV2;
    expect(resolveReflowV2StrokePoints(mixed, context)).toEqual([{ x: 10, y: 0 }, { x: 20, y: 20 }]);
    expect(resolveReflowV2StrokePoints({ points: [first] } as InkReflowPayloadV2, context)).toEqual([]);
    expect(resolveReflowV2StrokePoints({ points: [first, { kind: "bogus" }] } as unknown as InkReflowPayloadV2, context)).toEqual([]);
    expect(resolveReflowV2StrokePoints({ points: [null, { kind: "bogus" }] } as unknown as InkReflowPayloadV2, context)).toEqual([]);
    expect(resolveReflowV2StrokePoints({ points: "nope" } as unknown as InkReflowPayloadV2, context)).toEqual([]);
    expect(resolveReflowV2StrokePoints({ points: null } as unknown as InkReflowPayloadV2, context)).toEqual([]);
    expect(resolveReflowV2StrokePoints(null, context)).toEqual([]);
  });

  it("keeps huge finite quantized values finite and preserves unknown kinds", () => {
    expect(quantizeReflowV2Anchor({
      kind: "section", fx: Number.MAX_VALUE, fy: -Number.MAX_VALUE,
    })).toEqual({ kind: "section", fx: Number.MAX_VALUE, fy: -Number.MAX_VALUE });
    expect(quantizeReflowV2Anchor({
      kind: "block", locator: "b", dxEm: Number.MAX_VALUE, dyEm: -Number.MAX_VALUE,
    })).toEqual({ kind: "block", locator: "b", dxEm: Number.MAX_VALUE, dyEm: -Number.MAX_VALUE });
    const unknown = { kind: "bogus" } as unknown as InkPointAnchorV2;
    expect(quantizeReflowV2Anchor(unknown)).toBe(unknown);
  });

  it("matches core v2 point validation for representative anchors", () => {
    const payloadFor = (point: unknown) => ({
      version: 2,
      kind: "reflow",
      color: "blue",
      widthLevel: 2,
      sectionIndex: 0,
      points: [point],
    });
    const cases: unknown[] = [
      { kind: "text", cfi: "c", dxEm: 0.5, dyEm: -0.25 },
      { kind: "block", locator: "b", dxEm: 1, dyEm: 2 },
      { kind: "box", locator: "m", fx: -0.1, fy: 1.2 },
      { kind: "section", fx: 1.3, fy: -0.2 },
      { kind: "text", cfi: "", dxEm: 0, dyEm: 0 },
      { kind: "text", cfi: "c", dxEm: Number.NaN, dyEm: 0 },
      { kind: "box", locator: "m", fx: Number.POSITIVE_INFINITY, fy: 0 },
      { kind: "bogus" },
      null,
    ];
    for (const point of cases) {
      expect(isValidReflowV2Anchor(point)).toBe(isSupportedInkPayload(payloadFor(point)));
    }
  });
});

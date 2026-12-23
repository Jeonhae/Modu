// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import {
    expandSelectionAtCaret,
    resolveCaretFromPoint,
    setSelectionFromCaret,
} from "../src/features/reader/engines/reflow-selection-adapter";

function appendParagraph(doc: Document, text: string): { p: HTMLParagraphElement; text: Text } {
    const p = doc.createElement("p");
    p.textContent = text;
    doc.body.append(p);
    return { p, text: p.firstChild as Text };
}

describe("reflow selection adapter", () => {
    it("resolves a caret from caretRangeFromPoint and supports setBaseAndExtent", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { text } = appendParagraph(doc, "hello world");
        const anchorRange = doc.createRange();
        anchorRange.setStart(text, 0);
        anchorRange.setEnd(text, 0);
        const focusRange = doc.createRange();
        focusRange.setStart(text, 5);
        focusRange.setEnd(text, 5);
        (doc as any).caretRangeFromPoint = vi.fn((x: number) => x < 50 ? anchorRange : focusRange);
        const anchor = resolveCaretFromPoint(doc, 10, 10);
        const focus = resolveCaretFromPoint(doc, 100, 10);
        expect(anchor).toEqual({ node: text, offset: 0 });
        expect(focus).toEqual({ node: text, offset: 5 });
        const selection = {
            setBaseAndExtent: vi.fn(),
            removeAllRanges: vi.fn(),
            addRange: vi.fn(),
        };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, anchor!, focus!)).toBe(true);
        expect(selection.setBaseAndExtent).toHaveBeenCalledWith(text, 0, text, 5);
        expect(selection.removeAllRanges).not.toHaveBeenCalled();
        expect(selection.addRange).not.toHaveBeenCalled();
    });

    it("preserves backward selection direction through setBaseAndExtent", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { text } = appendParagraph(doc, "hello");
        const selection = { setBaseAndExtent: vi.fn(), removeAllRanges: vi.fn(), addRange: vi.fn() };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, { node: text, offset: 5 }, { node: text, offset: 1 })).toBe(true);
        expect(selection.setBaseAndExtent).toHaveBeenCalledWith(text, 5, text, 1);
    });

    it("falls back to Range when setBaseAndExtent is unavailable", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { text } = appendParagraph(doc, "hello");
        const selection = { removeAllRanges: vi.fn(), addRange: vi.fn() };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, { node: text, offset: 0 }, { node: text, offset: 5 })).toBe(true);
        expect(selection.removeAllRanges).toHaveBeenCalledOnce();
        expect(selection.addRange).toHaveBeenCalledOnce();
        expect(selection.addRange.mock.calls[0][0].toString()).toBe("hello");
    });

    it("normalizes a backward Range fallback so the selection is not collapsed", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { text } = appendParagraph(doc, "hello");
        const selection = { removeAllRanges: vi.fn(), addRange: vi.fn() };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, { node: text, offset: 5 }, { node: text, offset: 0 })).toBe(true);
        expect(selection.addRange).toHaveBeenCalledOnce();
        const range = selection.addRange.mock.calls[0][0] as Range;
        expect(range.collapsed).toBe(false);
        expect(range.toString()).toBe("hello");
        expect(range.startOffset).toBe(0);
        expect(range.endOffset).toBe(5);
    });

    it("normalizes a backward Range fallback across different text nodes", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.append(doc.createTextNode("hello"), doc.createTextNode(" world"));
        doc.body.append(p);
        const first = p.firstChild as Text;
        const second = p.lastChild as Text;
        const selection = { removeAllRanges: vi.fn(), addRange: vi.fn() };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, { node: second, offset: 3 }, { node: first, offset: 1 })).toBe(true);
        const range = selection.addRange.mock.calls[0][0] as Range;
        expect(range.collapsed).toBe(false);
        expect(range.startContainer).toBe(first);
        expect(range.startOffset).toBe(1);
        expect(range.endContainer).toBe(second);
        expect(range.endOffset).toBe(3);
        expect(range.toString()).toBe("ello wo");
    });

    it("supports caretPositionFromPoint text positions and clamps non-text positions", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { p, text } = appendParagraph(doc, "hello");
        (doc as any).caretPositionFromPoint = vi.fn(() => ({ offsetNode: text, offset: 3 }));
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 3 });

        (doc as any).caretPositionFromPoint = vi.fn(() => ({ offsetNode: p, offset: 0 }));
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 0 });

        (doc as any).caretPositionFromPoint = vi.fn(() => ({ offsetNode: p, offset: 1 }));
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 5 });
    });

    it("clamps an element-container caret result before and after its text child", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { p, text } = appendParagraph(doc, "hello");
        (doc as any).caretRangeFromPoint = vi.fn(() => {
            const range = doc.createRange();
            range.setStart(p, 0);
            range.collapse(true);
            return range;
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 0 });

        (doc as any).caretRangeFromPoint = vi.fn(() => {
            const range = doc.createRange();
            range.setStart(p, 1);
            range.collapse(true);
            return range;
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 5 });
    });

    it("clamps blank margins to the nearest text boundary", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { p, text } = appendParagraph(doc, "hello");
        vi.spyOn(p, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 10, 100, 20));
        (doc as any).caretRangeFromPoint = vi.fn(() => null);
        expect(resolveCaretFromPoint(doc, 20, 20)).toEqual({ node: text, offset: 0 });
        expect(resolveCaretFromPoint(doc, 300, 20)).toEqual({ node: text, offset: 5 });
        expect(resolveCaretFromPoint(doc, 150, 0)).toEqual({ node: text, offset: 0 });
        expect(resolveCaretFromPoint(doc, 150, 100)).toEqual({ node: text, offset: 5 });
    });

    it("clamps gaps between blocks and element-container blank clicks to the nearest boundary", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const first = appendParagraph(doc, "first");
        const second = appendParagraph(doc, "second");
        vi.spyOn(first.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
        vi.spyOn(second.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 40, 100, 20));
        (doc as any).caretRangeFromPoint = vi.fn(() => {
            const range = doc.createRange();
            range.setStart(doc.body, 0);
            range.collapse(true);
            return range;
        });
        expect(resolveCaretFromPoint(doc, 50, 24)).toEqual({ node: first.text, offset: 5 });
        expect(resolveCaretFromPoint(doc, 50, 34)).toEqual({ node: second.text, offset: 0 });

        (doc as any).caretRangeFromPoint = vi.fn(() => null);
        expect(resolveCaretFromPoint(doc, 50, 34)).toEqual({ node: second.text, offset: 0 });

        (doc as any).caretRangeFromPoint = vi.fn(() => {
            const range = doc.createRange();
            range.setStart(first.p, 0);
            range.collapse(true);
            return range;
        });
        expect(resolveCaretFromPoint(doc, 300, 10)).toEqual({ node: first.text, offset: 5 });
    });

    it("maps unequal wrapped line rects to accurate character boundaries", () => {
        const doc = document.implementation.createHTMLDocument("wrapped");
        const p = doc.createElement("p");
        p.textContent = "abcdefghij";
        doc.body.append(p);
        const text = p.firstChild as Text;
        vi.spyOn(p, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 0, 80, 40));
        const createMockRange = () => {
            let startNode: Node | null = null;
            let endNode: Node | null = null;
            let startOffset = 0;
            let endOffset = 0;
            const rectsFor = () => {
                if (startNode !== text || endNode !== text) return [] as DOMRect[];
                const from = Math.min(startOffset, endOffset);
                const to = Math.max(startOffset, endOffset);
                const rects: DOMRect[] = [];
                if (from < 8 && to > 0) {
                    const start = Math.max(0, from);
                    const end = Math.min(8, to);
                    rects.push(new DOMRect(10 + start * 10, 0, (end - start) * 10, 20));
                }
                if (to > 8 && from < 10) {
                    const start = Math.max(8, from);
                    const end = Math.min(10, to);
                    rects.push(new DOMRect(10 + (start - 8) * 10, 20, (end - start) * 10, 20));
                }
                return rects;
            };
            return {
                get startContainer() {
                    return startNode;
                },
                get startOffset() {
                    return startOffset;
                },
                get endContainer() {
                    return endNode;
                },
                get endOffset() {
                    return endOffset;
                },
                setStart(node: Node, offset: number) {
                    startNode = node;
                    startOffset = offset;
                },
                setEnd(node: Node, offset: number) {
                    endNode = node;
                    endOffset = offset;
                },
                getClientRects() {
                    return rectsFor();
                },
                getBoundingClientRect() {
                    const rects = rectsFor();
                    if (rects.length === 0) return new DOMRect(0, 0, 0, 0);
                    const left = Math.min(...rects.map((rect) => rect.left));
                    const top = Math.min(...rects.map((rect) => rect.top));
                    const right = Math.max(...rects.map((rect) => rect.right));
                    const bottom = Math.max(...rects.map((rect) => rect.bottom));
                    return new DOMRect(left, top, right - left, bottom - top);
                },
            } as unknown as Range;
        };
        (doc as any).createRange = vi.fn(createMockRange);
        (doc as any).caretRangeFromPoint = vi.fn(() => null);

        expect(resolveCaretFromPoint(doc, 18, 30)).toEqual({ node: text, offset: 9 });
        expect(resolveCaretFromPoint(doc, 10, 30)).toEqual({ node: text, offset: 8 });
        expect(resolveCaretFromPoint(doc, 29, 30)).toEqual({ node: text, offset: 10 });
        expect(resolveCaretFromPoint(doc, 30, 10)).toEqual({ node: text, offset: 2 });
    });

    it("re-queries caret APIs at the clamped point inside the selected line rect", () => {
        const doc = document.implementation.createHTMLDocument("requery");
        const { p, text } = appendParagraph(doc, "hello");
        vi.spyOn(p, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 10, 100, 20));
        const elementRange = doc.createRange();
        elementRange.setStart(p, 0);
        const textRange = doc.createRange();
        textRange.setStart(text, 4);
        const caretRange = vi.fn((x: number, y: number) => {
            if (x === 200 && y === 30) return textRange;
            return elementRange;
        });
        (doc as any).caretRangeFromPoint = caretRange;

        expect(resolveCaretFromPoint(doc, 300, 50)).toEqual({ node: text, offset: 4 });
        expect(caretRange).toHaveBeenCalledWith(300, 50);
        expect(caretRange).toHaveBeenCalledWith(200, 30);
    });

    it("skips hidden, aria-hidden, and non-content text when choosing candidates", () => {
        const doc = document.implementation.createHTMLDocument("hidden-content");
        const visible = appendParagraph(doc, "visible");
        vi.spyOn(visible.p, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 60, 20));
        const displayNone = appendParagraph(doc, "display-none");
        displayNone.p.style.display = "none";
        vi.spyOn(displayNone.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 10, 10));
        const ariaHidden = appendParagraph(doc, "aria-hidden");
        ariaHidden.p.setAttribute("aria-hidden", "true");
        vi.spyOn(ariaHidden.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 10, 10));
        const hiddenAttr = appendParagraph(doc, "hidden-attribute");
        hiddenAttr.p.hidden = true;
        vi.spyOn(hiddenAttr.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 10, 10));
        const script = doc.createElement("script");
        script.textContent = "const ignored = 'script text';";
        const style = doc.createElement("style");
        style.textContent = ".ignored { color: red; }";
        doc.body.append(script, style);
        (doc as any).caretRangeFromPoint = vi.fn(() => null);

        expect(resolveCaretFromPoint(doc, 0, 5)).toEqual({ node: visible.text, offset: 0 });

        const hiddenOnly = document.implementation.createHTMLDocument("hidden-only");
        const hiddenParagraph = appendParagraph(hiddenOnly, "just hidden");
        hiddenParagraph.p.style.display = "none";
        vi.spyOn(hiddenParagraph.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 10, 10));
        (hiddenOnly as any).caretRangeFromPoint = vi.fn(() => null);
        expect(resolveCaretFromPoint(hiddenOnly, 5, 5)).toBeNull();
    });

    it("bounds candidate text work across repeated moves over the same document", () => {
        const doc = document.implementation.createHTMLDocument("many-blocks");
        for (let index = 0; index < 30; index += 1) {
            const paragraph = appendParagraph(doc, `block ${index}`);
            vi.spyOn(paragraph.p, "getBoundingClientRect").mockReturnValue(
                new DOMRect(0, index * 25, 100, 20),
            );
        }
        (doc as any).caretRangeFromPoint = vi.fn(() => null);
        const createRange = vi.spyOn(doc, "createRange");
        expect(resolveCaretFromPoint(doc, -10, 730)).toEqual({
            node: (doc.body.children[29]!.firstChild) as Text,
            offset: 0,
        });
        const rangeCallsAfterFirstPass = createRange.mock.calls.length;
        expect(rangeCallsAfterFirstPass).toBeGreaterThan(0);
        expect(rangeCallsAfterFirstPass).toBeLessThan(30);
        expect(resolveCaretFromPoint(doc, -10, 730)).toEqual({
            node: (doc.body.children[29]!.firstChild) as Text,
            offset: 0,
        });
        const rangeCallsAfterSecondPass = createRange.mock.calls.length - rangeCallsAfterFirstPass;
        expect(rangeCallsAfterSecondPass).toBeGreaterThan(0);
        expect(rangeCallsAfterSecondPass).toBeLessThan(30);
    });

    it("selects nearby descendant blocks when elementFromPoint returns a wrapper container", () => {
        const doc = document.implementation.createHTMLDocument("chapter");
        const wrapper = doc.createElement("div");
        doc.body.append(wrapper);
        const paragraphs: HTMLParagraphElement[] = [];
        for (let index = 0; index < 85; index += 1) {
            const paragraph = doc.createElement("p");
            paragraph.textContent = `paragraph ${index}`;
            wrapper.append(paragraph);
            vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(
                new DOMRect(0, index * 24, 300, 20),
            );
            paragraphs.push(paragraph);
        }
        (doc as any).elementFromPoint = vi.fn(() => wrapper);
        (doc as any).caretRangeFromPoint = vi.fn(() => null);

        const lastText = paragraphs[84].firstChild as Text;
        expect(resolveCaretFromPoint(doc, -10, 2024)).toEqual({ node: lastText, offset: 0 });
        expect(resolveCaretFromPoint(doc, 400, 2024)).toEqual({
            node: lastText,
            offset: lastText.data.length,
        });
    });

    it("refreshes block geometry and visibility between calls", () => {
        const doc = document.implementation.createHTMLDocument("layout-refresh");
        const first = appendParagraph(doc, "first");
        const second = appendParagraph(doc, "second");
        let firstRect = new DOMRect(0, 0, 100, 20);
        let secondRect = new DOMRect(0, 100, 100, 20);
        vi.spyOn(first.p, "getBoundingClientRect").mockImplementation(() => firstRect);
        vi.spyOn(second.p, "getBoundingClientRect").mockImplementation(() => secondRect);
        (doc as any).caretRangeFromPoint = vi.fn(() => null);

        expect(resolveCaretFromPoint(doc, -10, 5)).toEqual({ node: first.text, offset: 0 });
        firstRect = new DOMRect(0, 100, 100, 20);
        secondRect = new DOMRect(0, 0, 100, 20);
        expect(resolveCaretFromPoint(doc, -10, 5)).toEqual({ node: second.text, offset: 0 });

        second.p.style.display = "none";
        expect(resolveCaretFromPoint(doc, -10, 5)).toEqual({ node: first.text, offset: 0 });
        first.p.style.visibility = "hidden";
        expect(resolveCaretFromPoint(doc, -10, 5)).toBeNull();
    });

    it("skips documents whose root element is hidden or aria-hidden", () => {
        const hiddenBody = document.implementation.createHTMLDocument("hidden-body");
        const visibleText = appendParagraph(hiddenBody, "visible text");
        vi.spyOn(visibleText.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
        (hiddenBody as any).caretRangeFromPoint = vi.fn(() => null);
        hiddenBody.body.style.display = "none";
        expect(resolveCaretFromPoint(hiddenBody, 10, 10)).toBeNull();

        const ariaHiddenBody = document.implementation.createHTMLDocument("aria-hidden-body");
        const ariaText = appendParagraph(ariaHiddenBody, "aria hidden");
        vi.spyOn(ariaText.p, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20));
        (ariaHiddenBody as any).caretRangeFromPoint = vi.fn(() => null);
        ariaHiddenBody.body.setAttribute("aria-hidden", "true");
        expect(resolveCaretFromPoint(ariaHiddenBody, 10, 10)).toBeNull();
    });

    it("returns null when the document has no selectable content and guards invalid input", () => {
        const empty = document.implementation.createHTMLDocument("empty");
        expect(resolveCaretFromPoint(empty, 10, 10)).toBeNull();

        const whitespace = document.implementation.createHTMLDocument("whitespace");
        whitespace.body.append(whitespace.createTextNode(" \n\t "));
        expect(resolveCaretFromPoint(whitespace, 10, 10)).toBeNull();

        const nonContent = document.implementation.createHTMLDocument("non-content");
        const style = nonContent.createElement("style");
        style.textContent = "p { color: red; }";
        const script = nonContent.createElement("script");
        script.textContent = "const hidden = 'text';";
        nonContent.body.append(style, script);
        expect(resolveCaretFromPoint(nonContent, 10, 10)).toBeNull();

        const doc = document.implementation.createHTMLDocument("section");
        appendParagraph(doc, "hello");
        const caretRange = vi.fn();
        (doc as any).caretRangeFromPoint = caretRange;
        expect(resolveCaretFromPoint(doc, Number.NaN, 10)).toBeNull();
        expect(resolveCaretFromPoint(doc, 10, Number.POSITIVE_INFINITY)).toBeNull();
        expect(resolveCaretFromPoint(doc, Number.NEGATIVE_INFINITY, 10)).toBeNull();
        expect(caretRange).not.toHaveBeenCalled();
        expect(resolveCaretFromPoint(null as never, 10, 10)).toBeNull();
    });

    it("falls back to the nearest text boundary when caret APIs are missing or throw", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { text } = appendParagraph(doc, "hello");
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 0 });

        (doc as any).caretRangeFromPoint = vi.fn(() => {
            throw new Error("detached document");
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 0 });

        (doc as any).caretRangeFromPoint = vi.fn(() => null);
        (doc as any).caretPositionFromPoint = vi.fn(() => {
            throw new Error("bad position");
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 0 });

        const empty = document.implementation.createHTMLDocument("empty");
        (empty as any).caretRangeFromPoint = vi.fn(() => {
            throw new Error("detached document");
        });
        expect(resolveCaretFromPoint(empty, 10, 10)).toBeNull();
    });

    it("expands words at ASCII and CJK carets with Intl.Segmenter boundaries", () => {
        const ascii = document.implementation.createHTMLDocument("ascii");
        const { text: asciiText } = appendParagraph(ascii, "Hello, world!");
        expect(expandSelectionAtCaret(ascii, { node: asciiText, offset: 2 }, "word")).toEqual({
            anchor: { node: asciiText, offset: 0 },
            focus: { node: asciiText, offset: 5 },
        });
        expect(expandSelectionAtCaret(ascii, { node: asciiText, offset: 8 }, "word")).toEqual({
            anchor: { node: asciiText, offset: 7 },
            focus: { node: asciiText, offset: 12 },
        });
        // A caret at the end of a word resolves to that word rather than the following delimiter.
        expect(expandSelectionAtCaret(ascii, { node: asciiText, offset: 5 }, "word")).toEqual({
            anchor: { node: asciiText, offset: 0 },
            focus: { node: asciiText, offset: 5 },
        });

        const cjk = document.implementation.createHTMLDocument("cjk");
        const { text: cjkText } = appendParagraph(cjk, "你好世界");
        const first = expandSelectionAtCaret(cjk, { node: cjkText, offset: 0 }, "word");
        const second = expandSelectionAtCaret(cjk, { node: cjkText, offset: 2 }, "word");
        expect(first).not.toBeNull();
        expect(second).not.toBeNull();
        expect(cjkText.data.slice(first!.anchor.offset, first!.focus.offset)).toBe("你好");
        expect(cjkText.data.slice(second!.anchor.offset, second!.focus.offset)).toBe("世界");
    });

    it("skips whitespace and punctuation carets to select an adjacent word", () => {
        const doc = document.implementation.createHTMLDocument("spacing");
        const { text } = appendParagraph(doc, "  Hello, world!  ");
        const selected = (offset: number) => {
            const range = expandSelectionAtCaret(doc, { node: text, offset }, "word");
            return range ? text.data.slice(range.anchor.offset, range.focus.offset) : null;
        };
        // Leading whitespace selects the next word; trailing/embedded
        // separators resolve to the previous word at a word boundary.
        expect(selected(0)).toBe("Hello");
        expect(selected(1)).toBe("Hello");
        expect(selected(7)).toBe("Hello");
        expect(selected(8)).toBe("Hello");
        expect(selected(14)).toBe("world");
        expect(selected(15)).toBe("world");
        expect(selected(16)).toBe("world");

        const hyphenated = document.implementation.createHTMLDocument("hyphen");
        const { text: hyphenText } = appendParagraph(hyphenated, "alpha-beta");
        const hyphenRange = expandSelectionAtCaret(
            hyphenated,
            { node: hyphenText, offset: 5 },
            "word",
        );
        expect(hyphenRange).not.toBeNull();
        expect(hyphenText.data.slice(hyphenRange!.anchor.offset, hyphenRange!.focus.offset))
            .toBe("alpha");

        const originalSegmenter = (Intl as any).Segmenter;
        try {
            (Intl as any).Segmenter = undefined;
            expect(selected(8)).toBe("Hello");
            expect(selected(15)).toBe("world");
            expect(selected(0)).toBe("Hello");
        } finally {
            (Intl as any).Segmenter = originalSegmenter;
        }
    });

    it("expands paragraphs across nested text nodes and block ancestors", () => {
        const doc = document.implementation.createHTMLDocument("paragraph");
        const p = doc.createElement("p");
        const firstSpan = doc.createElement("span");
        firstSpan.textContent = "Hello";
        const middle = doc.createTextNode(" ");
        const secondSpan = doc.createElement("span");
        secondSpan.textContent = "world";
        p.append(firstSpan, middle, secondSpan);
        const wrapper = doc.createElement("div");
        wrapper.append(p);
        doc.body.append(wrapper);
        const firstText = firstSpan.firstChild as Text;
        const lastText = secondSpan.firstChild as Text;

        const range = expandSelectionAtCaret(doc, { node: firstText, offset: 2 }, "paragraph");
        expect(range).toEqual({
            anchor: { node: firstText, offset: 0 },
            focus: { node: lastText, offset: 5 },
        });
        const nativeRange = doc.createRange();
        nativeRange.setStart(range!.anchor.node, range!.anchor.offset);
        nativeRange.setEnd(range!.focus.node, range!.focus.offset);
        expect(nativeRange.toString()).toBe("Hello world");
    });

    it("rejects invalid multi-click expansion inputs and empty blocks", () => {
        const doc = document.implementation.createHTMLDocument("empty");
        const { text } = appendParagraph(doc, "word");
        expect(expandSelectionAtCaret(doc, { node: text, offset: Number.NaN }, "word")).toBeNull();
        expect(expandSelectionAtCaret(doc, { node: doc.body, offset: 0 }, "word")).toBeNull();
        expect(expandSelectionAtCaret(null as never, { node: text, offset: 0 }, "word")).toBeNull();

        const emptyBlock = document.implementation.createHTMLDocument("empty-block");
        const p = emptyBlock.createElement("p");
        emptyBlock.body.append(p);
        expect(expandSelectionAtCaret(emptyBlock, { node: p, offset: 0 }, "paragraph")).toBeNull();
    });

    it("returns false when the selection is unavailable or selection updates throw", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const { text } = appendParagraph(doc, "hello");
        const anchor = { node: text, offset: 0 };
        const focus = { node: text, offset: 5 };

        doc.getSelection = vi.fn(() => null as any);
        expect(setSelectionFromCaret(doc, anchor, focus)).toBe(false);

        doc.getSelection = vi.fn(() => ({
            setBaseAndExtent: vi.fn(() => {
                throw new Error("selection unavailable");
            }),
        }) as any);
        expect(setSelectionFromCaret(doc, anchor, focus)).toBe(false);

        doc.getSelection = vi.fn(() => ({
            removeAllRanges: vi.fn(() => {
                throw new Error("remove failed");
            }),
            addRange: vi.fn(),
        }) as any);
        expect(setSelectionFromCaret(doc, anchor, focus)).toBe(false);

        doc.getSelection = vi.fn(() => ({ removeAllRanges: vi.fn(), addRange: vi.fn() }) as any);
        expect(setSelectionFromCaret(doc, { node: text, offset: 99 }, focus)).toBe(false);
        expect(setSelectionFromCaret(null as never, anchor, focus)).toBe(false);
    });
});

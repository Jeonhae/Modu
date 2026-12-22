// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { resolveCaretFromPoint, setSelectionFromCaret } from "../src/features/reader/engines/reflow-selection-adapter";

describe("reflow selection adapter", () => {
    it("resolves a caret from caretRangeFromPoint and supports setBaseAndExtent", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello world";
        doc.body.append(p);
        const text = p.firstChild as Text;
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
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        const text = p.firstChild as Text;
        const selection = { setBaseAndExtent: vi.fn(), removeAllRanges: vi.fn(), addRange: vi.fn() };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, { node: text, offset: 5 }, { node: text, offset: 1 })).toBe(true);
        expect(selection.setBaseAndExtent).toHaveBeenCalledWith(text, 5, text, 1);
    });

    it("falls back to Range when setBaseAndExtent is unavailable", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        const text = p.firstChild as Text;
        const selection = { removeAllRanges: vi.fn(), addRange: vi.fn() };
        doc.getSelection = vi.fn(() => selection as any);
        expect(setSelectionFromCaret(doc, { node: text, offset: 0 }, { node: text, offset: 5 })).toBe(true);
        expect(selection.removeAllRanges).toHaveBeenCalledOnce();
        expect(selection.addRange).toHaveBeenCalledOnce();
        expect(selection.addRange.mock.calls[0][0].toString()).toBe("hello");
    });

    it("normalizes a backward Range fallback so the selection is not collapsed", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        const text = p.firstChild as Text;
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

    it("supports caretPositionFromPoint fallback and rejects non-text positions", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        const text = p.firstChild as Text;
        (doc as any).caretPositionFromPoint = vi.fn(() => ({ offsetNode: text, offset: 3 }));
        expect(resolveCaretFromPoint(doc, 10, 10)).toEqual({ node: text, offset: 3 });

        (doc as any).caretPositionFromPoint = vi.fn(() => ({ offsetNode: p, offset: 0 }));
        expect(resolveCaretFromPoint(doc, 10, 10)).toBeNull();

        (doc as any).caretPositionFromPoint = vi.fn(() => null);
        expect(resolveCaretFromPoint(doc, 10, 10)).toBeNull();
    });

    it("returns null when the caret is not in a text node", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        (doc as any).caretRangeFromPoint = vi.fn(() => {
            const range = doc.createRange();
            range.setStart(p, 0);
            range.collapse(true);
            return range;
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toBeNull();
    });

    it("guards non-finite coordinates, missing APIs, and throwing caret APIs", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const caretRange = vi.fn();
        (doc as any).caretRangeFromPoint = caretRange;
        expect(resolveCaretFromPoint(doc, Number.NaN, 10)).toBeNull();
        expect(resolveCaretFromPoint(doc, 10, Number.POSITIVE_INFINITY)).toBeNull();
        expect(resolveCaretFromPoint(doc, Number.NEGATIVE_INFINITY, 10)).toBeNull();
        expect(caretRange).not.toHaveBeenCalled();

        const missingDoc = document.implementation.createHTMLDocument("missing");
        expect(resolveCaretFromPoint(missingDoc, 10, 10)).toBeNull();
        expect(resolveCaretFromPoint(null as never, 10, 10)).toBeNull();

        (doc as any).caretRangeFromPoint = vi.fn(() => {
            throw new Error("detached document");
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toBeNull();

        (doc as any).caretRangeFromPoint = vi.fn(() => null);
        (doc as any).caretPositionFromPoint = vi.fn(() => {
            throw new Error("bad position");
        });
        expect(resolveCaretFromPoint(doc, 10, 10)).toBeNull();
    });

    it("returns false when the selection is unavailable or selection updates throw", () => {
        const doc = document.implementation.createHTMLDocument("section");
        const p = doc.createElement("p");
        p.textContent = "hello";
        doc.body.append(p);
        const text = p.firstChild as Text;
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

// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FoliateSelectionController } from "../src/features/reader/engines/foliate-selection";
import { FoliateEngine } from "../src/features/reader/engines/foliate-engine";
import {
    useReaderAnnotationsAndDictionary,
    type UseReaderAnnotationsAndDictionaryParams,
} from "../src/features/reader/hooks/useReaderAnnotationsAndDictionary";
import type { Annotation } from "../src/core/types";
import type { ReaderTextSelection } from "../src/features/reader/lib/selection-payload";
import "../src/features/reader/foliate-js-runtime/view.js";

let roots: Root[] = [];
let hosts: HTMLElement[] = [];

beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
    for (const root of roots) act(() => root.unmount());
    for (const host of hosts) host.remove();
    roots = [];
    hosts = [];
    document.body.innerHTML = "";
    vi.restoreAllMocks();
});

function mount(element: React.ReactElement): Root {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(element));
    roots.push(root);
    hosts.push(host);
    return root;
}

function frameWithRect(rect: DOMRect) {
    return { getBoundingClientRect: () => rect } as unknown as HTMLElement;
}

function documentWithFrame(doc: Document, frame: HTMLElement) {
    Object.defineProperty(doc, "defaultView", {
        configurable: true,
        value: { frameElement: frame },
    });
    return doc;
}

describe("zoomed selection coordinate consumers", () => {
    it("scales synthetic selection mouseup coordinates in the selection message handler", () => {
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("section"),
            frameWithRect(new DOMRect(100, 50, 400, 600)),
        );
        const range = {
            cloneRange: () => {
                throw new Error("force synthetic event");
            },
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const view = {
            renderer: { getContents: () => [{ index: 0, doc, overlayer: null }] },
        };
        const controller = new FoliateSelectionController({
            getView: () => view,
            getBook: () => ({}),
            getViewScale: () => 1.5,
            getCFIFromRange: () => "epubcfi(/6/2!/4/2)",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        const callback = vi.fn();
        controller.setupIframeSelectionListener(callback);
        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: {
                type: "foliate-selection",
                sectionIndex: 0,
                text: "hello",
                clientX: 20,
                clientY: 30,
                rect: { left: 10, top: 15, width: 40, height: 18 },
            },
        }));

        expect(callback).toHaveBeenCalledTimes(1);
        const payload = callback.mock.calls[0][0] as ReaderTextSelection;
        expect(payload.position).toEqual({ x: 130, y: 95 });
        controller.destroy();
    });

    it("includes the content sectionIndex in live selection snapshots", () => {
        const doc = document.implementation.createHTMLDocument("section");
        let range: any;
        range = {
            startContainer: { ownerDocument: doc },
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                rangeCount: 1,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 2, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 1,
            getCFIFromRange: (index) => `epubcfi(/6/${index}!/4/2)`,
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });

        expect(controller.getSelectionFromDocument()).toMatchObject({
            text: "hello",
            cfi: "epubcfi(/6/2!/4/2)",
            sectionIndex: 2,
        });
        controller.destroy();
    });

    it("scales the selection capture fallback synthetic mouseup coordinates", async () => {
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("frame"),
            frameWithRect(new DOMRect(0, 0, 0, 0)),
        );
        const winListeners: Record<string, Array<(event: any) => void>> = {};
        const win: any = {
            addEventListener: (type: string, handler: (event: any) => void) => {
                (winListeners[type] ??= []).push(handler);
            },
            matchMedia: () => ({ matches: false }),
        };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        const range = {
            cloneRange: () => {
                throw new Error("force synthetic event");
            },
            getBoundingClientRect: () => new DOMRect(30, 40, 10, 5),
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                rangeCount: 1,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const iframe = {
            contentDocument: doc,
            contentWindow: win,
            getBoundingClientRect: () => new DOMRect(100, 50, 600, 900),
        } as unknown as HTMLIFrameElement;
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 2,
            getCFIFromRange: () => "epubcfi(/6/2!/4/2)",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        const callback = vi.fn();
        (controller as any).attachSelectionListenersToIframe(iframe, 0, callback);
        winListeners.mouseup[0]({ clientX: 10, clientY: 20 });
        await new Promise((resolve) => setTimeout(resolve, 40));

        expect(callback).toHaveBeenCalledTimes(1);
        const payload = callback.mock.calls[0][0] as ReaderTextSelection;
        expect(payload.position).toEqual({ x: 120, y: 90 });
        controller.destroy();
        for (const id of (controller as any).host.pendingTimeouts) {
            window.clearTimeout(id);
        }
    });

    it("does not commit dedup state when a selection capture fails to build a payload", async () => {
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("frame"),
            frameWithRect(new DOMRect(0, 0, 0, 0)),
        );
        const winListeners: Record<string, Array<(event: any) => void>> = {};
        const win: any = {
            addEventListener: (type: string, handler: (event: any) => void) => {
                (winListeners[type] ??= []).push(handler);
            },
            matchMedia: () => ({ matches: false }),
        };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        let failCoordinates = true;
        const range: any = {
            startContainer: { ownerDocument: doc },
            cloneRange: () => {
                if (failCoordinates) throw new Error("clone failed");
                return range;
            },
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => {
                if (failCoordinates) throw new Error("rect failed");
                return new DOMRect(10, 20, 30, 10);
            },
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                rangeCount: 1,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const iframe = {
            contentDocument: doc,
            contentWindow: win,
            getBoundingClientRect: () => new DOMRect(100, 50, 600, 900),
        } as unknown as HTMLIFrameElement;
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 2,
            getCFIFromRange: () => "epubcfi(/6/2!/4/2)",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        const callback = vi.fn();
        (controller as any).attachSelectionListenersToIframe(iframe, 0, callback);
        winListeners.mouseup[0]({ clientX: 10, clientY: 20 });
        await new Promise((resolve) => setTimeout(resolve, 40));

        expect(callback).not.toHaveBeenCalled();

        failCoordinates = false;
        winListeners.mouseup[0]({ clientX: 10, clientY: 20 });
        await new Promise((resolve) => setTimeout(resolve, 40));

        expect(callback).toHaveBeenCalledTimes(1);
        const payload = callback.mock.calls[0][0] as ReaderTextSelection;
        expect(payload).toMatchObject({
            cfi: "epubcfi(/6/2!/4/2)",
            text: "hello",
            position: { x: 50, y: 40, height: 24 },
        });
        controller.destroy();
        for (const id of (controller as any).host.pendingTimeouts) {
            window.clearTimeout(id);
        }
    });

    it("emits a selection once when the consumer callback throws", () => {
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("section"),
            frameWithRect(new DOMRect(100, 50, 400, 600)),
        );
        let range: any;
        range = {
            startContainer: { ownerDocument: doc },
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const view = {
            renderer: { getContents: () => [{ index: 0, doc, overlayer: null }] },
        };
        const controller = new FoliateSelectionController({
            getView: () => view,
            getBook: () => ({}),
            getViewScale: () => 2,
            getCFIFromRange: () => "epubcfi(/6/2!/4/2)",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        const callback = vi.fn(() => {
            throw new Error("consumer failed");
        });
        controller.setupIframeSelectionListener(callback);
        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: {
                type: "foliate-selection",
                sectionIndex: 0,
                text: "hello",
                clientX: 20,
                clientY: 30,
                rect: { left: 10, top: 15, width: 40, height: 18 },
            },
        }));

        expect(callback).toHaveBeenCalledTimes(1);
        const payload = callback.mock.calls[0][0] as ReaderTextSelection;
        expect(payload.position).toEqual({ x: 150, y: 90, height: 24 });
        controller.destroy();
    });

    it("does not retry the capture path when the consumer callback throws", async () => {
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("frame"),
            frameWithRect(new DOMRect(0, 0, 0, 0)),
        );
        const winListeners: Record<string, Array<(event: any) => void>> = {};
        const win: any = {
            addEventListener: (type: string, handler: (event: any) => void) => {
                (winListeners[type] ??= []).push(handler);
            },
            matchMedia: () => ({ matches: false }),
        };
        Object.defineProperty(doc, "defaultView", { configurable: true, value: win });
        let range: any;
        range = {
            startContainer: { ownerDocument: doc },
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({
                isCollapsed: false,
                rangeCount: 1,
                toString: () => "hello",
                getRangeAt: () => range,
            }),
        });
        const iframe = {
            contentDocument: doc,
            contentWindow: win,
            getBoundingClientRect: () => new DOMRect(100, 50, 600, 900),
        } as unknown as HTMLIFrameElement;
        const controller = new FoliateSelectionController({
            getView: () => ({ renderer: { getContents: () => [{ index: 0, doc }] } }),
            getBook: () => ({}),
            getViewScale: () => 2,
            getCFIFromRange: () => "epubcfi(/6/2!/4/2)",
            pendingTimeouts: new Set(),
            setSelectionNavLockUntil: () => {},
            getLastAnnotationActivatedAt: () => 0,
        });
        const callback = vi.fn(() => {
            throw new Error("consumer failed");
        });
        (controller as any).attachSelectionListenersToIframe(iframe, 0, callback);
        winListeners.mouseup[0]({ clientX: 10, clientY: 20 });
        await new Promise((resolve) => setTimeout(resolve, 40));

        expect(callback).toHaveBeenCalledTimes(1);
        const payload = callback.mock.calls[0][0] as ReaderTextSelection;
        expect(payload.position).toEqual({ x: 50, y: 40, height: 24 });
        controller.destroy();
        for (const id of (controller as any).host.pendingTimeouts) {
            window.clearTimeout(id);
        }
    });

    it("includes the section index in engine live selection lookup", () => {
        const engine = new FoliateEngine();
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("section"),
            frameWithRect(new DOMRect(100, 50, 400, 600)),
        );
        const cfi = "epubcfi(/6/6!/4/2,/1:0,/1:5)";
        const range = {
            startContainer: { ownerDocument: doc },
            cloneRange: () => range,
            getClientRects: () => [new DOMRect(10, 20, 30, 10)],
            getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
        };
        Object.defineProperty(doc, "getSelection", {
            configurable: true,
            value: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "hello", getRangeAt: () => range }),
        });
        const getCFI = vi.fn(() => cfi);
        Object.assign(engine as any, {
            view: {
                renderer: { getContents: () => [{ index: 2, doc, overlayer: null }] },
                getCFI,
            },
            book: {},
        });

        const selection = engine.getSelectionFromDocument();
        expect(selection).toMatchObject({ text: "hello", cfi, sectionIndex: 2 });
        expect(selection?.range).toBe(range);
        expect(getCFI).toHaveBeenCalledWith(2, range);
        engine.destroy();
    });

    it("forwards gesture-start and drag-confirmed notifications from the selection controller", () => {
        const onSelectionInteractionStart = vi.fn();
        const onSelectionDragConfirmed = vi.fn();
        const engine = new FoliateEngine({ onSelectionInteractionStart, onSelectionDragConfirmed });
        Object.assign(engine as any, {
            view: { renderer: { getContents: () => [] } },
            book: {},
        });
        engine.setupIframeSelectionListener(vi.fn());

        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection-interaction-start", sectionIndex: 0 },
        }));
        window.dispatchEvent(new MessageEvent("message", {
            source: window,
            data: { type: "foliate-selection-drag-confirmed", sectionIndex: 0 },
        }));

        expect(onSelectionInteractionStart).toHaveBeenCalledTimes(1);
        expect(onSelectionDragConfirmed).toHaveBeenCalledTimes(1);
        engine.destroy();
    });
});

describe("zoomed annotation and footnote coordinate consumers", () => {
    it("scales engine show-annotation coordinates and emits a highlight activation intent", () => {
        const onTextSelected = vi.fn();
        const onHighlightActivated = vi.fn();
        const engine = new FoliateEngine({ onTextSelected, onHighlightActivated });
        const view = new EventTarget() as any;
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("section"),
            frameWithRect(new DOMRect(100, 50, 400, 600)),
        );
        const annotation: Annotation = {
            id: "a1",
            bookId: "book",
            type: "highlight",
            location: "epubcfi(/6/2!/4/2)",
            selectedText: "hello",
            color: "yellow",
            createdAt: new Date(),
        };
        Object.assign(engine as any, {
            view,
            book: {},
            zoom_level: 1.5,
            isFixedLayoutFormat: false,
        });
        (engine as any).annotations.set(annotation.id, annotation);
        (engine as any).setupEventListeners();

        view.dispatchEvent(new CustomEvent("show-annotation", {
            detail: {
                value: annotation.location,
                index: 2,
                range: {
                    startContainer: { ownerDocument: doc },
                    getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
                },
            },
        }));

        expect(onTextSelected).not.toHaveBeenCalled();
        expect(onHighlightActivated).toHaveBeenCalledTimes(1);
        const activation = onHighlightActivated.mock.calls[0][0] as ReaderTextSelection;
        expect(activation).toMatchObject({
            annotationId: "a1",
            sectionIndex: 2,
            cfi: "epubcfi(/6/2!/4/2)",
            text: "hello",
            position: { x: 137.5, y: 80, height: 24 },
        });
        engine.destroy();
    });

    it("activates an existing highlight without selectedText", () => {
        const onHighlightActivated = vi.fn();
        const engine = new FoliateEngine({ onHighlightActivated });
        const view = new EventTarget() as any;
        const doc = documentWithFrame(
            document.implementation.createHTMLDocument("section"),
            frameWithRect(new DOMRect(100, 50, 400, 600)),
        );
        const annotation: Annotation = {
            id: "a2",
            bookId: "book",
            type: "highlight",
            location: "epubcfi(/6/2!/4/4)",
            color: "yellow",
            createdAt: new Date(),
        };
        Object.assign(engine as any, {
            view,
            book: {},
            zoom_level: 1.5,
            isFixedLayoutFormat: false,
        });
        (engine as any).annotations.set(annotation.id, annotation);
        (engine as any).setupEventListeners();

        view.dispatchEvent(new CustomEvent("show-annotation", {
            detail: {
                value: annotation.location,
                index: 2,
                range: {
                    startContainer: { ownerDocument: doc },
                    getBoundingClientRect: () => new DOMRect(10, 20, 30, 10),
                },
            },
        }));

        expect(onHighlightActivated).toHaveBeenCalledTimes(1);
        const activation = onHighlightActivated.mock.calls[0][0] as ReaderTextSelection;
        expect(activation).toMatchObject({
            annotationId: "a2",
            sectionIndex: 2,
            cfi: "epubcfi(/6/2!/4/4)",
            text: "",
            position: { x: 137.5, y: 80, height: 24 },
        });
        engine.destroy();
    });

    it("scales footnote anchor rects in the foliate view message", async () => {
        const sectionDoc = documentWithFrame(
            document.implementation.createHTMLDocument("section"),
            frameWithRect(new DOMRect(100, 50, 600, 900)),
        );
        const anchor = sectionDoc.createElement("a");
        anchor.href = "#fn1";
        anchor.textContent = "1";
        Object.defineProperty(anchor, "getBoundingClientRect", {
            configurable: true,
            value: () => new DOMRect(10, 20, 30, 8),
        });
        const note = sectionDoc.createElement("aside");
        note.id = "fn1";
        note.className = "footnote";
        note.textContent = "Footnote text";
        sectionDoc.body.append(anchor, note);

        const book = {
            metadata: { language: "en" },
            sections: [{
                id: "s0",
                load: async () => "about:blank",
                createDocument: async () => sectionDoc,
            }],
            resolveHref: async () => ({
                index: 0,
                anchor: (targetDoc: Document) => targetDoc.getElementById("fn1"),
            }),
        };
        const view = document.createElement("foliate-view") as any;
        document.body.appendChild(view);
        hosts.push(view);
        const post = vi.fn();
        Object.defineProperty(window, "postMessage", {
            configurable: true,
            value: post,
        });
        await view.open(book);
        view.renderer.setAttribute("view-scale", "1.5");
        view.renderer.dispatchEvent(new CustomEvent("load", {
            detail: { doc: sectionDoc, index: 0 },
        }));
        anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));

        const footnoteMessage = post.mock.calls
            .map((call) => call[0])
            .find((message) => message?.type === "foliate-footnote");
        expect(footnoteMessage).toBeDefined();
        expect(footnoteMessage.rect).toEqual({
            left: 115,
            top: 80,
            right: 160,
            bottom: 92,
            width: 45,
            height: 12,
        });
        view.close();
        view.remove();
    });
});

describe("transient annotation overlay dismissal", () => {
    it("scales picker placement and clears transient overlays on stage transform, cleaning up listeners", async () => {
        let latest: ReturnType<typeof useReaderAnnotationsAndDictionary> | null = null;
        const readerRef = {
            current: {
                getViewScale: () => 2,
                clearSelection: vi.fn(),
            },
        } as unknown as UseReaderAnnotationsAndDictionaryParams["readerRef"];
        const params: UseReaderAnnotationsAndDictionaryParams = {
            activeDocId: "book",
            readerRef,
            annotations: [],
            setAnnotations: vi.fn(),
            annotationsById: new Map(),
            bookmarkByLocation: new Map(),
            location: null,
            isPdfFormat: false,
            pdfAnnotationMode: "none",
            activeTool: "none",
            getCurrentChapterInfo: () => ({}),
            addAnnotation: vi.fn(),
            removeAnnotation: vi.fn(),
            getBookAnnotations: () => [],
            updateAnnotation: vi.fn(),
            lookupTerm: vi.fn(async () => null),
            saveVocabularyTerm: vi.fn(),
            installedDictionaryCount: 0,
            vocabularyEnabled: false,
            lastCreatedHighlightRef: { current: null },
            debug: vi.fn(),
        };
        function Harness() {
            latest = useReaderAnnotationsAndDictionary(params);
            return null;
        }
        const root = mount(<Harness />);
        const payload: ReaderTextSelection = {
            cfi: "epubcfi(/6/2!/4/2)",
            sectionIndex: 0,
            text: "hello",
            position: { x: 150, y: 90, height: 24 },
            frameOrigin: { left: 100, top: 50 },
            viewScale: 2,
        };
        await act(async () => { await latest!.handleTextSelected(payload); });
        expect(latest!.reflowSelection).toMatchObject({ text: "hello", position: payload.position });
        expect(latest!.showColorPicker).toBe(false);

        act(() => {
            latest!.setShowNoteEditor(true);
            latest!.setEditingNote("note");
            latest!.setEditingHighlightId("a1");
            latest!.setActiveAnnotation({
                id: "a1",
                bookId: "book",
                type: "highlight",
                location: "epubcfi(/6/2!/4/2)",
                selectedText: "hello",
                color: "yellow",
                createdAt: new Date(),
            });
            latest!.setDictionaryLookupTerm("word");
            latest!.setDictionaryLookupResult({ word: "word", entries: [] } as never);
            latest!.setDictionaryLookupError("lookup failed");
            latest!.setDictionaryLookupLoading(true);
            latest!.setDictionaryLookupSaved(true);
        });
        act(() => {
            window.dispatchEvent(new CustomEvent("modu-reader-stage-transform"));
        });

        expect(latest!.showColorPicker).toBe(false);
        expect(latest!.colorPickerMode).toBe("actions");
        expect(latest!.reflowSelection).toBeNull();
        expect(latest!.showNoteEditor).toBe(false);
        expect(latest!.editingNote).toBe("");
        expect(latest!.editingHighlightId).toBeNull();
        expect(latest!.activeAnnotation).toBeNull();
        expect(latest!.dictionaryView).toMatchObject({
            term: "",
            result: null,
            error: null,
            loading: false,
            saved: false,
        });

        const removeListener = vi.spyOn(window, "removeEventListener");
        act(() => root.unmount());
        roots = roots.filter((candidate) => candidate !== root);
        expect(removeListener).toHaveBeenCalledWith(
            "modu-reader-stage-transform",
            expect.any(Function),
        );
        expect(() => {
            window.dispatchEvent(new CustomEvent("modu-reader-stage-transform"));
        }).not.toThrow();
    });
});

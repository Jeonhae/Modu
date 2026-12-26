import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from "react";
import { toast } from "sonner";
import { vocabularyTermFromLookup, type DictionaryLookupResult } from "../../../core/services/DictionaryService";
import type { Annotation, DocLocation, HighlightColor, VocabularyTerm } from "../../../core/types";
import { isTextAnnotation } from "../../../core/lib/ink-annotation";
import type { ReaderViewportHandle } from "../components/ReaderViewport";
import { findAnnotationForSelection, findMergeTargets, unionCfis } from "../foliate/selection-anchor";
import { resolveEditableTextAnnotation } from "../lib/annotation-index";
import {
    isSelectionWithinBubbleLimit,
    type DictionaryOrigin,
    type ReaderTextSelection,
    type SelectionPosition,
} from "../lib/selection-payload";
import type { ReaderAnnotationTool } from "./useReaderAnnotationController";
import { usePdfTextSelection } from "./index";
import { extractSectionIndex } from "../lib/reader-page-helpers";
import { matchesSelectionIdentity, selectionIdentityKey } from "../lib/selection-lifecycle";

export interface UseReaderAnnotationsAndDictionaryParams {
    activeDocId: string | null;
    readerRef: RefObject<ReaderViewportHandle | null>;
    annotations: Annotation[];
    setAnnotations: Dispatch<SetStateAction<Annotation[]>>;
    annotationsById: Map<string, Annotation>;
    bookmarkByLocation: Map<string, Annotation>;
    location: DocLocation | null;
    isPdfFormat: boolean;
    pdfAnnotationMode: "none" | "highlight" | "pen" | "text" | "erase";
    activeTool: ReaderAnnotationTool;
    highlightColor?: HighlightColor;
    getCurrentChapterInfo: () => { chapterTitle?: string; chapterIndex?: number };
    addAnnotation: (annotation: Annotation) => void;
    removeAnnotation: (id: string) => void;
    getBookAnnotations: (bookId: string) => Annotation[];
    updateAnnotation: (id: string, updates: Partial<Annotation>) => void;
    lookupTerm: (term: string, language?: string) => Promise<DictionaryLookupResult | null>;
    saveVocabularyTerm: (term: VocabularyTerm) => unknown;
    installedDictionaryCount: number;
    vocabularyEnabled: boolean;
    lastCreatedHighlightRef: MutableRefObject<{
        annotationId: string;
        text: string;
        cfi: string;
        sectionIndex: number;
        timestamp: number;
    } | null>;
    debug: (...args: unknown[]) => void;
}

export function useReaderAnnotationsAndDictionary({
    activeDocId,
    readerRef,
    annotations,
    setAnnotations,
    annotationsById,
    bookmarkByLocation,
    location,
    isPdfFormat,
    pdfAnnotationMode,
    activeTool,
    highlightColor,
    getCurrentChapterInfo,
    addAnnotation,
    removeAnnotation,
    getBookAnnotations,
    updateAnnotation,
    lookupTerm,
    saveVocabularyTerm,
    installedDictionaryCount,
    vocabularyEnabled,
    lastCreatedHighlightRef,
    debug,
}: UseReaderAnnotationsAndDictionaryParams) {
    const [showColorPicker, setShowColorPicker] = useState(false);
    const [colorPickerMode, setColorPickerMode] = useState<"actions" | "dictionary">("actions");
    const [colorPickerPosition, setColorPickerPosition] = useState<{ x: number; y: number; height?: number }>({ x: 0, y: 0 });
    const [selectedText, setSelectedText] = useState("");
    const [selectedCfi, setSelectedCfi] = useState("");
    const [activeAnnotation, setActiveAnnotation] = useState<Annotation | null>(null);
    const [editingHighlightId, setEditingHighlightId] = useState<string | null>(null);
    const [showNoteEditor, setShowNoteEditor] = useState(false);
    const [noteEditorPosition, setNoteEditorPosition] = useState({ x: 0, y: 0 });
    const [editingNote, setEditingNote] = useState("");
    const [pendingHighlightColor, setPendingHighlightColor] = useState<HighlightColor | null>(null);
    const [dictionaryLookupTerm, setDictionaryLookupTerm] = useState("");
    const [dictionaryLookupResult, setDictionaryLookupResult] = useState<DictionaryLookupResult | null>(null);
    const [dictionaryLookupError, setDictionaryLookupError] = useState<string | null>(null);
    const [dictionaryLookupLoading, setDictionaryLookupLoading] = useState(false);
    const [dictionaryLookupSaved, setDictionaryLookupSaved] = useState(false);
    const [reflowSelection, setReflowSelection] = useState<ReaderTextSelection | null>(null);
    const [dictionaryOrigin, setDictionaryOrigin] = useState<DictionaryOrigin>("existing-highlight");
    const lastHighlightCreationRef = useRef<{ key: string; inFlight: boolean; at: number; attemptId: number } | null>(null);
    const selectionInteractionSeqRef = useRef(0);
    const activeHighlightColor = highlightColor ?? "yellow";

    const openHighlightPopover = useCallback((annotation: Annotation, position: SelectionPosition) => {
        selectionInteractionSeqRef.current += 1;
        setReflowSelection(null);
        setActiveAnnotation(annotation);
        setEditingHighlightId(annotation.id);
        setSelectedCfi(annotation.location);
        setSelectedText(annotation.selectedText || "");
        setColorPickerPosition(position);
        setColorPickerMode("actions");
        setDictionaryOrigin("existing-highlight");
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setShowColorPicker(true);
    }, []);

    const handleHighlightActivated = useCallback((selection: ReaderTextSelection) => {
        if (activeTool === "pen" || activeTool === "eraser") return;
        if (!activeDocId) return;
        const freshAnnotations = getBookAnnotations(activeDocId);
        const existing = (selection.annotationId
            ? freshAnnotations.find((annotation) => annotation.id === selection.annotationId)
            : undefined)
            ?? findAnnotationForSelection(freshAnnotations, selection.cfi, selection.text);
        if (!existing || !isTextAnnotation(existing)) return;
        openHighlightPopover(existing, selection.position);
    }, [activeDocId, activeTool, getBookAnnotations, openHighlightPopover]);

    const resetTransientSelectionUi = useCallback(() => {
        setShowColorPicker(false);
        setColorPickerMode("actions");
        setDictionaryOrigin("existing-highlight");
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedText("");
        setSelectedCfi("");
        setPendingHighlightColor(null);
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setReflowSelection(null);
    }, []);

    const handleSelectionInteractionStart = useCallback(() => {
        selectionInteractionSeqRef.current += 1;
        setReflowSelection(null);
    }, []);

    const handleSelectionDragConfirmed = useCallback(() => {
        resetTransientSelectionUi();
    }, [resetTransientSelectionUi]);

    const closeHighlightPopover = useCallback((options: { clearSelection?: boolean } = {}) => {
        selectionInteractionSeqRef.current += 1;
        resetTransientSelectionUi();
        if (options.clearSelection !== false) {
            readerRef.current?.clearSelection?.();
        }
    }, [readerRef, resetTransientSelectionUi]);

    const clearReflowSelection = useCallback(() => {
        setReflowSelection(null);
    }, []);

    const handleLookupWord = useCallback(async (word: string, origin: DictionaryOrigin = "existing-highlight") => {
        const term = word.trim();
        if (!term) return;

        readerRef.current?.clearSelection?.();
        if (typeof window !== "undefined") {
            window.getSelection?.()?.removeAllRanges?.();
        }

        setReflowSelection(null);
        setDictionaryOrigin(origin);
        setColorPickerMode("dictionary");
        setShowColorPicker(true);
        setDictionaryLookupTerm(term);
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupSaved(false);
        setDictionaryLookupLoading(true);

        try {
            const result = await lookupTerm(term, "en");
            setDictionaryLookupResult(result);
            if (!result) {
                if (installedDictionaryCount === 0) {
                    setDictionaryLookupError(
                        "No dictionaries installed. Download one from Settings > Dictionary to look up words offline.",
                    );
                } else {
                    setDictionaryLookupError("No dictionary result found for this selection.");
                }
            }
        } catch {
            setDictionaryLookupError("Dictionary lookup failed. Install a dictionary in Settings > Dictionary.");
        } finally {
            setDictionaryLookupLoading(false);
        }
    }, [installedDictionaryCount, lookupTerm, readerRef]);

    const handleDefineSelection = useCallback(() => {
        const word = activeAnnotation?.selectedText || selectedText;
        if (!word.trim()) return;
        void handleLookupWord(word, "existing-highlight");
    }, [activeAnnotation?.selectedText, selectedText, handleLookupWord]);

    const copySelectionText = useCallback((text: string) => {
        void navigator.clipboard?.writeText(text).then(
            () => toast.success("Copied"),
            () => toast.error("Could not copy"),
        );
    }, []);

    const [pdfSelection, clearPdfSelection] = usePdfTextSelection(isPdfFormat && pdfAnnotationMode === "none");

    useEffect(() => {
        if (typeof window === "undefined") return;
        const closeTransient = () => {
            setShowColorPicker(false);
            setColorPickerMode("actions");
            setDictionaryOrigin("existing-highlight");
            setShowNoteEditor(false);
            setEditingHighlightId(null);
            setActiveAnnotation(null);
            setPendingHighlightColor(null);
            setEditingNote("");
            setDictionaryLookupTerm("");
            setDictionaryLookupResult(null);
            setDictionaryLookupError(null);
            setDictionaryLookupLoading(false);
            setDictionaryLookupSaved(false);
            setReflowSelection(null);
            clearPdfSelection();
        };
        window.addEventListener("modu-reader-stage-transform", closeTransient);
        return () => window.removeEventListener("modu-reader-stage-transform", closeTransient);
    }, [clearPdfSelection]);

    useEffect(() => {
        setReflowSelection(null);
    }, [activeTool]);

    const handlePdfDefine = useCallback(() => {
        if (!pdfSelection) return;
        const selection = pdfSelection;
        setColorPickerPosition(selection.position);
        clearPdfSelection();
        void handleLookupWord(selection.text, "selection-bubble");
    }, [pdfSelection, clearPdfSelection, handleLookupWord]);

    const handlePdfCopy = useCallback(() => {
        if (!pdfSelection) return;
        const text = pdfSelection.text;
        clearPdfSelection();
        copySelectionText(text);
    }, [pdfSelection, clearPdfSelection, copySelectionText]);

    const handleReflowDefine = useCallback(() => {
        if (!reflowSelection) return;
        const selection = reflowSelection;
        setReflowSelection(null);
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedCfi("");
        setSelectedText("");
        setColorPickerPosition(selection.position);
        void handleLookupWord(selection.text, "selection-bubble");
    }, [reflowSelection, handleLookupWord]);

    const handleReflowCopy = useCallback(() => {
        if (!reflowSelection) return;
        const text = reflowSelection.text;
        setReflowSelection(null);
        copySelectionText(text);
        readerRef.current?.clearSelection?.();
    }, [reflowSelection, copySelectionText, readerRef]);

    const handleCopySelectedHighlight = useCallback(() => {
        const text = activeAnnotation?.selectedText || selectedText;
        if (text) copySelectionText(text);
        closeHighlightPopover();
    }, [activeAnnotation?.selectedText, selectedText, copySelectionText, closeHighlightPopover]);

    const handleSaveDictionaryResult = useCallback(() => {
        if (!dictionaryLookupResult || !vocabularyEnabled) {
            return;
        }

        saveVocabularyTerm(vocabularyTermFromLookup(dictionaryLookupResult));
        setDictionaryLookupSaved(true);
    }, [dictionaryLookupResult, saveVocabularyTerm, vocabularyEnabled]);

    const dictionaryView = useMemo(() => ({
        term: dictionaryLookupTerm,
        result: dictionaryLookupResult,
        loading: dictionaryLookupLoading,
        error: dictionaryLookupError,
        saved: dictionaryLookupSaved,
        canSaveToVocabulary: vocabularyEnabled,
        saveDisabledMessage: "Enable Vocabulary Builder in Settings to save terms.",
        onSave: handleSaveDictionaryResult,
        onLookupTerm: (term: string) => { void handleLookupWord(term, dictionaryOrigin); },
        onBack: dictionaryOrigin === "selection-bubble"
            ? closeHighlightPopover
            : () => setColorPickerMode("actions"),
    }), [
        dictionaryLookupTerm,
        dictionaryLookupResult,
        dictionaryLookupLoading,
        dictionaryLookupError,
        dictionaryLookupSaved,
        vocabularyEnabled,
        handleSaveDictionaryResult,
        handleLookupWord,
        dictionaryOrigin,
        closeHighlightPopover,
    ]);

    /**
     * A selection that overlaps or touches existing highlights (e.g. the second
     * half of a sentence that runs onto the next page) extends them into ONE
     * highlight instead of creating a neighbour. The oldest keeps its id and
     * notes; the others are removed (with sync tombstones). Null when there is
     * nothing to merge with.
     */
    const mergeSelectionIntoHighlights = useCallback(async (
        selection: Pick<ReaderTextSelection, "cfi" | "text">,
        color: HighlightColor,
        noteContent?: string,
    ): Promise<Annotation | null> => {
        if (!activeDocId || !selection.cfi) return null;
        const targets = findMergeTargets(getBookAnnotations(activeDocId), selection.cfi);
        if (targets.length === 0) return null;
        const locationUri = unionCfis([selection.cfi, ...targets.map(t => t.location)]);
        if (!locationUri) return null;

        const ordered = [...targets].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
        const base = ordered[0];
        const rest = ordered.slice(1);

        const resolvedText = await readerRef.current?.resolveCfiText?.(locationUri);
        const text = resolvedText
            || [selection.text, ...targets.map(t => t.selectedText ?? "")]
                .reduce((longest, current) => current.length > longest.length ? current : longest, "");
        const notes = [...new Set([...targets.map(t => t.noteContent), noteContent]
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

        try {
            for (const other of rest) {
                await readerRef.current?.removeHighlight?.(other.id);
                removeAnnotation(other.id);
            }
            await readerRef.current?.removeHighlight?.(base.id);
            updateAnnotation(base.id, {
                location: locationUri,
                selectedText: text,
                color,
                type: updated.type,
                noteContent: mergedNote,
            });
            const removed = new Set(rest.map(r => r.id));
            setAnnotations(prev => prev
                .filter(a => !removed.has(a.id))
                .map(a => a.id === base.id ? updated : a));
            await readerRef.current?.addAnnotation?.(updated);
        } catch {
            return null;
        }
        return updated;
    }, [activeDocId, getBookAnnotations, readerRef, removeAnnotation, setAnnotations, updateAnnotation]);

    const createHighlightForSelection = useCallback(async (
        selection: Pick<ReaderTextSelection, "cfi" | "text">,
        color: HighlightColor,
        noteContent?: string,
    ): Promise<Annotation | null> => {
        if (!activeDocId) return null;

        try {
            const merged = await mergeSelectionIntoHighlights(selection, color, noteContent);
            if (merged) return merged;

            const annotation = await readerRef.current?.addHighlight?.(selection.cfi, selection.text, color);
            if (!annotation) return null;
            const chapterInfo = getCurrentChapterInfo();
            const annotationWithBookId: Annotation = {
                ...annotation,
                bookId: activeDocId,
                referenceId: annotation.referenceId || activeDocId,
                chapterTitle: annotation.chapterTitle || chapterInfo.chapterTitle,
                chapterIndex: annotation.chapterIndex ?? chapterInfo.chapterIndex,
            };
            addAnnotation(annotationWithBookId);
            setAnnotations(prev => [...prev, annotationWithBookId]);
            lastCreatedHighlightRef.current = {
                annotationId: annotationWithBookId.id,
                text: selection.text,
                cfi: selection.cfi,
                sectionIndex: extractSectionIndex(selection.cfi) ?? -1,
                timestamp: Date.now(),
            };
            return annotationWithBookId;
        } catch {
            return null;
        }
    }, [
        activeDocId,
        addAnnotation,
        getCurrentChapterInfo,
        lastCreatedHighlightRef,
        mergeSelectionIntoHighlights,
        readerRef,
        setAnnotations,
    ]);

    const handleTextSelected = useCallback(async (selection: ReaderTextSelection) => {
        const cfi = selection.cfi;
        const text = selection.text.trim();
        debug("[Reader] Text selected:", { cfi: cfi.substring(0, 50), text: text.substring(0, 50) });
        if (!cfi || !text) return;

        if (activeTool === "highlight") {
            if (!activeDocId) return;
            const now = Date.now();
            const identity = { sectionIndex: selection.sectionIndex, cfi, text };
            const key = `${activeDocId}::${selectionIdentityKey(identity)}`;
            const last = lastHighlightCreationRef.current;
            if (last && last.key === key && (last.inFlight || now - last.at < 500)) return;

            selectionInteractionSeqRef.current += 1;
            const interactionId = selectionInteractionSeqRef.current;

            const freshAnnotations = getBookAnnotations(activeDocId);
            const existingAnnotation = findAnnotationForSelection(freshAnnotations, cfi, text);
            if (existingAnnotation) {
                openHighlightPopover(existingAnnotation, selection.position);
                readerRef.current?.clearSelection?.();
                return;
            }

            lastHighlightCreationRef.current = { key, inFlight: true, at: now, attemptId: interactionId };
            const created = await createHighlightForSelection({ cfi, text }, activeHighlightColor);
            const current = lastHighlightCreationRef.current;
            if (current?.key === key && current.attemptId === interactionId) {
                lastHighlightCreationRef.current = created
                    ? { key, inFlight: false, at: Date.now(), attemptId: interactionId }
                    : null;
            }
            if (!created) {
                return;
            }
            if (selectionInteractionSeqRef.current !== interactionId) return;
            const live = readerRef.current?.getSelectionFromDocument?.(identity.sectionIndex) ?? null;
            if (matchesSelectionIdentity(live, identity)) {
                closeHighlightPopover();
            }
            return;
        }

        selectionInteractionSeqRef.current += 1;

        if (activeTool === "pen" || activeTool === "eraser") return;

        if (!isSelectionWithinBubbleLimit(text)) {
            closeHighlightPopover();
            return;
        }

        setShowColorPicker(false);
        setColorPickerMode("actions");
        setDictionaryOrigin("existing-highlight");
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedText("");
        setSelectedCfi("");
        setDictionaryLookupTerm("");
        setDictionaryLookupResult(null);
        setDictionaryLookupError(null);
        setDictionaryLookupLoading(false);
        setDictionaryLookupSaved(false);
        setReflowSelection({ ...selection, text });
    }, [
        activeDocId,
        activeHighlightColor,
        activeTool,
        closeHighlightPopover,
        createHighlightForSelection,
        debug,
        getBookAnnotations,
        openHighlightPopover,
        readerRef,
    ]);

    const handleColorSelect = useCallback(async (color: HighlightColor) => {
        if (!selectedCfi || !activeDocId || !editingHighlightId) return;

        const freshAnnotations = getBookAnnotations(activeDocId);
        const existingAnnotation = resolveEditableTextAnnotation(
            editingHighlightId,
            annotationsById,
            freshAnnotations,
        );
        if (!existingAnnotation) {
            closeHighlightPopover();
            return;
        }

        updateAnnotation(editingHighlightId, { color });
        setAnnotations(prev => prev.map(a =>
            a.id === editingHighlightId ? { ...a, color, updatedAt: new Date() } : a
        ));

        try {
            await readerRef.current?.removeHighlight?.(editingHighlightId);
            const updatedAnnotation: Annotation = { ...existingAnnotation, color, updatedAt: new Date() };
            await readerRef.current?.addAnnotation?.(updatedAnnotation);
            debug("[Reader] Updated existing highlight color:", editingHighlightId, color);
        } catch {
        }

        closeHighlightPopover();
    }, [selectedCfi, activeDocId, editingHighlightId, getBookAnnotations, annotationsById, updateAnnotation, setAnnotations, readerRef, debug, closeHighlightPopover]);

    const handleAddNote = useCallback(() => {
        if (!selectedCfi || !activeDocId) return;

        debug("[Reader] Opening note editor, editingHighlightId:", editingHighlightId, "activeAnnotation:", activeAnnotation?.id);

        setShowColorPicker(false);
        setColorPickerMode("actions");
        setDictionaryOrigin("existing-highlight");
        setNoteEditorPosition(colorPickerPosition);

        if (editingHighlightId && activeAnnotation) {
            setEditingNote(activeAnnotation.noteContent || "");
            setPendingHighlightColor(activeAnnotation.color || "yellow");
            debug("[Reader] Editing existing highlight, preserving ID:", editingHighlightId);
        } else {
            setEditingNote("");
            setPendingHighlightColor("yellow");
            debug("[Reader] Creating new highlight with note");
        }

        setShowNoteEditor(true);
    }, [selectedCfi, activeDocId, colorPickerPosition, debug, editingHighlightId, activeAnnotation]);

    const handleSaveNote = useCallback(async (noteContent: string) => {
        if (!selectedCfi || !activeDocId) return;

        let existingHighlight = resolveEditableTextAnnotation(editingHighlightId, annotationsById) ?? null;

        if (!existingHighlight) {
            existingHighlight = findAnnotationForSelection(annotations, selectedCfi, selectedText) ?? null;
        }

        if (!existingHighlight && noteContent) {
            const merged = await mergeSelectionIntoHighlights({ cfi: selectedCfi, text: selectedText }, pendingHighlightColor ?? "yellow", noteContent);
            if (merged) {
                setShowNoteEditor(false);
                setEditingHighlightId(null);
                setActiveAnnotation(null);
                setSelectedText("");
                setSelectedCfi("");
                setEditingNote("");
                setPendingHighlightColor("yellow");
                readerRef.current?.clearSelection?.();
                return;
            }
        }

        if (existingHighlight) {
            debug("[Reader] Adding note to existing highlight:", existingHighlight.id);
            updateAnnotation(existingHighlight.id, {
                type: noteContent ? "note" : "highlight",
                noteContent: noteContent || undefined,
            });

            setAnnotations(prev => prev.map(a =>
                a.id === existingHighlight!.id
                    ? { ...a, type: noteContent ? "note" : "highlight", noteContent: noteContent || undefined, updatedAt: new Date() }
                    : a
            ));

            const updatedAnnotation: Annotation = {
                ...existingHighlight,
                type: noteContent ? "note" : "highlight",
                noteContent: noteContent || undefined,
                updatedAt: new Date(),
            };
            try {
                await readerRef.current?.removeHighlight?.(existingHighlight.id);
                await readerRef.current?.addAnnotation?.(updatedAnnotation);
                debug("[Reader] Re-rendered highlight with note in viewport");
            } catch {
            }
        } else {
            debug("[Reader] Creating new highlight with note");
            const chapterInfo = getCurrentChapterInfo();
            const annotation: Annotation = {
                id: crypto.randomUUID(),
                bookId: activeDocId,
                referenceId: activeDocId,
                type: noteContent ? "note" : "highlight",
                location: selectedCfi,
                selectedText,
                color: pendingHighlightColor ?? "yellow",
                noteContent: noteContent || undefined,
                chapterTitle: chapterInfo.chapterTitle,
                chapterIndex: chapterInfo.chapterIndex,
                createdAt: new Date(),
            };

            addAnnotation(annotation);
            setAnnotations(prev => [...prev, annotation]);

            try {
                await readerRef.current?.addAnnotation?.(annotation);
            } catch {
            }
        }

        setShowNoteEditor(false);
        setEditingHighlightId(null);
        setActiveAnnotation(null);
        setSelectedText("");
        setSelectedCfi("");
        setEditingNote("");
        setPendingHighlightColor("yellow");

        readerRef.current?.clearSelection?.();
    }, [
        selectedCfi,
        selectedText,
        activeDocId,
        annotations,
        annotationsById,
        addAnnotation,
        debug,
        editingHighlightId,
        getCurrentChapterInfo,
        pendingHighlightColor,
        readerRef,
        setAnnotations,
        updateAnnotation,
        mergeSelectionIntoHighlights,
    ]);

    const handleBookmarkFromSelection = useCallback(() => {
        if (!selectedCfi || !activeDocId) return;

        const chapterInfo = getCurrentChapterInfo();
        const annotation: Annotation = {
            id: crypto.randomUUID(),
            bookId: activeDocId,
            referenceId: activeDocId,
            type: "bookmark",
            location: selectedCfi,
            selectedText,
            chapterTitle: chapterInfo.chapterTitle,
            chapterIndex: chapterInfo.chapterIndex,
            createdAt: new Date(),
        };

        addAnnotation(annotation);
        setAnnotations(prev => [...prev, annotation]);

        closeHighlightPopover();
    }, [selectedCfi, selectedText, activeDocId, addAnnotation, closeHighlightPopover, getCurrentChapterInfo, setAnnotations]);

    const handleAddPageBookmark = useCallback(() => {
        if (!activeDocId || !location) return;

        const existingBookmark = bookmarkByLocation.get(location.cfi);

        if (existingBookmark) {
            removeAnnotation(existingBookmark.id);
            setAnnotations(prev => prev.filter(a => a.id !== existingBookmark.id));
        } else {
            const chapterInfo = getCurrentChapterInfo();
            const annotation: Annotation = {
                id: crypto.randomUUID(),
                bookId: activeDocId,
                referenceId: activeDocId,
                type: "bookmark",
                location: location.cfi || "",
                selectedText: location.tocItem?.label || `Page ${location.pageInfo?.currentPage || 0}`,
                chapterTitle: chapterInfo.chapterTitle,
                chapterIndex: chapterInfo.chapterIndex,
                createdAt: new Date(),
            };

            addAnnotation(annotation);
            setAnnotations(prev => [...prev, annotation]);
        }
    }, [activeDocId, location, bookmarkByLocation, addAnnotation, removeAnnotation, getCurrentChapterInfo, setAnnotations]);

    const handleDeleteFromColorPicker = useCallback(async () => {
        if (!editingHighlightId) {
            return;
        }

        debug("[Reader] Deleting highlight:", editingHighlightId);

        try {
            await readerRef.current?.removeHighlight?.(editingHighlightId);
            debug("[Reader] Successfully removed highlight from viewport");
        } catch {
        }

        removeAnnotation(editingHighlightId);

        setAnnotations(prev => prev.filter(a => a.id !== editingHighlightId));

        closeHighlightPopover();
    }, [closeHighlightPopover, debug, editingHighlightId, readerRef, removeAnnotation, setAnnotations]);

    return {
        showColorPicker,
        setShowColorPicker,
        colorPickerMode,
        setColorPickerMode,
        colorPickerPosition,
        selectedText,
        selectedCfi,
        setSelectedText,
        setSelectedCfi,
        activeAnnotation,
        setActiveAnnotation,
        editingHighlightId,
        setEditingHighlightId,
        showNoteEditor,
        setShowNoteEditor,
        noteEditorPosition,
        editingNote,
        setEditingNote,
        setDictionaryLookupTerm,
        setDictionaryLookupResult,
        setDictionaryLookupError,
        setDictionaryLookupLoading,
        setDictionaryLookupSaved,
        handleTextSelected,
        handleHighlightActivated,
        handleDefineSelection,
        pdfSelection,
        clearPdfSelection,
        handlePdfDefine,
        handlePdfCopy,
        reflowSelection,
        clearReflowSelection,
        handleSelectionInteractionStart,
        handleSelectionDragConfirmed,
        closeHighlightPopover,
        handleReflowDefine,
        handleReflowCopy,
        handleCopySelectedHighlight,
        dictionaryView,
        handleColorSelect,
        handleAddNote,
        handleSaveNote,
        handleBookmarkFromSelection,
        handleAddPageBookmark,
        handleDeleteFromColorPicker,
    };
}

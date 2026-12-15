import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { INK_DEFAULT_COLOR, INK_DEFAULT_WIDTH } from "../../../core/lib/ink-annotation";
import type { Annotation, HighlightColor, InkWidthLevel } from "../../../core/types";

export type ReaderAnnotationTool = "none" | "pen" | "eraser" | "highlight" | "text";

export interface InkHistoryActions {
  addAnnotation: (annotation: Annotation) => void;
  restoreAnnotation: (annotation: Annotation) => void;
  removeAnnotation: (id: string) => void;
}

export interface AnnotationControllerOptions {
  activeTool?: ReaderAnnotationTool;
  inkColor?: HighlightColor;
  inkWidth?: InkWidthLevel;
  /** Store callbacks used by undo/redo and the keyboard shortcut listener. */
  actions?: InkHistoryActions;
}

export function createAnnotationControllerState(options: AnnotationControllerOptions = {}) {
  const activeTool = options.activeTool ?? "none";
  return {
    activeTool,
    drawingMode: activeTool === "pen" || activeTool === "eraser",
    inkColor: options.inkColor ?? INK_DEFAULT_COLOR,
    inkWidth: options.inkWidth ?? INK_DEFAULT_WIDTH,
  };
}

export type InkHistoryOperation =
  | { kind: "add"; annotation: Annotation }
  | { kind: "remove"; annotation: Annotation };

export type InkShortcutAction = "undo" | "redo";

interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  parentElement?: EditableTargetLike | null;
  closest?: (selector: string) => { getAttribute?: (name: string) => string | null } | null;
}

/**
 * True when a keyboard event originates from a field where the browser owns
 * undo/redo (inputs, textareas, selects, and contenteditable regions).
 */
export function isInkShortcutEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  let element = target as unknown as EditableTargetLike;
  if (!element.tagName && element.parentElement) element = element.parentElement;
  const tag = typeof element.tagName === "string" ? element.tagName.toLowerCase() : "";
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (element.isContentEditable === true) return true;
  if (typeof element.closest === "function") {
    const editable = element.closest("[contenteditable]");
    if (editable) {
      const value = editable.getAttribute?.("contenteditable");
      if (value === null || value === undefined) return true;
      const normalized = value.toLowerCase();
      if (normalized === "" || normalized === "true" || normalized === "plaintext-only") return true;
    }
  }
  return false;
}

export function getInkShortcutAction(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}): InkShortcutAction | null {
  if (!event.ctrlKey && !event.metaKey) return null;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  if (event.ctrlKey && key === "y") return "redo";
  return null;
}

export function applyInkHistoryUndo(
  undoStack: InkHistoryOperation[],
  redoStack: InkHistoryOperation[],
): { undoStack: InkHistoryOperation[]; redoStack: InkHistoryOperation[]; operation?: InkHistoryOperation } {
  const operation = undoStack[undoStack.length - 1];
  if (!operation) return { undoStack, redoStack };
  return { undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, operation], operation };
}

export function applyInkHistoryRedo(
  undoStack: InkHistoryOperation[],
  redoStack: InkHistoryOperation[],
): { undoStack: InkHistoryOperation[]; redoStack: InkHistoryOperation[]; operation?: InkHistoryOperation } {
  const operation = redoStack[redoStack.length - 1];
  if (!operation) return { undoStack, redoStack };
  return { undoStack: [...undoStack, operation], redoStack: redoStack.slice(0, -1), operation };
}

export function applyInkHistoryOperation(
  operation: InkHistoryOperation,
  actions: InkHistoryActions,
  direction: "undo" | "redo",
): void {
  if (operation.kind === "add") {
    if (direction === "undo") actions.removeAnnotation(operation.annotation.id);
    else actions.restoreAnnotation(operation.annotation);
  } else if (direction === "undo") {
    actions.restoreAnnotation(operation.annotation);
  } else {
    actions.removeAnnotation(operation.annotation.id);
  }
}

export function useReaderAnnotationController(options: AnnotationControllerOptions = {}) {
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

  // Keep controller preferences in sync when the stored settings change from outside.
  useEffect(() => {
    const next = options.inkColor ?? INK_DEFAULT_COLOR;
    inkColorRef.current = next;
    setInkColorState(next);
  }, [options.inkColor]);

  useEffect(() => {
    const next = options.inkWidth ?? INK_DEFAULT_WIDTH;
    inkWidthRef.current = next;
    setInkWidthState(next);
  }, [options.inkWidth]);

  const openPanel = useCallback(() => {
    setPanelOpen(true);
    setActiveTool("pen");
  }, []);

  const closePanel = useCallback(() => {
    setPanelOpen(false);
    setActiveTool("none");
  }, []);

  const selectTool = useCallback((tool: ReaderAnnotationTool) => {
    setActiveTool(tool);
  }, []);

  const setInkColor = useCallback((color: HighlightColor) => {
    inkColorRef.current = color;
    setInkColorState(color);
  }, []);

  const setInkWidth = useCallback((width: InkWidthLevel) => {
    inkWidthRef.current = width;
    setInkWidthState(width);
  }, []);

  const syncHistoryCounts = useCallback(() => {
    setHistoryCounts({
      undo: undoStackRef.current.length,
      redo: redoStackRef.current.length,
    });
  }, []);

  const pushOperation = useCallback((operation: InkHistoryOperation) => {
    undoStackRef.current = [...undoStackRef.current, operation];
    redoStackRef.current = [];
    syncHistoryCounts();
  }, [syncHistoryCounts]);

  const clearHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    syncHistoryCounts();
  }, [syncHistoryCounts]);

  const runHistory = useCallback((
    direction: "undo" | "redo",
  ): InkHistoryOperation | undefined => {
    const result = direction === "undo"
      ? applyInkHistoryUndo(undoStackRef.current, redoStackRef.current)
      : applyInkHistoryRedo(undoStackRef.current, redoStackRef.current);
    if (!result.operation) return undefined;
    undoStackRef.current = result.undoStack;
    redoStackRef.current = result.redoStack;
    syncHistoryCounts();
    // History actions are bound from the hook options only, never from caller
    // arguments (a DOM click event must never be mistaken for action handlers).
    const actions = actionsRef.current;
    if (actions) applyInkHistoryOperation(result.operation, actions, direction);
    return result.operation;
  }, [syncHistoryCounts]);

  const undo = useCallback(() => runHistory("undo"), [runHistory]);

  const redo = useCallback(() => runHistory("redo"), [runHistory]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isInkShortcutEditableTarget(event.target)) return;
      const action = getInkShortcutAction(event);
      if (!action) return;
      const hasHistory = action === "undo"
        ? undoStackRef.current.length > 0
        : redoStackRef.current.length > 0;
      // Leave the browser/app shortcut alone when there is no ink history to walk.
      if (!hasHistory) return;
      event.preventDefault();
      if (action === "undo") undo();
      else redo();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  return useMemo(() => {
    const state = createAnnotationControllerState({ activeTool, inkColor, inkWidth });
    return {
      ...state,
      panelOpen,
      canUndo: historyCounts.undo > 0,
      canRedo: historyCounts.redo > 0,
      openPanel,
      closePanel,
      selectTool,
      setInkColor,
      setInkWidth,
      pushOperation,
      clearHistory,
      undo,
      redo,
      inkColorRef,
      inkWidthRef,
      undoStackRef,
      redoStackRef,
    };
  }, [
    activeTool,
    inkColor,
    inkWidth,
    panelOpen,
    historyCounts,
    openPanel,
    closePanel,
    selectTool,
    setInkColor,
    setInkWidth,
    pushOperation,
    clearHistory,
    undo,
    redo,
  ]);
}

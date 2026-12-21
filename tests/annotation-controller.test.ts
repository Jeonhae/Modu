// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyInkHistoryOperation,
  applyInkHistoryRedo,
  applyInkHistoryUndo,
  createAnnotationControllerState,
  getInkShortcutAction,
  isInkShortcutEditableTarget,
  useReaderAnnotationController,
  type AnnotationControllerOptions,
  type InkHistoryOperation,
} from "../src/features/reader/hooks/useReaderAnnotationController";

const annotation = (id: string) => ({ id } as never);

const addOperation = (id: string): InkHistoryOperation => ({ kind: "add", annotation: annotation(id) });
const removeOperation = (id: string): InkHistoryOperation => ({ kind: "remove", annotation: annotation(id) });

describe("annotation controller", () => {
  it("derives drawingMode only for pen/eraser", () => {
    expect(createAnnotationControllerState({ activeTool: "pen" }).drawingMode).toBe(true);
    expect(createAnnotationControllerState({ activeTool: "eraser" }).drawingMode).toBe(true);
    expect(createAnnotationControllerState({ activeTool: "highlight" }).drawingMode).toBe(false);
    expect(createAnnotationControllerState({ activeTool: "text" }).drawingMode).toBe(false);
  });

  it("defaults ink color/width from settings defaults", () => {
    const state = createAnnotationControllerState({ activeTool: "none" });
    expect(state.inkColor).toBe("blue");
    expect(state.inkWidth).toBe(2);
    expect(state.activeTool).toBe("none");
    expect(state.drawingMode).toBe(false);
  });

  it("honours explicit color and width options", () => {
    expect(
      createAnnotationControllerState({ activeTool: "highlight", inkColor: "red", inkWidth: 3 }),
    ).toEqual({
      activeTool: "highlight",
      drawingMode: false,
      inkColor: "red",
      inkWidth: 3,
    });
  });

  it("reverses and reapplies add/remove operations in order", () => {
    const add = addOperation("a1");
    const remove = removeOperation("a1");
    const calls: string[] = [];
    const actions = {
      addAnnotation: (a: { id: string }) => {
        calls.push(`add:${a.id}`);
      },
      restoreAnnotation: (a: { id: string }) => {
        calls.push(`restore:${a.id}`);
      },
      removeAnnotation: (id: string) => {
        calls.push(`remove:${id}`);
      },
    };
    const u1 = applyInkHistoryUndo([add, remove], []);
    expect(u1.operation).toBe(remove);
    expect(u1.undoStack).toEqual([add]);
    expect(u1.redoStack).toEqual([remove]);
    applyInkHistoryOperation(u1.operation!, actions as never, "undo");
    const r1 = applyInkHistoryRedo(u1.undoStack, u1.redoStack);
    expect(r1.operation).toBe(remove);
    expect(r1.undoStack).toEqual([add, remove]);
    expect(r1.redoStack).toEqual([]);
    applyInkHistoryOperation(r1.operation!, actions as never, "redo");
    expect(calls).toEqual(["restore:a1", "remove:a1"]);
  });

  it("maps every operation kind and direction to the right annotation action", () => {
    const add = addOperation("a1");
    const remove = removeOperation("a1");
    const calls: string[] = [];
    const actions = {
      addAnnotation: (a: { id: string }) => {
        calls.push(`add:${a.id}`);
      },
      restoreAnnotation: (a: { id: string }) => {
        calls.push(`restore:${a.id}`);
      },
      removeAnnotation: (id: string) => {
        calls.push(`remove:${id}`);
      },
    };

    applyInkHistoryOperation(add, actions as never, "undo");
    applyInkHistoryOperation(add, actions as never, "redo");
    applyInkHistoryOperation(remove, actions as never, "undo");
    applyInkHistoryOperation(remove, actions as never, "redo");

    expect(calls).toEqual(["remove:a1", "restore:a1", "restore:a1", "remove:a1"]);
  });

  it("does nothing when undo/redo stacks are empty", () => {
    const undoEmpty = applyInkHistoryUndo([], []);
    expect(undoEmpty.operation).toBeUndefined();
    expect(undoEmpty.undoStack).toEqual([]);
    expect(undoEmpty.redoStack).toEqual([]);

    const redoEmpty = applyInkHistoryRedo([], []);
    expect(redoEmpty.operation).toBeUndefined();
    expect(redoEmpty.undoStack).toEqual([]);
    expect(redoEmpty.redoStack).toEqual([]);
  });

  it("classifies ink keyboard shortcuts", () => {
    const event = (overrides: Record<string, unknown> = {}) => ({
      key: "z",
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...overrides,
    });
    expect(getInkShortcutAction(event({ ctrlKey: true }))).toBe("undo");
    expect(getInkShortcutAction(event({ metaKey: true }))).toBe("undo");
    expect(getInkShortcutAction(event({ ctrlKey: true, shiftKey: true, key: "Z" }))).toBe("redo");
    expect(getInkShortcutAction(event({ metaKey: true, shiftKey: true }))).toBe("redo");
    expect(getInkShortcutAction(event({ ctrlKey: true, key: "y" }))).toBe("redo");
    expect(getInkShortcutAction(event({ ctrlKey: true, key: "Y" }))).toBe("redo");
    expect(getInkShortcutAction(event())).toBeNull();
    expect(getInkShortcutAction(event({ shiftKey: true }))).toBeNull();
    expect(getInkShortcutAction(event({ ctrlKey: true, key: "x" }))).toBeNull();
  });

  it("detects editable shortcut targets", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const child = document.createElement("span");
    editable.append(child);
    const plainEditable = document.createElement("div");
    plainEditable.setAttribute("contenteditable", "");
    const nonEditable = document.createElement("div");
    nonEditable.setAttribute("contenteditable", "false");
    const button = document.createElement("button");

    expect(isInkShortcutEditableTarget(input)).toBe(true);
    expect(isInkShortcutEditableTarget(textarea)).toBe(true);
    expect(isInkShortcutEditableTarget(select)).toBe(true);
    expect(isInkShortcutEditableTarget(editable)).toBe(true);
    expect(isInkShortcutEditableTarget(child)).toBe(true);
    expect(isInkShortcutEditableTarget(plainEditable)).toBe(true);
    expect(isInkShortcutEditableTarget(nonEditable)).toBe(false);
    expect(isInkShortcutEditableTarget(button)).toBe(false);
    expect(isInkShortcutEditableTarget(document.body)).toBe(false);
    expect(isInkShortcutEditableTarget(null)).toBe(false);
    expect(isInkShortcutEditableTarget(undefined)).toBe(false);
  });
});

describe("useReaderAnnotationController", () => {
  type Controller = ReturnType<typeof useReaderAnnotationController>;

  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  let latest: Controller | null = null;

  function Probe({ options }: { options?: AnnotationControllerOptions }) {
    latest = useReaderAnnotationController(options);
    return null;
  }

  const renderController = (options?: AnnotationControllerOptions) => {
    act(() => {
      root?.render(React.createElement(Probe, { options }));
    });
    if (!latest) throw new Error("controller did not render");
    return latest;
  };

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    latest = null;
  });

  afterEach(() => {
    if (root && host) {
      act(() => root?.unmount());
      host.remove();
    }
    root = null;
    host = null;
    latest = null;
    document.body.innerHTML = "";
  });

  it("keeps panel visibility independent from the selected tool", () => {
    const controller = renderController();
    expect(controller.panelOpen).toBe(false);
    expect(controller.activeTool).toBe("none");
    expect(controller.drawingMode).toBe(false);

    act(() => latest?.openPanel());
    expect(latest?.panelOpen).toBe(true);
    expect(latest?.activeTool).toBe("none");
    expect(latest?.drawingMode).toBe(false);

    act(() => latest?.toggleTool());
    expect(latest?.panelOpen).toBe(true);
    expect(latest?.activeTool).toBe("pen");
    expect(latest?.drawingMode).toBe(true);

    act(() => latest?.selectTool("eraser"));
    expect(latest?.activeTool).toBe("eraser");
    expect(latest?.drawingMode).toBe(true);
    act(() => latest?.toggleTool());
    expect(latest?.activeTool).toBe("none");
    expect(latest?.drawingMode).toBe(false);

    act(() => latest?.selectTool("highlight"));
    expect(latest?.activeTool).toBe("highlight");
    expect(latest?.drawingMode).toBe(false);
    act(() => latest?.selectTool("text"));
    expect(latest?.activeTool).toBe("text");
    expect(latest?.drawingMode).toBe(false);

    act(() => latest?.closePanel());
    expect(latest?.panelOpen).toBe(false);
    expect(latest?.activeTool).toBe("text");

    act(() => latest?.togglePanel());
    expect(latest?.panelOpen).toBe(true);
    expect(latest?.activeTool).toBe("text");

    act(() => latest?.openPanel());
    expect(latest?.panelOpen).toBe(true);
    act(() => latest?.closePanel());
    expect(latest?.panelOpen).toBe(false);
  });

  it("honours an initial active tool option", () => {
    const controller = renderController({ activeTool: "eraser" });
    expect(controller.activeTool).toBe("eraser");
    expect(controller.drawingMode).toBe(true);
  });

  it("keeps ink color and width synchronized with external preference updates", () => {
    const controller = renderController({ inkColor: "blue", inkWidth: 2 });
    expect(controller.inkColor).toBe("blue");
    expect(controller.inkWidth).toBe(2);
    expect(controller.inkColorRef.current).toBe("blue");
    expect(controller.inkWidthRef.current).toBe(2);

    act(() => latest?.setInkColor("red"));
    expect(latest?.inkColor).toBe("red");
    expect(latest?.inkColorRef.current).toBe("red");

    act(() => latest?.setInkWidth(3));
    expect(latest?.inkWidth).toBe(3);
    expect(latest?.inkWidthRef.current).toBe(3);

    renderController({ inkColor: "green", inkWidth: 1 });
    expect(latest?.inkColor).toBe("green");
    expect(latest?.inkWidth).toBe(1);
    expect(latest?.inkColorRef.current).toBe("green");
    expect(latest?.inkWidthRef.current).toBe(1);

    // The refs track state changes made through the controller setters too.
    act(() => latest?.setInkColor("purple"));
    expect(latest?.inkColor).toBe("purple");
    expect(latest?.inkColorRef.current).toBe("purple");
  });

  it("pushes, undoes and redoes operations in order and clears redo on new push", () => {
    const calls: string[] = [];
    const actions = {
      addAnnotation: (a: { id: string }) => {
        calls.push(`add:${a.id}`);
      },
      restoreAnnotation: (a: { id: string }) => {
        calls.push(`restore:${a.id}`);
      },
      removeAnnotation: (id: string) => {
        calls.push(`remove:${id}`);
      },
    };
    renderController({ actions: actions as never });

    expect(latest?.canUndo).toBe(false);
    expect(latest?.canRedo).toBe(false);

    act(() => {
      expect(latest?.undo()).toBeUndefined();
      expect(latest?.redo()).toBeUndefined();
    });
    expect(calls).toEqual([]);

    const add = addOperation("a1");
    const remove = removeOperation("a1");
    act(() => {
      latest?.pushOperation(add);
      latest?.pushOperation(remove);
    });
    expect(latest?.undoStackRef.current).toEqual([add, remove]);
    expect(latest?.redoStackRef.current).toEqual([]);
    expect(latest?.canUndo).toBe(true);
    expect(latest?.canRedo).toBe(false);

    act(() => {
      expect(latest?.undo()).toBe(remove);
    });
    expect(calls).toEqual(["restore:a1"]);
    expect(latest?.undoStackRef.current).toEqual([add]);
    expect(latest?.redoStackRef.current).toEqual([remove]);
    expect(latest?.canRedo).toBe(true);

    act(() => {
      expect(latest?.undo()).toBe(add);
    });
    expect(calls).toEqual(["restore:a1", "remove:a1"]);
    expect(latest?.canUndo).toBe(false);

    act(() => {
      expect(latest?.redo()).toBe(add);
    });
    expect(calls).toEqual(["restore:a1", "remove:a1", "restore:a1"]);
    expect(latest?.redoStackRef.current).toEqual([remove]);

    const add2 = addOperation("a2");
    act(() => {
      latest?.pushOperation(add2);
    });
    expect(latest?.undoStackRef.current).toEqual([add, add2]);
    expect(latest?.redoStackRef.current).toEqual([]);
    expect(latest?.canRedo).toBe(false);

    act(() => {
      latest?.clearHistory();
    });
    expect(latest?.undoStackRef.current).toEqual([]);
    expect(latest?.redoStackRef.current).toEqual([]);
    expect(latest?.canUndo).toBe(false);
    expect(latest?.canRedo).toBe(false);
    expect(latest?.undo()).toBeUndefined();
    expect(calls).toEqual(["restore:a1", "remove:a1", "restore:a1"]);
  });

  it("returns operations without registered actions and ignores extra callback-like arguments", () => {
    renderController();
    const add = addOperation("a1");
    act(() => {
      latest?.pushOperation(add);
    });
    expect(latest?.undo()).toBe(add);
    expect(latest?.redo()).toBe(add);

    act(() => {
      expect(latest?.undo()).toBe(add);
    });
    // A runtime event/object argument must never be treated as action callbacks.
    const passedEvent = (latest?.redo as unknown as (arg: unknown) => unknown)(new Event("click"));
    expect(passedEvent).toBe(add);
    expect(latest?.undoStackRef.current).toEqual([add]);
    expect(latest?.redoStackRef.current).toEqual([]);
  });

  it("handles keyboard undo/redo and ignores editable targets", () => {
    const calls: string[] = [];
    const actions = {
      addAnnotation: (a: { id: string }) => {
        calls.push(`add:${a.id}`);
      },
      restoreAnnotation: (a: { id: string }) => {
        calls.push(`restore:${a.id}`);
      },
      removeAnnotation: (id: string) => {
        calls.push(`remove:${id}`);
      },
    };
    renderController({ actions: actions as never });
    act(() => {
      latest?.pushOperation(addOperation("a1"));
      latest?.pushOperation(removeOperation("a1"));
    });

    const dispatchWindowShortcut = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      act(() => {
        window.dispatchEvent(event);
      });
      return event;
    };
    const dispatchElementShortcut = (element: Element, init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      act(() => {
        element.dispatchEvent(event);
      });
      return event;
    };

    const undoEvent = dispatchWindowShortcut({ key: "z", ctrlKey: true });
    expect(undoEvent.defaultPrevented).toBe(true);
    expect(calls).toEqual(["restore:a1"]);

    dispatchWindowShortcut({ key: "z", ctrlKey: true });
    expect(calls).toEqual(["restore:a1", "remove:a1"]);

    dispatchWindowShortcut({ key: "z", ctrlKey: true, shiftKey: true });
    expect(calls).toEqual(["restore:a1", "remove:a1", "restore:a1"]);

    dispatchWindowShortcut({ key: "z", metaKey: true });
    expect(calls).toEqual(["restore:a1", "remove:a1", "restore:a1", "remove:a1"]);

    dispatchWindowShortcut({ key: "y", ctrlKey: true });
    expect(calls).toEqual(["restore:a1", "remove:a1", "restore:a1", "remove:a1", "restore:a1"]);

    dispatchWindowShortcut({ key: "z", metaKey: true, shiftKey: true });
    expect(calls).toEqual([
      "restore:a1",
      "remove:a1",
      "restore:a1",
      "remove:a1",
      "restore:a1",
      "remove:a1",
    ]);

    const editableElements: Element[] = [];
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const editableChild = document.createElement("span");
    editable.append(editableChild);
    editableElements.push(input, textarea, select, editable, editableChild);
    for (const element of editableElements) {
      // editableChild is already attached under the contenteditable parent.
      if (element !== editableChild) document.body.append(element);
      const event = dispatchElementShortcut(element, { key: "z", ctrlKey: true });
      expect(event.defaultPrevented).toBe(false);
    }
    expect(calls).toHaveLength(6);
    expect(latest?.undoStackRef.current).toHaveLength(2);
    expect(latest?.redoStackRef.current).toEqual([]);

    // Non-shortcut keys are left untouched.
    const otherEvent = dispatchWindowShortcut({ key: "a", ctrlKey: true });
    expect(otherEvent.defaultPrevented).toBe(false);
    expect(calls).toHaveLength(6);
  });

  it("leaves Ctrl/Cmd+Z and redo shortcuts alone when no history is relevant", () => {
    const calls: string[] = [];
    const actions = {
      addAnnotation: vi.fn(),
      restoreAnnotation: (a: { id: string }) => calls.push(`restore:${a.id}`),
      removeAnnotation: vi.fn(),
    };
    renderController({ actions: actions as never });

    const dispatch = (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      act(() => {
        window.dispatchEvent(event);
      });
      return event;
    };

    expect(dispatch({ key: "z", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatch({ key: "z", ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(false);
    expect(dispatch({ key: "y", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(calls).toEqual([]);

    // Undo is not intercepted once the undo stack is empty, but redo still is.
    act(() => {
      latest?.pushOperation(addOperation("a1"));
      latest?.undo();
    });
    expect(dispatch({ key: "z", ctrlKey: true }).defaultPrevented).toBe(false);
    const redoEvent = dispatch({ key: "z", ctrlKey: true, shiftKey: true });
    expect(redoEvent.defaultPrevented).toBe(true);
    expect(calls).toEqual(["restore:a1"]);
  });

  it("removes the keyboard listener on unmount", () => {
    const calls: string[] = [];
    const actions = {
      addAnnotation: vi.fn(),
      restoreAnnotation: (a: { id: string }) => calls.push(`restore:${a.id}`),
      removeAnnotation: vi.fn(),
    };
    renderController({ actions: actions as never });
    act(() => {
      latest?.pushOperation(addOperation("a1"));
    });
    act(() => {
      root?.unmount();
    });
    root = null;
    const event = new KeyboardEvent("keydown", {
      key: "z",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(calls).toEqual([]);
  });
});

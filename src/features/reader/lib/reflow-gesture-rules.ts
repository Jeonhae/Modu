export type ReflowInkTool = "none" | "pen" | "eraser";

export function isDoubleTapZoomAllowed(tool: ReflowInkTool): boolean {
    return tool === "none";
}

export function shouldPanWithKeyboard(input: { editable: boolean; selectionExtending: boolean }): boolean {
    return !input.editable && !input.selectionExtending;
}

export function shouldAutoPanSelectionEdge(input: {
    pointerType: "mouse" | "pen" | "touch";
    panRoom: number;
}): "pan" | "page-turn" | "none" {
    if (input.panRoom > 0) return "pan";
    return input.pointerType === "touch" ? "none" : "page-turn";
}

export type PdfLoadFailureReason =
    | "empty"
    | "missing_or_unreadable"
    | "engine_failure"
    | "data_not_provided";

export type PdfLoadStage = "direct_asset" | "native_range" | "native_file";

export interface PdfLoadStageFailure {
    stage: PdfLoadStage;
    error: unknown;
}

export type PdfSourceFacts =
    | { kind: "memory"; byteLength: number }
    | { kind: "file"; size: number }
    | { kind: "probe_failed" }
    | { kind: "none" };

export interface PdfLoadFailureInput {
    stages: readonly PdfLoadStageFailure[];
    source: PdfSourceFacts;
}

export interface PdfLoadClassification {
    reason: PdfLoadFailureReason;
    userMessage: string;
}

export class PdfLoadError extends Error {
    readonly reason: PdfLoadFailureReason;
    readonly cause?: unknown;

    constructor(reason: PdfLoadFailureReason, userMessage: string, cause?: unknown) {
        super(userMessage);
        this.name = "PdfLoadError";
        this.reason = reason;
        this.cause = cause;
    }
}

export function isPdfLoadError(error: unknown): error is PdfLoadError {
    return error instanceof Error
        && error.name === "PdfLoadError"
        && typeof (error as { reason?: unknown }).reason === "string";
}

export function summarizePdfStageFailures(stages: readonly PdfLoadStageFailure[]): string {
    return stages
        .map(({ stage, error }) => {
            if (error instanceof Error) return `${stage}:${error.name}:${error.message}`;
            return `${stage}:${String(error)}`;
        })
        .join(" | ");
}

export function classifyPdfLoadFailure({ source }: PdfLoadFailureInput): PdfLoadClassification {
    switch (source.kind) {
        case "memory":
            if (source.byteLength === 0) {
                return { reason: "empty", userMessage: "This PDF file is empty." };
            }
            return {
                reason: "engine_failure",
                userMessage: `PDF engine could not open this file (${source.byteLength} bytes).`,
            };
        case "file":
            if (source.size === 0) {
                return { reason: "empty", userMessage: "This PDF file is empty." };
            }
            return {
                reason: "engine_failure",
                userMessage: `PDF engine could not open this file (${source.size} bytes).`,
            };
        case "probe_failed":
            return {
                reason: "missing_or_unreadable",
                userMessage: "The PDF file is missing or unreadable.",
            };
        case "none":
            return {
                reason: "data_not_provided",
                userMessage: "PDF data was not provided. Please reopen the book.",
            };
    }
}

export function isMissingPdfBookError(error: unknown): boolean {
    if (isPdfLoadError(error)) return error.reason === "missing_or_unreadable";
    if (!(error instanceof Error)) return false;
    const kind = (error as { kind?: unknown }).kind;
    return kind === "not_found"
        || error.name === "MissingPDFException"
        || error.message.toLowerCase().includes("not found")
        || error.message.toLowerCase().includes("no such file");
}

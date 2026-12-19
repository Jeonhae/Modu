import { errorKind } from "../../../../core/lib/error-kind";

export const PDF_LOAD_FAILURE_REASONS = [
    "empty",
    "missing_or_unreadable",
    "engine_failure",
    "data_not_provided",
] as const;

export type PdfLoadFailureReason = (typeof PDF_LOAD_FAILURE_REASONS)[number];

const PDF_LOAD_FAILURE_REASON_SET: ReadonlySet<string> = new Set(PDF_LOAD_FAILURE_REASONS);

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
    if (error instanceof PdfLoadError) return true;
    if (!(error instanceof Error) || error.name !== "PdfLoadError") return false;
    const reason = (error as { reason?: unknown }).reason;
    return typeof reason === "string" && PDF_LOAD_FAILURE_REASON_SET.has(reason);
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
    // Structured command error: either a plain `{ kind, message }` object or an
    // Error carrying a `kind` property. A present kind decides the answer, so an
    // `io`/`invalid_input` error whose wording happens to mention "not found"
    // is not mistaken for a missing book.
    if (error && typeof error === "object") {
        const kind = errorKind(error);
        if (kind !== undefined) return kind === "not_found";
    }
    // Migration shim: keep recognizing legacy PDF.js / platform errors (and
    // their message wording) that predate `PdfLoadError`. Do not extend this
    // matching beyond the existing names and phrases.
    if (!(error instanceof Error)) return false;
    const message = error.message.toLowerCase();
    return error.name === "MissingPDFException"
        || message.includes("not found")
        || message.includes("no such file");
}

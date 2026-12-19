import { describe, expect, it } from "vitest";
import {
    PDF_LOAD_FAILURE_REASONS,
    PdfLoadError,
    classifyPdfLoadFailure,
    isMissingPdfBookError,
    isPdfLoadError,
    summarizePdfStageFailures,
} from "../src/features/reader/engines/pdf/pdf-load-failure";

describe("classifyPdfLoadFailure", () => {
    it("classifies zero-byte in-memory and file sources as empty", () => {
        expect(classifyPdfLoadFailure({ stages: [], source: { kind: "memory", byteLength: 0 } }).reason).toBe("empty");
        expect(classifyPdfLoadFailure({ stages: [], source: { kind: "file", size: 0 } }).reason).toBe("empty");
    });

    it("classifies non-zero sources as engine failures", () => {
        expect(classifyPdfLoadFailure({ stages: [], source: { kind: "memory", byteLength: 42 } }).reason).toBe("engine_failure");
        expect(classifyPdfLoadFailure({ stages: [], source: { kind: "file", size: 4998167 } }).reason).toBe("engine_failure");
        expect(classifyPdfLoadFailure({ stages: [], source: { kind: "file", size: 42 } }).userMessage).toContain("42 bytes");
    });

    it("classifies failed size probes and absent data", () => {
        expect(classifyPdfLoadFailure({ stages: [], source: { kind: "probe_failed" } }).reason).toBe("missing_or_unreadable");
        expect(classifyPdfLoadFailure({ stages: [], source: { kind: "none" } }).reason).toBe("data_not_provided");
    });

    it("does not inspect error message wording", () => {
        const input = (message: string) => ({
            stages: [
                { stage: "direct_asset" as const, error: new Error(message) },
                { stage: "native_range" as const, error: "not found" },
                { stage: "native_file" as const, error: new TypeError("missing API") },
            ],
            source: { kind: "file" as const, size: 4096 },
        });
        expect(classifyPdfLoadFailure(input("not found"))).toEqual(classifyPdfLoadFailure(input("totally different wording")));
    });
});

describe("PdfLoadError", () => {
    it("carries message, reason, and explicit cause", () => {
        const cause = new Error("original");
        const error = new PdfLoadError("missing_or_unreadable", "The PDF file is missing or unreadable.", cause);
        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe("PdfLoadError");
        expect(error.message).toBe("The PDF file is missing or unreadable.");
        expect(error.reason).toBe("missing_or_unreadable");
        expect(error.cause).toBe(cause);
        expect(isPdfLoadError(error)).toBe(true);
        expect(isPdfLoadError(new Error("plain"))).toBe(false);
    });

    it("rejects PdfLoadError-shaped objects with an unknown reason", () => {
        const bogus = Object.assign(new Error("x"), { name: "PdfLoadError", reason: "bogus" });
        expect(isPdfLoadError(bogus)).toBe(false);
        for (const reason of PDF_LOAD_FAILURE_REASONS) {
            const shaped = Object.assign(new Error("x"), { name: "PdfLoadError", reason });
            expect(isPdfLoadError(shaped)).toBe(true);
            expect(isPdfLoadError(new PdfLoadError(reason, "message"))).toBe(true);
        }
        expect(isPdfLoadError(Object.assign(new Error("x"), { name: "PdfLoadError", reason: 42 }))).toBe(false);
        expect(isPdfLoadError({ name: "PdfLoadError", reason: "empty" })).toBe(false);
    });
});

describe("stage aggregation and synced-book compatibility", () => {
    it("summarizes each failed stage", () => {
        const summary = summarizePdfStageFailures([
            { stage: "direct_asset", error: new Error("boom") },
            { stage: "native_range", error: "disk error" },
        ]);
        expect(summary).toContain("direct_asset");
        expect(summary).toContain("native_range");
        expect(summary).toContain("boom");
        expect(summary).toContain("disk error");
    });

    it("recognizes structured missing errors without legacy wording", () => {
        const error = new PdfLoadError("missing_or_unreadable", "The file could not be opened.");
        expect(isMissingPdfBookError(error)).toBe(true);
        expect(isMissingPdfBookError(new PdfLoadError("engine_failure", "PDF engine could not open this file (10 bytes)."))).toBe(false);
    });

    it("recognizes structured command errors carrying kind not_found", () => {
        expect(isMissingPdfBookError({ kind: "not_found", message: "The file could not be opened." })).toBe(true);
        const withKind = Object.assign(new Error("whatever"), { kind: "not_found" });
        expect(isMissingPdfBookError(withKind)).toBe(true);
        expect(isMissingPdfBookError({ kind: "io", message: "not found" })).toBe(false);
        const errorWithIo = Object.assign(new Error("The PDF was not found on disk"), { kind: "io" });
        expect(isMissingPdfBookError(errorWithIo)).toBe(false);
        const legacyMissing = new Error("whatever");
        legacyMissing.name = "MissingPDFException";
        expect(isMissingPdfBookError(legacyMissing)).toBe(true);
    });

    it("preserves legacy MissingPDFException recognition", () => {
        const legacy = new Error("whatever");
        legacy.name = "MissingPDFException";
        expect(isMissingPdfBookError(legacy)).toBe(true);
        expect(isMissingPdfBookError(new Error("unrelated"))).toBe(false);
    });

    it("preserves legacy message wording recognition", () => {
        expect(isMissingPdfBookError(new Error("The PDF was not found on disk"))).toBe(true);
        expect(isMissingPdfBookError(new Error("No such file or directory"))).toBe(true);
        expect(isMissingPdfBookError(new Error("NOT FOUND"))).toBe(true);
        expect(isMissingPdfBookError(new Error("Permission denied"))).toBe(false);
    });

    it("rejects non-error values and gives PdfLoadError reason precedence", () => {
        expect(isMissingPdfBookError(null)).toBe(false);
        expect(isMissingPdfBookError(undefined)).toBe(false);
        expect(isMissingPdfBookError("not found")).toBe(false);
        expect(isMissingPdfBookError(new PdfLoadError("engine_failure", "not found no such file"))).toBe(false);
        expect(isMissingPdfBookError(new PdfLoadError("empty", "not found"))).toBe(false);
    });

    it("uses reason rather than wording for synced-book missing errors", () => {
        const missing = new PdfLoadError("missing_or_unreadable", "generic failure text");
        const engine = new PdfLoadError("engine_failure", "not found no such file MissingPDFException");
        expect(isMissingPdfBookError(missing)).toBe(true);
        expect(isMissingPdfBookError(engine)).toBe(false);
    });
});

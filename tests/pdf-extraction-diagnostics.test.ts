import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    logWarn: vi.fn(),
    getDocument: vi.fn(),
}));

vi.mock("../src/core/lib/debug", () => ({ logWarn: mocks.logWarn }));
vi.mock("../src/core/lib/pdfjs-runtime", () => ({
    PDFJS_ASSET_OPTIONS: {},
    getConfiguredPdfJs: vi.fn(async () => ({ getDocument: mocks.getDocument })),
    getSharedPdfJsWorker: vi.fn(() => null),
}));

import { extractMetadata } from "../src/core/lib/cover-extractor";

describe("PDF extraction diagnostics", () => {
    beforeEach(() => {
        mocks.logWarn.mockReset();
        mocks.getDocument.mockReset();
    });

    it("logs PDF metadata extraction failure with size and error", async () => {
        mocks.getDocument.mockReturnValue({ promise: Promise.reject(new Error("missing API")) });

        const result = await extractMetadata(new ArrayBuffer(128), "pdf", "broken.pdf", undefined, {
            allowFallbackCover: false,
        });

        expect(result.title).toBe("broken");
        expect(mocks.logWarn).toHaveBeenCalledTimes(1);
        const entry = mocks.logWarn.mock.calls[0][0] as string;
        expect(entry).toMatch(/^\[PDF\] extraction failed /);
        expect(entry).toContain("size=128");
        expect(entry).toContain("error=Error: missing API");
    });

    it("logs non-Error PDF extraction rejections", async () => {
        mocks.getDocument.mockReturnValue({ promise: Promise.reject("plain failure") });

        const result = await extractMetadata(new ArrayBuffer(64), "pdf", "broken.pdf", undefined, {
            allowFallbackCover: false,
        });

        expect(result.title).toBe("broken");
        expect(mocks.logWarn).toHaveBeenCalledTimes(1);
        const entry = mocks.logWarn.mock.calls[0][0] as string;
        expect(entry).toMatch(/^\[PDF\] extraction failed /);
        expect(entry).toContain("size=64");
        expect(entry).toContain("error=plain failure");
    });
});

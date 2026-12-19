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

    it("logs the original size after PDF.js transfers the input buffer away", async () => {
        const input = new ArrayBuffer(96);
        mocks.getDocument.mockImplementationOnce((options: { data: Uint8Array }) => {
            structuredClone(options.data.buffer, { transfer: [options.data.buffer] });
            return { promise: Promise.reject(new Error("bad structure")) };
        });

        const result = await extractMetadata(input, "pdf", "broken.pdf", undefined, {
            allowFallbackCover: false,
        });

        expect(result.title).toBe("broken");
        expect(input.byteLength).toBe(0);
        expect(mocks.logWarn).toHaveBeenCalledTimes(1);
        const entry = mocks.logWarn.mock.calls[0][0] as string;
        expect(entry).toMatch(/^\[PDF\] extraction failed /);
        expect(entry).toContain("size=96");
        expect(entry).toContain("error=Error: bad structure");
    });

    it("logs PDF cover failure with the original size and cleans up page and document", async () => {
        const pageCleanup = vi.fn();
        const pdfCleanup = vi.fn();
        const page = {
            cleanup: pageCleanup,
            getViewport: () => {
                throw new Error("render failed");
            },
        };
        const pdf = {
            getMetadata: vi.fn(async () => ({ info: { Title: "Recovered", Author: "Smoke Author" } })),
            getPage: vi.fn(async () => page),
            cleanup: pdfCleanup,
        };
        mocks.getDocument.mockReturnValue({ promise: Promise.resolve(pdf) });

        const result = await extractMetadata(new ArrayBuffer(256), "pdf", "fallback.pdf", undefined, {
            allowFallbackCover: false,
        });

        expect(result.title).toBe("Recovered");
        expect(result.author).toBe("Smoke Author");
        expect(mocks.logWarn).toHaveBeenCalledTimes(1);
        const entry = mocks.logWarn.mock.calls[0][0] as string;
        expect(entry).toMatch(/^\[PDF\] cover extraction failed /);
        expect(entry).toContain("size=256");
        expect(entry).toContain("error=Error: render failed");
        expect(pageCleanup).toHaveBeenCalledTimes(1);
        expect(pdfCleanup).toHaveBeenCalledTimes(1);
    });
});

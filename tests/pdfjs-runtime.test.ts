import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";

function restoreProperty(
    target: object,
    key: string,
    descriptor: PropertyDescriptor | undefined,
): void {
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else delete (target as Record<string, unknown>)[key];
}

describe("pdfjs-runtime", () => {
    it("configures the legacy worker entry", async () => {
        const runtime = await import("../src/core/lib/pdfjs-runtime");
        const module = { GlobalWorkerOptions: { workerSrc: "" } };
        runtime.configurePdfJsWorker(module as never);
        expect(module.GlobalWorkerOptions.workerSrc).toContain("legacy/build/pdf.worker.mjs");
    });

    it("creates and reuses a shared worker instance", async () => {
        const { getSharedPdfJsWorker } = await import("../src/core/lib/pdfjs-runtime");
        class MockWorker {
            destroyed = false;
        }
        const mockModule = {
            GlobalWorkerOptions: { workerSrc: "" },
            PDFWorker: MockWorker,
        } as never;

        const worker1 = getSharedPdfJsWorker(mockModule);
        expect(worker1).toBeInstanceOf(MockWorker);
        const worker2 = getSharedPdfJsWorker(mockModule);
        expect(worker2).toBe(worker1);
        (worker1 as unknown as { destroyed: boolean }).destroyed = true;
        const worker3 = getSharedPdfJsWorker(mockModule);
        expect(worker3).not.toBe(worker1);
    });

    it("loads a fixture PDF when modern WebView2 builtins are missing", async () => {
        const savedToHex = Object.getOwnPropertyDescriptor(Uint8Array.prototype, "toHex");
        const savedMapGetOrInsert = Object.getOwnPropertyDescriptor(Map.prototype, "getOrInsertComputed");
        const savedWeakMapGetOrInsert = Object.getOwnPropertyDescriptor(WeakMap.prototype, "getOrInsertComputed");
        try {
            delete (Uint8Array.prototype as unknown as Record<string, unknown>).toHex;
            delete (Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed;
            delete (WeakMap.prototype as unknown as Record<string, unknown>).getOrInsertComputed;
            vi.resetModules();

            const runtime = await import("../src/core/lib/pdfjs-runtime");
            const pdfjs = await runtime.getConfiguredPdfJs();
            expect(pdfjs.GlobalWorkerOptions.workerSrc).toContain("legacy/build/pdf.worker.mjs");
            expect(typeof (pdfjs as unknown as { TextLayer?: unknown }).TextLayer).toBe("function");

            // Vitest's `?url` import yields a root-relative browser URL; Node's
            // fake worker needs a real file URL it can import.
            pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
                join(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"),
            ).href;

            const { parsePdfDate } = await import("../src/features/reader/engines/pdf-page-labels");
            expect(parsePdfDate("D:20260102020405Z")?.toISOString()).toBe("2026-01-02T02:04:05.000Z");

            const bytes = new Uint8Array(readFileSync(join(process.cwd(), "tests/fixtures/pdf/page-labels.pdf")));
            const task = pdfjs.getDocument({ data: bytes, verbosity: 0 });
            const doc = await task.promise;
            try {
                expect(doc.numPages).toBeGreaterThan(0);
                const page = await doc.getPage(1);
                const ops = await page.getOperatorList();
                expect(ops.fnArray.length).toBeGreaterThan(0);
                const metadata = await doc.getMetadata();
                expect(typeof metadata.info).toBe("object");
            } finally {
                await task.destroy();
            }
        } finally {
            restoreProperty(Uint8Array.prototype, "toHex", savedToHex);
            restoreProperty(Map.prototype, "getOrInsertComputed", savedMapGetOrInsert);
            restoreProperty(WeakMap.prototype, "getOrInsertComputed", savedWeakMapGetOrInsert);
        }
    });
});
